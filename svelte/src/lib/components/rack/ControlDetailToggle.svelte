<script lang="ts">
  interface Props {
    name: string;
    expanded: boolean;
    controlsId: string;
    onToggle: () => void;
  }
  let { name, expanded, controlsId, onToggle }: Props = $props();
</script>

<div class="control-detail-toggle" role="group" aria-label={`${name} control view`}>
  <span class="control-view-label">CONTROLS</span>
  <div class="control-view-options">
    <button type="button" aria-pressed={!expanded} aria-controls={controlsId}
      aria-label={`${name} quick controls`} title="Show the main controls only" onclick={() => { if (expanded) onToggle(); }}>QUICK</button>
    <button type="button" aria-pressed={expanded} aria-controls={controlsId}
      aria-label={`${name} full controls`} title="Show every control" onclick={() => { if (!expanded) onToggle(); }}>FULL</button>
  </div>
</div>

<style>
  .control-detail-toggle { display:flex; align-items:center; justify-content:space-between; gap:6px; min-height:26px; padding:3px 8px; flex-shrink:0; border-top:1px solid var(--edge-soft); background:var(--surface-panel); color:var(--ink-dim); font:500 10px var(--font-ui); }
  .control-view-label { font-size:9px; letter-spacing:.08em; }
  .control-view-options { display:flex; gap:2px; }
  button { border:1px solid var(--edge-soft); border-radius:2px; padding:2px 7px; background:transparent; color:var(--ink-dim); font:inherit; cursor:pointer; }
  button:hover { background:var(--surface-hover); color:var(--ink); }
  button[aria-pressed="true"] { background:var(--surface-hover); color:var(--option-selected-ink); border-color:var(--option-selected-ink); }
  button:focus-visible { outline:2px solid var(--focus-ring); outline-offset:1px; }
  @media (pointer:coarse) { button { min-height:44px; } }
</style>
