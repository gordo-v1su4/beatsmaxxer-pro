import { grooveSegment, nextGrooveBeat } from "$lib/runtime/groove";
import type { TransportSample } from "$lib/transport";
import type { TransportEvent } from "$lib/transport/events";
import { randomSlice } from "./random";
import { createTimeSamplerState, reduceTimeSampler } from "./reducer";
import type {
  TimeSamplerOutput,
  TimeSamplerAccentMode,
  TimeSamplerParams,
  TimeSamplerReduction,
  TimeSamplerTriggerEvent,
} from "./types";

export type PgmFeel = 0 | 1 | 2;

export interface TimeSamplerControlParams {
  mode?: number;
  size?: number;
  slices?: number;
  loops?: number;
  rate?: number;
  accent?: number;
}

export interface LiveTimeSamplerInput {
  /** Exclusive beat-grid events, independent of onset detection and MIDI parts. */
  beatTriggers?: boolean;
  /** Use PGM's actual rearmed FFT crossing instead of the separate bass-onset detector. */
  liveFftTriggers?: boolean;
  controls: TimeSamplerControlParams;
  sourceDurationSeconds: number;
  sourceKey?: string;
  /** Trigger route identity, independent of the owned video source. */
  triggerKey?: string;
  midiNotes?: readonly { time: number }[];
  midiDurationSeconds?: number;
  onsetSensitivity?: number;
  bypassed?: boolean;
  /** Perform: finish the current repeated slice before accepting another hit.
   * Timing compilation keeps its authored trigger semantics. */
  finishRepeats?: boolean;
  onRepeatAction?: (endBeat: number, actionKey?: string) => void;
  actionKey?: string;
  /** Resolve action ownership after this tick's PGM decision, before sampling. */
  actionKeyForPgm?: (source: unknown) => string | undefined;
  canTrigger?: (beat: number) => boolean;
  /**
   * The rack groove from the PGM rail. Not one of the module's controls -- it
   * is set once for the whole rack and every time module follows it.
   */
  feel?: PgmFeel;
}

export interface PgmScheduleInput<T> {
  active: T;
  sources: readonly T[];
  queued: T | null;
  autoRandom: boolean;
  linear?: boolean;
  /** Shared clip identity prevents a random effect change from repeating footage. */
  sourceIdentity?: (source: T) => unknown;
  /** Live strongest FFT-band level, with rising-edge rearm at 90% of threshold. */
  liveFft?: { threshold: number; everyTriggers: 1 | 2 };
  /** Selected Perform musical accents (MIDI or analysis). Absent uses the beat grid. */
  midiNotes?: readonly { time: number }[];
  /** Percentage of grid steps held. Queued picks and MIDI triggers are independent. */
  skipPercent?: number;
  /** Cadence for RAND / LINEAR auto-advance. */
  intervalBeats: number;
  /**
   * Launch quantize for a manually queued source (Ableton's global launch
   * quantize). Independent of the cadence, so a fast RAND interval doesn't
   * make hand cuts land on single beats. Defaults to `intervalBeats`.
   */
  queueIntervalBeats?: number;
  feel: PgmFeel;
  /** Perform action completion. Manual next-bar launches remain authoritative. */
  canAutoAdvance?: (beat: number, generation: number, transportSeconds: number) => boolean;
}

export interface PgmScheduleOutput<T> {
  selected: T | null;
  /** Last eligible live crossing, shared with effect envelopes (including busy cuts). */
  fftTrigger?: { time: number; strength: number };
  midiCueSeconds?: number;
  consumedQueued: boolean;
  nextBoundaryBeat: number | null;
  /** Beat the queued source will land on, while one is queued. */
  queuedBoundaryBeat: number | null;
}

export interface PgmPreparation<T> {
  source: T | null;
  boundaryBeat: number | null;
}

export interface LiveScheduleFrame<T> {
  transport: TransportSample;
  timeSampler: TimeSamplerOutput;
  accent: LiveTimeSamplerAccent | null;
  pgm: PgmScheduleOutput<T>;
}

export interface LiveTimeSamplerAccent {
  generation: number;
  mode: TimeSamplerAccentMode;
  transportSeconds: number;
  presentationTimeSeconds: number;
}

