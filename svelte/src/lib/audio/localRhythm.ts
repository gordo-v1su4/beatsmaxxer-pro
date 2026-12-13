import {bandNames,type BandHits,type Hit} from './bandHits';

export interface LocalRhythm {
  bpm:number;
  beats:number[];
  onsets:number[];
  duration:number;
}

const turn=2*Math.PI;
const weights={low:1,mid:.6,high:.3};

// A periodic pulse adds constructively when folded onto the correct beat.
// A second candidate at twice that rate also catches eighth notes. Favor
// simpler meters by discounting candidates that leave most beats empty.
function pulse(hits:Hit[],bpm:number){
  let x=0,y=0,sum=0;
  const omega=turn*bpm/60;
  for(const hit of hits){
    const a=omega*hit.time;
    x+=hit.strength*Math.cos(a);
    y+=hit.strength*Math.sin(a);
    sum+=hit.strength;
  }
  return {level:sum?Math.hypot(x,y)/sum:0,phase:Math.atan2(y,x)/turn};
}

function strongest(hits:Hit[],start:number,end:number,step:number){
  let best={bpm:0,score:0};
  for(let bpm=start;bpm<=end+step/2;bpm+=step){
    const score=pulse(hits,bpm).level/Math.sqrt(bpm);
    if(score>best.score)best={bpm,score};
  }
  return best.bpm;
}

// A steady-grid estimate only. Leave rubato, large tempo changes and
// sparse audio to the live tracker or the song's own prepared beat map.
export function localRhythm(bands:BandHits,duration:number):LocalRhythm|null {
  if(!Number.isFinite(duration)||duration<8)return null;
  const events=bandNames.flatMap(band=>bands[band].map(({time,strength})=>({
    time,strength:strength**1.35*weights[band]
  }))).sort((a,b)=>a.time-b.time);
  if(events.length<16)return null;
  const onsets:number[]=[];
  for(const hit of events)if(hit.time-(onsets.at(-1)??-1)>.045)onsets.push(hit.time);
  // Bound the scan independently of the length of a DJ mix. Refine with
  // the entire time span so an error cannot accumulate over many bars.
  const peaks=events.slice().sort((a,b)=>b.strength-a.strength).slice(0,1800);
  const coarse=strongest(peaks.filter(h=>h.time<events[0].time+80),65,185,.25);
  if(!coarse)return null;
  let bpm=strongest(peaks,coarse-.35,coarse+.35,Math.max(.001,Math.min(.01,1/duration)));
  const rounded=Math.round(bpm);
  if(Math.abs(rounded-bpm)*duration/60<.04)bpm=rounded;
  const {level,phase}=pulse(peaks,bpm);
  if(level<.19||level*Math.sqrt(peaks.length)<3.2)return null;
  const span=duration/3;
  let confirmed=0;
  for(let i=0;i<3;i++){
    const section=events.filter(h=>h.time>=i*span&&h.time<(i+1)*span);
    if(section.length<6)continue;
    const local=pulse(section,bpm);
    if(local.level*Math.cos(turn*(local.phase-phase))<.1)return null;
    confirmed++;
  }
  if(confirmed<2)return null;
  const period=60/bpm;
  const first=Math.abs(phase)*period<.016?0:(phase<0?phase+1:phase)*period;
  const beats:number[]=[];
  for(let i=0;first+i*period<duration-.001;i++)beats.push(first+i*period);
  return {bpm,beats,onsets,duration};
}
