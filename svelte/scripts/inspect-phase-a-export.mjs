import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

const [summaryPath, mediaRoot] = process.argv.slice(2);
if (!summaryPath || !mediaRoot) {
  throw new Error('Usage: bun inspect-phase-a-export.mjs <run-summary.json> <demo-media-directory>');
}

const summary = await Bun.file(summaryPath).json();
if (!summary.export) throw new Error('This run has no downloadable export.');
const { export: run } = summary;
const manifest = await Bun.file(resolve(mediaRoot, 'manifest.json')).json();
const sourceFile = resolve(mediaRoot, basename(manifest.song.path));
const exportFile = resolve(dirname(summaryPath), run.storedAs);
const inspection = resolve(dirname(summaryPath), basename(summaryPath, '-summary.json') + '-inspection');
await mkdir(inspection, { recursive: true });

const exec = (program, args) => execFileSync(program, args, {
  maxBuffer: 32 * 1024 * 1024, windowsHide: true
});
const ffprobe = (args) => JSON.parse(exec('ffprobe', ['-v', 'error', ...args, '-of', 'json', exportFile]));
const ffmpeg = (args) => exec('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
const { streams, format } = ffprobe(['-count_frames', '-show_streams', '-show_format']);
const { packets } = ffprobe(['-show_packets', '-show_entries', 'packet=stream_index,pts_time,duration_time']);
const video = streams.find((stream) => stream.codec_type === 'video');
const audio = streams.find((stream) => stream.codec_type === 'audio');
if (!video || !audio) throw new Error('Download must have both video and audio.');

function packetSpan(stream) {
  const selected = packets.filter((packet) => packet.stream_index === stream.index && packet.pts_time !== undefined)
    .map(({ pts_time, duration_time }) => [Number(pts_time), Number(duration_time ?? 0)])
    .sort(([a], [b]) => a - b);
  return { count: selected.length, firstPts: selected[0][0],
    end: Math.max(...selected.map(([pts, duration]) => pts + duration)),
    intervalMs: [...new Set(selected.slice(1).map(([pts], i) => Math.round((pts - selected[i][0]) * 1000)))].sort() };
}

const decodedHashes = ffmpeg(['-i', exportFile, '-map', '0:v:0', '-f', 'framemd5', '-']).toString();
await Bun.write(resolve(inspection, 'decoded-framemd5.txt'), decodedHashes);
const hashes = decodedHashes.split('\n').filter((line) => /^\d+,/.test(line)).map((line) => line.split(',').at(-1).trim());
let longestRepeatedFrames = 1;
let repeatedFrames = 1;
for (let index = 1; index < hashes.length; index++) {
  repeatedFrames = hashes[index] === hashes[index - 1] ? repeatedFrames + 1 : 1;
  longestRepeatedFrames = Math.max(longestRepeatedFrames, repeatedFrames);
}

const sampleRate = 8000;
function audioSamples(path) {
  const buffer = ffmpeg(['-i', path, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(sampleRate),
    '-c:a', 'pcm_f32le', '-f', 'f32le', '-']);
  return new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
}

const reference = audioSamples(sourceFile);
const recording = audioSamples(exportFile);
function correlateAt(seconds) {
  const first = Math.round(seconds * sampleRate);
  const expected = Math.round((run.loop.startSeconds + seconds) * sampleRate);
  const width = Math.floor(sampleRate * .8);
  let best = { correlation: -Infinity, offsetMs: null };
  for (let shift = -sampleRate; shift <= sampleRate; shift += 2) {
    const source = expected + shift;
    if (source < 0 || source + width >= reference.length || first + width >= recording.length) continue;
    let dot = 0, powerSource = 0, powerRecording = 0;
    let sumSource = 0, sumRecording = 0;
    for (let index = 0; index < width; index += 4) {
      const a = reference[source + index], b = recording[first + index];
      dot += a * b;
      powerSource += a * a;
      powerRecording += b * b;
      sumSource += a;
      sumRecording += b;
    }
    const samples = Math.ceil(width / 4);
    const correlation = (dot - sumSource * sumRecording / samples) /
      Math.sqrt((powerSource - sumSource ** 2 / samples) * (powerRecording - sumRecording ** 2 / samples));
    if (correlation > best.correlation) best = { correlation, offsetMs: shift * 1000 / sampleRate };
  }
  return { seconds, ...best };
}

const audioAlignment = [2, 12, 22].map(correlateAt);
const audioPeak = recording.reduce((maximum, value) => Math.max(maximum, Math.abs(value)), 0);
const frameTimes = [0.5, 1.875, 1.958, 7, 12, 18, 23, 24.5];
for (const time of frameTimes) {
  ffmpeg(['-ss', String(time), '-i', exportFile, '-frames:v', '1', '-y',
    resolve(inspection, `frame-${String(time).padStart(6, '0')}.png`)]);
}
const digest = new Bun.CryptoHasher('sha256');
for await (const chunk of Bun.file(exportFile).stream()) digest.update(chunk);
const videoSpan = packetSpan(video);
const audioSpan = packetSpan(audio);
const receipt = {
  file: run.storedAs, sha256: digest.digest('hex'), container: format.format_name, duration: Number(format.duration),
  video: { codec: video.codec_name, width: video.width, height: video.height, averageFrameRate: video.avg_frame_rate,
    pixelFormat: video.pix_fmt, displayAspectRatio: video.display_aspect_ratio, decodedFrames: hashes.length,
    uniqueDecodedFrames: new Set(hashes).size, longestIdenticalFrameRun: longestRepeatedFrames, packets: videoSpan },
  audio: { codec: audio.codec_name, sampleRate: Number(audio.sample_rate), channels: audio.channels, peak: audioPeak,
    packets: audioSpan, sourceAlignment: audioAlignment, endMinusVideoMs: (audioSpan.end - videoSpan.end) * 1000 },
  loop: run.loop, wallMs: run.wallMs, secondsOfOutputPerWallSecond: Number(format.duration) / (run.wallMs / 1000),
  frameTimes
};
await Bun.write(resolve(inspection, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
