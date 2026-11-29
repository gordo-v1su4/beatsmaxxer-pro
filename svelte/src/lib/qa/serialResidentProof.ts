/** Facts read from the resident asset and the PGM render, never HTML playback clocks. */
export interface SerialResidentFrame {
  bankId: number;
  ready: boolean;
  decodedFrames: number;
  uploadedFrames: number;
  htmlPaused: boolean;
  sourceFrameId: number;
  sourcePts: number;
  width: number;
  height: number;
}

export interface SerialResidentObservation {
  before: SerialResidentFrame;
  after: SerialResidentFrame;
  frames: Array<{ wall: number; renderFrameId: number; sourceFrameId: number; sourcePts: number }>;
  durationMs: number;
}

export function validateSerialResidentObservation(observation: SerialResidentObservation): string[] {
  const failures: string[] = [];
  const { before, after, frames, durationMs } = observation;
  for (const frame of [before, after]) {
    if (!frame.ready || !Number.isSafeInteger(frame.bankId) || frame.bankId < 1) failures.push('resident bank not ready');
    if (!frame.htmlPaused) failures.push('resident HTML playback resumed');
    if (!Number.isFinite(frame.sourcePts) || frame.sourcePts < 0 || frame.sourceFrameId < 1) failures.push('resident source frame missing');
    if (!(frame.width > 0 && frame.height > 0 && frame.decodedFrames > 0 && frame.uploadedFrames > 0)) failures.push('resident frame allocation missing');
  }
  if (before.bankId !== after.bankId) failures.push('resident bank replaced');
  if (before.decodedFrames !== after.decodedFrames || before.uploadedFrames !== after.uploadedFrames) failures.push('resident decoding or upload during playback');
  if (before.width !== after.width || before.height !== after.height) failures.push('resident dimensions changed');
  if (!Number.isFinite(durationMs) || durationMs < 750) failures.push('resident observation too short');
  if (frames.length < durationMs / 1000 * 24 * .85) failures.push('resident distinct source cadence below 24 fps tolerance');
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index], previous = frames[index - 1];
    if (!Number.isFinite(frame.wall) || !Number.isFinite(frame.sourcePts) || frame.sourceFrameId < 1 || !Number.isFinite(frame.renderFrameId)) failures.push('resident cadence frame invalid');
    if (previous && (frame.wall <= previous.wall || frame.renderFrameId <= previous.renderFrameId || frame.sourceFrameId === previous.sourceFrameId || frame.sourcePts === previous.sourcePts)) failures.push('resident source frame did not advance');
    if (previous && frame.wall - previous.wall > 150) failures.push('resident source frame gap above 150ms');
  }
  if (frames.length > 1 && frames.at(-1)!.wall - frames[0].wall < durationMs - 150) failures.push('resident cadence does not cover observation');
  return [...new Set(failures)];
}
