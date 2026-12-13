// Foreground Chrome proof for issue #26. All edits use the public controls.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { foreground, openStudio } from './visible-redline.mjs';

const capture = process.env.RECORD_STUDIO === '1';
const { browser, page, load } = await openStudio(capture
  ? ['--auto-select-tab-capture-source-by-title=BMX-Proof-banks'] : []);
let recording;
const output = '.artifacts/music-video/qa/section-groups';
const report = { passed: false, errors: [], groups: [], changes: [], pictures: [] };
const button = (name, root = page) => root.getByRole('button', { name, exact: true });
const group = name => page.getByRole('group', { name, exact: true });
const section = i => page.getByRole('navigation', { name: 'Song sections' }).locator('[data-song-section-target]').nth(i);
const loop = button('Loop selected song section');
const rail = page.locator('[data-bmx-pgm-rail]');
const deck = n => rail.getByRole('button', { name: new RegExp('^PGM source ' + n + ':') });
const slot = n => (n < 6 ? 'top-' : 'bottom-') + n % 6;
const picker = page.getByLabel('Clip to add to saved section', { exact: true });
const clipNames = [];
page.on('pageerror', error => report.errors.push(error.message));
page.on('console', message => {
  if (message.type() === 'error' || /validation error|device lost|uncaptured error/i.test(message.text())) {
    report.errors.push(message.text().slice(0, 240));
  }
});

async function picture(name) {
  await foreground(page);
  if (name !== 'failure') await page.locator('.section-box[aria-current=true]').scrollIntoViewIfNeeded();
  const path = output + '-' + name + '.jpg';
  await page.screenshot({ path, type: 'jpeg', quality: 93 });
  report.pictures.push(path);
}

async function controls() {
  const pressed = async name => (await group(name).locator('[aria-pressed=true]').innerText()).trim();
  return {
    interval: await pressed('Cut interval'), groove: await pressed('Cut groove'),
    order: await page.getByLabel('Clip order', { exact: true }).inputValue()
  };
}

async function warmState() {
  return page.evaluate(() => {
    const qa = window.__BMX_QA__;
    const { timing } = qa.arrangementSnapshot();
    const assets = qa.performSamplerSnapshot().assets;
    return {
      residents: assets.map(({ id, name, ready, fps, loading }) => ({ id, name, ready, fps, loading })).sort((a, b) => a.id - b.id),
      clips: timing.clips, master: timing.master, triggers: timing.deckTriggers
    };
  });
}

async function member(name, target, source = target) {
  await picker.selectOption({ label: clipNames[source] });
  const cell = button(name + ' deck ' + target + ' clip', group(name));
  await cell.click();
  assert.equal(await cell.getAttribute('title'), clipNames[source]);
}

async function assign(name, index, slots) {
  await recording?.mark('Add ' + name + ' bank');
  await button('+ SECTION').click();
  const input = page.getByRole('region', { name: 'Reusable clip sections' }).getByRole('textbox').last();
  await input.fill(name);
  await input.press('Tab');
  for (const n of slots) {
    await member(name, n);
    if (recording) await page.waitForTimeout(360);
  }
  await section(index).click();
  await button('ASSIGN SELECTED', group(name)).click();
  assert.equal(await group(name).getAttribute('aria-current'), 'true');
  const actual = await page.evaluate(i => {
    const song = window.__BMX_QA__.arrangementSnapshot().sections[i];
    return { name: song.name, id: song.clipGroupId, slots: Object.fromEntries(
      Object.entries(song.scene.slots).filter(([, clip]) => clip).map(([id, clip]) => [id, clip.name])
    ) };
  }, index);
  assert.deepEqual(actual.slots, Object.fromEntries(slots.map(n => [slot(n), clipNames[n]])));
  report.groups.push({ bank: name, ...actual });
  await picture(name.toLowerCase());
  if (recording) await page.waitForTimeout(1000);
}

