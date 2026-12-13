import { ALL_FORMATS, BlobSource, Input, UrlSource, VideoSampleSink } from 'mediabunny';
import { RACK_SLOT_COUNT } from '$lib/modules/rackSlots';
import { getVideoFrameScaler } from '$lib/rendering/webgpu/VideoFrameScaler';

// Each slot can sample this clip at a different time. Motion echo and
// Time panels also sample an earlier frame on the same draw.
const BANK_OUTPUTS = RACK_SLOT_COUNT + 1;

// Error scopes belong to the device, so all resident loaders share one queue.
const residentUploads = new WeakMap<GPUDevice, Promise<void>>();

export class ResidentCapacityError extends Error {
  constructor(public readonly requiredBytes: number, availableBytes: number) {
    super(`Clip needs ${(requiredBytes / 2 ** 30).toFixed(2)} GiB; ${(availableBytes / 2 ** 30).toFixed(2)} GiB available in the Timing budget. Use a smaller source or raise the budget. No automatic downscale or decoder fallback.`);
    this.name = 'ResidentCapacityError';
  }
}

/** Shared across all Timing slots; never silently evict a playing clip. */
export class ResidentMemoryBudget {
  private allocated = 0;
  constructor(public readonly limit: number) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('Invalid GPU memory limit');
  }
  get used() { return this.allocated; }
  get available() { return this.limit - this.allocated; }
  check(bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid frame-bank size');
    if (bytes > this.available) {
      throw new ResidentCapacityError(bytes, this.available);
    }
  }
  claim(bytes: number) { this.check(bytes); this.allocated += bytes; }
  release(bytes: number) { this.allocated = Math.max(0, this.allocated - bytes); }
}

/** Only used for a synchronous change of playback source. The caller disposes
 * everything left in the previous workspace immediately after the switch. */
export interface ResidentBankSource {
  takeBank(key: File | string, device: GPUDevice, height: number, budget: ResidentMemoryBudget):
    { bank: ResidentFrameBank; factor: number | null } | undefined;
}

export interface ResidentFrame {
  texture: GPUTexture;
  encodeCopy?: (encoder:GPUCommandEncoder)=>void;
  view: GPUTextureView;
  pts: number;
  /** Selected picture time measured from the first displayed sample. */
  clipSeconds: number;
  duration: number;
}

interface AtlasFrame {texture:GPUTexture;origin:[number,number,number];pts:number;duration:number}
function atlasLayout(width:number,height:number,remaining:number,limit:number){
  const columns=Math.min(8,Math.floor(limit/width),Math.max(1,remaining));
  const rows=Math.min(8,Math.floor(limit/height),Math.ceil(remaining/columns));
  return {columns,rows,capacity:columns*rows,width:columns*width,height:rows*height};
}

