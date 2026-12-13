import { derived, get } from 'svelte/store';
import { autoEditOpen, liveRackReturn, score } from '$lib/studio/session';
import { commitPgmCut, pgmSource } from './pgm';
import { bypassed, currentRackModuleForSlot, currentRackSlotForModule, videoLayers } from './rack';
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

export function rememberLiveSlot(slot: string | null = currentRackSlotForModule(get(pgmSource))) {
  const clip = slot && get(videoLayers)[slot];
  liveRackReturn.set(slot && clip ? { slot, source: clip.file ?? clip.url } : null);
}

export function savedLiveSlot() {
  const saved = get(liveRackReturn);
  if (!saved) return null;
  const clip = get(videoLayers)[saved.slot];
  const module = currentRackModuleForSlot(saved.slot);
  return clip && (clip.file ?? clip.url) === saved.source && module && !get(bypassed)[module]
    ? saved.slot : null;
}

function restoreLiveSlot() {
  const slot = savedLiveSlot();
  liveRackReturn.set(null);
  const module = slot && currentRackModuleForSlot(slot);
  if (module) commitPgmCut(module);
}

export function openWorkspace(mode: ViewMode, playing: boolean) {
  const source = get(programSource);
  if (workspaceLocked(mode, source, playing)) return;
  // Coming back from the live rack restores the song edit. Keep manual Timing
  // when reopening its controls, including a round trip through the sequencer.
  if (mode === 'timing' && source === 'rack' && get(score)) {
    rememberLiveSlot();
    autoEditOpen.set(true);
  }
  setWorkspaceView(mode, source === 'edit' ? 'timing' : undefined);
}

export function toggleProgramSource(playing: boolean) {
  if (playing || !get(score)) return;
  const view = get(viewMode);
  const source = get(programSource);
  if (source === 'rack') rememberLiveSlot();
  const useEdit = source !== 'edit';
  autoEditOpen.set(useEdit);
  // Turning off the edit here means live rack playback. Manual clip timing
  // remains available through the Timing panel and its individual tools.
  setWorkspaceView(!useEdit && view === 'timing' ? 'perform' : view, useEdit ? 'timing' : 'perform');
  if (!useEdit) restoreLiveSlot();
}
