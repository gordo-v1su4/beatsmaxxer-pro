import {expect,test} from 'vitest';
import {AudioTimeline} from '$lib/transport/AudioTimeline';

test('a scheduled audio source waits for its start on the presentation clock',()=>{
  const context={currentTime:10,sampleRate:48000};
  const timeline=new AudioTimeline();timeline.bindContext(context);
  timeline.play(40,10.05);
  context.currentTime=10.025;
  expect(timeline.getPositionSeconds()).toBe(40);
  context.currentTime=10.1;
  expect(timeline.getPositionSeconds()).toBeCloseTo(40.05,8);
});

test('presentation uses the output timestamp while source scheduling keeps processing time',()=>{
  let output=9.95;
  const context={currentTime:10,sampleRate:48000,getOutputTimestamp:()=>({contextTime:output})};
  const timeline=new AudioTimeline();timeline.bindContext(context);
  timeline.setOutputPresentation(true);timeline.play(40,timeline.getAudioSchedulingTime());
  expect(timeline.getPositionSeconds()).toBe(40);
  context.currentTime=10.1;output=10.05;
  expect(timeline.getPositionSeconds()).toBeCloseTo(40.05,8);
  expect(timeline.getAudioSchedulingTime()).toBe(10.1);
});
