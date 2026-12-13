import {expect,test} from 'vitest';
import {suggestParts} from '$lib/studio/phrases';
import {compose,directions,validateEdit,type Shot} from '$lib/studio/score';

const shots:Shot[]=['Warm','Warm','Warm','Blue'].map((scene,slot)=>({
  scene,name:'shot'+slot,slot,start:0,duration:5,motion:.6,color:'#ffffff'
}));
const beat=.48;
const duration=384*beat;
const grid=Array.from({length:384},(_,i)=>i*beat);
const events=grid.filter((_,i)=>i>=96&&i<160||i%4===0);
test('reserves a short outro for a lone angle and responds to energy without changing scenes twice',()=>{
  const parts=suggestParts(shots,duration,beat,grid,events);
  expect(parts[0].start).toBe(0);
  expect(parts.at(-1)?.end).toBe(duration);
  expect(parts.every((p,i)=>!i||parts[i-1].end===p.start&&grid.includes(p.start))).toBe(true);
  expect(parts.filter(p=>p.scene==='Blue')).toHaveLength(1);
  expect(parts.at(-1)?.scene).toBe('Blue');
  expect(parts.at(-1)!.start).toBeGreaterThanOrEqual(duration-32*beat-.001);
  expect(parts.some(p=>p.strong&&p.start>=96*beat&&p.end<=160*beat)).toBe(true);
  expect(parts[0].strong).toBe(false);
  const edit=compose({version:1,title:'',beat,demo:false,shots,parts,cues:[],seed:12},
    {grid,notes:[],onsets:events,direction:directions[0],motion:50,density:50,fx:50});
  expect(validateEdit(edit).cues.length).toBeGreaterThan(32);
  expect(new Set(edit.cues.map(c=>c.slot)).size).toBe(4);
  expect(edit.cues.filter(c=>c.transition==='Intercut')).toHaveLength(1);
  expect(edit.cues.some(c=>c.reason==='Song accent on beat')).toBe(true);
});
test('no measured intensity leaves the pace even and long songs fit the editor',()=>{
  const parts=suggestParts(shots.slice(0,2),12000,beat,[],[]);
  expect(parts.length).toBeLessThanOrEqual(512);
  expect(parts.every(p=>!p.strong&&p.end>p.start)).toBe(true);
  expect(parts.at(-1)?.end).toBe(12000);
});
test('short clips and a late first beat keep each scene once, with no sliver at the end',()=>{
  const short=shots.map((s,i)=>({...s,scene:'Scene '+i}));
  const parts=suggestParts(short,12.05,.5,Array.from({length:24},(_,i)=>.05+.5*i),[]);
  expect(parts.map(p=>p.scene)).toEqual(short.map(s=>s.scene));
  expect(parts.every(p=>p.end-p.start>=1.9)).toBe(true);
  expect(parts.at(-1)?.end).toBe(12.05);
});
