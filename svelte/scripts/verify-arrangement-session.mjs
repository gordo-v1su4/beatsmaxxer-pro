// From svelte/, run bun scripts/verify-arrangement-session.mjs with DEV_URL
// pointing at the local Vite server. FULL_SONG=1 adds an uninterrupted take.
// RECORD_STUDIO=1 captures just the short editing and replay session.
// All edits use controls in a fresh foreground Chrome profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { foreground, installAtlasProbe, openStudio } from './visible-redline.mjs';

const full = process.env.FULL_SONG === '1';
const capture = process.env.RECORD_STUDIO === '1';
const dir = resolve('.artifacts/music-video/qa/arrangement-' + Date.now());
let recording;
// Leave settled edits readable in an uninterrupted screen capture. During
// playback, the audio clock alone paces the cut and loop assertions.
const showEdit = (ms = 750) => recording && page.waitForTimeout(ms);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const report = {
  revision: git('rev-parse', 'HEAD'), dirty: git('status', '--short').split('\n').filter(Boolean),
  full, capture, runs: {}, previews: {}, errors: [], failures: []
};
await mkdir(dir, { recursive: true });
const save = (name, value) => writeFile(dir + '/' + name + '.json', JSON.stringify(value, null, 2));
const { browser, page, load } = await openStudio(capture
  ? ['--auto-select-tab-capture-source-by-title=BMX-Proof-arrangement'] : []);
const button = name => page.getByRole('button', { name, exact: true }).first();
const click = name => button(name).click();
const mode = name => page.getByRole('radiogroup', { name: 'Arrangement transport mode' })
  .getByRole('radio', { name: new RegExp('^' + name) }).click();
const state = () => page.evaluate(() => window.sessionProbe.state());
const shot = name => page.screenshot({ path: dir + '/' + name + '.jpg', quality: 90 });
const workspace = async name => {
  await page.getByRole('group', { name: 'Workspace', exact: true })
    .getByRole('button', { name, exact: true }).click();
  await page.locator(name === 'ARRANGE' ? '.arr-ruler' : '.pgm-hud-clock').waitFor();
};
function check(ok, message) {
  if (!ok) {
    report.failures.push(message);
    console.error('FAIL', message);
  }
}
page.on('pageerror', error => report.errors.push(error.message));
page.on('console', message => {
  if (message.type() === 'error' || /validation error|device lost|uncaptured error/i.test(message.text()))
    report.errors.push(message.text().slice(0, 260));
});