const MODE_BY_INDEX = ["FWD", "REV", "PONG", "RND", "STEP3", "STEP5"] as const;
const ACCENT_BY_INDEX = ["LUM", "RGB", "OFF"] as const;
const DEFAULT_RANDOM_SEED = 0x12345678;
const DEFAULT_PGM_SEED = 0x6d2b79f5;

export const timeSamplerOnsetThreshold = (sensitivity = .5) => .08 + (1 - sensitivity) * 1.1;

export function jumpSizeBeatsFromControl(size = 50) {
  if (size < 20) return 0.25;
  if (size < 40) return 0.5;
  if (size < 60) return 1;
  if (size < 80) return 2;
  return 4;
}

export function timeSamplerParamsFromControls(
  controls: TimeSamplerControlParams,
  sourceDurationSeconds: number,
  feel: PgmFeel = 0,
): TimeSamplerParams {
  const modeIndex = Math.min(MODE_BY_INDEX.length-1, Math.max(0, Math.round(controls.mode ?? 0)));
  const accentIndex = Math.min(
    2,
    Math.max(0, Math.round(controls.accent ?? 0)),
  );

  return {
    sourceDurationSeconds: Math.max(0, sourceDurationSeconds),
    sliceCount: Math.max(1, Math.round(controls.slices ?? 8)),
    mode: MODE_BY_INDEX[modeIndex],
    jumpSizeBeats: jumpSizeBeatsFromControl(controls.size),
    loopCount: Math.max(1, Math.round(controls.loops ?? 2)),
    playbackRate: 0.25 + ((controls.rate ?? 43) / 100) * 1.75,
    accentMode: ACCENT_BY_INDEX[accentIndex],
    randomSeed: DEFAULT_RANDOM_SEED,
    feel,
  };
}

function nextMidiNoteTime(
  notes: readonly { time: number }[],
  previousSeconds: number,
  currentSeconds: number,
): number | null {
  if (notes.length === 0 || currentSeconds <= previousSeconds) {
    return null;
  }

  let earliest = Number.POSITIVE_INFINITY;
  for (const { time } of notes) {
    if (time > previousSeconds && time <= currentSeconds && time < earliest) {
      earliest = time;
    }
  }

  return Number.isFinite(earliest) ? earliest : null;
}

export class LiveTimeSamplerSchedule {
  private reduction: TimeSamplerReduction | null = null;
  private repeatBusyUntil = -Infinity;
  private repeatGeneration: number | null = null;

  reset() {
    this.reduction = null;
    this.repeatBusyUntil = -Infinity;
    this.repeatGeneration = null;
  }

  /** Read the incoming clip's mapping without consuming live triggers/state. */
  preview(transport: TransportSample, input: LiveTimeSamplerInput, reset = false): TimeSamplerOutput {
    const params = timeSamplerParamsFromControls(input.controls, input.sourceDurationSeconds, input.feel);
    return this.reduction && !reset
      ? reduceTimeSampler(this.reduction.nextState, transport, [], params).output
      : createTimeSamplerState(transport, params).output;
  }

