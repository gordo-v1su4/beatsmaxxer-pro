import {expect,test} from 'vitest';
import {PresentationClock} from '$lib/export/presentationClock';

test('removes measured capture startup and follows changing audible output latency',()=>{
  const clock=new PresentationClock();
  clock.add(0,0);clock.add(.05,0);clock.add(1.05,1);clock.add(2.07,2);
  expect(clock.map(.05)).toBe(0);
  expect(clock.map(.55)).toBeCloseTo(.5);
  expect(clock.map(1.56)).toBeCloseTo(1.5);
  expect(clock.map(2.07)).toBeCloseTo(2);
});

test('does not silently retime a take with a backwards presentation clock',()=>{
  const clock=new PresentationClock();clock.add(0,0);clock.add(1,1);
  expect(()=>clock.add(1.1,.5)).toThrow('backwards');
});