// Resolve the Vite instances already serving the UI. Observe real renderer
// submissions and decoded canvas pixels independently. No QA playback setters.
async function observe() {
  await installAtlasProbe(page);
  await page.evaluate(async () => {
    const lib = file => {
      const path = '/src/lib/' + file + '.ts';
      return import(performance.getEntriesByType('resource').find(r => new URL(r.name).pathname === path)?.name ?? path);
    };
    const [a, rack, transport, scale, sections, { audioEngine: audio }, { webGpuEngine: gpu },
      { performTimeSamplerFrames: pool }, { analysisBeatGrid }, { RACK_SLOT_IDS: slots },
      { outputRack }, { timingSettings }] = await Promise.all([
      'stores/arrangement', 'stores/rack', 'arrangement/transportMode', 'arrangement/timelineScale',
      'arrangement/sectionBounds', 'audio/AudioEngine', 'rendering/webgpu/WebGpuEngine',
      'runtime/PerformTimeSamplerFrames', 'stores/triggerLane', 'modules/rackSlots',
      'modules/outputRack', 'stores/timing'
    ].map(lib));
    function read(store) {
      let value;
      store.subscribe(v => { value = v; })();
      return value;
    }
    const assets = () => {
      const { assets, usedBytes, limit } = pool.diagnostics;
      return { usedBytes, limit, assets: assets.map(({ id, name, fps, ready, decoderDisposed, decodedFrames, uploadedFrames }) =>
        ({ id, name, fps, ready, decoderDisposed, decodedFrames, uploadedFrames })).sort((x, y) => x.id - y.id) };
    };
    const state = () => {
      const { time, bpm, duration, playing, trackName } = audio.getState();
      const grid = read(analysisBeatGrid), arr = read(a.arrangement), starts = read(a.sectionStarts);
      const bounds = replay => sections.resolveSectionBounds(arr, starts, grid, bpm, replay);
      const replay = bounds(true);
      const bands = bounds(false).map((b, i) => {
        const s = arr[i], snapshot = s.deckSnapshot;
        const bank = snapshot?.bank ?? s.bank;
        return { ...b, recalled: replay[i].startSeconds, kind: s.kind, bars: s.bars, group: s.clipGroupId,
          modules: [...bank.top, ...bank.bottom],
          clips: slots.map(id => (snapshot?.scene ?? s.scene)?.slots[id]?.name),
          dry: snapshot?.params && Object.values(snapshot.params).every(p => p.mix === 0) };
      });
      const total = read(a.arrangementTotalSteps);
      const timeline = scale.songTimeline(Math.max(duration, ...bands.map(b => b.endSeconds)), grid, bpm);
      return {
        time, bpm, duration, playing, trackName, gridOrigin: grid[0], beats: grid.length,
        timeline: timeline.durationSeconds, mode: read(transport.arrangementMode),
        override: read(transport.arrangementOverridden), loop: read(a.arrangementLoopRegion),
        selected: [...read(a.selectedArrangementSections)], bands, autoBank: read(a.autoBank),
        dry: read(outputRack).bypass, remap: read(timingSettings).performRemapping,
        occupancy: read(a.arrangementClips), marks: read(a.arrangementTriggers).map(m =>
          ({ ...m, step: scale.secondsToCutStep(m.seconds, grid, bpm, total) })),
        cuts: read(a.cuts).map(c => ({ ...c, at: c.timeSeconds ?? scale.stepSeconds(c.step, grid, bpm) })),
        resident: assets()
      };
    };
    const atlas = window.traceAtlas(pool.entries.values());
    const queue = gpu.getDevice().queue, submit = queue.submit, upload = queue.copyExternalImageToTexture;
    let current, paused;
    queue.submit = function (buffers) {
      const result = submit.apply(this, arguments);
      atlas.submitted(buffers);
      return result;
    };
    queue.copyExternalImageToTexture = function () {
      if (current) current.uploads++;
      return upload.apply(this, arguments);
    };
    const render = gpu.renderAll;
    gpu.renderAll = function (frame) {
      const value = render.apply(this, arguments);
      const run = current;
      const t = frame.positionSeconds;
      if (frame.playing) {
        paused = null;
        if (!run) return value;
        if (!document.hasFocus() || document.visibilityState !== 'visible') run.hidden = true;
        if (run.time != null && t < run.time - 0.5) run.wraps.push([run.time, t, frame.reason]);
        run.time = t;
      }
      const d = gpu.getRenderDiagnostics().pgm;
      if (!d?.renderedThisFrame || d.frameId !== frame.frameId) return value;
      const layer = read(rack.videoLayers)[d.sourceId], texture = pool.textureFor(d.sourceId, layer);
      const draw = {
        t, generation: frame.generation, at: performance.now(), mode: read(transport.arrangementMode),
        section: read(a.activeSectionIndex), slot: slots.indexOf(d.sourceId), clip: layer?.name,
        module: d.effectModuleId, mix: d.mix, pts: d.sourceFramePts,
        resident: !!d.hasVideo && d.samplePath === 'resident-frame-bank' && !!texture,
        copied: !!texture && texture.frameId === d.sourceFrameId && atlas.pts(texture.view) === d.sourceFramePts
      };
      if (frame.playing) run.rows.push(draw);
      else paused = draw;
      return value;
    };
    async function receive(reader, run) {
      const ctx = new OffscreenCanvas(48, 27).getContext('2d', { willReadFrequently: true });
      for (;;) {
        const { value: image, done } = await reader.read();
        if (done) break;
        try {
          if (current !== run || run.time == null || !audio.getState().playing) continue;
          ctx.drawImage(image, 0, 0, 48, 27);
          const data = ctx.getImageData(0, 0, 48, 27).data;
          let peak = 0;
          for (let j = 0; j < data.length; j += 4) peak = Math.max(peak, data[j], data[j+1], data[j+2]);
          run.pixels.push({ t: run.time, timestamp: image.timestamp, peak });
        } finally { image.close(); }
      }
    }
    let stream;
    window.sessionProbe = {
      state,
      get paused() { return paused; },
      get time() { return current?.time; },
      get wraps() { return current?.wraps.length; },
      start(id) {
        const canvas = gpu.getCanvas(id);
        if (!canvas?.checkVisibility() || !canvas.clientWidth || current) throw Error('Expected a visible ' + id);
        const track = canvas.captureStream().getVideoTracks()[0];
        const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable.getReader();
        current = { setup: state(), canvas: id, uploads: 0, hidden: false, rows: [], pixels: [], wraps: [] };
        stream = { track, reader, done: receive(reader, current) };
      },
      async finish() {
        const run = current;
        current = null;
        stream.track.stop();
        await stream.reader.cancel();
        await stream.done;
        return { ...run, after: assets() };
      }
    };
  });
}

