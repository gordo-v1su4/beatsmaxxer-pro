import type { Cue, Edit, Options, Part } from './score';

import {pulseTravel,rampSchedule} from '../runtime/timing/pulse';
export {pulseTravel} from '../runtime/timing/pulse';

// Always take the opening of a section. The dotted grid follows measured
// beat lengths and restarts at the next section, never inside a locked cut.
function beatTimes(part:Part,beat:number,grid:readonly number[]){
  const result=[part.start];
  const origin=grid.findIndex(t=>Math.abs(t-part.start)<beat*.15);
  const at=(index:number)=>{
    if(origin<0)return part.start+index*beat;
    const last=grid.length-1;
    return grid[Math.min(origin+index,last)]+Math.max(0,origin+index-last)*beat;
  };
  for(let i=1;i<8192;i++){
    const n=1.5*i;
    const t=(at(Math.floor(n))+at(Math.ceil(n)))/2;
    if(t>=part.end-beat*.25)break;
    if(t>result.at(-1)!+beat*.5)result.push(t);
  }
  return result;
}

function nearestDistance(times:readonly number[],target:number){
  let lo=0,hi=times.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(times[mid]<target)lo=mid+1;else hi=mid;
  }
  return Math.min((times[lo]??Infinity)-target,target-(times[lo-1]??-Infinity));
}

// Keep the strongest musical coincidences. Use a repeating two-bar
// priority for ties, so lowering the density leaves deliberate rests.
function eligible(part:Part,beat:number,options:Options,accents:readonly number[],locks:Cue[]){
  const locked=locks.map(c=>c.at);
  const times=beatTimes(part,beat,options.grid)
    .filter(t=>nearestDistance(locked,t)>beat*.45);
  const ranked=times.map((at,i)=>{
    const distance=nearestDistance(accents,at);
    const accent=Math.max(0,1-distance/(beat*.2));
    const priority=at===part.start?Infinity:accent*4+[1,0,.5,.25,.8,.1,.45,.3][i%8];
    return {at,priority};
  });
  const take=Math.max(Number(times[0]===part.start),Math.round(times.length*options.density/100));
  const keep=ranked.sort((a,b)=>b.priority-a.priority).slice(0,take).map(t=>t.at);
  return [...keep,...locked].sort((a,b)=>a-b);
}

// This is the one-beat DOT edit. Keep clip selection within the authored
// section bank while each deck runs independently through off-air periods.
export function composePulse(edit:Edit,options:Options,only?:number):Edit{
  const {beat}=edit;
  const cues:Cue[]=[];
  const channels=options.channels?.filter(c=>c.length)??[];
  const accents=[...(options.notes.length?options.notes:options.onsets??[])].sort((a,b)=>a-b);
  const fallback=accents.length?accents:options.grid;
  const schedules=edit.shots.map((shot,i)=>rampSchedule(
    channels.length?channels[i%channels.length]:fallback,shot.slot,beat,options.motion));
  let index=only===undefined?0:edit.seed+1;
  for(const [section,part] of edit.parts.entries()){
    const before=edit.cues.filter(c=>c.section===section);
    const pool=edit.shots.filter(s=>s.scene===part.scene);
    if(!pool.length||before.length&&(part.locked||only!==undefined&&only!==section)){cues.push(...before);continue;}
    const locks=before.filter(c=>c.locked);
    const times=eligible(part,beat,options,accents,locks);
    for(const [i,at] of times.entries()){
      const locked=locks.find(c=>c.at===at);
      if(locked){cues.push(locked);continue;}
      let shot=pool[index++%pool.length];
      if(shot.slot===cues.at(-1)?.slot&&pool.length>1)shot=pool[index++%pool.length];
      const deck=edit.shots.indexOf(shot);
      const until=times[i+1]??part.end;
      const triggers=schedules[deck];
      const ramps=triggers.filter(t=>t+2*beat>at&&t<until);
      const accent=nearestDistance(accents,at)<beat*.2;
      const start=deck*shot.duration/edit.shots.length;
      const offset=(start+pulseTravel(at,beat,{at:0,ramps:triggers}))%shot.duration;
      cues.push({
        at,slot:shot.slot,section,offset,locked:false,transition:'Cut',beats:2,
        motion:ramps.length?'Pulse ramp':'Normal',...(ramps.length?{ramps}:{}),
        look:options.fx&&accent?'Anamorphic':'Clean',mix:options.fx,amount:56,size:52,
        reason:i===0?'Section downbeat':accent?'Dotted beat · accent':'Dotted beat'
      });
    }
  }
  if(cues.length>8192)throw new Error('This song exceeds 8,192 cuts. Increase Skip % or use a longer shot preset.');
  return {...edit,seed:edit.seed+1,title:options.direction.name,cues,
    controls:{density:options.density,motion:options.motion,fx:options.fx}};
}
