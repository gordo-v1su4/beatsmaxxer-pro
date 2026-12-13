<script lang="ts">
  import { onMount } from 'svelte';
  import { LIGHT_TARGETS, defaultLightTarget } from '$lib/connections/sentinelEvents';
  import {
    canSendSentinel, enableSentinel, mapSentinelInputs, monitorSentinel, sentinelChannels,
    sentinelInputs, sentinelOutput, sentinelSettings, sentinelStatus, sentinelTargets,
    type SentinelOutput,
  } from '$lib/connections/sentinel';
  import type { TimingEvent } from '$lib/runtime/timing/triggers';

  let { open, onOutput }: {
    open: boolean;
    onOutput: (state: SentinelOutput) => void;
  } = $props();

  const desktop = canSendSentinel();
  const lanes = [1, 2, 3, 4, 5, 6];
  const controls = [
    { key: 'threshold', label: 'Min. velocity', aria: 'minimum velocity', min: 0, max: 1, step: 0.05 },
    { key: 'gapMs', label: 'Min. gap', aria: 'minimum gap', min: 20, max: 1000, step: 10 },
    { key: 'decayMs', label: 'Fade', aria: 'fade', min: 30, max: 2000, step: 10 },
  ] as const;
  const sources = $derived($sentinelInputs.map(name =>
    $sentinelChannels.find(channel => channel.name === name)));
  const missing = $derived($sentinelInputs.some((name, i) => name && !sources[i]));
  const status = $derived(!desktop ? 'Web preview'
    : $sentinelOutput === 'error' ? 'Send failed'
    : $sentinelOutput === 'sending' ? 'Sending OSC'
    : $sentinelOutput === 'starting' ? 'Starting OSC' : 'Preview');

  onMount(() => {
    const unsubscribe = sentinelOutput.subscribe(onOutput);
    return () => {
      unsubscribe();
      enableSentinel(false);
    };
  });

  function route(index: number, group: number) {
    sentinelTargets.update(targets => targets.map((target, i) => i === index ? group : target));
  }

  function source(index: number, name: string) {
    sentinelInputs.update(inputs => inputs.map((value, i) => i === index ? name : value));
    route(index, defaultLightTarget(name));
  }

  function commitSetting(input: HTMLInputElement, key: keyof typeof $sentinelSettings) {
    if (input.value && input.validity.valid) {
      sentinelSettings.update(settings => ({ ...settings, [key]: input.valueAsNumber }));
    } else {
      input.value = String($sentinelSettings[key]);
    }
  }

  // One short SVG path per lane instead of a DOM node for every note on every frame.
  function preview(events: readonly TimingEvent[] | undefined, position: number) {
    if (!events?.length) return '';
    const start = position - 2;
    let low = 0, high = events.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (events[middle].time < start) low = middle + 1;
      else high = middle;
    }
    let path = '';
    for (let i = low; i < Math.min(events.length, low + 180); i++) {
      const note = events[i];
      if (note.time > position + 6) break;
      const x = Math.round((note.time - start) * 20);
      const height = Math.max(2, Math.round(note.strength * 19));
      path += `M${x} 21v-${height}`;
    }
    return path;
  }
</script>

