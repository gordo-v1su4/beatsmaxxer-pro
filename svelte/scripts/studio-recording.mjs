// A real Chrome tab with its own audio. Never capture a monitor, microphone,
// browser chrome or a running user's session. All files go under .artifacts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foreground } from './visible-redline.mjs';

export const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const local = join(app, '.artifacts/music-video');
const git = (...args) => execFileSync('git', args, {cwd: app, encoding:'utf8'}).trim();
export async function sha(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function checkSources() {
  const originals = process.env.DEMO_MEDIA_ROOT || join(app, '.artifacts/demo-media');
  const manifest = JSON.parse(await readFile(join(originals, 'manifest.json'), 'utf8'));
  const shots = JSON.parse(await readFile(join(app, 'src/lib/studio/selects.json'), 'utf8'));
  assert.equal(shots.length, 12);
  const files = [manifest.song, manifest.midi, manifest.analysis, ...shots];
  for (const asset of files) {
    const file = asset.path ? join(originals, basename(asset.path)) : join(local, 'prepared', asset.name);
    assert.equal(await sha(file), asset.sha256, 'Mismatched input '+asset.name);
  }
  return files.map(({name,sha256}) => ({name,sha256}));
}

export async function beginRecording({page, label, dir, sources, revision}) {
  assert(/^[a-z0-9-]+$/.test(label));
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(page.url()).hostname));
  assert(resolve(dir).startsWith(local + (process.platform === 'win32' ? '\\' : '/')));
  await mkdir(dir, {recursive:true});
  await foreground(page);
  const title = 'BMX-Proof-'+label;
  const meta = {
    label, revision: revision || git('rev-parse', 'HEAD'),
    recorder: git('rev-parse','HEAD'),
    changes: git('status','--porcelain','--untracked-files=normal'),
    sources, browser:page.context().browser().version(),
    recordedAt:new Date().toISOString(), actions:[]
  };
  assert(!meta.changes || process.env.RECORD_REHEARSAL === '1', 'Commit the tested tree before recording');
  const handle = crypto.randomUUID();
  meta.capture = await page.evaluate(async ({title,handle}) => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter || adapter.info.isFallbackAdapter || /swiftshader|software|llvmpipe/i.test(adapter.info.architecture))
      throw Error('A real WebGPU adapter is required');
    const titleBefore = document.title;
    document.title = title;
    navigator.mediaDevices.setCaptureHandleConfig({handle, permittedOrigins:[location.origin]});
    const stream = await Promise.race([
      navigator.mediaDevices.getDisplayMedia({
        preferCurrentTab:true, selfBrowserSurface:'include', surfaceSwitching:'exclude',
        systemAudio:'exclude', monitorTypeSurfaces:'exclude',
        video:{frameRate:{ideal:30,max:30}, width:{ideal:1920}, height:{ideal:1080}},
        audio:{suppressLocalAudioPlayback:false}
      }),
      new Promise((_,reject)=>setTimeout(()=>reject(Error('Tab capture timed out')),12000))
    ]);
    document.title = titleBefore;
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    const settings = video.getSettings();
    if (settings.displaySurface !== 'browser' || video.getCaptureHandle()?.handle !== handle || !audio) {
      stream.getTracks().forEach(track=>track.stop());
      throw Error('Only this tab and its audio may be recorded');
    }
    // Keep the initial silence on the same clock as the picture through loading.
    const ctx = new AudioContext({sampleRate:48000});
    const input = ctx.createMediaStreamSource(stream);
    const destination = ctx.createMediaStreamDestination();
    input.connect(destination);
    await ctx.resume();
    const mimeType = 'video/webm;codecs=vp9,opus';
    const recorder = new MediaRecorder(new MediaStream([video,...destination.stream.getAudioTracks()]),
      {mimeType, videoBitsPerSecond:10000000, audioBitsPerSecond:192000});
    // Chrome resizes this tab twice when its sharing banner appears. Wait
    // for a full-resolution frame so the WebM has a single stable size.
    const preview = document.createElement('video');
    preview.muted = true;
    preview.srcObject = new MediaStream([video]);
    await preview.play();
    await new Promise(resolve=>setTimeout(resolve,900));
    const pixels = [preview.videoWidth, preview.videoHeight];
    preview.pause();
    preview.srcObject = null;
    const chunks = [], issues = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onerror = e => issues.push(e.error.name);
    const lost = () => issues.push('lost foreground');
    const hidden = () => { if (document.hidden) issues.push('hidden tab'); };
    addEventListener('blur',lost);
    document.addEventListener('visibilitychange',hidden);
    const start = performance.now();
    recorder.start(500);
    window.studioProof = {
      start,
      finish: () => new Promise(resolve => {
        removeEventListener('blur', lost);
        document.removeEventListener('visibilitychange', hidden);
        const elapsedMs = performance.now() - start;
        recorder.onstop = () => {
          stream.getTracks().forEach(track=>track.stop());
          ctx.close();
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob(chunks,{type:mimeType}));
          link.download = 'studio-proof.webm';
          link.click();
          resolve({elapsedMs,issues});
        };
        recorder.stop();
      })
    };
    return {displaySurface:settings.displaySurface, ownTab:true, mimeType, audio:audio.getSettings().sampleRate,
      width:innerWidth, height:innerHeight, dpr:devicePixelRatio, pixels,
      gpu:[adapter.info.vendor,adapter.info.architecture]};
  }, {title,handle});

  async function mark(action) {
    await foreground(page);
    const snapshot = await page.evaluate(async () => {
      const find = path => performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === path)?.name;
      const audioUrl = find('/src/lib/audio/AudioEngine.ts');
      const engineUrl = find('/src/lib/rendering/webgpu/WebGpuEngine.ts');
      const engine = engineUrl && (await import(engineUrl)).webGpuEngine;
      const state = audioUrl && (await import(audioUrl)).audioEngine.getState();
      return {ms:Math.round(performance.now()-window.studioProof.start), songTime:state?.time, playing:state?.playing,
        source:engine?.getRenderDiagnostics().pgm?.sourceId, view:document.querySelector('.workspace-tabs [aria-pressed="true"]')?.innerText};
    });
    meta.actions.push({action,...snapshot});
    console.log(label,snapshot.ms,action,snapshot.songTime?.toFixed(3),snapshot.source);
  }
  async function finish() {
    await mark('End');
    const [download, result] = await Promise.all([
      page.waitForEvent('download', {timeout:15000}),
      page.evaluate(()=>window.studioProof.finish())
    ]);
    const raw = join(dir,label+'.webm');
    await download.saveAs(raw);
    assert.equal(await download.failure(),null);
    const receipt = {...meta,...result, rawSha256:await sha(raw)};
    await writeFile(join(dir,label+'.json'),JSON.stringify(receipt,null,2)+'\n');
    assert.deepEqual(result.issues,[]);
    assert.equal(git('rev-parse','HEAD'),meta.recorder);
    assert.equal(git('status','--porcelain','--untracked-files=normal'),meta.changes);
    return receipt;
  }
  return {mark,finish};
}
