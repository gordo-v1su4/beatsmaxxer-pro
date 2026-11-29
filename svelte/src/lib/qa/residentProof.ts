export interface ResidentProofSnapshot {
  usedBytes: number;
  limit: number;
  assets: Array<{
    name: string; ready: boolean; loading: boolean; error: string | null;
    width: number; height: number; frames: number; bytes: number;
    decoderDisposed: boolean; decodedFrames: number; uploadedFrames: number;
  }>;
}

export interface ResidentFrameProof {
  frameId: number; pts: number; width: number; height: number;
}

/** Residency is proved by a stable preloaded set, not advancing HTML decoders. */
export function residentPreparationBlockers(
  prepared: ResidentProofSnapshot | undefined,
  observations: Array<ResidentProofSnapshot | undefined>,
  expectedNames: string[]
) {
  const blockers: string[] = [];
  if (!prepared || !observations.length) return ['resident preparation evidence is missing'];
  const valid = (value: ResidentProofSnapshot) => Number.isFinite(value.usedBytes) && value.usedBytes > 0 &&
    Number.isFinite(value.limit) && value.limit >= value.usedBytes &&
    value.assets.length === expectedNames.length &&
    new Set(value.assets.map(asset => asset.name)).size === expectedNames.length &&
    expectedNames.every(name => value.assets.some(asset => asset.name === name)) &&
    value.assets.every(asset => asset.ready && !asset.loading && !asset.error && asset.decoderDisposed &&
      [asset.width, asset.height, asset.frames, asset.bytes, asset.decodedFrames, asset.uploadedFrames].every(n => Number.isFinite(n) && n > 0) &&
      asset.decodedFrames === asset.frames && asset.uploadedFrames === asset.frames);
  if (!valid(prepared)) blockers.push('resident sources were not all ready within capacity before Play');
  for (const current of observations) {
    if (!current || !valid(current)) { blockers.push('resident readiness or capacity was lost during playback'); continue; }
    if (current.usedBytes !== prepared.usedBytes || current.limit !== prepared.limit || current.assets.some(asset => {
      const original = prepared.assets.find(item => item.name === asset.name);
      return !original || (['width','height','frames','bytes','decodedFrames','uploadedFrames'] as const)
        .some(key => asset[key] !== original[key]);
    })) blockers.push('resident assets decoded, uploaded or changed allocation during playback');
  }
  return [...new Set(blockers)];
}
