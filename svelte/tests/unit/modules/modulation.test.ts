import { expect,test } from 'vitest';
import { modulateModuleParams,sampleModulationEnvelope } from '$lib/modules/modulation';
const signals={amplitude:.8,bass:.2,high:.1,midi:.5,vocals:.25,synth:.7,bassStem:.4};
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
  expect(sampleModulationEnvelope(undefined,1)).toBe(0);
});

test('input gain makes quiet notes usable without changing timing or the authored value range',()=>{
  const p={amt:60,mod_amt_source:4,mod_amt_min:5,mod_amt_max:95,mod_amt_gain:1200};
  expect(modulateModuleParams('punch',p,{...signals,midi:5/127}).amt).toBeCloseTo(5+90*60/127);
  expect(modulateModuleParams('punch',p,{...signals,midi:127/127}).amt).toBe(95);
  expect(modulateModuleParams('punch',{...p,mod_amt_gain:0},signals).amt).toBe(5);
});
