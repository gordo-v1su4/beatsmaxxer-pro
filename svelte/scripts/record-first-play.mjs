// A single full-speed take, including stable clock marks at the two actual clicks.
import {openStudio,foreground,prepared} from './visible-redline.mjs';
import {checkSources, beginRecording, local} from './studio-recording.mjs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const name='first-play';
const dir=resolve(local,'showcase',name+'-'+Date.now());
const url = new URL(process.env.DEV_URL || 'http://127.0.0.1:5174/');
assert(['127.0.0.1','localhost'].includes(url.hostname));
const {browser,page}=await openStudio(['--auto-select-tab-capture-source-by-title=BMX-Proof-'+name]);
const b=name=>page.getByRole('button',{name,exact:true}).first();
const wait=ms=>page.waitForTimeout(ms);
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',msg=>{if (msg.type()==='error'&&/WebGPU|device lost|validation error/i.test(msg.text()))errors.push(msg.text())});
try{
 const sources=await checkSources();
 console.log('take',dir);
 await page.goto(url.href,{waitUntil:'domcontentloaded'});
 await b('WORKFLOW').waitFor();
 await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
 await foreground(page);
 const vol=page.locator('.vol-block input'),box=await vol.boundingBox();
 await vol.click({position:{x:box.width*.3,y:box.height/2}});
 await page.mouse.move(22,100);
 const rec=await beginRecording({page,label:name,dir,sources});
 await rec.mark('Start');
 await page.evaluate(()=>{
   const el=window.studioProof;
   el.clicks=[];
   addEventListener('click',e=>{
     const target=e.target.closest('button');if(!target)return;
     const r=target.getBoundingClientRect();
     el.clicks.push({label:target.innerText.trim().slice(0,60),ms:performance.now()-el.start,x:e.clientX,y:e.clientY,w:r.width,h:r.height});
   },true);
 });
 await wait(700);
 await b('WORKFLOW').click();await rec.mark('Open Workflow');
 const preset=b('REDLINE · 12 SHOTS / AUTO EDIT');
 await wait(400);await preset.hover();await wait(850);
 await preset.click();
 await rec.mark('Load prepared Auto Edit');
 await prepared(page);
 await rec.mark('All twelve resident banks ready');
 await b('PLAY').click();
 await rec.mark('Play');
 const probe=await page.evaluate(async()=>{
  const load=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
  const {audioEngine}=await load('/src/lib/audio/AudioEngine.ts');
  const {webGpuEngine}=await load('/src/lib/rendering/webgpu/WebGpuEngine.ts');
  const {serializeWorkflow}=await load('/src/lib/runtime/workflowFile.ts');
  const el=window.studioProof;
  let frame,play;
  for(let n=0;n<120;n++){
   frame=webGpuEngine.getRenderDiagnostics().pgm;
   play=audioEngine.getState();
   if(frame?.sourceId && play.time>.02 && play.playing)break;
   await new Promise(requestAnimationFrame);
  }
  const clock=performance.now()-el.start;
  const {edit}=JSON.parse(serializeWorkflow()).workflow;
  return {time:play.time,clock,source:frame?.sourceId,playing:play.playing,cuts:edit.cues.length,shots:edit.shots.length};
 });
 assert(probe.playing&&probe.shots===12&&probe.time>.02&&probe.source);
 await rec.mark('Transport advancing');
 await wait(1800);
 await b('FOCUS EDIT').click();await rec.mark('Focus edit');
 await wait(3200);
 await b('Intercut').click();await rec.mark('Intercut');
 await wait(10400);
 await b('PERFORM').click();await rec.mark('Perform');
 await wait(3200);
 await b('STOP').click(); await rec.mark('Stop');await wait(290);
 const clicks=await page.evaluate(()=>window.studioProof.clicks);
 await rec.finish();
 assert.deepEqual(errors,[]);
 await Bun.write(resolve(dir,'positions.json'),JSON.stringify({clicks,probe},null,2));
 console.log('Preset click to advancing transport (ms)',probe.clock-clicks[1].ms, 'cuts',probe.cuts);
} finally {await browser.close()}
