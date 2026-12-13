// Compare untransposed sections before and after the live pitch and rate
// changes. Unmodified audio timestamps alone cannot detect a content slip.
import assert from 'node:assert/strict';
import { basename, join, resolve, sep } from 'node:path';
import { local, app, sha } from './studio-recording.mjs';
import { rate, samples, match } from './studio-audio-metrics.mjs';

const dir = resolve(process.argv[2] || '.');
assert(dir.startsWith(local + sep), 'Pass the local transport take directory');
const take = name => join(dir, name);
const { stereoStart, prep, raw, clicks, values } = await Bun.file(take('positions.json')).json();
assert(Number.isFinite(stereoStart) && values.length === 9);
assert.equal(await sha(take('transport.webm')), raw, 'Trace attached to a different take');
const catalog = process.env.DEMO_MEDIA_ROOT || join(app, '.artifacts/demo-media');
const { song } = await Bun.file(join(catalog, 'manifest.json')).json();
const path = join(catalog, basename(song.path));
assert.equal(await sha(path), song.sha256, 'Source song mismatch');
const file = take('transport-direct.weba');
const original = samples(path), stereo = samples(file);
const last = values.at(-1);
const before = match(original, prep.start + 1.25, stereo, (clicks[0].ms - stereoStart) / 1000 + 1.25);
const after = match(original, last.time + .4, stereo, (last.ms - stereoStart) / 1000 + .4);
const differenceMs = Math.abs(after.offsetMs - before.offsetMs);
assert(before.correlation > .85 && after.correlation > .85, 'The neutral passages do not match the song');
assert(differenceMs <= 1000 / 24, 'Audio drift exceeds a picture frame');
let minRms = Infinity;
const first = Math.ceil((clicks[0].ms + 500 - stereoStart) * rate / 1000);
const stop = Math.floor((clicks.at(-1).ms - 100 - stereoStart) * rate / 1000);
assert(stop <= stereo.length && stop - first >= rate * 14, 'Truncated direct sound');
for (let i = first; i + rate / 100 <= stop; i += rate / 100) {
  let energy = 0;
  for (let j = 0; j < rate / 100; j++) energy += stereo[i + j] ** 2;
  minRms = Math.min(minRms, Math.sqrt(energy * 100 / rate));
}
assert(minRms > .0001, 'Detected a silent ten-millisecond block in the chorus');
console.log({ before, after, differenceMs, minRms, directSha256: await sha(file) });
