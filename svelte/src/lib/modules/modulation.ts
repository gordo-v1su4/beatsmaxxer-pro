import { writable } from 'svelte/store';

/** Continuous visual attributes only: enums, FIRE and timing clocks stay authored. */
export const MODULATION_TARGETS: Record<string, string[]> = {
  transition:['mix','amount'], speedramp:['mix'], tapdelay:['mix'], timesampler:['mix','warp'],
  punch:['mix','amt','snap'],shake:['mix','hand','impact','sway'],orbit:['mix','drift','nudge'],
  focus:['mix','amt','pulse','soft'],grain:['mix','amount','size'],leak:['mix','edge','warmth'],
  dutch:['mix','tilt','drift','snap'],halation:['mix','threshold','spread','tint'],bulge:['mix','amount','beat'],
  vhs:['mix','tracking','chroma','noise','beat'],prism:['mix','split','edge'],
  streak:['mix','length','decay'],mirror:['mix','offset','spin','beat'],lens:['mix','amount','zoom','beat']
};
export const MODULATION_SOURCES = ['OFF','AUDIO LEVEL','BASS','TREBLE','MODULE MIDI','VOCAL ENERGY','SYNTH ENERGY','BASS ENERGY'] as const;
export interface ModulationSignals { amplitude:number; bass:number; high:number; midi:number; vocals:number; synth:number; bassStem:number }
export const effectiveModuleParams=writable<Record<string,Record<string,number>>>({});
const unit=(v:number)=>Number.isFinite(v)?Math.max(0,Math.min(1,v)):0;

/** Metadata lives beside authored parameters, so existing take/workflow snapshots retain routes. */
export function modulateModuleParams(id:string,params:Readonly<Record<string,number>>,signals:ModulationSignals):Record<string,number> {
  const out={...params};
  const sources=[0,signals.amplitude,signals.bass,signals.high,signals.midi,signals.vocals,signals.synth,signals.bassStem];
  for(const target of MODULATION_TARGETS[id]??[]) {
    const key=`mod_${target}`,source=params[`${key}_source`]??0;
    if(!Number.isInteger(source)||source<=0||source>=sources.length)continue;
    const min=unit((params[`${key}_min`]??0)/100)*100;
    const max=unit((params[`${key}_max`]??params[target]??100)/100)*100;
    const gain=Math.max(0,Math.min(20,(params[`${key}_gain`]??100)/100));
    out[target]=min+(max-min)*unit(sources[source]*gain);
  }
  return out;
}

/** Saved stem amplitude is sampled against song time, including after seek/replay. */
export function sampleModulationEnvelope(envelope:{intervalSeconds:number;values:readonly number[]}|undefined,time:number):number {
  if(!envelope||!(envelope.intervalSeconds>0)||time<0)return 0;
  const at=time/envelope.intervalSeconds,i=Math.floor(at),a=envelope.values[i]??0,b=envelope.values[i+1]??a;
  return unit(a+(b-a)*(at-i));
}
