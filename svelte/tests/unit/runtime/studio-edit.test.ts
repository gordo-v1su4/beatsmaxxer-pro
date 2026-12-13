import {describe,it,expect} from 'vitest';
import {compose,paintCue,transitionSpans,directions,looks,makeParts,presets,redlineShots,sample,travel,validateEdit,type Edit,type Transition} from '$lib/studio/score';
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
  it('paints directly into the playing edit and respects the protected boundaries',()=>{
    const fixture = variant('Intercut');
    const i = fixture.cues.findIndex(c => c.section === 1);
    const at = fixture.cues[i].at + beat / 2;
    const slot = 6;
    const painted = paintCue(fixture, at, slot);
    expect(painted.cues).toHaveLength(fixture.cues.length + 1);
    expect(sample(painted, at).main.slot).toBe(slot);
    expect(paintCue(painted, at, slot)).toEqual(fixture);
    expect(paintCue(fixture, fixture.cues[i].at, fixture.cues[i].slot)).toBe(fixture);
    const locked = structuredClone(fixture);
    locked.parts[1].locked = true;
    expect(paintCue(locked, at, slot)).toBe(locked);
    locked.parts[1].locked = false;
    locked.cues[i].locked = true;
    expect(paintCue(locked, at, slot)).toBe(locked);
    expect(paintCue(fixture, at, 27)).toBe(fixture);
  });
  it('marks the same intervals as the live compositor including short tails',()=>{
    for (const transition of ['Cut','Intercut','Jump cut','Whip'] as const) {
      const test = variant(transition);
      const i = test.cues.findIndex(c => c.section === 1);
      const intervals = transitionSpans(test, i);
      const before = test.cues[i - 1].at;
      for(let t = before + .003; t < test.cues[i].at; t += 1/96) {
        expect(intervals.some(s => t >= s.start && t < s.end)).toBe(sample(test,t).progress > 0);
      }
    }
  });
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
    for(const kind of ['Jump cut','Intercut','Whip','Match zoom','Luma','Light wash'] as const){
      const b=sample(variant(kind),t);
      expect(b.main.slot).toBe(a.main.slot);expect(b.seconds).toBeCloseTo(a.seconds);
    }
  });
  it('jumps forward in one shot, then changes banks once with no overlap',()=>{
    const jump=variant('Jump cut');
    const i=jump.cues.findIndex(c=>c.section===1);
    jump.cues[i-1]={...jump.cues[i-1],motion:'Normal',offset:0};
    const steps=transitionSpans(jump,i);
    expect(steps).toHaveLength(4);
    for(const {start,end} of steps){
      const frame=sample(jump,start+.001);
      expect(frame.b).toBeUndefined();
      expect(frame.mix).toBe(0);
      expect(frame.main.section).toBe(0);
      expect(frame.nextSwitch).toBeCloseTo(end,8);
    }
    const edge=steps[1].start;
    expect(sample(jump,edge).seconds-sample(jump,edge-.001).seconds).toBeGreaterThan(.10);
  });
  it('turns retired crossfades into hard cuts when reopening a workflow',()=>{
    const saved=JSON.parse(JSON.stringify(edit));
    saved.cues[1].transition='Dissolve';
    expect(validateEdit(saved).cues[1].transition).toBe('Cut');
    saved.cues[1].transition='unknown';
    expect(()=>validateEdit(saved)).toThrow();
  });
  it('disperses the incoming room for half a beat, then one, then stays there',()=>{
    const timeline=variant('Intercut');
    expect([8,4.6,4.4,4.1,3.9,2.1,1.9,1.1,.9,.1,0,-1,-8].map(n=>
      sample(timeline,(16-n)*beat).main.section)).toEqual([0,0,1,1,0,0,1,1,0,0,1,1,1]);
  });
  it('wakes the live program on every intercut edge even within a nominal output frame',()=>{
    const test=variant('Intercut');
    const index=test.cues.findIndex(c=>c.section===1);
    const edges=transitionSpans(test,index).flatMap(s=>[s.start,s.end]);
    edges.push(test.cues[index].at);
    expect(edges).toHaveLength(5);
    let before=sample(test,test.cues[index-1].at);
    for(const at of edges){
      expect(before.nextSwitch).toBeCloseTo(at,8);
      const after=sample(test,at);
      expect(after.main.slot).not.toBe(before.main.slot);
      expect(after.nextSwitch).toBeGreaterThan(at);
      before=after;
    }
    expect(sample(test,0,test.cues[0]).nextSwitch).toBe(Infinity);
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
  it('maps the uninterrupted group performance to four bars of the actual chorus',()=>{
    const start=40.812762;
    const solo=compose({...base,demo:true,parts:[{name:'CHORUS 5',start,end:start+beat*32,scene:shots[10].scene,strong:true,locked:false}]},
      {...options,grid:Array.from({length:33},(_,i)=>start+beat*i)});
    expect(files[10].name).toBe('11-Chorus.mp4');
    expect(files[11].name).toBe('12-Turn.mp4');
    expect(solo.cues[0]).toMatchObject({slot:10,motion:'Chorus ramp',look:'Clean'});
    expect(solo.cues[1].at).toBeCloseTo(start+beat*16);
    expect(sample(solo,start).seconds).toBeCloseTo(0);
    const current=compose({...base,demo:true,parts:[{...parts[0],end:start},{...solo.parts[0]}]},options);
    expect(sample(current,start-.000001)).toMatchObject({seconds:0,main:{slot:10}});
    expect(sample(current,start-.001).main.section).toBe(0);
    expect(sample(solo,start+beat*4).seconds).toBeCloseTo(.917);
    expect(sample(solo,start+beat*12).seconds).toBeCloseTo(2.43);
    expect(travel('Freeze',24,beat)).toBe(0);
    expect(travel('Half-time',2,beat)).toBe(1);
    for(let i=1;i<=384;i++){
      const seconds=travel('Chorus ramp',i*beat/24,beat);
      expect(seconds).toBeGreaterThan(travel('Chorus ramp',(i-1)*beat/24,beat));
      expect(seconds).toBeLessThan(shots[10].duration);
    }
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
  it('uses normal speed when motion is zero, even for the authored turn and group performance',()=>{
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
