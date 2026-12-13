import { get } from 'svelte/store';
import { clipGroups } from '$lib/arrangement/clipGroups';
import { clipIdentity } from '$lib/arrangement/clipEligibility';
import { videoLayers } from '$lib/stores/rack';
import { arrangement, cuts, type ArrangementSection } from '$lib/stores/arrangement';
import { analysisBeatGrid } from '$lib/stores/triggerLane';
import { midiChannels } from '$lib/stores/midiChannels';
import { liveMusic } from '$lib/stores/outputMusic';
import { timingSettings } from '$lib/stores/timing';
import { defaultClipTiming } from '$lib/runtime/timing/envelope';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { compose, directions, makeParts, type Edit, type EditBank, type Shot } from './score';
import {suggestParts} from './phrases';

export function options(){
  const channels=get(midiChannels).map(c=>c.onsets);
  const onsets=(liveMusic.get('stem:drums')??liveMusic.get('fft:low')??liveMusic.get('mix'))?.hits.map(h=>h.time);
  return {grid:get(analysisBeatGrid),notes:channels.flat(),channels,onsets,direction:directions[0],density:50,fx:55,motion:60};
}
/** Keep each bank's membership separate from the shot's automatic color scene.
 * An edit references loaded decks, never files or their transient blob URLs. */
function editBanks(shots: Shot[], sections: readonly ArrangementSection[]) {
  const banks = new Map<string, EditBank>();
  if (!sections.some(section => section.clipGroupId)) return banks;
  const groups = get(clipGroups);
  const layers = get(videoLayers);
  const sources = shots.map(({ slot }) => ({ slot, source: clipIdentity(layers[RACK_SLOT_IDS[slot]]) }));
  const names = new Set(shots.map(s => s.scene));
  for (const section of sections) {
    const id = section.clipGroupId;
    if (!id || banks.has(id)) continue;
    const group = groups.find(g => g.id === id);
    const label = group?.name ?? section.name;
    let name = label;
    for (let i = 2; names.has(name); i++) name = label + ' (' + i + ')';
    names.add(name);
    const slots = new Set<number>();
    for (const [deck, clip] of Object.entries(group?.scene.slots ?? section.scene?.slots ?? {})) {
      const source = clipIdentity(clip);
      if (!source) continue;
      // Prefer the saved deck. A shared take may already be warm on another deck.
      const match = sources.find(s => s.source === source && RACK_SLOT_IDS[s.slot] === deck)
        ?? sources.find(s => s.source === source);
      if (match) slots.add(match.slot);
    }
    banks.set(id, { id, name, slots: [...slots] });
  }
  return banks;
}

export function createEdit(shots:Shot[],duration:number,bpm:number,demo=false){
  const opt=options(),beat=60/(bpm||125);
  const sections=get(arrangement);
  // Authored clip banks take priority over the automatic palette classification.
  const assigned = editBanks(shots, demo ? [] : sections);
  const song = assigned.size ? sections.map(s => ({ ...s, assignedScene: assigned.get(s.clipGroupId ?? '')?.name })) : sections;
  const first=sections[0];
  const blank=sections.length===0 || sections.length===1 && first.id==='section-0' &&
    first.kind==='section' && !first.customName && !first.clipGroupId &&
    first.timeStartS===undefined && first.timeEndS===undefined;
  const parts=!demo&&!assigned.size&&blank
    ?suggestParts(shots,duration,beat,opt.grid,opt.notes.length?opt.notes:opt.onsets??[])
    :makeParts(song,duration,beat,opt.grid,shots,demo);
  const banks = [...assigned.values()].filter(b => parts.some(p => p.scene === b.name));
  const missing = banks.find(b => !b.slots.length);
  if (missing) throw new Error('Load a clip from ' + missing.name + ' before building this edit.');
  return compose({version:1,beat,title:demo?'Redline':'Auto Edit',demo,shots,...(banks.length?{banks}:{}),seed:41,cues:[],parts},opt);
}
export function publishCuts(edit:Edit){
  cuts.set(edit.cues.map(c=>({timeSeconds:c.at,slotIndex:c.slot,step:Math.round(c.at*4/edit.beat)})));
}
export function prepareTiming(prepared:boolean){
  timingSettings.update(s=>({...s,scope:'deck',order:'hold',soloSlot:null,...(prepared?{gpuInterpolation:true,deckInterpolation:{},preloadHeight:540 as const,budgetGiB:Math.max(s.budgetGiB,16)}:{}),
    clips:Object.fromEntries(RACK_SLOT_IDS.map(slot=>[slot,{...defaultClipTiming(slot),enabled:true,effect:'ramp',lastEffect:'ramp'}]))}));
}
