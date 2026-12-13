// Exercise the real Live Pulse workflow, grid holds, manual overrides,
// save/load and the editable scene score in one foreground Chrome session.
import {openStudio,foreground,liveReady,prepared} from './visible-redline.mjs';
import assert from 'node:assert/strict';

const {browser,page,load}=await openStudio();
const dir='.artifacts/music-video/qa/';
const button=name=>page.getByRole('button',{name,exact:true}).first();
const click=name=>button(name).click();
const label=name=>page.getByLabel(name,{exact:true}).first();
const shot=name=>page.screenshot({path:dir+name+'.jpg',type:'jpeg',quality:94});
const errors=[];
page.on('dialog',d=>d.accept());
page.on('pageerror',e=>errors.push(e.message));
page.on('console',m=>{
  if(m.type()==='error'||/validation error|device lost|uncaptured error/i.test(m.text()))errors.push(m.text().slice(0,220));
});
const grid=()=>page.getByRole('button',{name:/CUTS & TIMING/}).first().click();
const skip=label('Skip grid cuts');
const state=()=>page.evaluate(()=>window.currentWorkflow());
async function saveWorkflow(name) {
  await click('WORKFLOW');
  const [download]=await Promise.all([page.waitForEvent('download'),click('SAVE WORKFLOW…')]);
  const file=dir+name+'.workflow.json';
  await download.saveAs(file);
  return file;
}
async function loadWorkflow(file) {
  await click('WORKFLOW');
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('LOAD WORKFLOW…')]);
  await picker.setFiles(file);
  await page.waitForFunction(()=>document.body.innerText.toLowerCase().includes('workflow loaded'),null,{timeout:60000});
}
const start=async()=>{
  await foreground(page);
  await page.evaluate(()=>{window.changes=[];window.beat=-1;});
  await click('PLAY');
};
const at=beat=>page.waitForFunction(n=>window.beat>=n,beat,{timeout:18000});
const stop=async()=>{
  await foreground(page);
  await click('STOP');
  const changes=await page.evaluate(()=>window.changes);
  console.log('Program',changes.map(c=>[c.slot,+c.beat.toFixed(3)]));
  assert(changes.every(c=>c.visible&&c.path==='resident-frame-bank'));
  return changes;
};
try{
  await load('pulse');
  await page.evaluate(async()=>{
    const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
    const {webGpuEngine:g}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
    window.currentWorkflow=()=>JSON.parse(serializeWorkflow()).workflow;
    const render=g.renderAll;
    g.renderAll=function(frame){
      const ret=render.call(this,frame);
      if(frame.playing&&window.changes){
        const pgm=g.getRenderDiagnostics().pgm;
        if(pgm?.renderedThisFrame){
          window.beat=frame.beatPosition;
          if(window.changes.at(-1)?.slot!==pgm.sourceId)window.changes.push({beat:window.beat,slot:pgm.sourceId,path:pgm.samplePath,
            visible:document.hasFocus()&&document.visibilityState==='visible'});
        }
      }
      return ret;
    };
  });
  const initial=await state();
  assert.equal(initial.workspace,'perform');
  assert.equal(initial.autoEdit,false);
  assert.equal(initial.perform.feel,2);
  assert.equal(initial.perform.intervalBeats,1);
  assert.deepEqual(initial.output.inserts.map(f=>f.id),['ripple','sweep','stretch']);
  assert.equal(initial.live.timing.performPulseChance,40);
  assert.equal(initial.live.timing.performSkipPercent,0);
  assert.equal(initial.edit.shots.length,12);
  await start();await at(7.8);
  const a=await stop();
  assert.deepEqual(a.map(r=>r.slot),['top-0','top-1','top-2','top-3','top-4','top-5']);
  assert(a.every((r,i)=>r.beat>=1.5*i-1e-6&&r.beat<1.5*i+.1));
  await grid();
  await skip.focus();
  await skip.press('Home');
  for(let i=0;i<10;i++)await skip.press('ArrowRight');
  assert.equal(await skip.inputValue(),'50');
  await shot('skip-half');
  await click('Close Cuts and Timing');
  await start();await at(10);
  const b=await stop();
  assert.equal(b.length,4);
  assert(b.every((r,i)=>r.beat>=3*i-1e-6&&r.beat<3*i+.1));
  const half=await state();
  assert.equal(half.perform.slot,b.at(-1).slot);
  const file=await saveWorkflow('live-pulse-half');
  await grid();await skip.press('End');assert.equal(await skip.inputValue(),'100');
  await click('Close Cuts and Timing');
  await start();await at(1);
  await page.getByRole('button',{name:/^PGM source 11:/}).click();
  await at(6.5);
  const hand=await stop();
  assert.equal(hand.length,2);
  assert.equal(hand[1].slot,'bottom-5');
  assert(hand[1].beat>=4-1e-6&&hand[1].beat<4.1);
  await loadWorkflow(file);
  await liveReady(page);
  const saved=await state();
  assert.equal(saved.live.timing.performSkipPercent,50);
  assert.equal(saved.live.timing.performPulseChance,40);
  assert.equal(saved.live.timing.performPulse,true);
  assert.deepEqual(saved.perform,half.perform);
  assert.deepEqual(saved.output,half.output);
  assert.deepEqual(saved.edit,initial.edit);
  await click('LIVE RACK');
  await button('EDIT ON').waitFor();
  await click('TIMING');
  await page.locator('.auto-edit').waitFor({state:'visible'});
  assert.equal((await state()).autoEdit,true);
  assert.equal((await state()).perform.slot,half.perform.slot);
  assert.deepEqual((await state()).edit,initial.edit);
  const editFile=await saveWorkflow('live-under-edit');
  await click('PERFORM');
  await click('EDIT ON');
  await liveReady(page);
  assert.equal((await state()).perform.slot,half.perform.slot);
  await start();
  await at(2);
  await click('TIME REMAPPING · ON');
  await at(4);await shot('pulse-meters');
  await click('Close Time Remapping');
  await at(7);
  const replay=await stop();
  assert.equal(replay.length,3);
  assert.equal(replay[0].slot,half.perform.slot);
  // Reload a workflow saved while the edit owned the monitor. The dormant
  // rack selection should survive and must not overwrite the current cue.
  assert.notEqual(replay.at(-1).slot,half.perform.slot);
  await loadWorkflow(editFile);
  await prepared(page);
  const reopened=await state();
  assert.equal(reopened.workspace,'timing');
  assert.equal(reopened.autoEdit,true);
  assert.equal(reopened.perform.slot,half.perform.slot);
  assert.deepEqual(reopened.edit,initial.edit);
  await click('EDIT ON');
  await liveReady(page);
  assert.equal((await state()).perform.slot,half.perform.slot);
  assert.deepEqual(errors,[]);
  console.log('PASS · default Dotted Pulse, 50% holds, manual bar cut at 100% holds, workflows saved in Live Rack and Edit On, Timing round trip and replay');
}catch(error){
  console.error(error.stack?.slice(0,600),errors.slice(0,2));
  await shot('live-pulse-failed').catch(()=>{});
  process.exitCode=1;
}finally{await browser.close();}
