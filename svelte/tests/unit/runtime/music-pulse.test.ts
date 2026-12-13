import {describe,expect,it} from 'vitest';
import {get} from 'svelte/store';
import {pulseClock,pulseLanes,pulseTravel,rampSchedule} from '$lib/runtime/timing/pulse';
import {PerformRampClocks} from '$lib/runtime/PerformRampClocks';
import {parseTimingSettings} from '$lib/stores/timing';
import {compileMusic} from '$lib/modules/musicDrive';
import type {TimelineFrame} from '$lib/transport';

describe('Perform · Music Pulse',()=>{
  const times=[.509018125,.6280925,.8682425,.9883175,1.107391875,2.5,2.5,3.6,5,7];
  const beat=.48020024736842115;
  it('draws once per eligible note, never inside an active two-beat ramp',()=>{
    expect(rampSchedule(times,0,beat,100)).toEqual([times[0],2.5,3.6,5,7]);
    expect(rampSchedule(times,0,beat,0)).toEqual([]);
    expect([0,3,6,9].map(i=>rampSchedule(times,i,beat,40)[0])).toEqual([times[0],times[1],times[4],times[3]]);
  });
  it('prioritizes original MIDI notes then falls back to stems, FFT, mix or the beat grid',()=>{
    const hits=[{time:.2,strength:.6}];
    const midi=[{name:'Keys',events:[...hits,...hits]}];
    const bands={low:hits,mid:hits,high:hits};
    const bank=compileMusic({midi,features:{drums:{onsets:hits}},bands,onsets:[1]});
    expect(pulseLanes(midi,bank,[1])[0].times).toEqual([.2,.2]);
    expect(pulseLanes([],bank,[1])[0].label).toBe('Stem · drums');
    expect(pulseLanes([],compileMusic({bands}),[1])).toHaveLength(3);
    expect(pulseLanes([],compileMusic({onsets:[1]}),[])[0].times).toEqual([1]);
    expect(pulseLanes(undefined,new Map(),[0,1])[0].times).toEqual([0,1]);
    expect(pulseLanes([],new Map(),[])).toEqual([]);
  });
  it('agrees with the Timing integrator after seeks, loops and replays',()=>{
    const ramps=[.5,2,4,6,9];
    for(const t of [9.4,2,0,5.5,.5,2.13,3,9.4,19]){
      const clock=pulseClock(t,beat,ramps,4,.25);
      expect(clock.sourceSeconds).toBeCloseTo((1+pulseTravel(t,beat,{at:0,ramps}))%4,9);
      expect(clock.segment).toBe(ramps.reduce((n,a)=>n+Number(a<=t)+Number(a+beat*2<=t),0));
    }
    expect(pulseClock(2,beat,ramps,4,0).rate).toBe(.5);
    expect(pulseClock(2+beat,beat,ramps,4,0).rate).toBeCloseTo(2);
    expect(pulseClock(3,beat,ramps,4,0).rate).toBe(1);
  });
  it('rebuilds only for changed inputs and follows the loaded slots through remaps',()=>{
    const clocks=new PerformRampClocks();
    const frame={positionSeconds:0} as TimelineFrame;
    const layers:Record<string,boolean>={'top-0':true,'bottom-5':true};
    expect(clocks.preparePulse(layers,120,100)).toBe(false);
    clocks.setLanes([{label:'A',times:[0]}]);
    clocks.preparePulse(layers,120,100);
    expect(clocks.samplePulse('top-0',4,frame)?.rate).toBe(.5);
    expect(clocks.samplePulse('bottom-5',4,frame)?.sourceSeconds).toBe(2);
    layers['top-0']=false;
    clocks.preparePulse(layers,120,0);
    expect(clocks.samplePulse('bottom-5',4,frame)).toMatchObject({rate:1,sourceSeconds:0});
    expect(clocks.samplePulse('top-0',4,frame)).toBeNull();
    clocks.setLanes([{label:'B',times:[.1]}]);
    clocks.preparePulse(layers,120,100);
    expect(clocks.samplePulse('bottom-5',4,frame)?.rate).toBe(1);
  });
  it('shows meters for newly ready decks even when stopped at the same position',()=>{
    const clocks=new PerformRampClocks();
    const frame={playing:false,generation:1,positionSeconds:0} as TimelineFrame;
    clocks.setLanes([{label:'Beat',times:[0]}]);
    clocks.preparePulse({'top-0':true},120,100);
    clocks.begin();clocks.samplePulse('top-0',0,frame);clocks.publish(frame);
    expect(get(clocks.live)['top-0']).toBeUndefined();
    clocks.begin();clocks.samplePulse('top-0',3,frame);clocks.publish(frame);
    expect(get(clocks.live)['top-0'].rate).toBe(.5);
    clocks.begin();clocks.publish(frame);
    expect(get(clocks.live)['top-0']).toBeUndefined();
  });
  it('round trips the pulse switch and bounds the ramp chance independently from the cut rule',()=>{
    const settings=parseTimingSettings(JSON.stringify({version:1,performEveryStep:true,performPulse:true,performPulseChance:120}));
    expect(settings).toMatchObject({performEveryStep:true,performPulse:true,performPulseChance:100});
    expect(parseTimingSettings(JSON.stringify({version:1,performRemapping:true})))
      .toMatchObject({performPulse:false,performPulseChance:40});
  });
});
