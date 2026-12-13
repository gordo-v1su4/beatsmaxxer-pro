// Run on the desktop with the prepared Live Pulse workflow. Observe the actual
// selected events and Program draws without replacing the song or scheduler.
import assert from 'node:assert/strict';
import { openStudio, foreground } from './visible-redline.mjs';

const sources = ['midi', 'mix-onsets', 'vocals-onsets', 'stem-onsets', 'vocals-activity', 'mix-loudness'];
const dir = '.artifacts/music-video/qa/';
const duration = 12;

async function installInputProbe() {
  const resources = performance.getEntriesByType('resource');
  const lib = path => {
    const url = '/src/lib/' + path + '.ts';
    return import(resources.find(entry => new URL(entry.name).pathname === url)?.name ?? url);
  };
  const read = store => { let current; store.subscribe(value => current = value)(); return current; };
  const { audioEngine } = await lib('audio/AudioEngine');
  const { webGpuEngine } = await lib('rendering/webgpu/WebGpuEngine');
  const { performTimeSamplerFrames: bank } = await lib('runtime/PerformTimeSamplerFrames');
  const { liveScheduleRuntime } = await lib('timesampler/integration');
  const { beatAt, analysisBeatGrid } = await lib('stores/triggerLane');
  const { resolveTimingSignal } = await lib('stores/timingSignals');
  const { timingSettings } = await lib('stores/timing');
  const { midiChannels, pgmMidiChannelIds } = await lib('stores/midiChannels');
  const { performCutStatus } = await lib('runtime/pgm/PerformCutCues');
  const bpm = audioEngine.getAnalysisBpm(), grid = read(analysisBeatGrid);
  const counts = () => bank.diagnostics.assets.map(a => [a.ready, a.decodedFrames, a.uploadedFrames]);
  let run, cues;
  const configure = audioEngine.configurePgmSchedule;
  audioEngine.configurePgmSchedule = function (input) {
    cues = input.midiNotes;
    return configure.call(this, input);
  };
  audioEngine.subscribePgmSelection(module => {
    if (!run) return;
    const frame = liveScheduleRuntime.getFrame();
    const cue = frame.pgm.midiCueSeconds;
    run.changes.push({ module, cue, beat: beatAt(cue, grid, bpm),
      at: frame.transport.transportSeconds, wall: performance.now() });
  });
  const render = webGpuEngine.renderAll;
  webGpuEngine.renderAll = function (frame) {
    const value = render.call(this, frame);
    if (!run || !frame.playing) return value;
    run.time = frame.positionSeconds;
    run.hidden ||= document.hidden || !document.hasFocus();
    const pgm = webGpuEngine.getRenderDiagnostics().pgm;
    if (pgm?.renderedThisFrame && pgm.frameId === frame.frameId) {
      const { pts } = bank.diagnostics.selections.find(deck => deck.slot === pgm.sourceId) ?? {};
      run.frames.push({ t: run.time, wall: performance.now(), module: pgm.effectModuleId,
        hasVideo: pgm.hasVideo, fromBank: pgm.samplePath === 'resident-frame-bank',
        same: pts === pgm.sourceFramePts && Number.isFinite(pts) });
    }
    return value;
  };
  window.cutProof = {
    ready(source) {
      const status = read(performCutStatus);
      return status.label === source.replaceAll('-', ' ').toUpperCase() && status.count === cues?.length;
    },
    details() {
      const settings = read(timingSettings), source = settings.performCutSource;
      const selected = read(pgmMidiChannelIds);
      const channels = source === 'midi'
        ? read(midiChannels).filter(c => selected.includes(c.id)).map(c => ({ name: c.name, times: c.onsets }))
        : resolveTimingSignal({ ...settings.trigger, source, channel: 'all' }, bpm, 300).channels
          .map(c => ({ name: c.name, times: c.events.map(e => e.time) }));
      return { source, status: read(performCutStatus), channels, selected: cues.map(c => c.time) };
    },
    arm() { run = { before: counts(), changes: [], frames: [], hidden: false, time: 0 }; },
    current() { return run?.time; },
    end() { const trace = run; run = null; return { ...trace, after: counts() }; }
  };
  return { bpm, beats: grid.length, video: counts() };
}

