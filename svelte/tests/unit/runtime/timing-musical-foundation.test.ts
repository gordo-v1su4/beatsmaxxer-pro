import { afterEach, expect, test } from 'vitest';
import { get } from 'svelte/store';
import { defaultClipTiming, integratedRamp, evaluateRamp } from '$lib/runtime/timing/envelope';
import { rampPreset } from '$lib/runtime/timing/rampPresets';
import { buildTimingSchedule, sampleTimingSchedule, programTimeline, defaultTimingTrigger, type TimingSignal } from '$lib/runtime/timing/triggers';
import { parseTimingSettings, timingSettings, toggleTimingEnabled, toggleTimingBypass, toggleTimingSolo, timingSlotEnabled, clipTiming } from '$lib/stores/timing';
import { arrangement, resetArrangement } from '$lib/stores/arrangement';
import { clipGroups, removeUnusedClipGroup } from '$lib/arrangement/clipGroups';
import { videoLayers } from '$lib/stores/rack';
import { autoRandom, linearOrder } from '$lib/stores/pgm';
import { setupMusicalTiming, setupMusicalTimingMix, setupPatternFollowingTiming } from '$lib/runtime/timing/musicalSetup';
import { transportDisplay } from '$lib/stores/transportDisplay';

const signal:TimingSignal={label:'synth',bpm:120,beats:[],duration:10,channels:[{name:'synth',events:[{time:.13,strength:1},{time:.27,strength:.2},{time:.41,strength:1},{time:4,strength:1}]}]};
const trigger={...defaultTimingTrigger(),source:'midi' as const,channel:'synth',rampChance:100,density:50,gapSeconds:0,threshold:0};
afterEach(()=>{resetArrangement();clipGroups.set([]);videoLayers.set({});});

test('density only filters strength; accepted notes restart immediately without a hidden gap',()=>{
  const config={...defaultClipTiming(),ramp:rampPreset('HIT-SLOW',4)};
  const plan=buildTimingSchedule(config,trigger,signal,0,3);
  expect(plan.bursts.map(b=>b.at)).toEqual([.13,.41,4]);
  expect(sampleTimingSchedule(plan,.13).rate).toBe(2);
  expect(sampleTimingSchedule(plan,.3).rate).toBeCloseTo(.25);
  const expected=.13+integratedRamp(config.ramp,(.41-.13)/2)*2;
  expect(plan.bursts[1].source).toBeCloseTo(expected,9);
  expect(sampleTimingSchedule(plan,.41-1e-8).sourceTimelineSeconds).toBeCloseTo(sampleTimingSchedule(plan,.41).sourceTimelineSeconds,6);
  expect(sampleTimingSchedule(plan,6).rate).toBe(1);
  expect(buildTimingSchedule(structuredClone(config),trigger,signal,0,3)).toEqual(plan);
});

test('Finish plays both halves of the two-beat gesture and never queues busy hits',()=>{
  const config={...defaultClipTiming(),ramp:{...rampPreset('HIT-SLOW',2),retrigger:'finish' as const}};
  const plan=buildTimingSchedule(config,trigger,signal,0,3);
  expect(plan.bursts.map(b=>b.at)).toEqual([.13,4]);
  expect(plan.bursts[0].end).toBeCloseTo(1.13);
  expect(sampleTimingSchedule(plan,.13).rate).toBe(2);
  expect(sampleTimingSchedule(plan,.7).rate).toBeCloseTo(.25);
  expect(sampleTimingSchedule(plan,1.1).phase).toBeGreaterThan(.9);
  expect(sampleTimingSchedule(plan,1.1).rate).toBeGreaterThan(.9);
  expect(sampleTimingSchedule(plan,1.13).rate).toBe(1);
  expect(sampleTimingSchedule(plan,2).state).toBe('waiting');
  expect(sampleTimingSchedule(plan,2).rate).toBe(1);
  const restored=parseTimingSettings(JSON.stringify({version:1,clips:{'top-0':config}}));
  expect(restored.clips['top-0'].ramp.retrigger).toBe('finish');
});

