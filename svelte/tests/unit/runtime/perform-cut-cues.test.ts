import {expect,test} from 'vitest';
import {compilePerformCutCues} from '$lib/runtime/pgm/PerformCutCues';
import {parseTimingSettings} from '$lib/stores/timing';

test('only explicit every-step workflows interrupt beat-driven effects',()=>{
  expect(parseTimingSettings(JSON.stringify({version:1,performEveryStep:true})).performEveryStep).toBe(true);
  expect(parseTimingSettings(JSON.stringify({version:1})).performEveryStep).toBe(false);
  expect(parseTimingSettings(JSON.stringify({version:1,performEveryStep:"false"})).performEveryStep).toBe(false);
});

test('live FFT input and its independent threshold survive storage',()=>{
  const settings=parseTimingSettings(JSON.stringify({version:1,performCutSource:'live-fft',performLiveFftThreshold:.6,performCutThreshold:.1}));
  expect(settings.performCutSource).toBe('live-fft');
  expect(settings.performLiveFftThreshold).toBe(.6);
  expect(settings.performCutThreshold).toBe(.1);
  expect(parseTimingSettings(JSON.stringify({version:1})).performLiveFftThreshold).toBe(.7);
});

test('every-other counts merged eligible accents globally without moving timestamps',()=>{
  const channels=[{name:'vocals',events:[{time:1,strength:1},{time:3,strength:1},{time:5,strength:1}]},
    {name:'bass',events:[{time:1,strength:1},{time:2,strength:1},{time:4,strength:1}]}];
  expect(compilePerformCutCues(channels,.001,[],100,0,2)).toEqual([{time:1},{time:3},{time:5}]);
  expect(compilePerformCutCues(channels,.001,[],100,0,1)).toHaveLength(5);
  // Recompilation/seek/bank changes do not restart an event counter.
  expect(compilePerformCutCues(channels,.001,[2.5],100,0,2)).toEqual([{time:1},{time:3},{time:5}]);
});

test('trigger interval survives storage and old or malformed settings default to every trigger',()=>{
  expect(parseTimingSettings(JSON.stringify({version:1,performCutEveryTriggers:2})).performCutEveryTriggers).toBe(2);
  for(const value of [undefined,0,3,'2'])expect(parseTimingSettings(JSON.stringify({version:1,performCutEveryTriggers:value})).performCutEveryTriggers).toBe(1);
});

test('analysis peaks retain their performed offbeat timestamp and obey the minimum hold',()=>{
  const cues=compilePerformCutCues([{name:'mix',events:[{time:1,strength:.1},{time:1.21,strength:1},{time:1.9,strength:.8}]}],.48,[]);
  expect(cues).toEqual([{time:1.21},{time:1.9}]);
});
test('one beat separates automatic cuts across tempo changes without snapping accents',()=>{
  const channels=[{name:'keys',events:[
    {time:.1,strength:.1},{time:.4,strength:1},{time:.94,strength:.5},
    {time:1.6,strength:1},{time:2,strength:1},{time:2.4,strength:1}
  ]}];
  const clock={grid:[0,.8,1.6,2,2.4,2.8],bpm:125};
  expect(compilePerformCutCues(channels,clock,[]).map(c=>c.time)).toEqual([.4,1.6,2,2.4]);
  expect(compilePerformCutCues(channels,clock,[2]).map(c=>c.time)).toEqual([.4,1.6,2.4]);
  expect(compilePerformCutCues(channels,{grid:[],bpm:75},[]).map(c=>c.time)).toEqual([.4,1.6,2.4]);
});

test('density and strength remove weak accents without creating substitute beat cuts',()=>{
  const channels=[{name:'vocals',events:[{time:1,strength:.1},{time:2,strength:.4},{time:3,strength:.9}]}];
  expect(compilePerformCutCues(channels,.48,[],50,.5)).toEqual([{time:3}]);
  expect(compilePerformCutCues([],.48,[])).toEqual([]);
});