// Sample the actual active Program and resolved module media. A section may
// keep the last picture until its first trigger. Every new cut must be local.
async function observe(phase, timeout, check) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const state = await page.evaluate(() => {
      const qa = window.__BMX_QA__, song = qa.arrangementSnapshot(), live = qa.snapshot();
      const module = live.modules[live.pgmModule];
      return {
        foreground: document.hasFocus() && document.visibilityState === 'visible',
        playing: live.playing, time: song.time, index: song.activeSectionIndex,
        module: live.pgmModule, clip: module?.clipName, resident: module?.hasReadyFrame && module.sourceKind === 'resident-frame-bank',
        bank: document.querySelector('.section-box[aria-current=true]')?.getAttribute('aria-label')
      };
    });
    assert(state.foreground && state.playing && state.resident, JSON.stringify(state));
    if (!last || state.module !== last.module || state.index !== last.index || state.time < last.time - .25) {
      report.changes.push({ phase, ...state });
    }
    if (check(state, last)) return state;
    last = state;
    await page.waitForTimeout(60);
  }
  throw new Error(phase + ' timed out at ' + JSON.stringify(last));
}

try {
  await load('pulse');
  await page.waitForFunction(() => !!window.__BMX_QA__?.arrangementSnapshot);
  if (capture) {
    const { beginRecording, checkSources } = await import('./studio-recording.mjs');
    const dir = '.artifacts/music-video/qa/banks-' + Date.now();
    recording = await beginRecording({page, label:'banks', dir, sources:await checkSources()});
    console.log('Bank recording', dir);
    await recording.mark('Open Clips and choose one beat, dotted');
    await page.waitForTimeout(900);
  }
  if (await button('Open browser rail').isVisible()) await button('Open browser rail').click();
  if (await button('Open PGM rail').isVisible()) await button('Open PGM rail').click();
  await page.getByRole('tab', { name: /^CLIPS/i }).click();
  await button('1BT', rail).click();
  report.controls = await controls();
  assert.deepEqual(report.controls, { interval: '1BT', groove: 'DOT', order: 'linear' });
  const initial = await page.evaluate(() => {
    const { sections, mode } = window.__BMX_QA__.arrangementSnapshot();
    return { mode, lengths: sections.map(s => s.timeEndS - s.timeStartS), names: Object.fromEntries(
      Object.entries(sections[0].scene.slots).map(([slot, clip]) => [slot, clip.name])
    ) };
  });
  // Redline opens with a half-second count-in. Pick contiguous musical
  // sections long enough to see multiple cuts and a quantized hand launch.
  const first = initial.lengths.findIndex((length, i, all) => length >= 7 && all[i + 1] >= 7 && all[i + 2] >= 7);
  assert(first >= 0 && initial.mode === 'live', 'Expected three consecutive full sections in Live Rack');
  for (let i = 0; i < 12; i++) clipNames.push(initial.names[slot(i)]);
  assert.equal(new Set(clipNames).size, 12);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.cb-fps')).filter(n => n.textContent.trim() === '96 FPS').length === 12);
  report.before = await warmState();
  assert.equal(report.before.residents.length, 12);
  const intro = [0, 1, 2], verse = [2, 3, 4];
  await assign('Intro', first, intro);
  await assign('Verse', first + 1, verse);
  await assign('Empty', first + 2, []);
  await section(first).click();
  await deck(0).click();
  await loop.click();
  report.loop = await page.evaluate(() => window.__BMX_QA__.arrangementSnapshot().loop);
  assert(report.loop?.endSeconds > report.loop?.startSeconds);
  const loopMs = (report.loop.endSeconds - report.loop.startSeconds) * 1000;
  console.log('Checking Intro loop', report.loop);
  await recording?.mark('Loop Intro with three eligible sources');
  await button('PLAY').click();
  await button('STOP').waitFor();
  const seen = new Set();
  let wrapped = false, afterWrap = 0;
  const exit = await observe('Intro', loopMs * 2 + 10000, (state, last) => {
    assert.equal(state.bank, 'Intro');
    assert.equal(state.index, first);
    assert(intro.includes(clipNames.indexOf(state.clip)), 'Foreign Intro clip ' + state.clip);
    seen.add(state.clip);
    if (last && state.time < last.time - .25) wrapped = true;
    if (wrapped && last && state.module !== last.module) afterWrap++;
    return wrapped && afterWrap >= 2 && seen.size === intro.length;
  });
  report.wrap = { seen: [...seen], afterWrap };
  await recording?.mark('Release loop and let the song enter Verse');
  await picture('loop');
  await loop.click();
  assert.equal(await loop.getAttribute('aria-pressed'), 'false');
  const verseClips = new Set();
  console.log('Watching natural entry to Verse');
  await observe('Verse', loopMs + 15000, (state, last = exit) => {
    assert(state.index === first || state.index === first + 1, 'Passed Verse without seeing its clips');
    if (state.index === first) {
      assert(intro.includes(clipNames.indexOf(state.clip)));
      return false;
    }
    assert.equal(state.bank, 'Verse');
    if (state.module !== last.module) {
      assert(verse.includes(clipNames.indexOf(state.clip)), 'Foreign Verse cut ' + state.clip);
      verseClips.add(state.clip);
    }
    return verseClips.size === verse.length;
  });
  report.verse = [...verseClips];
  await recording?.mark('Verse shares one clip with Intro');
  await picture('transition');
  report.after = await warmState();
  assert.deepEqual(report.after, report.before, 'Changing banks replaced resident media or reset timing settings');
  assert.deepEqual(await controls(), report.controls);

  await recording?.mark('An empty bank holds the picture');
  await section(first + 2).click();
  await loop.click();
  const started = Date.now();
  const hold = await observe('Empty', 6500, (state, last) => {
    assert.equal(state.bank, 'Empty');
    if (last) assert.equal(state.clip, last.clip, 'Empty bank made an automatic cut');
    return Date.now() - started > 1900;
  });
  const manual = hold.clip === clipNames[5] ? 6 : 5;
  await recording?.mark('Launch a different deck by hand');
  await deck(manual).click();
  await observe('Manual', 8000, state => {
    assert.equal(state.bank, 'Empty');
    assert([hold.clip, clipNames[manual]].includes(state.clip));
    return state.clip === clipNames[manual];
  });
  const landed = Date.now();
  await observe('Manual hold', 4500, state => {
    assert.equal(state.clip, clipNames[manual]);
    return Date.now() - landed > 1600;
  });
  await picture('manual');

  // Editing a bank updates its next recall. Until S11 actually has the
  // requested source, Linear must skip the stale but still playable deck.
  await recording?.mark('Save a replacement without switching to stale media');
  await member('Empty', 11, 0);
  report.unmatched = await page.evaluate(() => {
    const qa = window.__BMX_QA__, song = qa.arrangementSnapshot();
    const active = song.sections[song.activeSectionIndex];
    return { requested: active.scene.slots['bottom-5'].name, loaded: qa.snapshot().modules[active.bank.bottom[5]].clipName };
  });
  assert.deepEqual(report.unmatched, { requested: clipNames[0], loaded: clipNames[11] });
  const changed = Date.now();
  await observe('Unmatched replacement', 4500, state => {
    assert.equal(state.clip, clipNames[manual], 'Stale media was selected before recall');
    return Date.now() - changed > 1600;
  });
  await picture('unmatched');
  await button('STOP').click();
  await button('PLAY').waitFor();
  await recording?.finish();
  assert.deepEqual(report.errors, []);
  report.passed = true;
  console.log('PASS · Intro loop, Verse entry, warm media, empty and unmatched banks, manual pick');
} finally {
  if (!report.passed) await picture('failure').catch(() => {});
  await writeFile(output + '.json', JSON.stringify(report, null, 2));
  await browser.close();
}
