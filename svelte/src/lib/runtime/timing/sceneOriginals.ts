import { slotIndexForId } from '$lib/modules/rackSlots';
import { effectiveClipTiming, effectiveTimingTrigger, type TimingSettings } from '$lib/stores/timing';
import type { UpcomingSceneClip } from '$lib/runtime/media/PreparedSceneClips';
import { buildTimingSchedule, sampleTimingSchedule, type TimingSignal, type TimingTriggerConfig } from './triggers';
import { normalizeTimingRamp } from './rampPresets';
import { originalSlowMotionFile, rampUsesRealtime } from './preparation';

/** Park future HTML originals at their compiled musical clock, never a ramp artifact. */
export function timingOriginalSceneClips(
 changes: readonly UpcomingSceneClip[], settings: TimingSettings, at: number,
 signalFor: (trigger: TimingTriggerConfig) => TimingSignal,
 durationFor: (source: File | string) => number,
): UpcomingSceneClip[] {
 return changes.flatMap(({slotId,clip})=>{
  const stored=effectiveClipTiming(settings,slotId);
  const effect=stored.effect==='off'?stored.lastEffect??'ramp':stored.effect;
  const realtime=effect==='ramp'&&rampUsesRealtime(slotId,clip.file,settings);
  if(effect==='timesampler'||(effect==='ramp'&&!realtime))return[];
  const source=clip.file?{...clip,file:originalSlowMotionFile(clip.file)}:clip;
  const duration=durationFor(source.file??source.url);
  if(!(duration>0))return[];
  const trigger=effectiveTimingTrigger(settings,slotId);
  const config={...stored,ramp:normalizeTimingRamp(stored.ramp)};
  const schedule=buildTimingSchedule(config,trigger,signalFor(trigger),slotIndexForId(slotId)??0,duration);
  return[{slotId,clip:source,positionSeconds:sampleTimingSchedule(schedule,at).sourceSeconds}];
 });
}
