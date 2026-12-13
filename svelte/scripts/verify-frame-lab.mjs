// Run with Bun against a Vite dev build and the prepared twelve-shot fixture.
// Frame Lab stays external. Its scorer checks clip epochs and signed PTS residuals.
import {openStudio, foreground, installAtlasProbe} from './visible-redline.mjs';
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
  const skips=[];
  for (const [i,entry] of observations.entries()) {
    const {time, slot, pts} = entry;
    const expected = sample(edit,time);
    const event = events.findLast(e=>e.at<=time);
    const match = RACK_SLOT_IDS[expected.main.slot]===slot;
    if(!match) wrongSlot++;
    const tick = Math.floor(time*24+1e-6);
    if(previous!==undefined && tick>previous+1) {
      missingTicks+=tick-previous-1;
      if(skips.length<5) skips.push({tick,previous,context:observations.slice(Math.max(0,i-2),i+1)});
    }
    previous=tick;
    const target = expected.mix===1?expected.second:expected.seconds;
    score.observe(time,match?event.id:-1,pts-target,1/96);
  }
  const {stress,...summary} = score.summary(end,1/24);
  const row={...stats,frames:observations.length,begin,end,missingTicks,skips,wrongSlot,...summary};
  console.log(JSON.stringify(row));
  if(summary.rejectedFrames) console.log('Rejected sample',score.observations.find(o=>!o.accepted));
  if(stats.submits!==observations.length || stats.checkedViews<observations.length ||
    wrongSlot || summary.missedCuts || summary.rejectedFrames || missingTicks ||
    !summary.cuts || summary.cuts!==summary.onTimeCuts || stats.uploads) process.exitCode=1;
  return row;
}

const {browser,page,load}=await openStudio();
try {
  page.on('pageerror',err=>{console.error(err.message);process.exitCode=1;});
  page.on('console',m=>{
    if(['error','warning'].includes(m.type()))console.warn(m.text().slice(0,320));
    if(m.type()==='error'||/validation error|device lost|uncaptured error/i.test(m.text()))process.exitCode=1;
  });
  const button=name=>page.getByRole('button',{name,exact:true}).first();
  await load();
  await installAtlasProbe(page);
  const {edit,adapter}=await page.evaluate(async()=>{
    const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);

    const {timingRuntime}=await lib('/src/lib/runtime/timing/TimingRuntime.ts');
    const {webGpuEngine:renderer}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
    const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
    const {audioEngine:audio}=await lib('/src/lib/audio/AudioEngine.ts');
    const queue=renderer.getDevice().queue, submit=queue.submit, copy=queue.copyExternalImageToTexture;
    const studio=await lib('/src/lib/studio/session.ts');
    const {RACK_SLOT_IDS:slots}=await lib('/src/lib/modules/rackSlots.ts');
    const probe=window.traceAtlas(timingRuntime.banks.values());
    let submits=0,uploads=0;
    queue.submit=function(...args){
      const ret=submit.apply(this,args);
      submits++;
      probe.submitted(args[0]);
      return ret;
    };
    queue.copyExternalImageToTexture=function(...args){uploads++;return copy.apply(this,args);};
    const wait=()=>new Promise(requestAnimationFrame);
    const render=renderer.renderAll;
    let observe;
    renderer.renderAll=function(timeline){
      const output=render.call(this,timeline);
      if(observe&&timeline.playing)observe(timeline);
      return output;
    };
    window.measure=async name=>{

      await wait();
      const start=performance.now(), observations=[], gaps=[],latency=[],intervals=[];
      let lastRaf=start,checkedViews=0;
      function check(slot){
        const selected=timingRuntime.textureFor(slot);
        if(!selected||probe.pts(selected.view)!==selected.pts)invalid='Stale texture '+slot+' at '+selected?.pts;
        checkedViews++;
      }
      let previous,priorRaf,invalid='';
      const clock=audio.getProofPlaybackDiagnostics().sourceKind;
      submits=uploads=0;
      observe=timeline=>{
        if(document.visibilityState!=='visible'||!document.hasFocus())invalid='Chrome lost the foreground during measurement';
        const now=performance.now(), frame=renderer.getRenderDiagnostics().pgm;
        const raf=now-lastRaf;
        lastRaf=now;
        intervals.push(raf);
        const current={elapsed:now-start,position:timeline.positionSeconds,ctx:timeline.contextTimeSeconds,
          audio:audio.ctx?.currentTime,stamp:audio.ctx?.getOutputTimestamp(),media:audio.mediaElement?.currentTime};
        const last=priorRaf;
        priorRaf=current;
        if(!frame?.renderedThisFrame)return;
        if(frame.frameId!==timeline.frameId||frame.samplePath!=='resident-frame-bank')invalid='Unexpected program surface '+JSON.stringify(frame);
        const scene=studio.program;
        if(!scene)invalid='Editor left its active sequence';
        else{
          check(slots[scene.a.slot]);
          if(scene.b)check(slots[scene.b.slot]);
          if(timingRuntime.textureFor('studio-history'))check('studio-history');
        }
        const gap=previous?now-previous:0;
        if(previous)gaps.push(gap);
        previous=now;
        const pts=Number(frame.uniformHash.split(':')[1]);
        if(!Number.isFinite(pts))invalid='Missing prepared frame '+JSON.stringify(frame);
        observations.push({time:timeline.positionSeconds,slot:frame.sourceId,pts,gap,raf,last,current});
        if(observations.length%8===0)queue.onSubmittedWorkDone().then(()=>latency.push(performance.now()-now));
      };
      while(performance.now()-start<15400)await wait();
      observe=null;
      if(invalid)throw Error(invalid);
      await queue.onSubmittedWorkDone();
      const p95=a=>a.sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1];
      return {name,clock,observations,submits,uploads,checkedViews,gapP95:p95(gaps),rafP95:p95(intervals),rafMax:Math.max(...intervals),queueP95:p95(latency),bytes:timingRuntime.diagnostics.usedBytes};
    };
    return {edit:JSON.parse(serializeWorkflow()).workflow.edit,adapter:(await navigator.gpu.requestAdapter())?.info?.architecture};
  });
  console.log('GPU',adapter);
  await button('FOCUS EDIT').click();
  const seek = page.getByLabel('Seek song',{exact:true});
  const reports=[];
  async function measure(name) {
    await foreground(page);
    const box = await seek.boundingBox();
    const duration = Number(await seek.getAttribute('max'));
    assert(box && duration > 75);
    await page.mouse.click(box.x + box.width * 60/duration,box.y+box.height*.65);
    await page.waitForTimeout(400);
    await button('PLAY').click();
    await page.waitForTimeout(300);
    const result = await page.evaluate(n=>window.measure(n), name);
    await button('STOP').click();
    reports.push(report(edit,result));
    await Bun.write('.artifacts/music-video/qa/timing-seam.json',JSON.stringify({adapter,reports},null,2));
  }
  await measure('dry');
  const fx=page.getByLabel('Add output effect',{exact:true});
  await fx.selectOption('chain:stage');
  await page.locator('.output-fx .name',{hasText:'PIXEL STRETCH'}).click();
  await page.getByLabel('PIXEL STRETCH trigger',{exact:true}).selectOption('midi:synth');
  await measure('ripple + sweep + stretch');
  for(const id of ['facet','flare','rush'])await fx.selectOption(id);
  await measure('six inserts');
  await button('Bypass output chain').click();
  await measure('bypass');
} finally {
  await browser.close();
}
