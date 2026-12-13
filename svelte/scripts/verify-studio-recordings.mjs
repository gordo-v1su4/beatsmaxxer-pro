// Re-check the captured tab streams locally. Run with --prepare once to
// create seekable MP4 copies. A plain run never rewrites signed-off files.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {basename, resolve, sep} from 'node:path';
import {local, sha} from './studio-recording.mjs';

const [folder, option] = process.argv.slice(2);
assert(folder && (!option || option==='--prepare'), 'Pass the local recording directory and optional --prepare');
const dir=resolve(folder);
assert(dir.startsWith(local+sep),'Recordings stay under the private music-video folder');
const path=name=>resolve(dir,name);
const run=(file,args)=>execFileSync(file,args,{maxBuffer:64*1024*1024,windowsHide:true});
const ff=(file,args)=>run('ffmpeg',['-v','error','-xerror','-nostdin','-i',file,...args]);
const probe=(file,stream,args)=>run('ffprobe',['-v','error','-select_streams',stream,...args,file]).toString();
const round=value=>Math.round(value*1000)/1000;
const input=await readdir(dir);
const raw=input.filter(name=>/^[a-z0-9-]+\.webm$/.test(name)).sort();
assert(raw.length,'No raw recordings found');

function measure(file,receipt) {
  const streams=['v:0','a:0'].map(stream=>JSON.parse(probe(file,stream,['-show_streams','-of','json'])).streams[0]);
  const [v,a]=streams;
  assert(v.width>=960 && v.height>=500 && Number(a.sample_rate)===48000 && a.channels===2,'Invalid tab dimensions or missing stereo sound');
  const frames=probe(file,'v:0',['-show_entries','frame=best_effort_timestamp_time','-of','csv=p=0'])
    .split(/\r?\n/).filter(line=>line.trim()).map(line=>Number(line.split(',')[0]));
  assert(frames.every((t,i)=>Number.isFinite(t)&&(!i||t>frames[i-1])),'Video timestamps must advance');
  const duration=frames.at(-1)-frames[0];
  assert(duration>=5 && Math.abs(duration-receipt.elapsedMs/1000)<0.6,'Picture duration differs from the recorded wall clock');
  const gaps=frames.slice(1).map((t,i)=>t-frames[i]);
  // Decode the whole file, including audio, and inspect luma in quarter-second windows.
  const samples=ff(file,['-map','0:v:0','-vf','fps=4,scale=96:54,format=gray','-f','rawvideo','-']);
  const mono=ff(file,['-map','0:a:0','-ac','1','-ar','8000','-f','s16le','-']);
  assert(Math.abs(mono.length/16000-duration)<.65, 'Audio duration mismatch');
  let motion=0, blank=0, audible=0, peak=0;
  const stride=96*54;
  for(let i=0;i<samples.length;i+=stride) {
    let delta=0, bright=0;
    for(let j=i;j<i+stride;j++){
      if(samples[j]>32) bright++;
      if(i) delta+=Math.abs(samples[j]-samples[j-stride]);
    }
    if(delta>stride*.5) motion++;
    if(bright<20) blank++;
  }
  for(let i=0;i<mono.length-3999;i+=4000) {
    let energy=0;
    for(let j=i;j<i+4000;j+=2) {
      const value=mono.readInt16LE(j)/32768;
      energy+=value*value;
      peak=Math.max(peak,Math.abs(value));
    }
    if(energy/2000>1e-5) audible+=.25;
  }
  assert(!blank && motion>10,'Expected visible, changing controls or playback');
  assert(audible>=3,'Track is silent or too short');
  return {width:v.width,height:v.height,video:v.codec_name,audio:a.codec_name,
    duration:round(duration),frames:frames.length,maxGapMs:round(Math.max(...gaps)*1000),
    motion,blank,audible,peakDb:round(20*Math.log10(peak))};
}

const checks=[], summary=[];
for(const file of raw) {
  const label=basename(file,'.webm');
  const receipt=JSON.parse(await readFile(path(label+'.json'),'utf8'));
  assert.equal(receipt.label,label);
  assert(receipt.capture.ownTab && receipt.capture.displaySurface==='browser');
  assert.deepEqual(receipt.issues,[]);
  assert.equal(await sha(path(file)),receipt.rawSha256,'Original capture digest mismatch');
  if(!process.env.RECORD_REHEARSAL) assert.equal(receipt.changes,'','Recording was made on a dirty checkout');
  const mp4=label+'.mp4';
  if(option==='--prepare' && !input.includes(mp4)) {
    ff(path(file),['-n','-map','0:v:0','-map','0:a:0','-fps_mode','vfr','-enc_time_base:v','1:1000',
      '-c:v','libx264','-crf','15','-preset','fast','-pix_fmt','yuv420p',
      '-c:a','aac','-b:a','192k','-movflags','+faststart',path(mp4)]);
  }
  const original=measure(path(file),receipt);
  const copy=measure(path(mp4),receipt);
  assert.equal(original.frames,copy.frames,'Playback copy dropped or added frames');
  assert(Math.abs(original.duration-copy.duration)<.01,'Playback copy was retimed');
  for(const name of [file,mp4,label+'.json']) checks.push((await sha(path(name)))+'  '+name);
  console.log(label,receipt.revision,copy);
  summary.push({label,revision:receipt.revision,original,copy});
}
const body=checks.join('\n')+'\n';
if(option==='--prepare') {
  await writeFile(path('decoded.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  await writeFile(path('SHA256SUMS'),body,{flag:'wx'});
} else assert.equal(body,await readFile(path('SHA256SUMS'),'utf8'),'Recording set changed');
console.log('Manifest SHA-256',await sha(path('SHA256SUMS')));
