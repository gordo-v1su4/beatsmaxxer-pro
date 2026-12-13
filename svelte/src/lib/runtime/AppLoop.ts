import { resolveSectionBounds, sectionIndexAtSeconds, upcomingSectionBoundaries } from '$lib/arrangement/sectionBounds';
import { automaticSectionScene } from '$lib/arrangement/automaticScene';
import { cutStepAllowedInLoop } from '$lib/arrangement/sequencerLoopGate';
import { secondsToCutStep, stepSeconds } from '$lib/arrangement/timelineScale';
import { activeTakeCutAt } from '$lib/arrangement/playbackCut';
import { arrangementMode, arrangementOverridden, recordOverdub } from '$lib/arrangement/transportMode';
import { derived, get } from 'svelte/store';
import { compileMusic } from '$lib/modules/musicDrive';
import { outputMusic } from '$lib/stores/outputMusic';
import { songBands, songEnergy } from '$lib/audio/songBands';
import { analysisOnsets } from '$lib/stores/triggerLane';
import { editing } from '$lib/studio/session';
import { playbackWorkspace } from '$lib/stores/rackUi';
import { timingRuntime } from '$lib/runtime/timing/TimingRuntime';
import { performTimeSamplerFrames, type SamplerFrameSource } from './PerformTimeSamplerFrames';
import {performRampClocks} from './PerformRampClocks';
import {pulseLanes} from './timing/pulse';
import { timingSettings, timingCacheCapacity } from '$lib/stores/timing';
import { audioEngine } from '$lib/audio';
import { webGpuEngine } from '$lib/rendering/webgpu/WebGpuEngine';
import { videoPool } from '$lib/media/VideoPool';
import { getVideoSourcePort } from '$lib/platform/videoSource';
import { mediaRuntime } from '$lib/runtime/media/MediaRuntime';
import { primeSceneRecallRuntime, sceneChanges } from '$lib/arrangement/sectionScenes';
import {
  advanceSpeedRampSource,
  type SpeedRampSourceState
} from '$lib/runtime/speedramp';
import {
  currentRackAssignments,
  RACK_SLOT_IDS,
  currentRackSlotForModule,
  rackSlotIndex,
  moduleParams,
  videoLayers,
  rackTop,
  rackBottom,
  midiLayers,
  bypassed
} from '$lib/stores/rack';
import { manualCutRequests, pgmSource, queuedPgmSource, selectPgmSource, cutImmediate } from '$lib/stores/pgm';
import {
  crossedSequencerSteps,
  sequencerArmed,
  sequencerLastStep
} from '$lib/stores/sequencer';
import {
  ARRANGEMENT_STEPS,
  activeSectionIndex,
  sectionStarts,
  arrangement,
  autoBank,
  autoClips,
  arrangementLoopRegion,
  arrangementTotalSteps,
  enterSection,
  barInSection,
  cutAtStep,
  type Cut,
  cuts,
  moduleForSlotIndex
} from '$lib/stores/arrangement';
import {
  analysisBeatGrid,
  beatAt,
  triggerMidiModule,
  triggerSource
} from '$lib/stores/triggerLane';
import {
  firingNotes,
  lastTriggerTime,
  moduleTriggerSource,
  type ModuleTriggerSource,
} from '$lib/stores/midiTrigger';
import { grooveSegment } from '$lib/runtime/groove';
import { feel as pgmFeel } from '$lib/stores/pgm';
import type { MidiLayer } from '$lib/stores/rack';
import { activeChannel, midiChannels } from '$lib/stores/midiChannels';
import { gpuUniformsForModule } from '$lib/modules/controlContracts';
import { supportsModuleMidi } from '$lib/modules/midiContracts';
import { AudioModulationFollower, modulateModuleParams, sampleModulationEnvelope, effectiveModuleParams } from '$lib/modules/modulation';
import { timingInput } from '$lib/stores/timingSignals';
import {
  advanceManualFire,
  mergeTriggerAge,
  shaderTriggerAge,
  type ManualFireState
} from '$lib/runtime/manualFire';
import {
  audioStutterTriggerAge,
  mergeStutterTriggerAge,
  stutterTriggerWindowBeats,
  advanceLiveOnsetStutter,
  type LiveOnsetStutterState
} from '$lib/runtime/stutterTrigger';
import { performEffectCompletion } from './effectCompletion';
import { recordFrame, startRenderBudget, stopRenderBudget } from '$lib/runtime/renderBudget';
import { tickArrangementRecorder, recordingTakeSerial } from '$lib/arrangement/recorder';
import { audioTimeline, type TimelineFrame } from '$lib/transport';
import { captureRecalledTakeSection, applyTakeSection } from '$lib/arrangement/takeSnapshot';

let running = false;
let lastModulationPublish = -Infinity;
let lastModulationParams: unknown = null;
let takeSerialSeen = -1;
let rafId = 0;
let unsubscribeTimeline: (() => void) | null = null;
let unsubscribeMusic: (()=>void)|undefined;
let unsubscribeTimeSamplerConfig: (() => void) | null = null;

const SYNC_MODULES = new Set(['timesampler', 'speedramp']);
const SPEEDRAMP_CYCLE_BEATS = [1, 2, 4, 8, 16, 24, 32] as const;
/**
 * Cache of DENSITY-filtered note times per module.
 *
 * firingTimes walks and sorts the whole part, which is thousands of notes on a
 * real drum track -- far too much to redo every frame. It only changes when the
 * loaded part or the DENSITY dial changes, so the cache is keyed on both and the
 * per-frame cost drops to one binary search.
 */
const midiFiringCache = new Map<string, { layer: MidiLayer | null; density: number; times: number[]; strengths: Map<number, number> }>();
const manualFireByModule = new Map<string, ManualFireState>();

function firingTimesFor(moduleId: string, layer: MidiLayer | null, density: number): number[] {
  const hit = midiFiringCache.get(moduleId);
  if (hit && hit.layer === layer && hit.density === density) return hit.times;
  const notes = firingNotes(layer, density).map(({note}) => note);
  const times = notes.map(note => note.time), strengths = new Map<number, number>();
  for (const note of notes) strengths.set(note.time, Math.max(strengths.get(note.time) ?? 0, Math.min(1, note.velocity / 127)));
  midiFiringCache.set(moduleId, { layer, density, times, strengths });
  return times;
}

