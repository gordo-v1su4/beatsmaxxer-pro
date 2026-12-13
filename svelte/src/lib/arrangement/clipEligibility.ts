import { derived } from 'svelte/store';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { originalSlowMotionFile } from '$lib/runtime/timing/preparation';
import { activeSectionIndex, arrangement, type SceneClip } from '$lib/stores/arrangement';
import { videoLayers } from '$lib/stores/rack';

/** A prepared Speedramp copy and the file it came from are the same shot. */
export function clipIdentity(clip: SceneClip | null | undefined) {
  return clip?.file ? originalSlowMotionFile(clip.file) : clip?.url || null;
}

/**
 * An unassigned section uses the normal rack. An empty assigned section holds
 * Program. Recall is asynchronous, so an occupied slot is eligible only once
 * its requested media has arrived. Other slots stay warm for manual cuts.
 */
export const activeBankSlots = derived(
  [arrangement, activeSectionIndex, videoLayers],
  ([sections, index, layers]): ReadonlySet<string> | null => {
    const section = sections[index];
    if (!section?.clipGroupId) return null;
    const slots = new Set<string>();
    for (const id of RACK_SLOT_IDS) {
      const requested = clipIdentity(section.scene?.slots[id]);
      if (requested && requested === clipIdentity(layers[id])) slots.add(id);
    }
    return slots;
  }
);