test('solo and mute are distinct from effect bypass',()=>{
  timingSettings.set({...parseTimingSettings(null),scope:'deck'});
  toggleTimingSolo('top-0');
  expect(timingSlotEnabled(get(timingSettings),'top-0')).toBe(true);
  expect(timingSlotEnabled(get(timingSettings),'top-1')).toBe(false);
  expect(clipTiming('top-1').enabled).not.toBe(false);
  toggleTimingSolo('top-0');
  expect(timingSlotEnabled(get(timingSettings),'top-1')).toBe(true);
  toggleTimingEnabled('top-1');
  expect(timingSlotEnabled(get(timingSettings),'top-1')).toBe(false);
  expect(clipTiming('top-1').effect).not.toBe('off');
});

test('pass-through remains a playable 1x source; mute excludes its triggers',()=>{
  const pass={...defaultClipTiming(),effect:'off' as const};
  const plan=buildTimingSchedule(pass,trigger,signal,0,3);
  expect(plan.bursts).toHaveLength(3);
  for(const time of [.1,.4,1,5]){
    expect(sampleTimingSchedule(plan,time).rate).toBe(1);
    expect(sampleTimingSchedule(plan,time).sourceTimelineSeconds).toBeCloseTo(time);
  }
  expect(buildTimingSchedule({...pass,enabled:false},trigger,signal,0,3).bursts).toEqual([]);
  timingSettings.set({...parseTimingSettings(null),scope:'deck'});
  toggleTimingBypass('top-0');expect(clipTiming('top-0').effect).toBe('off');
  toggleTimingEnabled('top-0');expect(clipTiming('top-0').enabled).toBe(false);
  const restored=parseTimingSettings(JSON.stringify({...get(timingSettings),order:'pass'}));
  expect(restored.order).toBe('pass');expect(restored.clips['top-0'].enabled).toBe(false);
});

test('linear musical cuts visit eligible decks in numerical order',()=>{
  const plan=buildTimingSchedule({...defaultClipTiming(),effect:'off'},trigger,signal,0,3);
  expect(programTimeline([plan.bursts,[],plan.bursts], 'linear').map(c=>c.deck)).toEqual([0,2,0]);
});

test('Stutter density filters notes without silently adding a post-effect pause',()=>{
  const config={...defaultClipTiming(),effect:'stutter' as const,stutter:{...defaultClipTiming().stutter,division:.25,repeats:2}};
  const notes={...signal,channels:[{name:'synth',events:[{time:.13,strength:1},{time:.4,strength:1},{time:2,strength:.1}]}]};
  const plan=buildTimingSchedule(config,{...trigger,repeatStyle:'fixed'},notes,0,3);
  expect(plan.bursts.map(b=>b.at)).toEqual([.13,.4]);
  expect(plan.bursts[0].blockedUntil).toBe(plan.bursts[0].end);
});

test('a configured dry gap protects the selected gesture from other decks cutting in',()=>{
  const template=buildTimingSchedule({...defaultClipTiming(),effect:'off'},trigger,signal,0,3).bursts[0];
  const first={...template,at:0,end:1,blockedUntil:1.5};
  const interruption={...template,at:1.1,end:1.2,blockedUntil:1.3};
  const next={...template,at:1.5,end:2,blockedUntil:2.5};
  expect(programTimeline([[first],[interruption,next]],'linear')).toEqual([{at:0,deck:0},{at:1.5,deck:1}]);
});

