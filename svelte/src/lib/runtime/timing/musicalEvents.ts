import { BeatGrid } from '$lib/transport/BeatGrid';
import type { TimingEvent, TimingNote } from './triggers';

export interface StemEnvelope { intervalSeconds:number; values:number[] }

/** Offline song analysis: chords count as one attack, not a fast repeated-note run. */
export function detectRepeatedNotes(notes:readonly TimingNote[],beats:readonly number[],bpm:number):TimingEvent[] {
  const grid=new BeatGrid(beats,bpm);
  const attacks:{time:number;pitches:Set<number>;strength:number}[]=[];
  for(const note of [...notes].filter(n=>Number.isFinite(n.time)&&n.time>=0&&Number.isInteger(n.note)&&n.note>=0&&n.note<=127&&n.velocity>0&&n.velocity<=127).sort((a,b)=>a.time-b.time)){
    const last=attacks.at(-1);
    if(last&&note.time-last.time<=.025){last.pitches.add(note.note);last.strength=Math.max(last.strength,note.velocity/127);}
    else attacks.push({time:note.time,pitches:new Set([note.note]),strength:note.velocity/127});
  }
  const result:TimingEvent[]=[];
  for(let i=0;i<attacks.length;){
    let j=i+1,previousGap=0;
    while(j<attacks.length){
      const a=attacks[j-1],b=attacks[j],gap=b.time-a.time,beat=grid.sample(a.time).beatIntervalSeconds;
      const common=[...a.pitches].filter(p=>b.pitches.has(p)).length;
      const similarity=common/Math.max(a.pitches.size,b.pitches.size);
      if(similarity<.75||gap<Math.max(.03,beat/16)||gap>beat*.55||(previousGap&&Math.abs(gap-previousGap)>previousGap*.25))break;
      previousGap=gap;j++;
    }
    if(j-i>=3){
      const run=attacks.slice(i,j),onsets=run.map(a=>a.time);
      const end=Math.min(onsets.at(-1)!+previousGap,attacks[j]?.time??Infinity);
      result.push({time:onsets[0],strength:run.reduce((sum,a)=>sum+a.strength,0)/run.length,
        pattern:{kind:'repetition',onsets,end}});
      i=j;
    }else i++;
  }
  return result;
}

/** A phrase-tail candidate needs sustained activity followed by at least 3/4 beat quiet.
 * Uses look-ahead in an already analysed song, never a promise of live prediction. */
export function detectPhraseTails(envelope:StemEnvelope|undefined,beats:readonly number[],bpm:number):TimingEvent[] {
  if(!envelope||!(envelope.intervalSeconds>0)||!envelope.values.length)return [];
  const dt=envelope.intervalSeconds,values=envelope.values.map(v=>Number.isFinite(v)?Math.max(0,v):0);
  const sorted=[...values].sort((a,b)=>a-b),reference=sorted[Math.floor((sorted.length-1)*.8)];
  if(reference<=1e-6)return [];
  const high=reference*.35,low=reference*.18,grid=new BeatGrid(beats,bpm),result:TimingEvent[]=[];
  let phraseStart=-1;
  for(let i=0;i<values.length;i++){
    if(phraseStart<0){if(values[i]>=high)phraseStart=i;continue;}
    if(values[i]>low)continue;
    const end=i*dt,beat=grid.sample(end).beatIntervalSeconds;
    const quietFrames=Math.max(1,Math.ceil(.75*beat/dt));
    if(i+quietFrames>values.length)break;
    if(values.slice(i,i+quietFrames).some(v=>v>low))continue;
    if(end-phraseStart*dt>=beat){
      const from=Math.max(phraseStart,Math.floor((end-beat)/dt));
      let peak=from;
      for(let k=from;k<i;k++)if(values[k]>=values[peak])peak=k;
      // Keep a readable descent even for an abrupt release, without moving its end.
      const time=Math.max(phraseStart*dt,Math.min(peak*dt,end-beat*.25));
      const strength=Math.min(1,(values[peak]-values[i])/Math.max(reference,values[peak]));
      if(strength>=.5)result.push({time,strength,pattern:{kind:'phrase-tail',end}});
    }
    phraseStart=-1;i+=quietFrames-1;
  }
  return result;
}
