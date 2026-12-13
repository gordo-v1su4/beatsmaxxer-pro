<script lang="ts">
  import { MODULATION_TARGETS, MODULATION_SOURCES, effectiveModuleParams } from '$lib/modules/modulation';
  import { updateParams, midiLayers } from '$lib/stores/rack';
  import { timingInput } from '$lib/stores/timingSignals';
  import { arrangementMode } from '$lib/arrangement/transportMode';
  import { supportsModuleMidi } from '$lib/modules/midiContracts';
  import { attachModuleMidiFile } from '$lib/stores/moduleMidi';
  import { moduleTriggerSource, setModuleTriggerSource, type ModuleTriggerSource } from '$lib/stores/midiTrigger';
  import Section from './Section.svelte';
  let {moduleId,params,color}:{moduleId:string;params:Record<string,number>;color:string}=$props();
  let selected=$state('');
  let midiInput=$state<HTMLInputElement>();
  let midiLoading=$state(false);
  let midiError=$state('');
  const targets=$derived(MODULATION_TARGETS[moduleId]??[]);
  const target=$derived(targets.includes(selected)?selected:targets.find(t=>t!=='mix')??'mix');
  const prefix=$derived(`mod_${target}`);
  const source=$derived(params[`${prefix}_source`]??0);
  const low=$derived(params[`${prefix}_min`]??0);
  const high=$derived(params[`${prefix}_max`]??params[target]??100);
  const gain=$derived(params[`${prefix}_gain`]??100);
  const effective=$derived($effectiveModuleParams[moduleId]?.[target]??params[target]??0);
  const active=$derived(targets.filter(t=>(params[`mod_${t}_source`]??0)>0).length);
  function sourceAvailable(index:number) {
    if(index===4)return supportsModuleMidi(moduleId)&&!!$midiLayers[moduleId];
    if(index<5)return true;
    const envelope=$timingInput?.features[['vocals','synth','bass'][index-5]]?.envelope;
    return !!envelope&&Number.isFinite(envelope.intervalSeconds)&&envelope.intervalSeconds>0&&envelope.values.length>0;
  }
  const missing=$derived(source===4&&!sourceAvailable(source)?`Load a MIDI part below. Using the authored ${target.toUpperCase()} value.`:source>=5&&!sourceAvailable(source)?`Load matching stem analysis. Using the authored ${target.toUpperCase()} value.`:'');
  function change(key:string,value:number){updateParams(moduleId,{[`${prefix}_${key}`]:value});}
  async function loadMidi(event: Event) {
    const input=event.currentTarget as HTMLInputElement;
    const file=input.files?.[0];
    input.value='';
    if(!file)return;
    const id=moduleId;
    midiLoading=true;
    midiError='';
    try {
      await attachModuleMidiFile(id,file);
      setModuleTriggerSource(id,'midi');
    } catch(error) {
      if(moduleId===id)midiError=error instanceof Error?error.message:'Could not load MIDI.';
    } finally {
      if(moduleId===id)midiLoading=false;
    }
  }
</script>

