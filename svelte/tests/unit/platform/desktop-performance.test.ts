import { describe, expect, test } from 'vitest';
import { PREVIEW_TARGET_FPS } from '$lib/platform/desktopPerformance';

describe('preview performance budget', () => {
  test('uses the 24 fps source cadence on every platform', () => {
    expect(PREVIEW_TARGET_FPS).toBe(24);
  });
});
