// Decode the actual loop downloads from CHECK_EXPORTS=1 verify-auto-edit.mjs.
// This runs after Chrome closes, away from the real-time playback path.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { local, app, sha } from './studio-recording.mjs';

const qa = join(local, 'qa');
const catalog = process.env.DEMO_MEDIA_ROOT || join(app, '.artifacts/demo-media');
const { song } = await Bun.file(join(catalog, 'manifest.json')).json();
const reference = join(catalog, basename(song.path));
assert.equal(await sha(reference), song.sha256, 'Wrong song for this export test');
const { workflow: { edit } } = await Bun.file(join(qa, 'edit.workflow.json')).json();
const seam = edit.cues.find(c => ![8, 9, 10].includes(c.slot)).at;
assert(Math.abs(seam - 69.625729) < .01 && edit.beat > 0, 'Unexpected edit');
const start = seam - 16 * edit.beat;
const fps = 24, frameCount = Math.round(32 * edit.beat * fps);
const options = { windowsHide: true, maxBuffer: 32 * 1024 * 1024 };
const decode = (file, ...args) => execFileSync('ffmpeg',
  ['-v', 'error', '-nostdin', '-xerror', '-i', file, ...args, '-'], options);
const rate = 8000;
function samples(file) {
  const pcm = decode(file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 'f32le');
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
}
const original = samples(reference);

// Find the strongest normalized correlation within 250 ms of each expected
// song position. Use content to detect a constant shift or drift even when
// MP4 packet timestamps are correct.
function match(pcm, seconds) {
  const at = Math.round(seconds * rate);
  const expected = Math.round((start + seconds) * rate);
  let best = { correlation: -1, offsetMs: null };
  for (let shift = -rate / 4; shift <= rate / 4; shift++) {
    let xx = 0, yy = 0, xy = 0;
    for (let i = 0; i < rate / 2; i += 4) {
      const x = pcm[at + i], y = original[expected + shift + i];
      xx += x * x;
      yy += y * y;
      xy += x * y;
    }
    const correlation = xy / Math.sqrt(xx * yy);
    if (correlation > best.correlation) best = { correlation, offsetMs: 1000 * shift / rate };
  }
  return { seconds, ...best };
}

const reports = [];
for (const label of ['intercut-dry', 'jump', 'musical-fx', 'intercut-fx']) {
  const file = join(qa, 'redline-' + label + '.mp4');
  const { streams, frames } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,width,height,channels,duration:frame=media_type,best_effort_timestamp_time',
    '-of', 'json', file
  ], options).toString());
  const video = streams.find(s => s.codec_name === 'h264');
  const audio = streams.find(s => s.codec_name === 'aac');
  assert(video?.width === 1280 && video.height === 720 && audio?.channels === 2, label);
  assert(Math.abs(Number(video.duration) - Number(audio.duration)) <= 1 / fps, label + ' A/V duration');
  const pts = frames.filter(f => f.media_type === 'video').map(f => Number(f.best_effort_timestamp_time));
  assert.equal(pts.length, frameCount, label);
  assert(pts.every((t, i) => Math.abs(t - i / fps) < .0001), label + ' presentation timestamps');
  const pcm = samples(file);
  const alignment = [1, 7.5, 13.5].map(s => match(pcm, s));
  assert(alignment.every(a => a.correlation > .8 && Math.abs(a.offsetMs) <= 1000 / fps),
    label + ' song alignment ' + JSON.stringify(alignment));
  const images = decode(file, '-map', '0:v:0', '-vf', 'scale=64:36,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo');
  const stride = 64 * 36;
  assert.equal(images.length, frameCount * stride);
  for (let i = 0; i < frameCount; i++)
    assert(images.subarray(i * stride, (i + 1) * stride).some(x => x > 24), label + ' blank frame ' + i);
  const aac = decode(file, '-map', '0:a:0', '-c:a', 'copy', '-f', 'adts');
  reports.push({ label, video: createHash('sha256').update(images).digest('hex'),
    audio: createHash('sha256').update(aac).digest('hex'), pts, alignment });
  console.log(label, pts.length, pts[0], pts.at(-1), alignment.map(a => a.offsetMs));
}
assert.equal(new Set(reports.map(r => r.audio)).size, 1, 'AAC payload changed between visual recipes');
assert.equal(new Set(reports.map(r => r.video)).size, reports.length, 'Two recipes produced identical video');
await Bun.write(join(qa, 'decoded-studio-exports.json'), JSON.stringify({ start, seam, fps, reports }, null, 2));
console.log('PASS · four distinct decoded loops with identical AAC, song alignment and 24 fps cadence');
