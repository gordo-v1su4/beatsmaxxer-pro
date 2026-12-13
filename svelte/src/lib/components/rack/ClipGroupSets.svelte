<script lang="ts">
  import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
  import { onDestroy } from 'svelte';
  import { clipLibrary } from '$lib/stores/clipLibrary';
  import { clipDragState } from '$lib/stores/clipDrag';
  import { arrangementMode } from '$lib/arrangement/transportMode';
  import { activeSectionIndex, arrangement } from '$lib/stores/arrangement';
  import { activeEdit, programDisplay } from '$lib/studio/programDisplay';
  import { clipGroups,clipGroupDrag,addClipGroup,captureClipGroup,setClipGroupClip,assignClipGroup,assignClipGroupToSelection,assignClipGroupToAll,removeUnusedClipGroup,renameClipGroup } from '$lib/arrangement/clipGroups';
  let selected=$state('');
  const current = $derived($activeEdit && $programDisplay
    ? $activeEdit.cues[$programDisplay.cut - 1]?.section ?? $activeSectionIndex
    : $activeSectionIndex);
  const section = $derived($arrangement[current]);
  const activeBank = $derived($activeEdit?.banks
    ? $activeEdit.banks.find(bank => bank.name === $activeEdit?.parts[current]?.scene)?.id
    : section?.clipGroupId);
  const slots=RACK_SLOT_IDS.map((id,number)=>({id,number}));
  function assign(id:string,slot:string,clipId=selected){const clip=$clipLibrary.find(c=>c.id===clipId);if(clip)setClipGroupClip(id,slot,clip);}
  function begin(id:string,e:PointerEvent){
    if($arrangementMode!=='live'||e.button!==0)return;
    e.preventDefault();clipGroupDrag.set({id,x:e.clientX,y:e.clientY});
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',cancel);
  }
  function move(e:PointerEvent){clipGroupDrag.update(d=>d?{...d,x:e.clientX,y:e.clientY}:null);}
  function cleanup(){window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',cancel);clipGroupDrag.set(null);}
  function cancel(){cleanup();}
  function finish(e:PointerEvent){
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-song-section-target]');
    if($clipGroupDrag&&target?.dataset.songSectionTarget)assignClipGroup($clipGroupDrag.id,target.dataset.songSectionTarget);
    cleanup();
  }
  onDestroy(cleanup);
