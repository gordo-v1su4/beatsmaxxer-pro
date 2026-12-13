// Compare local-only detection with the independent saved song grid.
import assert from 'node:assert/strict';
import {detectBandHits} from '../src/lib/audio/bandHits.ts';
import {localRhythm} from '../src/lib/audio/localRhythm.ts';
const ref=await Bun.file('static/presets/redline-studio.json').json();
const path='.artifacts/demo-media/'+ref.sourceSha256+'.mp3';
for(const rate of [44100,48000]){
  const job=Bun.spawn(['ffmpeg','-v','error','-i',path,'-ar',String(rate),'-ac','2','-f','f32le','-'],{stdout:'pipe'});
  const samples=new Float32Array(await new Response(job.stdout).arrayBuffer());
  assert.equal(await job.exited,0);
  const channels=[0,1].map(i=>{const c=new Float32Array(samples.length/2);for(let j=0;j<c.length;j++)c[j]=samples[2*j+i];return c;});
  const begin=performance.now();
  const bands=detectBandHits(channels,rate);
  const fft=performance.now();
  const grid=localRhythm(bands,channels[0].length/rate);
  console.log({rate,fftMs:Math.round(fft-begin),gridMs:Math.round(performance.now()-fft),bpm:grid?.bpm,first:grid?.beats[0],beats:grid?.beats.length});
  if(!grid){process.exitCode=1;continue;}
  const residuals=ref.result.beats.map(t=>grid.beats.reduce((d,b)=>Math.min(d,Math.abs(b-t)),Infinity)*1000).sort((a,b)=>a-b);
  const p95=residuals[Math.floor(residuals.length*.95)];
  console.log('Reference beat differences in ms',{median:residuals[Math.floor(residuals.length/2)],p95});
  if(Math.abs(grid.bpm-ref.result.bpm)>.15||p95>1000/24)process.exitCode=1;
}
