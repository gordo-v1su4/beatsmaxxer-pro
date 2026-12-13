import { get, writable } from 'svelte/store';
import { audioEngine } from '$lib/audio';
import { webGpuEngine } from '$lib/rendering/webgpu/WebGpuEngine';
import {
  pgmSource,
  queuedPgmSource,
  intervalBeats,
  PGM_LAUNCH_QUANTIZE_BEATS,
  feel,
  autoRandom,
  linearOrder,
  commitPgmCut
} from '$lib/stores/pgm';
import {
  bypassed,
  currentRackAssignments,
  currentRackModuleForSlot,
  currentRackSlotForModule,
  rackBottom,
  rackTop,
  videoLayers
} from '$lib/stores/rack';
import { playbackWorkspace } from '$lib/stores/rackUi';
import { timingStatus, timingSettings, timingPgmFollowsTriggers, timingSlotEnabled } from '$lib/stores/timing';
import { pgmMidiNotes, midiChannels, pgmMidiChannelIds } from '$lib/stores/midiChannels';
import { musicalAccentCues } from './musicalAccents';
import {compilePerformCutCues,performMidiSignal,performCutStatus} from './PerformCutCues';
import {timingInput,resolveTimingSignal} from '$lib/stores/timingSignals';
import {analysisBeatGrid, analysisOnsets} from '$lib/stores/triggerLane';
import { arrangementMode } from '$lib/arrangement/transportMode';
import { activeBankSlots } from '$lib/arrangement/clipEligibility';
import { arrangement, autoClips } from '$lib/stores/arrangement';
import { performEffectCompletion } from '../effectCompletion';

/** Beat-quantized PGM cuts via AudioEngine live schedule — no React rAF promotion. */
class PgmDirector {
  private stopSelection: (() => void) | null = null;
  private unsubs: (() => void)[] = [];
  private liveSourceId: string | null = null;
  private normalizedRender: { module: string; slot: string; source: File | string | null } | null = null;
  private accentKey:unknown[]=[];
  private accentCues:ReturnType<typeof musicalAccentCues>|undefined;

  start() {
    this.stop();

    this.stopSelection = audioEngine.subscribePgmSelection((source) => {
      const sourceId = currentRackSlotForModule(source);
      if (!sourceId) return;
      this.liveSourceId = sourceId;
      commitPgmCut(source);
      webGpuEngine.setPgmLiveModule(source, sourceId);
    });

    const sync = () => this.syncSchedule();
    this.unsubs = [
      pgmSource.subscribe((source) => {
        // A direct source selection is authoritative. Rack changes still use
        // normalizeSelection to preserve the physical slot on effect swaps.
        const slot = currentRackSlotForModule(source);
        if (slot) this.liveSourceId = slot;
        sync();
      }),
      queuedPgmSource.subscribe(sync),
      intervalBeats.subscribe(sync),
      feel.subscribe(sync),
      autoRandom.subscribe(sync),
      linearOrder.subscribe(sync),
      playbackWorkspace.subscribe(sync),
      timingStatus.subscribe(sync),
      timingSettings.subscribe(sync),
      arrangementMode.subscribe(sync),
      activeBankSlots.subscribe(sync),
      pgmMidiNotes.subscribe(sync),
      arrangement.subscribe(sync),
      autoClips.subscribe(sync),
      timingInput.subscribe(sync),
      analysisBeatGrid.subscribe(sync),
      analysisOnsets.subscribe(sync),
      bypassed.subscribe(sync),
      videoLayers.subscribe(sync),
      rackTop.subscribe(sync),
      rackBottom.subscribe(sync)
    ];

    sync();
    this.normalizeSelection();
  }

