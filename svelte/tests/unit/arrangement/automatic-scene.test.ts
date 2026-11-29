import { expect, test } from 'vitest';
import { automaticSectionScene } from '$lib/arrangement/automaticScene';
import type { ArrangementSection } from '$lib/stores/arrangement';

test('only automatically recalled live scenes belong in the resident preload set', () => {
  const scene = { slots: {} }, captured = { slots: {} };
  const section = { scene, deckSnapshot: { scene: captured } } as ArrangementSection;
  expect(automaticSectionScene(section, false, false)).toBeUndefined();
  expect(automaticSectionScene(section, false, true)).toBe(scene);
  expect(automaticSectionScene({ ...section, clipGroupId: 'chorus' }, false, false)).toBe(scene);
  expect(automaticSectionScene({ ...section, scene: undefined }, false, true)).toBeUndefined();
});

test('replay prepares captured scenes, falling back to the authored scene', () => {
  const scene = { slots: {} }, captured = { slots: {} };
  const section = { scene, deckSnapshot: { scene: captured } } as ArrangementSection;
  expect(automaticSectionScene(section, true, false)).toBe(captured);
  expect(automaticSectionScene({ ...section, deckSnapshot: undefined }, true, false)).toBe(scene);
});
