import { usesHistory } from '$lib/studio/score';
import { editing, renderAt, revision, program as editProgram } from '$lib/studio/session';
import {shotPulse,outputAttack} from '$lib/modules/musicDrive';
import {liveRack} from '$lib/modules/outputRack';
import {liveMusic,musicRevision} from '$lib/stores/outputMusic';
import { RACK_SLOT_IDS, slotIndexForId } from '$lib/modules/rackSlots';
import { get } from 'svelte/store';
import { videoLayers, currentRackModuleForSlot, currentRackSlotForModule } from '$lib/stores/rack';
import { pgmSource, queuedPgmSource, manualCutRequests, PGM_LAUNCH_QUANTIZE_BEATS, commitPgmCut, autoRandom, linearOrder } from '$lib/stores/pgm';
import { arrangementMode } from '$lib/arrangement/transportMode';
import { activeBankSlots } from '$lib/arrangement/clipEligibility';
import { timingSettings, timingStatus, timingLive, timingActive, timingSchedules, timingSceneStatus, timingCacheCapacity, timingSceneErrors, timingSceneFallbacks, DEFAULT_TIMING_BUDGET_GIB, type TimingLive } from '$lib/stores/timing';
import { arrangement, cuts, type Cut, type SceneClip } from '$lib/stores/arrangement';
import { resolveTimingSignal, timingInput, timingSignalStatus, timingSignalGrid } from '$lib/stores/timingSignals';
import { analysisBeatGrid, analysisOnsets } from '$lib/stores/triggerLane';
import { midiChannels } from '$lib/stores/midiChannels';
import { audioEngine } from '$lib/audio';
import { buildTimingSchedule, sampleTimingSchedule, programTimeline, type TimingSignal, type TimingSchedule, type TimingTriggerConfig } from './triggers';
import type { ClipTiming } from './envelope';
import { defaultClipTiming } from './envelope';
import { ResidentFrameBank, ResidentMemoryBudget, ResidentCapacityError, type ResidentBankSource } from './ResidentFrameBank';
import { StreamingFrameSource } from './StreamingFrameSource';
import { videoPool } from '$lib/media/VideoPool';
import { advanceClipTiming, timingOutputFrame } from './clock';
import { TimingTimeSampler } from './sampler';
import { identifyInterpolation, meetsSlowMotionFrameRate } from './interpolation';
import { allowTimingClip, RIFE_RAMP_ONLY } from '$lib/stores/timing';
import { effectiveClipTiming, effectiveTimingTrigger, timingPgmFollowsTriggers, timingSlotEnabled } from '$lib/stores/timing';
import { normalizeTimingRamp } from './rampPresets';
import type { SpeedRampSourceState } from '$lib/runtime/speedramp';
import type { TimelineFrame } from '$lib/transport';
import type { TimingTexture } from './contracts';
import type { VideoLayer } from '$lib/engine/contracts';
import { mediaRuntime } from '$lib/runtime/media/MediaRuntime';
import type { UpcomingSceneClip } from '$lib/runtime/media/PreparedSceneClips';
import type { TimingSettings } from '$lib/stores/timing';
import { timingOriginalSceneClips } from './sceneOriginals';
import { slotPreparation, scenePreparation, type PreparationProgress, preparedSlowMotionFile, prepareSlowMotionFile, originalSlowMotionFile, resumeInterpolationJob, rampUsesRealtime, clearRealtimeFailure } from './preparation';

type FrameView = Pick<TimingTexture,'view'|'pts'|'clipSeconds'|'encodeCopy'>;

const preparedEffect=(config:ClipTiming)=>config.effect==='off'?config.lastEffect??'ramp':config.effect;

/** Owns resident banks; AppLoop owns time and WebGpuEngine owns presentation. */
type TimingAsset={bank:ResidentFrameBank|StreamingFrameSource;factor:number|null;source:VideoLayer|SceneClip;requiredBytes:number;loading:boolean;error:string|null;retainReady:boolean};
export class TimingRuntime implements ResidentBankSource {
  private assets=new Map<File|string,TimingAsset>();
  private originalAssets=new Map<File|string,TimingAsset>();
  private sceneInterpolationWanted=new Set<File>();
  private sceneVariants=new Map<File,{source:SceneClip|null;loading:boolean;error:string|null;fallbackError?:string;jobId?:string;progress?:PreparationProgress}>();
  private stopSections:(()=>void)|null=null;
  private banks = new Map<string, { source: VideoLayer; bank: ResidentFrameBank|StreamingFrameSource; clock: SpeedRampSourceState | null; factor: number | null }>();
  private normalized = new WeakMap<ClipTiming, ClipTiming>();
  private samplers = new Map<string,TimingTimeSampler>();
  private selected = new Map<string, TimingTexture>();
  private budget = new ResidentMemoryBudget(DEFAULT_TIMING_BUDGET_GIB * 2 ** 30);
  private device: GPUDevice | null = null;
  private active = false;
  private generation = 0;
  private queue: Promise<void> = Promise.resolve();
  private stopSources: (() => void) | null = null;
  private stopSettings: (() => void) | null = null;
  private stopPreparation: (() => void) | null = null;
  private lastOutput = -1;
  private lastSettings: unknown;
  private lastTransportGeneration = -1;
  private signalKey: unknown[] = [];
  private signal: TimingSignal | null = null;
  private triggerSignals = new Map<TimingTriggerConfig,TimingSignal>();
  private plans = new Map<string,{config:ClipTiming;signal:TimingSignal;trigger:unknown;schedule:TimingSchedule}>();
  private defaults = new Map<string,ClipTiming>();
  private preloadHeight=0;
  private program: { at: number; deck: number }[] = [];
  private programDirty = true;
  private programOrder = '';
  private programBank: string | null = null;
  private programSelection = '';
  private pgmSignals = new Map<string,TimingSignal>();
  private pgmGeneration = -1;
  private pgmLastSlot: string | null = null;
  private pgmReplayCuts: readonly Cut[] | null = null;
  private pgmReplay = false;
  private manualGeneration = -1;
  private manualSerial: number | null = null;
  private manualPending = false;
  private manualQueued: string | null = null;
  private manualPgm: string | null = null;
  private manualHoldUntil = -Infinity;
  private offlineExport=false;
  private sceneOriginalKey: unknown[] = [];
  private sceneOriginalClips: UpcomingSceneClip[] = [];