test('three-effect setup keeps all three roles audible in the program and protects each ending',()=>{
  timingSettings.set(parseTimingSettings(null));
  transportDisplay.update(s=>({...s,playing:false,bpm:120}));
  videoLayers.set(Object.fromEntries(['top-0','top-1','top-2','top-3'].map((slot,i)=>[slot,{name:`${i}.mp4`,url:`blob:${i}`}])) as never);
  setupMusicalTimingMix();
  const settings=get(timingSettings);
  expect(settings.order).toBe('linear');expect(settings.soloSlot).toBeNull();
  expect(['top-0','top-1','top-2'].map(slot=>settings.clips[slot].effect)).toEqual(['ramp','stutter','timesampler']);
  expect(settings.clips['top-3'].enabled).toBe(false);
  expect(settings.deckInterpolation?.['top-1']).toBe(false);
  expect(settings.deckTriggers?.['top-0']).toMatchObject({gapSeconds:.5,repeatStyle:'fixed',rampChance:100});
  const dense={...signal,duration:32,channels:[{name:'synth',events:Array.from({length:256},(_,i)=>({time:.13+i*.125,strength:1}))}]};
  const schedules=['top-0','top-1','top-2'].map((slot,i)=>buildTimingSchedule(settings.clips[slot],settings.deckTriggers![slot],dense,i,8));
  const cuts=programTimeline(schedules.map(p=>p.bursts),'linear');
  expect(new Set(cuts.map(c=>c.deck))).toEqual(new Set([0,1,2]));
  expect(cuts.slice(0,6).map(c=>c.deck)).toEqual([0,1,2,0,1,2]);
  for(let i=1;i<cuts.length;i++){
    const previous=cuts[i-1],burst=schedules[previous.deck].bursts.find(b=>b.at===previous.at)!;
    expect(cuts[i].at).toBeGreaterThanOrEqual(burst.blockedUntil-1e-9);
  }
  expect(programTimeline(schedules.map(p=>p.bursts),'linear')).toEqual(cuts);
});

test('pattern-following setup persists distinct musical sources and removes slot rotation',()=>{
  timingSettings.set(parseTimingSettings(null));
  transportDisplay.update(s=>({...s,playing:false,bpm:120}));
  videoLayers.set(Object.fromEntries(['top-0','top-1','top-2'].map((slot,i)=>[slot,{name:`${i}.mp4`,url:`blob:${i}`}])) as never);
  setupPatternFollowingTiming();
  const restored=parseTimingSettings(JSON.stringify(get(timingSettings)));
  expect(restored.order).toBe('pass');expect(restored.cutOrder).toBe('balanced');
  expect(restored.deckTriggers?.['top-0']).toMatchObject({source:'phrase-tails',channel:'vocals',density:100,rampChance:100,gapSeconds:0});
  expect(restored.deckTriggers?.['top-1']).toMatchObject({source:'midi-repeats',channel:'vocals',density:100,gapSeconds:0});
  expect(restored.clips['top-2'].enabled).toBe(false);
  expect(evaluateRamp(restored.clips['top-0'].ramp,0)).toBe(1);
  expect(evaluateRamp(restored.clips['top-0'].ramp,1)).toBeCloseTo(.35);
});

test('musical setup really removes Bank B and assigns Bank A throughout, with explicit controls',()=>{
  resetArrangement();const first=get(arrangement)[0];
  const scene={slots:{'top-0':{name:'one.mp4',url:'blob:one'}}};
  clipGroups.set([{id:'demo-verse',name:'Bank A',scene},{id:'demo-chorus',name:'Bank B',scene:{slots:{'top-0':{name:'two.mp4',url:'blob:two'}}}}]);
  arrangement.set([{...first,clipGroupId:'demo-verse',scene},{...first,id:'chorus',clipGroupId:'demo-chorus',scene}]);
  removeUnusedClipGroup('demo-chorus');expect(get(clipGroups)).toHaveLength(2);
  videoLayers.set({'top-0':{name:'one.mp4',url:'blob:one'}} as never);
  setupMusicalTiming();
  expect(get(clipGroups).map(g=>g.id)).toEqual(['demo-verse']);
  expect(get(arrangement).every(s=>s.clipGroupId==='demo-verse')).toBe(true);
  expect(get(arrangement).every(s=>s.scene?.slots['top-0']?.name==='one.mp4')).toBe(true);
  expect(get(timingSettings).deckTriggers?.['top-0']).toMatchObject({source:'midi',channel:'synth',rampChance:100,density:50,gapSeconds:0,threshold:0});
  expect(get(autoRandom)).toBe(false);expect(get(linearOrder)).toBe(false);
  expect(evaluateRamp(clipTiming('top-0').ramp,0)).toBe(2);
  expect(clipTiming('top-0').ramp).toMatchObject({cycleBeats:2,retrigger:'finish'});
  expect(get(timingSettings).order).toBe('hold');
  expect(clipTiming('top-1').enabled).toBe(false);
});
