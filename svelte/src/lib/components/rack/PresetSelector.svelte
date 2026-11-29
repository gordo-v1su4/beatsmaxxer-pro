<script lang="ts">
  import RackBtn from './RackBtn.svelte';
  import type { ModulePreset } from '$lib/modules/presets';
  import { matchingPreset } from '$lib/modules/presetSelection';

  interface Props {
    params: Record<string, number>;
    presets: ModulePreset[];
    label: string;
    color?: string;
    onApplyPreset: (values: Record<string, number>) => void;
  }
  let { params, presets, label, color = 'var(--option-selected-ink)', onApplyPreset }: Props = $props();
  const selected = $derived(matchingPreset(params, presets));

</script>

<div class="preset-selector" role="group" aria-label={label}>
  <span class="mix-strip-presets-label" style:color>{selected ? 'PRESET' : 'CUSTOM'}</span>
  <div class="preset-buttons">
    {#each presets as preset (preset.n)}
      <RackBtn label={preset.n} title={preset.title} active={selected?.n === preset.n} {color} width={16} onclick={() => onApplyPreset({ ...preset.set })} />
    {/each}
  </div>
</div>

<style>
  .preset-selector { display:flex; flex-direction:column; gap:3px; min-width:0; }
  .preset-buttons { display:flex; flex-wrap:wrap; gap:3px; }
</style>