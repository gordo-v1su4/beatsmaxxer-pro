import { writable } from 'svelte/store';

// Stages run in the order shown in the FX rail. Repeat an effect with a
// different preset, or limit a stage to one deck of an edited sequence.
export const outputLooks = {
  facet: { name:'FACET', hint:'Refracted glass at the edges', color:'#c4b5fd', param:'Width',
    presets:[['Split glass',55,44,76],['Cut crystal',87,72,95],['Thin ice',32,20,72],['Shatter',94,85,100]] },
  flare: { name:'STARLIGHT', hint:'Light streaks from hot pixels', color:'#fbbf77', param:'Length',
    presets:[['Stage lights',68,58,82],['Blue steel',87,78,100],['Pinpoint',43,15,76],['Stadium',95,95,96]] },
  rush: { name:'RUSH', hint:'Spiral shutter triggered by bass notes', color:'#67e8f9', param:'Spin',
    presets:[['Snap zoom',70,50,96],['Helix',65,90,90],['Reverse spin',73,10,100],['Drift',32,66,65]] },
  split: { name:'LOUVERS', hint:'Alternating shutter panels', color:'#a5b4fc', param:'Slats',
    presets:[['Triptych',54,0,100],['Venetian',78,55,85],['Chop',93,82,94],['Split lens',24,15,85]] },
  ink: { name:'SCREEN PRINT', hint:'Halftone ink and paper', color:'#fb923c', param:'Dot size',
    presets:[['Tour poster',85,47,100],['Newsprint',98,15,88],['Billboard',65,86,97],['Backbeat',84,58,96]] },
  neon: { name:'CONTOUR', hint:'Luminous edge traces', color:'#f0abfc', param:'Radius',
    presets:[['Ultraviolet',70,26,83],['Wireframe',96,54,100],['Relay',62,78,88],['Rim light',38,8,69]] },
  ripple: { name:'RIPPLE', hint:'A wave of glass expanding on each drum hit', color:'#72e4dc', param:'Radius',
    presets:[['Liquid glass',62,62,92],['Pool light',36,88,76],['Rain rings',74,14,92],['Shockwave',99,76,100]] },
  sweep: { name:'LIGHT SWEEP', hint:'A shaft of light triggered by each vocal attack', color:'#fdd8a0', param:'Angle',
    presets:[['Follow spot',76,55,94],['Cross light',86,11,85],['Footlights',66,25,88],['Overhead',98,74,100]] },
  stretch: { name:'PIXEL STRETCH', hint:'Pull strips of colour out to the frame edges', color:'#9dafff', param:'Strip size',
    presets:[['Sync split',83,56,98],['Fine comb',61,4,74],['Blocks',88,97,100],['Glass fringe',41,32,72]] }
} as const;
export type LookId = keyof typeof outputLooks;
export const outputIds = Object.keys(outputLooks) as LookId[];
export const MAX_INSERTS = 6;
export type Insert = { id:LookId; drive?:string; preset:number; amount:number; scale:number; beat:number; mix:number; enabled:boolean; slot:number };
export type OutputRack = { inserts:Insert[]; bypass:boolean };
export function fromPreset(id:LookId,preset=0):Insert {
  const [,amount,scale,mix]=outputLooks[id].presets[preset];
  return {id,preset,amount,scale,beat:100,drive:'auto',mix,enabled:true,slot:-1};
}
// Recipes expand into ordinary inserts. Each stage can be changed,
// moved or scoped independently and saves in the existing workflow format.
export const outputChains = [
  { id:'stage', name:'LIVE STAGE', hint:'Drums · vocals · synth',
    stages:[['ripple',1,68],['sweep',0,59],['stretch',3,57]] },
  { id:'flash', name:'FLASH FRAME', hint:'Bass · synth · high frequencies',
    stages:[['rush',0,61],['facet',2,77],['flare',2,82]] },
  { id:'print', name:'TOUR PRINT', hint:'Bass · vocals · synth',
    stages:[['ink',3,56],['split',3,63],['neon',3,69]] }
] as const;

export function insertPack(id:string):Insert[]{
  if(outputIds.includes(id as LookId))return [fromPreset(id as LookId)];
  const chain=outputChains.find(c=>'chain:'+c.id===id);
  return chain?.stages.map(([effect,preset,mix])=>({...fromPreset(effect,preset),mix}))??[];
}

export function parseOutput(value?:OutputRack):OutputRack {
  if(value===undefined)return {inserts:[],bypass:false};
  const bounded=(v:number,max:number)=>Number.isFinite(v)&&v>=0&&v<=max;
  if(!value||typeof value.bypass!=='boolean'||!Array.isArray(value.inserts)||value.inserts.length>MAX_INSERTS||
    value.inserts.some(s=>!s||!outputIds.includes(s.id)||!Number.isInteger(s.preset)||!bounded(s.preset,outputLooks[s.id].presets.length-1)
      || (s.drive!==undefined && (typeof s.drive!=='string'||s.drive.length>1050||!/^(auto|beat|mix|fft:(low|mid|high)|(stem|midi):.+)$/.test(s.drive)))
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
