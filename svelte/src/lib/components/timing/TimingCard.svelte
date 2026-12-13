<script lang="ts">
  import { arrangementMode } from '$lib/arrangement/transportMode';
  import { slotIndexForId } from '$lib/modules/rackSlots';
  import WebGpuCanvas from '$lib/components/WebGpuCanvas.svelte';
  import MediaPatchBay from '$lib/components/rack/MediaPatchBay.svelte';
  import { toggleTimingEnabled, toggleTimingSolo } from '$lib/stores/timing';
  import ScreenBadge from '$lib/components/rack/ScreenBadge.svelte';
  import { videoLayers } from '$lib/stores/rack';
  import { effectiveClipTiming, timingSlotEnabled, selectedTimingSlot, timingSettings, timingStatus, timingClipRestrictions } from '$lib/stores/timing';
  import { defaultClipTiming } from '$lib/runtime/timing/envelope';
  import { timingEffectAccent } from './presentation';
  import { parseAccentColor } from '$lib/modules/registry';
  import { cutImmediate } from '$lib/stores/pgm';
  import { selectRackSource } from '$lib/runtime/pgm/selection';
  import { autoEditOpen, draft, override, score } from '$lib/studio/session';
  import { slotPreparation, retrySlotPreparation } from '$lib/runtime/timing/preparation';
  let { slot, moduleId, onAir = false, onVideoUpload, onVideosUpload, onClearVideo }: { slot: string; moduleId: string; onAir?: boolean; onVideoUpload?: (file:File)=>void; onVideosUpload?: (files:File[])=>void; onClearVideo?: ()=>void } = $props();
  const config = $derived(effectiveClipTiming($timingSettings,slot));
  const status = $derived($timingStatus[slot]);
  const number = $derived(slotIndexForId(slot)??0);
  const color = $derived(timingEffectAccent(config.effect));
  const auditioning = $derived($autoEditOpen && !!$score && $arrangementMode === 'live');
  const participating=$derived(timingSlotEnabled($timingSettings,slot));
  const selected = $derived($selectedTimingSlot === slot);
  const preparation=$derived($slotPreparation[slot]);
  async function retry(){if(!preparation)return;try{await retrySlotPreparation(slot,preparation);}catch(error){slotPreparation.update(s=>({...s,[slot]:{...preparation,error:String(error)}}));}}
  const readyLabel=$derived(`${(status?.interpolationFactor??1)>1?`INTERPOLATED ${status?.interpolationFactor}×`:'REALTIME'} · ${status?.fps?.toFixed(0)} FPS`);
  function select() { selectRackSource(moduleId); }
</script>

