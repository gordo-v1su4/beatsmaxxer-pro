import { derived, get } from 'svelte/store';
import { autoEditOpen, score } from '$lib/studio/session';
import { playbackWorkspace, setWorkspaceView, viewMode, type ViewMode } from './rackUi';

type ProgramSource = 'edit' | 'clips' | 'rack';

/** What supplies the cuts, independently of which controls are visible. */
export const programSource = derived(
  [playbackWorkspace, autoEditOpen, score],
  ([renderer, enabled, edit]): ProgramSource =>
    renderer === 'perform' ? 'rack' : enabled && edit ? 'edit' : 'clips'
);

export function workspaceLocked(mode: ViewMode, source: ProgramSource, playing: boolean) {
  if (!playing || mode === 'arrange' || source === 'edit') return false;
  return mode === 'perform' ? source !== 'rack' : source !== 'clips';
}

export function openWorkspace(mode: ViewMode, playing: boolean) {
  const source = get(programSource);
  if (workspaceLocked(mode, source, playing)) return;
  // Coming back from the live rack restores the song edit. Keep manual Timing
  // when reopening its controls, including a round trip through the sequencer.
  if (mode === 'timing' && source === 'rack' && get(score)) autoEditOpen.set(true);
  setWorkspaceView(mode, source === 'edit' ? 'timing' : undefined);
}

export function toggleProgramSource(playing: boolean) {
  if (playing || !get(score)) return;
  const view = get(viewMode);
  const useEdit = get(programSource) !== 'edit';
  autoEditOpen.set(useEdit);
  // Turning off the edit here means live rack playback. Manual clip timing
  // remains available through the Timing panel and its individual tools.
  setWorkspaceView(!useEdit && view === 'timing' ? 'perform' : view, useEdit ? 'timing' : 'perform');
}
