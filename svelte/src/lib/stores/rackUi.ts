import { writable, derived, get, type Writable } from 'svelte/store';
import { rackTop, rackBottom } from '$lib/stores/rack';
import { resetModuleMidiTriggerSources } from '$lib/stores/midiTrigger';

/** Per-module control collapse — preview-only strip when true. */
export const moduleCollapsed = writable<Record<string, boolean>>({});

export function toggleModuleCollapsed(id: string) {
  moduleCollapsed.update((m) => ({ ...m, [id]: !m[id] }));
}

export function setModuleCollapsed(id: string, collapsed: boolean) {
  moduleCollapsed.update((m) => ({ ...m, [id]: collapsed }));
}

/**
 * Every module in the rack collapsed to its preview strip. Collapsing them one
 * at a time is ten clicks, and the point of doing it is almost always the same:
 * reclaim the bottom of the window in one move.
 */
export const allModulesCollapsed = derived(
  [rackTop, rackBottom, moduleCollapsed],
  ([top, bottom, collapsed]) => {
    const ids = [...top, ...bottom];
    return ids.length > 0 && ids.every((id) => collapsed[id] === true);
  }
);

export function setAllModulesCollapsed(ids: string[], collapsed: boolean) {
  moduleCollapsed.update((m) => {
    const next = { ...m };
    for (const id of ids) next[id] = collapsed;
    return next;
  });
}

/**
 * Which screen is up.
 *
 * The arrangement used to be a dock at the bottom of the performance view, and
 * it never fit: programming wants ten slot lanes across the length of a song,
 * performing wants the picture and nothing else. Stacked in one window they
 * each made the other worse. They are two activities, so they are two screens.
 */
export type ViewMode = 'perform' | 'arrange' | 'timing';
type PlaybackWorkspace = Exclude<ViewMode, 'arrange'>;
const currentView = writable<ViewMode>('perform');
export const playbackWorkspace = writable<PlaybackWorkspace>('perform');

/** Choose the renderer once. Opening the rack for live FX can keep Timing on air. */
export function setWorkspaceView(mode: ViewMode, renderer?: PlaybackWorkspace) {
  if (renderer) playbackWorkspace.set(renderer);
  else if (mode !== 'arrange') playbackWorkspace.set(mode);
  currentView.set(mode);
}

/** Demo loads and restored workflows select their own renderer, even in the same view. */
export const viewMode: Writable<ViewMode> = {
  subscribe: currentView.subscribe,
  set: mode => setWorkspaceView(mode),
  update: change => setWorkspaceView(change(get(currentView)))
};

/**
 * Collapse module controls. Perform keeps its rails open until the layout can
 * reclaim their width without leaving a gap beside the height-fitted rack.
 */
export function setMinimalPerformView(ids: string[], on: boolean) {
  setAllModulesCollapsed(ids, on);
  const railsOpen = get(viewMode) === 'perform' || !on;
  fxLibOpen.set(railsOpen);
  pgmRailOpen.set(railsOpen);
}

/** Left browser rail — retracts to a thin strip. */
export const fxLibOpen = writable(true);

/**
 * Which browser the left rail is showing. FX and clips were two separate
 * surfaces — a column and a full-width strip above the rack — for one list each.
 * They are both "things you drag onto a slot", so they share a rail and a tab.
 */
export type SideRailTab = 'fx' | 'clips';
export const sideRailTab = writable<SideRailTab>('fx');

/** Open the rail on a given tab — used when a drop needs its target visible. */
export function showSideRailTab(tab: SideRailTab) {
  sideRailTab.set(tab);
  fxLibOpen.set(true);
}

/** PGM source rail — can retract later for extra rack rows. */
export const pgmRailOpen = writable(true);

viewMode.subscribe(mode => {
  if (mode === 'perform') {
    fxLibOpen.set(true);
    pgmRailOpen.set(true);
  }
});

/**
 * MIDI patch + trigger lanes on the rack.
 *
 * Off by default: a loaded part is exclusive with audio/onset triggers, and the
 * lanes steal the vertical space SPEEDRAMP and the mix strips need. Parts can
 * still be attached later; this only controls whether that surface is showing.
 */
export const midiUiOpen = writable(false);

export function setMidiUiOpen(open: boolean) {
  midiUiOpen.set(open);
  if (!open) resetModuleMidiTriggerSources();
}

/** Loaded parts stay available; the Top Bar AUD/MIDI toggle opens the surface. */
export function syncMidiUiFromLoadedParts() {}

export const topRowCompact = derived([rackTop, moduleCollapsed], ([top, collapsed]) => {
  if (top.length === 0) return false;
  return top.every((id) => collapsed[id] === true);
});

export const bottomRowCompact = derived([rackBottom, moduleCollapsed], ([bottom, collapsed]) => {
  if (bottom.length === 0) return false;
  return bottom.every((id) => collapsed[id] === true);
});
