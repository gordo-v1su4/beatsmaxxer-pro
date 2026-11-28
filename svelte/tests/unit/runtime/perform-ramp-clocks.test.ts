import {expect,test} from 'vitest';
import {PerformRampClocks} from '$lib/runtime/PerformRampClocks';
import {qaTimelineFrame} from '$lib/qa/timelineFrame';
import {defaultClipTiming,rateToY} from '$lib/runtime/timing/envelope';
import {parseTimingSettings} from '$lib/stores/timing';

test('independent clip rates keep advancing when Program selects other clips',()=>{
  const clocks=new PerformRampClocks();
  const ramp=(rate:number)=>({...defaultClipTiming().ramp,points:[{id:'a',x:0,y:rateToY(rate),tension:0},{id:'b',x:1,y:rateToY(rate),tension:0}]});
  const slow=ramp(.5),fast=ramp(2),frame=qaTimelineFrame(0);
  clocks.begin();clocks.sample('top-0','shared',20,frame,slow);clocks.sample('top-1','shared',20,frame,fast);
  const later={...qaTimelineFrame(2),generation:frame.generation};
  clocks.begin();const a=clocks.sample('top-0','shared',20,later,slow),b=clocks.sample('top-1','shared',20,later,fast);
  expect(a.rate).toBeCloseTo(.5);expect(b.rate).toBeCloseTo(2);
  expect(a.sourceSeconds).toBeCloseTo(1);expect(b.sourceSeconds).toBeCloseTo(4);
  clocks.publish(later);clocks.reset();
});

test('Perform ramp presets survive parsing and reject unrelated slot keys',()=>{
  const settings=parseTimingSettings(JSON.stringify({version:1,performRemapping:true,performRamps:{
    'top-0':{enabled:true,ramp:defaultClipTiming().ramp},invalid:{enabled:true,ramp:{}}
  }}));
  expect(settings.performRemapping).toBe(true);
  expect(Object.keys(settings.performRamps??{})).toEqual(['top-0']);
  expect(settings.performRamps?.['top-0'].ramp.points).toEqual(defaultClipTiming().ramp.points);
});

test('quarter-speed resident ramps select consecutive 96fps samples despite callback jitter',()=>{
  const clocks=new PerformRampClocks();
  const ramp={...defaultClipTiming().ramp,points:defaultClipTiming().ramp.points.map(p=>({...p,y:rateToY(.25)}))};
  const first=qaTimelineFrame(.006);
  clocks.begin();clocks.sample('top-0','rife',20,first,ramp);
  for(let n=1;n<=48;n++){
    const frame={...qaTimelineFrame(n/24+(n%3)*.005),generation:first.generation};
    clocks.begin();const sample=clocks.sample('top-0','rife',20,frame,ramp);
    expect(sample.sourceSeconds).toBeCloseTo(n/96,9);
  }
});
