import { get } from 'svelte/store';
import { auditionSlot, editing } from '$lib/studio/session';
import { slotIndexForId } from '$lib/modules/rackSlots';
import { currentRackSlotForModule, videoLayers, bypassed } from '$lib/stores/rack';
import { pgmSource, queuedPgmSource, clearPgmQueue, cutImmediate, markManualCut, selectPgmSource } from '$lib/stores/pgm';
import { playbackWorkspace, viewMode } from '$lib/stores/rackUi';
import { selectedTimingSlot, timingEditorCollapsed, timingStatus, timingSettings, timingSlotEnabled } from '$lib/stores/timing';
import { arrangementMode } from '$lib/arrangement/transportMode';
import { transportDisplay } from '$lib/stores/transportDisplay';
import { mediaRuntime } from '$lib/runtime/media/MediaRuntime';

/** Timing selection edits a clip before its resident bank is ready. */
export function canSelectRackSource(input: {
  slot: string | null;
  hasVideo: boolean;
  timing: boolean;
  bypassed: boolean;
  timingBypassed?: boolean;
}) {
  return !!input.slot && input.hasVideo && !input.timingBypassed && (input.timing || !input.bypassed);
}

// Availability follows the renderer that is running (ARRANGE keeps the one it
// was opened from), not the tab on screen.
export function pgmSourceAvailable(id: string): boolean {
  const slot = currentRackSlotForModule(id);
  return !!slot && !!get(videoLayers)[slot] && (get(playbackWorkspace) === 'timing'
    ? get(timingStatus)[slot]?.state === 'ready' && timingSlotEnabled(get(timingSettings),slot)
    : !get(bypassed)[id]);
}

/** Rail, viewport, ARRANGE pads and digit keys share selection and beat-quantized routing. */
export function selectRackSource(id: string): void {
  if(get(arrangementMode)==='play')return;
  const slot = currentRackSlotForModule(id);
  if (!slot) return;
  const timing = get(playbackWorkspace) === 'timing';
  if (get(viewMode) === 'timing') {
    selectedTimingSlot.set(slot);
    timingEditorCollapsed.set(false);
  }
  // A loading viewport can still be edited; it must not replace ready output.
  if (!pgmSourceAvailable(id)) return;
  if(timing&&editing()&&get(arrangementMode)==='live'){
    const index=slotIndexForId(slot);
    clearPgmQueue();
    if(index!==null)auditionSlot(index,get(transportDisplay).time);
    return;
  }
  if (id === get(pgmSource)) { clearPgmQueue(); return; }
  if (!get(transportDisplay).playing) {
    clearPgmQueue();
    markManualCut();
    cutImmediate(id);
  } else if (get(queuedPgmSource) === id) {
    clearPgmQueue();
  } else {
    markManualCut();
    selectPgmSource(id);
    if (!timing) void mediaRuntime.prewarmModule(slot).catch(() => {});
  }
}
