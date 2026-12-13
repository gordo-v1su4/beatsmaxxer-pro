import type { ClipTiming } from './envelope';

export interface TimingTexture {
  view: GPUTextureView;
  encodeCopy?: (encoder:GPUCommandEncoder)=>void;
  pts: number;
  /** Selected picture in clip time, including any hold or loop wrap. */
  clipSeconds: number;
  requestedSeconds: number;
  width: number;
  height: number;
  effect: ClipTiming['effect'];
  samplePath?: 'cached-video-texture' | 'resident-frame-bank';
  sampler?: { controls: Record<string,number>; accentTime: number | null; jump: number; slice: number; slices: number };
}
// Metadata reads (scheduling, clocks, export) never copy atlas pixels.
// Stage a resident frame on the same encoder as its first actual consumer.
export function timingView(frame:TimingTexture|null|undefined,encoder:GPUCommandEncoder){
  frame?.encodeCopy?.(encoder);
  return frame?.view;
}

export type TimingTextureProvider = ((slotId: string) => TimingTexture | null) & {
  isDisabled?: (slotId: string) => boolean;
};
