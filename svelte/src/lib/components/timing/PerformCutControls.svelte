<script lang="ts">
  import {timingSettings} from '$lib/stores/timing';
  import {arrangementMode} from '$lib/arrangement/transportMode';
  import {PERFORM_CUT_SOURCES,performCutStatus} from '$lib/runtime/pgm/PerformCutCues';
  import type {TimingTriggerSource} from '$lib/runtime/timing/triggers';
</script>
<fieldset disabled={$arrangementMode==='play'} aria-label="Cuts and timing">
  <label>CUT INPUT <select aria-label="Musical cut input" value={$timingSettings.performCutSource??'midi'} onchange={e=>timingSettings.update(s=>({...s,performCutSource:e.currentTarget.value as TimingTriggerSource}))}>{#each PERFORM_CUT_SOURCES as [value,label] (value)}<option {value}>{label}</option>{/each}</select></label>
  <div class="status" class:missing={$performCutStatus.missing} role="status">{$performCutStatus.missing??`${$performCutStatus.label}${$performCutStatus.count?' · '+$performCutStatus.count+' CUES':''}`}</div>
  <label>DENSITY <input aria-label="Musical cut density" type="range" min="10" max="100" step="10" disabled={$timingSettings.performCutSource==='beat'} value={$timingSettings.performCutDensity??100} oninput={e=>timingSettings.update(s=>({...s,performCutDensity:Number(e.currentTarget.value)}))}/><span>{$timingSettings.performCutDensity??100}%</span></label>
  <details><summary>ACCENT FLOOR</summary><label>STRENGTH <input aria-label="Musical cut strength floor" type="number" min="0" max="1" step="0.05" value={$timingSettings.performCutThreshold??0} onchange={e=>timingSettings.update(s=>({...s,performCutThreshold:Math.max(0,Math.min(1,Number(e.currentTarget.value)||0))}))}/></label></details>
</fieldset>
<style>
  fieldset { border:0;border-bottom:1px solid #22262b;padding:0 0 8px;margin:0 0 4px;min-width:0;display:flex;flex-direction:column;gap:6px; }
  label { display:flex;align-items:center;gap:5px;font:7px var(--font-mono);color:#6a7a8a; }
  select { min-width:0;flex:1;background:#141618;border:1px solid #252a30;color:#8fa5a0;font:8px var(--font-ui);padding:4px 2px; }
  input[type='range'] { min-width:0;width:40px;flex:1;accent-color:#7ba79e; }
  input[type='number'] { width:45px;background:#141618;border:1px solid #252a30;color:#8fa5a0; }
  .status,summary { font:7px var(--font-mono);color:#6c9b90; }.missing { color:#ef7777; }summary { cursor:pointer;color:#6a7a8a; }
</style>
