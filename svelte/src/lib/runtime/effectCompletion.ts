import { transitionDurationBeats } from './manualFire';
import { stutterTriggerWindowBeats } from './stutterTrigger';
import { timeSamplerParamsFromControls } from '$lib/timesampler/integration';
import { speedRampCycleBeats } from './speedramp';

/** Exponential shader envelopes have settled once less than 1% remains. */
export const EFFECT_SETTLED = 0.01;
/** Match the benchmark's 80ms floor with two complete 24fps output periods. */
export const PERFORM_MINIMUM_SHOT_SECONDS = 2 / 24;
const decayBeats = (sharpness: number) => -Math.log(EFFECT_SETTLED) / sharpness;
const unit = (value: number) => Math.max(0, Math.min(1, value / 100));

/** Mirrors the action envelopes in moduleFx.wgsl; continuous looks get an
 * initial four-beat run. Capture the result when an action starts so changing
 * a dial cannot shorten an action already in flight. */
export function effectCompletionBeats(id: string, params: Readonly<Record<string, number>>): number {
  if ((params.mix ?? 100) <= 0) return 0;
  switch (id) {
    case 'transition': return transitionDurationBeats(params.duration ?? 40);
    case 'speedramp': return speedRampCycleBeats(params);
    case 'tapdelay': return stutterTriggerWindowBeats(params.time ?? 60, params.gate ?? 70);
    // LOOP repeats a slice before advancing. A three-repeat gesture owns all
    // three divisions, even when another musical cue arrives during it.
    case 'timesampler': {
      const sampler = timeSamplerParamsFromControls(params, 0);
      return sampler.jumpSizeBeats * sampler.loopCount;
    }
    case 'punch': return decayBeats(3 + unit(params.snap ?? 50) * 9);
    case 'focus': case 'prism': return decayBeats(5);
    case 'shake': return (params.impact ?? 0) > 0 ? decayBeats(9) : 4;
    case 'orbit': return (params.nudge ?? 0) > 0 ? decayBeats(4) : 4;
    case 'streak': return decayBeats(4);
    case 'dutch': return (params.snap ?? 0) > 0 ? decayBeats(8) : 4;
    case 'bulge': case 'mirror': case 'lens':
      return (params.beat ?? 0) > 0 ? decayBeats(5) : 4;
    case 'leak': {
      const freq = unit(params.freq ?? 45), hold = 0.06 + 0.86 * unit(params.hold ?? 30);
      return Math.max((32 + (0.5 - 32) * freq * freq) * hold, 0.08);
    }
    default: return 4;
  }
}

interface Action { start: number; end: number; lastEvent: number | null; strength: number }

/** Shared by the automatic cut gate and renderer trigger ages. Busy events
 * advance lastEvent but never replace start/end: there is no deferred trigger. */
export class EffectCompletion {
  private actions = new Map<string, Action>();
  private generation: number | null = null;
  private active: string | null = null;
  private source: unknown;
  private minimumEndSeconds = -Infinity;

  sync(active: string, beat: number, generation: number, params: Readonly<Record<string, number>>, source?: unknown, strength = 1, presentation?: {positionSeconds:number;playbackRate:number}) {
    if (generation !== this.generation) {
      this.actions.clear();
      this.active = null;
      this.generation = generation;
    }
    if (active !== this.active || source !== this.source) {
      this.active = active;
      this.source = source;
      // Shot ownership is independent of effect retriggers and MIX. Even a
      // dry shot must survive the minimum dwell before an automatic change.
      this.minimumEndSeconds = presentation
        ? presentation.positionSeconds + PERFORM_MINIMUM_SHOT_SECONDS * presentation.playbackRate : -Infinity;
      this.actions.set(active, { start: beat, end: beat + (strength > 0 ? effectCompletionBeats(active, params) : 0), lastEvent: null, strength });
    }
  }

  complete(id: string, beat: number, positionSeconds?: number, everyStep=false): boolean {
    if (id === this.active && this.minimumEndSeconds !== -Infinity &&
        (positionSeconds === undefined || positionSeconds + 1e-9 < this.minimumEndSeconds)) return false;
    // The fixed-grid option may interrupt an effect, but the presenting
    // deck still owns the minimum dwell above, including after a tempo change.
    if(everyStep)return true;
    const action = this.actions.get(id);
    return !action || beat + 1e-9 >= action.end;
  }

  /** A source-time action can finish later than its triggering cue: the slice
   * scheduler supplies its actual quantized repeat boundary. */
  holdUntil(id: string, end: number) {
    const action = this.actions.get(id);
    if (action) action.end = Math.max(action.end, end);
  }

  strength(id: string): number { return this.actions.get(id)?.strength ?? 1; }

  action(id: string) {
    const action = this.actions.get(id);
    return action && action.strength > 0 ? { startBeat: action.start, durationBeats: action.end - action.start, strength: action.strength } : null;
  }

  triggerAge(id: string, beat: number, eventBeat: number | null, params: Readonly<Record<string, number>>, strength = 1): number {
    let action = this.actions.get(id);
    if (eventBeat !== null && Number.isFinite(eventBeat) && (!action || action.lastEvent === null || eventBeat > action.lastEvent + 1e-9)) {
      if (!action || eventBeat + 1e-9 >= action.end) {
        action = { start: eventBeat, end: eventBeat + effectCompletionBeats(id, params), lastEvent: eventBeat, strength: Math.max(0, Math.min(1, strength)) };
        this.actions.set(id, action);
      } else {
        action.lastEvent = eventBeat;
      }
    }
    // Retain the completed age to avoid silently reverting to the beat-grid
    // envelope while waiting for a genuinely new eligible event.
    return action ? Math.max(0, beat - action.start) : -1;
  }
}

export const performEffectCompletion = new EffectCompletion();