  upcomingOriginalClips(changes: readonly UpcomingSceneClip[], settings: TimingSettings, at: number, bpm: number) {
    const durationFor=(source:File|string)=>this.originalAssets.get(source)?.bank.duration??0;
    const key:unknown[]=[settings,at,bpm,this.signalKey,...changes.flatMap(({slotId,clip})=>[
      slotId,clip.file??clip.url,durationFor(clip.file??clip.url)
    ])];
    if(key.length===this.sceneOriginalKey.length&&key.every((v,i)=>v===this.sceneOriginalKey[i]))return this.sceneOriginalClips;
    this.sceneOriginalKey=key;
    this.sceneOriginalClips=timingOriginalSceneClips(changes,settings,at,
      trigger=>resolveTimingSignal(trigger,bpm,Math.ceil((at+1)/300)*300),durationFor);
    return this.sceneOriginalClips;
  }

  readonly textureFor = Object.assign((slot: string) => this.selected.get(slot) ?? null,{
    isDisabled:(slot:string)=>!timingSlotEnabled(get(timingSettings),slot)
  });
  private readonly sourceResidentFactor=(source:File|string)=>{
    const asset=this.assets.get(source);
    // Only resident sources may land before the new HTML decoder is attached.
    // Streaming originals retain the existing staged first-frame commit.
    return this.active&&asset?.bank instanceof ResidentFrameBank&&asset.bank.stats.ready?asset.factor:null;
  };

  get hasResidentBanks() { return this.assets.size > 0; }

  takeBank(key: File | string, device: GPUDevice, height: number, budget: ResidentMemoryBudget) {
    return ResidentFrameBank.take(this.assets, key, device, height, budget);
  }

  setActive(active: boolean, device: GPUDevice | null, previous?: ResidentBankSource) {
    // The workspaces share one capacity limit. Inactive Timing textures must
    // not sit outside Perform's resident budget or start loads via subscriptions.
    if (!active) {
      if (this.device || this.active) this.dispose();
      return;
    }
    if (device !== this.device) {
      this.dispose(); this.device = device;
      // Subscribing to videoLayers immediately reconciles the entire bank.
      // Use the current limits before it can queue an obsolete first load.
      const settings = get(timingSettings);
      this.preloadHeight = settings.preloadHeight;
      this.budget = new ResidentMemoryBudget(Math.floor(settings.budgetGiB * 2**30));
    }
    if (active !== this.active) {
      // Returning from Perform joins the current song position; never replay a
      // potentially hour-long gap through the newly edited ramp on one frame.
      for (const entry of this.banks.values()) entry.clock = null;
      this.lastOutput = -1;
      this.active = active;
      if (!active) this.cancelPendingLoads();
      timingActive.set(active);
    }
    mediaRuntime.setResidentSourceFactor(active&&device?this.sourceResidentFactor:null);
    if (!active || !device) return;
    if (!this.stopSources) {
      if (previous) this.reconcile(previous);
      this.stopSources = videoLayers.subscribe(() => this.reconcile());
    }
    if (!this.stopPreparation) {
      let previous='';
      this.stopPreparation=slotPreparation.subscribe(states=>{
        const key=Object.entries(states).map(([slot,p])=>`${slot}:${p.state}`).join(',');
        if(key!==previous){previous=key;queueMicrotask(()=>{if(this.active)this.reconcile();});}
      });
    }
    if (!this.stopSections) this.stopSections = arrangement.subscribe(()=>this.prewarmScenes());
    if (!this.stopSettings) this.stopSettings = timingSettings.subscribe(settings => {
      if (settings.budgetGiB*2**30 !== this.budget.limit || settings.preloadHeight!==this.preloadHeight) {
        this.clearBanks();
        this.preloadHeight=settings.preloadHeight;
        this.budget = new ResidentMemoryBudget(Math.floor(settings.budgetGiB*2**30));
      }
      this.reconcile();
    });
    this.reconcile();
  }

