<script lang="ts">
  import { arrangement, sectionStarts, selectedArrangementSections, arrangementLoopRegion, activeSectionIndex, selectSection } from '$lib/stores/arrangement';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { resolveSectionBounds } from '$lib/arrangement/sectionBounds';
  import { audioEngine } from '$lib/audio';
  import { clipGroupDrag,clipGroups } from '$lib/arrangement/clipGroups';
  const bounds=$derived(resolveSectionBounds($arrangement,$sectionStarts,$analysisBeatGrid,$transportDisplay.bpm||120));
  function loopSelection() {
    const selected=bounds.filter((_,i)=>$selectedArrangementSections.has(i));
    if(!selected.length)return;
    arrangementLoopRegion.set({startSeconds:Math.min(...selected.map(b=>b.startSeconds)),endSeconds:Math.max(...selected.map(b=>b.endSeconds))});
  }
  function pick(i:number,e:MouseEvent){
    if(e.shiftKey){const next=new Set($selectedArrangementSections);if(next.has(i))next.delete(i);else next.add(i);selectedArrangementSections.set(next);}
    else {selectedArrangementSections.set(new Set([i]));selectSection(i);audioEngine.seek(bounds[i].startSeconds);}
    if($arrangementLoopRegion)loopSelection();
  }
</script>
<nav class="sections" aria-label="Song sections">
  <span class="song-label">SONG</span>
  <div class="bands">{#each bounds as band,i (band.id)}{@const group=$clipGroups.find(g=>g.id===$arrangement[i].clipGroupId)}<button data-song-section-target={band.id} class:assigned={!!group} class:drop-ready={!!$clipGroupDrag} style:--section-color={band.hue} style:flex-grow={Math.max(.1,band.endSeconds-band.startSeconds)} class:selected={$selectedArrangementSections.has(i)} class:playing={$activeSectionIndex===i} aria-pressed={$selectedArrangementSections.has(i)} onclick={(e)=>pick(i,e)} title="{band.name} · {band.startSeconds.toFixed(1)}–{band.endSeconds.toFixed(1)}s. {group?.name??'Drag a saved clip section here.'} Shift-click to select several sections."><span class="band-copy"><span>{band.name}</span>{#if group}<small class="assigned-group">{group.name}</small>{/if}</span><small>{band.startBar}</small></button>{/each}</div>
  <button class="loop-button" aria-label="Loop selected song section" title="Loop selected song section" class:looping={!!$arrangementLoopRegion} aria-pressed={!!$arrangementLoopRegion} onclick={()=>{if($arrangementLoopRegion)arrangementLoopRegion.set(null);else loopSelection();}}>↻</button>
</nav>
<style>
  .song-label{writing-mode:vertical-rl;transform:rotate(180deg);font-size:8px;letter-spacing:.12em;flex-shrink:0}
  .sections .loop-button{display:grid;place-items:center;width:24px;min-width:24px;height:24px;padding:0;flex-shrink:0;font-size:14px;line-height:1}
  .band-copy{display:flex;flex-direction:column;align-items:flex-start;min-width:0;gap:3px;height:22px}.bands .assigned-group{color:#91b5b8;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bands .assigned{background:#172024}
  .bands .drop-ready:hover{background:#20363a;color:#c0d8d9}
  .sections{display:flex;align-items:center;gap:8px;padding:6px;background:#101214;border-block:1px solid #1e2226;color:#99a7b1;font:500 8px/1.15 var(--font-ui);letter-spacing:.08em}.bands{display:flex;flex:1;gap:2px;min-width:0}.bands button{flex-basis:0;min-width:0;display:flex;justify-content:space-between;gap:4px;overflow:hidden}.bands span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.bands small{font:500 8px var(--font-ui);font-variant-numeric:tabular-nums;color:#8b99a5}button{font:500 8px/1.15 var(--font-ui);letter-spacing:.05em;color:#99a7b1;background:linear-gradient(#1a1c1f,#131517);border:1px solid var(--control-hairline);padding:5px 7px;border-radius:var(--control-radius);cursor:pointer}.bands .selected{color:color-mix(in srgb,var(--section-color),white 25%);background:color-mix(in srgb,var(--section-color) 18%,#171a1c);border-color:transparent;box-shadow:var(--control-selected-shadow)}.bands .playing{color:var(--section-color)}.looping{color:var(--control-selected-ink); border-color:transparent; background:var(--control-selected); box-shadow:var(--control-selected-shadow)}
  .bands button{border:0}.bands .playing:not(.selected){background:#1b2428}
</style>
