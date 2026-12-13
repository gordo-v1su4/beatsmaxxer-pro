// Offline comparison. The app never imports a benchmark schedule, reads a
// benchmark trace or gets told which source frame it should be displaying.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import selects from '../src/lib/studio/selects.json';

const slots=Array.from({length:12},(_,i)=>(i<6?'top-':'bottom-')+(i%6));
const names=['straight','swing','dotted'];
const slotAt=i=>slots[i];
const tick=t=>Math.floor(t*24+1e-6);
export async function scorePerform(root,data,feel,duration=30){
  assert([30,120].includes(duration));
  const groove=names[feel];
  const {FrameScore,percentile}=await import(pathToFileURL(resolve(root,'web/src/benchmark/scoring.ts')).href);
  const {targetAt}=await import(pathToFileURL(resolve(root,'web/src/benchmark/schedule.ts')).href);
  const {file}=await Bun.file(resolve(root,duration===120?'.scratch/rack-120':'.scratch/rack','12-remap-beat-'+groove+'.json')).json();
  assert.match(file,/^\d+-[a-f\d-]+\.json$/);
  const trace=await Bun.file(resolve(root,'benchmark-results',file)).json();
  assert(trace.completed&&trace.invalid.length===0&&trace.outputCadenceFps===24&&trace.duration===duration);
  assert.equal(trace.groove,groove);
  assert.equal(trace.action,'speed-ramp');
  assert.equal(trace.programView,'beat');
  assert.equal(trace.signal,'midi');
  assert.equal(trace.seed,42);
  assert.equal(data.song,trace.audioHash);
  assert(data.controls.remapping&&data.controls.pulse&&data.controls.chance===40&&data.controls.every);
  assert.deepEqual(trace.clips.map(c=>c.sha256),selects.map(c=>c.sha256));
  assert.equal(data.before.assets.length,slots.length);
  assert.equal(trace.schedule.length,slots.length);
  const {result}=data;
  const {programCuts:cuts}=trace;
  const scores=trace.clips.map((clip,i)=>{
    const a=data.before.assets.find(a=>a.name===selects[i].name);
    assert(a?.ready && Math.abs(a.duration-clip.duration)<1e-5 && Math.abs(a.fps-clip.fps)<.01);
    assert.equal(a.width,clip.width);
    assert.equal(a.height,clip.height);
    assert.equal(data.before.selections.find(x=>x.slot===slotAt(i))?.name,a.name);
    return new FrameScore(trace.schedule[i],clip.duration,clip.fps);
  });
  const delays=[],errors=[],issues=[];
  let event=0,missed=0,late=0,outOfOrder=0,wrongPreview=0,staleTexture=0,previews=0,badRate=0,wrongSource=0;
  const previewTicks=new Set();
  let submissionErrors=0;
  for(const [index,row] of result.entries()){
    if(row.submits!==index+1)submissionErrors++;
    const frameTick=tick(row.time);
    if(row.previews.length){
      if(previewTicks.has(frameTick)||row.previews.length!==slots.length||
        new Set(row.previews.map(p=>p[0])).size!==slots.length)wrongPreview++;
      previewTicks.add(frameTick);
    }
    while(event<cuts.length&&cuts[event].scheduled<=row.time+1e-8){
      const c=cuts[event++];
      const ms=(row.submitTime-c.scheduled)*1000;
      if(row.slot!==slotAt(c.deck))missed++;
      if(event>1){delays.push(ms);if(ms>1000/24)late++;}
    }
    if(!event||row.slot!==slotAt(cuts[event-1].deck)){
      if(issues.length<3)issues.push({time:row.time,expected:cuts[event-1]?.deck,actual:row.slot});
      outOfOrder++;
    }
    assert.equal(row.decks.length,slots.length);
    const seen=new Set();
    for(const [slot,pts,segment,rate,id] of row.decks){
      const i=slots.indexOf(slot);
      assert(i>=0&&!seen.has(slot));
      seen.add(slot);
      const {duration,fps}=trace.clips[i];
      const expected=targetAt(trace.schedule[i],row.time,duration);
      if(!scores[i].observe(row.time,segment,pts,1/fps)&&issues.length<3)
        issues.push({slot,t:row.time,pts,segment,expected:expected.source,event:expected.event.id});
      if(Math.abs(expected.rate-rate)>1e-4)badRate++;
      const diff=Math.abs(expected.source-pts);
      const err=pts>=0&&pts<duration?Math.min(diff,duration-diff):Infinity;
      errors.push(err*1000);
      // FrameScore allows one display sampling interval. Also require the
      // resident 96 fps frame to be within one *source* frame of the oracle.
      if(!Number.isFinite(err)||err>1/fps+1e-5)wrongSource++;
      if(row.slot===slot){
        assert.equal(row.pts,pts);
        assert.equal(row.sourceFrameId,id);
      }
    }
    if(row.pts!==row.texturePts)staleTexture++;
    for(const [slot,pts,id,texturePts] of row.previews){
      if(pts!==texturePts)staleTexture++;
      previews++;
      if(!row.decks.some(r=>r[0]===slot&&r[1]===pts&&r[4]===id))wrongPreview++;
    }
  }
  const perDeck=scores.map((s,i)=>({slot:slotAt(i),...s.summary(duration,1/24)}));
  const rejected=perDeck.reduce((n,x)=>n+x.rejectedFrames,0);
  const ticks=new Set(result.map(r=>tick(r.time)));
  const gaps=Array.from({length:duration*24},(_,i)=>i).filter(i=>!ticks.has(i));
  const previewGaps=Array.from({length:duration*24},(_,i)=>i).filter(i=>!previewTicks.has(i));
  const summary={file,duration,groove,frames:result.length,ticks:ticks.size,gaps,observations:errors.length,previews,previewGaps,wrongPreview,staleTexture,submissionErrors,
    switches:cuts.length-1,missed:missed+cuts.length-event,late,outOfOrder,badRate,rejected,wrongSource,
    sourceP95:percentile(errors,.95),sourceMax:Math.max(...errors),cutP95:percentile(delays,.95),cutMax:Math.max(...delays),issues};
  const pass=!gaps.length&&!previewGaps.length&&!submissionErrors&&event===cuts.length&&!missing(summary);
  return {pass,summary,perDeck,delays};
}
function missing(s){
  return s.missed+s.late+s.outOfOrder+s.badRate+s.rejected+s.wrongPreview+s.wrongSource+s.staleTexture;
}
