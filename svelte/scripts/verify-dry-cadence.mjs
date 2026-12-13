// Run from svelte with MAIN_URL and DEV_URL pointing at distinct local dev apps.
// Each window owns the GPU alone. No media paths or raw audio leave the browser.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { foreground, installAtlasProbe } from './visible-redline.mjs';
import { scoreCadence } from './score-perform.mjs';

const start = 36.82, end = 44.82, fps = 24;

// Runs in the active Vite page. Resolve exact module URLs to avoid obtaining
// different singleton stores after a hot update.
async function prepareDryRun({ start, end, label }) {
  const modules = performance.getEntriesByType('resource');
  const lib = path => import(modules.find(m => new URL(m.name).pathname === path)?.name ?? path);
  const read = store => { let value; store.subscribe(v => value = v)(); return value; };
  const { audioEngine: audio } = await lib('/src/lib/audio/AudioEngine.ts');
  const { webGpuEngine: gpu } = await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
  const { performTimeSamplerFrames: frames } = await lib('/src/lib/runtime/PerformTimeSamplerFrames.ts');
  const { liveScheduleRuntime: schedule } = await lib('/src/lib/timesampler/integration.ts');
  const { beatAt, analysisBeatGrid } = await lib('/src/lib/stores/triggerLane.ts');
  const { timingInput } = await lib('/src/lib/stores/timingSignals.ts');
  const { timingSettings } = await lib('/src/lib/stores/timing.ts');
  const { midiChannels, pgmMidiChannelIds } = await lib('/src/lib/stores/midiChannels.ts');
  const { arrangement, activeSectionIndex, autoClips } = await lib('/src/lib/stores/arrangement.ts');
  const { playbackWorkspace } = await lib('/src/lib/stores/rackUi.ts');
  const rack = await lib('/src/lib/stores/rack.ts');
  const pgm = await lib('/src/lib/stores/pgm.ts');
  const { fetchDemoCatalog } = await lib('/src/lib/runtime/demoWorkflow.ts');
  const manifest = await fetchDemoCatalog();
  const adapter = await navigator.gpu.requestAdapter();
  const canvas = document.querySelector('canvas[data-canvas-id="pgm"]');
  if (!adapter || adapter.info.isFallbackAdapter || /swiftshader|software|llvmpipe/i.test(adapter.info.architecture))
    throw Error('Hardware WebGPU required.');
  if (!canvas?.checkVisibility() || canvas.height < 480) throw Error('Keep Program visible at 480p or larger.');

  // Stock main's 12 GiB cap cannot fit the ten original 720p atlases.
  // Only raise its ceiling for this matched test. The candidate must ship
  // with the matching profile and prepare successfully on first load.
  const defaultLimit = read(timingSettings).budgetGiB;
  if (defaultLimit !== 16) {
    if (label !== 'main') throw Error('Candidate preset has the wrong capacity');
    timingSettings.update(settings=>({...settings,budgetGiB:16}));
  }
  const deadline = performance.now() + 150000;
  for (;;) {
    const { assets } = frames.diagnostics;
    if (frames.diagnostics.limit !== 16*2**30) {
      if (performance.now()>deadline) throw Error('Failed to select the matched memory limit');
      await new Promise(resolve=>setTimeout(resolve,100));
      continue;
    }
    const error = assets.find(a=>a.error)?.error;
    if (error) throw Error('Resident preparation failed. '+error);
    if (assets.length === 10 && assets.every(a => a.ready && !a.loading) && audio.decodedSong) break;
    if (performance.now() > deadline) throw Error('Expected ten resident demo assets and decoded song audio.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  // Verify the actual resident Files, not just the manifest names. Replace
  // file references with stable manifest indices in the captured evidence.
  const sources = new Map();
  for (const [file] of frames.entries) {
    const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    const hash = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
    const index = manifest.clips.findIndex(item => item.sha256 === hash && item.size === file.size);
    if (index < 0) throw Error('Resident source does not match the published demo.');
    sources.set(file, index);
  }
  if (new Set(sources.values()).size !== 10 || read(timingInput)?.sourceSha256 !== manifest.song.sha256)
    throw Error('The ten demo clips and their matching song are required.');
  const dry = params => Object.fromEntries(Object.entries(params).map(([id, p]) => [id, { ...p, mix: 0 }]));
  rack.moduleParams.update(dry);
  arrangement.update(list => list.map(s => s.deckSnapshot ? {
    ...s, deckSnapshot: { ...s.deckSnapshot, params: dry(s.deckSnapshot.params) }
  } : s));
  const sections = read(arrangement);
  const settings = read(timingSettings);
  const selected = read(pgmMidiChannelIds);
  const channels = read(midiChannels).filter(c => selected.includes(c.id));
  const onsets = channels.flatMap(c => c.onsets).filter(t => t >= start && t < end).sort((a,b) => a-b);
  const grid = read(analysisBeatGrid);
  const beat = time => beatAt(time, grid, audio.getAnalysisBpm());
  const boundaries = sections.filter((s,i) => i && s.clipGroupId !== sections[i-1].clipGroupId &&
    s.timeStartS >= start && s.timeStartS < end).map(s => s.timeStartS);
  const atlas = window.traceAtlas(frames.entries.values());
  const queue = gpu.getDevice().queue;
  const counters = () => frames.diagnostics.assets.map(a => ({
    id: a.id, decoded: a.decodedFrames, uploaded: a.uploadedFrames, ready: a.ready
  }));
  const { decodedSong: song, analyserFull, ctx } = audio;
  const pcm = new Float32Array(analyserFull.fftSize);
  let run, audioWindows;

  // Cross-correlate a few live, downmixed analyser windows against the
  // decoded song after Stop. Retain only level, offset and correlation.
  function compareAudio({ time, samples }) {
    const left = song.getChannelData(0), right = song.getChannelData(song.numberOfChannels > 1 ? 1 : 0);
    const origin = Math.round(time * song.sampleRate) - samples.length;
    let best = -1, offset = 0, energy = 0;
    for (const v of samples) energy += v * v;
    function test(shift) {
      let xy = 0, xx = 0, yy = 0;
      for (let i = 0; i < samples.length; i += 4) {
        const j = origin + shift + i, x = samples[i], y = left[j] + right[j];
        xy += x*y; xx += x*x; yy += y*y;
      }
      const c = xy / Math.sqrt(xx * yy);
      if (c > best) { best = c; offset = shift; }
    }
    const radius = Math.round(song.sampleRate * .12);
    for (let shift = -radius; shift <= radius; shift += 4) test(shift);
    const near = offset;
    for (let shift = near - 4; shift <= near + 4; shift++) test(shift);
    return { time, rms: Math.sqrt(energy / samples.length), correlation: best, offsetMs: 1000 * offset / song.sampleRate };
  }

  const submit = queue.submit, upload = queue.copyExternalImageToTexture;
  queue.submit = function(buffers) {
    const result = submit.call(this, buffers);
    atlas.submitted(buffers);
    if (run) run.submissions++;
    return result;
  };
  queue.copyExternalImageToTexture = function(...args) {
    if (run) run.uploads++;
    return upload.apply(this, args);
  };
  audio.subscribePgmSelection(module => {
    if (!run) return;
    const selection = schedule.getFrame();
    run.cuts.push({ module, cue: selection.pgm.midiCueSeconds, time: selection.transport.transportSeconds,
      beat: selection.transport.beatPosition, wall: performance.now() });
  });
  const render = gpu.renderAll;
  gpu.renderAll = function(frame) {
    const enter = performance.now(), before = run?.submissions;
    const result = render.call(this, frame);
    if (!run || !frame.playing) return result;
    const time = frame.positionSeconds, wall = performance.now();
    run.hidden ||= !document.hasFocus() || document.visibilityState !== 'visible';
    const last = run.updates.at(-1);
    run.updates.push({ time, enter, interval: last ? enter - last.enter : 0, submissions:run.submissions });
    if (time >= start + 1 + audioWindows.length * 2 && time < end) {
      analyserFull.getFloatTimeDomainData(pcm);
      audioWindows.push({ time: time + (ctx.currentTime - frame.contextTimeSeconds) * frame.playbackRate, samples: pcm.slice() });
    }
    const p = gpu.getRenderDiagnostics().pgm;
    if (p?.renderedThisFrame && p.frameId === frame.frameId) {
      const slot = p.sourceId, layer = read(rack.videoLayers)[slot], section = sections[read(activeSectionIndex)];
      const picture = frames.textureFor(slot, layer), previous = run.result.at(-1);
      run.result.push({ time, wall, dt: previous ? wall - previous.wall : 0, beat: frame.beatPosition,
        generation: frame.generation, submits: run.submissions, renderSubmits: run.submissions - before,
        slot, module: p.effectModuleId, program: read(pgm.pgmSource), asset: sources.get(layer?.file),
        expected: sources.get(section?.scene?.slots[slot]?.file), bank: section?.clipGroupId,
        path: p.samplePath, hasVideo: p.hasVideo, mix: p.mix, fps: p.targetFps,
        pts: p.sourceFramePts, selected: picture?.pts, texturePts: atlas.pts(picture?.view) });
    }
    return result;
  };
  window.dryCadence = {
    seek() { audio.seek(start); },
    positioned() { return Math.abs(audio.getState().time - start) < .01 && !audio.mediaElement.seeking; },
    arm() { audioWindows = []; run = { before: counters(), result: [], cuts: [], updates: [], hidden: false, uploads: 0, submissions: 0 }; },
    done() { return run?.updates.at(-1)?.time >= end; },
    finish() {
      const trace = { ...run, after: counters(), clock: audio.getProofPlaybackDiagnostics().sourceKind };
      run = null;
      return trace;
    },
    alignment() { return audioWindows.map(compareAudio); }
  };
  return {
    vendor: adapter.info.vendor, architecture: adapter.info.architecture, canvas: [canvas.width, canvas.height],
    defaultLimit, budgetGiB: settings.budgetGiB, usedBytes: frames.diagnostics.usedBytes,
    viewport: [innerWidth, innerHeight, devicePixelRatio], song: manifest.song.sha256, midi: manifest.midi.sha256,
    clips: manifest.clips.map(c => c.sha256), sections: sections.map(s => ({ bank: s.clipGroupId, at: s.timeStartS })),
    channels: channels.map(c => c.name.toLowerCase()).sort(), onsets, bpm: audio.getState().bpm,
    grid, accents: onsets.map(beat), boundaries: boundaries.map(beat),
    workspace: read(playbackWorkspace), linear: read(pgm.linearOrder), feel: read(pgm.feel), interval: read(pgm.intervalBeats),
    automatic: read(autoClips), preload: settings.preloadHeight, fps: settings.outputFps, source: settings.performCutSource ?? 'midi'
  };
}

export function summarizeDryTrace(setup, trace) {
  // Count ticks on the song's native grid. The fractional tick already in
  // progress at seek is observed but the first deadline is the next tick.
  const firstTick = Math.ceil(start * fps), count = Math.ceil(end * fps) - firstTick;
  const rows = trace.result.filter(r => r.time >= start - 1e-6 && r.time < end);
  const result = rows.filter(r => r.time >= firstTick / fps - 1e-8 && r.time < (firstTick + count) / fps - 1e-8)
    .map(r => ({ ...r, time: r.time - firstTick / fps }));
  const updates = trace.updates.filter(r => r.time >= start - 1e-6 && r.time < end);
  const cadence = scoreCadence({ result, updates }, undefined, count / fps);
  const banks = rows.filter((r,i) => r.bank !== rows[i-1]?.bank).map(r => ({ bank:r.bank, time:r.time }));
  const cues = trace.cuts.filter(c => c.time >= start && c.time < end).map(c => {
    const draw = trace.result.find(r => r.wall >= c.wall);
    return { cue:c.cue, module:c.module, slot:draw?.slot, asset:draw?.asset,
      midi:setup.onsets.some(t => Math.abs(c.cue - t) < 1e-6),
      beat:setup.accents[setup.onsets.findIndex(t => Math.abs(c.cue - t) < 1e-6)],
      shown:draw?.module === c.module, selectionMs:(c.time - c.cue)*1000,
      drawMs:draw ? (draw.time - c.cue)*1000 : null };
  });
  const stable = trace.before.length === 10 && trace.after.length === 10 && trace.before.every(a =>
    a.ready && a.decoded > 0 && a.uploaded > 0 && trace.after.some(b =>
      a.id === b.id && b.ready && b.decoded === a.decoded && b.uploaded === a.uploaded));
  const wrongSource = rows.filter(r => !r.hasVideo || r.path !== 'resident-frame-bank' || r.mix !== 0 ||
    r.fps !== fps || r.module !== r.program || !Number.isInteger(r.asset) || r.asset !== r.expected ||
    !Number.isFinite(r.pts) || r.pts !== r.selected || r.pts !== r.texturePts || r.renderSubmits < 1).length;
  const first = updates[0], last = updates.at(-1);
  const rate = updates.length > 1 ? (last.time - first.time)*1000/(last.enter - first.enter) : 0;
  // Count the authored verse/chorus picture change too, even when no
  // note fired on the boundary. Retain main's actual faster cadence.
  const beats = [...cues.map(c => c.beat), ...setup.boundaries].sort((a,b) => a-b);
  const gaps = beats.slice(1).map((beat,i) => beat - beats[i]).sort((a,b) => a-b);
  const minBeats = gaps[0], medianBeats = (gaps[Math.floor((gaps.length-1)/2)] + gaps[Math.floor(gaps.length/2)])/2;
  const badCues = cues.filter(c => !c.midi || !c.shown).length;
  const lateCues = cues.filter(c => c.drawMs > 1000/fps).length;
  const audioMatched = trace.audio.length === 4 && trace.audio.every(w => w.rms > 1e-5 && w.correlation > .7);
  const passed = !trace.hidden && stable && !trace.uploads && !wrongSource && !cadence.missingTicks &&
    !cadence.residentMisses && cadence.callbackStallsOver100ms === 0 &&
    banks.length === 2 && banks[0].bank === 'demo-verse' && banks[1].bank === 'demo-chorus' &&
    cues.length > 0 && !badCues && !lateCues && first?.time < start + 1/fps && last?.time > end - 1/fps &&
    audioMatched && trace.clock === 'decoded-buffer' && Math.abs(rate - 1) < .03;
  return { passed, banks, minBeats, medianBeats, observed:[first?.time,last?.time], rate, draws:rows.length, cadence,
    // Exclude any extra callbacks while the driver observes the end condition.
    stable, wrongSource, uploads:trace.uploads, totalSubmissions:last?.submissions ?? rows.at(-1)?.submits, audioMatched,
    audio:trace.audio, cues, badCues, lateCues };
}

async function captureWindow(label, url, dir, hooks) {
  const args = ['--start-maximized'];
  if (hooks.beforePerformance) args.push('--auto-select-tab-capture-source-by-title=BMX-Proof-' + label);
  const browser = await chromium.launch({ channel:'chrome', headless:false, args });
  try {
    const context = await browser.newContext({ viewport:null });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.name));
    page.on('console', m => {
      if (m.type() === 'error' || /validation error|device lost|uncaptured error/i.test(m.text())) errors.push('console error');
    });
    page.setDefaultTimeout(30000);
    await page.addInitScript(() => performance.setResourceTimingBufferSize(4096));
    await page.goto(url, { waitUntil:'domcontentloaded' });
    await page.bringToFront();
    const button = name => page.getByRole('button', { name, exact:true }).first();
    await button('WORKFLOW').waitFor();
    await page.getByRole('region', { name:'Beatsmaxxer Pro, loading' }).waitFor({ state:'hidden' });
    await foreground(page);
    await button('WORKFLOW').click();
    await button('REDLINE · COMPLETE PERFORM DEMO').click();
    await page.getByText(/2 clip banks.*ready/i).first().waitFor({ timeout:180000 });
    await page.getByLabel('Clip order', { exact:true }).first().selectOption('linear');
    await installAtlasProbe(page);
    const setup = await page.evaluate(prepareDryRun, { start, end, label });
    assert.deepEqual(setup.channels, ['bass','synth','vocals']);
    assert(setup.workspace === 'perform' && setup.linear && setup.interval === 1 && setup.feel === 0 &&
      setup.automatic && setup.source === 'midi' && setup.onsets.length && setup.fps === fps && setup.preload === 720);
    const passes = [];
    const hook = { page, context, label, dir, start, end, setup };
    const shot = name => page.screenshot({ path:resolve(dir, label + '-' + name + '.jpg'), type:'jpeg', quality:93 });
    const recording = await hooks.beforePerformance?.(hook);
    try {
      for (const pass of [1, 2]) {
        await foreground(page);
        await page.locator('[data-bmx-pgm-rail]').getByRole('button', { name:/^PGM source 0:/ }).click();
        await page.evaluate(() => window.dryCadence.seek());
        await page.waitForFunction(() => window.dryCadence.positioned());
        await shot('seek-' + pass);
        await page.evaluate(() => window.dryCadence.arm());
        await recording?.mark('Pass '+pass+' / seek to '+start+'s');
        await button('PLAY').click();
        await page.waitForFunction(() => window.dryCadence.done(), null, { timeout:20000, polling:50 });
        const trace = await page.evaluate(() => window.dryCadence.finish());
        await shot('chorus-' + pass);
        await recording?.mark('Pass '+pass+' / end');
        await button('STOP').click();
        trace.audio = await page.evaluate(() => window.dryCadence.alignment());
        const summary = summarizeDryTrace(setup, trace);
        passes.push(summary);
        await Bun.write(resolve(dir, label + '-' + pass + '.json'), JSON.stringify({ setup, trace, summary, errors }));
        console.log(label, pass, JSON.stringify({ ...summary, cues:summary.cues.length, errors }));
      }
    } finally {
      await hooks.afterPerformance?.({ ...hook, recording, passes });
    }
    return { label, setup, passes, errors };
  } finally {
    await browser.close();
  }
}

