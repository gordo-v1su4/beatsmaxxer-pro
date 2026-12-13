import {describe,expect,it} from 'vitest';
import {compose,directions,validateEdit,sample,type Edit,type Options} from '$lib/studio/score';

const beat=.48;
const direction=directions.find(d=>d.name==='Dotted Pulse')!;
const fixture:Edit={
  version:1,beat,title:'',demo:false,seed:41,cues:[],
  shots:Array.from({length:12},(_,slot)=>({name:'S'+slot,slot,scene:slot<3?'Red':'Black',
    duration:13+slot,start:0,color:'#55eeff',motion:.8})),
  parts:['Red','Black'].map((scene,i)=>({name:scene,scene,locked:false,strong:!!i,start:i*24*beat,end:(i+1)*24*beat}))
};
const options:Options={direction,density:100,fx:0,motion:40,grid:Array.from({length:49},(_,i)=>i*beat),
  notes:[3*beat,7.5*beat,12*beat,15*beat],channels:[[0,.1,.2,.5,1.23,2.34,3.45,4.56],[1,3,5]]};
describe('Dotted Pulse',()=>{
  it('turns over every 1½ beats and keeps both scene banks separate',()=>{
    const edit=compose(fixture,options);
    expect(edit.cues).toHaveLength(32);
    expect(edit.cues.every((c,i)=>Math.abs(c.at-i*1.5*beat)<1e-7&&c.transition==='Cut'&&
      c.look==='Clean'&&c.slot!==edit.cues[i-1]?.slot&&(c.slot<3)===(i<16))).toBe(true);
    expect(new Set(edit.cues.map(c=>c.slot)).size).toBe(12);
    expect(validateEdit(JSON.parse(JSON.stringify(edit)))).toEqual(edit);
  });
  it('holds through weaker beats, preserves downbeats and locks, and repeats on replay',()=>{
    const full=compose(structuredClone(fixture),options);
    const half=compose(fixture,{...options,density:50});
    expect(half.cues.filter(c=>c.section===0).length).toBe(8);
    expect(half.cues.map(c=>c.at)).toContain(3*beat);
    expect(half.cues.map(c=>c.at)).toContain(7.5*beat);
    expect(half).toEqual(compose(fixture,{...options,density:50}));
    full.cues[2].locked=true;
    full.parts[1].locked=true;
    const minimal=compose(full,{...options,density:0});
    expect(minimal.cues.filter(c=>c.section===0).map(c=>c.at)).toEqual([0,3*beat]);
    expect(minimal.cues[1]).toEqual(full.cues[2]);
    expect(minimal.cues.slice(2)).toEqual(full.cues.slice(16));
    expect(compose(fixture,{...options,density:0}).cues.map(c=>c.at)).toEqual([0,24*beat]);
  });
  it('integrates the ½× → 2× → ½× ramp against song time through a hold and a seek',()=>{
    const edit=compose(fixture,{...options,density:0,motion:100});
    expect(sample(edit,0).rate).toBeCloseTo(.5,3);
    expect(sample(edit,beat).rate).toBeCloseTo(2,3);
    expect(sample(edit,beat*2).seconds).toBeCloseTo(beat*2.5,5);
    expect(sample(edit,beat*2+.05).rate).toBeCloseTo(1,3);
    expect(sample(edit,beat).seconds).toBeCloseTo(beat*1.25,5);
    const straight=compose(fixture,{...options,motion:0});
    expect(sample(straight,beat).rate).toBeCloseTo(1);
    expect(()=>validateEdit({...edit,cues:[{...edit.cues[0],ramps:[NaN]}]})).toThrow();
  });
  it('keeps tempo changes and fractional beats from the analyzed grid',()=>{
    const grid=options.grid.map((b,i)=>b+Math.min(i,4)*.03);
    const moved=compose(fixture,{...options,grid});
    expect(moved.cues[1].at).toBeCloseTo(.765);
    expect(moved.cues[2].at).toBeCloseTo(1.53);
    expect(moved.cues[3].at).toBeCloseTo(2.28);
  });
});
