import {describe, expect, test} from 'vitest';
import {presetsForModule} from '$lib/modules/presets';

describe('Mirror named looks', () => {
  test.each([
    ['Mirror wall', 0],
    ['Water reflection', 2],
    ['Quad fold', 4],
    ['Corner fold', 8],
    ['Inception tunnel', 10]
  ])('%s selects its advertised reflection geometry', (title, branch) => {
    const preset = presetsForModule('mirror').find(preset => preset.title === title);
    expect(preset).toBeDefined();
    // Same quantization as the live WGSL: the old Quad fold selected a slab.
    expect(Math.floor(preset!.set.fold / 100 * 11 + 0.5)).toBe(branch);
  });
});
