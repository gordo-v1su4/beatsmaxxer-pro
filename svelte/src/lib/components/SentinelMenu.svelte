<script lang="ts">
  import { AudioLines, ChevronDown, Radio, TriangleAlert, X } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { SentinelOutput } from '$lib/connections/sentinel';

  let { openId, onOpen }: {
    openId: string | null;
    onOpen: (id: string | null) => void;
  } = $props();

  const open = $derived(openId === 'sentinel');
  let root: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let dismiss: HTMLButtonElement;
  let Panel = $state.raw<typeof import('./SentinelConnection.svelte').default>();
  let loading = $state(false);
  let failed = $state(false);
  let output = $state<SentinelOutput>('off');
  const error = $derived(failed || output === 'error');
  const active = $derived(output === 'sending' || output === 'starting');
  const title = $derived(error ? 'Sentinel needs attention' : active
    ? 'Sentinel OSC output is on' : 'Preview MIDI and route Sentinel lighting');

  async function loadPanel() {
    if (Panel || loading) return;
    loading = true;
    failed = false;
    try {
      Panel = (await import('./SentinelConnection.svelte')).default;
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
  }

  function close() {
    onOpen(null);
    trigger.focus({ preventScroll: true });
  }

  async function toggle() {
    if (open) return close();
    onOpen('sentinel');
    void loadPanel();
    await tick();
    if (open) dismiss.focus({ preventScroll: true });
  }

  function outside(event: Event) {
    if (open && !event.composedPath().includes(root)) onOpen(null);
  }

  function escape(event: KeyboardEvent) {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    if (CSS.supports('selector(select:open)') && root.querySelector('select:open')) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    close();
  }
</script>

<svelte:window onpointerdown={outside} onfocusin={outside} onkeydowncapture={escape} />

<div class="sentinel-menu" bind:this={root}>
  <button
    type="button"
    class="trigger"
    data-output={output}
    data-error={error}
    bind:this={trigger}
    {title}
    aria-label="Sentinel"
    aria-describedby="sentinel-description"
    aria-haspopup="dialog"
    aria-controls="sentinel-panel"
    aria-expanded={open}
    onclick={toggle}
  >
    {#if error}<TriangleAlert size={12} />
    {:else if active}<Radio size={12} />
    {:else}<AudioLines size={12} />{/if}
    SENTINEL
    <ChevronDown size={10} />
  </button>
  <span id="sentinel-description" hidden>{title}</span>

  <!-- Keep the sender mounted across menu changes. Only the open panel observes the meters. -->
  <div class="panel" id="sentinel-panel" role="dialog" aria-labelledby="sentinel-heading" hidden={!open}>
    <header>
      <h2 id="sentinel-heading">Sentinel</h2>
      <span>MIDI ROUTING</span>
      <button type="button" bind:this={dismiss} aria-label="Close Sentinel" onclick={close}>
        <X size={14} />
      </button>
    </header>
    {#if Panel}
      <Panel {open} onOutput={(state) => (output = state)} />
    {:else if failed}
      <p role="alert">Couldn’t load Sentinel. <button type="button" onclick={loadPanel}>Retry</button></p>
    {:else if open}
      <p role="status">Loading MIDI routes…</p>
    {/if}
  </div>
</div>

<style>
  .sentinel-menu {
    position: relative;
    flex-shrink: 0;
  }

  .trigger {
    height: var(--top-control-height, 26px);
    display: flex;
    align-items: center;
    gap: 4px;
    padding-inline: 7px 5px;
    font: 600 9px var(--font-ui);
    letter-spacing: 0.08em;
    color: var(--ink-dim);
    border: 1px solid;
    border-color: var(--control-hairline);
    border-radius: var(--control-radius);
    background: var(--control-face);
    box-shadow: var(--control-shadow);
  }

  .trigger:hover {
    color: var(--ink);
    background: var(--control-face-hover);
  }

  .trigger:is([aria-expanded='true'], [data-output='starting'], [data-output='sending']) {
    color: var(--control-selected-ink);
    border-color: transparent;
    background: var(--control-selected);
    box-shadow: var(--control-selected-shadow);
  }

  .trigger[data-error='true'] { color: #ffb49e; background: #462d27; border-color: transparent; }

  .panel {
    position: absolute;
    z-index: 40;
    top: calc(100% + 6px);
    right: 0;
    width: min(548px, calc(100vw - 24px));
    max-height: calc(100dvh - 68px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: 10px 12px 12px;
    border: 1px solid var(--control-hairline);
    border-radius: var(--control-radius);
    background: linear-gradient(180deg, #1a1c1e, #121416);
    box-shadow: 0 10px 28px rgb(0 0 0 / 72%);
    color: var(--ink);
    font: 12px/1.4 var(--font-ui);
    white-space: normal;
  }

  header {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  h2 {
    margin: 0;
    font: 650 13px var(--font-ui);
  }

  header span {
    color: var(--ink-dim);
    font: 500 9px var(--font-ui);
    letter-spacing: 0.13em;
  }

  .panel button {
    display: grid;
    place-content: center;
    min-width: 24px;
    min-height: 24px;
    margin-left: auto;
    border: 0;
    background: transparent;
    color: var(--ink-dim);
  }

  .panel button:hover { color: var(--ink); background: var(--surface-hover); }
  p { display: flex; align-items: center; margin: 8px 0 0; }
</style>
