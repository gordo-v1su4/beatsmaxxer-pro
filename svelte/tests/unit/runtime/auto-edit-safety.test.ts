import { get } from 'svelte/store';
import { afterEach, expect, it, vi } from 'vitest';
import { transportPlaying } from '$lib/stores/capabilities';
import { videoLayers } from '$lib/stores/rack';
import { inspectClips } from '$lib/studio/detect';
import { viewMode } from '$lib/stores/rackUi';
import { programSource } from '$lib/stores/workspace';
import { canUndo, changeRackClips, commitEdit, draft, resetEdit, score, toggleAutoEdit, undoEdit } from '$lib/studio/session';
import type { Edit } from '$lib/studio/score';

const originalLayers = get(videoLayers);
const edit: Edit = {
  version: 1, title: 'Song', seed: 3, beat: .5, demo: false, parts: [], cues: [],
  shots: [{ slot: 0, name: 'verse.mp4', scene: 'Warm', start: 0, duration: 5, color: '#112233', motion: 0 }]
};

afterEach(() => {
  resetEdit();
  viewMode.set('perform');
  transportPlaying.set(false);
  videoLayers.set(originalLayers);
  vi.unstubAllGlobals();
});

it('never starts fetching a source for Auto Edit during playback', async () => {
  videoLayers.set({ 'top-0': { name: 'verse.mp4', url: 'blob:verse' } });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  transportPlaying.set(true);
  await expect(inspectClips(new AbortController(), () => {})).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetch).not.toHaveBeenCalled();
});

it('inspects loaded slots in place while stopped and detaches listeners on completion', async () => {
  const layer = { name: 'verse.mp4', url: 'blob:verse', file: new File(['first'], 'verse.mp4') };
  videoLayers.set({ 'bottom-2': layer });
  class Video extends EventTarget {
    duration = .25;
    set src(_url: string) { this.dispatchEvent(new Event('loadeddata')); }
    set currentTime(_time: number) { this.dispatchEvent(new Event('seeked')); }
    removeAttribute() {}
    load() {}
  }
  vi.stubGlobal('document', { createElement: () => new Video() });
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return { drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(40 * 22 * 4) }) };
    }
  });
  const control = new AbortController();
  const shots = await inspectClips(control, () => {});
  expect(shots).toMatchObject([{ slot: 8, name: 'verse.mp4', duration: .25 }]);
  transportPlaying.set(true);
  videoLayers.set({});
  expect(control.signal.aborted).toBe(false);
});

it.each(['playback', 'clip replacement', 'song reset'])('releases the inspection decoder on %s', async reason => {
  const layer = { name: 'verse.mp4', url: 'blob:verse', file: new File(['first'], 'verse.mp4') };
  videoLayers.set({ 'top-0': layer });
  const video = Object.assign(new EventTarget(), { removeAttribute: vi.fn(), load: vi.fn() });
  vi.stubGlobal('document', { createElement: () => video });
  const control = new AbortController();
  const operation = inspectClips(control, () => {});
  // A store refresh with the same media must not interrupt analysis.
  videoLayers.set({ 'top-0': { ...layer } });
  expect(control.signal.aborted).toBe(false);
  if (reason === 'playback') transportPlaying.set(true);
  else if (reason === 'song reset') resetEdit();
  else videoLayers.set({ 'top-0': { ...layer, file: new File(['second'], layer.name) } });
  const stopped = control.signal.aborted;
  if (!stopped) control.abort();
  await expect(operation).rejects.toMatchObject({ name: 'AbortError' });
  expect(stopped).toBe(true);
  expect(video.removeAttribute).toHaveBeenCalledWith('src');
  expect(video.load).toHaveBeenCalledTimes(1);
});

it('keeps the current Timing source and draft on Play, allowing switches when stopped', () => {
  viewMode.set('timing');
  resetEdit(edit);
  const pending = { ...edit, title: 'Preview' };
  draft.set(pending);
  toggleAutoEdit(true);
  expect(get(programSource)).toBe('edit');
  expect(get(draft)).toBe(pending);
  toggleAutoEdit(false);
  expect(get(programSource)).toBe('clips');
  expect(get(draft)).toBeNull();
  toggleAutoEdit(true);
  expect(get(programSource)).toBe('clips');
  toggleAutoEdit(false);
  expect(get(programSource)).toBe('edit');
});

it('asks before touching an edited slot and preserves the draft, cues and undo stack on Cancel', async () => {
  videoLayers.set({ 'top-0': { name: 'verse.mp4', url: 'blob:verse' } });
  resetEdit(edit);
  const locked = { ...edit, title: 'Revised' };
  commitEdit(locked);
  draft.set({ ...edit, title: 'Draft' });
  const apply = vi.fn(async () => videoLayers.set({ 'top-0': null }));
  const confirm = vi.fn(() => false);
  await changeRackClips(['top-0'], apply, confirm);
  expect(confirm).toHaveBeenCalledOnce();
  expect(apply).not.toHaveBeenCalled();
  expect(get(score)).toBe(locked);
  expect(get(draft)?.title).toBe('Draft');
  expect(get(canUndo)).toBe(true);
  undoEdit();
  expect(get(score)).toBe(edit);
});

it('preserves the edit when only unrelated clips load, even on a partial import', async () => {
  const verse = { name: 'verse.mp4', url: 'blob:verse' };
  const extra = { name: 'bridge.mp4', url: 'blob:bridge' };
  videoLayers.set({ 'top-0': verse });
  resetEdit(edit);
  const confirm = vi.fn(() => true);
  const add = async () => videoLayers.set({ 'top-0': verse, 'bottom-1': extra });
  await changeRackClips(['bottom-1'], add, confirm);
  expect(confirm).not.toHaveBeenCalled();
  expect(get(score)).toBe(edit);
  await changeRackClips(['top-0', 'bottom-1'], add, confirm);
  expect(confirm).toHaveBeenCalledOnce();
  expect(get(score)).toBe(edit);
});

it('clears the approved edit only after an affected source has actually changed', async () => {
  videoLayers.set({ 'top-0': { name: 'verse.mp4', url: 'blob:verse' } });
  resetEdit(edit);
  commitEdit({ ...edit, title: 'Adjusted' });
  const confirm = vi.fn(() => true);
  await changeRackClips(['top-0'], async () => {
    expect(get(score)?.title).toBe('Adjusted');
    videoLayers.set({ 'top-0': null });
  }, confirm);
  expect(confirm).toHaveBeenCalledOnce();
  expect(get(score)).toBeNull();
  expect(get(canUndo)).toBe(false);
});

it('does not clear a different edit loaded while an earlier replacement finishes', async () => {
  videoLayers.set({ 'top-0': { name: 'verse.mp4', url: 'blob:verse' } });
  resetEdit(edit);
  const newer = { ...edit, title: 'New song' };
  await changeRackClips(['top-0'], async () => {
    resetEdit(newer);
    videoLayers.set({ 'top-0': null });
  }, () => true);
  expect(get(score)).toBe(newer);
});