export function midiNotesForTriggerSource(
  source: ModuleTriggerSource,
  layer: MidiLayer | null,
  density: number
) {
  if (source !== 'midi' || !layer) return null;
  return firingNotes(layer, density).map(({ note }) => note);
}

/**
 * How far into its last MIDI note each module is, in beats.
 *
 * Returns -1 for anything following the transport, which the shader reads as
 * "use the beat grid" -- so a module that is not MIDI-driven costs one map
 * lookup and nothing on the GPU.
 */
export function midiTriggerAges(frame: TimelineFrame, forModulation = false): Record<string, { age: number; strength: number }> {
  const sources = get(moduleTriggerSource);
  const ages: Record<string, { age: number; strength: number }> = {};
  const layers = get(midiLayers);
  const ids = Object.keys(forModulation ? layers : sources);
  if (ids.length === 0) return ages;
  const params = get(moduleParams);
  for (const id of ids) {
    if ((!forModulation && sources[id] !== 'midi') || !supportsModuleMidi(id)) continue;
    const layer = layers[id];
    if (!layer) continue;
    const density = (params[id]?.density ?? 100) / 100;
    const times = firingTimesFor(id, layer, density);
    const triggerTime = lastTriggerTime(times, frame.positionSeconds);
    if (triggerTime === null) {
      // Armed but not fired: never substitute the beat grid before note one.
      ages[id] = { age: 1e6, strength: 0 };
      continue;
    }
    // Source time already advances at playbackRate. Using display BPM here as
    // well would apply tempo twice (2x playback became a 4x MIDI envelope).
    // Compare positions on the same hosted/fallback beat grid instead.
    const sourceBpm = frame.bpm / Math.max(0.01, frame.playbackRate);
    ages[id] = { age: Math.max(
      0,
      frame.beatPosition - beatAt(triggerTime, audioEngine.getBeatGrid(), sourceBpm)
    ), strength: midiFiringCache.get(id)!.strengths.get(triggerTime) ?? 1 };
  }
  return ages;
}

export function moduleMusicalTriggers(frame: TimelineFrame) {
  const triggers = midiTriggerAges(frame);
  for (const [id, source] of Object.entries(get(moduleTriggerSource))) {
    if (source === 'beat' && supportsModuleMidi(id)) {
      triggers[id] = frame.beatPosition < 0 ? {age: 1e6, strength: 0}
        : {age: frame.beatPosition - Math.floor(frame.beatPosition), strength: 1};
    }
  }
  if (get(timingSettings).performCutSource !== 'live-fft') return triggers;
  const event = audioEngine.getLiveScheduleFrame()?.fftTrigger;
  for (const [id, source] of Object.entries(get(moduleTriggerSource))) {
    if (source !== 'audio' || !supportsModuleMidi(id)) continue;
    triggers[id] = event ? { age: Math.max(0, (frame.positionSeconds - event.time) / frame.beatIntervalSeconds), strength: event.strength }
      : { age: 1e6, strength: 0 };
  }
  return triggers;
}

function speedRampMusicalAction() {
  const source = get(moduleTriggerSource).speedramp ?? 'audio';
  const musical = source === 'beat' || (source === 'midi' ? !!get(midiLayers).speedramp : get(timingSettings).performCutSource === 'live-fft');
  return musical ? performEffectCompletion.action('speedramp') : undefined;
}

/**
 * Low-end onset envelope, rebuilt every frame and forwarded to every module.
 *
 * bassAmp is a smoothed level: it reports how loud the low end is, which is a
 * different question from whether a hit just landed. Scaling an effect by it
 * makes the effect breathe with the mix but never strike with it, and that is
 * the whole reason audio-driven modules read as deaf.
 *
 * Positive flux only -- a kick is a RISE in low-end energy, and the fall
 * afterwards carries no event. Attack is instant so the leak lands on the
 * transient rather than after it; the 0.86 decay puts the tail at roughly a
 * tenth of a second at 60fps, short enough to resolve sixteenths at club tempo.
 */
let bassOnset = 0;
let bassPeak = 0.02;
let lastBassNorm = 0;
let bassNorm = 0;

/**
 * Measured on this engine with a real track: amplitude and bassAmp sit between
 * roughly 0.02 and 0.13, NOT 0 to 1. Anything downstream that treats them as a
 * normalised signal is quietly multiplying by about a tenth, which is the real
 * reason audio-driven effects look deaf even with music playing.
 *
 * A fixed gain would just be tuned to one track, so the level is normalised
 * against a slowly decaying running peak: loud and quiet material both end up
 * using the full range, and the peak recovers over a few seconds when a track
 * drops in level rather than latching on one transient forever.
 */
function updateBassOnset(bassAmp: number) {
  bassPeak = Math.max(bassPeak * 0.9995, bassAmp, 0.01);
  bassNorm = Math.min(1, bassAmp / bassPeak);
  const rise = Math.max(0, bassNorm - lastBassNorm);
  lastBassNorm = bassNorm;
  // Gain measured, not guessed: normalised bass sits between about 0.72 and 1.0
  // on real material, so a kick is a rise of roughly 0.1 and the old x3.2 put
  // onset peaks at 0.32. Anything downstream expecting 0..1 was then working
  // with a third of a signal. x10 puts a real transient at full scale.
  bassOnset = Math.max(bassOnset * 0.86, Math.min(1, rise * 10));
  return bassOnset;
}

/** Latest speedramp rate/phase, forwarded to the shader as aux1/aux2. */
let lastSpeedRampAux = { aux1: 1, aux2: 0 };
/** Authoritative TimeSampler accent event: aux1=pulse, aux2=LUM/RGB/OFF. */
let lastTimeSamplerAux = { aux1: 0, aux2: 2 };
/** Fixed-step SPEEDRAMP source mapping, reset on generation changes/remount. */
let speedRampSourceState: SpeedRampSourceState | null = null;
let sequencerGeneration = -1;
let lastQueuedPrewarmSlot: string | null = null;
let lastPgmPrepSlot: string | null = null;
let sequencerAbsoluteStep: number | null = null;
/** Section the playhead was last found in, by id — an index can outlive the
 * section it named once sections can be split, merged and deleted. */
let trackedSectionId: string | null = null;
/** Last cut list resolved at rest. The transport generation changes on seeks. */
let pausedReplayCuts: Cut[] | null = null;
/** Last `manualCutRequests` value seen; a bump is the performer picking PGM. */
let manualCutSerialSeen: number | null = null;
/** A hand pick is queued and hasn't landed on PGM yet. */
let manualCutPending = false;
/** Steps this REC take wrote; replace-record must not sweep them away. */
const takeSteps = new Set<number>();
/** PGM as of last frame, to see a pending hand pick land. */
let lastLandedPgm: string | null = null;

