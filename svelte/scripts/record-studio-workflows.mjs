// Run from svelte with DEV_URL pointing to this checkout. The app's real
// transport controls every shot. The capture never assigns application state.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { beginRecording, checkSources, local } from './studio-recording.mjs';
import { prepared, liveReady, foreground } from './visible-redline.mjs';

const url = new URL(process.env.DEV_URL || 'http://127.0.0.1:5174/');
assert(['localhost','127.0.0.1','[::1]'].includes(url.hostname));
const dir = join(local, 'recordings', String(Date.now()));
console.log('Studio capture folder',dir);
const sources = await checkSources();

async function run(label) {
  const browser = await chromium.launch({channel:'chrome', headless:false, args:[
    '--start-maximized', '--auto-select-tab-capture-source-by-title=BMX-Proof-'+label,
  ]});
  const page = await browser.newPage({viewport:null,acceptDownloads:true});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',msg=>{
    if (msg.type()==='error' && /(?:WebGPU|GPUValidationError|validation error|device lost)/i.test(msg.text())) errors.push(msg.text());
  });
  const button = name => page.getByRole('button',{name,exact:true}).first();
  const field = name => page.getByLabel(name,{exact:true}).first();
  const pause = ms => page.waitForTimeout(ms);
  let recording;
  const mark = async name => {if (recording) await recording.mark(name);};
  async function use(target, name, hold=650) {
    await target.hover();
    await pause(210);
    await target.click();
    await mark(name);
    await pause(hold);
  }
  const click = (name,hold) => use(button(name),name,hold);
  async function choose(name,value,hold=1200) {
    const target=field(name);
    await target.hover();
    await pause(250);
    await target.selectOption(value);
    await mark(name+' / '+value);
    await pause(hold);
  }
  async function snapshot() {
    return page.evaluate(async()=>{
      const path='/src/lib/runtime/workflowFile.ts';
      const {serializeWorkflow}=await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
      const {workflow}=JSON.parse(serializeWorkflow());
      return {shots:workflow.edit.shots.length, cuts:workflow.edit.cues, ids:workflow.output.inserts.map(i=>i.id)};
    });
  }
  const start = async () => {
    recording = await beginRecording({page, label, dir, sources});
    await mark('Start');
    await pause(950);
  };
  const pulse = label==='live-pulse';
  try {
    await page.addInitScript(()=>performance.setResourceTimingBufferSize(4096));
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await page.bringToFront();
    await button('WORKFLOW').waitFor();
    await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
    await foreground(page);
    const volume=page.locator('.vol-block input');
    const box=await volume.boundingBox();
    await volume.click({position:{x:box.width*.3,y:box.height/2}});
    if (label==='auto-edit') await start();
    await click('WORKFLOW',1100);
    await click(pulse?'REDLINE · 12 SHOTS / LIVE PULSE':'REDLINE · 12 SHOTS / AUTO EDIT',0);
    if (pulse) await liveReady(page); else await prepared(page);
    const initial=await snapshot();
    assert.equal(initial.shots,12);
    if (!recording) await start();
    await mark('All 12 prepared clips ready');
    await pause(1250);
    if (label==='auto-edit') {
      await click('FOCUS EDIT',1300);
      await click('PLAY',3100);
      await click('Select source 10 preview',1400);
      await click('RESUME EDIT',1700);
      await click('STOP',450);
      await click('Intercut',1400);
      const edit=await snapshot();
      const seam=edit.cuts.find(c=>c.slot<8||c.slot===11);
      assert.equal(seam.transition,'Intercut');
      await click('PLAY',6500);
      await mark('Approaching the scene change');
      await pause(4000);
      await click('ARRANGE',3200);
      assert.equal(await page.locator('.am-pad').count(),12);
      await click('STOP');
      await click('TIMING',380);
    } else if (label==='output-fx') {
      await click('PERFORM',1050);
      await button('EDIT ON').waitFor();
      await click('PLAY',2000);
      await choose('Output chain preset','glass',1700);
      assert.deepEqual((await snapshot()).ids,['fluted','polar','grating']);
      const effect = name => page.locator('.output-fx .name',{hasText:name});
      await use(effect('FLUTED GLASS'),'Inspect Fluted Glass',1350);
      await use(page.locator('.output-fx .shapes').getByRole('button',{name:/^punch$/i}),'Punch response',1900);
      await click('Swap output chain',1900);
      assert.deepEqual((await snapshot()).ids,initial.ids);
      await click('Swap output chain',2200);
      await choose('Output chain preset','wire',3300);
      await choose('Output chain preset','stage',900);
      assert.deepEqual((await snapshot()).ids,['ripple','sweep','stretch']);
      await use(effect('LIGHT SWEEP'),'Vocal response',1800);
      await use(effect('PIXEL STRETCH'),'Pixel Stretch',900);
      await choose('PIXEL STRETCH trigger','midi:synth',2600);
      assert.equal(await field('PIXEL STRETCH trigger').inputValue(),'midi:synth');
      await click('TIMING',2000);
      assert.match(await field('Monitored trigger').innerText(),/midi · synth/i);
      assert.deepEqual((await snapshot()).cuts,initial.cuts);
      await click('STOP',380);
    } else if (pulse) {
      await use(page.getByRole('button',{name:/CUTS & TIMING/}).first(),'Cuts and Timing',1750);
      assert.equal(await field('Skip grid cuts').inputValue(),'0');
      await click('Close Cuts and Timing');
      await click('TIME REMAPPING · ON',1750);
      assert.equal(await field('Music pulse chance').inputValue(),'40');
      await click('Close Time Remapping');
      const rail = page.locator('[data-bmx-pgm-rail]');
      const press = (name,hold)=>use(rail.getByRole('button',{name,exact:true}),name,hold);
      await press('1BT',500);
      await press('STR8',800);
      await click('PLAY',4100);
      await press('SWNG',3900);
      await press('DOT',3500);
      await click('Increase tempo',3100);
      assert.match(await page.locator('.tempo-step').innerText(),/1\.1/);
      await click('Decrease tempo',2100);
      await click('STOP');
      await click('Sentinel',1500);
      const first=field('MIDI input 1 source');
      const initialSource=await first.inputValue();
      const alt=await first.locator('option').evaluateAll((opts,initial)=>opts.find(o=>o.value&&o.value!==initial)?.value,initialSource);
      assert(alt);
      await choose('MIDI input 1 source',alt,900);
      await use(page.locator('#sentinel-panel').getByRole('button',{name:/Auto-map/i}),'Auto-map MIDI',1200);
      assert.equal(await first.inputValue(),initialSource);
      await click('Close Sentinel',380);
    } else throw Error('Unknown workflow '+label);
    // Tab capture is variable-rate. Chrome stops sending video frames on
    // an idle panel, so finish shortly after the last visible change.
    await foreground(page);
    await recording.finish();
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
const tasks=process.argv.slice(2);
for (const task of tasks.length ? tasks : ['auto-edit','output-fx','live-pulse']) {
  if (task==='dry') {
    assert(/^[a-f0-9]{40}$/.test(process.env.MAIN_REVISION ?? ''),'Supply the full git revision for MAIN_URL');
    const {verifyDryCadence}=await import('./verify-dry-cadence.mjs');
    await verifyDryCadence({
      beforePerformance:async params=>{
        const {song,midi,clips}=params.setup;
        const session=await beginRecording({...params,dir,sources:{song,midi,clips},
          revision:params.label==='main'?process.env.MAIN_REVISION:undefined});
        await session.mark('Dry 24 fps · repeated chorus entry');
        return session;
      },
      afterPerformance:({recording})=>recording.finish()
    });
  } else await run(task);
}
