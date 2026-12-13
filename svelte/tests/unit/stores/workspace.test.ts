import { get } from 'svelte/store';
import { afterEach, describe, expect, it } from 'vitest';
import { playbackWorkspace, viewMode } from '$lib/stores/rackUi';
import { openWorkspace, programSource, toggleProgramSource } from '$lib/stores/workspace';
import { autoEditOpen, canUndo, commitEdit, draft, editing, resetEdit, score, undoEdit } from '$lib/studio/session';
import { commitPgmCut, pgmSource } from '$lib/stores/pgm';
import { bypassed, currentRackModuleForSlot, videoLayers } from '$lib/stores/rack';
import type { Edit } from '$lib/studio/score';

const edit: Edit = {
  version: 1, title: 'Song', seed: 3, beat: .5, shots: [], parts: [], cues: [], demo: false
};

afterEach(() => {
  resetEdit();
  viewMode.set('perform');
});

describe('workspace and program source', () => {
  it('layers Perform over the edit without briefly switching to the live renderer', () => {
    viewMode.set('timing');
    resetEdit(edit);
    const seen: string[] = [];
    const unsubscribe = playbackWorkspace.subscribe(value => seen.push(value));
    try {
      for (const mode of ['perform', 'arrange', 'perform', 'timing'] as const) {
        openWorkspace(mode, true);
        expect(get(viewMode)).toBe(mode);
        expect(get(programSource)).toBe('edit');
        expect(editing()).toBe(true);
      }
      expect(seen).toEqual(['timing']);
    } finally {
      unsubscribe();
    }
  });

  it('uses Live Rack for live cuts, preserves the edit and reopens it from Timing', () => {
    viewMode.set('timing');
    resetEdit(edit);
    const revised = { ...edit, title: 'Revised' };
    commitEdit(revised);
    toggleProgramSource(false);
    expect(get(viewMode)).toBe('perform');
    expect(get(playbackWorkspace)).toBe('perform');
    expect(get(programSource)).toBe('rack');
    expect(editing()).toBe(false);
    toggleProgramSource(false);
    expect(get(viewMode)).toBe('perform');
    expect(editing()).toBe(true);
    toggleProgramSource(false);
    openWorkspace('timing', false);
    expect(editing()).toBe(true);
    expect(get(score)).toBe(revised);
    expect(get(canUndo)).toBe(true);
    undoEdit();
    expect(get(score)).toBe(edit);
  });

  describe('returning from the song edit', () => {
    const live = currentRackModuleForSlot('bottom-2')!;
    const opening = currentRackModuleForSlot('bottom-3')!;
    const layers = get(videoLayers);
    const bypass = get(bypassed);
    const initial = get(pgmSource);
    const clip = () => ({ name: 'live.mp4', url: 'blob:live', file: new File(['v'], 'live.mp4') });

    function leaveRack() {
      resetEdit(edit);
      videoLayers.set({ ...layers, 'bottom-2': clip() });
      commitPgmCut(live);
      toggleProgramSource(false);
      commitPgmCut(opening);
    }
    afterEach(() => {
      videoLayers.set(layers);
      bypassed.set(bypass);
      commitPgmCut(initial);
    });

    it('returns to the last live clip even after the edit has taken over the monitor', () => {
      leaveRack();
      openWorkspace('timing', false);
      openWorkspace('perform', false);
      commitEdit({ ...edit, title: 'Adjusted' });
      expect(get(pgmSource)).toBe(opening);
      toggleProgramSource(false);
      expect(get(pgmSource)).toBe(live);
    });

    it('remembers the live clip on a direct visit to Timing', () => {
      resetEdit(edit);
      videoLayers.set({ ...layers, 'bottom-2': clip() });
      commitPgmCut(live);
      openWorkspace('timing', false);
      commitPgmCut(opening);
      toggleProgramSource(false);
      expect(get(pgmSource)).toBe(live);
    });

    it.each(['replaced', 'removed', 'bypassed', 'reset'])('ignores a %s live selection', reason => {
      leaveRack();
      if (reason === 'replaced') videoLayers.set({ ...layers, 'bottom-2': clip() });
      if (reason === 'removed') videoLayers.set(layers);
      if (reason === 'bypassed') bypassed.set({ ...bypass, [live]: true });
      if (reason === 'reset') resetEdit(edit);
      toggleProgramSource(false);
      expect(get(pgmSource)).toBe(opening);
    });
  });

  it('keeps manual clip timing available with or without an edit', () => {
    openWorkspace('timing', false);
    expect(get(programSource)).toBe('clips');
    expect(get(autoEditOpen)).toBe(false);
    resetEdit(edit);
    autoEditOpen.set(false);
    openWorkspace('timing', false);
    expect(get(programSource)).toBe('clips');
    openWorkspace('arrange', false);
    openWorkspace('timing', false);
    expect(get(programSource)).toBe('clips');
    toggleProgramSource(false);
    expect(get(programSource)).toBe('edit');
    expect(get(viewMode)).toBe('timing');
  });

  it('protects live playback while allowing Arrange to follow the current source', () => {
    resetEdit(edit);
    autoEditOpen.set(false);
    openWorkspace('timing', true);
    expect(get(viewMode)).toBe('perform');
    openWorkspace('arrange', true);
    toggleProgramSource(true);
    expect(get(viewMode)).toBe('arrange');
    expect(get(programSource)).toBe('rack');
    toggleProgramSource(false);
    expect(get(viewMode)).toBe('arrange');
    expect(get(programSource)).toBe('edit');
    toggleProgramSource(true);
    expect(editing()).toBe(true);
  });

  it('keeps an audition draft through a round trip and resets the renderer for a fresh workflow', () => {
    viewMode.set('timing');
    resetEdit(edit);
    draft.set(edit);
    openWorkspace('perform', false);
    expect(get(playbackWorkspace)).toBe('timing');
    viewMode.set('perform');
    expect(get(playbackWorkspace)).toBe('perform');
    expect(get(draft)).toBe(edit);
  });
});
