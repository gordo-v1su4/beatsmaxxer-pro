<script lang="ts">
  import { effectiveClipTiming, selectedTimingSlot, timingSettings, timingEditorCollapsed, setClipTiming } from '$lib/stores/timing';
  import OutputFx from '../rack/OutputFx.svelte';
  import { autoEditOpen, draft, override } from '$lib/studio/session';
  import { timingEffectAccent } from './presentation';
  const config=$derived(effectiveClipTiming($timingSettings,$selectedTimingSlot));
  function choose(effect:'ramp'|'stutter'|'timesampler') {autoEditOpen.set(false);draft.set(null);override.set(null);setClipTiming($selectedTimingSlot,{...config,effect});timingEditorCollapsed.set(false);}
</script>
<div class="timing-palette">
  <span class="label">TIMING FX</span>
  <button style:--timing-accent={timingEffectAccent('ramp')} class:active={!$autoEditOpen&&config.effect==='ramp'} onclick={()=>choose('ramp')}><b>RAMP</b><span>Editable playback-speed curve</span></button>
  <button style:--timing-accent={timingEffectAccent('stutter')} class:active={!$autoEditOpen&&config.effect==='stutter'} onclick={()=>choose('stutter')}><b>STUTTER</b><span>Repeat, hold and jump cuts</span></button>
  <button style:--timing-accent={timingEffectAccent('timesampler')} class:active={!$autoEditOpen&&config.effect==='timesampler'} onclick={()=>choose('timesampler')}><b>TIMESAMPLER</b><span>Sequence and repeat clip slices</span></button>
  <p>{$autoEditOpen?'Edit the cuts below. Output FX follow transitions.':'Choose a clip to edit its timing below.'}</p>
  <OutputFx/>
</div>
<style>
  .timing-palette{overflow-y:auto;min-height:0;padding:12px 6px;font-family:var(--font-ui)}
  .label{color:#8797a2;font-size:9px;letter-spacing:.1em}
  button{display:flex;flex-direction:column;gap:4px;width:100%;text-align:left;background:#191c1f;border:0;border-radius:var(--control-radius);padding:7px;margin-top:4px;cursor:pointer}
  button:hover{background:#23282b}
  b{color:#a4b0b9;font-size:9px;font-weight:500}
  button span,p{font-size:9px;color:#8f9ca6}
  .active{background:color-mix(in srgb,var(--timing-accent) 18%,#171b20);box-shadow:var(--control-selected-shadow)}
  .active b{color:var(--timing-accent)}
  .active span{color:#b5c5ce}
  p{margin-top:12px;line-height:1.5}
</style>
