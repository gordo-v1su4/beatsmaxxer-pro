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
  .timing-palette{overflow-y:auto;min-height:0;padding:12px 6px;font-family:var(--font-ui)}.label{color:#3f4653;font-size:7px;letter-spacing:.12em}button{display:flex;flex-direction:column;gap:5px;width:100%;text-align:left;background:#131416;border:0;border-left:2px solid #252a30;padding:8px 5px;margin-top:5px;cursor:pointer}b{color:#6a7a8a;font-size:9px;font-weight:500}button span,p{font-size:8px;color:#778492}.active{border-left-color:var(--timing-accent);background:#1a1c1f}.active b{color:var(--timing-accent)}p{margin-top:15px;line-height:1.6}
</style>