  private reconcile(previous?: ResidentBankSource) {
    if (!this.device) return;
    if(this.active)for(const [slot,p] of Object.entries(get(slotPreparation))){
      const config=effectiveClipTiming(get(timingSettings),slot);
      if(rampUsesRealtime(slot,p.original)||(config.effect!=='off'&&config.effect!=='ramp'))void mediaRuntime.registerModuleFileClip(slot,originalSlowMotionFile(p.original));
    }
    const sources = get(videoLayers);
    for (const [slot, current] of this.banks) {
      if (sources[slot] !== current.source) {
        this.samplers.delete(slot);
        this.banks.delete(slot); this.selected.delete(slot);
        this.plans.delete(slot);this.programDirty=true;
        timingStatus.update(s => { const next = {...s}; delete next[slot]; return next; });
      }
    }
    if (!this.active) return;
    for (const [slot, source] of Object.entries(sources)) {
      if (!source) continue;
      let current=this.banks.get(slot);
      const config=effectiveClipTiming(get(timingSettings),slot);
      const effect=config.effect==='off'?config.lastEffect??'ramp':config.effect;
      const realtime=effect==='ramp'&&rampUsesRealtime(slot,source.file);
      const original=(effect!=='ramp'&&effect!=='timesampler')||realtime;
      if(original&&source.file&&originalSlowMotionFile(source.file)!==source.file){
        void mediaRuntime.registerModuleFileClip(slot,originalSlowMotionFile(source.file));continue;
      }
      const sourceFps=current?.bank.stats.fps;
      if(current&&(current.bank instanceof StreamingFrameSource)!==original){
        videoPool.get(slot)?.pause();
        this.banks.delete(slot);this.selected.delete(slot);current=undefined;
      }
      if(effect==='ramp'&&!realtime&&get(slotPreparation)[slot]?.state==='working'){videoPool.get(slot)?.pause();continue;}
      if(source.file&&effect==='ramp'&&!realtime&&sourceFps&&!meetsSlowMotionFrameRate(sourceFps)){
        if(!get(slotPreparation)[slot])void mediaRuntime.registerModuleFileClip(slot,source.file);
        continue;
      }
      if(current)continue;
      const asset=this.assetFor(source,original,original||effect==='ramp',previous);
      const entry = { source, bank: asset.bank, clock: null, factor: asset.factor };
      this.banks.set(slot,entry);
      const stats=asset.bank.stats;
      timingStatus.update(s=>({...s,[slot]:asset.factor!==null?{state:'ready',frames:stats.frames,total:stats.frames,bytes:stats.bytes,fps:stats.fps,interpolationFactor:asset.factor}:{state:'queued',frames:0,total:0,bytes:0}}));
    }
    this.prewarmScenes(previous);
  }

  /** Cache by the actual file identity: section swaps reuse decoded GPU frames. */
  private assetFor(source:VideoLayer|SceneClip,original=false,retainReady=true,previous?:ResidentBankSource){
    const key=source.file??source.url;
    const cache=original?this.originalAssets:this.assets;
    const existing=cache.get(key);if(existing){existing.retainReady ||= retainReady;return existing;}
    const retained=original?undefined:previous?.takeBank(key,this.device!,this.preloadHeight,this.budget);
    const bank=original?new StreamingFrameSource():retained?.bank??new ResidentFrameBank(this.device!,this.budget);
    const asset:TimingAsset={source,bank,factor:retained?.factor??null,requiredBytes:0,loading:retained?.factor==null,error:null,retainReady};
    cache.set(key,asset);
    this.publishCapacity();
    // A bank returning from Timing already has verified interpolation metadata.
    if(!asset.loading){
      timingSceneStatus.update(s=>({...s,[source.name]:{state:'ready'}}));
      this.lastOutput=-1;
      return asset;
    }
    const generation=this.generation,height=this.preloadHeight;
    timingSceneStatus.update(s=>({...s,[source.name]:{state:'loading'}}));
    const load=async()=>{
      if(generation!==this.generation||cache.get(key)!==asset)return;
      try{
        const progress=(p:import('./ResidentFrameBank').BankProgress)=>{
          if(generation!==this.generation)return;
          for(const [slot,entry] of this.banks)if(entry.bank===asset.bank)timingStatus.update(s=>({...s,[slot]:{state:'loading',...p}}));
          this.publishCapacity();
        };
        if(asset.bank instanceof StreamingFrameSource)await asset.bank.load(key);
        else if(!retained)await asset.bank.load(key,progress,height);
        if(generation!==this.generation||cache.get(key)!==asset)return;
        const stats=asset.bank.stats;
        asset.factor=await identifyInterpolation(key,stats.fps);
        if(generation!==this.generation)return;
        for(const [slot,entry] of this.banks)if(entry.bank===asset.bank){entry.factor=asset.factor;timingStatus.update(s=>({...s,[slot]:{state:'ready',frames:stats.frames,total:stats.frames,bytes:stats.bytes,fps:stats.fps,interpolationFactor:asset.factor!}}));}
        timingSceneStatus.update(s=>({...s,[source.name]:{state:'ready'}}));this.lastOutput=-1;
      if(!meetsSlowMotionFrameRate(stats.fps)&&source.file)queueMicrotask(()=>{if(generation===this.generation)this.reconcile();});
      }catch(error){
        if(generation!==this.generation)return;
        const message=error instanceof Error?error.message:String(error);
        asset.error=message;
        asset.requiredBytes=error instanceof ResidentCapacityError?error.requiredBytes:0;
        timingSceneStatus.update(s=>({...s,[source.name]:{state:'error',message}}));
        for(const [slot,entry] of this.banks)if(entry.bank===asset.bank)timingStatus.update(s=>({...s,[slot]:{state:'error',frames:0,total:0,bytes:0,requiredBytes:error instanceof ResidentCapacityError?error.requiredBytes:undefined,message}}));
      }finally{
        if(generation===this.generation && cache.get(key)===asset){asset.loading=false;this.publishCapacity();}
      }
    };
    // Original metadata reads never wait for a ramp's whole-frame GPU upload.
    // Only resident loading uses GPU error scopes and must remain serial.
    if(original)void load();else this.queue=this.queue.catch(()=>{}).then(load);
    return asset;
  }
  private prewarmScenes(previous?:ResidentBankSource){
    if(!this.active||!this.device)return;
    const wanted=new Set<File|string>(),originalWanted=new Set<File|string>();
    for(const asset of this.assets.values())asset.retainReady=false;
    for(const [slot,source] of Object.entries(get(videoLayers)))if(source){
      const effect=preparedEffect(effectiveClipTiming(get(timingSettings),slot)),key=source.file??source.url;
      (['ramp','timesampler'].includes(effect)&&!(effect==='ramp'&&rampUsesRealtime(slot,source.file))?wanted:originalWanted).add(key);
      const asset=this.assets.get(key);if(asset&&effect==='ramp')asset.retainReady=true;
    }
    const originals=new Set<File>(),gpuOriginals=new Set<File>(),enabledOriginals=new Set<File>();
    for(const section of get(arrangement)){
      // PLAY recalls the recorded snapshot when present; warm that same scene
      // and its own effects rather than the current rack's settings.
      const replay=get(arrangementMode)==='play';
      const scene=replay?section.deckSnapshot?.scene??section.scene:section.scene??section.deckSnapshot?.scene;
      const settings=replay?section.deckSnapshot?.timing??get(timingSettings):get(timingSettings);
      for(const [slot,source] of Object.entries(scene?.slots??{}))if(source&&(source.file||source.url)){
        let variant=source;
        if(source.file&&preparedEffect(effectiveClipTiming(settings,slot))==='ramp'){
          originals.add(source.file);
          if(settings.gpuInterpolation!==false&&settings.deckInterpolation?.[slot]!==false)enabledOriginals.add(source.file);
        }
        if(source.file&&preparedEffect(effectiveClipTiming(settings,slot))==='ramp'&&!rampUsesRealtime(slot,source.file,settings)){
          const file=source.file;gpuOriginals.add(file);
          let entry=this.sceneVariants.get(file);
          const recovered=preparedSlowMotionFile(file);
          // Reuse prepared scenes during the switch itself. Waiting for the
          // promise here would let the previous owner release its bank first.
          if (recovered && (!entry || entry.error)) {
            entry = { source: { ...source, file: recovered }, error: null, loading: false };
            this.sceneVariants.set(file, entry);
          }
          if(!entry){
            entry={source:null,loading:true,error:null};this.sceneVariants.set(file,entry);
            const current=entry,generation=this.generation;
            void prepareSlowMotionFile(file,p=>{
              if(generation===this.generation && this.sceneVariants.get(file)===current){current.progress=p;if(p.jobId)current.jobId=p.jobId;this.publishCapacity();}
            }).then(prepared=>{
              if(generation!==this.generation||this.sceneVariants.get(file)!==current)return;
              current.source={...source,file:prepared};current.loading=false;
              this.prewarmScenes();
            }).catch(error=>{
              if(generation!==this.generation||this.sceneVariants.get(file)!==current)return;
              current.error=error instanceof Error?error.message:String(error);current.source=null;current.loading=false;
              this.reconcile();
            });
          }
          if(!entry.source){
            // A shared preparation promise may still be resolving while a
            // rack recall changes sources; retain its already decoded bank.
            for(const [key,asset] of this.assets)if(asset.source.file&&originalSlowMotionFile(asset.source.file)===file){
              wanted.add(key);asset.retainReady=true;
            }
            continue;
          }
          variant=entry.source;
        }
        const effect=preparedEffect(effectiveClipTiming(settings,slot));
        const realtime=effect==='ramp'&&rampUsesRealtime(slot,source.file,settings);
        if(realtime&&source.file)variant={...source,file:originalSlowMotionFile(source.file)};
        const original=!['ramp','timesampler'].includes(effect)||realtime;
        (original?originalWanted:wanted).add(variant.file??variant.url);
        this.assetFor(variant,original,original||preparedEffect(effectiveClipTiming(settings,slot))==='ramp',previous);
      }
    }
    this.sceneInterpolationWanted=enabledOriginals;
    for(const [file,entry] of this.sceneVariants)if(!originals.has(file)||(!gpuOriginals.has(file)&&!entry.fallbackError))this.sceneVariants.delete(file);
    for(const [key,asset] of this.assets)if(!wanted.has(key)){asset.bank.dispose();this.assets.delete(key);}
    for(const [key,asset] of this.originalAssets)if(!originalWanted.has(key)){asset.bank.dispose();this.originalAssets.delete(key);}
    this.publishCapacity();
  }