{#if targets.length}
  <details class="modulation" style:--mod-accent={color} data-module-modulation={moduleId}>
    <summary>MODULATE <span>{active?`${active} ROUTE${active===1?'':'S'}`:'OFF'}</span></summary>
    <Section label="MOD" {color} noBorder>
    <fieldset disabled={$arrangementMode!=='live'}>
      <div class="attributes" role="group" aria-label={`${moduleId} modulation attribute`}>
        {#each targets as t (t)}
          <button type="button" class="attribute" class:chosen={target===t} aria-pressed={target===t} title={`Modulate ${t.toUpperCase()}`} onclick={()=>selected=t}>{t.toUpperCase()}</button>
        {/each}
      </div>
      <label class="source">SOURCE <select aria-label={`${moduleId} modulation source`} value={source} onchange={e=>change('source',Number(e.currentTarget.value))}>
        {#each MODULATION_SOURCES as name,i (name)}<option value={i} disabled={!sourceAvailable(i)}>{name}{sourceAvailable(i)?'':' · UNAVAILABLE'}</option>{/each}
      </select></label>
      {#if supportsModuleMidi(moduleId)}
        <label class="source">TRIGGER <select aria-label={`${moduleId} trigger source`} value={$moduleTriggerSource[moduleId]??'audio'} onchange={e=>setModuleTriggerSource(moduleId,e.currentTarget.value as ModuleTriggerSource)}>
          <option value="beat">BEATS</option>
          <option value="midi" disabled={!$midiLayers[moduleId]}>MODULE MIDI</option>
          <option value="audio">AUDIO ONSETS</option>
        </select></label>
        <div class="midi-part">
          <input bind:this={midiInput} type="file" accept=".mid,.midi,audio/midi,audio/x-midi" aria-label={`${moduleId} MIDI part file`} onchange={loadMidi} hidden />
          <button type="button" class="attribute" disabled={midiLoading} onclick={()=>midiInput?.click()} title="Load a part and trigger this module on its MIDI notes" aria-label={`Load ${moduleId} MIDI part`}>{midiLoading?'LOADING…':'LOAD MIDI'}</button>
          <span title={$midiLayers[moduleId]?.name}>{$midiLayers[moduleId]?.name??'No MIDI part loaded'}</span>
        </div>
        {#if $midiLayers[moduleId]}<small>{$midiLayers[moduleId]!.notes.length} notes</small>{/if}
        {#if midiError}<small role="alert">{midiError}</small>{/if}
      {/if}
      <div class="range"><label>FROM <input aria-label={`${moduleId} modulation minimum`} type="number" min="0" max="100" value={low} onchange={e=>change('min',Math.max(0,Math.min(100,e.currentTarget.valueAsNumber||0)))} /></label>
        <label>TO <input aria-label={`${moduleId} modulation maximum`} type="number" min="0" max="100" value={high} onchange={e=>change('max',Math.max(0,Math.min(100,e.currentTarget.valueAsNumber||0)))} /></label></div>
      <label>GAIN <input aria-label={`${moduleId} modulation input gain`} type="number" min="0" max="2000" step="25" value={gain} onchange={e=>change('gain',Math.max(0,Math.min(2000,e.currentTarget.valueAsNumber||0)))} /></label>
      <label title="Live audio response speed for this module. Lower values smooth movement; FROM/TO sets its travel and GAIN sets input sensitivity.">RESPONSE <input aria-label={`${moduleId} audio modulation response percent`} type="number" min="10" max="400" step="10" value={params.mod_response??100} onchange={e=>updateParams(moduleId,{mod_response:Math.max(10,Math.min(400,e.currentTarget.valueAsNumber||100))})} /></label>
      <div class="value"><meter min="0" max="100" value={effective} aria-label={`${moduleId} effective ${target}`}></meter><output>{Math.round(effective)}</output></div>
      {#if missing}<small>{missing}</small>{/if}
    </fieldset>
    </Section>
  </details>
{/if}

<style>
  .modulation{min-width:0;font:500 9px var(--font-ui);border-top:1px solid var(--control-hairline);background:var(--surface-sunken);color:var(--ink-dim)}
  summary{box-sizing:border-box;min-height:20px;cursor:pointer;letter-spacing:.06em;color:var(--mod-accent);padding:4px 7px}
  summary span{float:right;font-size:8px;color:var(--mod-accent)}
  fieldset{border:0;padding:2px 0;display:grid;gap:6px;min-width:0;margin:0}
  .attributes{display:grid;grid-template-columns:repeat(auto-fit,minmax(55px,1fr));gap:3px}
  .attribute{height:20px;min-width:0;border:0;border-radius:var(--control-radius);background:var(--surface-raised);color:var(--ink-dim);font:500 9px var(--font-ui);letter-spacing:.04em;cursor:pointer}
  .attribute.chosen{background:color-mix(in srgb,var(--mod-accent) 22%,var(--surface-panel));color:var(--mod-accent)}
  .attribute:hover:not(.chosen){background:color-mix(in srgb,var(--mod-accent) 14%,var(--surface-panel))}
  .attribute:focus-visible{outline:1px solid var(--control-focus);outline-offset:2px}
  .midi-part{display:grid;grid-template-columns:78px minmax(0,1fr);gap:6px;align-items:center;min-width:0}
  .midi-part span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mod-accent);font:8px var(--font-mono)}
  label{display:grid;grid-template-columns:54px minmax(0,1fr);align-items:center;gap:5px;font-size:9px;letter-spacing:.06em;color:var(--ink-dim)}
  select,input{box-sizing:border-box;height:20px;width:100%;min-width:0;border:1px solid var(--control-hairline);border-radius:var(--control-radius);background:var(--surface-raised);box-shadow:var(--control-shadow);color:var(--ink-dim);font:500 9px var(--font-ui);letter-spacing:.04em;padding:1px 5px}
  .source{color:var(--mod-accent)}
  .source select{color:var(--mod-accent);border-color:transparent;box-shadow:none;background:color-mix(in srgb,var(--mod-accent) 18%,var(--surface-panel))}
  .source option{color:var(--mod-accent);background:var(--surface-panel)}
  input{background:var(--surface-sunken);box-shadow:inset 0 1px 3px #0008;font-family:var(--font-mono);font-variant-numeric:tabular-nums;color:var(--mod-accent)}
  select:hover,input:hover{border-color:color-mix(in srgb,var(--mod-accent) 40%,transparent)}
  select:focus-visible,input:focus-visible,summary:focus-visible{outline:1px solid var(--control-focus);outline-offset:2px}
  fieldset:disabled{opacity:.45}
  .range{display:grid;grid-template-columns:1fr 1fr;gap:8px}.range label{grid-template-columns:28px minmax(0,1fr);font-size:7px}.range input{font-size:8px}
  .value{display:flex;align-items:center;gap:6px}meter{width:100%;height:6px;accent-color:var(--mod-accent)}
  meter::-webkit-meter-bar{background:var(--surface-sunken);border:0;border-radius:var(--control-radius)}
  meter::-webkit-meter-optimum-value{background:var(--mod-accent)}
  meter::-moz-meter-bar{background:var(--mod-accent)}
  output{min-width:22px;text-align:right;color:var(--mod-accent);font:9px var(--font-mono)}
  small{font-size:9px;color:var(--ink-dim);line-height:1.5;letter-spacing:.02em}
</style>
