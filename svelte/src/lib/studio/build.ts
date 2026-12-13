import { get } from 'svelte/store';
import { clipGroups } from '$lib/arrangement/clipGroups';
import { arrangement, cuts } from '$lib/stores/arrangement';
import { analysisBeatGrid } from '$lib/stores/triggerLane';
import { midiChannels } from '$lib/stores/midiChannels';
import { timingSettings } from '$lib/stores/timing';
import { defaultClipTiming } from '$lib/runtime/timing/envelope';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { compose, directions, makeParts, type Edit, type Shot } from './score';

export function options(){
  return {grid:get(analysisBeatGrid),notes:get(midiChannels).flatMap(c=>c.onsets),direction:directions[0],density:50,fx:55,motion:60};
}
export function createEdit(shots:Shot[],duration:number,bpm:number,demo=false){
  const opt=options(),beat=60/(bpm||125);
  const sections=get(arrangement);
  // Authored clip banks take priority over the automatic palette classification.
  const assigned=get(clipGroups).filter(g=>sections.some(s=>s.clipGroupId===g.id));
  if(!demo){
    for(const shot of shots){
      const bank=assigned.find(g=>Object.values(g.scene.slots).some(clip=>clip?.name===shot.name));
      if(bank)shot.scene=bank.name;
    }
  }
  // Without markers, give every detected scene a phrase of its own.
  const sceneCount=new Set(shots.map(s=>s.scene)).size;
  const fallback=!demo&&!assigned.length&&sections.length<2&&sceneCount>1;
  const phrases=fallback?Array.from({length:sceneCount},(_,i)=>({
    name:'Part '+(i+1),bars:Math.max(1,Math.round(duration/(4*beat*sceneCount)))
  })):sections;
  const parts=makeParts(phrases,duration,beat,opt.grid,shots,demo);
  if(!demo)parts.forEach((p,i)=>{
    const bank=assigned.find(g=>g.id===sections[i]?.clipGroupId);
    if(bank&&shots.some(s=>s.scene===bank.name))p.scene=bank.name;
  });
  return compose({version:1,beat,title:demo?'Redline':'Auto Edit',demo,shots,seed:41,cues:[],parts},opt);
}
export function publishCuts(edit:Edit){
  cuts.set(edit.cues.map(c=>({timeSeconds:c.at,slotIndex:c.slot,step:Math.round(c.at*4/edit.beat)})));
}
export function prepareTiming(prepared:boolean){
  timingSettings.update(s=>({...s,scope:'deck',order:'hold',soloSlot:null,...(prepared?{gpuInterpolation:true,deckInterpolation:{},preloadHeight:540 as const,budgetGiB:Math.max(s.budgetGiB,16)}:{}),
    clips:Object.fromEntries(RACK_SLOT_IDS.map(slot=>[slot,{...defaultClipTiming(slot),enabled:true,effect:'ramp',lastEffect:'ramp'}]))}));
}