function resetArrangementTracking() {
  trackedSectionId = null;
  pausedReplayCuts = null;
  manualCutSerialSeen = null;
  manualCutPending = false;
  lastLandedPgm = null;
}

/** Cuts are placed against the song, so a step wraps on the arrangement's
 * length rather than on the bar — bar 34 is its own step, not a repeat of 2. */
function wrapSongStep(step: number, totalSteps: number) {
  return totalSteps > 0 ? ((step % totalSteps) + totalSteps) % totalSteps : step;
}
/** Rising-flux strike window for tapdelay when MIDI/analysis are quiet. */
let liveOnsetStutterState: LiveOnsetStutterState | null = null;

function syncVideoModes(assignments: Array<{ slotId: string; moduleId: string }>) {
  for (const { slotId, moduleId } of assignments) {
    if (SYNC_MODULES.has(moduleId)) videoPool.unmarkFreeRun(slotId);
    else videoPool.markFreeRun(slotId);
  }
}

function paramsForGpu(moduleId: string, params: Record<string, number>) {
  return gpuUniformsForModule(moduleId, params, {
    speedRamp: lastSpeedRampAux,
    timeSampler: lastTimeSamplerAux
  });
}

function fireTriggerAges(
  frame: TimelineFrame,
  params: Record<string, Record<string, number>>
): Record<string, number> {
  const ages: Record<string, number> = {};
  for (const [id, module] of Object.entries(params)) {
    if (module.trig == null) continue;
    const next = advanceManualFire(
      manualFireByModule.get(id) ?? null,
      module.trig,
      frame.beatPosition,
      module.duration ?? 40
    );
    manualFireByModule.set(id, next.state);
    if (next.age != null) ages[id] = next.age;
  }
  return ages;
}

function tapdelayTriggerAge(
  frame: TimelineFrame,
  params: Record<string, number>,
  midiAge: number | undefined,
  fireAge: number | undefined,
  onsetAmp: number
): { age: number; liveState: LiveOnsetStutterState | null } {
  const density = (params.density ?? 100) / 100;
  const analysisAge = audioStutterTriggerAge(
    frame,
    audioEngine.getAnalysisOnsets(),
    audioEngine.getBeatGrid(),
    density
  );
  const window = stutterTriggerWindowBeats(params.time ?? 60, params.gate ?? 70);
  const live = advanceLiveOnsetStutter(
    liveOnsetStutterState,
    onsetAmp,
    frame.beatPosition,
    frame.playing,
    window
  );
  return {
    // Analysis/MIDI/FIRE only for now — live flux stays in onsetAmp for SENS scaling.
    age: mergeStutterTriggerAge(midiAge, fireAge, analysisAge, undefined),
    liveState: live.state
  };
}

export function timeSamplerAccentUniforms(
  frame: TimelineFrame,
  accent: { mode: number; transportSeconds: number } | null | undefined
) {
  if (!frame.playing || !accent) return { aux1: 0, aux2: 2 };
  // Both values must share the transport domain. The old subtraction compared
  // song position with the AudioContext presentation clock; depending on when
  // playback started or was sought, LUM/RGB could be permanently "future" or
  // already expired, which is the intermittent luminance report.
  const ageSeconds = frame.positionSeconds - accent.transportSeconds;
  const mode = Math.max(0, Math.min(2, Math.round(accent.mode)));
  if (!Number.isFinite(ageSeconds) || ageSeconds < 0 || ageSeconds > 0.5 || mode === 2) {
    return { aux1: 0, aux2: mode };
  }
  return { aux1: Math.exp(-ageSeconds * 12), aux2: mode };
}

/**
 * TimeSampler retains its last slice while stopped so playback can resume its
 * scheduler state. The video actuator must still follow the stopped transport
 * position, otherwise that retained slice overwrites STOP's zero seek.
 */
export function timeSamplerVideoTarget(
  frame: Pick<TimelineFrame, 'playing' | 'positionSeconds'>,
  sourceTimestampSeconds: number
) {
  return frame.playing ? sourceTimestampSeconds : frame.positionSeconds;
}

/** Prepare only the next changed bank, eight beats before its musical boundary. */
function prepareUpcomingScene(frame: TimelineFrame, songDuration: number, timing = false) {
  if (!frame.playing) { void mediaRuntime.clearUpcomingScene(); return; }
  const sections = get(arrangement), replay = get(arrangementMode) === 'play';
  const bounds = resolveSectionBounds(sections, get(sectionStarts), get(analysisBeatGrid), frame.bpm, replay);
  const layers = get(videoLayers), loop = get(arrangementLoopRegion);
  for (const { index, at, positionSeconds } of upcomingSectionBoundaries(bounds, frame.positionSeconds, loop, songDuration)) {
    const section = sections[index];
    const scene = automaticSectionScene(section, replay, get(autoClips));
    if (!scene) continue;
    const changes = sceneChanges(scene, layers);
    if (!changes.length) continue;
    if (at - frame.positionSeconds > 8 * (frame.beatIntervalSeconds || 60 / frame.bpm)) break;
    const bank = replay ? section.deckSnapshot?.bank ?? section.bank
      : get(autoBank) ? section.bank : { top: get(rackTop), bottom: get(rackBottom) };
    const nextControlled = new Set<string>(currentRackAssignments(bank.top, bank.bottom)
      .filter(a => SYNC_MODULES.has(a.moduleId)).map(a => a.slotId));
    // TimeSampler already has future GPU banks. SpeedRamp needs its live
    // mapped clock; neither may be parked using the ordinary source clock.
    const ordinary = timing
      ? timingRuntime.upcomingOriginalClips(changes,replay?section.deckSnapshot?.timing??get(timingSettings):get(timingSettings),positionSeconds,frame.bpm/Math.max(.01,frame.playbackRate))
      : changes.filter(c => !nextControlled.has(c.slotId)).map(c => ({ ...c, positionSeconds }));
    mediaRuntime.prepareUpcomingScene(`${frame.generation}:${section.id}:${replay}:${positionSeconds}:${timing}:${ordinary.map(c=>c.positionSeconds).join(',')}`, ordinary, at);
    return;
  }
  void mediaRuntime.clearUpcomingScene();
}