const at = (t, timeout = 9000) => page.waitForFunction(n => window.sessionProbe.time >= n, t, { timeout });
const wrapped = () => page.waitForFunction(() => window.sessionProbe.wraps > 0, null, { timeout: 7000 });
async function start(canvas = 'pgm-monitor') {
  await foreground(page);
  await page.evaluate(id => window.sessionProbe.start(id), canvas);
  await click('PLAY');
  await button('STOP').waitFor();
}

// Score the landing at the timestamp actually submitted. A late source change
// or short skipped shot must not disappear into a count of correct later frames.
async function finish(name, { recording = false, wholeSong = false } = {}) {
  await foreground(page);
  const trace = await page.evaluate(() => window.sessionProbe.finish());
  if (recording) await mode('REC'); // Close occupancy before STOP resets the song clock.
  if (await button('STOP').isVisible()) await click('STOP');
  await save(name, trace);
  const { rows, pixels, setup, after, wraps, uploads } = trace;
  const cuts = setup.cuts.toSorted((a, b) => a.at - b.at);
  const observed = new Set(), sections = new Set(), banks = new Set(), issues = [];
  let switches = 0, maxGapMs = 0, previous;
  for (const r of rows) {
    const i = cuts.findLastIndex(c => c.at <= r.t + 1e-9);
    const section = Math.max(0, setup.bands.findLastIndex(b => b.recalled <= r.t));
    const planned = setup.bands[section];
    if (previous) {
      maxGapMs = Math.max(maxGapMs, r.at - previous.at);
      if (r.slot !== previous.slot) switches++;
    }
    previous = r;
    sections.add(r.section);
    if (!recording && r.clip === planned.clips[r.slot]) banks.add(planned.group);
    if (!recording && i >= 0 && r.slot === cuts[i].slotIndex) observed.add(i);
    if (!r.resident || !r.copied || !Number.isFinite(r.pts)) issues.push(['missing/stale',r.t]);
    if (!recording) {
      if (r.mode !== 'play') issues.push(['unarmed',r.t]);
      if (i >= 0 && cuts[i].slotIndex !== r.slot) issues.push(['wrong slot',r.t,cuts[i].slotIndex,r.slot]);
      if (r.section !== section || r.clip !== planned.clips[r.slot] || r.module !== planned.modules[r.slot])
        issues.push(['wrong bank',r.t,section,r.section,planned.clips[r.slot],r.clip]);
      if (wholeSong && r.mix !== 0) issues.push(['effect mix',r.t,r.slot,r.mix]);
    }
    const loop = setup.loop;
    if (loop && (r.t < loop.startSeconds - 1e-4 || r.t >= loop.endSeconds + 1 / 24))
      issues.push(['out of loop',r.t]);
  }
  const missed = wholeSong ? cuts.filter((c, i) =>
    c.at < setup.duration && c.at !== cuts[i + 1]?.at && !observed.has(i)) : [];
  const blank = pixels.filter(p => p.peak <= 4);
  const summary = report.runs[name] = {
    canvas: trace.canvas, draws: rows.length, sampledImages: pixels.length, blankImages: blank.length,
    first: rows[0]?.t, last: rows.at(-1)?.t, maxGapMs, switches, cutsSeen: observed.size,
    missed, sections: [...sections], banks: [...banks], wraps, uploads, usedBytes: after.usedBytes,
    issueCount: issues.length, examples: issues.slice(0, 8)
  };
  console.log(name, summary);
  check(rows.length > 12 && pixels.length > 5 && !blank.length, name + ' has missing or black canvas samples');
  check(!trace.hidden && !issues.length, name + ' has hidden, missing, or incorrect drawings');
  check(!uploads && JSON.stringify(setup.resident) === JSON.stringify(after), name + ' changed the resident bank during playback');
  if (wholeSong) {
    check(summary.first < .1 && Math.max(...rows.map(r => r.t)) >= setup.duration - .12, 'Incomplete song');
    check(!missed.length && observed.size > 12 && switches > 12, 'Song missed authored or recorded cuts');
    check(sections.size === setup.bands.length && banks.size >= 2, 'Song did not visit every section and both banks');
  }
  return summary;
}

