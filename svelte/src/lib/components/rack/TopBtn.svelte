<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    label: string;
    onclick?: () => void;
    accent?: boolean;
    danger?: boolean;
    disabled?: boolean;
    /**
     * Latched on. `accent` only tints the hover, which is right for a one-shot
     * like RANDOMIZE and wrong for a button that puts the app into a mode — a
     * mode has to be readable when the pointer is somewhere else entirely.
     */
    active?: boolean;
    title?: string;
    icon?: Snippet;
  }
  let {
    label,
    onclick,
    accent = false,
    danger = false,
    disabled = false,
    active,
    title,
    icon
  }: Props = $props();
</script>

<button
  type="button"
  class="top-btn"
  class:accent
  class:danger
  {disabled}
  {onclick}
  {title}
  aria-pressed={active}
>
  {#if icon}{@render icon()}{/if}{label}
</button>

<style>
  .top-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--top-control-height, 26px);
    padding-inline: 7px;
    border: 1px solid var(--control-hairline);
    border-radius: var(--control-radius);
    box-shadow: var(--control-shadow);
    color: var(--ink-faint);
    background: var(--control-face);
    cursor: pointer;
    font: 500 9px/1.15 var(--font-ui);
    letter-spacing: .1em;
    transition: color var(--dur-control) var(--ease-out), transform var(--dur-press) var(--ease-out);
  }
  .top-btn:disabled { opacity: .45; cursor: not-allowed; }
  .top-btn:hover:not(:disabled, [aria-pressed="true"]) {
    color: var(--ink);
    background: var(--control-face-hover);
  }
  .top-btn.accent:hover:not(:disabled) { color: var(--control-selected-ink); }
  .top-btn.danger:hover:not(:disabled) { color: #ffb5b5; background: #48262b; }
  .top-btn[aria-pressed="true"] {
    color: var(--control-selected-ink);
    background: var(--control-selected);
    box-shadow: var(--control-selected-shadow);
    border-color: transparent;
  }
  .top-btn:active:not(:disabled) {
    transform: translateY(0.5px);
    box-shadow: var(--control-shadow-pressed);
  }
  @media (prefers-reduced-motion: reduce) {
    .top-btn { transition-duration: 0ms; }
  }
</style>
