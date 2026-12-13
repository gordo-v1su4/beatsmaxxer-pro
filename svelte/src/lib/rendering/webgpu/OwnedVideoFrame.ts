export interface OwnedVideoFrame {
  view: GPUTextureView;
  /** Copy the selected atlas region before the first draw that needs it. */
  encodeCopy?: (encoder:GPUCommandEncoder)=>void;
  pts: number;
  clipSeconds: number;
  frameId: number;
  width: number;
  height: number;
  rate?: number;
}
export type OwnedVideoFrameProvider = (sourceId: string) => OwnedVideoFrame | null;
