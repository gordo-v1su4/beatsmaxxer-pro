<script lang="ts">
  import type { Snippet } from 'svelte';
  import { ChevronDown } from '@lucide/svelte';
  import { onMount } from 'svelte';

  interface Props {
    id: string;
    label: string;
    openId: string | null;
    onOpen: (id: string | null) => void;
    active?: boolean;
    title?: string;
    children: Snippet;
  }

  let {
    id,
    label,
    openId,
    onOpen,
    active = false,
    title,
    children
  }: Props = $props();

  const open = $derived(openId === id);
  let root = $state<HTMLDivElement>();

  onMount(() => {
    const onPointer = (event: PointerEvent) => {
      if (!open) return;
      if (root?.contains(event.target as Node)) return;
      onOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onOpen(null);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  });
</script>

<div class="top-menu" bind:this={root} data-open={open}>
  <button
    type="button"
    class="top-menu-btn"
    data-active={active}
    data-open={open}
    {title}
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => onOpen(open ? null : id)}
  >
    {label}
    <ChevronDown size={9} />
  </button>
  {#if open}
    <div class="top-menu-panel" role="menu">
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .top-menu {
    position: relative;
    flex-shrink: 0;
  }

  .top-menu-btn {
    height: var(--top-control-height, 26px);
    padding-inline: 8px 6px;
    display: flex;
    align-items: center;
    gap: 4px;
    border-style: solid;
    border-width: 1px;
    border-radius: var(--control-radius);
    cursor: pointer;
    font-family: var(--font-ui);
    font-weight: 500;
    font-size: 9px;
    letter-spacing: 0.1em;
    color: var(--ink-dim);
    background: var(--control-face);
    border-color: var(--control-hairline);
    box-shadow: var(--control-shadow);
  }
  .top-menu-btn:hover, .top-menu-btn:focus-visible {
    color: var(--ink);
    background: var(--control-face-hover);
  }

  .top-menu-btn[data-active='true'],
  .top-menu-btn[data-open='true'] {
    color: #86e3ac;
    background: #1f392c;
    border-color: transparent;
  }

  .top-menu-panel {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 40;
    min-width: 220px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: linear-gradient(180deg, #1a1c1e, #121416);
    border: 1px solid var(--control-hairline);
    border-radius: var(--control-radius);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
  }
</style>
