import {writable} from 'svelte/store';
import {RACK_SLOT_IDS} from '$lib/modules/rackSlots';
import {pulseClock,rampSchedule,type PulseLane} from './timing/pulse';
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
  private published:Record<string,PerformRampLive>={};
  private output=-1;
  private generation=-1;
  readonly lanes=writable<readonly PulseLane[]>([]);
  private inputs:readonly PulseLane[]=[];
  private pulsePlan=new Map<string,{times:number[];origin:number}>();
  private mask=-1;
  private beat=0;
  private chance=-1;
  setLanes(lanes:readonly PulseLane[]){
    this.mask=-1;
    this.inputs=lanes;
    this.lanes.set(lanes);
  }
  begin(){this.pending={};}
  preparePulse(layers:Record<string,unknown>,bpm:number,chance:number){
    if(!this.inputs.length||!Number.isFinite(bpm)||bpm<=0)return false;
    let mask=0,count=0;
    for(let i=0;i<RACK_SLOT_IDS.length;i++){
      if(layers[RACK_SLOT_IDS[i]]){mask|=1<<i;count++;}
    }
    const beat=60/bpm;
    if(mask!==this.mask||beat!==this.beat||chance!==this.chance){
      this.beat=beat;
      this.chance=chance;
      this.mask=mask;
      this.pulsePlan.clear();
      for(const [i,slot] of RACK_SLOT_IDS.entries()){
        if(!(mask&(1<<i)))continue;
        const lane=this.inputs[i%this.inputs.length];
        this.pulsePlan.set(slot,{times:rampSchedule(lane.times,i,beat,chance),origin:this.pulsePlan.size/count});
      }
      this.output=-1;
    }
    return count>0;
  }
  samplePulse(slot:string,duration:number,frame:TimelineFrame){
    const plan=this.pulsePlan.get(slot);
    if(!plan||duration<=0)return null;
    const value=pulseClock(frame.positionSeconds,this.beat,plan.times,duration,plan.origin);
    this.pending[slot]=value;
    return value;
  }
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
    // Each bank becomes ready independently, often before Play. Repaint
    // its meter on the frozen song clock as soon as a source is available.
    const changed=!frame.playing&&RACK_SLOT_IDS.some(slot=>
      this.pending[slot]?.rate!==this.published[slot]?.rate||
      this.pending[slot]?.sourceSeconds!==this.published[slot]?.sourceSeconds);
    if(output!==this.output||frame.generation!==this.generation||changed){
      this.output=output;this.generation=frame.generation;
      this.published=this.pending;this.live.set(this.pending);
    }
  }
  reset(){
    if(this.clocks.size||this.output>=0){this.clocks.clear();this.published={};this.live.set(this.published);}
    this.output=-1;this.generation=-1;
  }
}
export const performRampClocks=new PerformRampClocks();
export const performRampLive=performRampClocks.live;
export const performPulseLanes=performRampClocks.lanes;
