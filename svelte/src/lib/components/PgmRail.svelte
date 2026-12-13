<script lang="ts">
  import { RACK_SLOTS_PER_ROW } from '$lib/modules/rackSlots';
  import type { ModuleDefinition } from '$lib/modules/catalog';
  import { canSelectRackSource, selectRackSource } from '$lib/runtime/pgm/selection';
  import {
    pgmSource,
    queuedPgmSource,
    intervalBeats,
    feel,
    formatQuantizeLabel,
    PGM_INTERVALS,
    type PgmFeel
  } from '$lib/stores/pgm';
  import { pgmRailOpen, playbackWorkspace, viewMode } from '$lib/stores/rackUi';
  import { activeEdit, programDisplay } from '$lib/studio/programDisplay';
  import { draft, override } from '$lib/studio/session';
  import { currentRackSlotForModule, rackBottom, rackTop, videoLayers, bypassed } from '$lib/stores/rack';
  import { timingStatus, timingSettings, effectiveClipTiming, timingPgmFollowsTriggers, timingSlotEnabled, railRandomActive, toggleRailRandom } from '$lib/stores/timing';
  import { timingEffectAccent } from './timing/presentation';
  import { arrangementMode } from '$lib/arrangement/transportMode';
  import PgmMidiLane from './PgmMidiLane.svelte';
  import RampReadiness from './timing/RampReadiness.svelte';
  import { pgmDigit, pgmSlotNumber } from '$lib/runtime/pgm/keyboard';
  import { ChevronLeft, ChevronRight } from '@lucide/svelte';

  interface Props {
    modules: ModuleDefinition[];
  }

  let { modules }: Props = $props();

  const active = $derived(modules.find((m) => m.id === $pgmSource) ?? modules[0]);
  const eventDrivenPerform=$derived($playbackWorkspace==='perform'&&$timingSettings.performCutSource!=='beat');
  const quantizeLabel = $derived(formatQuantizeLabel($intervalBeats, eventDrivenPerform?0:$feel));
  const playableTimingSlots = $derived(modules.flatMap(module => {
    const slot = currentRackSlotForModule(module.id, $rackTop, $rackBottom);
    return slot && $videoLayers[slot] && $timingStatus[slot]?.state === 'ready' ? [slot] : [];
  }));
  const triggerDriven = $derived($playbackWorkspace==='timing' && timingPgmFollowsTriggers($timingSettings,playableTimingSlots));
  function moduleColor(mod: ModuleDefinition | undefined) {
    if (!mod) return '#556070';
    const slot = currentRackSlotForModule(mod.id, $rackTop, $rackBottom);
    return $viewMode === 'timing' && slot ? timingEffectAccent(effectiveClipTiming($timingSettings,slot).effect) : mod.accentColor;
  }
  const activeColor = $derived(moduleColor(active));
  const editShots = $derived($activeEdit ? new Map($activeEdit.shots.map(shot => [shot.slot, shot])) : null);
  const cutHint = $derived(
    triggerDriven ? 'PGM FOLLOWS TIMING TRIGGERS'
      : eventDrivenPerform ? '1 BT MIN · FINISH FX'
      : $playbackWorkspace === 'perform' && !$timingSettings.performEveryStep ? `${quantizeLabel} · FINISH FX`
      : $playbackWorkspace === 'perform' && $timingSettings.performSkipPercent ? `${quantizeLabel} · ${100 - $timingSettings.performSkipPercent}% CHANGE`
      : `CUTS ON NEXT ${quantizeLabel}`
  );

  const handleSelect = selectRackSource;
  function available(id:string) {
    const slot=currentRackSlotForModule(id,$rackTop,$rackBottom);
    if (editShots && ($draft || !slot || !editShots.has(pgmSlotNumber(slot)))) return false;
    return canSelectRackSource({
      slot,
      hasVideo: !!(slot && $videoLayers[slot]),
      timing: $playbackWorkspace === 'timing',
      bypassed: !!$bypassed[id],
      timingBypassed:$playbackWorkspace==='timing'&&!!slot&&!timingSlotEnabled($timingSettings,slot),
    });
  }
  function keySelect(e:KeyboardEvent) {
    // Digits cut PGM in ARRANGE too, so a REC take can be played from the keyboard.
    const editable=e.composedPath().some(n=>n instanceof HTMLElement && (n.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(n.tagName) || n.getAttribute('role')==='textbox'));
    const digit=pgmDigit(e,editable);if(digit===null)return;
    const id=digit<RACK_SLOTS_PER_ROW?$rackTop[digit]:$rackBottom[digit-RACK_SLOTS_PER_ROW];
    if(!id||!available(id))return;e.preventDefault();handleSelect(id);
  }