const selectSection = index => page.locator('.arr-section-select').nth(index).press('Enter');
async function trackClick(track, fraction) {
  const box = await track.boundingBox();
  assert(box && fraction > 0 && fraction < 1);
  await track.click({ position: { x: box.width * fraction, y: box.height / 2 } });
  return box.width;
}
async function seek(t) {
  const { timeline } = await state();
  const width = await trackClick(page.locator('.arr-ruler'), t / timeline);
  await page.waitForFunction(({ t, epsilon }) => Math.abs(window.sessionProbe.state().time - t) < epsilon,
    { t, epsilon: timeline / width + .025 });
}

// Verify the submitted picture before pressing Play. The first playing frame
// can otherwise conceal a stale preview from the other side of a bank change.
async function preview(name) {
  const { mode, playing, override, time, bands, cuts } = await state();
  assert(mode === 'play' && !playing && !override);
  const cut = cuts.toSorted((a, b) => a.at - b.at).findLast(c => c.at <= time + 1e-9);
  assert(cut, 'No cut at ' + time);
  const slot = cut.slotIndex, section = Math.max(0, bands.findLastIndex(b => b.recalled <= time));
  const expected = { section, slot, clip: bands[section].clips[slot], module: bands[section].modules[slot] };
  const ready = await page.waitForFunction(({ time, expected }) => {
    const d = window.sessionProbe.paused;
    return d?.mode === 'play' && Math.abs(time - d.t) < .01 && d.resident && d.copied &&
      Number.isFinite(d.pts) && Object.entries(expected).every(([key, value]) => d[key] === value);
  }, { time, expected }, { timeout: 2500 }).then(() => true, e => {
    if (e.name !== 'TimeoutError') throw e;
    return false;
  });
  const actual = await page.evaluate(() => window.sessionProbe.paused);
  report.previews[name] = { time, expected, actual, ready };
  if (!ready) await shot(name + '-preview-failed');
  check(ready, name + ' paused preview missing or stale at ' + time);
}

