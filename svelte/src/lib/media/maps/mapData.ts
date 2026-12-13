export type MapKind = 'person' | 'depth';
export type EffectArea = 'all' | 'person' | 'background' | 'near' | 'far';
export const effectAreas = ['all', 'person', 'background', 'near', 'far'] as const;
export const MAP_FPS = 24;
export const maxSamples = 120 * MAP_FPS;
export interface ClipMap {
  kind: MapKind;
  width: number;
  height: number;
  duration: number;
  times: Float32Array<ArrayBuffer>;
  pixels: Uint8Array<ArrayBuffer>;
}

export function mapKind(area?: EffectArea): MapKind | undefined {
  if (area === 'person' || area === 'background') return 'person';
  if (area === 'near' || area === 'far') return 'depth';
}

/** Search by source PTS relative to the first decoded picture. Ramps, backward seeks and holds need no history. */
export function sampleIndex(times: Float32Array, seconds: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= seconds) lo = mid + 1;
    else hi = mid;
  }
  if (!lo || lo === times.length) return Math.max(0, lo - 1);
  return lo - 1 + (seconds - times[lo - 1]) / (times[lo] - times[lo - 1]);
}

export function validMap(map: ClipMap, kind: MapKind) {
  const { width, height, times, duration, pixels } = map;
  return map.kind === kind && Number.isInteger(width) && width > 0 && width <= 512 &&
    Number.isInteger(height) && height > 0 && height <= 512 &&
    Number.isFinite(duration) && duration > 0 && duration <= 121 &&
    times instanceof Float32Array && times.length > 0 && times.length <= maxSamples && times[0] === 0 &&
    times.every((t,i) => t < duration && (!i || times[i-1] < t)) &&
    pixels instanceof Uint8Array && pixels.length === times.length * width * height;
}

/** Average 4×4 blocks before caching, retaining fine edges with one byte
 * per texel. At most one full-resolution inference result is kept at a time. */
export function reduceAlpha(frame: Float32Array, width: number, height: number) {
  if (width % 4 || height % 4 || frame.length !== width * height) throw Error('Invalid matte dimensions.');
  const result = new Uint8Array(width * height / 16);
  let offset = 0;
  for (let y = 0; y < height; y += 4) {
    for (let x = 0; x < width; x += 4) {
      let sum = 0;
      for (let row = (y * width) + x, i = 0; i < 4; i++, row += width) {
        sum += frame[row] + frame[row + 1] + frame[row + 2] + frame[row + 3];
      }
      if (!Number.isFinite(sum)) throw Error('Invalid value in person map.');
      result[offset++] = Math.max(0, Math.min(255, Math.round(sum * (255 / 16))));
    }
  }
  return result;
}

// The matte is already an alpha. Inverse depth has no absolute scale. Estimate
// one robust black/white point for the entire shot, so the threshold doesn't
// pump with the extrema of each individual frame.
export function packMap(kind: MapKind, width: number, height: number, duration: number,
  times: number[], frames: (Uint8Array | Float32Array)[]): ClipMap {
  const count = width * height;
  if (!times.length || times.length > maxSamples || frames.length !== times.length ||
    frames.some(frame => frame.length !== count || (kind === 'person') !== (frame instanceof Uint8Array))) throw Error('Incomplete video map.');
  let low = 0, high = 1;
  if (kind === 'depth') {
    const sampled = [];
    for (const frame of frames) {
      for (let i = 0; i < count; i += 113) sampled.push(frame[i]);
    }
    sampled.sort((a, b) => a - b);
    low = sampled[Math.floor(sampled.length * .02)];
    high = sampled[Math.floor(sampled.length * .98)];
    if (!(high > low)) throw Error('No usable depth range in this shot.');
  }
  const pixels = new Uint8Array(times.length * count);
  const scale = 255 / (high - low);
  let offset = 0;
  for (const frame of frames) {
    if (frame instanceof Uint8Array) {
      pixels.set(frame, offset);
      offset += count;
      continue;
    }
    for (let i = 0; i < count; i++) {
      if (!Number.isFinite(frame[i])) throw Error('Invalid value in video map.');
      pixels[offset++] = Math.max(0, Math.min(255, Math.round((frame[i] - low) * scale)));
    }
  }
  const data = { kind, width, height, duration, times: Float32Array.from(times), pixels };
  if (!validMap(data, kind)) throw Error('Invalid video map timestamps.');
  return data;
}
