import {sampleEnergy,type BandEnergy,type BandHits,type Hit} from '../audio/bandHits';
import { mapKind } from '../media/maps/mapData';
import { hasMap, maskFor, sourceForMap, type AreaMask, type MapTime } from '../media/maps/mapAtlas';
import type {Look} from '../studio/score';
import {activeInserts, type Insert, type LookId, type OutputRack, type ResponseShape} from './outputRack';

type Frame={positionSeconds:number;beatPosition:number;beatIntervalSeconds:number};
type Lane={label:string;hits:Hit[]};
export type MusicBank=ReadonlyMap<string,Lane> & {readonly energy?:BandEnergy|null};
export type DrivenInsert=Insert & {strength:number;phase:number;variation:number;bass:number;body:number;air:number;mask?:AreaMask};
type Input={
  energy?:BandEnergy|null;
  features?:Record<string,{onsets:Hit[]}>;
  midi?:{name:string;events:Hit[]}[];
  bands?:BandHits|null;
  onsets?:readonly number[];
};

const defaults:Record<LookId,[string,string,number]>={
  facet:['stem:synth','fft:mid',.55],
  flare:['fft:high','stem:drums',.64],
  rush:['midi:bass','fft:low',.68],
  split:['midi:vocals','fft:mid',.36],
  ink:['stem:bass','fft:low',.46],
  neon:['midi:synth','fft:high',.52],
  ripple:['stem:drums','fft:low',.85],
  sweep:['stem:vocals','fft:mid',1.1],
  stretch:['midi:synth','fft:high',.36],
  fluted:['midi:bass','fft:low',.72],
  grating:['fft:high','stem:drums',.81],
  polar:['stem:vocals','fft:mid',.95],
  offset:['stem:drums','fft:low',.54],
  fiber:['midi:synth','fft:high',.58],
  titanium:['fft:mid','stem:vocals',.86]
};
const looks:Record<Look,LookId>={
  Clean:'facet','Optical bloom':'flare',Anamorphic:'sweep','Motion echo':'rush',
  'Time panels':'stretch','Split focus':'facet',Prism:'neon','Film cadence':'ink'
};

// Compile once on song or MIDI edits. Preserve the first note of a chord,
// and scale each part to its own dynamics so a quiet MIDI track is usable.
export function compileMusic(input:Input):MusicBank {
  const bank=new Map<string,Lane>();
  function add(id:string,label:string,source:Hit[]){
    const hits:Hit[]=[];
    for(const e of source.filter(e=>e.strength>0&&Number.isFinite(e.time)&&e.time>=0).sort((a,b)=>a.time-b.time)){
      const prior=hits.at(-1);
      if(prior&&e.time-prior.time<.028)prior.strength=Math.max(prior.strength,e.strength);
      else hits.push({time:e.time,strength:e.strength});
    }
    const levels=hits.map(h=>h.strength).sort((a,b)=>a-b);
    const scale=levels[Math.floor(levels.length*.92)]||1;
    for(const hit of hits)hit.strength=Math.sqrt(Math.min(1,hit.strength/scale));
    bank.set(id,{label,hits});
  }
  if(input.features?.mix?.onsets.length)add('mix','Mix hits',input.features.mix.onsets);
  else if(input.onsets?.length)add('mix','Mix hits',input.onsets.map(time=>({time,strength:1})));
  if(input.bands)for(const key of ['low','mid','high'] as const)add('fft:'+key,'FFT '+key,input.bands[key]);
  for(const [name,f] of Object.entries(input.features??{})){
    if(name!=='mix')add('stem:'+name.toLowerCase(),'Stem · '+name,f.onsets);
  }
  for(const channel of input.midi??[]){
    const id='midi:'+channel.name.toLowerCase();
    let key=id,n=1;
    while(bank.has(key))key=id+' #'+(++n);
    add(key,'MIDI · '+channel.name+(n>1?' '+n:''),channel.events);
  }
  return Object.assign(bank,{energy:input.energy});
}

type Route={id:LookId;drive?:string;shape?:ResponseShape};
export function driveLane(bank:MusicBank,fx:Route){
  if(fx.drive&&fx.drive!=='auto')return fx.drive;
  const [primary,backup]=defaults[fx.id];
  if(bank.get(primary)?.hits.length)return primary;
  if(bank.get(backup)?.hits.length)return backup;
  if(bank.has('mix'))return 'mix';
  if(bank.has(backup))return backup;
  return bank.keys().next().value??'beat';
}

function latestHit(bank:MusicBank,lane:string,time:number){
  const hits=bank.get(lane)?.hits;
  if(!hits?.length)return;
  let lo=0,hi=hits.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(hits[mid].time<=time+1e-6)lo=mid+1;
    else hi=mid;
  }
  return lo?hits[lo-1]:undefined;
}

