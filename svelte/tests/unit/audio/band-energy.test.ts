import {expect,test} from 'vitest';
import {analyzeSpectrum,bandNames,sampleEnergy} from '$lib/audio/bandHits';

const rate=48000;
function tone(pcm:Float32Array,start:number,end:number,hz:number,level=.5){
  for(let i=Math.round(start*rate);i<Math.round(end*rate);i++){
    pcm[i]=level*Math.sin(2*Math.PI*i*hz/rate);
  }
}

test('empty time, missing analysis and silent audio contribute exactly zero',()=>{
  const {energy}=analyzeSpectrum([new Float32Array(rate)],rate);
  for(const band of bandNames){
    expect(sampleEnergy(null,.5,band)).toBe(0);
    expect(sampleEnergy(undefined,.5,band)).toBe(0);
    expect(energy[band].every(v=>v===0)).toBe(true);
  }
  const ramp={...energy,duration:.02,intervalSeconds:.01,low:Float32Array.of(.25,.75)};
  expect(sampleEnergy(ramp,.005,'low')).toBe(.5);
  expect(sampleEnergy(ramp,.019,'low')).toBe(.75);
  for(const time of [-1,.02,NaN,Infinity])expect(sampleEnergy(ramp,time,'low')).toBe(0);
});

test('effect inputs stay bounded even if an envelope contains invalid samples',()=>{
  const values=Float32Array.of(-.25,1.5,1.5,NaN);
  const energy={intervalSeconds:1,duration:4,low:values,mid:values,high:values};
  expect(sampleEnergy(energy,0,'low')).toBe(0);
  expect(sampleEnergy(energy,1,'mid')).toBe(1);
  expect(sampleEnergy(energy,3,'high')).toBe(0);
});

test('energy-only analysis matches the full pass without emitting local triggers',()=>{
  const pcm=new Float32Array(rate);
  tone(pcm,.2,.8,1000);
  const full=analyzeSpectrum([pcm],rate);
  const prepared=analyzeSpectrum([pcm],rate,'energy-only');
  expect(full.bands.mid.length).toBeGreaterThan(0);
  expect(prepared.bands).toEqual({low:[],mid:[],high:[]});
  expect(prepared.energy).toEqual(full.energy);
});

test('a solo bass line does not amplify faint spectral leakage into a second effect',()=>{
  const pcm=new Float32Array(rate);
  tone(pcm,0,1,87,.9);
  const {energy}=analyzeSpectrum([pcm],rate);
  expect(sampleEnergy(energy,.6,'low')).toBeGreaterThan(.9);
  expect(sampleEnergy(energy,.6,'mid')).toBeLessThan(.1);
  expect(sampleEnergy(energy,.6,'high')).toBeLessThan(.01);
});

test('sustained low, mid and high notes stay separate even in opposite-polarity stereo',()=>{
  const pcm=new Float32Array(rate*3);
  tone(pcm,.1,.9,94);
  tone(pcm,1.1,1.9,1100);
  tone(pcm,2.1,2.9,6200);
  const {energy}=analyzeSpectrum([pcm,pcm.map(v=>-v)],rate);
  for(const [i,playing] of bandNames.entries()){
    for(const band of bandNames){
      const level=sampleEnergy(energy,i+.7,band);
      if(band===playing)expect(level).toBeGreaterThan(.8);
      else expect(level).toBeLessThan(.05);
    }
  }
});

test('levels rise promptly, release gently to silence and preserve softer dynamics after a seek',()=>{
  const pcm=new Float32Array(rate*2);
  tone(pcm,.256,.768,1500,.6);
  tone(pcm,1.4,1.9,1500,.12);
  const {bands,energy}=analyzeSpectrum([pcm],rate);
  const level=(time:number)=>sampleEnergy(energy,time,'mid');
  const sustained=level(.55);
  expect(level(.256)).toBeGreaterThan(.1);
  expect(level(.256)).toBeLessThan(.65);
  expect(level(.28)).toBeGreaterThan(.8);
  expect(level(.8)).toBeGreaterThan(.45);
  expect(level(.8)).toBeLessThan(sustained);
  expect(level(1.32)).toBe(0);
  expect(level(1.7)).toBeCloseTo(sustained*.2,1);
  expect(level(.55)).toBe(sustained);
  expect(bands.mid.some(hit=>hit.time>.3&&hit.time<.74)).toBe(false);
});
