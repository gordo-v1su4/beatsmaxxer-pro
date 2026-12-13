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
export interface ModulationSignals { amplitude:number; bass:number; high:number; midi:number|null; vocals:number|null; synth:number|null; bassStem:number|null }
export const effectiveModuleParams=writable<Record<string,Record<string,number>>>({});
const unit=(v:number)=>Number.isFinite(v)?Math.max(0,Math.min(1,v)):0;

/** Local audio gestures follow an envelope; MIDI and saved stem timing stay intact. */
export class AudioModulationFollower {
  private time: number | null = null;
  private generation = -1;
  private values = { amplitude: 0, bass: 0, high: 0 };

  constructor(private attack = .04, private release = .18) {}

  sample(signals: ModulationSignals, clock: { time: number; generation: number; playing: boolean }, response = 100): ModulationSignals {
    if (!clock.playing || clock.generation !== this.generation || this.time === null || clock.time < this.time) {
      this.values = { amplitude: 0, bass: 0, high: 0 };
      this.generation = clock.generation;
      this.time = clock.time;
    }
    const dt = Math.max(0, clock.time - this.time);
    this.time = clock.time;
    for (const key of ['amplitude', 'bass', 'high'] as const) {
      // PCM peaks occupy a small part of 0..1; give normal listening levels a useful gesture range.
      const level = key === 'amplitude' ? Math.sqrt(unit(signals[key])) : unit(signals[key]);
      const target = clock.playing ? level : 0;
      const speed = Number.isFinite(response) ? Math.max(.1, Math.min(4, response / 100)) : 1;
      const seconds = (target > this.values[key] ? this.attack : this.release) / speed;
      this.values[key] += (target - this.values[key]) * (1 - Math.exp(-dt / seconds));
    }
    return { ...signals, ...this.values };
  }
}

/** Metadata lives beside authored parameters, so existing take/workflow snapshots retain routes. */
export function modulateModuleParams(id:string,params:Readonly<Record<string,number>>,signals:ModulationSignals):Record<string,number> {
  const out={...params};
  const sources=[0,signals.amplitude,signals.bass,signals.high,signals.midi,signals.vocals,signals.synth,signals.bassStem];
  for(const target of MODULATION_TARGETS[id]??[]) {
    const key=`mod_${target}`,source=params[`${key}_source`]??0;
    if(!Number.isInteger(source)||source<=0||source>=sources.length)continue;
    // An absent part is not silence. Keep the authored value until data exists.
    const signal=sources[source];
    if(signal===null||!Number.isFinite(signal))continue;
    const min=unit((params[`${key}_min`]??0)/100)*100;
    const max=unit((params[`${key}_max`]??params[target]??100)/100)*100;
    const gain=Math.max(0,Math.min(20,(params[`${key}_gain`]??100)/100));
    out[target]=min+(max-min)*unit(signal*gain);
  }
  return out;
}

/** Saved stem amplitude is sampled against song time, including after seek/replay. */
export function sampleModulationEnvelope(envelope:{intervalSeconds:number;values:readonly number[]}|undefined,time:number):number|null {
  if(!envelope||!Number.isFinite(envelope.intervalSeconds)||!(envelope.intervalSeconds>0)||!envelope.values.length)return null;
  if(time<0)return 0;
  const at=time/envelope.intervalSeconds,i=Math.floor(at),a=envelope.values[i]??0,b=envelope.values[i+1]??a;
  return unit(a+(b-a)*(at-i));
}