<div class="timing-card" class:is-on-air={onAir} class:is-bypassed={!participating} style:--timing-accent={color} data-timing-slot={slot}>
  <div class="timing-card-header module-live-header" data-on-air={onAir} class:is-selected={onAir} style:--module-accent={color}>
    <button class="module-title" onclick={select} aria-label="Edit timing for source {number}" title={`S${number} · ${config.effect==='ramp'?'Speedramp':config.effect==='stutter'?'Stutter':config.effect==='timesampler'?'Timesampler':'Timing off'}${onAir?' · ON AIR':''}`} aria-pressed={$selectedTimingSlot===slot}><span class="source-number">S{number}</span><span class="effect-name">{config.effect==='ramp'?'SPEEDRAMP':config.effect==='stutter'?'STUTTER':config.effect==='timesampler'?'TIMESAMPLER':'PASS'}</span>{#if onAir}<span class="on-air-dot" aria-label="On air">●</span>{/if}</button>
    {#if config.effect==='ramp'}<button class="interpolation-toggle" disabled={$arrangementMode!=='live'||$timingSettings.gpuInterpolation===false} aria-label={`GPU interpolation for source ${number}`} aria-pressed={$timingSettings.gpuInterpolation!==false && $timingSettings.deckInterpolation?.[slot]!==false} title={$timingSettings.gpuInterpolation===false?'Enable INTERPOLATION in the TIMING header first.':'Turn GPU frame interpolation on or off for this Speedramp. Realtime uses the original clip.'} onclick={()=>timingSettings.update(s=>({...s,deckInterpolation:{...s.deckInterpolation,[slot]:s.deckInterpolation?.[slot]===false}}))}>GPU {$timingSettings.deckInterpolation?.[slot]===false||$timingSettings.gpuInterpolation===false?'OFF':'ON'}</button>{/if}
    {#if auditioning}
      <button class="timing-bypass timing-solo" aria-label={`Solo Timing source ${number}`} aria-pressed={$override?.slot === number}
        disabled={!!$draft || status?.state !== 'ready'} title={$override?.slot === number ? 'Resume the edit' : 'Audition this shot until you resume the edit'}
        onclick={select}>S</button>
    {:else}
    <button class="timing-bypass timing-solo" aria-label={`Solo Timing source ${number}`} aria-pressed={$timingSettings.soloSlot===slot} title="Solo this video. Other videos are excluded until solo is released." onclick={()=>{toggleTimingSolo(slot);cutImmediate(moduleId);}}>S</button><button class="timing-bypass timing-mute" aria-label={`Mute Timing source ${number}`} aria-pressed={config.enabled===false} title="Mute this video and exclude it from automatic cuts. Its curve is kept." onclick={()=>toggleTimingEnabled(slot)}>M</button>
    {/if}
  </div>
  <MediaPatchBay showMidiUi={false} {color} moduleId={slot} videoLayer={$videoLayers[slot]??null} clipStatus={status?.state==='ready'?'ready':status?.state==='error'?'error':$videoLayers[slot]?'loading':'idle'} clipError={status?.message} onSetVideo={(file)=>{if(file)onVideoUpload?.(file);else onClearVideo?.();}} onSetVideos={onVideosUpload}/>
  <div class="timing-preview">
    {#if $timingClipRestrictions[slot]}<div class="clip-restriction" role="alert">{$timingClipRestrictions[slot]}</div>{/if}
    {#if !participating}<div class="bypassed-preview" aria-label={`Source ${number} muted`}>{config.enabled===false?'MUTED':'SOLO EXCLUDED'}</div>{:else}<WebGpuCanvas id={slot} {moduleId} color={parseAccentColor(color)} class="absolute inset-0 w-full h-full" />{/if}
    {#if preparation && preparation.state!=='realtime'}
      <div class="clip-preparation worker-preparation" role="status">
        {#if preparation.state==='working'}<span class="preparation-spinner" aria-hidden="true"></span>{/if}
        <span>{preparation.state==='failed'?'PROCESSING FAILED':preparation.stage.replaceAll('-',' ').toUpperCase()}</span>
        {#if preparation.state==='failed'}<small>{preparation.error}</small><button onclick={retry}>RETRY GPU PROCESSING</button>
        {:else if preparation.total>0}<progress value={preparation.completed} max={preparation.total} aria-label="GPU preparation progress"></progress><small>{preparation.completed} / {preparation.total}</small>{/if}
      </div>
    {:else if (config.effect==='ramp'||config.effect==='timesampler') && $videoLayers[slot] && status?.state!=='ready' && status?.state!=='error' && !$timingClipRestrictions[slot]}
      <div class="clip-preparation" aria-label={`Preparing source ${number} frames`} title={config.effect==='ramp'?'Loading 96 FPS prepared Speedramp frames into the GPU cache':'Loading original source frames into the GPU cache'}>
        <span class="preparation-spinner" aria-hidden="true"></span>
        <span role="status">{status?.state==='loading'?'LOADING':'QUEUED'}</span>
        {#if status?.total>0}
          <progress value={status.frames} max={status.total} aria-label={`Source ${number} preparation progress`}></progress>
          <small>{Math.min(100,Math.round(status.frames/status.total*100))}%</small>
        {/if}
      </div>
    {/if}
    <button class="preview-select" onclick={select} aria-label="Select source {number} preview" aria-pressed={selected}></button>
    <div class="preview-badge">
      <ScreenBadge color={status?.state === 'error' ? '#e49879' : color} text={!$videoLayers[slot] ? 'LOAD A CLIP' : status?.state === 'ready' ? readyLabel : status?.state === 'loading' ? `LOADING ${status.frames} / ${status.total}` : status?.state === 'error' ? status.requiredBytes ? 'CAPACITY LIMIT · SEE TIMING PANEL' : 'LOAD FAILED · SELECT TO REVIEW' : 'QUEUED'}/>
    </div>
  </div>
</div>

<style>
  .timing-bypass{display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:18px;background:#191b1d;border:1px solid var(--control-hairline);border-radius:var(--control-radius);color:#9da8ad;font:9px var(--font-ui);cursor:pointer}.timing-bypass[aria-pressed="true"]{background:#452728;border-color:transparent;color:#ffaaaa}.bypassed-preview{position:absolute;inset:0;display:grid;place-items:center;background:#050607;color:#747a80;font:10px var(--font-ui)}.timing-card.is-bypassed .module-title{opacity:.5}.timing-solo[aria-pressed="true"]{background:#44381f;border-color:transparent;color:#f5da83}

  .interpolation-toggle{display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;min-height:18px;border:0;border-radius:var(--control-radius);background:#1a1d21;color:#98a7af;font:500 8px/1 var(--font-ui);padding:0 4px;cursor:pointer}
  .interpolation-toggle[aria-pressed=true]{background:var(--control-selected);color:var(--control-selected-ink);box-shadow:var(--control-selected-shadow)}
  .clip-preparation.worker-preparation{z-index:4;pointer-events:auto;padding:10px;text-align:center}.worker-preparation button{background:#253331;color:#a6c9bf;border:0;padding:7px;font:8px var(--font-ui)}
  .clip-preparation progress{appearance:none;-webkit-appearance:none;border:0;outline:0;border-radius:0;background:#17332f;overflow:hidden}
  .clip-preparation progress::-webkit-progress-bar{background:#17332f;border:0;border-radius:0}
  .clip-preparation progress::-webkit-progress-value{background:#14b8a6;border:0;border-radius:0}
  .clip-preparation progress::-moz-progress-bar{background:#14b8a6;border:0;border-radius:0}
  .clip-preparation{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;background:#0b0e11c9;color:#b5c8cc;font:9px var(--font-ui);letter-spacing:.09em;pointer-events:none}.clip-preparation small{font:8px var(--font-mono);color:#8b9ba4}.clip-preparation progress{width:45%;height:3px;accent-color:#14b8a6}.preparation-spinner{width:14px;height:14px;border:1px solid #46565d;border-top-color:#14b8a6;border-radius:50%;animation:preparation-spin 1s linear infinite}@keyframes preparation-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.preparation-spinner{animation:none}}
  .timing-card.is-on-air .source-number{color:#d6fdf0}
  .clip-restriction{position:absolute;inset:0;z-index:2;display:grid;place-content:center;padding:10px;background:#101214e8;color:#e4bca3;font:10px/1.5 var(--font-ui);pointer-events:none}
  .timing-card-header.is-selected{background:color-mix(in srgb,var(--timing-accent) 17%,#161a1e);box-shadow:var(--control-selected-shadow)}
  .clip-preparation{overflow:auto;max-width:100%;overflow-wrap:anywhere}.clip-preparation>span,.clip-preparation>small{max-width:100%}.clip-preparation:not(.worker-preparation){gap:4px;font-size:8px}.clip-preparation:not(.worker-preparation) .preparation-spinner{width:10px;height:10px}
  .source-number{flex-shrink:0;color:var(--timing-accent);font:9px var(--font-mono)}
  .effect-name{overflow:hidden;text-overflow:ellipsis;font-size:9px;color:var(--timing-accent)}
  .on-air-dot{flex-shrink:0;color:#5fe8a7;font-size:7px}
  .module-title{display:flex;align-items:center;gap:6px;overflow:hidden;min-height:24px}
  .timing-card{background:#131416;border-right:1px solid #0d0e0f;position:relative;min-width:0}
  .module-title{font-family:var(--font-ui);font-size:10px;font-weight:500;letter-spacing:.14em;text-transform:uppercase;color:var(--timing-accent);flex:1;min-width:0;margin-left:3px;background:none;border:0;text-align:left;padding:0;cursor:pointer}.timing-card-header{display:flex;align-items:center;gap:3px;height:26px;width:100%;padding:0 5px;color:var(--timing-accent);font-family:var(--font-ui);font-size:9px;letter-spacing:.1em;text-align:left;cursor:pointer}
  .timing-preview{position:relative;width:100%;aspect-ratio:16/9;background:#090b0c}.preview-select{position:absolute;inset:0;background:transparent;border:0;cursor:pointer}.preview-select:focus-visible{outline:1px solid var(--timing-accent);outline-offset:-2px}.preview-badge{pointer-events:none}
</style>
