import type {MusicBank} from '../../modules/musicDrive';

export type PulseLane={label:string;times:readonly number[]};
type Notes={name:string;events:readonly {time:number}[]};

// Keep the original note-ons for the seeded draw, including chord notes.
// Dynamics and chord folding in the insert envelopes are independent.
export function pulseLanes(midi:readonly Notes[]|undefined,bank:MusicBank,grid:readonly number[]):PulseLane[]{
  const notes=(midi??[]).filter(c=>c.events.length).map(c=>({
    label:'MIDI · '+c.name,times:c.events.map(n=>n.time).sort((a,b)=>a-b)
  }));
  if(notes.length)return notes;
  for(const prefix of ['stem:','fft:','mix']){
    const lanes:PulseLane[]=[];
    for(const [id,lane] of bank){
      if(id.startsWith(prefix)&&lane.hits.length)lanes.push({label:lane.label,times:lane.hits.map(h=>h.time)});
    }
    if(lanes.length)return lanes;
  }
  return grid.length?[{label:'Beat grid',times:grid}]:[];
}

export function rampSchedule(events:readonly number[],slot:number,beat:number,chance:number){
  const times:number[]=[];
  let state=(42+slot*997)>>>0, free=0;
  for(const t of events){
    if(!Number.isFinite(t)||t<free)continue;
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    if(state/4294967296>=chance/100)continue;
    times.push(t);
    free=t+2*beat+.12;
  }
  return times;
}

// Integrate 1.25 - .75 cos(2πt / length). Before and after the two-beat
// accent the deck runs at 1×. Subtract the accumulated displacement at
// the cut so seeking into the middle of a ramp gives the same frame.
function displacement(t:number,length:number){
  if(t<=0)return 0;
  if(t>=length)return length/4;
  return t/4-.75*length*Math.sin(2*Math.PI*t/length)/(2*Math.PI);
}

// The integral at an absolute song position is independent of camera
// switches, seeks, tempo multiplier and previously rendered output ticks.
// Use the non-overlap guarantee from rampSchedule to skip finished pulses.
function started(times:readonly number[],t:number){
  let lo=0,hi=times.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(times[mid]<=t)lo=mid+1;
    else hi=mid;
  }
  return lo;
}

export function pulseTravel(t:number,beat:number,cue?:{at:number;ramps?:readonly number[]}){
  const length=beat*2;
  if(!cue?.ramps)return t+displacement(t,length);
  const ramps=cue.ramps;
  function offset(pos:number){
    const count=started(ramps,pos);
    return count?(count-1)*length/4+displacement(pos-ramps[count-1],length):0;
  }
  return t+offset(cue.at+t)-offset(cue.at);
}

export function pulseClock(t:number,beat:number,times:readonly number[],duration:number,origin:number){
  const count=started(times,t),length=2*beat;
  const age=count?t-times[count-1]:Infinity;
  const active=age<length;
  const phase=active?age/length:0;
  const travel=t+(count?(count-1)*length/4+displacement(age,length):0);
  // The opening segment is 0, followed by alternating pulse and hold segments.
  return {segment:2*count-(active?1:0),phase,rate:active?1.25-.75*Math.cos(2*Math.PI*phase):1,sourceSeconds:(origin*duration+travel)%duration};
}