function measure(info, trace) {
  const events = info.channels.flatMap(c => c.times);
  const has = (list, t) => list.some(v => Math.abs(t - v) < 1e-6);
  const cues = trace.changes.filter(c => c.at < duration).map(change => {
    const picture = trace.frames.find(f => f.wall >= change.wall);
    return { ...change, matched: has(events, change.cue) && has(info.selected, change.cue)
      && picture?.module === change.module, drawMs: picture ? (picture.t - change.cue) * 1000 : null };
  });
  const wrong = trace.frames.filter(f => !f.hasVideo || !f.fromBank || !f.same).length;
  const summary = {
    source: info.source, events: events.length, selected: info.selected.length,
    stray: info.selected.filter(t => !has(events, t)).length, cuts: cues.length,
    matched: cues.filter(c => c.matched).length, wrong, draws: trace.frames.length,
    minBeats: cues.length < 2 ? null : Math.min(...cues.slice(1).map((c, i) => c.beat - cues[i].beat)),
    worstDrawMs: cues.length ? Math.max(...cues.map(c => c.drawMs)) : null
  };
  return { cues, summary };
}

const { page, browser, load } = await openStudio();
const button = name => page.getByRole('button', { name, exact: true }).first();
const errors = [], report = [];
page.on('pageerror', error => errors.push(error.message));
try {
  await load('pulse');
  await button('LIVE RACK').waitFor();
  const setup = await page.evaluate(installInputProbe);
  assert.equal(setup.video.length, 12);
  assert(setup.video.every(([ready, decoded, uploaded]) => ready && decoded > 0 && uploaded > 0));
  for (const source of sources) {
    await foreground(page);
    await page.getByRole('button', { name: /CUTS & TIMING/ }).first().click();
    await page.getByLabel('Musical cut input', { exact: true }).first().selectOption(source);
    await page.waitForFunction(id => window.cutProof.ready(id), source);
    const info = await page.evaluate(() => window.cutProof.details());
    assert.equal(info.source, source);
    assert(!info.status.missing, info.status.missing);
    await page.screenshot({ path: dir + 'source-' + source + '.jpg', type: 'jpeg', quality: 84 });
    await button('Close Cuts and Timing').click();
    await page.locator('[data-bmx-pgm-rail]').getByRole('button', { name: /^PGM source 0:/ }).click();
    await page.waitForTimeout(260);
    await page.evaluate(() => window.cutProof.arm());
    await button('PLAY').click();
    await page.waitForFunction(t => window.cutProof.current() >= t, duration, { timeout: 30_000, polling: 100 });
    const trace = await page.evaluate(() => window.cutProof.end());
    await button('STOP').click();
    const { summary, cues } = measure(info, trace);
    await Bun.write(dir + 'source-' + source + '.json', JSON.stringify({ info, cues, trace, summary }));
    console.log(source, JSON.stringify(summary));
    assert.equal(trace.hidden, false, 'Keep the editor visible');
    assert.deepEqual(trace.before, trace.after, 'The frame bank changed during playback');
    assert.equal(summary.stray, 0, 'A scheduled cue moved off its source event');
    assert.equal(summary.wrong, 0, 'Program did not show the selected resident frame');
    assert(summary.cuts > 1 && summary.minBeats >= 1 - 1e-6, 'Expected separated musical cuts');
    assert.equal(summary.matched, summary.cuts, 'A change missed its event or first Program draw');
    report.push(summary);
  }
  assert.deepEqual(errors, []);
  await Bun.write(dir + 'live-inputs.json', JSON.stringify({ setup, duration, report }, null, 2));
  console.log('All six musical cut inputs passed');
} finally {
  await browser.close();
}
