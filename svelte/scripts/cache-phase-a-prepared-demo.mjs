import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const [baselineRaw, output, publicSite] = process.argv.slice(2);
if (!baselineRaw || !output || !publicSite) {
  throw new Error('Usage: bun cache-phase-a-prepared-demo.mjs <fallback-raw.json> <output-directory> <https-origin>');
}
const site = new URL(publicSite);
if (site.protocol !== 'https:') throw new Error('A public HTTPS application origin is required.');
const raw = await Bun.file(baselineRaw).json();
const jobPaths = [...new Set(raw.httpErrors.map(({ path }) => path))]
  .filter((path) => /^\/__api\/media\/demo\/jobs\/[a-f0-9]{64}$/.test(path));
if (!jobPaths.length) throw new Error('The raw run has no public demo job requests to replay.');
await mkdir(output, { recursive: true });

for (const path of jobPaths) {
  const response = await fetch(new URL(path, site.origin), {
    headers: { referer: site.origin + '/', 'sec-fetch-site': 'same-origin' },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`The public demo job returned HTTP ${response.status}.`);
  const job = await response.json();
  const artifact = job.artifact;
  if (job.id !== path.split('/').at(-1) || job.state !== 'ready' || !/^[a-f0-9]{64}$/.test(artifact?.sha256)
      || artifact.fps !== 96 || artifact.factor !== 4 || artifact.model !== 'rife-v4.6') {
    throw new Error('The public demo job did not supply the expected prepared media.');
  }
  const clip = await fetch(artifact.url, { signal: AbortSignal.timeout(120000) }).catch(() => null);
  if (!clip?.ok) throw new Error('The approved public demo clip could not be downloaded.');
  const bytes = await clip.arrayBuffer();
  const sha256 = new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
  if (sha256 !== artifact.sha256) throw new Error('The prepared demo clip failed its content-hash check.');
  const metadata = { ...job, artifact: { ...artifact, url: 'local-replay', objectKey: 'local-replay/' + sha256 } };
  await Bun.write(resolve(output, sha256 + '.mp4'), bytes);
  await Bun.write(resolve(output, job.id + '.json'), JSON.stringify(metadata, null, 2) + '\n');
  console.log(JSON.stringify({ sha256, bytes: bytes.byteLength, fps: artifact.fps, factor: artifact.factor }));
}