{#if open}
  <section aria-label="Sentinel music connection" {@attach monitorSentinel}>
    <div class="output">
      <strong role="status" class={{ failed: $sentinelStatus.error }}>{status}</strong>
      {#if desktop}
        <span>{$sentinelStatus.enabled ? `${$sentinelStatus.packets} packets · Check reception in Sentinel` : 'Local OSC output is off'}</span>
        <button
          type="button"
          class={['connect', { active: $sentinelStatus.enabled }]}
          onclick={() => enableSentinel(!$sentinelStatus.enabled)}
        >{$sentinelStatus.enabled ? 'Disconnect' : 'Connect OSC'}</button>
      {:else}
        <span>OSC output requires the desktop app.</span>
      {/if}
    </div>
    {#if $sentinelStatus.error}
      <p class="failed" role="alert">{$sentinelStatus.message} · Use Connect OSC to retry.</p>
    {/if}

    {#if !$sentinelChannels.length}
      <p class="empty">
        No MIDI parts loaded. Open a workflow with MIDI, or turn off <b>Auto Edit</b> in
        <b>Timing</b> and choose <b>Import MIDI / Data</b>.
      </p>
    {:else}
      <div class="readout">
        <span>{$sentinelStatus.bpm.toFixed(1)} BPM</span>
        <span>{$sentinelStatus.position.toFixed(2)} s</span>
        <span class="playhead">Gold line = now</span>
        <button
          type="button"
          title="Use the first six imported parts and their default light groups"
          onclick={mapSentinelInputs}
        >Auto-map</button>
      </div>
      {#if missing}
        <p role="status">Some saved parts are unavailable. Choose new inputs or use Auto-map.</p>
      {/if}
      <div class="routes">
        <div class="lane headings" aria-hidden="true">
          <span>#</span><span>MIDI part</span><span>Activity</span><span>Hits</span><span>Light group</span>
        </div>
        {#each lanes as lane (lane)}
          {@const i = lane - 1}
          {@const name = $sentinelInputs[i]}
          {@const channel = sources[i]}
          {@const level = $sentinelStatus.levels[i] ?? 0}
          <div class={['lane', { hit: level > 0.1 }]}>
            <span class="number">{lane.toString().padStart(2, '0')}</span>
            <select
              aria-label={`MIDI input ${lane} source`}
              title={channel ? `${name} · ${channel.events.length} notes` : 'Choose a MIDI part'}
              class={{ missing: name && !channel }}
              value={name}
              onchange={event => source(i, event.currentTarget.value)}
            >
              <option value="">Unassigned</option>
              {#if name && !channel}<option value={name}>{name} · unavailable</option>{/if}
              {#each $sentinelChannels as part (part)}
                <option value={part.name}>{part.name}</option>
              {/each}
            </select>
            <div class="signal">
              <svg viewBox="0 0 160 22" preserveAspectRatio="none" role="img"
                aria-label={`MIDI input ${lane} · ${channel?.events.length ?? 0} notes · two seconds before to six seconds after the playhead`}>
                <path d={preview(channel?.events, $sentinelStatus.position)} stroke="currentColor" stroke-width="2" />
                <line x1="40" x2="40" y1="0" y2="22" stroke="#f6d583" stroke-width="2" />
              </svg>
              <meter aria-label={`MIDI input ${lane} activity`} min="0" max="1" value={level}></meter>
            </div>
            <span class="hits" title={`${channel?.events.length ?? 0} notes`}>{$sentinelStatus.counts[i] ?? 0}</span>
            <select
              aria-label={`MIDI input ${lane} light group`}
              title={LIGHT_TARGETS[$sentinelTargets[i]]}
              disabled={!channel}
              value={$sentinelTargets[i]}
              onchange={event => route(i, Number(event.currentTarget.value))}
            >
              {#each LIGHT_TARGETS as target, group (target)}
                <option value={group}>{target}</option>
              {/each}
            </select>
          </div>
        {/each}
      </div>
    {/if}

    <footer>
      {#each controls as control (control.key)}
        <label>
          {control.label}
          <input
            aria-label={`Sentinel ${control.aria}`}
            type="number" min={control.min} max={control.max} step={control.step}
            value={$sentinelSettings[control.key]}
            onchange={event => commitSetting(event.currentTarget, control.key)}
          />
          {#if control.key !== 'threshold'}ms{/if}
        </label>
      {/each}
    </footer>
  </section>
{/if}

<style>
  section {
    color: var(--ink-dim);
    font: 11px/1.4 var(--font-ui);
  }

  .output, .readout, footer, label {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .output, .empty {
    margin-top: 7px;
    padding: 8px;
    border: 1px solid var(--edge-soft);
    border-radius: var(--control-radius);
    background: var(--surface-sunken);
  }

  .output strong {
    color: var(--focus-ring);
    font-weight: 600;
    white-space: nowrap;
  }

  .readout {
    margin: 8px 0;
    font: 10px var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .readout span:first-child { color: var(--ink); }
  .playhead { color: #e1c683; font: 11px var(--font-ui); }
  p { margin: 6px 0; overflow-wrap: anywhere; }
  .empty { font-size: 12px; line-height: 1.55; }
  b { color: var(--ink); font-weight: 600; }
  .output strong.failed, .failed, .missing { color: #ffb49e; }

  button, input, select {
    min-width: 0;
    height: 25px;
    border: 1px solid var(--control-hairline);
    border-radius: var(--control-radius);
    color: var(--ink);
    font: 11px var(--font-ui);
  }

  button {
    margin-left: auto;
    background: var(--control-face);
    box-shadow: var(--control-shadow);
    padding-inline: 9px;
    white-space: nowrap;
  }

  button:hover, select:not(:disabled):hover { background: var(--control-face-hover); }
  .connect { color: var(--control-selected-ink); background: var(--control-selected); border-color: transparent; }
  .connect.active { color: #ffb49e; background: #462d27; border-color: transparent; }
  :is(input, select):focus-visible { outline: 1px solid var(--focus-ring); outline-offset: 1px; }

  .lane {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr) minmax(0, 1fr) 38px minmax(0, 1.34fr);
    align-items: center;
    gap: 6px;
    padding: 4px 0;
    border-bottom: 1px solid var(--edge-soft);
  }

  .headings {
    color: #abb5bf;
    font: 600 9px var(--font-ui);
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .number, .hits {
    font: 10px var(--font-mono);
    font-variant-numeric: tabular-nums;
  }

  .hit .number, .hit .hits { color: var(--focus-ring); }
  .hit .signal { color: #87fde6; }

  select {
    width: 100%;
    padding: 3px 5px;
    align-items: center;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    background: var(--surface-panel);
    cursor: pointer;
  }

  select:disabled { color: var(--ink-dim); cursor: default; }
  .signal { background: var(--surface-sunken); color: #52aa9e; min-width: 0; }
  .signal svg, meter { display: block; width: 100%; height: 22px; }
  meter { height: 3px; border: 0; accent-color: var(--focus-ring); }
  meter::-webkit-meter-bar { background: var(--edge-lit); border: none; border-radius: 0; }
  meter::-webkit-meter-optimum-value { background: var(--focus-ring); }

  footer { justify-content: space-between; flex-wrap: wrap; margin-top: 10px; }
  label { gap: 5px; }
  input {
    width: 60px;
    padding-inline: 4px;
    color-scheme: dark;
    background: var(--surface-sunken);
    font: 11px var(--font-mono);
    text-align: right;
  }
</style>
