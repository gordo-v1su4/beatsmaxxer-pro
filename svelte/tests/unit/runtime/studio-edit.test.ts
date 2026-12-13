import {describe,it,expect} from 'vitest';
import {compose,directions,looks,makeParts,presets,redlineShots,sample,travel,validateEdit,type Edit,type Transition} from '$lib/studio/score';
import files from '$lib/studio/selects.json';

const beat=60/125,grid=Array.from({length:400},(_,i)=>i*beat);
const shots=redlineShots(files);
const parts=makeParts([{name:'Verse',bars:4},{name:'Chorus',bars:4}],32*beat,beat,grid,shots,false);
const base:Edit={version:1,seed:11,title:'Test',demo:false,beat,parts,cues:[],shots};
const options={direction:directions[0],grid,notes:[beat*4,beat*16],density:50,fx:70,motion:50};
const edit=compose(base,options);
function variant(transition:Transition){
  return {...edit,cues:edit.cues.map(c=>c.at===16*beat?{...c,transition,beats:4}:c)};
}

describe('music video timeline',()=>{
  it('offers 12 unique prepared sources and 28 distinct named looks',()=>{
    expect(new Set(files.map(f=>f.sha256)).size).toBe(12);
    expect(new Set(presets.map(p=>p.name)).size).toBe(28);
    for(const name of looks.slice(1))expect(presets.filter(p=>p.look===name)).toHaveLength(4);
  });
  it('composes repeatably and keeps the bank after the chorus landed',()=>{
    expect(compose(base,options)).toEqual(edit);
    expect(edit.cues.filter(c=>c.section===1).every(c=>[2,3].includes(c.slot))).toBe(true);
    expect(validateEdit(JSON.parse(JSON.stringify(edit)))).toEqual(edit);
  });
  it('keeps both beat and incoming frame invariant on handoff',()=>{
    const t=16*beat;
    const a=sample(variant('Cut'),t);
    for(const kind of ['Dissolve','Intercut','Whip','Match zoom','Luma','Light wash'] as const){
      const b=sample(variant(kind),t);
      expect(b.main.slot).toBe(a.main.slot);expect(b.seconds).toBeCloseTo(a.seconds);
    }
    const blend=variant('Dissolve');
    const b=sample(blend,t-2*beat);
    expect(b.mix).toBeCloseTo(.5);
    expect(sample(blend,t-1.9*beat).seconds).not.toBe(b.seconds);
    expect(sample(blend,t-1.9*beat).second).not.toBe(b.second);
  });
  it('disperses the incoming room for half a beat, then one, then stays there',()=>{
    const timeline=variant('Intercut');
    expect([8,4.6,4.4,4.1,3.9,2.1,1.9,1.1,.9,.1,0,-1,-8].map(n=>
      sample(timeline,(16-n)*beat).main.section)).toEqual([0,0,1,1,0,0,1,1,0,0,1,1,1]);
  });
  it('keeps the red wardrobe first and the black wardrobe after the handoff',()=>{
    const boundaries=[40.812762,69.625729,102.28249,133.1,150.304933,182.88];
    const sections=boundaries.map((timeEndS,i)=>({name:i===1?'Chorus':'Verse',bars:8,timeEndS}));
    const parts=makeParts(sections,182.88,beat,[],shots,true);
    const timed=compose({...base,demo:true,parts},{...options,grid:[]});
    const red=new Set([8,9,10]);
    expect(timed.cues.find(c=>c.reason==='Dance · 16 beats')?.at).toBeCloseTo(40.812762);
    expect(timed.cues.some(c=>c.at===69.625729)).toBe(true);
    for(const c of timed.cues)expect(red.has(c.slot)).toBe(c.at<69.625729);
    expect(new Set(timed.cues.map(c=>c.slot)).size).toBe(12);
  });
  it('does not flash the incoming shot for a partial frame on a four-beat tail',()=>{
    const at=69.625729, beat=.480200247368421;
    const timed={...edit,beat,cues:[{...edit.cues[0],slot:8,at:67.704532},
      {...edit.cues[1],slot:1,at,transition:'Intercut' as const}]};
    expect([67.704532,67.7047,at-3.25*beat,at-2.5*beat,at-1.5*beat,at-.5*beat,at].map(t=>
      sample(timed,t).main.slot)).toEqual([8,8,1,8,1,8,1]);
  });
  it('keeps locked cuts and regenerates only one part',()=>{
    const before=structuredClone(edit);
    before.cues[0].locked=true;
    const rerolled=compose(before,{...options,direction:directions[3]},0);
    expect(rerolled.cues[0]).toEqual(before.cues[0]);
    expect(rerolled.cues.filter(c=>c.section===1)).toEqual(before.cues.filter(c=>c.section===1));
    before.parts[0].locked=true;
    expect(compose(before,options,0).cues).toEqual(before.cues);
  });
  it('integrates ramps and returns to 1x after each movement',()=>{
    expect(travel('Quarter',1,beat)).toBe(.25);
    expect(travel('Dive',beat*4,beat)).toBeCloseTo(beat*2.5);
    expect(travel('Glide',beat*8+1,beat)-travel('Glide',beat*8,beat)).toBeCloseTo(1);
    expect(travel('Repeat',beat*.5,beat)).toBe(0);
  });
  it('maps the closing room performance to four bars of the actual chorus',()=>{
    const start=40.812762;
    const solo=compose({...base,demo:true,parts:[{name:'CHORUS 5',start,end:start+beat*32,scene:shots[10].scene,strong:true,locked:false}]},
      {...options,grid:Array.from({length:33},(_,i)=>start+beat*i)});
    expect(solo.cues[0]).toMatchObject({slot:10,motion:'Half-time',look:'Clean'});
    expect(solo.cues[1].at).toBeCloseTo(start+beat*16);
    expect(sample(solo,start).seconds).toBeCloseTo(8);
    expect(sample(solo,start+beat*4).seconds).toBeCloseTo(9.1);
    expect(sample(solo,start+beat*12).seconds).toBeCloseTo(11.08);
    expect(travel('Freeze',24,beat)).toBe(0);
    for(let i=1;i<=384;i++)expect(travel('Half-time',i*beat/24,beat)).toBeGreaterThan(travel('Half-time',(i-1)*beat/24,beat));
  });
  it('uses different pieces of each returning angle and changes shot lengths inside a phrase',()=>{
    const warehouse=compose({...base,demo:true,parts:[{...parts[1],start:0,end:beat*32,scene:shots[6].scene}]},options);
    const intervals=warehouse.cues.map((c,i)=>Math.round(((warehouse.cues[i+1]?.at??32*beat)-c.at)/beat));
    expect(new Set(intervals).size).toBeGreaterThan(1);
    expect(intervals.reduce((n,b)=>n+b,0)).toBe(32);
    for(const slot of [6,7]){
      const angles=warehouse.cues.filter(c=>c.slot===slot);
      expect(new Set(angles.map(c=>c.offset)).size).toBeGreaterThan(2);
      for(const c of angles){
        const i=warehouse.cues.indexOf(c);
        expect(c.offset+travel(c.motion,intervals[i]*beat,beat)).toBeLessThanOrEqual(shots[slot].duration);
      }
    }
  });
  it('uses normal speed when motion is zero, even for the authored turn and solo',()=>{
    const start=150.304933;
    const dry=compose({...base,demo:true,parts:[{...parts[0],start:33.130472,end:40.812762},
      {...parts[1],start,end:start+beat*32,scene:shots[10].scene}]},{...options,motion:0,fx:0});
    expect(dry.cues.every(c=>c.motion==='Normal'&&c.look==='Clean')).toBe(true);
  });
  it('does not accept invalid files',()=>{
    for(const change of [{at:NaN},{mix:-1},{look:'unknown'},{beats:16},{slot:13},{section:-1}]){
      expect(()=>validateEdit({...edit,cues:[{...edit.cues[0],...change}]} as Edit)).toThrow();
    }
  });
});