  sample(
    transport: TransportSample,
    orderedTransportTriggers: readonly TimeSamplerTriggerEvent[],
    input: LiveTimeSamplerInput,
  ): TimeSamplerOutput {
    const params = timeSamplerParamsFromControls(
      input.controls,
      input.sourceDurationSeconds,
      input.feel,
    );

    if (this.repeatGeneration !== transport.discontinuityGeneration) {
      this.repeatGeneration = transport.discontinuityGeneration;
      this.repeatBusyUntil = -Infinity;
    }
    if (input.finishRepeats && (this.reduction === null ||
        this.reduction.nextState.discontinuityGeneration !== transport.discontinuityGeneration)) {
      // Initial/on-air entry is itself an action. Follow the actual groove
      // boundaries so all repeats finish even in a long swing segment.
      let end = transport.beatPosition;
      for (let repeat = 0; repeat < params.loopCount; repeat++) {
        end = nextQuantizedBeat(end + 1e-9, params.jumpSizeBeats, params.feel ?? 0);
      }
      this.repeatBusyUntil = end;
      input.onRepeatAction?.(end, input.actionKey);
    }
    const triggers = input.finishRepeats ? orderedTransportTriggers.filter(event => {
      const eventSeconds = event.transportSeconds ?? transport.transportSeconds;
      const beat = transport.beatPosition - (transport.transportSeconds - eventSeconds) / transport.beatIntervalSeconds;
      if (input.canTrigger && !input.canTrigger(beat)) return false;
      if (beat + 1e-9 < this.repeatBusyUntil) return false;
      // A hit enters on the next slice boundary. Reserve every repetition,
      // including the last one, rather than only the first freeze.
      const segment = grooveSegment(beat, params.jumpSizeBeats, params.feel ?? 0);
      const start = Math.abs(beat - segment.start) < 1e-9 ? segment.start : segment.start + segment.length;
      let end = start;
      for (let repeat = 0; repeat < params.loopCount; repeat++) {
        end = nextQuantizedBeat(end + 1e-9, params.jumpSizeBeats, params.feel ?? 0);
      }
      this.repeatBusyUntil = end;
      input.onRepeatAction?.(end, input.actionKey);
      return true;
    }) : orderedTransportTriggers;

    if (this.reduction === null) {
      this.reduction = createTimeSamplerState(transport, params);
      if (triggers.length > 0) {
        this.reduction = reduceTimeSampler(
          this.reduction.nextState,
          transport,
          triggers,
          params,
        );
      }
    } else {
      this.reduction = reduceTimeSampler(
        this.reduction.nextState,
        transport,
        triggers,
        params,
      );
    }

    return this.reduction.output;
  }
}

/**
 * PGM cut boundaries, on the rack's shared groove.
 *
 * Kept as a named re-export rather than replaced at the call sites: this was the
 * reference implementation the shared helper was extracted from, and the name is
 * what the PGM tests and the desktop pre-open path already speak.
 */
export function nextQuantizedBeat(
  currentBeat: number,
  intervalBeats: number,
  feel: PgmFeel,
) {
  return nextGrooveBeat(currentBeat, intervalBeats, feel);
}

function isTriggerEvent(event: TransportEvent): event is TransportEvent &
  TimeSamplerTriggerEvent {
  return (
    event.type === "manual-trigger" ||
    event.type === "midi-trigger" ||
    event.type === "beat-trigger" ||
    event.type === "onset-trigger"
  );
}

export class LiveScheduleRuntime<T = string> {
  private readonly timeSampler = new LiveTimeSamplerSchedule();
  private timeSamplerInput: LiveTimeSamplerInput = {
    controls: {},
    sourceDurationSeconds: 1,
  };
  private pgmInput: PgmScheduleInput<T> | null = null;
  private frame: LiveScheduleFrame<T> | null = null;
  private lastTriggerScanSeconds: number | null = null;
  private lastTriggerScanBeat: number | null = null;
  private lastTriggerGeneration: number | null = null;
  private pgmGeneration: number | null = null;
  private pgmNextBoundary: number | null = null;
  private pgmCadenceOrigin = 0;
  /** Where the current queued source lands, and which source it was set for. */
  private pgmQueueBoundary: number | null = null;
  private pgmQueuedFor: T | null = null;
  /** Beat of the previous advance — a queue set between frames was set then. */
  private pgmLastBeat: number | null = null;
  private pgmLastSeconds: number | null = null;
  private pgmMidiNotes: PgmScheduleInput<T>["midiNotes"];
  private pgmConfigurationKey = "";
  private pgmRandomState: number;
  private fftArmed = false;
  private fftCrossings = 0;
  private fftTrigger: PgmScheduleOutput<T>['fftTrigger'];
  private accent: LiveTimeSamplerAccent | null = null;

  constructor(pgmSeed = DEFAULT_PGM_SEED) {
    this.pgmRandomState = pgmSeed >>> 0;
  }

  previewTimeSamplerSource(sourceDurationSeconds: number, sourceKey = this.timeSamplerInput.sourceKey): TimeSamplerOutput | null {
    return this.frame ? this.timeSampler.preview(this.frame.transport, {
      ...this.timeSamplerInput, sourceDurationSeconds, sourceKey
    }, sourceKey !== this.timeSamplerInput.sourceKey) : null;
  }

