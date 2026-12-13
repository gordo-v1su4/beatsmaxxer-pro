<script lang="ts">
  interface Props {
    label: string;
    active?: boolean;
    color?: string;
    onclick?: () => void;
    width?: number;
    /**
     * Fill the layout track instead of holding a fixed pixel width.
     *
     * `width` is a hard px value, which is correct for a button sitting in a
     * flex row that can wrap. It is wrong inside a grid: TRANSITION lays its
     * sixteen PACK moves out as `repeat(8, 1fr)`, so once a module is narrower
     * than 8 x 34px the tracks shrink but the buttons do not, and the last
     * couple of moves slide out past the module's own edge — across the on-air
     * ring, which made the ring look like a stray line rather than a border.
     */
    fill?: boolean;
    height?: number;
    title?: string;
  }
  let {
    label,
    active = false,
    color = '#666',
    onclick,
    width = 28,
    fill = false,
    // 16 is the rack-wide control height. The top row used to default to 18 and
    // the bottom row passed 16 explicitly, which read as the top modules being
    // subtly chunkier — and cost 2px on every button row of the tallest cards.
    height = 16,
    title
  }: Props = $props();
  let hov = $state(false);
</script>

<button
  type="button"
  class="rack-btn"
  class:is-active={active}
  {title}
  {onclick}
  onmouseenter={() => (hov = true)}
  onmouseleave={() => (hov = false)}
  style="{fill
    ? `width:100%;min-width:0;overflow:hidden;`
    : `width:${width}px;`}height:{height}px;background:{active
    ? `color-mix(in srgb,${color} 20%,#15181c)`
    : hov
      ? 'var(--surface-hover)'
      : 'var(--surface-raised)'};border:0;border-radius:var(--control-radius);cursor:pointer;color:{active
    ? color
    : hov
      ? 'var(--ink-dim)'
      : 'var(--ink-faint)'};font-family:var(--font-ui);font-weight:500;font-size:9px;letter-spacing:0.04em;display:flex;align-items:center;justify-content:center;line-height:1;padding:0;white-space:nowrap;box-shadow:{active ? 'var(--control-selected-shadow)' : 'var(--control-shadow)'};transition:background var(--dur-control) var(--ease-out),border-color var(--dur-control) var(--ease-out),color var(--dur-control) var(--ease-out),box-shadow var(--dur-control) var(--ease-out),transform var(--dur-press) var(--ease-out);flex-shrink:0"
>{label}</button>

<style>
  .rack-btn:active {
    transform: translateY(0.5px);
    box-shadow: var(--control-shadow-pressed) !important;
  }

  .rack-btn:focus-visible {
    position: relative;
    z-index: 2;
  }

  @media (prefers-reduced-motion: reduce) {
    .rack-btn {
      transition-duration: 0ms !important;
    }
  }
</style>
