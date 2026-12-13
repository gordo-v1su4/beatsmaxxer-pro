import { execFileSync } from 'node:child_process';

export const rate = 8000;
export function samples(file) {
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-map', '0:a:0',
    '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
}

// Find the strongest normalized correlation within 250 ms of each expected
// song position. Use content to detect a constant shift or drift even when
// MP4 packet timestamps are correct.
export function match(pcm, seconds, reference, referenceSeconds) {
  const at = Math.round(seconds * rate);
  const expected = Math.round(referenceSeconds * rate);
  let best = { correlation: -1, offsetMs: null };
  for (let shift = -rate / 4; shift <= rate / 4; shift++) {
    let xx = 0, yy = 0, xy = 0;
    for (let i = 0; i < rate / 2; i += 4) {
      const x = pcm[at + i], y = reference[expected + shift + i];
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const correlation = xy / Math.sqrt(xx * yy);
    if (correlation > best.correlation) best = { correlation, offsetMs: 1000 * shift / rate };
  }
  return { seconds, ...best };
}