/** Timestamp selection, not frame-index / assumed-CFR arithmetic. */
export function residentFrameIndex(frames: ReadonlyArray<{ pts: number }>, seconds: number): number {
  if (!frames.length || !Number.isFinite(seconds)) return -1;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (frames[mid].pts <= seconds + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface BankProgress { frames: number; total: number; bytes: number }

export function residentDimensions(width:number,height:number,maxHeight=0){
  const scale=maxHeight>0?Math.min(1,maxHeight/height):1;
  if(scale===1)return {width,height};
  return {width:Math.max(2,Math.floor(width*scale/2)*2),height:Math.max(2,Math.floor(height*scale/2)*2)};
}

/**
 * Production form of the benchmark's resident texture bank. Decoding and GPU
 * uploads finish before ready is true. Supports imported blobs and URLs, and
 * retains all timestamps in pre-interpolated media (including 96fps inputs).
 */
export class ResidentFrameBank {
  private frames: AtlasFrame[] = [];
  private textures: GPUTexture[] = [];
  private outputs:Array<{texture:GPUTexture;view:GPUTextureView;frameIndex:number}>=[];
  private consumers=new Map<string,(typeof this.outputs)[number]>();
  private input: Input | null = null;
  private stopped = false;
  private cancellation = new AbortController();
  private loading = false;
  private ready = false;
  private bytes = 0;
  private preloadHeight = 0;
  private decodedFrames = 0;
  private uploadedFrames = 0;
  private loadMs = 0;
  duration = 0;
  width = 0;
  height = 0;
  fps = 0;

  constructor(private device: GPUDevice, private budget: ResidentMemoryBudget) {}

  /** Move the allocation, never the previous workspace's selection or clock. */
  static take<T extends { bank: unknown; loading: boolean; error: string | null; factor: number | null }>(
    entries: Map<File | string, T>, key: File | string, device: GPUDevice, height: number, budget: ResidentMemoryBudget
  ) {
    const entry = entries.get(key);
    if (!entry || entry.loading || entry.error || !(entry.bank instanceof ResidentFrameBank)) return;
    const bank = entry.bank;
    if (!bank.ready || bank.stopped || bank.loading || device !== bank.device || bank.preloadHeight !== height ||
        budget.limit !== bank.budget.limit || bank.bytes > budget.available) return;
    budget.claim(bank.bytes);
    bank.budget.release(bank.bytes);
    bank.budget = budget;
    entries.delete(key);
    bank.consumers.clear();
    for (const output of bank.outputs) output.frameIndex = -1;
    return { bank, factor: entry.factor };
  }

  get stats() {
    return { ready: this.ready, frames: this.frames.length, bytes: this.bytes,
      width: this.width, height: this.height, fps: this.fps, duration: this.duration,
      decoderDisposed: this.input === null, decodedFrames: this.decodedFrames, uploadedFrames: this.uploadedFrames, loadMs: this.loadMs };
  }

  async load(source: Blob | string, progress: (p: BankProgress) => void = () => {}, maxHeight=0) {
    if (this.loading || this.ready || this.stopped) throw new Error('Frame bank cannot be loaded twice');
    this.preloadHeight = maxHeight;
    this.loading = true;
    const operation = (residentUploads.get(this.device) ?? Promise.resolve()).then(() => {
      if (this.stopped) throw new Error('Frame-bank loading cancelled');
      return this.loadFrames(source, progress, maxHeight);
    });
    const settled = operation.then(()=>{},()=>{});
    residentUploads.set(this.device, settled);
    try { await operation; }
    finally {
      this.loading = false;
      if (residentUploads.get(this.device) === settled) residentUploads.delete(this.device);
    }
  }

  private async loadFrames(source: Blob | string, progress: (p: BankProgress) => void, maxHeight: number) {
    const started = performance.now();
    const input = new Input({ formats: ALL_FORMATS, source: typeof source === 'string' ? new UrlSource(source) : new BlobSource(source) });
    this.input = input;
    this.device.pushErrorScope('out-of-memory');
    let errorScopeOpen = true;
    try {
      const track = await this.untilDisposed(input.getPrimaryVideoTrack());
      if (!track) throw new Error('The selected media has no video track');
      const [width, height, duration, packets] = await this.untilDisposed(Promise.all([
        track.getDisplayWidth(), track.getDisplayHeight(), track.computeDuration(), track.computePacketStats()
      ]));
      if (this.stopped) throw new Error('Frame-bank loading cancelled');
      if (!Number.isFinite(duration) || duration <= 0 || !Number.isSafeInteger(packets.packetCount) || packets.packetCount <= 0) throw new Error('Video has no finite frames');
      if (Math.max(width, height) > this.device.limits.maxTextureDimension2D) throw new Error('Video dimensions exceed the GPU texture limit');
      const size=residentDimensions(width,height,maxHeight);
      const frameBytes=size.width*size.height*4;
      this.budget.check(frameBytes*(packets.packetCount+BANK_OUTPUTS));
      let allocatedFrames=BANK_OUTPUTS;
      for(let remaining=packets.packetCount;remaining>0;){
        const layout=atlasLayout(size.width,size.height,remaining,this.device.limits.maxTextureDimension2D);
        allocatedFrames+=layout.capacity;remaining-=layout.capacity;
      }
      // Reserve all sample surfaces before any allocation, including history.
      this.budget.check(frameBytes*allocatedFrames);
      this.width = size.width; this.height = size.height; this.fps = packets.averagePacketRate;
      const scaler=size.width!==width||size.height!==height?await getVideoFrameScaler(this.device):null;
      if(this.stopped)throw new Error('Frame-bank loading cancelled');
      progress({ frames: 0, total: packets.packetCount, bytes: 0 });
      for(let i=0;i<BANK_OUTPUTS;i++){
        this.budget.claim(frameBytes);this.bytes+=frameBytes;
        const output=this.device.createTexture({size:[size.width,size.height],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
        this.textures.push(output);this.outputs.push({texture:output,view:output.createView(),frameIndex:-1});
      }
      const sink = new VideoSampleSink(track);
      const samples = sink.samples();
      // Packed 2D regions avoid the driver's per-array-layer padding. Selection
      // copies one region on the GPU into that slot's stable output surface.
      let texture:GPUTexture|null=null,index=0,layout=atlasLayout(size.width,size.height,packets.packetCount,this.device.limits.maxTextureDimension2D);
      try {
      for await (const sample of samples) {
        this.decodedFrames++;
        try {
          if (this.stopped) throw new Error('Frame-bank loading cancelled');
          const frame = sample.toVideoFrame();
          try {
            if(!texture||index===layout.capacity){
              layout=atlasLayout(size.width,size.height,Math.max(1,packets.packetCount-this.frames.length),this.device.limits.maxTextureDimension2D);
              this.budget.claim(frameBytes*layout.capacity);
              this.bytes+=frameBytes*layout.capacity;
              texture=this.device.createTexture({
                size:[layout.width,layout.height],format:'rgba8unorm',
                usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT
              });
              this.textures.push(texture);index=0;
            }
            // Own the allocation before any later operation can throw.
            const origin:[number,number,number]=[(index%layout.columns)*size.width,Math.floor(index/layout.columns)*size.height,0];
            const resident = { texture,origin,pts: sample.timestamp,
              duration: sample.duration > 0 ? sample.duration : 1 / Math.max(1, this.fps) };
            this.frames.push(resident);
            if(scaler)scaler.copy(frame,texture,origin,size.width,size.height);
            else this.device.queue.copyExternalImageToTexture({ source:frame }, { texture,origin }, [size.width, size.height]);
            index++;
            this.uploadedFrames++;
          } finally { frame.close(); }
          if (this.frames.length % 16 === 0) {
            await this.device.queue.onSubmittedWorkDone();
            progress({ frames: this.frames.length, total: packets.packetCount, bytes: this.bytes });
          }
        } finally { sample.close(); }
      }
      } finally {
        // Mediabunny's iterator owns prefetched/last samples too. A normal
        // exhaustion or rejected next() does not invoke return() for us.
        await samples.return(undefined);
      }
      await this.device.queue.onSubmittedWorkDone();
      errorScopeOpen = false;
      const gpuError = await this.device.popErrorScope();
      if (gpuError) throw new Error(`GPU could not hold this clip: ${gpuError.message}`);
      if (this.stopped) throw new Error('Frame-bank loading cancelled');
      if (!this.frames.length) throw new Error('No decodable video frames');
      this.frames.sort((a, b) => a.pts - b.pts);
      const last = this.frames[this.frames.length - 1];
      this.duration = Math.max(duration, last.pts + last.duration) - this.frames[0].pts;
      this.ready = true;
      progress({ frames: this.frames.length, total: this.frames.length, bytes: this.bytes });
    } catch (error) {
      this.releaseFrames();
      throw error;
    } finally {
      if (errorScopeOpen) await this.device.popErrorScope().catch(() => null);
      input.dispose();
      this.input = null;
      this.loadMs = performance.now()-started;
    }
  }

  frameAt(seconds: number,consumer='default',batch?:GPUCommandEncoder|'on-draw'): ResidentFrame | null {
    if (!this.ready || this.stopped || !Number.isFinite(seconds)) return null;
    const remainder = seconds % this.duration;
    const wrapped = (remainder < 0 ? remainder + this.duration : remainder) + this.frames[0].pts;
    const index=residentFrameIndex(this.frames,wrapped),frame=this.frames[index];
    if(!frame)return null;
    let output=this.consumers.get(consumer);
    if(!output){
      output=this.outputs[this.consumers.size];
      if(!output)throw new Error(`Frame bank supports ${RACK_SLOT_COUNT} independent rack slots and one history sample.`);
      this.consumers.set(consumer,output);
    }
    const target=output;
    const result:ResidentFrame={texture:target.texture,view:target.view,pts:frame.pts,
      clipSeconds:frame.pts-this.frames[0].pts,duration:frame.duration};
    if(target.frameIndex===index)return result;
    const encode=(encoder:GPUCommandEncoder)=>{
      // A preview and PGM can sample the same slot within one submit.
      if(target.frameIndex===index||!this.ready||this.stopped)return;
      encoder.copyTextureToTexture({texture:frame.texture,origin:frame.origin},{texture:target.texture},[this.width,this.height]);
      target.frameIndex=index;
    };
    if(batch==='on-draw')result.encodeCopy=encode;
    else{
      const encoder=batch??this.device.createCommandEncoder();
      encode(encoder);
      if(!batch)this.device.queue.submit([encoder.finish()]);
    }
    return result;
  }

  private releaseFrames() {
    this.ready = false;
    for (const texture of this.textures) texture.destroy();
    this.textures=[];
    this.outputs=[];this.consumers.clear();
    this.frames = [];
    this.budget.release(this.bytes);
    this.bytes = 0;
  }

  /** Disposing a demuxer need not settle its outstanding metadata promises. */
  private untilDisposed<T>(pending: Promise<T>): Promise<T> {
    const signal=this.cancellation.signal;
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(new Error('Frame-bank loading cancelled'));
      if(signal.aborted){pending.catch(()=>{});abort();return;}
      signal.addEventListener('abort',abort,{once:true});
      pending.then(value=>{signal.removeEventListener('abort',abort);resolve(value);},error=>{
        signal.removeEventListener('abort',abort);reject(error);
      });
    });
  }

  dispose() {
    this.stopped = true;
    this.cancellation.abort();
    this.input?.dispose();
    this.releaseFrames();
  }
}
