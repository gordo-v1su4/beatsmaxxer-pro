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
import { timingStatus, timingSettings, timingPgmFollowsTriggers } from '$lib/stores/timing';
import { pgmMidiNotes, midiChannels, pgmMidiChannelIds } from '$lib/stores/midiChannels';
import { musicalAccentCues } from './musicalAccents';
import { arrangementMode } from '$lib/arrangement/transportMode';

/** Beat-quantized PGM cuts via AudioEngine live schedule — no React rAF promotion. */
class PgmDirector {
  private stopSelection: (() => void) | null = null;
  private unsubs: (() => void)[] = [];
  private liveSourceId: string | null = null;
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
      pgmMidiNotes.subscribe(sync),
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
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  private playableSources(): string[] {
    const layers = get(videoLayers);
    const bypass = get(bypassed);
    const timing = get(playbackWorkspace) === 'timing';
    const status = get(timingStatus);
    return currentRackAssignments()
      .filter(({ slotId, moduleId }) => !!layers[slotId] && (timing ? status[slotId]?.state === 'ready' : !bypass[moduleId]))
      .map(({ moduleId }) => moduleId);
  }

  private syncSchedule() {
    this.normalizeSelection();
    const sources = this.playableSources();
    const active = get(pgmSource);
    const queued = get(queuedPgmSource);
    const timingOwnsPgm = get(playbackWorkspace) === 'timing'
      && timingPgmFollowsTriggers(get(timingSettings), sources.flatMap(source => {
        const slot = currentRackSlotForModule(source); return slot ? [slot] : [];
      }));
    const canAdvance = get(arrangementMode) !== 'play' && !timingOwnsPgm;
    const notes=get(pgmMidiNotes);
    const hold=Math.max(1,get(intervalBeats))*60/audioEngine.getAnalysisBpm();
    const accentKey=[notes,hold];
    if(accentKey.some((value,index)=>value!==this.accentKey[index])){
      this.accentKey=accentKey;
      const selected=get(pgmMidiChannelIds);
      this.accentCues=notes?musicalAccentCues(get(midiChannels).filter(c=>selected.includes(c.id)),hold):undefined;
    }
    audioEngine.configurePgmSchedule({
      active,
      sources,
      queued: queued && sources.includes(queued) ? queued : null,
      autoRandom: canAdvance && get(autoRandom),
      linear: canAdvance && get(linearOrder),
      midiNotes: canAdvance && get(playbackWorkspace) === 'perform' ? this.accentCues : undefined,
      intervalBeats: get(intervalBeats),
      queueIntervalBeats: PGM_LAUNCH_QUANTIZE_BEATS,
      feel: get(feel)
    });
  }

  private normalizeSelection() {
    const current = get(pgmSource);
    if (this.liveSourceId) {
      const channelModule = currentRackModuleForSlot(this.liveSourceId);
      if (channelModule && channelModule !== current) {
        commitPgmCut(channelModule);
        webGpuEngine.setPgmLiveModule(channelModule, this.liveSourceId);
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
      webGpuEngine.setPgmLiveModule(fallback, sourceId);
      return;
    }
    this.liveSourceId = sourceId;
    const queued = get(queuedPgmSource);
    if (queued && !currentRackSlotForModule(queued)) commitPgmCut(current);
    webGpuEngine.setPgmLiveModule(current, sourceId);
  }
}

export const pgmDirector = new PgmDirector();
