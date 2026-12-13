import { expect,test } from 'vitest';
import { AudioModulationFollower,modulateModuleParams,sampleModulationEnvelope } from '$lib/modules/modulation';
const signals={amplitude:.8,bass:.2,high:.1,midi:.5,vocals:.25,synth:.7,bassStem:.4};

test('missing stem analysis preserves authored mix while valid vocal silence still follows the route',()=>{
  const params={mix:100,mod_mix_source:5,mod_mix_min:0,mod_mix_max:100};
  const missing=sampleModulationEnvelope(undefined,38);
  expect(missing).toBeNull();
  expect(modulateModuleParams('tapdelay',params,{...signals,vocals:missing}).mix).toBe(100);
  const silence=sampleModulationEnvelope({intervalSeconds:.1,values:[0,0]},.05);
  expect(silence).toBe(0);
  expect(modulateModuleParams('tapdelay',params,{...signals,vocals:silence}).mix).toBe(0);
});

test('missing MIDI preserves the authored attribute rather than posing as a silent loaded part',()=>{
  const params={amt:60,mod_amt_source:4,mod_amt_min:0,mod_amt_max:100};
  expect(modulateModuleParams('punch',params,{...signals,midi:null}).amt).toBe(60);
  expect(modulateModuleParams('punch',params,{...signals,midi:0}).amt).toBe(0);
});

test('response speed changes gesture timing without changing depth or event sources',()=>{
  function sample(response:number,time:number){
    const f=new AudioModulationFollower(.12,.35);
    f.sample(signals,{time:0,generation:1,playing:true},response);
    return f.sample(signals,{time,generation:1,playing:true},response);
  }
  expect(sample(25,.2).amplitude).toBeLessThan(sample(100,.2).amplitude);
  expect(sample(100,.2).amplitude).toBeLessThan(sample(400,.2).amplitude);
  expect(sample(25,30).amplitude).toBeCloseTo(sample(400,30).amplitude);
  expect(sample(25,.2).midi).toBe(signals.midi);
  expect(sample(25,.2).vocals).toBe(signals.vocals);
});

test('live energy gestures follow an envelope instead of alternating with individual audio peaks',()=>{
  const follower=new AudioModulationFollower(.12,.35);
  let previous=0,maxStep=0;
  for(let i=0;i<=120;i++){
    const value=follower.sample({...signals,amplitude:i%2},{time:i/60,generation:1,playing:true}).amplitude;
    maxStep=Math.max(maxStep,Math.abs(value-previous));previous=value;
  }
  expect(maxStep).toBeLessThan(.14);
  expect(previous).toBeGreaterThan(.3);
  expect(previous).toBeLessThan(.85);
});

test('energy follower is independent of display cadence and clears stale energy on stop or seek',()=>{
  function at(fps:number){const f=new AudioModulationFollower();let value=0;for(let i=0;i<=fps;i++)value=f.sample({...signals,amplitude:1},{time:i/fps,generation:1,playing:true}).amplitude;return value;}
  expect(at(60)).toBeCloseTo(at(120),8);
  const f=new AudioModulationFollower();f.sample(signals,{time:0,generation:1,playing:true});
  f.sample(signals,{time:1,generation:1,playing:true});
  expect(f.sample(signals,{time:1,generation:1,playing:false}).amplitude).toBe(0);
  expect(f.sample(signals,{time:0,generation:2,playing:true}).amplitude).toBe(0);
});

test('normal audio levels have usable travel at unity gain while silence and authored event signals stay exact',()=>{
  const f=new AudioModulationFollower();
  f.sample(signals,{time:0,generation:1,playing:true});
  const result=f.sample({...signals,amplitude:.04},{time:5,generation:1,playing:true});
  expect(result.amplitude).toBeCloseTo(.2);
  expect(result.midi).toBe(signals.midi);
  expect(result.vocals).toBe(signals.vocals);
  expect(f.sample({...signals,amplitude:0},{time:10,generation:1,playing:true}).amplitude).toBeCloseTo(0);
});
test('amplitude drives an actual visual attribute through the chosen range without mutating the base',()=>{
  const params={amt:60,mix:90,mod_amt_source:1,mod_amt_min:10,mod_amt_max:80};
  expect(modulateModuleParams('punch',params,signals)).toMatchObject({amt:66,mix:90});
  expect(params.amt).toBe(60);
});
test('independent sources, inverted ranges and disabled routes preserve their meanings',()=>{
  expect(modulateModuleParams('prism',{split:40,edge:20,mod_split_source:5,mod_split_min:80,mod_split_max:0,mod_edge_source:4,mod_edge_min:0,mod_edge_max:100},signals)).toMatchObject({split:60,edge:50});
  expect(modulateModuleParams('prism',{split:40,mod_split_source:0},signals).split).toBe(40);
  expect(modulateModuleParams('transition',{type:9,mod_type_source:1},signals).type).toBe(9);
});
test('stem amplitude interpolation is song-relative and repeatable after backward seeks',()=>{
  const e={intervalSeconds:.1,values:[0,1,0]};
  expect(sampleModulationEnvelope(e,.05)).toBeCloseTo(.5);
  expect(sampleModulationEnvelope(e,.15)).toBeCloseTo(.5);
  expect(sampleModulationEnvelope(e,.05)).toBeCloseTo(.5);
  expect(sampleModulationEnvelope(undefined,1)).toBeNull();
});

test('input gain makes quiet notes usable without changing timing or the authored value range',()=>{
  const p={amt:60,mod_amt_source:4,mod_amt_min:5,mod_amt_max:95,mod_amt_gain:1200};
  expect(modulateModuleParams('punch',p,{...signals,midi:5/127}).amt).toBeCloseTo(5+90*60/127);
  expect(modulateModuleParams('punch',p,{...signals,midi:127/127}).amt).toBe(95);
  expect(modulateModuleParams('punch',{...p,mod_amt_gain:0},signals).amt).toBe(5);
});
