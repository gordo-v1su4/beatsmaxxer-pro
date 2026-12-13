// Bun + Playwright. Requires the local Redline selects, Vite and a hardware WebGPU adapter.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {openStudio, foreground, prepared} from './visible-redline.mjs';
import {activeInserts} from '../src/lib/modules/outputRack.ts';


const dir='.artifacts/music-video/qa';
await mkdir(dir,{recursive:true});
const {browser,page,load}=await openStudio();
const errors=[];
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
page.on('console',msg=>{
  if(msg.type()==='error'||/validation error|device lost|uncaptured error/i.test(msg.text())){
    errors.push(msg.text().slice(0,320));console.error(errors.at(-1));
  }
});
page.on('dialog',d=>d.accept());
const button=name=>page.getByRole('button',{name,exact:true}).first();
const label=name=>page.getByLabel(name,{exact:true}).first();
const click=async name=>button(name).click();
async function shot(name){
  await page.waitForTimeout(350);
  await foreground(page);
  const bounds=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
  assert(bounds[0]<=bounds[1]+1,'Page wider than viewport at '+name);
  await page.screenshot({path:dir+'/'+name+'.jpg',type:'jpeg',quality:94});
}
const state=()=>page.evaluate(async()=>{
  const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
  const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
  const {webGpuEngine}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
  const {audioEngine}=await lib('/src/lib/audio/AudioEngine.ts');
  const {timingRuntime}=await lib('/src/lib/runtime/timing/TimingRuntime.ts');
  const {workflow}=JSON.parse(serializeWorkflow());
  const frame=webGpuEngine.getRenderDiagnostics().pgm;
  return {workflow,source:frame?.sourceId,pts:timingRuntime.selected.get(frame?.sourceId)?.pts,time:audioEngine.getState().time};
});