async function recordAndEdit(index) {
  await selectSection(index);
  const band = (await state()).bands[index];
  await click('RENAME');
  const input = page.getByLabel('Section name', { exact: true });
  await input.fill('Verse rehearsal');
  await showEdit();
  await input.press('Enter');
  await page.getByRole('toolbar', { name: /^Edit Verse rehearsal$/i }).waitFor();
  assert.equal((await state()).bands[index].name, 'VERSE REHEARSAL');
  await seek((band.startSeconds + band.endSeconds) / 2);
  await showEdit(550);
  await click('SPLIT');
  await showEdit(950);
  const split = await state();
  assert.equal(split.bands.length, report.seed.bands.length + 1);
  assert.equal(split.bands[index].bars + split.bands[index + 1].bars, band.bars);
  await click('MERGE →');
  await showEdit();
  const restored = await state();
  assert.equal(restored.bands.length, report.seed.bands.length);
  assert.equal(restored.bands[index].bars, band.bars);
  await selectSection(index);
  await recording?.mark('Record Perform cuts and triggers in the verse');
  await mode('REC');
  assert.equal((await state()).mode, 'rec');
  await start();
  await at(band.startSeconds + .6);
  await page.locator('.am-pad').nth(10).click();
  await at(band.startSeconds + 4.3);
  const live = await finish('record', { recording: true });
  const take = await state();
  await save('recorded-lanes', take);
  const clips = take.occupancy.filter(c => c.endSeconds > c.startSeconds);
  assert(live.switches > 0 && new Set(clips.map(c => c.slotIndex)).size > 1, 'REC must capture changing PGM slots');
  assert(clips.some(c => c.slotIndex === 10), 'The manually cued pad never reached the take');
  assert(take.occupancy.every(c => c.endSeconds !== null && c.endSeconds >= c.startSeconds));
  assert.equal(await page.locator('.arr-trigger').count(), take.marks.length);
  assert(take.marks.length >= 3, 'Expected rising edges from the active module');
  await click('FRAME');
  await shot('recorded');
  await showEdit(1100);
  await recording?.mark('Move and delete recorded triggers, then cancel and confirm a conflicting cut');
  const mark = take.marks.find(m => m.seconds > band.startSeconds + .3 && take.marks.filter(n => n.slotIndex === m.slotIndex).length >= 3);
  assert(mark);
  const lane = i => page.locator('.arr-lane').nth(i);
  const marks = lane(mark.slotIndex).locator('.arr-trigger');
  const nth = take.marks.filter(m => m.slotIndex === mark.slotIndex).findIndex(m => m.id === mark.id);
  // Hand-paint a conflicting slot, then move a real mark to that same time.
  const slot = (mark.slotIndex + 1) % 12;
  await trackClick(lane(slot), .69);
  await showEdit();
  const painted = await state();
  const hand = painted.cuts.find(c => c.slotIndex === slot && c.timeSeconds == null &&
    !take.cuts.some(old => old.step === c.step && old.slotIndex === slot && old.timeSeconds == null));
  assert(hand, 'A lane click should place a grid cut');
  const target = marks.nth(nth);
  await target.scrollIntoViewIfNeeded();
  const from = await target.boundingBox(), track = await lane(mark.slotIndex).boundingBox();
  assert(from && track);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * .69, from.y + from.height / 2, { steps: 6 });
  await page.mouse.up();
  await showEdit(950);
  const moved = await state();
  const movedMark = moved.marks.find(m => m.id === mark.id);
  assert(movedMark && movedMark.seconds !== mark.seconds && movedMark.step === hand.step);
  check(JSON.stringify(moved.cuts) === JSON.stringify(painted.cuts), 'Dragging a mark painted an implicit cut');
  const remove = nth === 0 ? 1 : 0;
  const removed = moved.marks.filter(m => m.slotIndex === mark.slotIndex)[remove];
  assert(removed, 'Need two marks in the same recorded lane');
  await marks.nth(remove).dblclick();
  await showEdit();
  const ready = await state();
  assert.equal(ready.marks.length, moved.marks.length - 1);
  assert(!ready.marks.some(m => m.id === removed.id));
  check(JSON.stringify(ready.cuts) === JSON.stringify(moved.cuts), 'Deleting a mark painted an implicit cut');
  const movedIndex = ready.marks.filter(m => m.slotIndex === mark.slotIndex).findIndex(m => m.id === mark.id);
  await marks.nth(movedIndex).press('Enter');
  assert.equal(await page.locator('.arr-trigger[aria-pressed=true]').count(), 1);
  const dialogs = [];
  for (const accept of [false, true]) {
    const decision = async d => {
      dialogs.push({ type: d.type(), text: d.message(), accept });
      if (accept) await d.accept(); else await d.dismiss();
    };
    await showEdit(950);
    page.once('dialog', decision);
    await click('COMMIT 1 SELECTED');
    page.off('dialog', decision);
    if (!accept) assert.deepEqual((await state()).cuts, ready.cuts, 'Cancel must preserve every cut');
  }
  const committed = await state();
  assert.equal(dialogs.length, 2, 'The hand-painted conflict must ask before overwriting');
  assert(dialogs.every(d => d.type === 'confirm' && /replace 1 existing cut/i.test(d.text) && /last trigger/i.test(d.text)));
  const affected = committed.cuts.filter(c => c.step === hand.step);
  assert(affected.length === 1 && affected[0].slotIndex === mark.slotIndex && affected[0].timeSeconds == null);
  const untouched = list => list.filter(c => c.step !== hand.step);
  assert.deepEqual(untouched(committed.cuts), untouched(ready.cuts), 'Unselected steps must survive');
  report.record = { clips: clips.length, fired: take.marks.length, moved: mark.id, removed: removed.id,
    quantized: 1, replaced: hand, dialogs };
  await shot('committed');
  await showEdit(900);
  await click('FIT ALL');
}