function comparePasses(a, b) {
  const different = (left,right) => left.filter(c => !right.some(r =>
    c.cue === r.cue && c.module === r.module && c.asset === r.asset));
  return { onlyFirst:different(a.cues,b.cues), onlySecond:different(b.cues,a.cues),
    chorusDeltaMs:1000*(b.banks[1]?.time - a.banks[1]?.time), rateDelta:b.rate - a.rate,
    audioOffsetDeltaMs:b.audio.map((window,i) => window.offsetMs - a.audio[i]?.offsetMs),
    drawDelta:b.draws - a.draws, submissionDelta:b.totalSubmissions - a.totalSubmissions };
}

export async function verifyDryCadence({ beforePerformance, afterPerformance } = {}) {
  const urls = [process.env.MAIN_URL, process.env.DEV_URL].map(value => {
    assert(value, 'Set MAIN_URL and DEV_URL to the two local Vite apps.');
    const url = new URL(value);
    assert(['http:','https:'].includes(url.protocol) && ['localhost','127.0.0.1'].includes(url.hostname) &&
      !url.username && !url.password, 'Only local Vite URLs are supported.');
    return url;
  });
  assert.notEqual(urls[0].origin, urls[1].origin, 'Use two separate local origins.');
  const dir = resolve(import.meta.dir, '../.artifacts/music-video/qa/dry-cadence', String(Date.now()));
  await mkdir(dir, { recursive:true });
  console.log('Dry cadence evidence', dir);
  const hooks = { beforePerformance, afterPerformance };
  const main = await captureWindow('main', urls[0].href, dir, hooks);
  const candidate = await captureWindow('candidate', urls[1].href, dir, hooks);
  const mismatches = ['song','midi','clips','sections','channels','onsets','bpm','grid','accents','boundaries','canvas','vendor','architecture','viewport','budgetGiB']
    .filter(key => JSON.stringify(main.setup[key]) !== JSON.stringify(candidate.setup[key]));
  const report = {
    start, end, fps, main, candidate, mismatches,
    comparison:main.passes.map((pass, index) => comparePasses(pass, candidate.passes[index])),
    replay:{ main:comparePasses(...main.passes), candidate:comparePasses(...candidate.passes) },
    pass:!mismatches.length && candidate.setup.boundaries.length === 1 &&
      candidate.passes.every(p => p.minBeats >= 1 - 1e-7) &&
      [main,candidate].every(run => !run.errors.length && run.passes.every(p => p.passed)),
    scope:'Browser submissions and copied program timestamps. Repeated timestamps are unclassified. Audio windows compare the analyser with the decoded song. Display scanout and speaker output are outside this measurement.'
  };
  await Bun.write(resolve(dir, 'summary.json'), JSON.stringify(report, null, 2));
  console.log('Dry cadence', report.pass ? 'PASS' : 'CHECK', JSON.stringify({ mismatches, minBeats:candidate.passes.map(p => p.minBeats), replay:report.replay }));
  if (!report.pass) process.exitCode = 1;
  return { dir, ...report };
}

if (import.meta.main) await verifyDryCadence();
