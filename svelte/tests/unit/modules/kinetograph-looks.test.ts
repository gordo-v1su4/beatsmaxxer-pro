import { describe, expect, test } from 'vitest';
import { get } from 'svelte/store';
import { MODULE_CATALOG } from '$lib/modules/catalog';
import { gpuUniformsForModule } from '$lib/modules/controlContracts';
import { presetsForModule } from '$lib/modules/presets';
import { matchingPreset } from '$lib/modules/presetSelection';
import {
  clearParams, moduleParams, resetRackParamHistory, updateParams, undoRackParams
} from '$lib/stores/rack';

describe('VHS look workflow compatibility', () => {
  test('old workflows retain the original shader controls and explicitly select Classic', () => {
    const legacy = { tracking: 35, chroma: 45, noise: 30, beat: 40, mix: 100 };
    expect(gpuUniformsForModule('vhs', legacy)).toEqual({
      p0: 35, p1: 45, p2: 30, p3: 40, mix: 100, aux1: 0
    });
    expect(MODULE_CATALOG.get('vhs')?.params).toEqual({ ...legacy, look: 0 });
  });

  test('named CRT and Tape selections traverse atomic rack update, GPU mapping, and undo', () => {
    clearParams();
    resetRackParamHistory();
    const initial = { ...get(moduleParams).vhs };
    const presets = presetsForModule('vhs');
    for (const [index, look] of [[5, 1], [6, 2]]) {
      const preset = presets[index];
      updateParams('vhs', preset.set);
      const params = get(moduleParams).vhs;
      expect(matchingPreset(params, presets)?.title).toBe(preset.title);
      expect(gpuUniformsForModule('vhs', params).aux1).toBe(look);
      // Named Classic presets must reset a previously selected CRT/Tape.
      updateParams('vhs', presets[0].set);
      expect(gpuUniformsForModule('vhs', get(moduleParams).vhs).aux1).toBe(0);
      undoRackParams();
      expect(get(moduleParams).vhs).toEqual(params);
      undoRackParams();
      expect(get(moduleParams).vhs).toEqual(initial);
    }
  });
});