</script>
<section class="clip-sets" aria-label="Reusable clip sections">
  <header><span>SAVED SECTIONS</span><button disabled={$arrangementMode!=='live'} onclick={()=>addClipGroup()} title="Add a reusable section with {slots.length} clip slots">+ SECTION</button></header>
  {#if !$clipGroups.length}<button disabled={$arrangementMode!=='live'} onclick={()=>addClipGroup(true)}>CAPTURE RACK</button>{/if}
  <p>Drag a group onto the SONG strip. Auto cuts use its loaded clips or hold if none are ready. Manual picks stay available.</p>
  {#if $clipGroups.length}
    <label>CLIP <select aria-label="Clip to add to saved section" bind:value={selected} disabled={$arrangementMode!=='live'}><option value="">CHOOSE A CLIP</option>{#each $clipLibrary as clip (clip.id)}<option value={clip.id}>{clip.name}</option>{/each}</select></label>
  {/if}
  {#each $clipGroups as group (group.id)}
    {@const active = group.id === activeBank}
    <div class="section-box" role="group" aria-label={group.name} aria-current={active ? 'true' : undefined}
      data-active={active} style:--section-hue={section?.hue}>
      <div class="section-heading"><button class="drag" aria-label="Drag {group.name} onto a song section" disabled={$arrangementMode!=='live'} onpointerdown={e=>begin(group.id,e)} title="Drag this whole clip group onto a verse or chorus in the SONG strip">⠿</button><input aria-label="Name of {group.name}" value={group.name} disabled={$arrangementMode!=='live'} onchange={e=>renameClipGroup(group.id,e.currentTarget.value)}/></div>
      <div class="actions"><button disabled={$arrangementMode!=='live'} onclick={()=>captureClipGroup(group.id)} title="Replace this section with the current {slots.length} rack slots">CAPTURE RACK</button><button disabled={$arrangementMode!=='live'} onclick={()=>assignClipGroupToSelection(group.id)} title="Assign this group to the selected song sections">ASSIGN SELECTED</button></div>
      <div class="section-slots">{#each slots as slot (slot.id)}<button aria-label="{group.name} deck {slot.number} clip" disabled={$arrangementMode!=='live'} onclick={()=>assign(group.id,slot.id)} onpointerup={()=>{if($clipDragState.active&&$clipDragState.clipId)assign(group.id,slot.id,$clipDragState.clipId);}} title={group.scene.slots[slot.id]?.name??'Drag a clip here, or choose one above and click'}><b>S{slot.number}</b><span>{group.scene.slots[slot.id]?.name??'EMPTY'}</span></button>{/each}</div>
      <div class="actions"><button disabled={$arrangementMode!=='live'} onclick={()=>assignClipGroupToAll(group.id)} aria-label={`Assign ${group.name} to all song sections`}>ASSIGN ALL</button><button disabled={$arrangementMode!=='live'||$arrangement.some(s=>s.clipGroupId===group.id)} onclick={()=>removeUnusedClipGroup(group.id)} aria-label={`Remove unused ${group.name}`} title="Reassign song sections before removing a bank. Source videos are kept.">REMOVE</button></div>
      <small>{active ? 'ACTIVE · ' : ''}{$arrangement.filter(s=>s.clipGroupId===group.id).length} SONG SECTIONS ASSIGNED</small>
    </div>
  {/each}
</section>
{#if $clipGroupDrag}<div class="group-ghost" style:left="{$clipGroupDrag.x+12}px" style:top="{$clipGroupDrag.y+12}px">{$clipGroups.find(g=>g.id===$clipGroupDrag?.id)?.name} · CLIP SET</div>{/if}
<style>
  .clip-sets{max-height:58%;overflow-y:auto;scrollbar-width:thin;padding:7px;border-bottom:1px solid var(--control-hairline);font:8px var(--font-ui);color:#94a2ae}
  header,.section-heading,.actions{display:flex;align-items:center;gap:4px}
  header{justify-content:space-between;letter-spacing:.04em;margin-bottom:7px}
  p{line-height:1.6;margin:7px 0}
  label{display:flex;gap:5px;align-items:center;margin-bottom:7px}
  select,input{min-width:0;width:100%;background:#111416;color:#bcc9d1;border:0;border-radius:var(--control-radius);font:9px var(--font-ui);padding:4px}
  .section-box{background:#121416;margin:6px 0;padding:4px}
  button{display:inline-flex;align-items:center;justify-content:center;min-height:21px;background:#1c2024;border:0;border-radius:var(--control-radius);color:#a8b9c3;font:500 8px/1.2 var(--font-ui);padding:3px;cursor:pointer}
  button:hover:enabled{background:#293032;color:#c3e9e5}
  button:disabled,input:disabled{opacity:.4;cursor:default}
  .drag{cursor:grab;font-size:12px}
  .actions{margin-top:5px}
  .actions button{flex:1}
  .section-slots{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin-top:5px}
  .section-slots button{justify-content:flex-start;gap:4px;min-width:0;text-align:left}
  .section-slots b{font-weight:500;color:#8abbb7}
  .section-slots span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  small{display:block;font:8px var(--font-ui);color:#8899a6;margin-top:5px}
  .group-ghost{position:fixed;z-index:9999;pointer-events:none;padding:8px;background:#213738;color:#c0d8d9;font:9px var(--font-ui)}
  .section-box{border:0;background:#14191c}.drag{border:0;background:#20292d}.section-heading input{border:0;background:#20292d}
  .section-box[data-active='true'] {
    background:color-mix(in srgb,var(--section-hue,#14b8a6) 14%,#14191c);
    box-shadow:inset 2px 0 var(--section-hue,#14b8a6);
  }
  .section-box[data-active='true'] small {color:#d9e4e7}
</style>