  private publishCapacity(){
    const assets=[...this.assets.values(),...this.originalAssets.values()];
    const preparing:Record<string,PreparationProgress & {error?:string}>={};
    for(const [file,entry] of this.sceneVariants)if(entry.loading||entry.error){
      let name=file.name,index=1;while(name in preparing)name=`${file.name} (${++index})`;
      preparing[name]={...(entry.progress??{stage:'checking-clip',completed:0,total:0}),error:entry.error??undefined};
    }
    scenePreparation.set(preparing);
    timingCacheCapacity.set({usedBytes:this.budget.used,
      requiredBytes:this.budget.used+assets.reduce((total,asset)=>total+asset.requiredBytes,0),
      pending:assets.filter(asset=>asset.loading).length+[...this.sceneVariants.values()].filter(variant=>variant.loading).length});
    const fallbacks:Record<string,string>={};
    for(const [file,v] of this.sceneVariants)if(v.fallbackError&&this.sceneInterpolationWanted.has(file)){
      let name=file.name,index=1;while(name in fallbacks)name=`${file.name} (${++index})`;fallbacks[name]=v.fallbackError;
    }
    timingSceneFallbacks.set(fallbacks);
    timingSceneErrors.set(Object.fromEntries([
      ...assets.filter(asset=>asset.error).map(asset=>[asset.source.name,asset.error!]),
      ...[...this.sceneVariants].filter(([,variant])=>variant.error).map(([file,variant])=>[file.name,variant.error!])
    ]));
  }