async function download(name,path){
  const [dl]=await Promise.all([page.waitForEvent('download',{timeout:150000}),click(name)]);
  await dl.saveAs(path);
  assert.equal(await dl.failure(),null);
}
async function exportLoop(name){
  if(!process.env.CHECK_EXPORTS)return;
  await download('Export loop · 720p',dir+'/'+name+'.mp4');
  console.log('export',name);
}
try{
  await load();
  const {workflow:initial}=await state();
  assert.equal(initial.edit.shots.length,12);
  assert.equal(initial.edit.shots[10].name,'Chorus');
  assert.equal(initial.signals.timing.features.drums.onsets.length,646);
  const red=c=>[8,9,10].includes(c.slot);
  const firstBlack=initial.edit.cues.find(c=>!red(c));
  assert(Math.abs(firstBlack.at-69.625729)<.01);
  assert(initial.edit.cues.filter(c=>c.at>=firstBlack.at).every(c=>!red(c)));
  console.log('loaded',initial.edit.cues.length,'cuts',firstBlack.at,'wardrobe');
  await shot('timing');
  await click('FOCUS EDIT');
  await shot('focus');
  await click('PLAY');
  for (let i=0; i<12; i++) {
    await click('Select source '+i+' preview');
    await page.waitForTimeout(390);
    assert.equal((await state()).source,(i<6?'top-':'bottom-')+(i%6));
  }
  await click('RESUME EDIT');
  await click('STOP');
  await shot('resumed');
  await click('Dance · 4 bars');
  await shot('dance');
  const dance=await state();
  console.log('dance',dance.time,dance.source,dance.pts);
  assert.equal(dance.source,'bottom-4');
  assert(Math.abs(dance.pts)<.04);
  await exportLoop('redline-dance');
  await click('Exit loop');
  for(const [name,kind] of [['Hard cut','Cut'],['Jump cut','Jump cut'],['Intercut','Intercut']]){
    await click(name);
    // The click commits the score synchronously. The media seek event and
    // resulting video frame follow on the next transport tick.
    const target=firstBlack.at-16*initial.edit.beat;
    await page.waitForFunction(t=>{
      const input=document.querySelector('.song-wave input');
      return input && Math.abs(Number(input.min)-t)<.09 && Math.abs(Number(input.value)-t)<.09;
    }, target);
    await page.waitForTimeout(110);
    const {workflow,time}=await state();
    console.log(name,'loop starts at',time,'expected',target);
    assert.equal(workflow.edit.cues.find(c=>c.at===firstBlack.at).transition,kind);
    assert(Math.abs(time-(firstBlack.at-16*initial.edit.beat))<.09);
    if(kind==='Jump cut'){
      await shot('jump-cut');
      await exportLoop('redline-jump');
    }
    if(kind!=='Intercut')await click('Exit loop');
  }
  await shot('handoff');
  assert.equal(await page.locator('.pre-roll.picture').count(),2);
  await click('Fit song');
  await click('Zoom into edit');
  await click('Zoom into edit');
  await click('Zoom out of edit');
  await click('Fit song');
  await click('Loop');
  const fx=label('Add output effect');
  const openFx=name=>page.locator('.output-fx .name',{hasText:name}).click();
  const strip=label('Monitored trigger');
  const clearFx=async()=>{
    while(await page.locator('.output-fx .name').count()){
      if(!await page.locator('.output-fx .name[aria-expanded="true"]').count())
        await page.locator('.output-fx .name').last().click();
      await page.locator('.output-fx').getByRole('button',{name:/^Remove /i}).click();
    }
  };
  const expectIds=async ids=>assert.deepEqual((await state()).workflow.output.inserts.map(s=>s.id),ids);
  await exportLoop('redline-intercut-dry');
  // A chain changes the picture, never the score. A/B must survive tab
  // changes and recall both the custom settings and the dry chain.
  const recipes=label('Output chain preset');
  const priorEdit=(await state()).workflow.edit;
  await recipes.selectOption('glass');
  await expectIds(['fluted','polar','grating']);
  await openFx('FLUTED GLASS');
  const shape=page.locator('.output-fx .shapes');
  await shape.getByRole('button',{name:/^punch$/i}).click();
  assert.equal((await state()).workflow.output.inserts[0].shape,'punch');
  await shape.getByRole('button',{name:/^hit$/i}).click();
  await click('PERFORM');
  await button('EDIT ON').waitFor();
  await click('Swap output chain');
  await expectIds([]);
  await click('TIMING');
  await click('Swap output chain');
  await expectIds(['fluted','polar','grating']);
  assert.deepEqual((await state()).workflow.edit,priorEdit);
  await shot('glass-house');
  if(process.env.CHECK_STUDIES==='1')await download('Export loop · 720p',dir+'/redline-glass.mp4');
  for(const [id,ids] of [['alloy',['rush','titanium','ripple']],['wire',['offset','fiber','flare']]]){
    await recipes.selectOption(id);
    await expectIds(ids);
    await shot(id);
    if(process.env.CHECK_STUDIES==='1')await download('Export loop · 720p',dir+'/redline-'+id+'.mp4');
  }
  await clearFx();
  await fx.selectOption('chain:stage');
  await shot('live-stage');
  await expectIds(['ripple','sweep','stretch']);
  assert.match(await strip.innerText(),/stem · drums/i);
  await openFx('LIGHT SWEEP');
  assert.match(await strip.innerText(),/stem · vocals/i);
  await openFx('PIXEL STRETCH');
  await label('PIXEL STRETCH trigger').selectOption('midi:synth');
  assert.match(await strip.innerText(),/midi · synth/i);
  await exportLoop('redline-musical-fx');
  const beforeHit=(await state()).time;
  await click('Next accent');
  await page.waitForTimeout(250);
  assert((await state()).time>beforeHit);
  await clearFx();
  await fx.selectOption('chain:flash');
  await expectIds(['rush','facet','flare']);
  await clearFx();
  await fx.selectOption('chain:print');
  await expectIds(['ink','split','neon']);
  await clearFx();
  for(const id of ['facet','rush','flare'])await fx.selectOption(id);
  await label('STARLIGHT preset').selectOption('2');
  await label('STARLIGHT trigger').selectOption('fft:high');
  await label('STARLIGHT source').selectOption('10');
  await click('Move STARLIGHT up');
  const {workflow:{output}}=await state();
  assert.deepEqual(output.inserts.map(s=>s.id),['facet','flare','rush']);
  assert.equal(output.inserts[1].drive,'fft:high');
  assert.equal(activeInserts(output,10).length,3);
  assert.equal(activeInserts(output,2).length,2);
  await click('Enable RUSH 3');
  await click('Bypass output chain');
  assert((await state()).workflow.output.bypass);
  await click('Bypass output chain');
  await shot('output-fx');
  await exportLoop('redline-intercut-fx');
  await click('Exit loop');
  await click('PLAY');
  await page.waitForTimeout(1000);
  const t=(await state()).time;
  await click('PERFORM');
  await shot('perform');
  assert.equal((await state()).workflow.workspace,'timing');
  await click('ARRANGE');
  await shot('arrange');
  const pads=page.locator('.am-pad');
  assert.equal(await pads.count(),12);
  assert.equal(await page.locator('.am-pad .am-still').count(),12);
  assert((await state()).time>t);
  await pads.nth(3).click();
  await page.waitForTimeout(270);
  assert.equal((await state()).source,'top-3');
  await pads.nth(3).click();
  await page.waitForTimeout(270);
  assert.notEqual((await state()).source,'top-3');
  await click('STOP');
  await click('TIMING');
  await click('Lock section');
  assert(await button('Reroll section').isDisabled());
  await click('Lock section');
  const original=(await state()).workflow.edit;
  await label('Edit preset').selectOption('4');
  await button('Apply draft').waitFor();
  assert.deepEqual((await state()).workflow.edit,original);
  await click('Apply draft');
  assert.notDeepEqual((await state()).workflow.edit,original);
  await click('Undo edit');
  assert.deepEqual((await state()).workflow.edit,original);
  await label('Edit preset').selectOption('6');
  await button('Apply draft').waitFor();
  assert.equal(await label('Skip %').inputValue(),'0');
  assert.equal(await label('Ramps %').inputValue(),'40');
  await shot('dotted');
  await click('Apply draft');
  const full=(await state()).workflow.edit;
  assert(full.cues.length>200);
  const skip=await label('Skip %').boundingBox();
  await page.mouse.click(skip.x+skip.width/2,skip.y+skip.height/2);
  await click('Apply draft');
  const thinned=(await state()).workflow.edit;
  console.log('Dotted pulse · all',full.cues.length,'half',thinned.cues.length);
  assert(thinned.cues.length<full.cues.length*.75&&thinned.cues.length>full.cues.length*.3);
  await click('Undo edit');
  assert.deepEqual((await state()).workflow.edit,full);
  await click('Undo edit');
  assert.deepEqual((await state()).workflow.edit,original);
  for(const id of ['ripple','sweep','stretch'])await fx.selectOption(id);
  assert(await fx.isDisabled());
  await shot('six-effects');
  await click('Remove PIXEL STRETCH');
  const looks=label('Shot look').locator('optgroup option');
  assert.equal(await looks.count(),28);
  await label('Shot look').selectOption(await looks.first().getAttribute('value'));
  await label('Shot motion').selectOption('Glide');
  const saved=(await state()).workflow;
  await click('WORKFLOW');
  const file=dir+'/edit.workflow.json';
  await download('SAVE WORKFLOW…',file);
  await click('Bypass output chain');
  await click('WORKFLOW');
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click('LOAD WORKFLOW…')]);
  await picker.setFiles(file);
  await page.waitForFunction(()=>document.body.innerText.toLowerCase().includes('workflow loaded'),null,{timeout:60000});
  await prepared(page);
  const restored=(await state()).workflow;
  assert.deepEqual(restored.edit,saved.edit);
  assert.deepEqual(restored.output,saved.output);
  assert.equal(restored.autoEdit,true);
  await click('Auto Edit');
  await shot('ramps');
  await click('Auto Edit');
  await shot('timing-restored');
  const count=await page.evaluate(async()=>{
    const path='/src/lib/stores/clipLibrary.ts';
    const {clipLibrary}=await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    let n=0; clipLibrary.subscribe(items=>n=items.length)(); return n;
  });
  assert.equal(count,12,'Reload should reuse the original twelve files');
  assert.deepEqual(errors,[]);
  console.log('PASS · prepared banks, scene choices, inserts, draft/undo, playback, workflow, library');
}catch(e){
  await page.screenshot({path:dir+'/failed.jpg',type:'jpeg',quality:90}).catch(()=>{});
  console.error(e.stack?.slice(0,810), e.message?.slice(0,390));
  process.exitCode=1;
}finally{await browser.close();}
