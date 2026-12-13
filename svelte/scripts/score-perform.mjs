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

// The lab trace has per-deck counters. It does not expose the copied
// program PTS on each submission, so it cannot classify program holds.
export function scoreLabCadence({rack,decks,stalls}){
  const total=values=>values?.length===slots.length&&values.every(Number.isFinite)
    ?values.reduce((n,v)=>n+v,0):null;
  return {sameTickDraws:rack.sameTickDraws??null,
    deckRepeats:total(rack.slots?.map(s=>s.repeatedPts)),
    cacheMisses:total(decks?.map(d=>d.stats?.cacheMisses)),
    callbackStallsOver100ms:stalls??null};
}

// The paired probe observes the atlas PTS copied for PGM. Standalone runs
// only have the renderer's reported PTS. Neither observes display scanout.
export function scoreCadence({result,updates=[]},targets,duration){
  const copied=result.some(r=>Number.isFinite(r.texturePts));
  const allDecks=result.some(r=>Array.isArray(r.decks));
  const ticks=new Set();
  const same=(a,b)=>a&&a.slot===b.slot&&Number.isFinite(b.pts)&&b.pts>=0&&b.pts===a.pts;
  let previous,regular,lastDecks;
  let repeatedDraws=0,regularRepeats=0,sameTickRepeats=0,expectedHolds=0,unexpectedRepeats=0,unverifiedRepeats=0;
  let residentChecks=0,residentMisses=0,deckRepeats=0;
  for(const [index,row] of result.entries()){
    const check=tick(row.time),pts=copied?row.texturePts:row.pts;
    const target=targets?.[index];
    const draw={slot:row.slot,pts,matched:target&&target.slot===row.slot&&Math.abs(pts-target.pts)<1e-7};
    // Compare consecutive draws as well as the first draw of each 24 Hz
    // interval. A musical redraw can land just before a regular tick.
    if(same(previous,draw)){
      repeatedDraws++;
      if(ticks.has(check))sameTickRepeats++;
      if(previous.matched==null||draw.matched==null)unverifiedRepeats++;
      else if(previous.matched&&draw.matched)expectedHolds++;
      else unexpectedRepeats++;
    }
    if(!ticks.has(check)){
      if(regular?.tick===check-1&&same(regular,draw))regularRepeats++;
      regular={...draw,tick:check};
      ticks.add(check);
    }
    previous=draw;

    // Count resident selections captured at draw time. A stale texture copy
    // with a valid selected frame is a separate fault, never a cache miss.
    if(allDecks){
      const decks=new Map(row.decks?.map(([slot,pts])=>[slot,pts]));
      for(const slot of slots){
        const selected=decks.get(slot);
        residentChecks++;
        if(!Number.isFinite(selected)||selected<0)residentMisses++;
        else if(lastDecks?.get(slot)===selected)deckRepeats++;
      }
      lastDecks=decks;
    }else{
      residentChecks++;
      if(!Number.isFinite(row.selected)||row.selected<0)residentMisses++;
    }
  }
  const expectedTicks=duration!=null?Math.round(duration*24):result.length?tick(result.at(-1).time)+1:0;
  let missingTicks=0;
  for(let i=0;i<expectedTicks;i++)if(!ticks.has(i))missingTicks++;
  // Frame Lab counts callback stalls above 100 ms. A long wall-clock gap
  // between draw observations can occur at startup with no callback stall.
  const callbacks=updates.slice(1).map(r=>r.interval).filter(Number.isFinite);
  const draws=result.slice(1).map(r=>r.dt).filter(Number.isFinite);
  return {regularTicks:ticks.size,missingTicks,sameTickDraws:result.length-ticks.size,queueSubmissions:result.at(-1)?.submits??null,
    sourceEvidence:copied?'atlas-copy':'renderer',repeatedDraws,regularRepeats,sameTickRepeats,
    expectedHolds,unexpectedRepeats,unverifiedRepeats,residentChecks,residentMisses,deckRepeats:allDecks?deckRepeats:null,
    callbackStallsOver100ms:callbacks.length?callbacks.filter(dt=>dt>100).length:null,
    longestCallbackGapMs:callbacks.length?Math.max(...callbacks):null,
    drawGapsOverTwoTicks:draws.length?draws.filter(dt=>dt>2000/24).length:null,
    longestDrawGapMs:draws.length?Math.max(...draws):null};
}

export async function scorePerform(root,data,feel,duration=30,archivedFile){
  assert([30,120].includes(duration));
  const groove=names[feel];
  const {FrameScore,percentile}=await import(pathToFileURL(resolve(root,'web/src/benchmark/scoring.ts')).href);
  const {targetAt}=await import(pathToFileURL(resolve(root,'web/src/benchmark/schedule.ts')).href);
  const file=archivedFile??(await Bun.file(resolve(root,duration===120?'.scratch/rack-120':'.scratch/rack','12-remap-beat-'+groove+'.json')).json()).file;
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
  const delays=[],errors=[],issues=[],targets=[];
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
      // The constant-rate fixture selects the last frame at or before the
      // scheduled source time. Compare both draws against independent targets.
      if(i===cuts[event-1]?.deck)targets[index]={slot,pts:Math.floor((expected.source+1e-9)*fps)/fps};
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
  const cadence=scoreCadence(data,targets,duration);
  const summary={file,duration,groove,cadence,frames:result.length,ticks:ticks.size,gaps,observations:errors.length,previews,previewGaps,wrongPreview,staleTexture,submissionErrors,
    switches:cuts.length-1,missed:missed+cuts.length-event,late,outOfOrder,badRate,rejected,wrongSource,
    sourceP95:percentile(errors,.95),sourceMax:Math.max(...errors),cutP95:percentile(delays,.95),cutMax:Math.max(...delays),issues};
  const pass=!gaps.length&&!previewGaps.length&&!submissionErrors&&event===cuts.length&&!missing(summary);
  return {pass,summary,perDeck,delays};
}
function missing(s){
  return s.missed+s.late+s.outOfOrder+s.badRate+s.rejected+s.wrongPreview+s.wrongSource+s.staleTexture;
}

// Read-only replay against each archived pair's own Frame Lab reference.
if(import.meta.main){
  const [root,dir]=Bun.argv.slice(2);
  assert(root&&dir,'Usage: bun scripts/score-perform.mjs <Frame Lab checkout> <paired directory>');
  const {comparisons}=await Bun.file(resolve(dir,'summary.json')).json();
  for(const {editor} of comparisons){
    const {groove,duration,file}=editor;
    const feel=names.indexOf(groove);
    assert(feel>=0);
    const key=['STR8','SWNG','DOT'][feel]+(duration===30?'':'-'+duration);
    const data=await Bun.file(resolve(dir,'perform-'+key+'.json')).json();
    const {pass,summary}=await scorePerform(root,data,feel,duration,file);
    const lab=await Bun.file(resolve(dir,'12-remap-beat-'+groove+'.json')).json();
    assert.equal(lab.file,file);
    console.log(JSON.stringify({groove,frameScorePassed:pass,editor:summary.cadence,lab:scoreLabCadence(lab)}));
    if(!pass)process.exitCode=1;
  }
}
