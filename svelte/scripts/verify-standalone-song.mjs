// Use ordinary upload controls in visible Chrome. No prepared song grid,
// workflow, stems or MIDI. Videos are the existing local high-rate clips.
import {openStudio,foreground} from './visible-redline.mjs';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';

const dir='.artifacts/music-video/qa';
await mkdir(dir,{recursive:true});
const song='.artifacts/demo-media/dcdd62fa682862cfa2ec11015acd5eb7ac773cc499d6edad98f57d692e68943b.mp3';
const files=['09-Eyes','11-Chorus','03-Formation','01-Corridor'].map(n=>'.artifacts/music-video/prepared/'+n+'.mp4');
const {browser,page}=await openStudio();
const errors=[];
page.on('request',request=>{
  if(request.method()==='POST'&&/\/(?:__api|api)\/(?:analyze|media|storage)/.test(request.url()))errors.push('Unexpected hosted request');
});
page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
page.on('console',m=>{if(m.type()==='error'||/validation error|device lost|uncaptured error/i.test(m.text()))console.warn(m.text().slice(0,180));});
const button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
const click=name=>button(name).click();
const label=name=>page.getByLabel(name,{exact:true}).first();
const shot=name=>page.screenshot({path:dir+'/local-'+name+'.jpg',type:'jpeg',quality:94});
async function upload(control,files){
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click(control)]);
  await picker.setFiles(files);
}
async function ready(){
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='PLAY'&&!b.disabled),null,{timeout:60000});
  await foreground(page);
}
const probe=()=>page.evaluate(async()=>{
  const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
  const {liveMusic}=await lib('/src/lib/stores/outputMusic.ts');
  const {liveRack}=await lib('/src/lib/modules/outputRack.ts');
  const {driveLane}=await lib('/src/lib/modules/musicDrive.ts');
  const {audioEngine:a}=await lib('/src/lib/audio/AudioEngine.ts');
  const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
  const {workflow:w}=JSON.parse(serializeWorkflow());
  const s=a.getState();
  return {input:[...liveMusic].map(([id,lane])=>[id,lane.hits.length]),routes:liveRack.inserts.map(i=>driveLane(liveMusic,i)),
    grid:[w.perform.feel,w.perform.intervalBeats,w.live.timing.performSkipPercent,w.live.timing.performRemapping,
      w.live.timing.performPulse,w.live.timing.performPulseChance],effects:w.output.inserts.map(f=>f.id),
    clips:w.perform.clipOrder,beats:a.getBeatGrid().length,bpm:s.bpm,duration:s.duration,status:s.analysisStatus,onsets:a.getAnalysisOnsets().length,
    cuts:w.edit?.cues?.length,shots:w.edit?.shots?.length,sections:w.edit?.parts?.length};
});
try{
  await page.goto(process.env.DEV_URL||'http://localhost:5174/',{waitUntil:'domcontentloaded'});
  await button('WORKFLOW').waitFor();
  await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
  await foreground(page);
  const vol=page.locator('.vol-block input'),box=await vol.boundingBox();
  await vol.click({position:{x:box.width*.28,y:box.height/2}});
  const start=performance.now();
  await upload('SONG',song);
  if(await button('LOCAL ONLY').isVisible())await click('LOCAL ONLY');
  await button('REMOVE').waitFor();
  await upload(/^CLIPS\b/i,files);
  await button(/^CLIPS\s*4\//i).waitFor();
  const add=label('Add output effect');
  await add.selectOption('chain:stage');
  await label('RIPPLE trigger').locator('option[value="fft:low"]').waitFor({state:'attached'});
  await ready();
  await page.getByText('RHY·LOC',{exact:true}).first().waitFor();
  const info=await probe();
  console.log('Local import ms',Math.round(performance.now()-start),JSON.stringify(info));
  assert.deepEqual(info.routes,['fft:low','fft:mid','fft:high']);
  assert(info.input.every(([id,count])=>!/^(stem|midi):/.test(id)&&count>0));
  assert.equal(info.clips,'random');
  assert.equal(info.status,'local');
  assert(Math.abs(info.bpm-125)<.15&&info.beats>=380&&info.onsets>100);
  assert.equal(await button('PLAY').isEnabled(),true);
  await shot('perform');
  await page.evaluate(async()=>{
    const path='/src/lib/rendering/webgpu/WebGpuEngine.ts';
    const {webGpuEngine:g}=await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    const q=g.getDevice().queue,write=q.writeBuffer;
    const values=[[],[],[]];
    q.writeBuffer=function(...args){
      const a=args[2];
      if(a instanceof Float32Array && a.length===12 && a[0]>=6 && a[0]<=8 && Number.isInteger(a[0]) && a[6]>100 && a[7]>80)
        values[a[0]-6].push(a[5]);
      return write.apply(this,args);
    };
    window.audit=async ms=>{
      const last=performance.now()+ms,seen=new Set(),paths=new Set();
      let hidden=false;
      while(performance.now()<last){
        await new Promise(requestAnimationFrame);
        if(!document.hasFocus()||document.visibilityState!=='visible')hidden=true;
        const f=g.getRenderDiagnostics().pgm;
        if(f?.renderedThisFrame){seen.add(f.sourceId);paths.add(f.samplePath);}
      }
      return {hidden,seen:[...seen],paths:[...paths],levels:values.map(v=>[v.length,new Set(v).size,Math.max(...v)])};
    };
  });
  await click('PLAY');
  const result=await page.evaluate(()=>window.audit(12400));
  await shot('playing');
  await click('STOP');
  console.log('Live',JSON.stringify(result));
  assert(!result.hidden && result.seen.length>=2 && result.levels.every(([n,unique,max])=>n>10&&unique>6&&max>.25));
  await click(/CUTS & TIMING/);
  const menu=label('Live timing preset');
  await menu.selectOption('swing');
  assert.equal(await label('Skip grid cuts').inputValue(),'25');
  assert.deepEqual((await probe()).grid,[1,1,25,true,true,30]);
  await menu.selectOption('pulse');
  assert.equal(await label('Skip grid cuts').inputValue(),'0');
  const pulse=await probe();
  assert.deepEqual(pulse.grid,[2,1,0,true,true,40]);
  assert.equal(pulse.clips,'linear');
  assert.equal(info.duration,pulse.duration);
  assert.deepEqual(pulse.input,info.input);
  assert.deepEqual(pulse.effects,info.effects);
  assert.deepEqual(pulse.routes,info.routes);
  await shot('pulse');
  await click('Close Cuts and Timing');
  await click('PLAY');
  const replay=await page.evaluate(()=>window.audit(4400));
  await click('STOP');
  console.log('Live Pulse on local clips',JSON.stringify(replay));
  assert(!replay.hidden&&replay.seen.length===4);
  await click('TIMING');
  if(await button('Auto Edit').getAttribute('aria-pressed')!=='true')await click('Auto Edit');
  await click('Auto cut');
  await button('Apply draft').waitFor({timeout:60000});
  await shot('draft');
  await click('Apply draft');
  await ready();
  await click('FOCUS EDIT');
  const edit=await probe();
  console.log('Auto Edit',JSON.stringify(edit));
  assert(edit.shots===4 && edit.cuts>10 && edit.sections>=8);
  await click('PLAY');
  await page.waitForTimeout(5000);
  await foreground(page);
  await shot('edit');
  await click('STOP');
  assert.deepEqual(errors,[]);
} catch(e) {
  console.error(e.stack?.slice(0,600));
  await shot('failed').catch(()=>{});
  console.log((await page.locator('body').innerText()).slice(0,850));
  process.exitCode=1;
} finally{
  await browser.close();
}
