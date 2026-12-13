<script lang="ts">
  import {timingSettings} from '$lib/stores/timing';
  import {arrangementMode} from '$lib/arrangement/transportMode';
  import {PERFORM_CUT_SOURCES,performCutStatus} from '$lib/runtime/pgm/PerformCutCues';
  import type {TimingSettings} from '$lib/stores/timing';
  import {applyLivePattern,livePatterns} from '$lib/runtime/pgm/livePatterns';

  function choosePattern(select:HTMLSelectElement){
    const pattern=livePatterns.find(p=>p.id===select.value);
    if(pattern)applyLivePattern(pattern);
    select.value='';
  }
</script>
<fieldset disabled={$arrangementMode==='play'} aria-label="Cuts and timing">
  <label title="Sets linear order, cut rhythm, skip and music-driven ramps. Keeps your clips and effects.">
    PRESET <select aria-label="Live timing preset" value="" onchange={e=>choosePattern(e.currentTarget)}>
      <option value="" disabled>Apply timing…</option>
      {#each livePatterns as pattern (pattern.id)}
        <option value={pattern.id}>{pattern.name}</option>
      {/each}
    </select>
  </label>
  <label>CUT INPUT <select aria-label="Musical cut input" value={$timingSettings.performCutSource??'midi'} onchange={e=>timingSettings.update(s=>({...s,performCutSource:e.currentTarget.value as TimingSettings['performCutSource']}))}>{#each PERFORM_CUT_SOURCES as [value,label] (value)}<option {value}>{label}</option>{/each}</select></label>
  {#if $timingSettings.performCutSource==='beat'}
    <label>CUT RULE <select aria-label="Beat cut rule" value={$timingSettings.performEveryStep?'step':'finish'}
      onchange={e=>timingSettings.update(s=>({...s,performEveryStep:e.currentTarget.value==='step'}))}>
      <option value="step">Follow grid</option>
      <option value="finish">Finish FX</option>
    </select></label>
    {#if $timingSettings.performEveryStep}
      <label title="Hold the current clip on a percentage of steps. Manual selections still land.">
        SKIP <input type="range" aria-label="Skip grid cuts" min="0" max="100" step="5"
          value={$timingSettings.performSkipPercent??0}
          oninput={e=>timingSettings.update(s=>({...s,performSkipPercent:Number(e.currentTarget.value)}))} />
        <span>{$timingSettings.performSkipPercent??0}%</span>
      </label>
    {/if}
  {:else}
    <label title="Count eligible accents. Cuts are at least one beat apart. Effects can still respond to every note.">CUT EVERY <select aria-label="Automatic cut trigger interval" value={$timingSettings.performCutEveryTriggers??1} onchange={e=>timingSettings.update(s=>({...s,performCutEveryTriggers:Number(e.currentTarget.value)===2?2:1}))}>
      <option value={1}>Every trigger</option><option value={2}>Every other trigger (2)</option>
    </select></label>
  {/if}
  <div class="status" class:missing={$performCutStatus.missing} role="status">{$performCutStatus.missing??`${$performCutStatus.label}${$performCutStatus.count?' · '+$performCutStatus.count+' CUES':''}${$timingSettings.performCutSource==='beat'?'':' · 1 BT MIN'}`}</div>
  {#if $timingSettings.performCutSource==='live-fft'}
    <label>FFT THRESHOLD <input aria-label="Live FFT threshold" type="number" min="0.01" max="1" step="0.05" value={$timingSettings.performLiveFftThreshold??.7} onchange={e=>timingSettings.update(s=>({...s,performLiveFftThreshold:Math.max(.01,Math.min(1,Number(e.currentTarget.value)||.7))}))}/></label>
    <div class="status">Strongest live band · rearm below 90% · holds still apply</div>
  {:else if $timingSettings.performCutSource!=='beat'}
    <label>DENSITY <input aria-label="Musical cut density" type="range" min="10" max="100" step="10" value={$timingSettings.performCutDensity??100} oninput={e=>timingSettings.update(s=>({...s,performCutDensity:Number(e.currentTarget.value)}))}/><span>{$timingSettings.performCutDensity??100}%</span></label>
    <details><summary>ACCENT FLOOR</summary><label>STRENGTH <input aria-label="Musical cut strength floor" type="number" min="0" max="1" step="0.05" value={$timingSettings.performCutThreshold??0} onchange={e=>timingSettings.update(s=>({...s,performCutThreshold:Math.max(0,Math.min(1,Number(e.currentTarget.value)||0))}))}/></label></details>
  {/if}
</fieldset>
<style>
  fieldset { border:0;border-bottom:1px solid #22262b;padding:0 0 8px;margin:0 0 4px;min-width:0;display:flex;flex-direction:column;gap:6px; }
  label { display:flex;align-items:center;gap:5px;font:500 9px/1.25 var(--font-ui);color:#a7b5c2; }
  select { min-width:0;flex:1;background:#141618;border:1px solid var(--control-hairline);color:#8fa5a0;font:500 9px/1.25 var(--font-ui);padding:4px 5px;border-radius:var(--control-radius); }
  input[type='range'] { min-width:0;width:40px;flex:1;accent-color:#7ba79e; }
  input[type='number'] { width:45px;background:#141618;border:1px solid var(--control-hairline);color:#8fa5a0; }
  .status,summary { font:500 9px/1.25 var(--font-ui);color:#6c9b90; }.missing { color:#ef7777; }summary { cursor:pointer;color:#a7b5c2; }
</style>
