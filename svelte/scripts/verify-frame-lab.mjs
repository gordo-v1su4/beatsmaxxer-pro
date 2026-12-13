// Run with Bun against a Vite dev build and the prepared twelve-shot fixture.
// Frame Lab stays external. Its scorer checks clip epochs and signed PTS residuals.
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sample,intercutWindows} from '../src/lib/studio/score.ts';
import {RACK_SLOT_IDS} from '../src/lib/modules/rackSlots.ts';
import assert from 'node:assert/strict';

if (!process.env.FRAME_LAB_ROOT) throw Error('Specify the local Frame Lab checkout in FRAME_LAB_ROOT.');
const scoring = resolve(process.env.FRAME_LAB_ROOT, 'web/src/benchmark/scoring.ts');
const {FrameScore} = await import(pathToFileURL(scoring).href);

function report(edit, result) {
  const {observations, ...stats} = result;
  assert(observations.length > 100, 'Insufficient program observations');
  const begin = observations[0].time, end = observations.at(-1).time;
  const boundaries = new Set([begin]);
  for (const [index,cue] of edit.cues.entries()) {
    boundaries.add(cue.at);
    if (index && cue.transition === 'Intercut') {
      const span=(cue.at-edit.cues[index-1].at)/edit.beat;
      for (const beats of intercutWindows(span).flat()) boundaries.add(cue.at - beats * edit.beat);
    }
  }
  const events = [];
  for (const at of [...boundaries].sort((a,b)=>a-b)) {
    if (at < begin || at > end) continue;
    const slot = sample(edit, at+1e-6).main.slot;
    if (events.at(-1)?.slot === slot) continue;
    events.push({at, id:events.length, slot, speed:0, source:0, pattern:at===begin?'preroll':'cut'});
  }
  // Frame Lab's fixed-speed schedules cannot encode custom choreography.
  // Subtract the expected nonlinear PTS before scoring against zero.
  const score = new FrameScore(events, 600, 96);
  let missingTicks=0, previous, wrongSlot=0;
  for (const {time, slot, pts} of observations) {
    const expected = sample(edit,time);
    const event = events.findLast(e=>e.at<=time);
    const match = RACK_SLOT_IDS[expected.main.slot]===slot;
    if(!match) wrongSlot++;
    const tick = Math.floor(time*24+1e-6);
    if(previous!==undefined) missingTicks+=Math.max(0,tick-previous-1);
    previous=tick;
    const target = expected.mix===1?expected.second:expected.seconds;
    score.observe(time,match?event.id:-1,pts-target,1/96);
  }
  const {stress,...summary} = score.summary(end,1/24);
  console.log(JSON.stringify({...stats,frames:observations.length,begin,end,missingTicks,wrongSlot,...summary}));
  if(summary.rejectedFrames) console.log('Rejected sample',score.observations.find(o=>!o.accepted));
  if(wrongSlot || summary.missedCuts || summary.rejectedFrames || missingTicks) process.exitCode=1;
}

const browser=await chromium.launch({channel:'chrome',headless:true,args:[
  '--enable-unsafe-webgpu','--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--mute-audio'
]});
try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  page.on('pageerror',err=>{console.error(err.message);process.exitCode=1;});
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.warn(m.text().slice(0,320));});
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  await page.goto(process.env.DEV_URL || 'http://localhost:5174/',{waitUntil:'domcontentloaded'});
  await button('WORKFLOW').waitFor();
  await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
  await page.waitForTimeout(800);
  await button('WORKFLOW').click();
  await page.getByText('REDLINE · 12 SHOTS / AUTO EDIT',{exact:true}).click();
  await page.waitForFunction(async()=>{
    const path='/src/lib/runtime/timing/TimingRuntime.ts';
    const {timingRuntime}=await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    return timingRuntime.diagnostics.assets.filter(s=>s.ready&&s.fps>=95.99).length===12 &&
      !!document.querySelector('.auto-edit') && document.body.innerText.includes('WORKFLOW');
  },null,{timeout:90000});
  await page.waitForFunction(()=>document.body.innerText.split('96 FPS').length>=13 || document.body.innerText.split('96 fps').length>=13,null,{timeout:13000}).catch(()=>{});
  await page.waitForTimeout(2600);
  const {edit,adapter}=await page.evaluate(async()=>{
    const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    const {audioEngine}=await lib('/src/lib/audio/AudioEngine.ts');
    const {timingRuntime}=await lib('/src/lib/runtime/timing/TimingRuntime.ts');
    const {webGpuEngine:renderer}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
    const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
    const queue=renderer.getDevice().queue, submit=queue.submit, copy=queue.copyExternalImageToTexture;
    let submits=0,uploads=0;
    queue.submit=function(...args){submits++;return submit.apply(this,args);};
    queue.copyExternalImageToTexture=function(...args){uploads++;return copy.apply(this,args);};
    const wait=()=>new Promise(requestAnimationFrame);
    window.measure=async name=>{
      audioEngine.seek(60);
      await new Promise(r=>setTimeout(r,500));
      await wait();
      const start=performance.now(), observations=[], gaps=[],latency=[];
      let previous,last=renderer.getRenderDiagnostics().pgm?.frameId;
      submits=uploads=0;
      while(performance.now()-start<15400){
        await wait();
        const now=performance.now(), frame=renderer.getRenderDiagnostics().pgm;
        if(!frame?.frameId||frame.frameId===last)continue;
        last=frame.frameId;
        if(previous)gaps.push(now-previous);
        previous=now;
        const pts=Number(frame.uniformHash.split(':')[1]);
        if(!Number.isFinite(pts))throw Error('Missing prepared frame '+JSON.stringify(frame));
        observations.push({time:renderer.frameCtx.timeline.positionSeconds,slot:frame.sourceId,pts});
        if(observations.length%8===0)queue.onSubmittedWorkDone().then(()=>latency.push(performance.now()-now));
      }
      await queue.onSubmittedWorkDone();
      const p95=a=>a.sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1];
      return {name,observations,submits,uploads,gapP95:p95(gaps),queueP95:p95(latency),bytes:timingRuntime.diagnostics.usedBytes};
    };
    return {edit:JSON.parse(serializeWorkflow()).workflow.edit,adapter:(await navigator.gpu.requestAdapter())?.info?.architecture};
  });
  console.log('GPU',adapter);
  await button('PLAY').click();
  await page.waitForTimeout(500);
  report(edit,await page.evaluate(()=>window.measure('dry')));
  for(const id of ['facet','flare','rush'])await page.getByLabel('Add output effect',{exact:true}).selectOption(id);
  await page.waitForTimeout(500);
  report(edit,await page.evaluate(()=>window.measure('three inserts')));
  await button('Bypass output chain').click();
  report(edit,await page.evaluate(()=>window.measure('bypass')));
  await button('STOP').click();
} finally {
  await browser.close();
}