  stop() {
    this.stopSelection?.();
    this.stopSelection = null;
    this.liveSourceId = null;
    this.normalizedRender = null;
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  private playableSources(): string[] {
    const layers = get(videoLayers);
    const bypass = get(bypassed);
    const timing = get(playbackWorkspace) === 'timing';
    const status = get(timingStatus);
    return currentRackAssignments()
      .filter(({ slotId, moduleId }) => !!layers[slotId] && (timing ? status[slotId]?.state === 'ready' && timingSlotEnabled(get(timingSettings),slotId) : !bypass[moduleId]))
      .map(({ moduleId }) => moduleId);
  }

  private syncSchedule() {
    this.normalizeSelection();
    const playable = this.playableSources();
    const bank = get(activeBankSlots);
    const sources = bank ? playable.filter(id => bank.has(currentRackSlotForModule(id) ?? '')) : playable;
    const active = get(pgmSource);
    const queued = get(queuedPgmSource);
    const timingOwnsPgm = get(playbackWorkspace) === 'timing'
      && timingPgmFollowsTriggers(get(timingSettings), sources.flatMap(source => {
        const slot = currentRackSlotForModule(source); return slot ? [slot] : [];
      }));
    const canAdvance = get(arrangementMode) !== 'play' && !timingOwnsPgm && (get(playbackWorkspace)!=='timing'||get(timingSettings).order!=='hold');
    const notes=get(pgmMidiNotes);
    // Space automatic picture changes in song time. Inserts still hear the
    // original full-rate events and may hold a shot longer to finish an effect.
    const grid = get(analysisBeatGrid), bpm = audioEngine.getAnalysisBpm();
    const sections=get(arrangement),automatic=get(autoClips);
    const settings=get(timingSettings),source=settings.performCutSource??'midi';
    const accentKey=[notes,grid,bpm,sections,automatic,source,settings.performCutEveryTriggers,settings.performCutDensity,settings.performCutThreshold,get(timingInput),get(analysisOnsets)];
    if(accentKey.some((value,index)=>value!==this.accentKey[index])){
      this.accentKey=accentKey;
      const selected=get(pgmMidiChannelIds);
      const changes=sections.flatMap((section,index)=>{
        const previous=sections[index-1]?.scene;
        if(!index||!section.scene||!(automatic||section.clipGroupId)||section.timeStartS==null)return [];
        const changed=Object.entries(section.scene.slots).some(([slot,clip])=>{
          const before=previous?.slots[slot];return (clip?.file??clip?.url)!==(before?.file??before?.url);
        });
        return changed?[section.timeStartS]:[];
      });
      const signal=source==='midi'||source==='beat'||source==='live-fft'?null:resolveTimingSignal({...settings.trigger,source,channel:'all'},audioEngine.getAnalysisBpm(),300);
      const channels=source==='midi'?performMidiSignal(get(midiChannels).filter(c=>selected.includes(c.id))):signal?.channels??[];
      this.accentCues=source==='beat'||source==='live-fft'?undefined:compilePerformCutCues(channels,{grid,bpm},changes,settings.performCutDensity??100,settings.performCutThreshold??0,settings.performCutEveryTriggers??1);
      performCutStatus.set({label:source.toUpperCase().replaceAll('-',' '),count:this.accentCues?.length??0,
        missing:source==='beat'||source==='live-fft'?undefined:source==='midi'&&!channels.length?'MIDI MISSING':signal?.missing??(!this.accentCues?.length?'NO ELIGIBLE ACCENTS':undefined)});
    }
    audioEngine.configurePgmSchedule({
      active,
      sources,
      sourceIdentity: source => {
        const slot=currentRackSlotForModule(source),layer=slot?get(videoLayers)[slot]:null;
        return layer?.file??layer?.url??source;
      },
      liveFft: canAdvance && get(playbackWorkspace)==='perform' && source==='live-fft'
        ? {threshold:settings.performLiveFftThreshold??.7,everyTriggers:settings.performCutEveryTriggers??1}:undefined,
      queued: queued && playable.includes(queued) ? queued : null,
      autoRandom: canAdvance && get(autoRandom),
      linear: canAdvance && get(linearOrder),
      midiNotes: canAdvance && get(playbackWorkspace) === 'perform' ? this.accentCues : undefined,
      intervalBeats: get(playbackWorkspace)==='perform'&&source!=='beat' ? 1 : get(intervalBeats),
      queueIntervalBeats: PGM_LAUNCH_QUANTIZE_BEATS,
      skipPercent: get(playbackWorkspace)==='perform'&&source==='beat'&&settings.performEveryStep
        ? settings.performSkipPercent??0 : 0,
      feel: get(playbackWorkspace)==='perform'&&source!=='beat'?0:get(feel),
      canAutoAdvance: get(playbackWorkspace)==='perform'
        ? (beat, _generation, seconds) => performEffectCompletion.complete(get(pgmSource), beat, seconds, source==='beat'&&settings.performEveryStep===true) : undefined
    });
  }

  private renderNormalizedSelection(module: string, slot: string) {
    const layer=get(videoLayers)[slot],source=layer?.file??layer?.url??null;
    const previous=this.normalizedRender;
    if(previous?.module===module&&previous.slot===slot&&previous.source===source)return;
    this.normalizedRender={module,slot,source};
    webGpuEngine.setPgmLiveModule(module,slot);
  }

  private normalizeSelection() {
    const current = get(pgmSource);
    if (this.liveSourceId) {
      const channelModule = currentRackModuleForSlot(this.liveSourceId);
      if (channelModule && channelModule !== current) {
        commitPgmCut(channelModule);
        this.renderNormalizedSelection(channelModule, this.liveSourceId);
        return;
      }
    }
    let sourceId: string | null = currentRackSlotForModule(current);
    if (!sourceId) {
      // A palette replacement changes the effect in-place. Keep the stable
      // channel on air and adopt the replacement effect instead of following
      // stale module identity off rack.
      const replacement = this.liveSourceId
        ? currentRackModuleForSlot(this.liveSourceId)
        : null;
      const fallback = replacement ?? this.playableSources()[0] ?? currentRackAssignments()[0]?.moduleId;
      if (!fallback) return;
      commitPgmCut(fallback);
      sourceId = this.liveSourceId ?? currentRackSlotForModule(fallback);
      if (!sourceId) return;
      this.liveSourceId = sourceId;
      this.renderNormalizedSelection(fallback, sourceId);
      return;
    }
    this.liveSourceId = sourceId;
    const queued = get(queuedPgmSource);
    if (queued && !currentRackSlotForModule(queued)) commitPgmCut(current);
    this.renderNormalizedSelection(current, sourceId);
  }
}

export const pgmDirector = new PgmDirector();
