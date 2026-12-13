<script lang="ts">
  /**
   * ARRANGE's program monitor and cut pads.
   *
   * ARRANGE replaces the rack, so without this there was no picture at all
   * while the arrangement played, and nowhere to cut from while REC ran: you
   * had to perform in another tab and could not watch the take land. Like
   * Ableton's Arrangement Record, you hit REC here, cut on the pads (or the
   * digit keys) and watch each cut paint into its lane as the song plays.
   *
   * The monitor mirrors PGM's finished frame (WebGpuEngine PGM_MONITOR_ID); it
   * does not render the effect a second time.
   */
  import WebGpuCanvas from '$lib/components/WebGpuCanvas.svelte';
  import { PGM_MONITOR_ID } from '$lib/rendering/webgpu/WebGpuEngine';
  import { getModuleDef } from '$lib/modules/catalog';
  import { MAX_RACK_SLOTS_PER_ROW, bypassed, rackBottom, rackTop, videoLayers } from '$lib/stores/rack';
  import { playbackWorkspace } from '$lib/stores/rackUi';
  import { autoEditOpen, draft, score, override } from '$lib/studio/session';
  import { shotPosters } from '$lib/studio/shotPosters';
  import { timingSettings, timingStatus, effectiveClipTiming } from '$lib/stores/timing';
  import { timingEffectAccent } from '$lib/components/timing/presentation';
  import { pgmSource, queuedPgmSource } from '$lib/stores/pgm';
  import { moduleForSlotIndex } from '$lib/stores/arrangement';
  import { selectRackSource } from '$lib/runtime/pgm/selection';
  import { arrangementMode, arrangementOverridden } from '$lib/arrangement/transportMode';

  const activeEdit = $derived($autoEditOpen && $playbackWorkspace === 'timing' && $score ? $draft ?? $score : null);
  const slots = $derived(
    Array.from({ length: $rackTop.length + $rackBottom.length }, (_, index) => {
      const moduleId = moduleForSlotIndex($rackTop, $rackBottom, index);
      const slotId = index < MAX_RACK_SLOTS_PER_ROW ? `top-${index}` : `bottom-${index - MAX_RACK_SLOTS_PER_ROW}`;
      const def = moduleId ? getModuleDef(moduleId) : undefined;
      // From TIMING, a slot identifies its deck and assigned retiming effect.
      if ($playbackWorkspace === 'timing') {
        const effect = effectiveClipTiming($timingSettings,slotId).effect;
        const shot = activeEdit?.shots.find(shot => shot.slot === index);
        if (shot) return {
          index, moduleId, name: 'S'+index+' '+shot.name, effectName: shot.name,
          accent: shot.color, ready: !!moduleId && !$draft && $timingStatus[slotId]?.state === 'ready'
        };
        return {
          index,
          moduleId,
          name: `S${index} ${effect === 'ramp' ? 'RAMP' : effect === 'stutter' ? 'STUT' : effect === 'timesampler' ? 'SMPLR' : 'OFF'}`,
          effectName: effect === 'ramp' ? 'RAMP' : effect === 'stutter' ? 'STUT' : effect === 'timesampler' ? 'SMPLR' : 'OFF',
          accent: timingEffectAccent(effect),
          ready: !!moduleId && $timingStatus[slotId]?.state === 'ready'
        };
      }
      return {
        index,
        moduleId,
        name: `S${index} ${def?.shortName ?? '—'}`,
        effectName: def?.shortName ?? '—',
        accent: def?.accentColor ?? '#64748b',
        ready: !!moduleId && !!$videoLayers[slotId] && !$bypassed[moduleId]
      };
    })
  );

  const live = $derived(getModuleDef($pgmSource));
  const liveSlot = $derived(slots.find((slot) => slot.moduleId === $pgmSource));
  const hint = $derived(
    activeEdit ? $draft ? 'Apply or cancel the draft to audition individual shots.'
      : $override ? 'Auditioning S'+$override.slot+' · Press the same pad to return to the edit.'
      : 'Press a pad to audition a shot. Press again to return to the edit.' :
    $arrangementMode === 'rec'
      ? 'REC — cut on the pads or keys 0-9; each cut paints into its lane'
      : $arrangementMode === 'play'
        ? $arrangementOverridden
          ? 'You have the program — BACK TO ARRANGEMENT hands it to the timeline'
          : 'PLAY — recorded cuts and section settings drive PGM'
        : 'Cut by hand; hit REC to write a take, or PLAY to replay it.'
  );
</script>

