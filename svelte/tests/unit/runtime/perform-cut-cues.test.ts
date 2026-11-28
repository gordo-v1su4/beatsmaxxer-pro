import {expect,test} from 'vitest';
import {compilePerformCutCues} from '$lib/runtime/pgm/PerformCutCues';

test('analysis peaks retain their performed offbeat timestamp and obey the minimum hold',()=>{
  const cues=compilePerformCutCues([{name:'mix',events:[{time:1,strength:.1},{time:1.21,strength:1},{time:1.9,strength:.8}]}],.48,[]);
  expect(cues).toEqual([{time:1.21},{time:1.9}]);
});
test('density and strength remove weak accents without creating substitute beat cuts',()=>{
  const channels=[{name:'vocals',events:[{time:1,strength:.1},{time:2,strength:.4},{time:3,strength:.9}]}];
  expect(compilePerformCutCues(channels,.48,[],50,.5)).toEqual([{time:3}]);
  expect(compilePerformCutCues([],.48,[])).toEqual([]);
});
