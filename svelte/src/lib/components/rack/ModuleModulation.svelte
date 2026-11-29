<script lang="ts">
  import { MODULATION_TARGETS, MODULATION_SOURCES, effectiveModuleParams } from '$lib/modules/modulation';
  import { updateParams, midiLayers } from '$lib/stores/rack';
  import { timingInput } from '$lib/stores/timingSignals';
  import { arrangementMode } from '$lib/arrangement/transportMode';
  import { supportsModuleMidi } from '$lib/modules/midiContracts';
  let {moduleId,params}:{moduleId:string;params:Record<string,number>}=$props();
  let selected=$state('');
  const targets=$derived(MODULATION_TARGETS[moduleId]??[]);
  const target=$derived(targets.includes(selected)?selected:targets.find(t=>t!=='mix')??'mix');
  const prefix=$derived(`mod_${target}`);
  const source=$derived(params[`${prefix}_source`]??0);
  const low=$derived(params[`${prefix}_min`]??0);
  const high=$derived(params[`${prefix}_max`]??params[target]??100);
  const gain=$derived(params[`${prefix}_gain`]??100);
  const effective=$derived($effectiveModuleParams[moduleId]?.[target]??params[target]??0);
  const active=$derived(targets.filter(t=>(params[`mod_${t}_source`]??0)>0).length);
  const missing=$derived(source===4&&!$midiLayers[moduleId]?'Import MIDI into this module.':source>=5&&!$timingInput?.features[['vocals','synth','bass'][source-5]]?.envelope?'Load matching stem analysis to drive this source.':'');
  function change(key:string,value:number){updateParams(moduleId,{[`${prefix}_${key}`]:value});}
</script>

{#if targets.length}
  <details class="modulation" data-module-modulation={moduleId}>
    <summary>MODULATE <span>{active?`${active} ROUTE${active===1?'':'S'}`:'OFF'}</span></summary>
    <fieldset disabled={$arrangementMode!=='live'}>
      <label>ATTRIBUTE <select aria-label={`${moduleId} modulation attribute`} disabled={targets.length<2} value={target} onchange={e=>selected=e.currentTarget.value}>
        {#each targets as t (t)}<option value={t}>{t.toUpperCase()}</option>{/each}
      </select></label>
      <label>SOURCE <select aria-label={`${moduleId} modulation source`} value={source} onchange={e=>change('source',Number(e.currentTarget.value))}>
        {#each MODULATION_SOURCES as name,i (name)}<option value={i} disabled={i===4&&!supportsModuleMidi(moduleId)}>{name}</option>{/each}
      </select></label>
      <div class="range"><label>FROM <input aria-label={`${moduleId} modulation minimum`} type="number" min="0" max="100" value={low} onchange={e=>change('min',Math.max(0,Math.min(100,e.currentTarget.valueAsNumber||0)))} /></label>
        <label>TO <input aria-label={`${moduleId} modulation maximum`} type="number" min="0" max="100" value={high} onchange={e=>change('max',Math.max(0,Math.min(100,e.currentTarget.valueAsNumber||0)))} /></label></div>
      <label>INPUT GAIN % <input aria-label={`${moduleId} modulation input gain`} type="number" min="0" max="2000" step="25" value={gain} onchange={e=>change('gain',Math.max(0,Math.min(2000,e.currentTarget.valueAsNumber||0)))} /></label>
      <div class="value"><meter min="0" max="100" value={effective} aria-label={`${moduleId} effective ${target}`}></meter><output>{Math.round(effective)}</output></div>
      <small>{missing||(source?'Music drives this value; the manual setting is preserved.':'Choose a source to move this attribute with the music.')}</small>
    </fieldset>
  </details>
{/if}

<style>
  .modulation{font-size:9px;border-top:1px solid var(--edge-soft);padding:4px 7px;background:var(--surface-sunken)}
  summary{cursor:pointer;letter-spacing:.06em}summary span{float:right;color:#67e8c4}
  fieldset{border:0;padding:6px 0 2px;display:grid;gap:5px;min-width:0;margin:0}
  label{display:flex;align-items:center;justify-content:space-between;gap:5px;color:var(--text-muted)}
  select,input{background:#11161a;color:#dce8ee;border:1px solid #35414a;font:inherit;padding:3px;min-width:0}
  select{max-width:130px}input{width:43px}.range{display:flex;justify-content:space-between;gap:6px}
  .value{display:flex;align-items:center;gap:6px}meter{width:100%;height:9px;accent-color:#67e8c4}output{min-width:22px;text-align:right}
  small{font-size:9px;color:var(--text-muted);line-height:1.4}
</style>
