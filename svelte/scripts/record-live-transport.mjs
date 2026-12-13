// Desktop transport take. No edits, additional seeks or transport restarts between Play and Stop.
import {openStudio, foreground} from './visible-redline.mjs';
import {checkSources, beginRecording, local} from './studio-recording.mjs';
import {sample, intercutWindows} from '../src/lib/studio/score.ts';
import {RACK_SLOT_IDS} from '../src/lib/modules/rackSlots.ts';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const perform=process.argv.includes('--perform');
const name=perform?'perform-transport':'transport';
const dir=resolve(local,'showcase',name+'-'+Date.now());
const {browser,page,load}=await openStudio(['--auto-select-tab-capture-source-by-title=BMX-Proof-'+name]);
const b=name=>page.getByRole('button',{name,exact:true}).first();
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',msg=>{if (msg.type()==='error'&&/WebGPU|device lost|validation error/i.test(msg.text()))errors.push(msg.text())});
try{
 const sources=await checkSources();
 console.log('take',dir);
 await load(perform?'pulse':'auto');
 if(!perform){
   await b('FOCUS EDIT').click();
   await b('Fit song').click();
 }
 const prep=await page.evaluate(async perform=>{
   const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
   const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts');
   const {audioEngine:audio}=await lib('/src/lib/audio/AudioEngine.ts');
   const {webGpuEngine:engine}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts');
   // Keep isolated proof of the app mix before Chrome processes the captured tab audio.
    const stereo=audio.createCaptureStream();
    if(!stereo) throw Error('App could not provide stereo output');
    const chunks=[];
    const recorder=new MediaRecorder(stereo.stream,{mimeType:'audio/webm;codecs=opus',audioBitsPerSecond:256000});
    recorder.ondataavailable=e=>chunks.push(e.data);
    window.stereo={
      start(){
        const origin=performance.now()-window.studioProof.start;
        recorder.start(1000);
        return origin;
      },
      finish:()=>new Promise((resolve,reject)=>{
        const channels=stereo.stream.getAudioTracks()[0].getSettings().channelCount;
        recorder.onerror=e=>reject(e.error);
        recorder.onstop=()=>{
          stereo.release();
          for(const track of stereo.stream.getTracks())track.stop();
          const link=document.createElement('a');
          link.href=URL.createObjectURL(new Blob(chunks,{type:recorder.mimeType}));
          link.download='transport-stereo.weba';
          link.click();
          resolve(channels);
        };
        recorder.stop();
      })
    };
   const {workflow}=JSON.parse(serializeWorkflow());
   const {edit}=workflow;
   const start=perform?0:workflow.signals.timing.beats[117]-1.25;
   if(!perform)audio.seek(start);
   const boxes=Object.fromEntries(['key-block','pitch-block','tempo-step'].map(name=>{
     const r=document.querySelector('.'+name).getBoundingClientRect();
     return [name,[r.x,r.y,r.width,r.height]];
   }));
   window.beginTrace=()=>{
     const {start:zero}=window.studioProof;
     const pcm=new Float32Array(audio.analyserFull.fftSize);
     const trace={clicks:[],samples:[],frames:[],events:[]};
     const now=()=>performance.now()-zero;
     for(const name of ['pause','seeking','seeked','waiting','ratechange','play','playing','stalled','ended']){
       audio.mediaElement.addEventListener(name,()=>trace.events.push({ms:now(),event:name,position:audio.mediaElement.currentTime}));
     }
     addEventListener('click',e=>{
       const target=e.target.closest('button');if(!target)return;
       trace.clicks.push({label:target.ariaLabel||target.innerText.trim(),ms:now(),x:e.clientX,y:e.clientY});
     },true);
     const render=engine.renderAll;
     engine.renderAll=function(timeline){
       const output=render.call(this,timeline);
       if(timeline.playing){
         const frame=engine.getRenderDiagnostics().pgm;
         if(frame?.renderedThisFrame)trace.frames.push({ms:now(),beat:timeline.beatPosition,time:timeline.positionSeconds,source:frame.sourceId,
           pts:Number(frame.uniformHash.split(':')[1]),resident:frame.samplePath==='resident-frame-bank'});
       }
       return output;
     };
     let raf;
     const read=()=>{
       const {playing,time,bpm}=audio.getState();
       const {pitchSemitones:pitch,keySemitones:shift,key,tempo,active}=audio.getSoundTouchState();
       audio.analyserFull.getFloatTimeDomainData(pcm);
       let sum=0;
       for(let i=pcm.length-512;i<pcm.length;i++)sum+=pcm[i]*pcm[i];
       trace.samples.push({ms:now(),rms:Math.sqrt(sum/512),decoded:audio.decodedSourceActive,time,playing,bpm,pitch,key,shift,tempo,active,media:audio.mediaElement.currentTime,
         speed:audio.mediaElement.playbackRate,context:audio.ctx?.state});
       raf=requestAnimationFrame(read);
     };
     read();
     window.endTrace=()=>{
       cancelAnimationFrame(raf);
       engine.renderAll=render;
       return {...trace,editAfter:JSON.parse(serializeWorkflow()).workflow.edit};
     };
   };
   return {start,edit,boxes,sound:audio.getSoundTouchState()};
 },perform);
 console.log(perform?'Live Pulse':'Auto Edit',prep.start,prep.sound.key);
 assert(prep.sound.active,'SoundTouch missing');
 await page.waitForTimeout(750);
 await page.mouse.move(22,100);
 const rec=await beginRecording({page,label:name,dir,sources});
 await rec.mark(perform?'Live Pulse, dotted quarters':'Cue chorus');
 await page.evaluate(()=>window.beginTrace());
 const stereoStart=await page.evaluate(()=>window.stereo.start());
 await page.waitForTimeout(550);
 await b('PLAY').click();
 await rec.mark('Play');
 const anchor=await page.evaluate(()=>window.studioProof.start);
 const offset=await page.evaluate(()=>performance.now()-window.studioProof.start);
 for(const [ms,action] of [[2180,'Key up'],[4110,'Pitch up'],[6050,'Increase tempo'],[8030,'Pitch down'],[8910,'Key down'],[10300,'Decrease tempo'],[11150,'Decrease tempo'],[13240,'Increase tempo'],[15800,'STOP']]){
   const target=anchor+offset+ms;
   await page.waitForTimeout(Math.max(0,target-310-await page.evaluate(()=>performance.now())));
   await b(action).hover();
   await page.waitForTimeout(Math.max(0,target-32-await page.evaluate(()=>performance.now())));
   await b(action).click();
   await rec.mark(action);
 }
 await page.waitForTimeout(380);
 const trace=await page.evaluate(()=>window.endTrace());
 await foreground(page);
 const receipt=await rec.finish();
 const [download,channels]=await Promise.all([page.waitForEvent('download'),page.evaluate(()=>window.stereo.finish())]);
 await download.saveAs(resolve(dir,name+'-direct.weba'));
 assert.equal(await download.failure(),null);
 assert.equal(channels,2);
 const {clicks,frames,samples,events,editAfter}=trace;
 const playing=samples.slice(samples.findIndex(s=>s.playing),samples.findLastIndex(s=>s.playing)+1);
 const {edit}=prep;
 const cuts=[];
 let wrong=0,missing=0,stops=0,backwards=0;
 const wall=[],sourceTime=[],residual=[];
 for(const [i,frame] of frames.entries()){
   const expected=perform?null:sample(edit,frame.time);
   const target=expected?expected.main.slot:Math.floor((frame.beat+1e-6)/1.5)%12;
   if(!frame.resident || RACK_SLOT_IDS[target]!==frame.source)wrong++;
   if(expected)residual.push(Math.abs((expected.mix===1?expected.second:expected.seconds)-frame.pts));
   if(!i||frame.source!==frames[i-1].source)cuts.push(frame);
   if(!i)continue;
   const dt=frame.time-frames[i-1].time;
   sourceTime.push(dt*1000);
   wall.push(frame.ms-frames[i-1].ms);
   missing+=Math.max(0,Math.floor(frame.time*24+1e-6)-Math.floor(frames[i-1].time*24+1e-6)-1);
 }
 const cues=edit.cues.flatMap((cue,i)=>{
   if(!i||cue.transition!=='Intercut')return [cue.at];
   const span=(cue.at-edit.cues[i-1].at)/edit.beat;
   return [cue.at,...intercutWindows(span).flat().map(v=>cue.at-v*edit.beat)];
 }).sort((a,b)=>a-b).filter(x=>x>frames[0].time&&x<=frames.at(-1).time);
 const expected=[{at:frames[0].time,source:cuts[0].source}];
 for(const time of cues){
   const source=RACK_SLOT_IDS[sample(edit,time+1e-6).main.slot];
   if(source!==expected.at(-1).source)expected.push({at:time,source});
 }
 const changes=perform?Array.from({length:Math.floor(frames.at(-1).beat/1.5)},(_,i)=>({
   beat:(i+1)*1.5,source:RACK_SLOT_IDS[(i+1)%12],actual:cuts[i+1]?.source,lateMs:1000*(cuts[i+1]?.beat-(i+1)*1.5)*edit.beat
 })):expected.slice(1).map(({at,source},i)=>({at,source,actual:cuts[i+1]?.source,lateMs:1000*(cuts[i+1]?.time-at)}));
 for(const [i,s] of playing.entries()){
   if(!s.playing||!s.active||s.context!=='running')stops++;
   if(i&&s.time<playing[i-1].time-1e-5)backwards++;
 }
 const values=playing.filter((s,i)=>!i||['key','pitch','tempo'].some(k=>s[k]!==playing[i-1][k]));
 // The prepared master begins with 0.48 s of silence. Check the full audio
 // interval after the first measured beat, including every control change.
 const active=playing.filter(s=>s.time>prep.start+edit.beat+.075 && s.ms<clicks.at(-1).ms-100);
 const silence=active.filter(s=>s.rms<.0001);
 const rates=values.slice(1).map((next,i)=>(next.time-values[i].time)*1000/(next.ms-values[i].ms));
 const summary={decoded:active.filter(s=>s.decoded).length,silent:silence.length,minPower:Math.min(...active.map(s=>s.rms)),rates,frames:frames.length,observed:playing.length,first:playing[0].time,last:playing.at(-1).time,stops,backwards,wrong,
   missing,changes:changes.length,lateMs:Math.max(...changes.map(c=>c.lateMs)),wallMs:Math.max(...wall),songMs:Math.max(...sourceTime),
   ptsMs:Math.max(0,...residual)*1000,states:values.map(s=>[Math.round(s.ms),s.key,s.pitch,s.tempo,s.bpm])};
 console.log('results',JSON.stringify(summary),'media events',JSON.stringify(events));
 await Bun.write(resolve(dir,'positions.json'),JSON.stringify({stereoStart,raw:receipt.rawSha256,errors,prep,summary,changes,values,clicks,events,frames,samples}));
 assert.deepEqual(errors,[]);
 assert.deepEqual(editAfter,edit);
 assert.deepEqual([stops,backwards,wrong],[0,0,0]);
 assert(missing===0,'Missing regular 24 Hz tick');
 assert.equal(events.filter(e=>e.ms>clicks[0].ms+500&&e.ms<clicks.at(-1).ms&&e.event!=='ratechange').length,0);
 assert.equal(values.length,9);
 assert.equal(silence.length,0,'Playback went silent');
 assert(active.length>200 && active.every(s=>s.decoded===perform),'Unexpected change of audio source');
 assert(rates.every((rate,i)=>Math.abs(rate-values[i].tempo)<.035),'Tempo did not follow the control');
 assert.deepEqual(values.map(s=>[s.shift,s.pitch,s.tempo]),[
   [0,0,1],[1,0,1],[1,1,1],[1,1,1.1],[1,0,1.1],[0,0,1.1],[0,0,1],[0,0,.9],[0,0,1]
 ]);
 assert(playing.at(-1).time-playing[0].time>15);
 assert.equal(changes.length,cuts.length-1);
 assert(changes.length>=6 && changes.every(c=>c.actual===c.source&&c.lateMs>=-0.01&&c.lateMs<1000/24));
 assert(summary.ptsMs<=1000/96+0.01);
} finally {await browser.close()}
