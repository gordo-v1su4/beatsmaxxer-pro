import { automaticSectionScene } from '$lib/arrangement/automaticScene';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import type { Insert } from '$lib/modules/outputRack';
import type { ArrangementSection } from '$lib/stores/arrangement';
import { mapKind, type MapKind } from './mapData';

type Source = { file: File; slot: number };
export type MapJob = Source & { kind: MapKind };

/** Live files come first so one-slot preparation defaults to the picture on air.
 * Keep every automatic scene resident through a return to an earlier bank. */
export function collectSources(live: (File | undefined)[], sections: readonly ArrangementSection[],
  replay: boolean, autoClips: boolean) {
  const sources: Source[] = [];
  const add = (file: File | undefined, slot: number) => {
    if (file && !sources.some(s => s.slot === slot && s.file === file)) sources.push({ file, slot });
  };
  live.forEach(add);
  for (const section of sections) {
    const scene = automaticSectionScene(section, replay, autoClips);
    if (scene) RACK_SLOT_IDS.forEach((id, slot) => add(scene.slots[id]?.file, slot));
  }
  return sources;
}

export function jobsFor(fx: Pick<Insert, 'area' | 'slot'>, sources: readonly Source[]): MapJob[] {
  const kind = mapKind(fx.area);
  if (!kind) return [];
  const jobs: MapJob[] = [];
  const seen = new Set<File>();
  for (const { file, slot } of sources) {
    if ((fx.slot < 0 || fx.slot === slot) && !seen.has(file)) {
      seen.add(file);
      jobs.push({ file, slot, kind });
    }
  }
  return jobs;
}

export class JobSet {
  private kinds = new WeakMap<File, Set<MapKind>>();

  add({ file, kind }: MapJob) {
    const kinds = this.kinds.get(file) ?? new Set<MapKind>();
    kinds.add(kind);
    this.kinds.set(file, kinds);
  }

  has = ({ file, kind }: MapJob) => this.kinds.get(file)?.has(kind) === true;

  delete({ file, kind }: MapJob) {
    this.kinds.get(file)?.delete(kind);
  }
}
