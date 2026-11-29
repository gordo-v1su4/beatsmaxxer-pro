import { expect, test } from 'vitest';
import { detectRepeatedNotes, detectPhraseTails } from '$lib/runtime/timing/musicalEvents';
import { buildTimingSchedule, sampleTimingSchedule, defaultTimingTrigger } from '$lib/runtime/timing/triggers';
import { defaultClipTiming, rateToY } from '$lib/runtime/timing/envelope';

test('repeated notes preserve real uneven attack times and ignore chords and melodic runs',()=>{
  const notes=[0,.12,.25,.38].flatMap(time=>[60,64,67].map(note=>({time,note,velocity:100})));
  notes.push(...[1,1.12,1.24].map((time,i)=>({time,note:70+i,velocity:100})));
  const events=detectRepeatedNotes(notes,[],120);
  expect(events).toHaveLength(1);
  expect(events[0].time).toBe(0);
  expect(events[0].pattern?.onsets).toEqual([0,.12,.25,.38]);
  expect(detectRepeatedNotes([{time:0,note:60,velocity:100},{time:0,note:64,velocity:100},{time:0,note:67,velocity:100}],[],120)).toEqual([]);
});

test('a detected Stutter follows the notes instead of inventing triplets or a fixed count',()=>{
  const events=detectRepeatedNotes([.13,.25,.38,.51].map(time=>({time,note:60,velocity:100})),[],120);
  const config={...defaultClipTiming(),effect:'stutter' as const};
  const signal={label:'repetitions',bpm:120,beats:[],duration:4,channels:[{name:'vocals',events}]};
  const schedule=buildTimingSchedule(config,{...defaultTimingTrigger(),source:'midi-repeats',channel:'vocals',density:100,threshold:0,gapSeconds:0},signal,0,4);
  expect(schedule.bursts[0].repeats.slice(0,-1)).toEqual([.13,.25,.38,.51]);
  expect(schedule.bursts[0].end).toBeCloseTo(.64);
});

test('phrase tails require a sustained phrase followed by a real quiet interval',()=>{
  const envelope={intervalSeconds:.05,values:Array.from({length:100},(_,i)=>i<10?0:i<40?.8:i<50?.8*(50-i)/10:0)};
  const events=detectPhraseTails(envelope,[],120);
  expect(events).toHaveLength(1);
  expect(events[0].time).toBeGreaterThanOrEqual(1.9);
  expect(events[0].time).toBeLessThan(2.4);
  expect(events[0].pattern?.end).toBeGreaterThan(events[0].time);
  expect(detectPhraseTails({intervalSeconds:.05,values:Array(100).fill(.8)},[],120)).toEqual([]);
  expect(detectPhraseTails({intervalSeconds:.05,values:Array(100).fill(0)},[],120)).toEqual([]);
});

test('a phrase-tail ramp reaches its slow endpoint at the detected ending, then returns to normal',()=>{
  const config={...defaultClipTiming(),ramp:{...defaultClipTiming().ramp,cycleBeats:8,retrigger:'finish' as const,shape:'smooth' as const,
    points:[{id:'start',x:0,y:rateToY(1),tension:0},{id:'end',x:1,y:rateToY(.35),tension:0}]}};
  const signal={label:'tails',bpm:120,beats:[],duration:5,channels:[{name:'vocals',events:[{time:1.7,strength:1,pattern:{kind:'phrase-tail' as const,end:2.1}}]}]};
  const schedule=buildTimingSchedule(config,{...defaultTimingTrigger(),source:'phrase-tails',channel:'vocals',density:100,rampChance:100,threshold:0,gapSeconds:0},signal,0,4);
  expect(schedule.bursts[0].at).toBe(1.7);
  expect(schedule.bursts[0].end).toBe(2.1);
  expect(sampleTimingSchedule(schedule,2.099).rate).toBeCloseTo(.35,3);
  expect(sampleTimingSchedule(schedule,2.1).rate).toBe(1);
});

test('ordinary repeated quarter notes and a short energy dip are not stutter or phrase-tail cues',()=>{
  expect(detectRepeatedNotes([0,.5,1,1.5].map(time=>({time,note:60,velocity:100})),[],120)).toEqual([]);
  const values=Array.from({length:100},(_,i)=>i>=30&&i<33?0:.8);
  expect(detectPhraseTails({intervalSeconds:.05,values},[],120)).toEqual([]);
});