/**
 * Track which section the playhead is in — and, when auto-bank is on, rebuild
 * the rack from that section's bank on entry, so the chorus plays through
 * different effects than the verse.
 *
 * Looked up by song position, not counted in bars from the last transport
 * reset. Counting restarted at INTRO on every seek, so clicking into the chorus
 * recalled the intro's bank in the middle of the chorus.
 */
function runArrangement(frame: TimelineFrame) {
  const sections = get(arrangement);
  if (sections.length === 0) return;

  const bounds = resolveSectionBounds(sections, get(sectionStarts), get(analysisBeatGrid), frame.bpm, get(arrangementMode)==='play');
  const index = sectionIndexAtSeconds(bounds, frame.positionSeconds);
  if (index < 0) return;
  const barSeconds = (frame.beatIntervalSeconds || 60 / (frame.bpm || 120)) * 4;
  barInSection.set(Math.max(0, Math.floor((frame.positionSeconds - bounds[index]!.startSeconds) / barSeconds)));

  const id = sections[index]!.id;
  if (id === trackedSectionId && index === get(activeSectionIndex)) return;
  // A scheduled bank can replace the on-air clip without going through PGM.
  // Keep that action intact too; the section is reconsidered each frame,
  // without retaining any discarded musical triggers.
  if (trackedSectionId !== null && frame.generation === sequencerGeneration
      && get(playbackWorkspace) === 'perform' && get(arrangementMode) !== 'play'
      && !performEffectCompletion.complete(get(pgmSource), frame.beatPosition, frame.positionSeconds)) return;
  trackedSectionId = id;
  activeSectionIndex.set(index);
  if (get(arrangementMode)==='rec') void captureRecalledTakeSection(sections[index]!,frame.positionSeconds,frame.bpm).catch(() => {});
  else if (get(arrangementMode)==='play') applyTakeSection(sections[index]!);
  else enterSection(sections[index]!);
}

function applyRecordedPgmCut(frame: TimelineFrame) {
  if (!get(sequencerArmed) || get(arrangementOverridden) || get(arrangement).length === 0) return;
  // A new hand request overrides replay before it can recall another source.
  if (manualCutSerialSeen !== null && get(manualCutRequests) !== manualCutSerialSeen) return;
  const current = activeTakeCutAt(get(cuts), frame.positionSeconds,
    step => stepSeconds(step, get(analysisBeatGrid), frame.bpm));
  if (!current) return;
  const target = moduleForSlotIndex(get(rackTop), get(rackBottom), current.slotIndex);
  if (target && target !== get(pgmSource)) cutImmediate(target);
}

function runSequencer(frame: TimelineFrame) {
  const generationChanged = frame.generation !== sequencerGeneration;
  const previous = generationChanged ? null : sequencerAbsoluteStep;
  const crossed = crossedSequencerSteps(previous, frame.beatPosition);
  sequencerGeneration = frame.generation;
  sequencerAbsoluteStep = crossed.currentAbsoluteStep;

  // Section tracking follows the playhead whether or not cuts are armed:
  // the strip highlight and auto-bank are about where the song is, not
  // about the sequencer.
  if (frame.playing) runArrangement(frame);

  // A hand cut is what the performer asked for (manualCutRequests), not any
  // PGM change: dropping an effect into a slot, the mobile shell and the
  // sequencer all move PGM too. Tracked every frame, armed or not.
  const serial = get(manualCutRequests);
  const manualRequested = manualCutSerialSeen !== null && serial !== manualCutSerialSeen;
  manualCutSerialSeen = serial;
  if (manualRequested) manualCutPending = true;
  const landedPgm = get(pgmSource);
  const pgmChanged = lastLandedPgm !== null && landedPgm !== lastLandedPgm;
  lastLandedPgm = landedPgm;
  // The pick lands when PGM actually changes (on the next bar while playing);
  // a pick cancelled before it landed clears the queue without a change.
  const manualLanded = manualCutPending && pgmChanged;
  if (manualLanded || (manualCutPending && !manualRequested && get(queuedPgmSource) === null)) {
    manualCutPending = false;
  }

  const mode = get(arrangementMode);
  // LIVE is unarmed and can be stopped: retire the previous take before
  // either early return, so a subsequent replace take can erase its cuts.
  if (mode !== 'rec') takeSteps.clear();
  // PLAY: a hand pick takes the program off the arrangement (Ableton's
  // Session-launch override) until BACK TO ARRANGEMENT — stopped or playing.
  if (mode === 'play' && manualRequested) arrangementOverridden.set(true);

  if (!frame.playing || !get(sequencerArmed)) {
    sequencerLastStep.set(crossed.currentAbsoluteStep % 16);
    return;
  }

  const sections = get(arrangement);
  if (sections.length === 0) return;

  const totalSteps = get(arrangementTotalSteps);
  const beatGrid = get(analysisBeatGrid);

  // REC: write each cut into the timeline where it landed. Replace-record
  // takes every PGM change, hand cuts and RAND's alike: the timeline is not
  // driving PGM during a replace take, so every change is the performance.
  // Overdub keeps to hand cuts, since there the timeline's own cuts move PGM.
  const replacing = mode === 'rec' && !get(recordOverdub);
  const takeChanged=mode==='rec'&&takeSerialSeen!==recordingTakeSerial;
  takeSerialSeen=recordingTakeSerial;
  // A loop wrap begins another destructive pass; only this pass's newly
  // written cuts are protected from the sweep.
  if (replacing && (generationChanged||takeChanged)) takeSteps.clear();
  let writtenStep: number | null = null;
  const performed = manualLanded || (replacing && (pgmChanged || generationChanged || takeChanged));
  if (mode === 'rec' && performed && totalSteps > 0) {
    const slot = currentRackSlotForModule(landedPgm);
    const slotIndex = slot ? rackSlotIndex(slot) : null;
    if (slotIndex != null) {
      writtenStep = secondsToCutStep(frame.positionSeconds, beatGrid, frame.bpm, totalSteps);
      const step = writtenStep;
      const writtenInPass=takeSteps.has(step);
      takeSteps.add(step);
      cuts.update((list) =>
        [...list.filter((c) => c.step !== step || (writtenInPass && c.timeSeconds != null && c.timeSeconds !== frame.positionSeconds)), { step, slotIndex, timeSeconds: frame.positionSeconds }].sort((a, b) => a.step - b.step || (a.timeSeconds??0)-(b.timeSeconds??0)),
      );
    }
  }

  // Replace-record clears what the playhead passes over, Ableton's default
  // arrangement record. Overdub leaves existing cuts playing.
  if (replacing) {
    const passed = new Set(crossed.absoluteSteps.map((step) => wrapSongStep(step, totalSteps)));
    // Never wipe this take's own cuts. The cut is written at the step of the
    // playhead's seconds, and the sweep runs on the beat position; the two can
    // disagree by a step, so the sweep used to erase a cut a frame after
    // writing it and REC ended with no cuts at all.
    for (const step of takeSteps) passed.delete(step);
    if (passed.size > 0) cuts.update((list) => list.filter((c) => !passed.has(c.step)));
  }

  if (get(arrangementOverridden) || replacing) {
    sequencerLastStep.set(crossed.currentAbsoluteStep % ARRANGEMENT_STEPS);
    return;
  }

  const cutList = get(cuts);
  const loop = get(arrangementLoopRegion);
  const top = get(rackTop);
  const bottom = get(rackBottom);
  if(mode==='play'){
    sequencerLastStep.set(crossed.currentAbsoluteStep % ARRANGEMENT_STEPS);
    if (get(playbackWorkspace) === 'timing') applyRecordedPgmCut(frame);
    return;
  }
  let selected = get(queuedPgmSource) ?? landedPgm;
  for (const step of crossed.absoluteSteps) {
    sequencerLastStep.set(step % ARRANGEMENT_STEPS);
    const songStep = wrapSongStep(step, totalSteps);
    // Same beat-grid mapping the lane paints with, so the loop gate agrees
    // with where the cut is drawn.
    const at = stepSeconds(songStep, beatGrid, frame.bpm);
    if (!cutStepAllowedInLoop(at, loop)) continue;
    const slotIndex = cutAtStep(cutList, songStep);
    if (slotIndex == null) continue;
    const target = moduleForSlotIndex(top, bottom, slotIndex);
    const targetSlot = target ? currentRackSlotForModule(target) : null;
    if (target && targetSlot && target !== selected) {
      selected = target;
      selectPgmSource(target);
      if (get(playbackWorkspace) !== 'timing') void mediaRuntime.prewarmModule(targetSlot).catch(() => {});
    }
  }
}