function newAttack(bank:MusicBank,route:Route,previous:Frame,frame:Frame){
  const lane=driveLane(bank,route);
  if(lane==='beat')return Math.floor(frame.beatPosition)>Math.floor(previous.beatPosition);
  const hit=latestHit(bank,lane,frame.positionSeconds);
  return !!hit&&hit.time>previous.positionSeconds+1e-6;
}

// The output cadence controls sustained motion. A new musical attack can
// redraw just the program, like a hard cut between two regular frames.
export function outputAttack(rack:OutputRack,slot:number,bank:MusicBank,previous:Frame|null,
  frame:Frame,shot?:{look:Look;mix:number;amount:number}){
  if(!previous||frame.positionSeconds<=previous.positionSeconds)return false;
  if(shot&&shot.look!=='Clean'&&shot.mix>0&&shot.amount>0&&
    newAttack(bank,{id:looks[shot.look]},previous,frame))return true;
  if(rack.bypass)return false;
  for(const fx of rack.inserts){
    if(!fx.enabled||!fx.beat||!fx.mix||!fx.amount||(fx.slot>=0&&fx.slot!==slot))continue;
    const kind=mapKind(fx.area);
    if(kind&&!hasMap(sourceForMap(slot),kind))continue;
    if(newAttack(bank,fx,previous,frame))return true;
  }
  return false;
}

function pulse(bank:MusicBank,route:Route,frame:Frame){
  const lane=driveLane(bank,route);
  const period=Math.max(.01,frame.beatIntervalSeconds);
  const shape=route.shape??'hit';
  const duration=defaults[route.id][2]*(shape==='punch'?.54:shape==='flow'?1.9:1);
  let strength=1,age=0,anchor=0;
  if(lane==='beat'){
    anchor=Math.floor(frame.beatPosition);
    age=frame.beatPosition-anchor;
  }else{
    const hit=latestHit(bank,lane,frame.positionSeconds);
    if(hit){
      age=Math.max(0,frame.positionSeconds-hit.time)/period;
      strength=hit.strength;
      anchor=hit.time*3.87;
    }else if(shape==='flow'&&lane.startsWith('fft:')){
      // A held note can be audible before the first detected attack.
      strength=0;
    }else return {strength:0,phase:0,variation:0};
  }
  const phase=Math.min(1,age/duration);
  // Preserve the leading edge for one output frame even on a quiet hit.
  const sustain=Math.min(.42,.045/(period*duration));
  const release=Math.max(0,phase-sustain)/(1-sustain);
  let level=shape==='punch'?strength**3*(1-release)**3:
    shape==='flow'?strength*(1-release*release):strength*(1-release)**2;
  // Only a directly selected frequency band sustains from the mix. A
  // selected vocal or MIDI lane always returns to zero between phrases.
  if(shape==='flow'&&lane.startsWith('fft:')){
    const energy=sampleEnergy(bank.energy,frame.positionSeconds,lane.slice(4) as 'low'|'mid'|'high');
    level=Math.max(level,Math.max(0,energy-.035)*.82);
  }
  // Alternate the optical arrangement at each onset. It is stable while
  // the note decays and identical after a seek or offline export.
  const cycle=(anchor+1)*.61803398875;
  return {strength:level,phase,variation:(cycle-Math.floor(cycle))*2-1};
}

export function driveFor(bank:MusicBank,fx:Insert,frame:Frame) {
  const hit=pulse(bank,fx,frame);
  const depth=fx.beat/100;
  return {strength:1-depth+depth*hit.strength,phase:hit.phase*depth+.21*(1-depth),variation:depth?hit.variation*depth:0};
}

export function shotPulse(bank:MusicBank,frame:Frame,look:Look) {
  return look==='Clean'?0:pulse(bank,{id:looks[look]},frame).strength;
}

export function drivenInserts(rack:OutputRack,slot:number,bank:MusicBank,frame:Frame,time?:MapTime):DrivenInsert[] {
  const result:DrivenInsert[]=[];
  const active=activeInserts(rack,slot);
  if(!active.length)return result;
  const low=sampleEnergy(bank.energy,frame.positionSeconds,'low');
  const mid=sampleEnergy(bank.energy,frame.positionSeconds,'mid');
  const high=sampleEnergy(bank.energy,frame.positionSeconds,'high');
  for(const fx of active){
    const hit=driveFor(bank,fx,frame);
    // An inactive lane costs no fullscreen pass or texture copy.
    if(hit.strength>.001){
      const depth=fx.beat/100;
      // A missing map never turns an isolated look into a full-frame one.
      let mask:AreaMask|undefined;
      if(fx.area && fx.area!=='all'){
        mask=time && maskFor(fx.area,time);
        if(!mask)continue;
      }
      result.push({...fx,...hit,bass:low*depth,body:mid*depth,air:high*depth,mask});
    }
  }
  return result;
}