  private cancelPendingLoads() {
    // Keep expensive ramp banks for returning to Timing. Sampler-only banks
    // are released before Perform builds its originals, avoiding duplicate
    // residency and a reduced budget that could force Perform into live seeks.
    this.generation++;
    const cancelled = new Set<ResidentFrameBank | StreamingFrameSource>();
    const names = new Set<string>();
    for (const cache of [this.assets, this.originalAssets]) {
      for (const [key, asset] of cache) if (asset.loading || !asset.retainReady) {
        cancelled.add(asset.bank); names.add(asset.source.name);
        asset.bank.dispose(); cache.delete(key);
      }
    }
    for (const [file, variant] of this.sceneVariants) if (variant.loading) {
      this.sceneVariants.delete(file); names.add(file.name);
    }
    for (const [slot, entry] of this.banks) if (cancelled.has(entry.bank)) {
      this.banks.delete(slot); this.selected.delete(slot);
      this.samplers.delete(slot); this.plans.delete(slot);
      timingStatus.update(s => { const next = {...s}; delete next[slot]; return next; });
    }
    timingSceneStatus.update(s => Object.fromEntries(Object.entries(s).filter(([name]) => !names.has(name))));
    this.programDirty = true;
    this.publishCapacity();
  }

  retry(slot: string) {
    const failed=this.banks.get(slot)?.bank;
    for(const cache of [this.assets,this.originalAssets])for(const [key,asset] of cache)if(asset.bank===failed){asset.bank.dispose();cache.delete(key);}
    for(const [id,entry] of this.banks)if(entry.bank===failed){this.banks.delete(id);this.selected.delete(id);}
    this.reconcile();
  }

  async retryScenes() {
    const generation=this.generation;
    for(const cache of [this.assets,this.originalAssets])for(const [key,asset] of cache)if(asset.error){
      asset.bank.dispose();cache.delete(key);
      for(const [slot,entry] of this.banks)if(entry.bank===asset.bank){
        this.banks.delete(slot);this.selected.delete(slot);this.plans.delete(slot);this.programDirty=true;
      }
    }
    await Promise.all([...this.sceneVariants].filter(([,entry])=>entry.error||entry.fallbackError).map(async([file,entry])=>{
      entry.error=null;entry.loading=true;this.publishCapacity();
      try {
        if(entry.jobId)await resumeInterpolationJob(entry.jobId);
        clearRealtimeFailure(file);
        if(generation===this.generation && this.sceneVariants.get(file)===entry)this.sceneVariants.delete(file);
      } catch(error) {
        if(generation===this.generation && this.sceneVariants.get(file)===entry){
          if(entry.fallbackError)entry.fallbackError=error instanceof Error?error.message:String(error);else entry.error=error instanceof Error?error.message:String(error);entry.loading=false;
        }
      }
    }));
    if(generation===this.generation){this.reconcile();this.publishCapacity();}
  }

  private updatePgmSignals(frame: TimelineFrame) {
    const replay=get(arrangementMode)==='play';
    const reset=frame.generation!==this.pgmGeneration||replay!==this.pgmReplay;
    this.pgmGeneration=frame.generation;this.pgmReplay=replay;
    if(reset){this.pgmSignals.clear();this.pgmLastSlot=null;this.pgmReplayCuts=null;}
    const signalFor=(events:{time:number;strength:number}[]):TimingSignal=>({
      ...this.signal!,label:'PGM SOURCE',missing:undefined,channels:[{name:'pgm',events}],
    });
    if(replay){
      const recorded=get(cuts);
      if(recorded===this.pgmReplayCuts)return;
      this.pgmReplayCuts=recorded;
      for(const [i,slot] of RACK_SLOT_IDS.entries()){
        this.pgmSignals.set(slot,signalFor(recorded.filter(c=>c.slotIndex===i).map(c=>({
          time:c.timeSeconds??c.step/4*60/this.signal!.bpm,strength:1,
        }))));
      }
    }else if(frame.playing){
      const slot=currentRackSlotForModule(get(pgmSource));
      if(slot&&slot!==this.pgmLastSlot){
        this.pgmLastSlot=slot;
        const events=this.pgmSignals.get(slot)?.channels[0]?.events??[];
        this.pgmSignals.set(slot,signalFor([...events,{time:frame.positionSeconds,strength:1}]));
      }
    }
  }

  tick(frame: TimelineFrame) {
    if(this.offlineExport)return;
    this.sampleFrame(frame);
  }

  /** Reuse the playback clock while native export decodes one output frame at a time. */
  beginNativeExport() {
    if(this.offlineExport)throw new Error('A native export is already running.');
    this.offlineExport=true;
    this.samplers.clear();
    for(const entry of this.banks.values())entry.clock=null;
    return {
      sample:(frame:TimelineFrame,slot:string)=>{
        this.sampleFrame(frame);
        const entry=this.banks.get(slot),selected=this.selected.get(slot);
        if(!entry||!selected)throw new Error(`Source ${slot} is not ready for native export.`);
        return {source:entry.source.file??entry.source.url,name:entry.source.file?.name??entry.source.name,
          seconds:selected.requestedSeconds,duration:entry.bank.duration,fps:entry.bank.stats.fps,prepared:(entry.factor??1)>1};
      },
      release:()=>{this.offlineExport=false;this.samplers.clear();this.lastOutput=-1;for(const entry of this.banks.values())entry.clock=null;},
    };
  }

