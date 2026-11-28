<script lang="ts">
  import TimingCurve from './TimingCurve.svelte';
  import {RACK_SLOT_IDS} from '$lib/modules/rackSlots';
  import {videoLayers} from '$lib/stores/rack';
  import {timingSettings,selectedTimingSlot} from '$lib/stores/timing';
  import {performRampLive} from '$lib/runtime/PerformRampClocks';
  import {defaultClipTiming,type RampConfig,type Snap} from '$lib/runtime/timing/envelope';
  import {rampPreset,RAMP_PRESET_NAMES,normalizeTimingRamp} from '$lib/runtime/timing/rampPresets';
  let {onclose}:{onclose:()=>void}=$props();
  const defaults=new Map<string,RampConfig>(RACK_SLOT_IDS.map(slot=>[slot,defaultClipTiming(slot).ramp]));
  const entry=$derived($timingSettings.performRamps?.[$selectedTimingSlot]);
  const curve=$derived(entry?.ramp??defaults.get($selectedTimingSlot)!);
  const live=$derived($performRampLive[$selectedTimingSlot]);
  let snap=$state<Snap>('32nd');
  function update(patch:{enabled?:boolean;ramp?:RampConfig}){
    timingSettings.update(s=>({...s,performRamps:{...s.performRamps,[$selectedTimingSlot]:{
      enabled:entry?.enabled??false,ramp:curve,...patch,
      ...(patch.ramp?{ramp:normalizeTimingRamp(patch.ramp)}:{})
    }}}));
  }
</script>
<section class="perform-remapping" aria-label="Time Remapping">
  <header><h2>TIME REMAPPING</h2><button aria-pressed={$timingSettings.performRemapping===true} onclick={()=>timingSettings.update(s=>({...s,performRemapping:!s.performRemapping}))}>{$timingSettings.performRemapping?'REMAPPING ON':'ENABLE REMAPPING'}</button><button aria-label="Close Time Remapping" onclick={onclose}>×</button></header>
  <div class="controls">
    <label>CLIP <select aria-label="Remapped clip" bind:value={$selectedTimingSlot}>{#each RACK_SLOT_IDS as slot (slot)}<option value={slot}>{slot} · {$videoLayers[slot]?.name??'EMPTY'}</option>{/each}</select></label>
    <label><input type="checkbox" aria-label="Enable ramp for selected clip" checked={entry?.enabled??false} onchange={e=>update({enabled:e.currentTarget.checked})}/> RAMP</label>
    <label>CYCLE <select aria-label="Remapping cycle" value={curve.cycleBeats} onchange={e=>update({ramp:{...curve,cycleBeats:Number(e.currentTarget.value)}})}>{#each [...new Set([.5,1,2,4,8,12,16,32,curve.cycleBeats])].sort((a,b)=>a-b) as beats (beats)}<option value={beats}>{beats} BEATS</option>{/each}</select></label>
    <label>SNAP <select aria-label="Remapping snap" bind:value={snap}>{#each ['off','beat','16th','32nd','64th'] as value (value)}<option>{value}</option>{/each}</select></label>
  </div>
  <div class="presets">{#each RAMP_PRESET_NAMES as name (name)}<button aria-label={`Perform ramp ${name}`} onclick={()=>update({enabled:true,ramp:rampPreset(name,curve.cycleBeats)})}>{name}</button>{/each}</div>
  <TimingCurve ramp={curve} phase={live?.phase??0} {snap} onchange={ramp=>update({ramp})}/>
  <footer><span>{entry?.enabled&&$timingSettings.performRemapping?`${(live?.rate??1).toFixed(2)}× · SRC ${(live?.sourceSeconds??0).toFixed(2)}s`:'CURVE OFF'}</span><span>Enabled curves control source timing for those clips.</span></footer>
</section>
<style>
  .perform-remapping { position:fixed; right:12px; bottom:42px; z-index:1050; width:min(680px,calc(100vw - 24px)); max-height:75vh; overflow:auto; background:#131416; border:1px solid #25282c; padding:12px; box-shadow:0 10px 32px #000b; color:#8d9ca9; }
  header,.controls,.presets,footer { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px; }
  h2 { font:10px var(--font-ui); letter-spacing:.12em; margin:0; flex:1; }
  button,select { background:#191b1d; border:1px solid #303438; color:#9ab8b2; padding:4px 7px; font:8px var(--font-ui); }
  button { cursor:pointer; }button[aria-pressed='true'] { color:#14b8a6; border-color:#14b8a6; }
  label,footer { font:8px var(--font-mono); display:flex; align-items:center; gap:6px; }
  select[aria-label='Remapped clip'] { max-width:240px; }
  footer { justify-content:space-between; margin:10px 0 0; }
</style>