  configureTimeSampler(input: LiveTimeSamplerInput) {
    // Swapping the clip has to clear the state that described the old one.
    //
    // Without this the sampler kept its slice position, its half-scanned
    // trigger bookkeeping and -- the one that shows -- its last accent, which
    // is the LUM/RGB channel the shader reads. A stale accent survives into the
    // new clip and decays against a playhead that has moved somewhere else
    // entirely, so the channel appears to work, then not work, depending on
    // whether a clip change happened to land mid-accent.
    if (input.sourceKey !== this.timeSamplerInput.sourceKey ||
        (input.actionKey !== undefined && input.actionKey !== this.timeSamplerInput.actionKey)) {
      this.timeSampler.reset();
      this.frame = null;
      this.accent = null;
      this.lastTriggerScanSeconds = null;
      this.lastTriggerGeneration = null;
    } else if (input.triggerKey !== this.timeSamplerInput.triggerKey) {
      // Swapping AUDIO/MIDI, the part, or DENS must re-arm scanning without
      // throwing away the sampler's video slice ownership.
      this.accent = null;
      this.lastTriggerScanSeconds = null;
      this.lastTriggerGeneration = null;
    }
    this.timeSamplerInput = { ...input };
  }

  configurePgm(input: PgmScheduleInput<T>) {
    this.pgmInput = {
      ...input,
      sources: [...input.sources],
    };
  }

  generatedTriggerEvents(
    transport: TransportSample,
    onsetStrength: number,
  ): TimeSamplerTriggerEvent[] {
    const input = this.timeSamplerInput;
    const discontinuity =
      this.lastTriggerGeneration !== transport.discontinuityGeneration;
    const previousSeconds = discontinuity
      ? null
      : this.lastTriggerScanSeconds;
    const previousBeat = previousSeconds === null ? null : this.lastTriggerScanBeat;

    this.lastTriggerGeneration = transport.discontinuityGeneration;
    this.lastTriggerScanSeconds = transport.transportSeconds;
    this.lastTriggerScanBeat = transport.beatPosition;

    if (!transport.playing || input.bypassed || previousSeconds === null || input.liveFftTriggers) {
      return [];
    }

    if (input.beatTriggers) {
      if (previousBeat === null || transport.beatPosition < previousBeat) return [];
      const events: TimeSamplerTriggerEvent[] = [];
      for (let beat = Math.max(0, Math.floor(previousBeat) + 1); beat <= transport.beatPosition; beat++) {
        const seconds = transport.transportSecondsAtBeat?.(beat)
          ?? transport.transportSeconds - (transport.beatPosition - beat) * transport.beatIntervalSeconds;
        events.push({type: 'beat-trigger', transportSeconds: seconds});
      }
      return events;
    }
    const notes = input.midiNotes ?? [];
    if (notes.length > 0) {
      const noteTime = nextMidiNoteTime(
        notes,
        previousSeconds,
        transport.transportSeconds,
      );
      return noteTime === null
        ? []
        : [{ type: "midi-trigger", transportSeconds: noteTime }];
    }

    const threshold = timeSamplerOnsetThreshold(input.onsetSensitivity);
    return onsetStrength > threshold
      ? [
          {
            type: "onset-trigger",
            transportSeconds: transport.transportSeconds,
          },
        ]
      : [];
  }

