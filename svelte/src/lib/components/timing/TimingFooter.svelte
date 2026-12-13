<script lang="ts">
  import { selectedTimingSlot, timingSettings, timingStatus, timingCacheCapacity, timingSceneErrors, TIMING_BUDGET_OPTIONS } from '$lib/stores/timing';
  import { videoLayers } from '$lib/stores/rack';
  import { timingRuntime } from '$lib/runtime/timing/TimingRuntime';
  import TimingFooterMenu from './TimingFooterMenu.svelte';
  import { playbackWorkspace } from '$lib/stores/rackUi';
  import { performSamplerStatus,performTimeSamplerFrames } from '$lib/runtime/PerformTimeSamplerFrames';
  import PerformRemapping from './PerformRemapping.svelte';
  import PerformCutControls from './PerformCutControls.svelte';
  import {performCutStatus} from '$lib/runtime/pgm/PerformCutCues';
  import {transportDisplay} from '$lib/stores/transportDisplay';
  let remappingOpen=$state(false);
  let cutsOpen=$state(false);
  const timing = $derived($playbackWorkspace === 'timing');
  const status = $derived($timingStatus[$selectedTimingSlot]);
  const sceneError=$derived(Object.entries($timingSceneErrors)[0]);
</script>
<footer class="timing-footer" aria-label={timing ? 'Timing output settings' : 'Perform playback and Timing preload settings'}>
  <span title={timing && sceneError?`${sceneError[0]}: ${sceneError[1]}`:undefined}>
    {#if !timing}
      {#if $performSamplerStatus.error}GPU CACHE: {$performSamplerStatus.error}
      {:else if $performSamplerStatus.pending}PREPARING {$performSamplerStatus.pending} CLIP BANKS…
      {:else if $performSamplerStatus.usedBytes}PERFORM · GPU CLIPS READY
      {:else}{Object.values($videoLayers).some(Boolean) ? 'PERFORM · PREPARING GPU CLIPS' : 'LOAD CLIPS FROM THE TOP BAR OR CLIPS BROWSER'}{/if}
    {:else if sceneError}SECTION CLIP PREPARATION FAILED
    {:else if $timingCacheCapacity.pending>0}PREPARING {$timingCacheCapacity.pending} CLIP BANKS…
    {:else if status?.state === 'ready'}
      {(status.bytes ?? 0)>0 ? `${status.frames} RESIDENT FRAMES` : 'STREAMING ORIGINAL'} · {status.fps?.toFixed(1)} FPS SOURCE
    {:else}{$videoLayers[$selectedTimingSlot] ? 'PREPARING CLIP…' : 'LOAD CLIPS FROM THE TOP BAR OR CLIPS BROWSER'}{/if}
  </span>
  {#if !timing && $performSamplerStatus.assets.length}
    <details class="frame-progress">
      <summary>GPU CLIPS · {$performSamplerStatus.assets.length}</summary>
      <div class="frame-progress-panel">
        {#each $performSamplerStatus.assets as asset (asset.id)}
          <div title={asset.error??asset.name}>
            <span>{asset.name}</span>
            <strong>{asset.error?'BLOCKED':!asset.loading?'READY':asset.total?`${asset.frames}/${asset.total} frames`:'QUEUED'}</strong>
          </div>
        {/each}
      </div>
    </details>
  {/if}
  {#if timing && sceneError}<button onclick={()=>void timingRuntime.retryScenes()} title="Retry failed preparation for clips in other sections, including failed GPU jobs.">RETRY SECTION CLIPS</button>{/if}
  {#if !timing}
    <button aria-expanded={cutsOpen} title={$performCutStatus.missing??$performCutStatus.label} onclick={()=>cutsOpen=!cutsOpen}>CUTS &amp; TIMING · {$performCutStatus.missing?'NO DATA':$performCutStatus.label}</button>
    <button aria-expanded={remappingOpen} onclick={()=>remappingOpen=!remappingOpen}>TIME REMAPPING{$timingSettings.performRemapping?' · ON':''}</button>
  {/if}
  {#if !timing && $performSamplerStatus.error}<button onclick={()=>performTimeSamplerFrames.retryFailed()} title="Reload failed GPU clip banks while keeping ready banks.">RETRY GPU CACHE</button>{/if}
  <TimingFooterMenu label={timing ? 'OUTPUT' : 'TIMING OUTPUT'} value={$timingSettings.outputFps} options={[24,30,60].map(fps => ({value:fps,label:`${fps} FPS`}))} onchange={value => timingSettings.update(s => ({ ...s, outputFps: Number(value) }))} />
  <TimingFooterMenu label="PRELOAD" disabled={$transportDisplay.playing} value={$timingSettings.preloadHeight} options={[{value:0,label:'NATIVE'},{value:720,label:'720p'},{value:540,label:'540p'},{value:360,label:'360p'},{value:270,label:'270p'}]} onchange={value => timingSettings.update(s => ({ ...s, preloadHeight: Number(value) }))} />
  <button disabled={$transportDisplay.playing} title="GPU preload preset: 540p frame banks, shared 8 GiB cap, 24 FPS Timing output." onclick={() => timingSettings.update(s => ({ ...s, preloadHeight: 540, budgetGiB: 8, outputFps: 24 }))}>LAPTOP · 540p</button>
  <TimingFooterMenu label="GPU CAPACITY" disabled={$transportDisplay.playing} value={$timingSettings.budgetGiB} options={TIMING_BUDGET_OPTIONS.map(gb => ({value:gb,label:`${gb} GiB`}))} onchange={value => timingSettings.update(s => ({ ...s, budgetGiB: Number(value) }))} />
</footer>
{#if !timing && remappingOpen}<PerformRemapping onclose={()=>remappingOpen=false}/>{/if}
{#if !timing && cutsOpen}
  <section class="perform-cut-panel" aria-label="Perform cuts and timing">
    <header>CUTS &amp; TIMING <button aria-label="Close Cuts and Timing" onclick={()=>cutsOpen=false}>×</button></header>
    <PerformCutControls/>
    <p>{#if $timingSettings.performCutSource==='beat'}
      Choose the interval and groove in the PGM rail.
      {$timingSettings.performEveryStep?'Skip holds the current clip. At 0% every step cuts, even during an effect.':'The current effect finishes before the next cut.'}
    {:else}Automatic cuts wait for the current effect to finish.{/if} Manual picks launch on the next bar.</p>
  </section>
{/if}
<style>
  .perform-cut-panel { position:fixed;bottom:42px;left:12px;z-index:1050;width:320px;padding:12px;background:#131416;border:1px solid var(--control-hairline);box-shadow:0 10px 32px #000b;color:#8d9ca9; }
  .perform-cut-panel header { display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;font:10px var(--font-ui);letter-spacing:.1em; }
  .perform-cut-panel button { font:500 9px/1.25 var(--font-ui);border-radius:var(--control-radius);background:#191b1d;border:1px solid var(--control-hairline);color:#9ab8b2;padding:4px 7px;cursor:pointer; }
  .perform-cut-panel p { font:9px/1.5 var(--font-ui);color:#a5b3bf;margin:10px 0 0; }
  .frame-progress { position:relative; flex-shrink:0; }
  .frame-progress summary { cursor:pointer; font:500 9px/1.25 var(--font-ui); color:#7faaa3; padding:4px 6px; }
  .frame-progress-panel { position:absolute; bottom:calc(100% + 10px); right:0; z-index:50; width:320px; max-height:280px; overflow:auto; padding:8px; background:#131416; border:1px solid var(--control-hairline); box-shadow:0 10px 28px #000a; }
  .frame-progress-panel > div { display:flex; justify-content:space-between; gap:12px; padding:5px 3px; font:8px var(--font-mono); }
  .frame-progress-panel span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .frame-progress-panel strong { color:#7faaa3; white-space:nowrap; font-weight:400; }
  .timing-footer { display:flex; align-items:center; gap:10px; min-height:28px; padding:4px 8px; border-top:1px solid #1e2226; background:#131416; font:500 9px/1.25 var(--font-ui); color:#99a7b1; flex-wrap:wrap; }
  .timing-footer > span:first-child { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .timing-footer button { font:500 9px/1.25 var(--font-ui); color:#7faaa3; background:linear-gradient(#1a1c1f,#131517); border:1px solid var(--control-hairline); border-radius:var(--control-radius); padding:3px 6px; letter-spacing:.06em; }
</style>
