import type { ClipMap, MapKind, EffectArea } from './mapData';
import { mapKind, sampleIndex } from './mapData';

const columns = 8, rows = 4, perLayer = columns * rows;

// Each layer holds 32 maps. Even two minutes at 24 fps fits the WebGPU
// minimum array limit. Clamp within a tile to avoid bleeding across cuts.
export const MAP_SHADER = `
@group(0) @binding(3) var maps:texture_2d_array<f32>;
fn mapValue(index:f32,uv:vec2f)->f32 {
  let grid=vec2f(${columns}.,${rows}.);
  let cell=vec2f(textureDimensions(maps))/grid;
  let offset=vec2f(f32(u32(index)%${columns}u),f32((u32(index)/${columns}u)%${rows}u));
  let safe=clamp(uv,.5/cell,1.-.5/cell);
  return textureSampleLevel(maps,linearSampler,(safe+offset)/grid,i32(index)/${perLayer},0.).r;
}

fn maskAmount(uv:vec2f)->f32 {
  let point=.5+(uv-.5)/fx.zoom;
  let value=mix(mapValue(floor(fx.sampleIndex),point),
                mapValue(ceil(fx.sampleIndex),point),fract(fx.sampleIndex));
  let mask=select(smoothstep(.06,.94,value),smoothstep(.23,.78,value),fx.depth>.5);
  return select(mask,1.-mask,fx.invert>.5);
}
`;

export type AreaMask = { view: GPUTextureView; sampleIndex: number; zoom: number; invert: boolean; depth: boolean };
type Atlas = { texture: GPUTexture; view: GPUTextureView; times: Float32Array; bytes: number };
const active = new Map<Blob, Partial<Record<MapKind, Atlas>>>();
export let mapRevision = 0;
let used = 0;
const limit = 384 * 1024 * 1024;

export function hasMap(source: Blob | string | undefined, kind: MapKind) {
  return !!source && typeof source !== 'string' && !!active.get(source)?.[kind];
}

let slots: (Blob | undefined)[] = [];
export function sourceForMap(slot: number) { return slots[slot]; }

export function syncMapSources(next: (Blob | undefined)[], retained: readonly { file: Blob }[] = []) {
  slots = next;
  const sources = new Set(next);
  for (const { file } of retained) sources.add(file);
  for (const [source, layers] of active) {
    if (sources.has(source)) continue;
    for (const layer of Object.values(layers)) {
      layer.texture.destroy();
      used -= layer.bytes;
    }
    active.delete(source);
    mapRevision++;
  }
}

export function uploadMap(device: GPUDevice, source: Blob, data: ClipMap) {
  if (hasMap(source, data.kind)) return;
  const { width, height, times, pixels, kind } = data;
  const pages = Math.ceil(times.length / perLayer);
  const bytes = columns * width * rows * height * pages;
  if (used + bytes > limit) throw Error('Map memory is full. Unload unused passes or select fewer clips.');
  const texture = device.createTexture({
    label: 'Prepared ' + kind, format: 'r8unorm',
    size: [columns * width, rows * height, pages],
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  });
  try {
    for (let i = 0; i < times.length; i++) {
      const origin = [i % columns * width, Math.floor(i / columns) % rows * height, Math.floor(i / perLayer)];
      device.queue.writeTexture({ texture, origin }, pixels.subarray(i * width * height, (i+1) * width * height),
        { bytesPerRow: width }, [width, height]);
    }
    const layers = active.get(source) ?? {};
    layers[kind] = { texture, view: texture.createView({ dimension:'2d-array' }), times, bytes };
    active.set(source, layers);
    used += bytes;
    mapRevision++;
  } catch (error) {
    texture.destroy();
    throw error;
  }
}

export type MapTime = { source?: string | Blob; seconds: number; zoom?: number };

export function maskFor(area: EffectArea, time: MapTime): AreaMask | undefined {
  const kind = mapKind(area);
  if (!kind || !time.source || typeof time.source === 'string' || !Number.isFinite(time.seconds)) return;
  const atlas = active.get(time.source)?.[kind];
  if (!atlas) return;
  return { view: atlas.view, sampleIndex: sampleIndex(atlas.times, time.seconds),
    zoom: time.zoom ?? 1, depth: kind === 'depth', invert: area === 'background' || area === 'far' };
}

// Reproduce the compositor's UV transforms. A two-source spatial wipe has
// no single valid matte, so leave only whole-frame inserts on those frames.
export function mapTime(source: MapTime['source'], seconds: number,
  scene?: { transition: string; progress: number } | null): MapTime | undefined {
  if (!source || !Number.isFinite(seconds)) return;
  let zoom = 1;
  if (scene && scene.progress > 0) {
    const p = scene.progress;
    if (scene.transition === 'Luma' || scene.transition === 'Whip') return;
    if (scene.transition === 'Jump cut') zoom += .32 * p;
    if (scene.transition === 'Match zoom') zoom += .42 * (p*p*(3-2*p)) ** 2;
  }
  return { source, seconds, zoom };
}