  private editRevision=-1;
  private nextEditSwitch=Infinity;
  private lastEditFrame:TimelineFrame|null=null;
  private sampleEdit(frame:TimelineFrame,settings:TimingSettings) {
    const out=Math.floor(frame.positionSeconds*settings.outputFps+1e-6);
    const sameTick=!this.offlineExport && out===this.lastOutput && this.editRevision===revision+musicRevision
      && frame.generation===this.lastTransportGeneration && settings===this.lastSettings;
    if(sameTick && frame.positionSeconds<this.nextEditSwitch&&
      !(frame.playing&&editProgram&&outputAttack(liveRack,editProgram.main.slot,liveMusic,
        this.lastEditFrame,frame,editProgram.main)))return;
    const scene=renderAt(frame.positionSeconds);
    if(!scene||!this.device)return;
    this.editRevision=revision+musicRevision;
    scene.pulse=shotPulse(liveMusic,frame,scene.main.look);
    this.nextEditSwitch=scene.nextSwitch;
    this.lastEditFrame=frame;
    this.lastOutput=out;this.lastTransportGeneration=frame.generation;this.lastSettings=settings;
    // Independent views for both sides of the edit and temporal effects.
    // WebGpuEngine stages only the views required by a scheduled draw.
    const primary=RACK_SLOT_IDS[scene.a.slot],secondary=scene.b&&RACK_SLOT_IDS[scene.b.slot];
    this.selected.delete('studio-history');
    for(const [slot,entry] of this.banks){
      // Between ticks only refresh the shot(s) on air. All other previews
      // retain their existing textures until the next regular frame.
      if(sameTick && slot!==primary && slot!==secondary)continue;
      const {bank}=entry;
      if(!bank.stats.ready||entry.factor===null)continue;
      const seconds=slot===primary?scene.seconds:slot===secondary?scene.second:frame.positionSeconds%bank.duration;
      const staged=bank instanceof ResidentFrameBank;
      if(staged)videoPool.get(slot)?.pause();
      const pic:FrameView|null=staged?bank.frameAt(seconds,slot,'on-draw'):bank.frameAt(seconds,slot,frame,slot===primary?scene.rate:slot===secondary?scene.incomingRate:1);
      if(!pic)continue;
      const texture:TimingTexture={view:pic.view,encodeCopy:pic.encodeCopy,pts:pic.pts,clipSeconds:pic.clipSeconds,requestedSeconds:seconds,width:bank.width,
        height:bank.height,effect:'ramp',samplePath:staged?'resident-frame-bank':'cached-video-texture'};
      this.selected.set(slot,texture);
      if(staged&&slot===primary&&usesHistory(scene.main.look)){
        const old=bank.frameAt(scene.history,'studio-history','on-draw');
        if(old)this.selected.set('studio-history',{...texture,view:old.view,encodeCopy:old.encodeCopy,
          pts:old.pts,clipSeconds:old.clipSeconds,requestedSeconds:scene.history});
      }
    }
    const target=RACK_SLOT_IDS[scene.main.slot];
    const module=currentRackModuleForSlot(target);
    const display=this.selected.get(target);
    if(module&&display&&get(pgmSource)!==module)commitPgmCut(module);
    // Update the transport from the texture actually presented, once per output
    // frame. No additional sampling or readback from the GPU is needed.
    if(display&&!this.offlineExport){
      const duration=this.banks.get(target)!.bank.duration;
      const rate=scene.mix===1&&scene.b?scene.incomingRate:scene.rate;
      timingLive.set({[target]:{sourceSeconds:display.pts,pts:display.pts,rate,
        sourceDurationSeconds:duration,phase:duration>0?display.pts/duration:0,
        state:'continuous',time:frame.positionSeconds,beat:frame.beatPosition}});
    }
  }

