import { cacheKey, cacheMap, cachedMap } from './mapCache';
import { maxSamples, packMap, reduceAlpha, type MapKind } from './mapData';
import type { createInference } from './mapInference';

type Inference = Awaited<ReturnType<typeof createInference>>;
type Request = { kind: MapKind; file: Blob; cacheOnly: boolean };
let session: Inference | undefined;
let loaded: MapKind | undefined;

const status = (message: string) => self.postMessage({ message });

async function prepare({ kind, file, cacheOnly }: Request) {
  status('Checking this clip');
  const key = await cacheKey(file, kind);
  let data = await cachedMap(key, kind).catch(() => null);
  const hit = Boolean(data);
  let saved = hit;
  if (!data) {
    if (cacheOnly) return self.postMessage({ miss: true });
    if (!session || loaded !== kind) {
      await session?.dispose();
      session = undefined;
      const { createInference } = await import('./mapInference');
      session = await createInference(kind, status);
      loaded = kind;
    }
    const { sampleMapFrames } = await import('./mapFrames');
    const { run, width, height } = session;
    const times: number[] = [], frames: (Uint8Array | Float32Array)[] = [];
    const { duration } = await sampleMapFrames(file, width, height, async (pixels, seconds) => {
      if (times.length >= maxSamples) throw Error('Choose a clip under two minutes for this pass.');
      times.push(seconds);
      const values = await run(pixels);
      frames.push(kind === 'person' ? reduceAlpha(values, width, height) : values);
      if (times.length % 12 === 1) status('Source ' + seconds.toFixed(1) + ' s');
    });
    const divisor = kind === 'person' ? 4 : 1;
    data = packMap(kind, width / divisor, height / divisor, duration, times, frames);
    frames.length = 0;
    saved = await cacheMap(key, data).then(() => true, () => false);
  }
  // Move the final bytes to the app only after the complete map is usable.
  self.postMessage({ data, hit, saved }, { transfer: [data.pixels.buffer, data.times.buffer] });
}

// One sequential batch per worker. Playback, cancellation or batch completion
// terminates the worker, including its isolated inference device.
self.onmessage = (event: MessageEvent<Request>) => {
  prepare(event.data).catch(error => {
    self.postMessage({ error: error instanceof Error ? error.message : 'Map preparation failed.' });
  });
};
