import { writable, get } from 'svelte/store';
import { sample, type Edit, type Cue } from './score';

import { playbackWorkspace } from '$lib/stores/rackUi';
export const autoEditOpen=writable(false);
export const score=writable<Edit|null>(null);
export const draft=writable<Edit|null>(null);
export const override=writable<Cue|null>(null);
export const fxBypass=writable(false);
export const selectedSlot=writable(0);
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
autoEditOpen.subscribe(open=>{enabled=open;invalidate();});
playbackWorkspace.subscribe(workspace=>{inTiming=workspace==='timing';invalidate();});
export function editing(){return active!==null&&enabled&&inTiming;}
let audition:Edit|null=null;
draft.subscribe(x=>{audition=x;invalidate();});
export function renderAt(t:number){
  program=active?sample(audition??active,t,live):null;
  if(program&&muted)program={...program,main:{...program.main,look:'Clean',mix:0}};
  return program;
}
export function resetEdit(edit:Edit|null=null){
  history.length=0;canUndo.set(false);override.set(null);draft.set(null);fxBypass.set(false);
  selectedSlot.set(0);score.set(edit);
  autoEditOpen.set(!!edit);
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
