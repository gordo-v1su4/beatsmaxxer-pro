export interface OwnedVideoFrame {
  view: GPUTextureView;
  pts: number;
  frameId: number;
  width: number;
  height: number;
  rate?: number;
}
export type OwnedVideoFrameProvider = (sourceId: string) => OwnedVideoFrame | null;
