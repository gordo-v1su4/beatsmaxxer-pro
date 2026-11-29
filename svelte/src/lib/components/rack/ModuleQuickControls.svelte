<script lang="ts">
  import { mobileSpecForModule } from '$lib/mobile/moduleControlSpecs';
  import HSlider from './HSlider.svelte';

  interface Props {
    moduleId: string;
    params: Record<string, number>;
    color: string;
    onUpdate: (key: string, value: number) => void;
  }
  let { moduleId, params, color, onUpdate }: Props = $props();
  // Reuse authored continuous controls, never turn an enum into a new slider.
  const sliders = $derived(mobileSpecForModule(moduleId)?.sliders.slice(0, 2) ?? []);
</script>

{#if sliders.length}
  <div class="quick-controls" data-control-level="simple">
    {#each sliders as slider (slider.param)}
      <HSlider value={params[slider.param] ?? 50} onChange={value => onUpdate(slider.param, Math.round(value))}
        {color} label={slider.label} ariaLabel={`${moduleId} ${slider.label}`} controlId={`${moduleId}-quick-${slider.param}`} />
    {/each}
  </div>
{/if}

<style>
  .quick-controls { display:flex; flex-direction:column; gap:3px; padding:3px 7px; border-top:1px solid var(--edge-soft); background:var(--surface-sunken); }
</style>
