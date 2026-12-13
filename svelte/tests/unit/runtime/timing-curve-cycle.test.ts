import { expect, test } from 'vitest';
import { defaultClipTiming, evaluateRamp, integratedRamp } from '$lib/runtime/timing/envelope';
import { grooveRampBank } from '$lib/runtime/timing/rampPresets';
import { buildTimingSchedule, defaultTimingTrigger, sampleTimingSchedule, type TimingSignal } from '$lib/runtime/timing/triggers';
import { parseTimingSettings } from '$lib/stores/timing';

const config=()=>({...defaultClipTiming(),ramp:{...defaultClipTiming().ramp,cycleMode:'sequence' as const,bank:grooveRampBank()}});
const trigger={...defaultTimingTrigger(),source:'midi' as const,channel:'synth',rampChance:100,threshold:0,gapSeconds:0};
const signal:TimingSignal={label:'synth',bpm:120,duration:30,beats:[],channels:[{name:'synth',events:[.13,.81,1.47,12].map(time=>({time,strength:1}))}]};

test('raw hits cycle 4/8/16-beat gestures inside each independent deck',()=>{
  const c=config(),plan=buildTimingSchedule(c,trigger,signal,0,3);
  expect(plan.bursts.map(b=>b.at)).toEqual([.13,.81,1.47,12]);
  expect(plan.bursts.map(b=>b.curveIndex)).toEqual([0,1,2,0]);
  expect(plan.bursts.map(b=>b.rampDuration)).toEqual([2,4,8,2]);
  expect(plan.bursts.map(b=>sampleTimingSchedule(plan,b.at).rate)).toEqual([2,.5,2,2]);
  // No sampling history, cuts, or another deck can advance this deck's cycle.
  const expected=sampleTimingSchedule(plan,1.6);
  sampleTimingSchedule(plan,20);sampleTimingSchedule(plan,0);
  buildTimingSchedule(c,trigger,signal,5,3);
  expect(sampleTimingSchedule(plan,1.6)).toEqual(expected);
  expect(buildTimingSchedule(structuredClone(c),trigger,signal,0,3)).toEqual(plan);
});

test('interruptions retain the original curve phase and integrated source position',()=>{
  const c=config(),plan=buildTimingSchedule(c,trigger,signal,0,3);
  const firstDuration=2,elapsed=.81-.13;
  const source=.13+integratedRamp(c.ramp.bank[0],elapsed/firstDuration)*firstDuration;
  expect(plan.bursts[1].source).toBeCloseTo(source,10);
  expect(sampleTimingSchedule(plan,.5).rate).toBeCloseTo(evaluateRamp(c.ramp.bank[0],(.5-.13)/2));
  for(const b of plan.bursts.slice(1)){
    expect(sampleTimingSchedule(plan,b.at-1e-8).sourceTimelineSeconds).toBeCloseTo(sampleTimingSchedule(plan,b.at).sourceTimelineSeconds,6);
  }
  const end=plan.bursts.at(-1)!.end;
  expect(sampleTimingSchedule(plan,end).rate).toBe(1);
  expect(sampleTimingSchedule(plan,end-1e-8).sourceTimelineSeconds).toBeCloseTo(sampleTimingSchedule(plan,end).sourceTimelineSeconds,6);
  expect(sampleTimingSchedule(plan,end+3).sourceTimelineSeconds-sampleTimingSchedule(plan,end).sourceTimelineSeconds).toBeCloseTo(3);
  expect(sampleTimingSchedule(plan,end+3).sourceSeconds).toBeCloseTo(sampleTimingSchedule(plan,end).sourceSeconds);
});

test('filtered hits and simultaneous notes do not consume extra curve entries',()=>{
  const s={...signal,channels:[{name:'synth',events:[{time:.13,strength:1},{time:.13,strength:1},{time:.2,strength:.1},{time:.81,strength:1}]}]};
  const plan=buildTimingSchedule(config(),{...trigger,threshold:.5},s,0,3);
  expect(plan.bursts.map(b=>b.curveIndex)).toEqual([0,1]);
  expect(plan.bursts.map(b=>b.at)).toEqual([.13,.81]);
  expect(buildTimingSchedule(config(),{...trigger,rampChance:0},signal,0,3).bursts).toEqual([]);
});

test('ordered bank survives saved settings with bounded durations and normalized rates',()=>{
  const c=config();c.ramp.bank[1].cycleBeats=99;c.ramp.bank[2].points[0].y=1;
  const saved=parseTimingSettings(JSON.stringify({version:1,scope:'deck',clips:{'top-0':c}}));
  const restored=saved.clips['top-0'];
  expect(restored.ramp.cycleMode).toBe('sequence');
  expect(restored.ramp.bank?.map(curve=>curve.cycleBeats)).toEqual([4,32,16]);
  expect(evaluateRamp(restored.ramp.bank![2],0)).toBeLessThanOrEqual(2);
  const master=parseTimingSettings(JSON.stringify({version:1,master:config()}));
  expect(master.master?.ramp.bank).toHaveLength(3);
  expect(parseTimingSettings(JSON.stringify({version:1,clips:{'top-0':defaultClipTiming()}})).clips['top-0'].ramp.bank).toBeUndefined();
});
