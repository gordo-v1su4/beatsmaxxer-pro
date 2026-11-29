import { get } from 'svelte/store';
import type { VideoLayer } from '$lib/engine/contracts';
import { RACK_SLOT_IDS, videoLayers } from '$lib/stores/rack';
import type { SceneClip, SectionScene } from '$lib/stores/arrangement';

type SceneMediaRuntime=typeof import('$lib/runtime/media/MediaRuntime').mediaRuntime;
let recalledRuntime:SceneMediaRuntime|null=null;
let runtimeLoad:Promise<typeof import('$lib/runtime/media/MediaRuntime')>|null=null;

/** AppLoop already owns the runtime. Prime before lookahead can stage clips so
 * the first section entry claims them synchronously, ahead of plan cleanup. */
export function primeSceneRecallRuntime(runtime: SceneMediaRuntime) {
  recalledRuntime = runtime;
}

/**
 * A section's scene: which clip sits in each rack slot while it plays.
 *
 * The bank already says which *effect* each slot runs; this is the other half,
 * so CHORUS 1 can play its own eight clips rather than whatever the verse left
 * loaded. A scene is captured from the live rack — load the clips you want,
 * then capture — and recalled on section entry when AUTO-CLIPS is on.
 */
export function captureScene(layers: Readonly<Record<string, VideoLayer | null>>): SectionScene {
  const slots: Record<string, SceneClip | null> = {};
  for (const slotId of RACK_SLOT_IDS) {
    const layer = layers[slotId];
    slots[slotId] = layer ? { name: layer.name, url: layer.url, file: layer.file } : null;
  }
  return { slots };
}

/** Same clip — by file identity when there is one, since each registration of
 * a file mints a fresh blob URL. */
export function sameClip(a: SceneClip | VideoLayer | null | undefined, b: SceneClip | null | undefined) {
  if (!a || !b) return !a && !b;
  if (a.file || b.file) return a.file === b.file;
  return a.url === b.url;
}

/**
 * Slots whose clip has to change to reach `scene`. Empty slots in the scene are
 * skipped rather than cleared: emptying a slot mid-performance is never what a
 * recall should do, and a scene captured before a slot was loaded would
 * otherwise blank it.
 */
export function sceneChanges(
  scene: SectionScene,
  layers: Readonly<Record<string, VideoLayer | null>>,
): Array<{ slotId: string; clip: SceneClip }> {
  const changes: Array<{ slotId: string; clip: SceneClip }> = [];
  for (const slotId of RACK_SLOT_IDS) {
    const clip = scene.slots[slotId];
    if (!clip) continue;
    if (!sameClip(layers[slotId], clip)) changes.push({ slotId, clip });
  }
  return changes;
}

/**
 * Load the scene's clips into the rack. Only differing slots are touched.
 * Never rejects: a slot that fails to load is logged by name and the rest
 * still land, so a mid-set recall degrades to "some clips stayed" rather than
 * an unhandled rejection with no clue which slot broke.
 */
export async function recallScene(scene: SectionScene): Promise<{ loaded: number; failed: string[] }> {
  let changes = sceneChanges(scene, get(videoLayers));
  let mediaRuntime=recalledRuntime;
  try {
    // Resolve the circular dependency lazily once, before PLAY starts.
    // Repeated imports in the dev browser add a network wait at every cut.
    if(!mediaRuntime){
      runtimeLoad??=import('$lib/runtime/media/MediaRuntime');
      mediaRuntime=recalledRuntime=(await runtimeLoad).mediaRuntime;
    }
  } catch (err) {
    runtimeLoad=null;
    console.error('[arrangement] clip recall could not load the media runtime:', err);
    return { loaded: 0, failed: changes.map((c) => c.slotId) };
  }
  const layers = get(videoLayers);
  changes = sceneChanges(scene, layers);
  for (const slot of RACK_SLOT_IDS) {
    const clip = scene.slots[slot];
    if (clip && sameClip(layers[slot], clip)) {
      mediaRuntime.retainModuleClip(slot, clip.file ?? clip.url);
    }
  }
  if (changes.length === 0) return { loaded: 0, failed: [] };
  const results = await Promise.allSettled(
    changes.map(({ slotId, clip }) =>
      clip.file
        ? mediaRuntime.registerModuleFileClip(slotId, clip.file)
        : mediaRuntime.registerModuleClip(slotId, clip.name, clip.url),
    ),
  );
  const failed: string[] = [];
  results.forEach((result, i) => {
    const ok = result.status === 'fulfilled' && result.value.status === 'success';
    if (!ok) failed.push(`${changes[i]!.slotId} (${changes[i]!.clip.name})`);
  });
  if (failed.length > 0) console.warn(`[arrangement] clip recall left ${failed.length} slot(s) unchanged:`, failed);
  return { loaded: results.length - failed.length, failed };
}
