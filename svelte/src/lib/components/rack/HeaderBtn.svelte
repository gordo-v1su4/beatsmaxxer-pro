<script lang="ts">
  interface Props {
    label: string;
    active?: boolean;
    activeColor?: string;
    onclick?: () => void;
  }
  let { label, active = false, activeColor = '#ef4444', onclick }: Props = $props();
  let hov = $state(false);
</script>

<button
  type="button"
  class="header-btn"
  aria-pressed={active}
  {onclick}
  onmouseenter={() => (hov = true)}
  onmouseleave={() => (hov = false)}
  style="width:18px;height:14px;background:{active
    ? `color-mix(in srgb,${activeColor} 20%,#15181c)`
    : hov
      ? '#1e2022'
      : '#191b1d'};border:0;border-radius:var(--control-radius);cursor:pointer;color:{active
    ? activeColor
    : hov
      ? '#7a8090'
      : '#3a4050'};font-family:var(--font-ui);font-weight:500;font-size:8px;letter-spacing:0.05em;display:flex;align-items:center;justify-content:center;line-height:1;padding:0;white-space:nowrap;box-shadow:{active ? 'var(--control-selected-shadow)' : 'var(--control-shadow)'};transition:background var(--dur-control) var(--ease-out),border-color var(--dur-control) var(--ease-out),color var(--dur-control) var(--ease-out),box-shadow var(--dur-control) var(--ease-out),transform var(--dur-press) var(--ease-out)"
>{label}</button>

<style>
  .header-btn:active {
    transform: translateY(0.5px);
    box-shadow: var(--control-shadow-pressed) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .header-btn { transition-duration: 0ms !important; }
  }
</style>
