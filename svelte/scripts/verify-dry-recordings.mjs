// Identify changes in the *recorded* Program pane without looking at the
// scheduler or its queue submissions. This fixture has fixed desktop framing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve, sep } from 'node:path';
import { local, sha } from './studio-recording.mjs';

const directory = resolve(process.argv[2] || '.');
assert(directory.startsWith(local + sep), 'Supply the private folder containing main and candidate MP4s');
const catalog = process.env.DEMO_MEDIA_ROOT || resolve('.artifacts/demo-media');
const read = async file => JSON.parse(await readFile(file, 'utf8'));
const { clips } = await read(join(catalog, 'manifest.json'));
assert.equal(clips.length, 10, 'Use the Complete Perform Demo catalog for the dry comparison');
const cols = 24, rows = 14, stride = cols * rows;

function frames(file, crop = '') {
  const run = (program, args) => execFileSync(program, ['-v', 'error', '-threads', '3', ...args],
    { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  const gray = run('ffmpeg', ['-nostdin', '-xerror', '-i', file, '-map', '0:v:0', '-vf',
    crop + 'scale=' + cols + ':' + rows + ':flags=area,format=gray', '-fps_mode', 'passthrough',
    '-enc_time_base:v', 'demux', '-f', 'rawvideo', '-']);
  const { frames: stamps } = JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-show_entries',
    'frame=best_effort_timestamp_time', '-of', 'json', file]).toString());
  assert(stamps.length > 0 && stamps.length * stride === gray.length, basename(file) + ' frame count');
  return stamps.map((stamp, i) => {
    const pixels = gray.subarray(i * stride, (i + 1) * stride);
    const mean = pixels.reduce((sum, x) => sum + x, 0) / stride;
    const norm = Math.sqrt(pixels.reduce((sum, x) => sum + (x - mean) ** 2, 0));
    const vector = Float32Array.from(pixels, x => (x - mean) / Math.max(1e-5, norm));
    return { time: Number(stamp.best_effort_timestamp_time), vector };
  });
}

const references = [];
for (const clip of clips) {
  const file = join(catalog, basename(clip.path));
  assert.equal(await sha(file), clip.sha256, 'Catalog source changed');
  references.push(frames(file));
}

function identify({ vector, time }) {
  // Search every source independently. Only the captured pixels vote on the slot.
  let score = -Infinity, slot, source;
  for (const [index, pictures] of references.entries()) {
    for (const frame of pictures) {
      let dot = 0;
      for (let i = 0; i < stride; i++) dot += frame.vector[i] * vector[i];
      if (dot > score) {
        slot = index;
        score = dot;
        source = frame.time;
      }
    }
  }
  return { time, slot, score, source };
}

for (const name of ['main', 'candidate']) {
  const receipt = await read(join(directory, name + '.json'));
  assert.deepEqual(receipt.sources.clips, clips.map(c => c.sha256));
  const crop = name === 'main' ? 'crop=640:360:708:34,' : 'crop=640:360:710:38,';
  const screen = frames(join(directory, name + '.mp4'), crop);
  const seeks = receipt.actions.filter(a => a.action.includes('/ seek'));
  assert.equal(seeks.length, 2);
  for (const [pass, seek] of seeks.entries()) {
    // Leave room for the seek frame and stop before the next pass resets the rack.
    const begin = seek.ms / 1000 + 0.1;
    assert.equal(seek.songTime, 36.82);
    const captured = screen.filter(f => f.time >= begin && f.time < begin + 8.05).map(identify);
    assert(captured.length > 8 * 18, 'Insufficient captured frames');
    assert(captured.every(f => f.score > .85), 'Unrecognized source or unexpected crop');
    const sequence = captured.filter((frame, i) => !i || frame.slot !== captured[i - 1].slot);
    const chorus = sequence.find(frame => frame.slot >= 5);
    const order = sequence.map(f => f.slot);
    console.log(name, pass + 1, JSON.stringify({ order, chorus, confidence: Math.min(...captured.map(f => f.score)),
      changes: sequence.slice(1).map(f => f.time) }));
    assert(chorus && Math.abs(chorus.time - begin - 4) < .25, 'Unexpected bank entrance');
    assert.equal(order[0], 0);
    if (name === 'candidate') {
      assert.deepEqual(order, [0, 1, 2, 3, 4, 0, 5, 6, 7, 8, 9, 5], 'Unexpected cut or missing selection');
    }
  }
}
