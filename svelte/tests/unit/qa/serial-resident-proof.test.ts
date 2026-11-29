import { describe, expect, test } from 'vitest';
import { validateSerialResidentObservation, type SerialResidentObservation } from '$lib/qa/serialResidentProof';

function observation(): SerialResidentObservation {
  const before = { bankId: 1, ready: true, decodedFrames: 240, uploadedFrames: 240, htmlPaused: true, sourceFrameId: 1, sourcePts: 0, width: 1280, height: 720 };
  return { before, after: { ...before, sourceFrameId: 25, sourcePts: 1 }, durationMs: 1000,
    frames: Array.from({ length: 24 }, (_, i) => ({ wall: i * 1000 / 24, renderFrameId: i + 10, sourceFrameId: i + 1, sourcePts: i / 24 })) };
}

describe('serial resident visual evidence', () => {
  test('accepts a prepared bank with distinct PGM source frames and paused HTML', () => {
    expect(validateSerialResidentObservation(observation())).toEqual([]);
  });
  test.each(['html', 'identity', 'decode', 'upload', 'frozen', 'redraw', 'gap', 'coverage'] as const)('rejects %s evidence', kind => {
    const value = observation();
    if (kind === 'html') value.after.htmlPaused = false;
    if (kind === 'identity') value.after.bankId++;
    if (kind === 'decode') value.after.decodedFrames++;
    if (kind === 'upload') value.after.uploadedFrames++;
    if (kind === 'frozen') value.frames = value.frames.slice(0, 1);
    if (kind === 'redraw') value.frames.forEach(f => { f.sourcePts = 0; f.sourceFrameId = 1; });
    if (kind === 'gap') value.frames[10].wall += 160;
    if (kind === 'coverage') value.frames.forEach(f => { f.wall /= 2; });
    expect(validateSerialResidentObservation(value).length).toBeGreaterThan(0);
  });
});
