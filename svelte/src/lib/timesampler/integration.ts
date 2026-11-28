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
  controls: TimeSamplerControlParams;
  sourceDurationSeconds: number;
  sourceKey?: string;
  /** Trigger route identity, independent of the owned video source. */
  triggerKey?: string;
  midiNotes?: readonly { time: number }[];
  midiDurationSeconds?: number;
  onsetSensitivity?: number;
  bypassed?: boolean;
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
  /** Selected Perform musical accents (MIDI or analysis). Absent uses the beat grid. */
  midiNotes?: readonly { time: number }[];
  /** Cadence for RAND / LINEAR auto-advance. */
  intervalBeats: number;
  /**
   * Launch quantize for a manually queued source (Ableton's global launch
   * quantize). Independent of the cadence, so a fast RAND interval doesn't
   * make hand cuts land on single beats. Defaults to `intervalBeats`.
   */
  queueIntervalBeats?: number;
  feel: PgmFeel;
}

export interface PgmScheduleOutput<T> {
  selected: T | null;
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

  reset() {
    this.reduction = null;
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

    if (this.reduction === null) {
      this.reduction = createTimeSamplerState(transport, params);
      if (orderedTransportTriggers.length > 0) {
        this.reduction = reduceTimeSampler(
          this.reduction.nextState,
          transport,
          orderedTransportTriggers,
          params,
        );
      }
    } else {
      this.reduction = reduceTimeSampler(
        this.reduction.nextState,
        transport,
        orderedTransportTriggers,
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
    if (input.sourceKey !== this.timeSamplerInput.sourceKey) {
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

    this.lastTriggerGeneration = transport.discontinuityGeneration;
    this.lastTriggerScanSeconds = transport.transportSeconds;

    if (!transport.playing || input.bypassed || previousSeconds === null) {
      return [];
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
  ): LiveScheduleFrame<T> {
    const timeSampler = this.timeSampler.sample(
      transport,
      orderedTransportEvents.filter(isTriggerEvent),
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
      pgm: this.advancePgm(transport),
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
    if (input.linear && !input.autoRandom && input.sources.length > 1) {
      return { source: input.sources[(input.sources.indexOf(input.active)+1)%input.sources.length], boundaryBeat: this.pgmNextBoundary };
    }
    if (!input.autoRandom) {
      return { source: null, boundaryBeat: this.pgmNextBoundary };
    }
    const candidates = input.sources.filter((source) => source !== input.active);
    if (candidates.length === 0) {
      return { source: null, boundaryBeat: this.pgmNextBoundary };
    }
    const random = randomSlice(this.pgmRandomState, candidates.length, -1);
    return {
      source: candidates[random.slice] ?? null,
      boundaryBeat: this.pgmNextBoundary,
    };
  }

  private nextAutoPgmSource(input: PgmScheduleInput<T>, active: T): T | null {
    if (input.linear && !input.autoRandom && input.sources.length > 1) {
      return input.sources[(input.sources.indexOf(active) + 1) % input.sources.length];
    }
    if (!input.autoRandom) return null;
    const candidates = input.sources.filter(source => source !== active);
    if (candidates.length === 0) return null;
    const random = randomSlice(this.pgmRandomState, candidates.length, -1);
    this.pgmRandomState = random.state;
    return candidates[random.slice] ?? null;
  }

  private advancePgm(transport: TransportSample): PgmScheduleOutput<T> {
    const input = this.pgmInput;
    if (input === null || !transport.playing) {
      this.pgmNextBoundary = null;
      this.pgmQueueBoundary = null;
      this.pgmQueuedFor = null;
      this.pgmLastBeat = null;
      this.pgmLastSeconds = null;
      return {
        selected: null,
        consumedQueued: false,
        nextBoundaryBeat: null,
        queuedBoundaryBeat: null,
      };
    }

    const configurationKey =
      `${input.intervalBeats}:${input.feel}:${input.autoRandom}:${input.linear ?? false}`;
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
      this.pgmNextBoundary = input.midiNotes ? transport.beatPosition : nextQuantizedBeat(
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

    if (input.midiNotes) {
      let midiCueSeconds: number | undefined;
      if (!queuePending && !consumedQueued && previousSeconds !== null && !discontinuity && !configurationChanged &&
          transport.beatPosition >= this.pgmNextBoundary!) {
        const earliest = transport.transportSecondsAtBeat(this.pgmNextBoundary!);
        const note = nextMidiNoteTime(input.midiNotes, Math.max(previousSeconds, earliest - 1e-9), transport.transportSeconds);
        if (note !== null) {
          selected = this.nextAutoPgmSource(input, input.active);
          if (selected !== null) {
            midiCueSeconds = note;
            const noteBeat = transport.beatPosition - (transport.transportSeconds - note) / transport.beatIntervalSeconds;
            this.pgmNextBoundary = noteBeat + grooveSegment(noteBeat, input.intervalBeats, input.feel).length;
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
      if (!queuePending && !consumedQueued) selected = this.nextAutoPgmSource(input, selected ?? input.active) ?? selected;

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