</script>

<svelte:window onkeydown={keySelect}/>

<style>
  .pgm-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px 8px 8px;
    overflow: hidden;
    min-height: 0;
  }
  .cut-controls, .edit-status {
    flex-shrink: 0;
    display: grid;
    gap: 4px;
    text-align: center;
  }
  .cut-controls {
    grid-template-columns: 52px minmax(0, 1fr);
    align-items: center;
    row-gap: 5px;
    column-gap: 6px;
  }
  .cut-row, .cut-controls :global(.pgm-midi-input) { grid-column: 1 / -1; }
  .cut-row {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    gap: 3px;
  }
  .rail-key, .cut-controls :global(.pgm-midi-input button) {
    display: flex;
    justify-content: center;
    align-items: center;
    min-width: 0;
    height: 21px;
    padding: 0 4px;
    white-space: nowrap;
    text-align: center;
    font: 500 9px/1 var(--font-ui);
    letter-spacing: .04em;
    border: 0;
    border-radius: var(--control-radius);
    background: #191c1f;
    color: #abb5bf;
  }
  .rail-key:hover:not(:disabled, [aria-pressed='true']), .cut-controls :global(.pgm-midi-input button:hover) {
    background: #242a2e;
    color: var(--ink);
  }
  .rail-key[aria-pressed='true'], .edit-status button {
    background: color-mix(in srgb, var(--key-accent, #70dfcb) 14%, var(--control-selected));
    color: color-mix(in srgb, var(--key-accent, #70dfcb) 55%, white);
    box-shadow: var(--control-selected-shadow);
  }
  .rail-key:disabled { color: #6e7783; cursor: default; }
  .random { width: 100%; }
  .cut-hint { text-align: left; text-wrap: balance; }
  .random[aria-pressed='true'] { background: #49272b; color: #ff999f; }
  .cut-hint {
    font: 500 8px/1.3 var(--font-ui);
    letter-spacing: .07em;
    color: var(--ink-dim);
  }
  .edit-status { padding-bottom: 3px; }
  .edit-status header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    font: 600 9px/1.25 var(--font-ui);
    letter-spacing: .07em;
    color: var(--control-selected-ink);
  }
  .edit-status header span { font: 500 9px/1 var(--font-ui); font-variant-numeric: tabular-nums; color: #b6c5d1; }
  .edit-status header.audition { color: #f2c177; }
  .edit-status p {
    margin: 0;
    text-align: left;
    color: #a7b5c2;
    font: 500 10px/1.35 var(--font-ui);
  }
  .pgm-slot {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    min-height: 22px;
    max-height: 34px;
    flex: 1 0 22px;
    padding: 0 6px;
    background: #191c1f;
    border: 0;
    border-radius: var(--control-radius);
    box-shadow: none;
    transition: background var(--dur-control) var(--ease-out);
  }
  .pgm-slot:hover:not(:disabled) { background: #24282d; }
  .pgm-slot:focus-visible { outline-offset: -2px; }
  .slot-number {
    flex: 0 0 16px;
    display: grid;
    place-items: center;
    height: 16px;
    border-radius: var(--control-radius);
    font: 500 9px/1 var(--font-ui);
    font-variant-numeric: tabular-nums;
    color: #abb8c3;
    background: #23282c;
  }
  .slot-name {
    font: 500 10px/1 var(--font-ui);
    color: #aab4c0;
    letter-spacing: .06em;
    text-transform: uppercase;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .pgm-slot:disabled:not(.is-active) { opacity: .56; cursor: default; }
  .pgm-slot.is-active, .pgm-slot.is-active:hover:not(:disabled) {
    background: color-mix(in srgb, var(--slot-accent) 18%, #171a1c);
    box-shadow: var(--control-selected-shadow);
  }
  .pgm-slot:is(.is-active, .queue-blink) .slot-number {
    color: #0a0b0c;
    background: color-mix(in srgb, var(--slot-accent) 82%, white);
  }
  .pgm-slot:is(.is-active, .queue-blink) .slot-name {
    color: color-mix(in srgb, var(--slot-accent) 70%, white);
  }
  .pgm-slots.timing-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:24px;align-content:start;gap:4px}
  .pgm-slots.timing-grid .pgm-slot{min-width:0;height:24px;min-height:24px;max-height:24px;padding-inline:4px;gap:3px}
  .pgm-slots.timing-grid .pgm-slot > :global(.readiness){margin-left:auto}
  .pgm-slots.timing-grid.shot-grid{container-type:size;grid-auto-rows:22px;gap:3px}
  .pgm-slots.timing-grid.shot-grid .pgm-slot{height:22px;min-height:22px;max-height:22px}
  @container (min-height: 297px){
    .pgm-slots.timing-grid.shot-grid .pgm-slot{grid-column:1/-1;gap:6px;padding-inline:7px}
  }
  .pgm-collapsed{flex-direction:column;gap:10px!important;padding-bottom:12px!important}
  @keyframes pgmQueueBlink {
    0%,
    100% {
      filter: brightness(1);
    }
    50% {
      filter: brightness(1.9);
    }
  }
  .queue-blink {
    animation: pgmQueueBlink 0.55s ease-in-out infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .queue-blink { animation: none; }
    .pgm-slot { transition: none; }
  }
</style>

<aside
  class="pgm-rail"
  data-bmx-pgm-rail
  style="flex-shrink:0;display:flex;flex-direction:column;background:linear-gradient(180deg,#111214,#0d0e10);border-right:1px solid #0d0e0f;overflow:hidden;transition:width 0.2s ease;width:{$pgmRailOpen
    ? 'var(--pgm-rail-width)'
    : 'var(--pgm-rail-collapsed)'}"
>
  <button
    type="button"
    onclick={() => pgmRailOpen.update((v) => !v)}
    disabled={$viewMode === 'perform'}
    aria-label={$pgmRailOpen?'PGM SOURCE':'Open PGM rail'}
    class:pgm-collapsed={!$pgmRailOpen}
    title={$activeEdit ? 'Audition a shot without changing the edit' : 'PGM source — arm channels for beat-quantized cuts'}
    style="display:flex;align-items:center;justify-content:{$pgmRailOpen ? 'space-between' : 'center'};gap:4px;border:none;border-bottom:1px solid rgb(0 0 0 / 36%);background:linear-gradient(180deg,#141618,#0f1012);padding:{$pgmRailOpen
      ? '6px 8px'
      : '8px 2px'};cursor:pointer;color:#4a5260;font-family:var(--font-ui);font-size:8px;font-weight:500;letter-spacing:0.14em"
  >
    {#if $pgmRailOpen}
      <span style="color:#a9b6c1;font-size:9px">PGM SOURCE</span>
      {#if $viewMode !== 'perform'}<ChevronLeft size={12} />{/if}
    {:else}
      <ChevronRight size={12} />
      <span style="writing-mode:vertical-rl;font-size:8px;font-weight:500;letter-spacing:.2em">PGM</span>
    {/if}
  </button>

  {#if $pgmRailOpen}
    <div class="pgm-body">
      {#if $activeEdit}
        <div class="edit-status">
          <header class={{ audition: !!$override }}>
            {$override ? 'LIVE AUDITION' : $draft ? 'EDIT PREVIEW' : 'TIMING EDIT'}
            {#if $override}
              <span>S{$override.slot}</span>
            {:else if $programDisplay}
              <div>CUT <span>{$programDisplay.cut} / {$activeEdit.cues.length}</span></div>
            {/if}
          </header>
          {#if $override}
            <button class="rail-key" type="button" onclick={() => override.set(null)}
              title="Release the temporary shot and follow the song at its current position">RETURN TO EDIT</button>
          {:else if $draft}
            <p>Apply or cancel the draft to audition clips.</p>
          {:else}
            <p>Choose a clip to audition it. Press it again to return to the edit.</p>
          {/if}
        </div>
      {:else}
        <div class="cut-controls" style:--key-accent={activeColor}>
          <button type="button" class="rail-key random" disabled={triggerDriven}
            aria-pressed={$railRandomActive && !triggerDriven}
            title={triggerDriven ? 'PGM follows the Timing trigger source below. Choose PGM SOURCE there to use these controls.'
              : eventDrivenPerform ? 'Switch at selected musical accents after the current effect finishes'
              : `Auto-switch to a random channel on the next ${quantizeLabel} boundary`}
            onclick={toggleRailRandom}>RAND</button>
          <span class="cut-hint">{cutHint}</span>
          {#if eventDrivenPerform}
            <div class="cut-row" role="group" aria-label="Global automatic cut trigger interval">
              {#each [1, 2] as every (every)}
                <button type="button" class="rail-key"
                  aria-label={every === 1 ? 'Every trigger' : 'Every other trigger (2)'}
                  aria-pressed={($timingSettings.performCutEveryTriggers ?? 1) === every}
                  disabled={$arrangementMode === 'play'}
                  title="Counts eligible accents from song start. Automatic cuts wait at least one beat and let the current effect finish."
                  onclick={() => timingSettings.update(s => ({ ...s, performCutEveryTriggers: every === 2 ? 2 : 1 }))}
                >EVERY {every}</button>
              {/each}
            </div>
            {#if ($timingSettings.performCutSource ?? 'midi') === 'midi'}<PgmMidiLane />{/if}
          {:else}
            <div class="cut-row" role="group" aria-label="Cut interval">
              {#each PGM_INTERVALS as option (option.label)}
                <button type="button" class="rail-key" disabled={triggerDriven}
                  aria-pressed={$intervalBeats === option.beats && !triggerDriven}
                  onclick={() => intervalBeats.set(option.beats)}>{option.label}</button>
              {/each}
            </div>
            <div class="cut-row" role="group" aria-label="Cut groove">
              {#each [{ label: 'STR8', value: 0 as PgmFeel }, { label: 'SWNG', value: 1 as PgmFeel }, { label: 'DOT', value: 2 as PgmFeel }] as opt (opt.label)}
                <button type="button" class="rail-key" disabled={triggerDriven}
                  aria-pressed={$feel === opt.value && !triggerDriven}
                  onclick={() => feel.set(opt.value)}>{opt.label}</button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}

      <div class="pgm-slots mt-0.5 min-h-0 flex-1 overflow-y-auto" class:timing-grid={$viewMode==='timing'} class:shot-grid={!!$activeEdit} class:flex={$viewMode!=='timing'} class:flex-col={$viewMode!=='timing'} class:gap-1={$viewMode!=='timing'}>
        {#each modules as mod (mod.id)}
          {@const slot = currentRackSlotForModule(mod.id, $rackTop, $rackBottom) ?? 'top-0'}
          {@const number = pgmSlotNumber(slot)}
          {@const shot = editShots?.get(number)}
          {@const isActive = $pgmSource === mod.id}
          {@const isQueued = !$activeEdit && $queuedPgmSource === mod.id}
          {@const name = $activeEdit ? shot?.name || $videoLayers[slot]?.name || 'Empty clip' : $viewMode === 'timing' ? `S${number}` : mod.name}
          {@const key = number === 10 ? '−' : number === 11 ? '=' : number}
          <button
            type="button"
            aria-label="PGM source {number}: {name}"
            aria-pressed={$activeEdit ? $override?.slot === number : undefined}
            title={$activeEdit && $draft ? 'Apply or cancel the draft to audition clips.'
              : $activeEdit ? `${$override?.slot === number ? 'Return to edit' : 'Audition'} · S${number} · ${name} · Key ${key}`
              : $viewMode === 'timing' ? `S${number} · ${$videoLayers[slot]?.name ?? 'Empty clip'} · Key ${key}` : mod.name}
            disabled={!available(mod.id)}
            class="pgm-slot"
            class:is-active={isActive}
            class:queue-blink={isQueued}
            style:--slot-accent={shot?.color ?? moduleColor(mod)}
            onclick={() => handleSelect(mod.id)}
          >
            <span class="slot-number">{number}</span>
            <span class="slot-name">{name}</span>
            {#if $viewMode === 'timing' && !$activeEdit}<RampReadiness status={$timingStatus[slot]} />{/if}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</aside>
