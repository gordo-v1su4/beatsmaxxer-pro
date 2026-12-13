import { describe, it, expect } from 'vitest';
import { compileMusic, driveFor, drivenInserts, driveLane } from '$lib/modules/musicDrive';
import { fromPreset, insertPack, type Insert } from '$lib/modules/outputRack';

const at = (positionSeconds: number) => ({positionSeconds, beatPosition:positionSeconds * 2, beatIntervalSeconds:.5});
const phrase = [{time:.04,strength:1},{time:1.5,strength:.25}];
const energy = {
  intervalSeconds:.5, duration:2,
  low:Float32Array.of(.45,.9,.4,.25),
  mid:Float32Array.of(.51,.4,.44,.27),
  high:Float32Array.of(.65,.7,.6,.22)
};
const band = compileMusic({energy, bands:{low:phrase,mid:phrase,high:phrase}});
const stems = compileMusic({energy,features:{drums:{onsets:phrase},vocals:{onsets:phrase}},
  bands:{low:phrase,mid:phrase,high:phrase},midi:[{name:'synth',events:phrase},{name:'bass',events:phrase}]});

describe('musical material presets',()=>{
  it('routes combinations to distinct parts of a mix with or without stems',()=>{
    const ids=['glass','alloy','wire'];
    expect(ids.map(id=>insertPack('chain:'+id).map(fx=>driveLane(stems,fx)))).toEqual([
      ['midi:bass','stem:vocals','fft:high'],
      ['midi:bass','fft:mid','stem:drums'],
      ['stem:drums','midi:synth','fft:high']
    ]);
    for(const id of ids)for(const fx of insertPack('chain:'+id))expect(driveLane(band,fx)).toMatch(/^fft:/);
  });
  it('preserves the attack, shortens punch and lets only the routed band sustain',()=>{
    const fx=fromPreset('titanium');
    const value=(shape:Insert['shape'],time:number)=>driveFor(band,{...fx,shape},at(time)).strength;
    for(const shape of ['hit','punch','flow'] as const)expect(value(shape,.06)).toBe(1);
    expect(value('punch',.17)).toBeLessThan(value('hit',.17));
    expect(value('flow',.17)).toBeGreaterThan(value('hit',.17));
    expect(value('flow',1.26)).toBeGreaterThan(.16);
    expect(value('hit',1.26)).toBe(0);
    expect(value('flow',3)).toBe(0);
    for(const drive of ['midi:synth','stem:vocals','midi:missing']) {
      expect(driveFor(stems,{...fx,drive,shape:'flow'},at(1.26)).strength).toBe(0);
    }
  });
  it('follows continuous band energy before the first transient without borrowing from a MIDI lane',()=>{
    const fx={...fromPreset('titanium'),shape:'flow' as const};
    expect(driveFor(band,{...fx,drive:'fft:mid'},at(0)).strength).toBeGreaterThan(.35);
    expect(driveFor(stems,{...fx,drive:'midi:bass'},at(0)).strength).toBe(0);
  });
  it('seeks back to the same geometry and disables all automation at zero response',()=>{
    const fx=fromPreset('fluted');
    const sample=(t:number,beat=100)=>drivenInserts({inserts:[{...fx,beat}],bypass:false},0,stems,at(t))[0];
    const peak=sample(.06);
    expect(peak.bass).toBeCloseTo(.504);
    expect(peak.body).toBeCloseTo(.4968);
    expect(peak.air).toBeCloseTo(.656);
    expect(sample(1.52).variation).not.toBeCloseTo(peak.variation);
    expect(sample(.06)).toEqual(peak);
    expect(sample(.06,0)).toMatchObject({bass:0,body:0,air:0,strength:1,variation:0,phase:.21});
    expect(sample(.06,0)).toEqual(sample(1.52,0));
    expect(sample(.73)).toBeUndefined();
  });
});