  advance(
    transport: TransportSample,
    orderedTransportEvents: readonly TransportEvent[],
    liveFftLevel = NaN,
  ): LiveScheduleFrame<T> {
    // Decide the cut before offering the same cue to the outgoing sampler.
    // Otherwise an eligible cue can perpetually retrigger it before PGM gets
    // a chance to advance after the completed action.
    const pgm = this.advancePgm(transport, liveFftLevel);
    const actionKeyForPgm = this.timeSamplerInput.actionKeyForPgm;
    if (actionKeyForPgm) {
      const actionKey = actionKeyForPgm(pgm.selected ?? this.pgmInput?.active);
      if (actionKey !== this.timeSamplerInput.actionKey) {
        this.configureTimeSampler({...this.timeSamplerInput, actionKey});
      }
    }
    const triggers: TimeSamplerTriggerEvent[] = this.timeSamplerInput.beatTriggers
      ? orderedTransportEvents.filter(event => event.type === 'manual-trigger' || event.type === 'beat-trigger') as TimeSamplerTriggerEvent[]
      : this.timeSamplerInput.liveFftTriggers
      ? orderedTransportEvents.filter(event => event.type === 'manual-trigger') as TimeSamplerTriggerEvent[]
      : orderedTransportEvents.filter(isTriggerEvent);
    if (this.timeSamplerInput.liveFftTriggers && !this.timeSamplerInput.bypassed &&
        pgm.fftTrigger && pgm.fftTrigger !== this.frame?.pgm.fftTrigger) {
      triggers.push({type:'onset-trigger', transportSeconds:pgm.fftTrigger.time});
    }
    const timeSampler = this.timeSampler.sample(
      transport,
      triggers,
      this.timeSamplerInput,
    );
    const previous = this.frame;
    const sameTransportGeneration =
      previous?.transport.discontinuityGeneration ===
      transport.discontinuityGeneration;
    const crossedBoundary =
      previous !== null &&
      sameTransportGeneration &&
      timeSampler.jumpGeneration > previous.timeSampler.jumpGeneration &&
      timeSampler.jumpReason !== "source-remap";

    if (!sameTransportGeneration) {
      this.accent = null;
    } else if (timeSampler.accent) {
      this.accent = {
        generation: timeSampler.accent.generation,
        mode: timeSampler.accent.mode,
        transportSeconds: timeSampler.accent.transportSeconds,
        presentationTimeSeconds:
          timeSampler.accent.presentationTimeSeconds,
      };
    } else if (crossedBoundary) {
      this.accent = {
        generation: timeSampler.jumpGeneration,
        mode: timeSamplerParamsFromControls(
          this.timeSamplerInput.controls,
          this.timeSamplerInput.sourceDurationSeconds,
        ).accentMode,
        transportSeconds: transport.transportSeconds,
        presentationTimeSeconds: transport.presentationTimeSeconds,
      };
    }

    const frame = {
      transport,
      timeSampler,
      accent: this.accent,
      pgm,
    };
    this.frame = frame;
    return frame;
  }

  getFrame() {
    return this.frame;
  }

  /** Deterministically expose the source due at the next boundary without
   * consuming the random state. Native desktop can pre-open that one decoder
   * while the current PGM lane remains live. */
  getPgmPreparation(): PgmPreparation<T> {
    const input = this.pgmInput;
    if (input === null) return { source: null, boundaryBeat: null };
    if (input.queued !== null) {
      return { source: input.queued, boundaryBeat: this.pgmNextBoundary };
    }
    if (input.linear && !input.autoRandom) {
      return { source: this.nextLinearSource(input.sources, input.active), boundaryBeat: this.pgmNextBoundary };
    }
    if (!input.autoRandom) {
      return { source: null, boundaryBeat: this.pgmNextBoundary };
    }
    const candidates = this.randomCandidates(input, input.active);
    if (candidates.length === 0) {
      return { source: null, boundaryBeat: this.pgmNextBoundary };
    }
    const random = randomSlice(this.pgmRandomState, candidates.length, -1);
    return {
      source: candidates[random.slice] ?? null,
      boundaryBeat: this.pgmNextBoundary,
    };
  }

  private nextLinearSource(sources: readonly T[], active: T): T | null {
    // A hand cut or a bank change can leave the current source outside the list.
    if (!sources.length || (sources.length === 1 && sources[0] === active)) return null;
    return sources[(sources.indexOf(active) + 1) % sources.length];
  }

  private nextAutoPgmSource(input: PgmScheduleInput<T>, active: T): T | null {
    if (input.linear && !input.autoRandom) return this.nextLinearSource(input.sources, active);
    if (!input.autoRandom) return null;
    const candidates = this.randomCandidates(input, active);
    if (candidates.length === 0) return null;
    const random = randomSlice(this.pgmRandomState, candidates.length, -1);
    this.pgmRandomState = random.state;
    return candidates[random.slice] ?? null;
  }

