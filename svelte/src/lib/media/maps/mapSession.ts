import { derived, get, writable } from 'svelte/store';
import { audioTimeline } from '$lib/transport';
import { timingPreparationBlocked } from '$lib/runtime/timing/readiness';
import { performPreparationBlocked } from '$lib/runtime/PerformTimeSamplerFrames';
import { exportState } from '$lib/export/arrangementExport';
import { videoLayers } from '$lib/stores/rack';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { outputRack, type Insert } from '$lib/modules/outputRack';
import { getPreferredCanvasFormat, getSharedWebGpuDevice, onSharedWebGpuDeviceLost } from '$lib/rendering/webgpu/SharedGpuDevice';
import { prepareMappedOutput } from '$lib/rendering/webgpu/OutputPass';
import { mapKind, type ClipMap, type MapKind } from './mapData';
import { hasMap, syncMapSources, uploadMap } from './mapAtlas';

export type MapJob = { file: File; slot: number; kind: MapKind };
type Progress = { busy: boolean; message: string; error?: boolean; applies?: (job: MapJob) => boolean };
type WorkerResult = { data?: ClipMap; hit?: boolean; saved?: boolean; miss?: boolean; error?: string; message?: string };

export const mapProgress = writable<Progress>({ busy: false, message: '' });
export const mapsBlocked = derived([timingPreparationBlocked, performPreparationBlocked, exportState], ([preparing, live, exporting]) =>
  preparing || live || !['idle', 'error'].includes(exporting.status)
);
export const mapFiles = derived(videoLayers, layers => RACK_SLOT_IDS.map(id => layers[id]?.file));
const revision = writable(0);
let probed = new WeakMap<File, Set<MapKind>>();
let active: AbortController | undefined;
let watching = false;

export function jobsFor(fx: Insert, files: (File | undefined)[]): MapJob[] {
  const kind = mapKind(fx.area);
  if (!kind) return [];
  return files.flatMap((file,slot) => file && (fx.slot < 0 || fx.slot === slot)
    ? [{ file, slot, kind }] : []);
}

function watchSources() {
  if (watching) return;
  watching = true;
  mapFiles.subscribe(files => {
    syncMapSources(files);
    revision.update(n => n + 1);
  });
  onSharedWebGpuDeviceLost(() => {
    active?.abort();
    syncMapSources([]);
    probed = new WeakMap();
    syncMapSources(get(mapFiles));
    revision.update(n => n + 1);
  });
}

export const pendingMaps = derived([outputRack, mapFiles, revision], ([rack, files]) => {
  const jobs: MapJob[] = [];
  for (const fx of rack.inserts) {
    if (!fx.enabled || !fx.area || fx.area === 'all') continue;
    for (const job of jobsFor(fx, files)) {
      if (!hasMap(job.file, job.kind) && !jobs.some(j => j.file === job.file && j.kind === job.kind)) jobs.push(job);
    }
  }
  return jobs.sort((a, b) => a.kind.localeCompare(b.kind));
});

function processClip(worker: Worker, job: MapJob, cacheOnly: boolean, signal: AbortSignal, status: (s:string) => void) {
  return new Promise<WorkerResult>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    const done = () => signal.removeEventListener('abort', abort);
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, {once:true});
    worker.onerror = event => { done(); reject(Error(event.message || 'Map worker unavailable.')); };
    worker.onmessage = ({data}: MessageEvent<WorkerResult>) => {
      if (data.message) return status(data.message);
      done();
      if (data.error) reject(Error(data.error));
      else resolve(data);
    };
    worker.postMessage({ file:job.file, kind:job.kind, cacheOnly });
  });
}

export function cancelMaps() { active?.abort(); }

// A cache probe never downloads models or starts inference. Rechecking a
// workflow is safe even offline. A cache miss always requires an explicit click.
export function restoreMaps(jobs: MapJob[]) {
  const fresh = jobs.filter(job => !probed.get(job.file)?.has(job.kind));
  if (fresh.length) void prepareMaps(fresh, true);
}

export async function prepareMaps(jobs: MapJob[], cacheOnly = false) {
  if (!jobs.length || active || get(mapsBlocked) || audioTimeline.getLastFrame()?.playing) return;
  watchSources();
  const control = new AbortController();
  const {signal} = control;
  active = control;
  const stop = audioTimeline.subscribe(frame => { if (frame.playing) control.abort(); }, -1);
  const unblock = mapsBlocked.subscribe(blocked => { if (blocked) control.abort(); });
  const follow = mapFiles.subscribe(files => {
    if (jobs.some(job => files[job.slot] !== job.file)) control.abort();
  });
  let worker: Worker | undefined;
  let message = '', error = false, saved = true, completed = 0, hits = 0;
  const start = performance.now();
  try {
    worker = new Worker(new URL('./map.worker.ts', import.meta.url), { type:'module' });
    signal.addEventListener('abort', () => worker?.terminate(), { once:true });
    for (const [index,job] of jobs.entries()) {
      if (hasMap(job.file,job.kind)) continue;
      if (get(mapFiles)[job.slot] !== job.file) break;
      const status = (detail: string) => mapProgress.set({ busy:true,
        message: 'S' + job.slot + ' · ' + (index+1) + '/' + jobs.length + ' · ' + detail });
      status('Checking cache');
      const result = await processClip(worker, job, cacheOnly, signal, status);
      signal.throwIfAborted();
      if (result.miss) {
        const misses = probed.get(job.file) ?? new Set<MapKind>();
        misses.add(job.kind);
        probed.set(job.file, misses);
        continue;
      }
      if (!result.data) throw Error('No map returned for this clip.');
      const device = await getSharedWebGpuDevice();
      if (!device) throw Error('WebGPU is unavailable.');
      await prepareMappedOutput(device, getPreferredCanvasFormat());
      signal.throwIfAborted();
      if (get(mapFiles)[job.slot] !== job.file) break;
      uploadMap(device, job.file, result.data);
      probed.get(job.file)?.delete(job.kind);
      if (!result.saved) saved = false;
      if (result.hit) hits++;
      completed++;
      revision.update(n => n + 1);
    }
    if (completed) {
      const elapsed = ((performance.now() - start)/1000).toFixed(2);
      message = (hits === completed ? 'Restored' : 'Prepared') + ' ' + completed + ' · ' + elapsed + ' s';
      if (!saved) message += ' · memory only';
    }
  } catch (reason) {
    error = !signal.aborted;
    message = signal.aborted ? 'Stopped · ready maps kept' :
      reason instanceof Error ? reason.message : 'Could not prepare the selected clips.';
    // Prevent the cache observer retrying persistent storage or GPU errors.
    for (const job of jobs) {
      const misses = probed.get(job.file) ?? new Set<MapKind>();
      misses.add(job.kind);
      probed.set(job.file, misses);
    }
  } finally {
    worker?.terminate();
    stop();
    unblock();
    follow();
    active = undefined;
    // Don't show another insert's status after a source, area or song change.
    const targets = new WeakMap(jobs.map(job => [job.file, job.kind]));
    mapProgress.set({ busy:false, message, error, applies: job => targets.get(job.file) === job.kind });
  }
}
