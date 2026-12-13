import { afterEach, expect, test } from 'vitest';
import { get } from 'svelte/store';
import { clipGroups, type ClipGroup } from '$lib/arrangement/clipGroups';
import { arrangement, resetArrangement } from '$lib/stores/arrangement';
import { videoLayers } from '$lib/stores/rack';
import { createEdit, options } from '$lib/studio/build';
import { compose, editScenes, validateEdit, type Shot } from '$lib/studio/score';

const shots: Shot[] = [0, 1, 2].map(slot => ({
  slot, name: 'take.mp4', scene: 'Blue', duration: 20, color: '#004499', motion: .5, start: 0
}));
const source = (id: string) => ({ name: 'take.mp4', url: 'blob:' + id, file: new File([id], 'take.mp4') });
const intro = source('intro'), shared = source('both'), other = source('other');

afterEach(() => {
  resetArrangement();
  clipGroups.set([]);
  videoLayers.set({});
});

test('the same shot can serve two banks without admitting another file with its name', () => {
  videoLayers.set({ 'top-0': intro, 'top-1': shared, 'top-2': other });
  const banks: ClipGroup[] = [
    { id: 'A', name: 'Intro', scene: { slots: { 'top-0': intro, 'top-1': shared } } },
    { id: 'B', name: 'Verse', scene: { slots: { 'top-4': { ...shared, url: 'blob:new' } } } }
  ];
  clipGroups.set(banks);
  const section = get(arrangement)[0];
  arrangement.set(banks.map(b => ({ ...section, id: b.id, bars: 8, clipGroupId: b.id, scene: b.scene })));
  const edit = createEdit(shots, 32, 120);
  expect(editScenes(edit)).toEqual(expect.arrayContaining(['Intro', 'Verse']));
  for (const pass of [edit, compose(validateEdit(JSON.parse(JSON.stringify(edit))), options())]) {
    const slots = (section: number) => new Set(pass.cues.filter(c => c.section === section).map(c => c.slot));
    expect(slots(0)).toEqual(new Set([0, 1]));
    expect(slots(1)).toEqual(new Set([1]));
  }
  expect(shots.map(s => s.scene)).toEqual(['Blue', 'Blue', 'Blue']);
});

test('a missing bank member cannot turn into unrelated footage on an edit or a reroll', () => {
  videoLayers.set({ 'top-0': intro, 'top-1': shared, 'top-2': other });
  const missing = source('missing');
  const section = get(arrangement)[0];
  const banks: ClipGroup[] = [
    { id: 'A', name: 'Blue', scene: { slots: { 'top-0': intro, 'top-1': missing } } },
    { id: 'B', name: 'Blue', scene: { slots: { 'top-1': shared } } }
  ];
  clipGroups.set(banks);
  arrangement.set(banks.map(b => ({ ...section, id: b.id, bars: 8, clipGroupId: b.id, scene: b.scene })));
  const edit = createEdit(shots, 32, 120);
  expect(new Set(editScenes(edit)).size).toBe(3);
  expect(edit.cues.map(c => c.slot)).toEqual(edit.cues.map(c => c.section));
  expect(() => validateEdit({ ...edit, banks: [{ id: 'A', name: 'Intro', slots: [5] }] })).toThrow();
  videoLayers.set({ 'top-2': other });
  expect(() => createEdit([shots[2]], 32, 120)).toThrow(/Load a clip from Blue/);
});