  private randomCandidates(input: PgmScheduleInput<T>, active: T): T[] {
    const identity = input.sourceIdentity;
    return input.sources.filter(source => source !== active && (!identity || identity(source) !== identity(active)));
  }

  private advancePgm(transport: TransportSample, liveFftLevel: number): PgmScheduleOutput<T> {
    const input = this.pgmInput;
    if (input === null || !transport.playing) {
      this.pgmNextBoundary = null;
      this.pgmQueueBoundary = null;
      this.pgmQueuedFor = null;
      this.pgmLastBeat = null;
      this.pgmLastSeconds = null;
      this.fftArmed = false;
      this.fftCrossings = 0;
      this.fftTrigger = undefined;
      return {
        selected: null,
        consumedQueued: false,
        nextBoundaryBeat: null,
        queuedBoundaryBeat: null,
      };
    }

    const configurationKey =
      `${input.intervalBeats}:${input.feel}:${input.autoRandom}:${input.linear ?? false}:${input.liveFft?.threshold}:${input.liveFft?.everyTriggers}`;
    const discontinuity =
      this.pgmGeneration !== transport.discontinuityGeneration;
    const configurationChanged =
      configurationKey !== this.pgmConfigurationKey || input.midiNotes !== this.pgmMidiNotes;

    this.pgmGeneration = transport.discontinuityGeneration;
    this.pgmConfigurationKey = configurationKey;
    this.pgmMidiNotes = input.midiNotes;

    if (
      this.pgmNextBoundary === null ||
      discontinuity ||
      configurationChanged
    ) {
      this.pgmCadenceOrigin = 0;
      this.pgmNextBoundary = input.midiNotes || input.liveFft ? transport.beatPosition : nextQuantizedBeat(
        transport.beatPosition,
        input.intervalBeats,
        input.feel,
      );
    }

    let selected: T | null = null;
    let consumedQueued = false;

    // A queued source keeps its own boundary: the next launch-quantize line
    // from when it was queued (or re-queued, or the transport jumped).
    if (input.queued !== null) {
      if (this.pgmQueuedFor !== input.queued || this.pgmQueueBoundary === null || discontinuity) {
        this.pgmQueuedFor = input.queued;
        this.pgmQueueBoundary = nextQuantizedBeat(
          discontinuity || this.pgmLastBeat === null ? transport.beatPosition : this.pgmLastBeat,
          input.queueIntervalBeats ?? input.intervalBeats,
          input.queueIntervalBeats===undefined?input.feel:0,
        );
      }
      if (transport.beatPosition + 1e-9 >= this.pgmQueueBoundary) {
        selected = input.queued;
        consumedQueued = true;
        this.pgmCadenceOrigin = this.pgmQueueBoundary;
        this.pgmNextBoundary = this.pgmCadenceOrigin + nextQuantizedBeat(0,input.intervalBeats,input.feel);
        this.pgmInput = { ...input, queued: null };
        this.pgmQueueBoundary = null;
        this.pgmQueuedFor = null;
      }
    } else {
      this.pgmQueueBoundary = null;
      this.pgmQueuedFor = null;
    }
    const queuePending = input.queued !== null && !consumedQueued;
    this.pgmLastBeat = transport.beatPosition;
    const previousSeconds = this.pgmLastSeconds;
    this.pgmLastSeconds = transport.transportSeconds;

    if (input.liveFft) {
      const threshold = Math.max(.01, Math.min(1, input.liveFft.threshold));
      let crossing = false;
      if (discontinuity || configurationChanged || previousSeconds === null) {
        this.fftCrossings = 0;
        this.fftTrigger = undefined;
        this.fftArmed = Number.isFinite(liveFftLevel) && liveFftLevel <= threshold * .9;
      } else if (Number.isFinite(liveFftLevel)) {
        if (liveFftLevel <= threshold * .9) this.fftArmed = true;
        else if (liveFftLevel >= threshold && this.fftArmed) {
          this.fftArmed = false;
          crossing = this.fftCrossings++ % input.liveFft.everyTriggers === 0;
        }
      }
      if (crossing) this.fftTrigger = { time: transport.transportSeconds, strength: Math.max(0, Math.min(1, liveFftLevel)) };
      if (crossing && transport.beatPosition + 1e-9 >= this.pgmNextBoundary! && !queuePending && !consumedQueued &&
          (!input.canAutoAdvance || input.canAutoAdvance(transport.beatPosition, transport.discontinuityGeneration, transport.transportSeconds))) {
        selected = this.nextAutoPgmSource(input, input.active);
        if (selected !== null) this.pgmNextBoundary = transport.beatPosition + Math.max(1, input.intervalBeats);
      }
      return { selected, consumedQueued, fftTrigger: this.fftTrigger, midiCueSeconds: selected !== null && !consumedQueued ? transport.transportSeconds : undefined,
        nextBoundaryBeat: null, queuedBoundaryBeat: queuePending ? this.pgmQueueBoundary : null };
    }

    if (input.midiNotes) {
      let midiCueSeconds: number | undefined;
      if (!queuePending && !consumedQueued && previousSeconds !== null && !discontinuity && !configurationChanged &&
          transport.beatPosition >= this.pgmNextBoundary!) {
        const earliest = transport.transportSecondsAtBeat(this.pgmNextBoundary!);
        const scanAfter = Math.max(previousSeconds, earliest - 1e-9);
        const note = input.canAutoAdvance
          ? input.midiNotes.filter(({time}) => time > scanAfter && time <= transport.transportSeconds)
            .sort((a,b) => a.time-b.time).find(({time}) => input.canAutoAdvance!(
              transport.beatPosition - (transport.transportSeconds-time)/transport.beatIntervalSeconds,
              transport.discontinuityGeneration, time))?.time ?? null
          : nextMidiNoteTime(input.midiNotes, scanAfter, transport.transportSeconds);
        if (note !== null) {
          const noteBeat = transport.beatPosition - (transport.transportSeconds - note) / transport.beatIntervalSeconds;
          selected = this.nextAutoPgmSource(input, input.active);
          if (selected !== null) {
            midiCueSeconds = note;
            this.pgmNextBoundary = input.canAutoAdvance ? noteBeat
              : noteBeat + grooveSegment(noteBeat, input.intervalBeats, input.feel).length;
          }
        }
      }
      return { selected, midiCueSeconds, consumedQueued, nextBoundaryBeat: this.pgmNextBoundary,
        queuedBoundaryBeat: queuePending ? this.pgmQueueBoundary : null };
    }

    while (
      this.pgmNextBoundary !== null &&
      transport.beatPosition + 1e-9 >= this.pgmNextBoundary
    ) {
      // A hand cut owns the program while it is queued or just landed; the
      // cadence only advances its clock.
      // Distribute holds across the grid without advancing the clip cursor.
      // Derive the step from the quantized boundary so seeking and replay
      // retain the pattern. Swing's 4/3 step rounds back to the odd index.
      const skip = input.skipPercent ?? 0;
      const step = Math.round((this.pgmNextBoundary-this.pgmCadenceOrigin)/(input.intervalBeats*(input.feel===2?1.5:1)));
      const hit = !skip || Math.round(step*skip/100) === Math.round((step-1)*skip/100);
      if (hit && !queuePending && !consumedQueued &&
          (!input.canAutoAdvance || input.canAutoAdvance(this.pgmNextBoundary, transport.discontinuityGeneration, transport.transportSecondsAtBeat(this.pgmNextBoundary)))) {
        selected = this.nextAutoPgmSource(input, selected ?? input.active) ?? selected;
      }

      this.pgmNextBoundary = this.pgmCadenceOrigin + nextQuantizedBeat(
        this.pgmNextBoundary - this.pgmCadenceOrigin + 1e-4,
        input.intervalBeats,
        input.feel,
      );
    }

    return {
      selected,
      consumedQueued,
      nextBoundaryBeat: this.pgmNextBoundary,
      queuedBoundaryBeat: queuePending ? this.pgmQueueBoundary : null,
    };
  }
}

export const liveScheduleRuntime = new LiveScheduleRuntime<string>();
