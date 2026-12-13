// Run in foreground Chrome against the prepared twelve-shot workflow.
// Use real controls for all playback, look and routing changes.
import assert from 'node:assert/strict';
import {openStudio,foreground,installAtlasProbe} from './visible-redline.mjs';

import clips from '../src/lib/studio/selects.json';
import {scoreCadence,scorePerform} from './score-perform.mjs';
import {scoreAttacks} from './score-output-attacks.mjs';

const chain=process.env.OUTPUT_CHAIN??'stage';
assert(['stage','flash','print','glass','alloy','wire'].includes(chain),'Unknown OUTPUT_CHAIN');
const areas=process.env.CHECK_AREAS==='1';
const compare=process.env.FRAME_LAB_COMPARE==='1';
const duration=Number(process.env.RACK_SECONDS??30);
assert([30,120].includes(duration));
if(process.env.TEST_GROOVE)assert(['STR8','SWNG','DOT'].includes(process.env.TEST_GROOVE),'Unknown TEST_GROOVE');
const suffix=duration===30?'':'-'+duration;
if(compare)assert(process.env.FRAME_LAB_ROOT,'Set FRAME_LAB_ROOT to your local Frame Lab checkout.');
const profile=compare&&process.env.MANUAL_SETUP!=='1';
const {browser,page,load}=await openStudio();
const dir='.artifacts/music-video/qa';
const button=name=>page.getByRole('button',{name,exact:true}).first();
const click=name=>button(name).click();
const label=name=>page.getByLabel(name,{exact:true}).first();
const shot=name=>page.screenshot({path:dir+'/'+name+'.jpg',type:'jpeg',quality:93});
const errors=[];
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
page.on('console',m=>{
  if(m.type()==='error'||/validation error|device lost|uncaptured error/i.test(m.text())){errors.push(m.text().slice(0,280));console.error(errors.at(-1));}
});
try{
  await load(profile?'pulse':'auto');
  if(!profile){
    await click('PERFORM');
    await click('EDIT ON');
  }
  await button('LIVE RACK').waitFor();
  await page.getByRole('button',{name:/CUTS & TIMING/}).first().click();
  if(profile){
    assert.equal(await label('Musical cut input').inputValue(),'beat');
    assert.equal(await label('Beat cut rule').inputValue(),'step');
    assert.equal(await label('Skip grid cuts').inputValue(),'0');
  }else{
    await label('Musical cut input').selectOption('beat');
    await label('Beat cut rule').selectOption('step');
  }
  await click('Close Cuts and Timing');
  if(profile)assert.equal(await label('Clip order').inputValue(),'linear');
  else await label('Clip order').selectOption('linear');
  const rail=page.locator('[data-bmx-pgm-rail]');
  const press=name=>rail.getByRole('button',{name,exact:true}).click();
  await press('1BT');
  if(compare){
    // The twelve full-size sources and the editor's output textures need
    // more space than the 540p default. Change the real preload controls.
    for(const [name,value] of [['GPU CAPACITY','20 GiB'],['PRELOAD','720p']]){
      await click(name);
      await page.getByRole('menuitemradio',{name:value,exact:true}).click();
    }
    if(profile)await click('TIME REMAPPING · ON');
    else{
      await click('TIME REMAPPING');
      await click('MUSIC PULSE · ALL CLIPS');
    }
    await button('REMAPPING ON').waitFor();
    assert.equal(await label('Music pulse chance').inputValue(),'40');
    await click('Close Time Remapping');
  }
  const add=label('Add output effect');
  if(profile)await page.getByRole('button',{name:/^PIXEL STRETCH/}).first().click();
  else for(const id of ['ripple','sweep','stretch'])await add.selectOption(id);
  const trigger=label('PIXEL STRETCH trigger');
  const routes=await trigger.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value));
  console.log('Triggers',routes.join(','));
  for(const value of ['fft:low','fft:mid','fft:high','stem:drums','stem:vocals','midi:synth','midi:bass'])assert(routes.includes(value));
  if(profile)assert.equal(await trigger.inputValue(),'auto');
  else await trigger.selectOption('midi:synth');
  if(chain!=='stage'){
    await label('Output chain preset').selectOption(chain);
    await page.locator('.output-fx .name').last().click();
    assert.equal(await label('Output chain preset').inputValue(),chain);
  }
  await page.waitForFunction(()=>document.body.innerText.includes('GPU CLIPS READY')||
    document.body.innerText.includes('GPU CACHE:'),null,{timeout:90000});
  await foreground(page);
  if(compare){
    await click('TIME REMAPPING · ON');
    await shot('perform-pulse');
    await click('Close Time Remapping');
    await press('1BT');
  }
  if(areas){
    // Opt in through the same controls as a user. This also exercises model
    // downloads, WebCodecs, storage and transfer to the compositor device.
    const cards=page.locator('.output-fx .name');
    for (const [index,area,kind] of [[0,'far','depth'],[1,'background','person']]){
      const card=cards.nth(index);
      if(await card.getAttribute('aria-expanded')!=='true')await card.click();
      await page.locator('.output-fx select[aria-label$=" area"]').selectOption(area);
      const pass=page.locator('.output-fx .pass');
      const all=button('Prepare '+kind+' for all sources');
      await Promise.race([all.waitFor(),pass.getByText(/12\/12 ready/).waitFor()]);
      if(await all.isVisible())await all.click();
      await page.waitForFunction(()=>{
        const pass=document.querySelector('.output-fx .pass');
        return pass?.innerText.includes('12/12 ready')||pass?.classList.contains('error');
      },null,{timeout:300000,polling:300});
      console.log('Local preparation',await pass.innerText());
      assert.match(await pass.innerText(),/12\/12 ready/);
    }
  }
  await shot('perform-ready');
  if(compare)await installAtlasProbe(page);
  const prep=await page.evaluate(async ({compare,duration,areas})=>{
    const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    const {performTimeSamplerFrames:frames}=await lib('/src/lib/runtime/PerformTimeSamplerFrames.ts');
    const {webGpuEngine:g}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
    const {audioEngine:audio}=await lib('/src/lib/audio/AudioEngine.ts');
    const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
    const {liveMusic}=await lib('/src/lib/stores/outputMusic.ts');
    const {liveRack,outputIds}=await lib('/src/lib/modules/outputRack.ts');
    const {sampleEnergy}=await lib('/src/lib/audio/bandHits.ts');
    const modes=liveRack.inserts.map(fx=>outputIds.indexOf(fx.id));
    const {driveFor,driveLane}=await lib('/src/lib/modules/musicDrive.ts');
    const {performRampClocks:clocks}=await lib('/src/lib/runtime/PerformRampClocks.ts');
    const sampled=new Map();
    if(compare){
      const sample=clocks.samplePulse;
      clocks.samplePulse=function(slot,duration,frame){
        const value=sample.apply(this,arguments);
        sampled.set(slot,value);
        return value;
      };
    }
    const queue=g.getDevice().queue,upload=queue.copyExternalImageToTexture;
    const {audioTimeline}=await lib('/src/lib/transport/index.ts');
    let uploads=0,submits=0,clockSample=0,lastSubmit=0;
    const publish=audioTimeline.publishFrame;
    audioTimeline.publishFrame=function(){
      clockSample=performance.now();
      return publish.call(this);
    };
    const probe=compare?window.traceAtlas(frames.entries.values()):null;
    const copiedPts=slot=>{
      const current=frames.selections.get(slot);
      const output=frames.entries.get(current?.key)?.bank.consumers.get(slot);
      return probe.pts(output?.view);
    };
    const submit=queue.submit;
    queue.submit=function(...args){
      const ret=submit.apply(this,args);
      submits++;lastSubmit=performance.now();
      probe?.submitted(args[0]);
      return ret;
    };
    // Verify actual data submitted to the insert uniforms, with no GPU readback.
    const write=queue.writeBuffer, gpuLevels=modes.map(()=>0);
    const indices=modes.map(()=>null);
    const bands=['low','mid','high'],peaks=[0,0,0];
    let spectralMismatch=0,at=0;
    queue.writeBuffer=function(...args){
      const data=args[2];
      if(observe && args[0].label==='Program insert' && data instanceof Float32Array && (data.length===12||data.length===16)){
        const i=modes.indexOf(data[0]);
        if(i>=0){
          gpuLevels[i]=data[5];
          if(data.length===16)indices[i]=[data[12],data[13],data[14],data[15]];
          for(let b=0;b<3;b++){
            const expected=sampleEnergy(liveMusic.energy,at,bands[b])*liveRack.inserts[i].beat/100;
            if(!Number.isFinite(data[8+b])||Math.abs(data[8+b]-expected)>1e-5)spectralMismatch++;
            peaks[b]=Math.max(peaks[b],data[8+b]);
          }
        }
      }
      return write.apply(this,args);
    };
    queue.copyExternalImageToTexture=function(...args){uploads++;return upload.apply(this,args);};
    // Measure each actual submission from the first Play frame. Reading the
    // most recent PGM frame on an unrelated rAF can pair a held tick with
    // a newer resident selection (especially immediately after Play).
    let observe=null;
    const render=g.renderAll;
    g.renderAll=function(frame){
      gpuLevels.fill(0);
      if(areas)indices.fill(null);
      at=frame.positionSeconds;
      const enter=performance.now();
      const value=render.call(this,frame);
      if(observe&&frame.playing)observe(frame,enter);
      return value;
    };
    window.armCapture=()=>{
      const result=[],start=performance.now();
      const before=frames.diagnostics;
      const {perform,live,signals}=JSON.parse(serializeWorkflow()).workflow;
      const lanes=liveRack.inserts.map(fx=>{
        const lane=driveLane(liveMusic,fx);
        return {lane,id:fx.id,hits:liveMusic.get(lane)?.hits.map(e=>e.time)??[]};
      });
      const settings=live.timing;
      const controls={remapping:settings.performRemapping,pulse:settings.performPulse,
        chance:settings.performPulseChance??40,every:settings.performEveryStep};
      window.captureTime=-1;
      let previous=0,last,hidden=false;
      const updates=[],longFrames=[],queueMs=[];
      const perf=PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')?
        new PerformanceObserver(list=>{
          for(const f of list.getEntries())longFrames.push({at:f.startTime-start,ms:f.duration,
            scripts:f.scripts.map(s=>[s.sourceFunctionName,s.duration])});
        }):null;
      perf?.observe({type:'long-animation-frame'});
      uploads=submits=spectralMismatch=0;
      peaks.fill(0);
      observe=(frame,enter)=>{
        if(!document.hasFocus()||document.visibilityState!=='visible')hidden=true;
        const time=performance.now(),diagnostics=g.getRenderDiagnostics(),o=diagnostics.pgm;
        window.captureTime=frame.positionSeconds;
        if(compare&&frame.positionSeconds>=duration)return;
        const stamp=audio.ctx.getOutputTimestamp();
        updates.push({id:frame.frameId,t:frame.positionSeconds,audio:frame.contextTimeSeconds,stamp:stamp.contextTime,
          stampAge:enter-stamp.performanceTime,at:enter-start,interval:last?enter-last:0,renderer:time-enter,rendered:o?.renderedThisFrame});
        last=enter;
        if(!o?.renderedThisFrame)return;
        if(result.length%8===0){
          const sent=lastSubmit;
          queue.onSubmittedWorkDone().then(()=>queueMs.push(performance.now()-sent));
        }
        const selections=frames.diagnostics.selections;
        const f=selections.find(s=>s.slot===o.sourceId);
        const decks=compare?selections.map(s=>[s.slot,s.pts,sampled.get(s.slot)?.segment,sampled.get(s.slot)?.rate,s.frameId]):undefined;
        const previews=compare?Object.values(diagnostics).filter(d=>d!==o&&d.renderedThisFrame&&d.frameId===frame.frameId)
          .map(d=>[d.sourceId,d.sourceFramePts,d.sourceFrameId,copiedPts(d.sourceId)]):undefined;
        result.push({slot:o.sourceId,time:frame.positionSeconds,beat:frame.beatPosition,period:frame.beatIntervalSeconds,
          path:o.samplePath,pts:o.sourceFramePts,selected:f?.pts,dt:previous?time-previous:0,fromPlay:time-start,
          submitted:o.frameId,tick:frame.frameId,sourceFrameId:o.sourceFrameId,decks,previews,texturePts:compare?copiedPts(o.sourceId):undefined,
          workMs:lastSubmit-clockSample,submits,
          submitTime:frame.positionSeconds+(lastSubmit-clockSample)*frame.playbackRate/1000,
          masks:areas?[...indices]:undefined,
          gpu:[...gpuLevels],fx:liveRack.inserts.map(fx=>driveFor(liveMusic,fx,frame).strength)});
        previous=time;
      };
      window.finishCapture=async()=>{
        observe=null;
        perf?.disconnect();
        await queue.onSubmittedWorkDone();
        return {hidden,uploads,updates,longFrames,queueMs,lanes,peaks,spectralMismatch,song:signals?.timing?.sourceSha256,controls,clock:audio.getProofPlaybackDiagnostics().sourceKind,perform,before,after:frames.diagnostics,result};
      };
    };
    return {insertsReady:!!g.inserts,bytes:frames.diagnostics.usedBytes,ready:frames.diagnostics.assets.filter(s=>s.ready).length,assets:frames.diagnostics.assets.length};
  },{compare,duration,areas});
  console.log('Perform ready',prep);
  assert.equal(prep.ready,12);
  assert.equal(prep.insertsReady,true,'Output FX must be ready before Play');
  for(const [feel,key] of ['STR8','SWNG','DOT'].entries()){
    if(process.env.TEST_GROOVE&&process.env.TEST_GROOVE!==key)continue;
    await press(key);
    await foreground(page);
    if(compare){
      await rail.getByRole('button',{name:/^PGM source 0:/}).click();
      await page.waitForTimeout(250);
    }
    await page.evaluate(()=>window.armCapture());
    await click('PLAY');
    if(compare)await page.waitForFunction(t=>window.captureTime>=t,duration,{timeout:(duration+15)*1000,polling:150});
    else await page.waitForTimeout(Number(process.env.GROOVE_MS)||24000);
    const data=await page.evaluate(()=>window.finishCapture());
    await shot('perform-'+key+suffix);
    await click('STOP');
    await Bun.write(dir+(compare?'/perform-':'/rack-')+key+suffix+'.json',JSON.stringify(data));
    let cadence;
    if(compare){
      const score=await scorePerform(process.env.FRAME_LAB_ROOT,data,feel,duration);
      cadence=score.summary.cadence;
      const attacks=scoreAttacks(data.result,data.lanes,duration);
      score.attacks=attacks;
      if(attacks.length!==3||attacks.some(a=>!a.attacks||a.late||a.silent||a.superseded))score.pass=false;
      console.log('Frame Lab ↔ Perform',JSON.stringify(score.summary));
      console.log('Music hits',JSON.stringify(attacks));
      await Bun.write(dir+'/score-'+key+suffix+'.json',JSON.stringify(score,null,2));
      if(!score.pass)process.exitCode=1;
    }
    const {result,perform}=data;
    assert(!data.hidden&&result.length>80);
    assert.equal(perform.feel,feel);
    assert.equal(perform.intervalBeats,1);
    assert.equal(perform.clipOrder,'linear');
    const boundary=n=>feel===1?2*Math.floor(n/2)+(n%2?4/3:0):n*(feel===2?1.5:1);
    const planned=[];
    for(let n=0;boundary(n)<=result.at(-1).beat;n++)if(boundary(n)>result[0].beat)planned.push(boundary(n));
    const changes=result.filter((r,i)=>i&&r.slot!==result[i-1].slot);
    const delays=planned.map((at,i)=>{
      const row=changes.find(r=>r.beat>=at-1e-7 && r.beat<(planned[i+1]??Infinity)-1e-7);
      return row?(row.beat-at)*row.period*1000:null;
    });
    let skipped=0;
    const tick=r=>Math.floor(r.time*24+1e-6);
    for(let i=1;i<result.length;i++){
      const count=tick(result[i])-tick(result[i-1])-1;
      if(count<1)continue;
      skipped+=count;
      if(skipped<4){
        const r=result[i];
        console.log('Tick gap',JSON.stringify(data.updates.filter(o=>Math.abs(o.id-r.tick)<=2)));
      }
    }
    const mismatched=result.filter(r=>r.fx.some((s,i)=>Math.abs(s-r.gpu[i])>.0011));
    const bad=result.filter(r=>r.submitted!==r.tick||r.path!=='resident-frame-bank'||!Number.isFinite(r.pts)||r.pts!==r.selected);
    assert.deepEqual(data.before.assets.map(a=>[a.id,a.decodedFrames,a.uploadedFrames]),data.after.assets.map(a=>[a.id,a.decodedFrames,a.uploadedFrames]));
    const p95=a=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];
    let samples=0,wrongMask=0;
    if(areas){
      for(const row of result){
        const i=(row.slot.startsWith('top-')?0:6)+Number(row.slot.split('-')[1]);
        // The fixture contains 96 fps video starting at zero. Each prepared
        // frame covers four source frames, with the last held until the cut.
        const expected=Math.min(row.pts*24,Math.round(clips[i].duration*24)-1);
        for(const stage of [0,1]){
          if(row.gpu[stage]<=0)continue;
          samples++;
          const mask=row.masks[stage];
          if(!mask||!Number.isFinite(mask[0])||Math.abs(mask[0]-expected)>.005||
            mask[1]!==1||mask[2]!==1||mask[3]!==1-stage)wrongMask++;
        }
        if(row.masks[2])wrongMask++;
      }
      if(!samples||wrongMask)process.exitCode=1;
    }
    const stats={key,chain,samples,wrongMask,peaks:data.peaks,spectralMismatch:data.spectralMismatch,clock:data.clock,frames:result.length,queueSubmits:result.at(-1).submits,
      cadence:cadence??scoreCadence(data),
      workP95:p95(result.map(r=>r.workMs)),queueP95:p95(data.queueMs),uniformMismatch:mismatched.length,planned:planned.length,changes:changes.length,covered:new Set(result.map(r=>r.slot)).size,
      longestRaf:Math.max(...data.updates.map(o=>o.interval)),longFrames:data.longFrames.length,
      skips:skipped,unmatched:delays.filter(d=>d===null).length,late:delays.filter(d=>d>1000/24).length,
      worst:Math.max(...delays),ptsMismatch:bad.length,uploads:data.uploads,
      first:changes.slice(0,9).map(c=>c.beat.toFixed(2)),strength:result[0].fx.map((_,i)=>Math.max(...result.map(r=>r.fx[i])).toFixed(2))};
    console.log(JSON.stringify(stats));
    if(bad.length)console.log('Mismatch',bad[0]);
    if(mismatched.length)console.log('Envelope mismatch',mismatched[0]);
    if(stats.spectralMismatch||stats.peaks.some(p=>!(p>0&&p<=1))||stats.planned!==stats.changes||stats.uniformMismatch||stats.unmatched||stats.late||stats.skips||stats.covered!==12||stats.ptsMismatch||stats.uploads)process.exitCode=1;
  }
  assert.deepEqual(errors,[]);
}catch(e){
  console.error(e.stack?.slice(0,720));
  await shot('groove-failed').catch(()=>{});
  console.log((await page.locator('footer').first().innerText().catch(()=>'' )).slice(0,230));
  process.exitCode=1;
}finally{await browser.close();}
