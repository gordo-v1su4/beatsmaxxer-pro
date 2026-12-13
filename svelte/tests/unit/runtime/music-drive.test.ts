import {test,expect} from 'vitest';
import {compileMusic,driveFor,driveLane,shotPulse,outputAttack} from '$lib/modules/musicDrive';
import {fromPreset,outputIds} from '$lib/modules/outputRack';
import {detectBandHits} from '$lib/audio/bandHits';

const at=(positionSeconds:number)=>({positionSeconds,beatPosition:positionSeconds*2,beatIntervalSeconds:.5});
const hit=(time:number,strength=1)=>({time,strength});
const bank=compileMusic({
  features:{drums:{onsets:[hit(.171),hit(1.04)]},vocals:{onsets:[hit(.4)]}},
  midi:[{name:'synth',events:[hit(.31,.06),hit(.31,.09)]},{name:'bass',events:[hit(.8)]}],
  bands:{low:[hit(.21)],mid:[hit(.43)],high:[hit(.71)]}
});

test('auto uses distinct real drum, vocal, synth and FFT attacks across the chain',()=>{
  for(const [id,lane,time] of [['ripple','stem:drums',.171],['sweep','stem:vocals',.4],
    ['stretch','midi:synth',.31],['flare','fft:high',.71]] as const){
    const fx=fromPreset(id);
    expect(driveLane(bank,fx)).toBe(lane);
    expect(driveFor(bank,fx,at(time-.003)).strength).toBe(0);
    expect(driveFor(bank,fx,at(time+.021)).strength).toBeGreaterThan(.8);
    expect(driveFor(bank,fx,at(3))).toMatchObject({strength:0});
  }
  for(const id of outputIds)expect(fromPreset(id).beat).toBe(100);
  expect(shotPulse(bank,at(.725),'Optical bloom')).toBeGreaterThan(.7);
  expect(shotPulse(bank,at(3),'Optical bloom')).toBe(0);
});

test('new attacks redraw the program once, honoring bypass, scope, response and seeks',()=>{
  const fx={...fromPreset('ripple'),slot:3};
  const rack={inserts:[fx],bypass:false};
  expect(outputAttack(rack,3,bank,at(.167),at(.183))).toBe(true);
  expect(outputAttack(rack,3,bank,at(.183),at(.198))).toBe(false);
  expect(outputAttack(rack,3,bank,at(.183),at(.167))).toBe(false);
  expect(outputAttack(rack,2,bank,at(.167),at(.183))).toBe(false);
  expect(outputAttack({...rack,bypass:true},3,bank,at(.167),at(.183))).toBe(false);
  expect(outputAttack({inserts:[{...fx,beat:0}],bypass:false},3,bank,at(.167),at(.183))).toBe(false);
  expect(outputAttack({inserts:[{...fx,drive:'beat'}],bypass:false},3,bank,at(.49),at(.51))).toBe(true);
  expect(outputAttack({inserts:[],bypass:false},3,bank,at(.39),at(.405),
    {look:'Anamorphic',amount:50,mix:100})).toBe(true);
});
test('MIDI follows the selected track exactly and is deterministic after seeks',()=>{
  const fx={...fromPreset('ripple'),drive:'midi:synth'};
  const live=driveFor(bank,fx,at(.351));
  expect(live.strength).toBeGreaterThan(.8);
  expect(driveFor(bank,fx,at(.175)).strength).toBe(0);
  expect(driveFor(bank,fx,at(4)).strength).toBe(0);
  expect(driveFor(bank,fx,at(.351))).toEqual(live);
  expect(driveFor(bank,{...fx,drive:'midi:missing'},at(.351)).strength).toBe(0);
  expect(driveFor(bank,{...fx,drive:'beat'},at(4)).strength).toBe(1);
  expect(driveFor(bank,{...fx,beat:0},at(4)).strength).toBe(1);
});

test('local FFT separates low, mid and high hits and ignores silence',()=>{
  const rate=48000, pcm=new Float32Array(rate*2);
  expect(detectBandHits([pcm],rate)).toEqual({low:[],mid:[],high:[]});
  for(const [t,hz] of [[.2,87],[.75,1100],[1.35,6200]]) {
    for(let i=0;i<rate*.18;i++)pcm[t*rate+i]=.7*Math.sin(Math.PI*i/(rate*.18))*Math.sin(2*Math.PI*i*hz/rate);
  }
  const result=detectBandHits([new Float32Array(pcm.length),pcm],rate);
  for (const [id,t] of [['low',.2],['mid',.75],['high',1.35]] as const) {
    const best=result[id].toSorted((a,b)=>b.strength-a.strength)[0];
    expect(best.time).toBeGreaterThanOrEqual(t-.02);
    expect(best.time).toBeLessThan(t+.085);
  }
});
