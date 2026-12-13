import { expect, it } from 'vitest';
import { activeRampPreset, rampPreset, RAMP_PRESET_NAMES } from '$lib/runtime/timing/rampPresets';

it('shows the matching ramp after selection, slot changes or restoring a workflow', () => {
  for (const name of RAMP_PRESET_NAMES) {
    const ramp = rampPreset(name,8);
    const restored = structuredClone(ramp);
    restored.points[0].id = 'renamed';
    expect(activeRampPreset(restored)).toBe(name);
    restored.points[0].y += .02;
    expect(activeRampPreset(restored)).toBeUndefined();
    expect(activeRampPreset(ramp)).toBe(name);
  }
});

it('clears a preset highlight when the cubic controls or interpolation change', () => {
  const ramp = rampPreset('SLAM');
  ramp.legacy!.bzX1 = 10;
  expect(activeRampPreset(ramp)).toBeUndefined();
  expect(activeRampPreset({ ...rampPreset('COSINE'), shape:'linear' })).toBeUndefined();
});