function performSources(layers: Readonly<Record<string, SamplerFrameSource | null | undefined>>) {
  const sources:SamplerFrameSource[]=Object.values(layers).filter((s):s is NonNullable<typeof s>=>!!s);
  const replay=get(arrangementMode)==='play';
  for(const section of get(arrangement)) {
    const scene=automaticSectionScene(section,replay,get(autoClips));
    for(const source of Object.values(scene?.slots??{}))if(source)sources.push(source);
  }
  return sources;
}

function syncControlledVideos(
  assignments: Array<{ slotId: string; moduleId: string }>,
  params: Record<string, Record<string, number>>,
  frame: TimelineFrame
) {
  const live = audioEngine.getLiveScheduleFrame();
  const settings=get(timingSettings);
  const layers=get(videoLayers);
  const pulse=settings.performRemapping&&settings.performPulse&&performRampClocks.preparePulse(
    layers,audioEngine.getAnalysisBpm(),settings.performPulseChance??40);
  performTimeSamplerFrames.update(webGpuEngine.getDevice(),performSources(layers),settings.preloadHeight,settings.budgetGiB*2**30);
  if(settings.performRemapping)performRampClocks.begin();else performRampClocks.reset();

  // Resolve ownership before copying a frame. A sampler or speed ramp used
  // to copy both the unmodified position and the final mapped position.
  let sampledSpeedRamp=false;
  for(const {slotId,moduleId} of assignments) {
    const source=layers[slotId]??null,ramp=settings.performRamps?.[slotId];
    const duration=source?performTimeSamplerFrames.sourceDuration(source):0;
    const clock=pulse?performRampClocks.samplePulse(slotId,duration,frame)
      :settings.performRemapping&&!settings.performPulse&&ramp?.enabled&&source&&duration>0
        ?performRampClocks.sample(slotId,source.file??source.url,duration,frame,ramp.ramp):null;
    let seconds=frame.positionSeconds,rate=frame.playbackRate;
    if(clock){
      seconds=clock.sourceSeconds;
      rate*=clock.rate;
      if(moduleId==='speedramp')lastSpeedRampAux={aux1:clock.rate,aux2:clock.phase};
    }else if(moduleId==='timesampler'&&live?.timeSampler){
      seconds=timeSamplerVideoTarget(frame,live.timeSampler.sourceTimestampSeconds);
      rate=live.timeSampler.targetPlaybackRate;
    }else if(moduleId==='speedramp'){
      const sr=params.speedramp??{};
      const mapped=advanceSpeedRampSource(speedRampSourceState,frame,sr,get(bypassed).speedramp===true,speedRampMusicalAction());
      speedRampSourceState=mapped.state;
      sampledSpeedRamp=true;
      seconds=mapped.targetSeconds;
      rate*=mapped.rate;
      const cycle=SPEEDRAMP_CYCLE_BEATS[Math.min(6,Math.floor(((sr.len??36)/100)*7))]!;
      lastSpeedRampAux={aux1:mapped.rate,aux2:grooveSegment(frame.beatPosition,cycle,get(pgmFeel)).progress};
    }
    performTimeSamplerFrames.select(slotId,source,seconds,rate);
    const video=videoPool.get(slotId);
    if(video&&!video.paused)video.pause();
  }
  if(!sampledSpeedRamp)speedRampSourceState=null;
  if(settings.performRemapping)performRampClocks.publish(frame);
}

function timeSamplerActionKeyForPgm(source: unknown) {
  return source === 'timesampler' ? 'on-air' : undefined;
}

/** Configure before AudioEngine's order-0 schedule advance, so a source/effect
 * swap is reflected in the very same authoritative timeline frame. */