// Reuse the same twelve files. Rotate every slot so every chorus cut can
// distinguish the saved chorus group from the live bank without a new decode.
async function addChorus(index) {
  await selectSection(index);
  const original = (await state()).bands[index];
  await workspace('PERFORM');
  await page.getByRole('tab', { name: /^CLIPS/ }).click();
  await showEdit();
  await click('+ SECTION');
  const group = page.locator('.clip-sets .section-box').last();
  await group.getByRole('button', { name: 'CAPTURE RACK' }).click();
  await showEdit(850);
  const clips = original.clips.slice(1).concat(original.clips[0]);
  const picker = page.getByLabel('Clip to add to saved section', { exact: true });
  for (const [i, name] of clips.entries()) {
    await picker.selectOption({ label: name });
    await group.locator('.section-slots button').nth(i).click();
    await showEdit(200);
  }
  assert.deepEqual((await state()).selected, [index]);
  await group.getByRole('button', { name: 'ASSIGN SELECTED' }).click();
  const assigned = (await state()).bands[index];
  assert.notEqual(assigned.group, original.group);
  assert.deepEqual(assigned.clips, clips);
  await shot('second-bank');
  await showEdit(1000);
  await workspace('ARRANGE');
  if (!(await state()).autoBank) await click('AUTO-BANK');
  assert((await state()).autoBank);
  report.chorus = { index, original, assigned };
}