  private sampleFrame(frame:TimelineFrame) {
    if (!this.active) return;
    if(editing()){
      const settings=get(timingSettings);
      // Gate rendering by output frame in sampleEdit, but preserve the exact
      // song position. Rounding a seek down can show the previous shot forever.
      this.sampleEdit(frame,settings);
      return;
    }
    if(frame.generation!==this.manualGeneration){
      this.manualGeneration=frame.generation;this.manualPending=false;
      this.manualQueued=null;this.manualPgm=null;this.manualHoldUntil=-Infinity;
    }
    const serial=get(manualCutRequests),pgm=get(pgmSource),queued=get(queuedPgmSource);
    const requested=this.manualSerial!==null&&serial!==this.manualSerial;
    this.manualSerial=serial;
    if(requested)this.manualPending=true;
    if(queued)this.manualQueued=queued;
    if(!queued&&this.manualPending){
      const landed=this.manualQueued?pgm===this.manualQueued:requested&&pgm!==this.manualPgm;
      if(landed){
        const sourceBpm=frame.bpm/Math.max(.01,frame.playbackRate);
        // Musical-source mode disables the independent PGM interval. Give a
        // hand cut one complete bar, then accept only a new automatic burst.
        this.manualHoldUntil=frame.positionSeconds+PGM_LAUNCH_QUANTIZE_BEATS*60/sourceBpm;
      }
      this.manualPending=false;this.manualQueued=null;
    }
    this.manualPgm=pgm;
    const settings = get(timingSettings);
    frame = timingOutputFrame(frame, settings.outputFps);
    const output = Math.floor(frame.positionSeconds*settings.outputFps+1e-6);
    let updateOutput = output !== this.lastOutput || settings !== this.lastSettings || frame.generation !== this.lastTransportGeneration;
    const key=[settings.trigger,settings.deckTriggers,get(timingInput),get(analysisBeatGrid),get(analysisOnsets),get(midiChannels),audioEngine.getUploadedTrackLoadGeneration(),frame.bpm/Math.max(.01,frame.playbackRate),Math.ceil((frame.positionSeconds+1)/300)];
    if(!this.signal||key.some((v,i)=>v!==this.signalKey[i])){
      updateOutput=true;
      this.signalKey=key;
      this.triggerSignals.clear();
      this.signal=resolveTimingSignal(settings.trigger,frame.bpm/Math.max(.01,frame.playbackRate),Math.ceil((frame.positionSeconds+1)/300)*300);
      timingSignalStatus.set({label:this.signal.label,missing:this.signal.missing,channels:this.signal.channels.map(c=>c.name)});
      timingSignalGrid.set({beats:this.signal.beats,bpm:this.signal.bpm});
    }
    if(RACK_SLOT_IDS.some(slot=>effectiveTimingTrigger(settings,slot).source==='pgm'))this.updatePgmSignals(frame);
    const live: Record<string,TimingLive> = {};
    for (const [slot, entry] of this.banks) {
      if(entry.bank instanceof ResidentFrameBank)videoPool.get(slot)?.pause();
      if(!timingSlotEnabled(settings,slot)){
        this.selected.delete(slot);videoPool.get(slot)?.pause();continue;
      }
      if (!entry.bank.stats.ready || entry.factor === null) continue;
      if(!this.defaults.has(slot))this.defaults.set(slot,defaultClipTiming(slot));
      const stored = effectiveClipTiming(settings,slot);
      const trigger = effectiveTimingTrigger(settings,slot);
      let signal=this.signal;
      if(settings.scope==='deck'){
        const cached=this.triggerSignals.get(trigger);
        signal=cached??resolveTimingSignal(trigger,frame.bpm/Math.max(.01,frame.playbackRate),Math.ceil((frame.positionSeconds+1)/300)*300);
        if(!cached)this.triggerSignals.set(trigger,signal);
      }
      if(trigger.source==='pgm'){
        if(!this.pgmSignals.has(slot))this.pgmSignals.set(slot,{...signal,missing:undefined,channels:[{name:'pgm',events:[]}]});
        signal=this.pgmSignals.get(slot)!;
      }
      let config = this.normalized.get(stored);
      if (!config) {
        config = { ...stored, ramp: normalizeTimingRamp(stored.ramp) };
        this.normalized.set(stored, config);
      }
      // Settings can be restored or changed while the workspace is inactive or
      // verification is pending. Recheck at the playback boundary as well.
      if (entry.factor > 1 && config.effect === 'stutter') {
        allowTimingClip(slot, entry.factor, config);
        if (get(timingStatus)[slot]?.state !== 'error') {
          timingStatus.update(s => ({...s,[slot]:{...s[slot],state:'error',message:RIFE_RAMP_ONLY}}));
        }
        this.selected.delete(slot);
        entry.clock = null;
        continue;
      }
      allowTimingClip(slot, entry.factor, config);
      if (get(timingStatus)[slot]?.state === 'error') {
        const stats = entry.bank.stats;
        timingStatus.update(s => ({...s,[slot]:{state:'ready',frames:stats.frames,total:stats.frames,bytes:stats.bytes,fps:stats.fps,interpolationFactor:entry.factor!}}));
        updateOutput = true;
      }
      const seed = [...slot].reduce((n,c)=>n+c.charCodeAt(0),0);
      const slotIndex=slotIndexForId(slot)??0;
      let plan=this.plans.get(slot);
      if(!plan||plan.config!==config||plan.signal!==signal||plan.trigger!==trigger||plan.schedule.duration!==entry.bank.duration){
        plan={config,signal,trigger,schedule:buildTimingSchedule(config,trigger,signal,slotIndex,entry.bank.duration)};
        this.plans.set(slot,plan);
        this.programDirty = true;
        timingSchedules.update(s=>({...s,[slot]:plan!.schedule.bursts}));
        updateOutput=true;
      }
      const continuous=trigger.source==='continuous';
      const oldClock=continuous&&config.effect!=='timesampler'?advanceClipTiming(entry.clock,frame,config,entry.bank.duration,seed):null;
      if(oldClock)entry.clock=oldClock.state;else entry.clock=null;
      let sampler=this.samplers.get(slot);
      if(config.effect==='timesampler'&&!sampler){sampler=new TimingTimeSampler();this.samplers.set(slot,sampler);}
      if(config.effect!=='timesampler')this.samplers.delete(slot);
      const passThrough=config.effect==='off';
      const clock=passThrough?{sourceTimelineSeconds:plan.schedule.initialSource+frame.positionSeconds,sourceSeconds:((plan.schedule.initialSource+frame.positionSeconds)%entry.bank.duration+entry.bank.duration)%entry.bank.duration,rate:1,phase:0}:config.effect==='timesampler'?sampler!.sample(frame,config.sampler,signal,trigger,plan.schedule,entry.bank.duration):oldClock??sampleTimingSchedule(plan.schedule,frame.positionSeconds);
      if (updateOutput || !this.selected.has(slot) || entry.bank instanceof StreamingFrameSource) {
        const resident:FrameView|null = entry.bank instanceof StreamingFrameSource
          ? entry.bank.frameAt(clock.sourceSeconds,slot,frame,clock.rate)
          : entry.bank.frameAt(clock.sourceSeconds,slot,'on-draw');
        if (resident) this.selected.set(slot,{view:resident.view,encodeCopy:resident.encodeCopy,pts:resident.pts,
          clipSeconds:resident.clipSeconds,requestedSeconds:clock.sourceSeconds,width:entry.bank.width,height:entry.bank.height,effect:config.effect,
          samplePath:entry.bank instanceof StreamingFrameSource?'cached-video-texture':'resident-frame-bank',
          sampler:'samplerJump' in clock&&(config.sampler.behavior==='continuous'||clock.state==='burst')?{controls:clock.samplerControls,accentTime:clock.samplerAccentTime,jump:clock.samplerJump,slice:clock.samplerSlice,slices:clock.samplerSlices}:undefined});
      }
      const musical=passThrough?{state:'waiting' as const,triggerTime:null,burstEnd:null}:config.effect==='timesampler'&&'state' in clock?clock:continuous?{state:'continuous' as const,triggerTime:null,burstEnd:null}:sampleTimingSchedule(plan.schedule,frame.positionSeconds);
      live[slot] = { curveIndex:'curveIndex' in musical?musical.curveIndex:undefined, sourceDurationSeconds:entry.bank.duration,sourceTimelineSeconds:clock.sourceTimelineSeconds, phase:clock.phase,rate:clock.rate,sourceSeconds:clock.sourceSeconds,pts:this.selected.get(slot)?.pts??0,
        state:typeof musical.state==='string'?musical.state:'continuous',triggerTime:'triggerTime' in musical?musical.triggerTime:null,burstEnd:'burstEnd' in musical?musical.burstEnd:null,time:frame.positionSeconds,beat:frame.beatPosition,
        samplerNormal:'samplerNormal' in clock?clock.samplerNormal:undefined,samplerTrace:'samplerTrace' in clock?clock.samplerTrace:undefined,
        samplerQueuedAt:'samplerQueuedAt' in clock?clock.samplerQueuedAt:undefined };
    }
    if (updateOutput) timingLive.set(live);
    const order=settings.order??'pass';
    const programOrder=order==='linear'||order==='random'?order:settings.cutOrder??'balanced';
    // Limit only Program choices. The other decks keep their clocks, textures
    // and trigger plans for hand cuts and subsequent sections.
    const bank = get(activeBankSlots);
    const usable = bank ? [...bank].filter(slot => this.selected.has(slot)) : [...this.selected.keys()];
    const programBank = bank ? usable.join(',') : null;
    if (programBank !== this.programBank) {
      this.programBank = programBank;
      this.programDirty = true;
      this.programSelection = '';
    }
    if(settings!==this.lastSettings)this.programDirty=true;
    if(this.programOrder!==programOrder){this.programDirty=true;this.programSelection='';this.programOrder=programOrder;}
    if (this.programDirty) {
      this.program = programTimeline(RACK_SLOT_IDS.map(slot=>{
        if (bank && !usable.includes(slot)) return [];
        const plan=this.plans.get(slot);
        return plan&&timingSlotEnabled(settings,slot)&&!['pgm','beat','continuous'].includes((plan.trigger as TimingTriggerConfig).source)?plan.schedule.bursts:[];
      }),programOrder,settings.trigger.seed);
      this.programDirty = false;
    }
    const timingOwnsPgm=timingPgmFollowsTriggers(settings,usable);
    if (frame.playing && get(arrangementMode)!=='play' && timingOwnsPgm && order!=='hold'
      && get(queuedPgmSource)===null) {
      let lo=0,hi=this.program.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(this.program[mid].at<=frame.positionSeconds)lo=mid+1;else hi=mid;}
      const cut=this.program[lo-1];
      if(cut&&cut.at>=this.manualHoldUntil){
        const key=`${frame.generation}:${cut.at}:${cut.deck}`;
        if(key!==this.programSelection){
          this.programSelection=key;
          const slot=RACK_SLOT_IDS[cut.deck];
          const module=currentRackModuleForSlot(slot);
          if(module&&this.selected.has(slot))commitPgmCut(module);
        }
      }
    } else if(!frame.playing||get(arrangementMode)==='play'||!timingOwnsPgm)this.programSelection='';
    this.lastOutput = output; this.lastSettings = settings; this.lastTransportGeneration = frame.generation;
  }

  get diagnostics() { return { active:this.active,usedBytes:this.budget.used,budgetBytes:this.budget.limit,capacity:get(timingCacheCapacity),
    preloadHeight:this.preloadHeight,
    assets:[...this.assets.values(),...this.originalAssets.values()].map(asset=>({name:asset.source.name,loading:asset.loading,requiredBytes:asset.requiredBytes,...asset.bank.stats,
      slots:[...this.banks].filter(([,entry])=>entry.bank===asset.bank).map(([slot])=>slot)})),
    signal:this.signal?{label:this.signal.label,missing:this.signal.missing,channels:this.signal.channels.map(c=>({name:c.name,events:c.events.length}))}:null,
    schedules:Object.fromEntries([...this.plans].map(([slot,p])=>[slot,{bursts:p.schedule.bursts.length,first:p.schedule.bursts.slice(0,4)}])),
    slots:Object.fromEntries([...this.banks].map(([slot,e])=>[slot,e.bank.stats])),
    selected:Object.fromEntries([...this.selected].map(([slot,s])=>[slot,{pts:s.pts,requestedSeconds:s.requestedSeconds,effect:s.effect,samplePath:s.samplePath,sampler:s.sampler}])) }; }

  private clearBanks() {
    this.generation++;
    for (const asset of this.assets.values()) asset.bank.dispose();
    for (const asset of this.originalAssets.values()) asset.bank.dispose();
    this.assets.clear();this.originalAssets.clear();this.sceneVariants.clear();timingSceneStatus.set({});this.publishCapacity();
    this.banks.clear(); this.samplers.clear(); this.selected.clear(); timingStatus.set({}); timingLive.set({}); this.lastOutput=-1;
    this.plans.clear();
    this.program=[];this.programDirty=true;this.programSelection='';this.triggerSignals.clear();
    this.pgmSignals.clear();this.pgmLastSlot=null;this.pgmReplayCuts=null;this.pgmGeneration=-1;
    this.manualGeneration=-1;this.manualSerial=null;this.manualPending=false;this.manualQueued=null;this.manualPgm=null;this.manualHoldUntil=-Infinity;
    timingSchedules.set({});
  }
  dispose() {
    this.sceneOriginalKey=[];this.sceneOriginalClips=[];
    mediaRuntime.setResidentSourceFactor(null);
    this.active=false; this.stopPreparation?.(); this.stopPreparation=null; this.stopSources?.(); this.stopSources=null; this.stopSettings?.(); this.stopSettings=null;
    this.stopSections?.();this.stopSections=null;
    this.clearBanks(); this.device=null; timingActive.set(false);
  }
}
export const timingRuntime = new TimingRuntime();