function configureTimeSampler(frame: TimelineFrame) {
  // Replay must choose its incoming source before the order-0 sampler advance.
  // Recording still writes cuts at its existing post-schedule stage.
  const replay = get(playbackWorkspace) === 'perform' && get(arrangementMode) === 'play';
  // Preview the bank and its cut when armed, edited or sought while paused.
  // Avoid rescanning the entire take on every idle animation frame.
  const pausedCuts = replay && !frame.playing && !get(arrangementOverridden) ? get(cuts) : null;
  const preview = pausedCuts && (pausedCuts !== pausedReplayCuts || frame.generation !== sequencerGeneration);
  pausedReplayCuts = pausedCuts;
  if (replay && (frame.playing || preview)) {
    runArrangement(frame);
    applyRecordedPgmCut(frame);
  }
  const params = get(moduleParams);
  const pgm = get(pgmSource), slot = currentRackSlotForModule(pgm);
  if (get(playbackWorkspace) === 'perform') {
    performEffectCompletion.sync(pgm, frame.beatPosition, frame.generation, params[pgm] ?? {},
      slot ? get(videoLayers)[slot] : null, moduleMusicalTriggers(frame)[pgm]?.strength ?? 1,
      frame);
  }
  const tsParams = params.timesampler ?? {};
  const timeSamplerSlot = currentRackSlotForModule('timesampler');
  const tsMidi = (() => {
    // A file attached to the TIMESAMPLER card is the first authority. Loading
    // it selects MIDI; removing it returns this source to audio/onsets.
    const cardSource = get(moduleTriggerSource).timesampler ?? 'audio';
    if (cardSource === 'beat') return null;
    const cardLayer = get(midiLayers).timesampler ?? null;
    const density = (tsParams.density ?? 100) / 100;
    if (cardLayer) {
      const cardNotes = midiNotesForTriggerSource(cardSource, cardLayer, density);
      return cardNotes
        ? {
            notes: cardNotes,
            duration: cardLayer.duration,
            triggerKey: `card:${cardLayer.identity ?? cardLayer.name}:${density}`
          }
        : null;
    }

    // Preserve the older explicit arranger-stem route when no card MIDI is
    // selected. It is independently user-selected, never inferred merely from
    // a file's presence.
    if (get(triggerSource) !== 'midi') return null;
    const channel = get(activeChannel);
    if (channel) {
      const channelLayer: MidiLayer = {
        identity: channel.identity,
        name: channel.name,
        notes: channel.notes ?? channel.onsets.map((time) => ({ time, note: 60, velocity: 100 })),
        duration: channel.duration
      };
      return {
        notes: firingNotes(channelLayer, density).map(({ note }) => note),
        duration: channelLayer.duration,
        triggerKey: `stem:${channel.id}:${density}`
      };
    }
    const selectedLayer = get(midiLayers)[get(triggerMidiModule) ?? 'timesampler'] ?? null;
    const selectedNotes = midiNotesForTriggerSource('midi', selectedLayer, density);
    return selectedNotes && selectedLayer
      ? {
          notes: selectedNotes,
          duration: selectedLayer.duration,
          triggerKey: `layer:${selectedLayer.identity ?? selectedLayer.name}:${density}`
        }
      : null;
  })();
  const samplerSource=timeSamplerSlot?get(videoLayers)[timeSamplerSlot]:null;
  const tsDuration = samplerSource?performTimeSamplerFrames.sourceDuration(samplerSource)||videoPool.getDuration(timeSamplerSlot!)||120:120;
  audioEngine.configureTimeSampler({
    beatTriggers: get(moduleTriggerSource).timesampler === 'beat',
    liveFftTriggers: get(playbackWorkspace) === 'perform' && get(timingSettings).performCutSource === 'live-fft'
      && (get(moduleTriggerSource).timesampler ?? 'audio') === 'audio',
    finishRepeats: get(playbackWorkspace) === 'perform',
    actionKey: get(playbackWorkspace) === 'perform' ? timeSamplerActionKeyForPgm(pgm) : undefined,
    actionKeyForPgm: get(playbackWorkspace) === 'perform'
      ? timeSamplerActionKeyForPgm : undefined,
    canTrigger: get(playbackWorkspace) === 'perform'
      ? beat => performEffectCompletion.complete('timesampler', beat, frame.positionSeconds) : undefined,
    onRepeatAction: (end, actionKey) => {
      if (actionKey === 'on-air') {
        // The automatic cut is selected inside order-0 advance. Establish its
        // completion ownership before retaining the sampler's actual swing end.
        performEffectCompletion.sync('timesampler', frame.beatPosition, frame.generation, tsParams,
          samplerSource, moduleMusicalTriggers(frame).timesampler?.strength ?? 1, frame);
      }
      performEffectCompletion.holdUntil('timesampler', end);
    },
    sourceDurationSeconds: tsDuration,
    sourceKey: timeSamplerSlot
      ? `${timeSamplerSlot}:${samplerSource?performTimeSamplerFrames.sourceIdentity(samplerSource):''}`
      : 'timesampler-off-rack',
    triggerKey: get(moduleTriggerSource).timesampler === 'beat' ? 'beat' : tsMidi?.triggerKey ?? (get(timingSettings).performCutSource === 'live-fft' ? 'live-fft' : 'audio'),
    controls: {
      mode: tsParams.mode,
      size: tsParams.size,
      slices: tsParams.slices,
      loops: tsParams.loops,
      rate: tsParams.rate,
      accent: tsParams.accent
    },
    feel: get(pgmFeel),
    midiNotes: tsMidi?.notes,
    midiDurationSeconds: tsMidi?.duration,
    onsetSensitivity: (tsParams.chance ?? 60) / 100,
    bypassed: get(playbackWorkspace) === 'timing' || !timeSamplerSlot || get(bypassed).timesampler === true
  });
}

