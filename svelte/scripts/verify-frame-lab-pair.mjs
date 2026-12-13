// Fresh, serial runs. Never let one GPU workload compete with the other.
// Use an existing local Frame Lab checkout and the two running Vite apps.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {writeReport} from './frame-lab-report.mjs';
import {scoreLabCadence} from './score-perform.mjs';
import {mkdir,copyFile} from 'node:fs/promises';

const {FRAME_LAB_ROOT,FRAME_LAB_URL,DEV_URL,RACK_SECONDS='30'}=process.env;
assert(FRAME_LAB_ROOT&&FRAME_LAB_URL&&DEV_URL,'Set FRAME_LAB_ROOT, FRAME_LAB_URL and DEV_URL.');
assert(['30','120'].includes(RACK_SECONDS),'Use 30 seconds per groove or 120 seconds of dotted timing.');
const root=resolve(import.meta.dir,'..');
const lab=resolve(FRAME_LAB_ROOT);
const long=RACK_SECONDS==='120';
const suffix=long?'-120':'';
const qa=resolve(root,'.artifacts/music-video/qa');
const pairs=long?[['DOT','dotted']]:[['STR8','straight'],['SWNG','swing'],['DOT','dotted']];
const started=Date.now();
const dir=resolve(qa,'paired',String(started));
for(const url of [FRAME_LAB_URL,DEV_URL]){
  const {hostname,protocol}=new URL(url);
  assert(['localhost','127.0.0.1'].includes(hostname)&&['http:','https:'].includes(protocol));
  assert((await fetch(url,{redirect:'error'})).ok,'Local app unavailable at '+url);
}
assert(await Bun.file(resolve(lab,'scripts/verify-rack.mjs')).exists(),'Frame Lab needs the rack driver.');
await mkdir(dir,{recursive:true});
async function run(cwd,script,args=[]){
  const env={...process.env,FRAME_LAB_ROOT:lab,RACK_GROOVES:'1',RACK_SECONDS,FRAME_LAB_COMPARE:'1',
    TEST_GROOVE:long?'DOT':'',RACK_CASE:long?'12-remap-beat-dotted':'',MANUAL_SETUP:'',RACK_CAPTURE_PLAYING:''};
  const child=Bun.spawn([process.execPath,'scripts/'+script+'.mjs',...args],
    {cwd,env,stdout:'inherit',stderr:'inherit'});
  return await child.exited;
}
async function fresh(path,name){
  const file=Bun.file(path);
  assert(await file.exists()&&file.lastModified>=started-10,'No fresh result for '+name);
  await copyFile(path,resolve(dir,name));
  return await file.json();
}

const labExit=await run(lab,'verify-rack',[root,FRAME_LAB_URL]);
const reference=new Map();
for(const [,groove] of pairs){
  const name='12-remap-beat-'+groove+'.json';
  const trace=await fresh(resolve(lab,'.scratch/rack'+suffix,name),name);
  reference.set(groove,trace);
}
const appExit=await run(root,'verify-perform-grooves');
const comparisons=[];
for(const [key,groove] of pairs){
  const name='score-'+key+suffix+'.json';
  const {summary:app,attacks,pass}=await fresh(resolve(qa,name),name);
  const run=reference.get(groove);
  const {file,rack,programCuts,gpu,version}=run;
  assert.equal(app.file,file,'The editor scored a different Frame Lab run.');
  assert.equal(app.switches,programCuts.length-1);
  const delays=programCuts.slice(1).map(c=>1000*(c.submitted-c.scheduled));
  const fl={gpu,version,correct:rack.allCorrect,draws:rack.submissions,ticks:rack.submissions-rack.sameTickDraws,
    cadence:scoreLabCadence(run),
    missed:rack.missedSelections,late:rack.lateSelections,skipped:rack.skippedTicks,cutMax:Math.max(...delays)};
  const valid=pass&&fl.correct===fl.draws&&fl.ticks===app.duration*24&&fl.ticks===app.ticks&&
    !fl.missed&&!fl.late&&!fl.skipped&&fl.cutMax<=1000/24;
  comparisons.push({pass:valid,lab:fl,editor:app,attacks});
  await copyFile(resolve(qa,'perform-'+key+suffix+'.json'),resolve(dir,'perform-'+key+suffix+'.json'));
  await copyFile(resolve(qa,'perform-'+key+suffix+'.jpg'),resolve(dir,'perform-'+key+suffix+'.jpg'));
}
const pass=labExit===0&&appExit===0&&comparisons.every(pair=>pair.pass);
await Bun.write(resolve(dir,'summary.json'),JSON.stringify({started,pass,labExit,appExit,comparisons},null,2));
console.table(comparisons.map(({pass,lab,editor,attacks})=>({groove:editor.groove,pass,
  changes:editor.switches,labTicks:lab.ticks,editorTicks:editor.ticks,labWorstMs:lab.cutMax.toFixed(2),
  editorWorstMs:editor.cutMax.toFixed(2),hits:attacks.reduce((n,a)=>n+a.attacks,0)})));
console.table(comparisons.map(({editor:{groove,cadence:c},lab})=>({
  groove,extraDraws:c.sameTickDraws,regularRepeats:c.regularRepeats,programRepeats:c.repeatedDraws,
  holds:c.expectedHolds,unexpected:c.unexpectedRepeats,unverified:c.unverifiedRepeats,
  stallsOver100ms:c.callbackStallsOver100ms,drawGapsOver2Ticks:c.drawGapsOverTwoTicks,
  residentMisses:c.residentMisses,labCacheMisses:lab.cadence.cacheMisses
})));
await writeReport(dir);
console.log('Paired traces',dir);
if(!pass)process.exitCode=1;
