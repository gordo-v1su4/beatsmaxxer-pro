import { writable } from 'svelte/store';

// Stages run in the order shown in the FX rail. Repeat an effect with a
// different preset, or limit a stage to one deck of an edited sequence.
export const outputLooks = {
  facet: { name:'FACET', hint:'Refracted glass at the edges', color:'#c4b5fd', param:'Width',
    presets:[['Split glass',55,44,32,76],['Cut crystal',87,72,54,95],['Thin ice',32,20,10,72],['Shatter',94,85,94,100]] },
  flare: { name:'STARLIGHT', hint:'Light streaks from hot pixels', color:'#fbbf77', param:'Length',
    presets:[['Stage lights',68,58,24,82],['Blue steel',87,78,42,100],['Pinpoint',43,15,0,76],['Stadium',95,95,78,96]] },
  rush: { name:'RUSH', hint:'Spiral shutter on the beat', color:'#67e8f9', param:'Spin',
    presets:[['Snap zoom',70,50,86,96],['Helix',65,90,50,90],['Reverse spin',73,10,66,100],['Drift',32,66,20,65]] },
  split: { name:'LOUVERS', hint:'Alternating shutter panels', color:'#a5b4fc', param:'Slats',
    presets:[['Triptych',54,0,35,100],['Venetian',78,55,55,85],['Chop',93,82,93,94],['Split lens',24,15,0,85]] },
  ink: { name:'SCREEN PRINT', hint:'Halftone ink and paper', color:'#fb923c', param:'Dot size',
    presets:[['Tour poster',85,47,20,100],['Newsprint',98,15,0,88],['Billboard',65,86,20,97],['Backbeat',84,58,92,96]] },
  neon: { name:'CONTOUR', hint:'Luminous edge traces', color:'#f0abfc', param:'Radius',
    presets:[['Ultraviolet',70,26,35,83],['Wireframe',96,54,0,100],['Relay',62,78,87,88],['Rim light',38,8,0,69]] }
} as const;
export type LookId = keyof typeof outputLooks;
export const outputIds = Object.keys(outputLooks) as LookId[];
export const MAX_INSERTS = 6;
export type Insert = { id:LookId; preset:number; amount:number; scale:number; beat:number; mix:number; enabled:boolean; slot:number };
export type OutputRack = { inserts:Insert[]; bypass:boolean };
export function fromPreset(id:LookId,preset=0):Insert {
  const [,amount,scale,beat,mix]=outputLooks[id].presets[preset];
  return {id,preset,amount,scale,beat,mix,enabled:true,slot:-1};
}
export function parseOutput(value?:OutputRack):OutputRack {
  if(value===undefined)return {inserts:[],bypass:false};
  const bounded=(v:number,max:number)=>Number.isFinite(v)&&v>=0&&v<=max;
  if(!value||typeof value.bypass!=='boolean'||!Array.isArray(value.inserts)||value.inserts.length>MAX_INSERTS||
    value.inserts.some(s=>!s||!outputIds.includes(s.id)||!Number.isInteger(s.preset)||!bounded(s.preset,outputLooks[s.id].presets.length-1)
      ||!Number.isInteger(s.slot)||s.slot< -1||s.slot>=12||typeof s.enabled!=='boolean'
      ||![s.amount,s.scale,s.beat,s.mix].every(v=>bounded(v,100))))throw new Error('Invalid output effects in workflow.');
  return value;
}
export function activeInserts(rack:OutputRack,slot:number) {
  return rack.bypass?[]:rack.inserts.filter(s=>s.enabled&&s.mix>0&&s.amount>0&&(s.slot<0||s.slot===slot));
}
export const outputRack=writable<OutputRack>(parseOutput());
export let outputRevision=0;
export let liveRack:OutputRack=parseOutput();
outputRack.subscribe(rack=>{liveRack=rack;outputRevision++;});
