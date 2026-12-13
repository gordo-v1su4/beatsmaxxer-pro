import { writable } from 'svelte/store';
import { effectAreas, type EffectArea } from '../media/maps/mapData';
import { studyLooks } from './studyPresets';

// Stages run in the order shown in the FX rail. Repeat an effect with a
// different preset, or limit a stage to one deck of an edited sequence.
export const outputLooks = {
  facet: { mode:0, name:'FACET', hint:'Refracted glass at the edges', color:'#c4b5fd', param:'Width',
    presets:[['Split glass',55,44,76],['Cut crystal',87,72,95],['Thin ice',32,20,72],['Shatter',94,85,100]] },
  flare: { mode:1, name:'STARLIGHT', hint:'Light streaks from hot pixels', color:'#fbbf77', param:'Length',
    presets:[['Stage lights',68,58,82],['Blue steel',87,78,100],['Pinpoint',43,15,76],['Stadium',95,95,96]] },
  rush: { mode:2, name:'RUSH', hint:'Spiral shutter triggered by bass notes', color:'#67e8f9', param:'Spin',
    presets:[['Snap zoom',70,50,96],['Helix',65,90,90],['Reverse spin',73,10,100],['Drift',32,66,65]] },
  split: { mode:3, name:'LOUVERS', hint:'Alternating shutter panels', color:'#a5b4fc', param:'Slats',
    presets:[['Triptych',54,0,100],['Venetian',78,55,85],['Chop',93,82,94],['Split lens',24,15,85]] },
  ink: { mode:4, name:'SCREEN PRINT', hint:'Halftone ink and paper', color:'#fb923c', param:'Dot size',
    presets:[['Tour poster',85,47,100],['Newsprint',98,15,88],['Billboard',65,86,97],['Backbeat',84,58,96]] },
  neon: { mode:5, name:'CONTOUR', hint:'Luminous edge traces', color:'#f0abfc', param:'Radius',
    presets:[['Ultraviolet',70,26,83],['Wireframe',96,54,100],['Relay',62,78,88],['Rim light',38,8,69]] },
  ripple: { mode:6, name:'RIPPLE', hint:'A wave of glass expanding on each drum hit', color:'#72e4dc', param:'Radius',
    presets:[['Liquid glass',62,62,92],['Pool light',36,88,76],['Rain rings',74,14,92],['Shockwave',99,76,100]] },
  sweep: { mode:7, name:'LIGHT SWEEP', hint:'A shaft of light triggered by each vocal attack', color:'#fdd8a0', param:'Angle',
    presets:[['Follow spot',76,55,94],['Cross light',86,11,85],['Footlights',66,25,88],['Overhead',98,74,100]] },
  stretch: { mode:8, name:'PIXEL STRETCH', hint:'Pull strips of colour out to the frame edges', color:'#9dafff', param:'Strip size',
    presets:[['Sync split',83,56,98],['Fine comb',61,4,74],['Blocks',88,97,100],['Glass fringe',41,32,72]] },
  ...studyLooks
} as const;
export type LookId = keyof typeof outputLooks;
// Keep picker and monitor order stable even if the catalog is reorganized.
export const outputIds = (Object.keys(outputLooks) as LookId[]).sort((a,b)=>outputLooks[a].mode-outputLooks[b].mode);
export const MAX_INSERTS = 6;
export type ResponseShape='hit'|'punch'|'flow';
export type Insert = { id:LookId; drive?:string; shape?:ResponseShape; area?:EffectArea; preset:number; amount:number; scale:number; beat:number; mix:number; enabled:boolean; slot:number };
export type OutputRack = { inserts:Insert[]; bypass:boolean };
export function fromPreset(id:LookId,preset=0):Insert {
  const [,amount,scale,mix]=outputLooks[id].presets[preset];
  return {id,preset,amount,scale,beat:100,drive:'auto',mix,enabled:true,slot:-1};
}
// Recipes expand into ordinary inserts. Each stage can be changed,
// moved or scoped independently and saves in the existing workflow format.
type RecipeStage = readonly [effect:LookId,preset:number,mix:number,shape?:ResponseShape];
export const outputChains = [
  { id:'stage', name:'LIVE STAGE', hint:'Drums · vocals · synth',
    stages:[['ripple',1,68],['sweep',0,59],['stretch',3,57]] },
  { id:'flash', name:'FLASH FRAME', hint:'Bass · synth · high frequencies',
    stages:[['rush',0,61],['facet',2,77],['flare',2,82]] },
  { id:'print', name:'TOUR PRINT', hint:'Bass · vocals · synth',
    stages:[['ink',3,56],['split',3,63],['neon',3,69]] },
  { id:'glass', name:'GLASS HOUSE', hint:'Fluted bass · polarized vocals · spectral highs',
    stages:[['fluted',0,87,'hit'],['polar',3,67,'flow'],['grating',0,86,'punch']] },
  { id:'alloy', name:'LIQUID CHROME', hint:'Bass push · metallic mids · drum reflections',
    stages:[['rush',0,43,'punch'],['titanium',0,81,'flow'],['ripple',2,45,'hit']] },
  { id:'wire', name:'SIGNAL PRESS', hint:'Drum print · synth fiber · high glints',
    stages:[['offset',1,73,'punch'],['fiber',0,64,'hit'],['flare',2,63,'flow']] }
] as const;

export function insertPack(id:string):Insert[]{
  if(outputIds.includes(id as LookId))return [fromPreset(id as LookId)];
  const chain=outputChains.find(c=>'chain:'+c.id===id);
  if(!chain)return [];
  return chain.stages.map(([effect,preset,mix,shape]:RecipeStage)=>{
    const item={...fromPreset(effect,preset),mix};
    return shape?{...item,shape}:item;
  });
}

export function parseOutput(value?:OutputRack):OutputRack {
  if(value===undefined)return {inserts:[],bypass:false};
  const bounded=(v:number,max:number)=>Number.isFinite(v)&&v>=0&&v<=max;
  if(!value||typeof value.bypass!=='boolean'||!Array.isArray(value.inserts)||value.inserts.length>MAX_INSERTS||
    value.inserts.some(s=>!s||!outputIds.includes(s.id)||!Number.isInteger(s.preset)||!bounded(s.preset,outputLooks[s.id].presets.length-1)
      || (s.area!==undefined&&!effectAreas.includes(s.area))
      || (s.shape!==undefined&&!['hit','punch','flow'].includes(s.shape))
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
export let usesMaps=false;
export let liveRack:OutputRack=parseOutput();
outputRack.subscribe(rack=>{
  liveRack=rack;
  usesMaps=!rack.bypass && rack.inserts.some(i=>i.enabled && i.area && i.area!=='all');
  outputRevision++;
});
