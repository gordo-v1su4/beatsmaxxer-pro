import {expect,test,vi} from 'vitest';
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

test('advances between paired device timestamps without moving the scheduling clock',()=>{
  const clock=vi.spyOn(performance,'now').mockReturnValue(995);
  try {
    let stamp={contextTime:9.95,performanceTime:1000};
    const ctx={currentTime:10,sampleRate:48000,outputLatency:.05,getOutputTimestamp:()=>stamp};
    const t=new AudioTimeline(); t.bindContext(ctx);
    t.setOutputPresentation(true);
    t.play(40,10);
    // Both samples straddle a device callback. The music moves 31 ms,
    // even though the most recent hardware stamp advances by 40 ms.
    ctx.currentTime=10.1;
    stamp={contextTime:10.03,performanceTime:1080};
    clock.mockReturnValue(1089);
    expect(t.publishFrame().positionSeconds).toBeCloseTo(40.039,7);
    stamp={contextTime:10.07,performanceTime:1120};
    clock.mockReturnValue(1120);
    expect(t.publishFrame().positionSeconds).toBeCloseTo(40.07,7);
    expect(t.getAudioSchedulingTime()).toBe(10.1);
    clock.mockReturnValue(1160);
    expect(t.publishFrame().contextTimeSeconds).toBe(10.1);
    clock.mockReturnValue(2300);
    expect(t.publishFrame().contextTimeSeconds).toBe(10.1); // Never roll back on a device stall.
    ctx.currentTime=10.2;
    expect(t.publishFrame().contextTimeSeconds).toBeCloseTo(10.15);
    t.setOutputPresentation(false);
    expect(t.publishFrame().contextTimeSeconds).toBe(10.2);
  } finally {clock.mockRestore();}
});
