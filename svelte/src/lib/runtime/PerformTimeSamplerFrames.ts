import { writable } from 'svelte/store';
import { ResidentFrameBank, ResidentMemoryBudget, type ResidentBankSource } from './timing/ResidentFrameBank';
import type { OwnedVideoFrame } from '$lib/rendering/webgpu/OwnedVideoFrame';
export const performPreparationBlocked = writable(false);

export interface SamplerFrameSource { name: string; url: string; file?: File }
type Entry = { id:number; source:SamplerFrameSource; bank:ResidentFrameBank; factor:number|null; loading:boolean; error:string|null; frames:number; total:number };
interface FramePreparationStatus {
  pending:number;usedBytes:number;frames:number;total:number;error:string|null;
  assets:Array<{id:number;name:string;loading:boolean;frames:number;total:number;error:string|null}>;
}

/** Shared resident assets with independent selections for every Perform slot. */
export class PerformTimeSamplerFrames implements ResidentBankSource {
  readonly status = writable<FramePreparationStatus>({pending:0,usedBytes:0,frames:0,total:0,error:null,assets:[]});
  private device:GPUDevice|null=null;
  private budget:ResidentMemoryBudget|null=null;
  private height=-1;
  private limit=0;
  private entries=new Map<File|string,Entry>();
  private selected:OwnedVideoFrame|null=null;
  private selectedKey:File|string|null=null;
  private slot:string|null=null;
  private revision=0;
  private selections=new Map<string,{key:File|string;frame:OwnedVideoFrame}>();
  private nextId=0;
  private published:FramePreparationStatus={pending:0,usedBytes:0,frames:0,total:0,error:null,assets:[]};

  readonly textureFor = (slot:string, source:SamplerFrameSource|null) => {
    const selected=this.selections.get(slot);
    return source && selected?.key===(source.file??source.url)?selected.frame:null;
  };
  get active() { return this.device !== null; }
  readonly sourceFactor=(source:File|string)=>this.entries.get(source)?.bank.stats.ready?1:null;
  sourceDuration(source:SamplerFrameSource){return this.entries.get(source.file??source.url)?.bank.duration??0;}
  sourceIdentity(source:SamplerFrameSource){const entry=this.entries.get(source.file??source.url);return entry?`resident:${entry.id}`:source.url;}

  takeBank(key: File | string, device: GPUDevice, height: number, budget: ResidentMemoryBudget) {
    return ResidentFrameBank.take(this.entries, key, device, height, budget);
  }

  update(device:GPUDevice|null,sources:readonly SamplerFrameSource[],height:number,limit:number,previous?:ResidentBankSource) {
    limit=Math.max(1,Math.floor(limit));
    if(device!==this.device||height!==this.height||limit!==this.limit) {
      this.dispose(); this.device=device; this.height=height; this.limit=limit;
      this.budget=new ResidentMemoryBudget(limit);
    }
    const wanted=new Set(sources.filter(s=>s.file||s.url).map(s=>s.file??s.url));
    for(const [key,entry] of this.entries)if(!wanted.has(key)) {
      entry.bank.dispose();this.entries.delete(key);
      for(const [slot,selection] of this.selections)if(selection.key===key)this.selections.delete(slot);
      if(this.selectedKey===key){this.selected=null;this.selectedKey=null;}
    }
    if(!device||!this.budget){this.publish();return;}
    for(const source of sources) {
      const key=source.file??source.url;
      if(!key||this.entries.has(key))continue;
      const retained=previous?.takeBank(key,device,height,this.budget);
      if(retained) {
        const {frames}=retained.bank.stats;
        this.entries.set(key,{id:++this.nextId,source,...retained,loading:false,error:null,frames,total:frames});
        continue;
      }
      const entry:Entry={id:++this.nextId,source,bank:new ResidentFrameBank(device,this.budget),factor:null,loading:true,error:null,frames:0,total:0};
      this.entries.set(key,entry);
      void entry.bank.load(key,p=>{
        if(this.entries.get(key)===entry){entry.frames=p.frames;entry.total=p.total;this.publish();}
      },height).catch(error=>{
        if(this.entries.get(key)===entry)entry.error=error instanceof Error?error.message:String(error);
      }).finally(()=>{
        if(this.entries.get(key)===entry){entry.loading=false;this.publish();}
      });
    }
    this.publish();
  }

  // Selection follows the audio clock. The renderer only copies a selected
  // region when this slot actually draws, using its existing command buffer.
  select(slot:string,source:SamplerFrameSource|null,seconds:number,rate=1):OwnedVideoFrame|null {
    this.slot=slot;
    const key=source?.file??source?.url;
    const entry=key?this.entries.get(key):null;
    const frame=entry?.bank.frameAt(seconds,slot,'on-draw');
    if(!entry||!frame){this.selections.delete(slot);this.selected=null;this.selectedKey=null;return null;}
    const previous=this.selections.get(slot);
    const changed=previous?.key!==key||previous?.frame.pts!==frame.pts;
    if(changed)this.revision++;
    this.selectedKey=key!;
    this.selected={view:frame.view,encodeCopy:frame.encodeCopy,pts:frame.pts,clipSeconds:frame.clipSeconds,
      frameId:changed?this.revision:previous!.frame.frameId,
      width:entry.bank.width,height:entry.bank.height,rate};
    this.selections.set(slot,{key:key!,frame:this.selected});
    return this.selected;
  }

  get diagnostics() {
    return {usedBytes:this.budget?.used??0,limit:this.limit,
      assets:[...this.entries.values()].map(e=>({id:e.id,name:e.source.name,loading:e.loading,error:e.error,...e.bank.stats})),
      selections:[...this.selections].map(([slot,s])=>({slot,name:this.entries.get(s.key)?.source.name,pts:s.frame.pts,frameId:s.frame.frameId})),
      selected:this.selected?{slot:this.slot,pts:this.selected.pts,frameId:this.selected.frameId}:null};
  }

  retryFailed() {
    for(const [key,entry] of this.entries)if(entry.error&&!entry.loading) {
      entry.bank.dispose();this.entries.delete(key);
      if(this.selectedKey===key){this.selected=null;this.selectedKey=null;}
    }
    this.publish();
  }

  dispose() {
    for(const entry of this.entries.values())entry.bank.dispose();
    this.entries.clear();this.selected=null;this.selectedKey=null;this.slot=null;
    this.selections.clear();
    this.device=null;this.budget=null;this.height=-1;this.limit=0;
    this.publish();
  }

  private publish() {
    performPreparationBlocked.set(this.active && [...this.entries.values()].some(e=>e.loading||!!e.error));
    const entries=[...this.entries.values()];
    const next={pending:entries.filter(e=>e.loading).length,
      assets:entries.map(e=>({id:e.id,name:e.source.name,loading:e.loading,frames:e.frames,total:e.total,error:e.error})),
      frames:entries.reduce((sum,e)=>sum+e.frames,0),total:entries.reduce((sum,e)=>sum+e.total,0),
      usedBytes:this.budget?.used??0,error:[...this.entries.values()].find(e=>e.error)?.error??null};
    if(next.pending!==this.published.pending||next.usedBytes!==this.published.usedBytes||next.error!==this.published.error||next.frames!==this.published.frames||next.total!==this.published.total||next.assets.length!==this.published.assets.length||next.assets.some((a,i)=>a.id!==this.published.assets[i]?.id||a.loading!==this.published.assets[i]?.loading)) {
      this.published=next;this.status.set(next);
    }
  }
}

export const performTimeSamplerFrames = new PerformTimeSamplerFrames();
export const performSamplerStatus = performTimeSamplerFrames.status;