export function startAppLoop() {
  if (running) return;
  const audioModulation = new Map<string, AudioModulationFollower>();
  unsubscribeMusic?.();
  unsubscribeMusic=derived([timingInput,midiChannels,songBands,analysisOnsets,analysisBeatGrid,songEnergy],([input,channels,bands,onsets,grid,energy])=>{
    const data=input&&input.generation===audioEngine.getUploadedTrackLoadGeneration()?input:null;
    const midi=channels.length?channels.map(c=>({name:c.name,events:c.notes?.length
      ?c.notes.map(n=>({time:n.time,strength:n.velocity/127}))
      :c.onsets.map(time=>({time,strength:1}))})):data?.midi;
    const bank=compileMusic({features:data?.features,midi,bands:data?.features.mix?.bands??bands,onsets,energy});
    return {bank,lanes:pulseLanes(midi,bank,grid)};
  }).subscribe(({bank,lanes})=>{
    outputMusic.set(bank);
    performRampClocks.setLanes(lanes);
  });
  primeSceneRecallRuntime(mediaRuntime);
  webGpuEngine.setOwnedVideoFrames(slot=>performTimeSamplerFrames.textureFor(slot,get(videoLayers)[slot]??null));
  videoPool.setCandidateClockResolver((slot, duration, frame, source) => {
    if (get(playbackWorkspace) !== 'perform') return null;
    if (currentRackSlotForModule('speedramp') === slot) {
      const mapped = advanceSpeedRampSource(speedRampSourceState, frame, get(moduleParams).speedramp ?? {}, get(bypassed).speedramp === true, speedRampMusicalAction());
      return { seconds:mapped.targetSeconds, rate:mapped.rate, controlGeneration:0 };
    }
    if (currentRackSlotForModule('timesampler') !== slot) return { seconds:frame.positionSeconds, rate:frame.playbackRate };
    const preview = audioEngine.previewTimeSamplerSource(duration, `${slot}:${source}`);
    return preview ? {
      seconds:timeSamplerVideoTarget(frame, preview.sourceTimestampSeconds),
      rate:preview.targetPlaybackRate, controlGeneration:preview.jumpGeneration
    } : null;
  });
  // Defensive restart cleanup: a prior partial teardown must not leave a
  // renderer subscriber registered alongside the new one.
  unsubscribeTimeline?.();
  unsubscribeTimeline = null;
  unsubscribeTimeSamplerConfig?.();
  unsubscribeTimeSamplerConfig = null;
  running = true;
  sequencerGeneration = -1;
  sequencerAbsoluteStep = null;
  resetArrangementTracking();
  speedRampSourceState = null;
  unsubscribeTimeSamplerConfig = audioTimeline.subscribe(configureTimeSampler, -10);
  unsubscribeTimeline = audioTimeline.subscribe((frame) => {
    const state = audioEngine.getState();
    const sound = audioEngine.getSoundTouchState();
    const onsetAmp = updateBassOnset(state.bassAmp);
    webGpuEngine.setFrameContext({
      beat: frame.beatPosition,
      beatPhase: frame.beatPhase,
      bpm: frame.bpm,
      playing: frame.playing,
      amplitude: state.amplitude,
      bassAmp: state.bassAmp,
      onsetAmp,
      bassNorm,
      highAmp: state.highAmp,
      pitchSemitones: sound.keySemitones + sound.pitchSemitones,
      timeline: frame
    });

    // A bank replacement arrives decoded. Preserve that first image before
    // free-running or effect-controlled synchronization starts its first seek.
    const timing = editing() || get(playbackWorkspace) === 'timing';
    if(timing)webGpuEngine.primeVideoFrames(RACK_SLOT_IDS);
    const device = webGpuEngine.getDevice();
    // Hand off matching, finished banks before the previous owner releases
    // the rest. Normal playback never keeps a second cache around.
    if (!timing && timingRuntime.hasResidentBanks) {
      const settings = get(timingSettings);
      performTimeSamplerFrames.update(device, performSources(get(videoLayers)), settings.preloadHeight,
        settings.budgetGiB * 2**30, timingRuntime);
    }
    timingRuntime.setActive(timing, device, timing && performTimeSamplerFrames.active ? performTimeSamplerFrames : undefined);
    if(!timing)mediaRuntime.setResidentSourceFactor(performTimeSamplerFrames.sourceFactor);
    if(timing && performTimeSamplerFrames.active)performTimeSamplerFrames.dispose();
    if (timing) webGpuEngine.setTimingTextures(timingRuntime.textureFor, get(timingSettings).outputFps);
    else webGpuEngine.setTimingTextures(null);
    if (timing) {
      // Timing owns each source: ramps use resident frames, while originals
      // keep normal browser decoding and one reusable video texture.
      if (editing()) {
        timingRuntime.tick(frame);
        webGpuEngine.renderAll(frame);
        return;
      }
      if(frame.playing)runArrangement(frame);
      timingRuntime.tick(frame);
      // Let the boundary recall claim its staged originals before advancing
      // or clearing the upcoming cache for the next section.
      prepareUpcomingScene(frame,state.duration,true);
      runSequencer(frame);
      // Timing has the same PGM occupancy recorder as Perform. Its effects
      // come from compiled bursts, so it has no shader triggerAge marks.
      tickArrangementRecorder(frame, [], {});
      webGpuEngine.renderAll(frame);
      return;
    }

    // Publish an eligible resident section before selecting envelopes/textures
    // so the incoming clip starts its own action on its first rendered frame.
    if (frame.playing) runArrangement(frame);
    const assignments = currentRackAssignments(get(rackTop), get(rackBottom));
    const moduleIds = assignments.map(({ moduleId }) => moduleId);
    const timeSamplerAccent = audioEngine.getLiveScheduleFrame()?.accent;
    lastTimeSamplerAux = timeSamplerAccentUniforms(
      frame,
      timeSamplerAccent
    );
    syncVideoModes(assignments);

    const livePgm = get(pgmSource);
    const livePgmSlot = currentRackSlotForModule(livePgm);
    const params = get(moduleParams);
    const musical = moduleMusicalTriggers(frame);
    const modulationMidi = midiTriggerAges(frame, true);
    const input=get(timingInput);
    const features=input?.generation===audioEngine.getUploadedTrackLoadGeneration()?input.features:{};
    const modulationSignals = {
      amplitude:frame.playing?state.amplitude:0,bass:frame.playing?state.bassAmp:0,high:frame.playing?state.highAmp:0,
      midi: 0,
      vocals:sampleModulationEnvelope(features.vocals?.envelope,frame.positionSeconds),
      synth:sampleModulationEnvelope(features.synth?.envelope,frame.positionSeconds),
      bassStem:sampleModulationEnvelope(features.bass?.envelope,frame.positionSeconds)
    };
    const modulationClock = { time: frame.contextTimeSeconds, generation: frame.generation, playing: frame.playing };
    const visualParams=Object.fromEntries(moduleIds.map(id=>{
      let follower = audioModulation.get(id);
      if (!follower) {
        follower = id === 'mirror' ? new AudioModulationFollower(.12, .35) : new AudioModulationFollower();
        audioModulation.set(id, follower);
      }
      return [id,modulateModuleParams(id,params[id]??{}, {
      ...follower.sample(modulationSignals, modulationClock, params[id]?.mod_response ?? 100),
      midi:modulationMidi[id] ? (frame.playing?Math.max(0,modulationMidi[id].strength*Math.exp(-Math.max(0,modulationMidi[id].age)*5)):0) : null
    })];}));
    if(params!==lastModulationParams||Math.abs(frame.positionSeconds-lastModulationPublish)>.1){
      effectiveModuleParams.set(visualParams);lastModulationPublish=frame.positionSeconds;lastModulationParams=params;
    }
    performEffectCompletion.sync(livePgm, frame.beatPosition, frame.generation, params[livePgm] ?? {},
      livePgmSlot ? get(videoLayers)[livePgmSlot] : null, musical[livePgm]?.strength ?? 1,
      frame);
    const tapdelayParams = params.tapdelay ?? {};
    const midiAges = Object.fromEntries(Object.entries(musical).map(([id, signal]) => [id, signal.age]));
    const fireAges = fireTriggerAges(frame, params);
    const tapdelay = tapdelayTriggerAge(
      frame,
      tapdelayParams,
      midiAges.tapdelay,
      fireAges.tapdelay,
      onsetAmp
    );
    liveOnsetStutterState = tapdelay.liveState;

    const layers = get(videoLayers);
    const triggerAges: Record<string, number> = {};
    for (const id of moduleIds) {
      const rawAge =
        id === 'tapdelay'
          ? tapdelay.age
          : mergeTriggerAge(midiAges[id], fireAges[id]);
      const triggerAge = performEffectCompletion.triggerAge(id, frame.beatPosition,
        rawAge >= 0 ? frame.beatPosition - rawAge : null, params[id] ?? {},
        fireAges[id] != null && fireAges[id] >= 0 && fireAges[id] <= (midiAges[id] ?? Infinity) ? 1 : musical[id]?.strength ?? 1);
      // Punch/Prism without a written/FFT part follow each beat. The completion
      // owner still gates cuts, but its initial action must not latch the
      // shader silent after the first split. Armed parts retain their ages,
      // including the silent pre-note sentinel and completed-note hold.
      triggerAges[id] = shaderTriggerAge(id, triggerAge, midiAges[id], fireAges[id]);
      webGpuEngine.setModuleParams(id, {
        ...paramsForGpu(id, visualParams[id] ?? params[id] ?? {}),
        triggerAge: triggerAges[id], triggerStrength: performEffectCompletion.strength(id)
      });
    }

    // Musical actions must be accepted before their resident source clocks
    // and shader parameters are selected for this presentation tick.
    syncControlledVideos(assignments, params, frame);
    getVideoSourcePort().tick(false);
    webGpuEngine.setModuleParams('speedramp', {
      ...paramsForGpu('speedramp', visualParams.speedramp ?? params.speedramp ?? {}),
      triggerAge: triggerAges.speedramp ?? -1,
      triggerStrength: performEffectCompletion.strength('speedramp')
    });

    if (livePgmSlot && layers[livePgmSlot]) {
      const rawAge =
        livePgm === 'tapdelay'
          ? tapdelay.age
          : mergeTriggerAge(midiAges[livePgm], fireAges[livePgm]);
      const triggerAge = triggerAges[livePgm] ?? performEffectCompletion.triggerAge(livePgm,
        frame.beatPosition, rawAge >= 0 ? frame.beatPosition - rawAge : null, params[livePgm] ?? {}, musical[livePgm]?.strength ?? 1);
      triggerAges[livePgm] = shaderTriggerAge(livePgm, triggerAge, midiAges[livePgm], fireAges[livePgm]);
      webGpuEngine.setModuleParams(livePgm, {
        ...paramsForGpu(livePgm, visualParams[livePgm] ?? params[livePgm] ?? {}),
        triggerAge: triggerAges[livePgm], triggerStrength: performEffectCompletion.strength(livePgm)
      });
    }

    tickArrangementRecorder(frame, moduleIds, triggerAges);

    runSequencer(frame);
    // A resident bank can publish synchronously at this section boundary.
    // Select its first frame before rendering this same presentation tick.
    let residentSourceChanged=false;
    for(const {slotId} of currentRackAssignments(get(rackTop),get(rackBottom))){
      const source=get(videoLayers)[slotId]??null;
      if(source&&!performTimeSamplerFrames.textureFor(slotId,source))residentSourceChanged=true;
    }
    if(residentSourceChanged)syncControlledVideos(currentRackAssignments(get(rackTop),get(rackBottom)),params,frame);
    // A bank may move a controlled effect to another slot. Apply the new
    // ownership before asynchronous clip transactions warm their candidates.
    syncVideoModes(currentRackAssignments(get(rackTop), get(rackBottom)));
    // Perform preloads every scheduled source itself; no HTML staging on its clock.

    const queued = get(queuedPgmSource);
    const queuedSlot = queued ? currentRackSlotForModule(queued) : null;
    if (queuedSlot !== lastQueuedPrewarmSlot) {
      lastQueuedPrewarmSlot = queuedSlot;
      if (queuedSlot) void mediaRuntime.prewarmModule(queuedSlot).catch(() => {});
    }

    const prep = audioEngine.getPgmPreparation();
    const prepSlot = prep.source ? currentRackSlotForModule(prep.source) : null;
    if (prepSlot && prepSlot !== lastPgmPrepSlot) {
      lastPgmPrepSlot = prepSlot;
      void mediaRuntime.prewarmModule(prepSlot).catch(() => {});
    }

    webGpuEngine.renderAll(frame);
  }, 10);

  startRenderBudget();
  const tick = (now: number) => {
    if (!running) return;
    // Measured here because this is the only owner of requestAnimationFrame in
    // production, so this is the real presented cadence rather than a second
    // timer's idea of it.
    recordFrame(now);
    audioTimeline.publishFrame();
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

export function stopAppLoop() {
  unsubscribeMusic?.();unsubscribeMusic=undefined;
  void mediaRuntime.clearUpcomingScene();
  running = false;
  videoPool.setCandidateClockResolver(null);
  webGpuEngine.setOwnedVideoFrames(null);
  performTimeSamplerFrames.dispose();
  performRampClocks.reset();
  timingRuntime.dispose();
  webGpuEngine.setTimingTextures(null);
  stopRenderBudget();
  unsubscribeTimeline?.();
  unsubscribeTimeline = null;
  unsubscribeTimeSamplerConfig?.();
  unsubscribeTimeSamplerConfig = null;
  sequencerGeneration = -1;
  sequencerAbsoluteStep = null;
  resetArrangementTracking();
  speedRampSourceState = null;
  liveOnsetStutterState = null;
  manualFireByModule.clear();
  lastQueuedPrewarmSlot = null;
  lastPgmPrepSlot = null;
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
  rafId = 0;
}