<div class="am" class:with-edit={!!activeEdit} data-mode={$arrangementMode}>
  <div class="am-screen">
    <WebGpuCanvas id={PGM_MONITOR_ID} />
    <span class="am-tag" style="--c:{liveSlot?.accent ?? live?.accentColor ?? '#38bdf8'}">PGM · {liveSlot?.name ?? live?.shortName ?? '—'}</span>
    {#if $arrangementMode === 'rec'}<span class="am-rec">● REC</span>{/if}
  </div>
  <div class="am-side">
    <div class="am-pads" role="group" aria-label="Cut PGM to a rack slot">
      {#each slots as slot (slot.index)}
        <button
          type="button"
          class="am-pad"
          style="--c:{slot.accent}"
          data-live={slot.moduleId != null && slot.moduleId === $pgmSource}
          data-queued={slot.moduleId != null && slot.moduleId === $queuedPgmSource}
          disabled={!slot.ready}
          onclick={() => slot.moduleId && selectRackSource(slot.moduleId)}
          title={activeEdit ? ($draft ? 'Draft preview' : $override?.slot===slot.index ? 'Return to edit' : 'Audition '+slot.name)
            : slot.ready ? 'Cut PGM to '+slot.name+(slot.index<10?' (key '+slot.index+')':'') : slot.name+' · No clip loaded'}
        >
          {#if activeEdit && $shotPosters[slot.index]}
            <img class="am-still" src={$shotPosters[slot.index] ?? ''} alt="" draggable="false" />
          {/if}
          <span class="am-key">S{slot.index}</span>
          <span class="am-name">{slot.effectName}</span>
        </button>
      {/each}
    </div>
    <p class="am-hint">{hint}</p>
  </div>
</div>

<style>
  .am {
    display: flex;
    gap: 10px;
    padding: 8px 10px;
    border-bottom: 1px solid #1a1d21;
    background: #0b0c0e;
    flex-shrink: 0;
  }
  .am-screen {
    position: relative;
    height: 150px;
    aspect-ratio: 16 / 9;
    flex-shrink: 0;
    border: 1px solid #1f2329;
    border-radius: 3px;
    overflow: hidden;
    background: #050607;
  }
  .am[data-mode='rec'] .am-screen {
    border-color: #ef444488;
    box-shadow: 0 0 0 1px #ef444433;
  }
  .am-tag {
    position: absolute;
    left: 6px;
    top: 5px;
    padding: 1px 5px;
    border-radius: 2px;
    background: #000a;
    color: var(--c);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }
  .am-rec {
    position: absolute;
    right: 6px;
    top: 5px;
    padding: 1px 5px;
    border-radius: 2px;
    background: #2a0e0ecc;
    color: #f87171;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.14em;
    animation: am-pulse 1.2s ease-in-out infinite;
  }
  @keyframes am-pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.5; }
  }
  .am-side {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .am-pads {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 120px));
    gap: 5px;
  }
  .am-pad {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 34px;
    padding: 0 8px;
    border: 0;
    border-radius: 3px;
    background: linear-gradient(180deg,#1e2124,#181a1c 55%,#141618);
    color: var(--c);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.08em;
    cursor: pointer;
  }
  .with-edit .am-pads {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
  .with-edit .am-pad {
    min-width: 0;
    height: 64px;
    padding: 4px 8px 4px 4px;
    gap: 8px;
    box-shadow: inset 0 0 0 1px #24282c;
    font-size: 11px;
    letter-spacing: .025em;
  }
  .am-still {
    width: min(42%, 98px);
    aspect-ratio: 16/9;
    object-fit: cover;
    opacity: .83;
    border-radius: 1px;
  }
  .with-edit .am-pad[data-live='true'] {
    box-shadow: inset 0 0 0 1px var(--c);
  }
  .am-pad:hover .am-still,.am-pad[data-live='true'] .am-still { opacity: 1; }
  .am-pad[data-live='true'] .am-key { background: var(--c); color: #101417; }
  .am-pad:hover:not(:disabled) {
    background: #171a1e;
    color: var(--c);
  }
  .am-pad[data-live='true'],.am-pad[data-live='true']:hover:not(:disabled) {
    background: linear-gradient(180deg,color-mix(in srgb,var(--c) 16%,#1e2124),color-mix(in srgb,var(--c) 8%,#141618));
    color: var(--c);
  }
  .am-pad[data-queued='true'] {
    background: color-mix(in srgb,var(--c) 18%,#111316);
    animation: am-pulse 0.6s ease-in-out infinite;
  }
  .am-pad:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .am-key {
    display: inline-grid;
    place-items: center;
    flex: 0 0 24px;
    height: 16px;
    border-radius: 2px;
    background: #1d2126;
    color: #8b95a1;
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 9px;
  }
  .am-name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .am-hint {
    margin: 0;
    color: #96a0ac;
    font-size: 10px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .am[data-mode='rec'] .am-hint {
    color: #f87171;
  }
</style>
