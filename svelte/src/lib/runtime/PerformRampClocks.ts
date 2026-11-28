import {writable} from 'svelte/store';
import type {TimelineFrame} from '$lib/transport';
import type {SpeedRampSourceState} from './speedramp';
import {advanceClipTiming,timingOutputFrame} from './timing/clock';
import {PREVIEW_TARGET_FPS} from '$lib/platform/desktopPerformance';
import {defaultClipTiming,type ClipTiming,type RampConfig} from './timing/envelope';

export interface PerformRampLive {rate:number;phase:number;sourceSeconds:number}

/** Slot clocks run independently of Program selection, using the existing curve integrator. */
export class PerformRampClocks {
  readonly live=writable<Record<string,PerformRampLive>>({});
  private clocks=new Map<string,{source:File|string;ramp:RampConfig;config:ClipTiming;state:SpeedRampSourceState|null}>();
  private pending:Record<string,PerformRampLive>={};
  private output=-1;
  private generation=-1;
  begin(){this.pending={};}
  sample(slot:string,source:File|string,duration:number,frame:TimelineFrame,ramp:RampConfig){
    frame=timingOutputFrame(frame,PREVIEW_TARGET_FPS);
    let entry=this.clocks.get(slot);
    if(!entry||entry.source!==source||entry.ramp!==ramp){
      entry={source,ramp,config:{...defaultClipTiming(slot),effect:'ramp',ramp},state:null};
      this.clocks.set(slot,entry);
      this.output=-1;
    }
    const clock=advanceClipTiming(entry.state,frame,entry.config,duration);
    entry.state=clock.state;
    this.pending[slot]={rate:clock.rate,phase:clock.phase,sourceSeconds:clock.sourceSeconds};
    return clock;
  }
  publish(frame:TimelineFrame){
    for(const slot of this.clocks.keys())if(!this.pending[slot])this.clocks.delete(slot);
    const output=Math.floor(frame.positionSeconds*24);
    if(output!==this.output||frame.generation!==this.generation){
      this.output=output;this.generation=frame.generation;this.live.set(this.pending);
    }
  }
  reset(){
    if(this.clocks.size||this.output>=0){this.clocks.clear();this.live.set({});}
    this.output=-1;this.generation=-1;
  }
}
export const performRampClocks=new PerformRampClocks();
export const performRampLive=performRampClocks.live;
