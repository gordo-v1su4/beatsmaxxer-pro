import {expect,test} from 'vitest';
import type {BandHits} from '$lib/audio/bandHits';
import {localRhythm} from '$lib/audio/localRhythm';

function pulses(bpm:number,start:number,count=120){
  const bands:BandHits={low:[],mid:[],high:[]};
  for(let i=0;i<count;i++){
    const time=start+i*60/bpm+.004*Math.sin(i*.9);
    if(i%7!==3)bands.low.push({time,strength:i%4? .65:1});
    if(i%2)bands.mid.push({time:time+.008,strength:.82});
    bands.high.push({time,strength:.52},{time:time+30/bpm,strength:.45});
  }
  return bands;
}

test.each([78,96,119.45,125,147,171])('estimates a steady %s BPM track with syncopation and a pickup',bpm=>{
  const result=localRhythm(pulses(bpm,.19),7200/bpm+.19);
  expect(result?.bpm).toBeCloseTo(bpm,1);
  expect(result!.beats[0]).toBeCloseTo(.19,1);
  expect(result!.beats[115]).toBeCloseTo(.19+115*60/bpm,1);
  expect(result!.beats.at(-1)).toBeLessThan(7200/bpm+.19);
  expect(result!.onsets.length).toBeGreaterThanOrEqual(200);
});
test('leaves quiet, short and unmetered audio on the existing fallback',()=>{
  expect(localRhythm({low:[],mid:[],high:[]},40)).toBeNull();
  expect(localRhythm(pulses(122,0,5),3)).toBeNull();
  let seed=128;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  const scatter=()=>Array.from({length:300},()=>({time:random()*60,strength:random()}));
  expect(localRhythm({low:scatter(),mid:scatter(),high:scatter()},60)).toBeNull();
});
test('does not impose a constant tempo across a tempo change',()=>{
  const a=pulses(120,0,64),b=pulses(135,32,72);
  expect(localRhythm({low:a.low.concat(b.low),mid:a.mid.concat(b.mid),high:a.high.concat(b.high)},64)).toBeNull();
});
test('keeps file zero for a track that starts on the beat',()=>{
  const analysis=localRhythm(pulses(125,0),57.6);
  expect(analysis?.beats[0]).toBe(0);
  expect(analysis?.beats).toHaveLength(120);
});
