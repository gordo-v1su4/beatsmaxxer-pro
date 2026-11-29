export interface ResidentProofSnapshot {
  usedBytes: number;
  limit: number;
  assets: Array<{
    id: number; name: string; ready: boolean; loading: boolean; error: string | null;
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
      Number.isInteger(asset.id) && asset.id > 0 &&
      [asset.width, asset.height, asset.frames, asset.bytes, asset.decodedFrames, asset.uploadedFrames].every(n => Number.isFinite(n) && n > 0) &&
      asset.decodedFrames === asset.frames && asset.uploadedFrames === asset.frames);
  if (!valid(prepared)) blockers.push('resident sources were not all ready within capacity before Play');
  for (const current of observations) {
    if (!current || !valid(current)) { blockers.push('resident readiness or capacity was lost during playback'); continue; }
    if (current.usedBytes !== prepared.usedBytes || current.limit !== prepared.limit || current.assets.some(asset => {
      const original = prepared.assets.find(item => item.name === asset.name);
      return !original || (['id','width','height','frames','bytes','decodedFrames','uploadedFrames'] as const)
        .some(key => asset[key] !== original[key]);
    })) blockers.push('resident assets decoded, uploaded or changed allocation during playback');
  }
  return [...new Set(blockers)];
}

export interface ResidentPresentedFrame {
  elapsedMs:number; pts:number; frameId:number; rate:number;
  samplePath:string; hasVideo:boolean;
}

/** Count source-image changes, so redrawing a frozen texture cannot prove motion. */
export function residentFrameCadenceBlockers(frames: ResidentPresentedFrame[] | undefined, observationMs:number) {
  if(!frames || frames.length<2)return ['distinct resident frame observations are missing'];
  let changes=0, lastChange=frames[0].elapsedMs;
  for(let index=0;index<frames.length;index++){
    const frame=frames[index], previous=frames[index-1];
    if(!frame.hasVideo || frame.samplePath!=='resident-frame-bank' || !Number.isFinite(frame.pts) || frame.pts<0 ||
      !Number.isInteger(frame.frameId) || frame.frameId<1 || frame.rate!==1 || !Number.isFinite(frame.elapsedMs) || frame.elapsedMs<0 ||
      (previous && frame.elapsedMs<=previous.elapsedMs))return ['resident presented-frame provenance is invalid'];
    if(previous && frame.pts!==previous.pts){changes++;lastChange=frame.elapsedMs;}
    if(frame.elapsedMs-lastChange>100 || (previous && frame.elapsedMs-previous.elapsedMs>100))return ['resident source image stalled for over 100ms'];
  }
  if(frames[0].elapsedMs>100 || observationMs-frames.at(-1)!.elapsedMs>100 ||
    frames.at(-1)!.elapsedMs-frames[0].elapsedMs<observationMs-200 || changes/(observationMs/1000)<18){
    return ['distinct resident source cadence fell below 18 fps or did not cover the observation'];
  }
  return [];
}