async function loadDryCopy() {
  // A take recalls its own module mixes at every section. Use the arrangement
  // file round trip so that playback receives the same cuts and clip groups.
  const [download] = await Promise.all([page.waitForEvent('download'), click('DOWNLOAD ARRANGEMENT')]);
  const doc = JSON.parse(await readFile(await download.path(), 'utf8'));
  for (const s of doc.sections) {
    assert(s.deckSnapshot?.params, 'Expected the captured module parameters for ' + s.name);
    for (const settings of Object.values(s.deckSnapshot.params)) settings.mix = 0;
  }
  const before = await state();
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), click('LOAD ARRANGEMENT')]);
  await picker.setFiles({ name: 'dry.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await page.waitForFunction(() => window.sessionProbe.state().bands.every(s => s.dry));
  const dry = await state();
  assert.deepEqual(dry.cuts, before.cuts);
  assert.deepEqual(dry.bands.map(b => b.clips), before.bands.map(b => b.clips));
  assert(dry.dry && !dry.remap);
  report.dry = 'Downloaded take reloaded with section mix zero, Output FX bypassed, Time Remapping off';
}

async function rehearse(index) {
  const { bands } = await state();
  const verse = bands[index - 1], chorus = bands[index];
  await selectSection(index - 1);
  await page.locator('.arr-section-select').nth(index).press('Shift+Enter');
  await click('LOOP');
  const loop = (await state()).loop;
  assert.deepEqual(loop, { startSeconds: verse.startSeconds, endSeconds: chorus.endSeconds });
  await seek(chorus.startSeconds - 1.3);
  await mode('PLAY');
  assert.equal((await state()).mode, 'play');
  await preview('arrange-armed');
  await shot('armed');
  await showEdit(950);
  await start();
  await at(chorus.startSeconds + 1.4);
  await seek(loop.endSeconds - 1.2);
  await wrapped();
  await at(loop.startSeconds + 1.8);
  const arrange = await finish('arrange-loop');
  check(arrange.banks.length === 2 && arrange.switches > 0, 'Arrange must switch banks and PGM');
  await recording?.mark('Seek into the chorus and repeat the armed loop in Perform');
  await seek(loop.endSeconds - 9.6);
  await preview('arrange-seek');
  await workspace('PERFORM');
  const before = await state();
  assert.equal(before.mode, 'play', 'Perform disarmed the take');
  await button('ARMED').waitFor();
  await page.locator('.pgm-hud-clock').click();
  await page.waitForFunction(t => Math.abs(window.sessionProbe.state().time - t) < .1, before.time + 8);
  await preview('perform-seek');
  await showEdit(900);
  await start('pgm');
  await wrapped();
  await at(loop.startSeconds + 1.8);
  const perform = await finish('perform-loop');
  check(perform.banks.length === 2 && perform.switches > 0, 'Perform must switch banks and PGM');
  for (const pass of [arrange, perform]) {
    const [from, to] = pass.wraps[0] ?? [];
    check(pass.wraps.length === 1 && Math.abs(from - loop.endSeconds) < .12 &&
      Math.abs(to - loop.startSeconds) < .12, 'Loop must wrap once at the selected boundaries');
  }
  await workspace('ARRANGE');
  await click('LOOP ON');
  assert.equal((await state()).loop, null);
}

async function song() {
  const { duration } = await state();
  assert(duration > 180 && duration < 185);
  await workspace('PERFORM');
  await page.locator('.pgm-hud-clock').click({ modifiers: ['Shift'] });
  await page.waitForFunction(() => window.sessionProbe.state().time < .02);
  const setup = await state();
  assert(setup.mode === 'play' && !setup.override && !setup.loop && setup.dry && !setup.remap);
  await preview('dry-start');
  await shot('dry-start');
  await start('pgm');
  console.log('Dry ARMED song playing in visible Chrome for', duration, 'seconds');
  await page.waitForFunction(end => window.sessionProbe.time >= end - .05 || window.sessionProbe.wraps > 0,
    duration, { timeout: (duration + 25) * 1000 });
  await finish('full-song', { wholeSong: true });
}

// REC is a replacement take, so exercise its own loop last, after saving all
// replay evidence. Verify that it closes and reopens the occupancy lane.
async function recordLoop(index) {
  if (full) await workspace('ARRANGE');
  assert.equal((await state()).mode, 'play');
  await mode('PLAY');
  await selectSection(index);
  await click('LOOP');
  const { loop } = await state();
  await seek(loop.endSeconds - 1.5);
  await mode('REC');
  await start();
  await wrapped();
  await at(loop.startSeconds + 1.8);
  const run = await finish('record-loop', { recording: true });
  const { occupancy } = await state();
  await save('wrapped-lanes', occupancy);
  assert.equal(run.wraps.length, 1, 'Expected one recording wrap');
  assert(occupancy.every(c => c.endSeconds !== null && c.endSeconds >= c.startSeconds),
    'A clip remained open or reversed after recording across a loop');
  const boundary = occupancy.findIndex((c, i) => i > 0 && c.startSeconds < occupancy[i - 1].startSeconds);
  assert(boundary > 0 && Math.abs(occupancy[boundary - 1].endSeconds - loop.endSeconds) < .12 &&
    Math.abs(occupancy[boundary].startSeconds - loop.startSeconds) < .12, 'REC did not split occupancy at the wrap');
  await click('LOOP ON');
}

try {
  await load('pulse');
  await observe();
  report.seed = await state();
  const { bands, gridOrigin, beats, resident } = report.seed;
  assert.equal(resident.assets.length, 12);
  assert(resident.usedBytes > 0 && resident.usedBytes <= resident.limit);
  assert(resident.assets.every(a => a.ready && a.fps >= 95.99 && a.decoderDisposed && a.decodedFrames === a.uploadedFrames));
  const verse = bands.findIndex(s => s.kind === 'verse' && s.endSeconds - s.startSeconds > 10);
  const chorus = bands.findIndex(s => Math.abs(s.startSeconds - 40.82) < .1);
  assert(beats > 350 && Math.abs(gridOrigin) < .01 && verse >= 0 && chorus > verse);
  assert.equal(new Set(bands[chorus].clips).size, 12);
  await click('Bypass output chain');
  await click('TIME REMAPPING · ON');
  await click('REMAPPING ON');
  await click('Close Time Remapping');
  await click('VIEW');
  await page.getByTitle('Show MIDI lanes and allow written notes to fire modules.').click();
  await page.keyboard.press('Escape');
  const trigger = page.locator('select[aria-label$=" header trigger source"]:visible').first();
  await trigger.selectOption('beat');
  assert.equal(await trigger.inputValue(), 'beat');
  report.trigger = await trigger.getAttribute('aria-label');
  await workspace('ARRANGE');
  if (capture) {
    const { beginRecording, checkSources } = await import('./studio-recording.mjs');
    recording = await beginRecording({ page, label: 'arrangement', dir, sources: await checkSources() });
    await recording.mark('Rename, split and merge the verse');
  }
  await recordAndEdit(verse);
  await recording?.mark('Assign a second bank of the same twelve clips to the chorus');
  await addChorus(chorus);
  if (full) await loadDryCopy();
  await recording?.mark('Arm the take and loop across the bank change in Arrange');
  await rehearse(chorus);
  await recording?.finish();
  if (full) await song();
  await recordLoop(verse);
  assert.deepEqual(report.errors, [], 'Browser errors');
  assert.deepEqual(report.failures, [], 'Playback failures');
  report.pass = true;
  console.log('PASS', full ? 'Arrangement and dry full song' : 'Arrangement recording, editing, seeks and loops');
} catch (e) {
  report.pass = false;
  report.failure = String(e.stack ?? e);
  await shot('failure').catch(() => {});
  report.last = await state().catch(() => null);
  throw e;
} finally {
  await browser.close();
  await save('report', report);
  console.log('Arrangement evidence', dir);
}
