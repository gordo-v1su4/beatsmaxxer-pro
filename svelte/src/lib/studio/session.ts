import { writable, get } from 'svelte/store';
import { sample, travel, type Edit, type Cue } from './score';
import { cancelClipInspection } from './detect';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { videoLayers } from '$lib/stores/rack';

import { playbackWorkspace } from '$lib/stores/rackUi';
export const autoEditOpen=writable(false);
// PGM follows the edit while it owns the monitor. Keep its live return point
// with this session so loading another song or workflow cannot inherit it.
export const liveRackReturn = writable<{ slot: string; source: File | string } | null>(null);
export const score=writable<Edit|null>(null);
export const draft=writable<Edit|null>(null);
export const override=writable<Cue|null>(null);
export const fxBypass=writable(false);
export const selectedSlot=writable(0);
export const focusedCue=writable(0);
export const canUndo=writable(false);
const history:Edit[]=[];
let active:Edit|null=null, live:Cue|null=null, muted=false;
export let revision=0;
export let program:ReturnType<typeof sample>|null=null;
function invalidate(){revision++;program=null;}
score.subscribe(x=>{active=x;invalidate();});
override.subscribe(x=>{live=x;invalidate();});
fxBypass.subscribe(x=>{muted=x;invalidate();});
let enabled=false, inTiming=false;
autoEditOpen.subscribe(open=>{enabled=open;if(!open)override.set(null);invalidate();});
playbackWorkspace.subscribe(workspace=>{inTiming=workspace==='timing';invalidate();});
export function editing(){return active!==null&&enabled&&inTiming;}
export function toggleAutoEdit(playing:boolean){
  if(playing)return false;
  autoEditOpen.update(open=>!open);
  draft.set(null);
  override.set(null);
  return true;
}
let audition:Edit|null=null;
draft.subscribe(x=>{audition=x;invalidate();});
export function renderAt(t:number){
  program=active?sample(audition??active,t,live):null;
  if(program&&muted)program={...program,main:{...program.main,look:'Clean',mix:0}};
  return program;
}
/** A temporary live take never overwrites the stored shot or its edit history. */
export function auditionSlot(slot:number,at:number,cue?:Cue) {
  if(!active||audition||!active.shots.some(s=>s.slot===slot))return;
  selectedSlot.set(slot);
  if(!cue&&live?.slot===slot){override.set(null);return;}
  const source=cue??sample(active,at).main;
  const offset=live?.slot===slot?live.offset+travel(live.motion,at-live.at,active.beat,live):0;
  override.set({...source,slot,at,offset,ramps:undefined,transition:'Cut',motion:'Normal',look:'Clean'});
}
export function resetEdit(edit:Edit|null=null){
  cancelClipInspection();
  liveRackReturn.set(null);
  history.length=0;canUndo.set(false);override.set(null);draft.set(null);fxBypass.set(false);
  focusedCue.set(0);selectedSlot.set(edit?.cues[0]?.slot??0);score.set(edit);
  autoEditOpen.set(!!edit);
}

/** Ask before a rack change can invalidate shot trims. A canceled or failed
 * registration must leave the current edit and its undo history intact. */
export async function changeRackClips<T>(targets: readonly string[], apply: () => Promise<T>,
  confirmChange = (message: string) => window.confirm(message)) {
  const edit = active, preview = audition;
  const affected = targets.filter(slot => [edit, preview].some(project =>
    project?.shots.some(shot => RACK_SLOT_IDS[shot.slot] === slot)));
  if (affected.length && !confirmChange(
    'Changing these clips will clear the current Auto Edit, its draft and undo history. Continue?'
  )) return;
  const source = (slot: string) => {
    const layer = get(videoLayers)[slot];
    return layer?.file ?? layer?.url;
  };
  const before = affected.map(source);
  cancelClipInspection();
  try {
    return await apply();
  } finally {
    if (active === edit && audition === preview && affected.some((slot, i) => source(slot) !== before[i])) resetEdit();
  }
}

export function commitEdit(edit:Edit){
  if(active)history.push(active);
  if(history.length>48)history.shift();
  override.set(null);draft.set(null);canUndo.set(history.length>0);score.set(edit);
}
export function undoEdit(){
  const prev=history.pop();if(prev)score.set(prev);
  canUndo.set(history.length>0);override.set(null);draft.set(null);
}
export function patchCue(index:number,change:Partial<Cue>){
  const edit=get(score),cue=edit?.cues[index];
  if(!edit||!cue||edit.parts[cue.section].locked||cue.locked&&!('locked' in change))return;
  const cues=edit.cues.slice();cues[index]={...cue,...change};
  commitEdit({...edit,cues});
}
