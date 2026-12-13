// Exercise the registered browser worklet. The synthetic bursts never reach
// the speakers. This is separate from the two real-song desktop recordings.
import {openStudio, foreground} from './visible-redline.mjs';
import assert from 'node:assert/strict';

const {browser,page}=await openStudio();
try {
  await page.goto(process.env.DEV_URL || 'http://localhost:5174/',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:'WORKFLOW',exact:true}).waitFor();
  await foreground(page);
  const results=await page.evaluate(async()=>{
    const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    const {createSoundTouchNode}=await lib('/src/lib/audio/soundtouch.ts');
    const {liveStretch}=await lib('/src/lib/audio/livePitch.ts');
    const rows=[];
    for (const sr of [44100,48000]) {
      for (const test of ['default','live','range']) {
        const ctx=new OfflineAudioContext(2,sr*11,sr);
        const input=ctx.createBuffer(2,sr*11,sr);
        const node=await createSoundTouchNode(ctx);
        if(!node) throw Error('SoundTouch is unavailable');
        if(test!=='default')node.setStretchParameters(liveStretch);
        const controls=test==='range'
          ? [[1,0],[.5,0],[.8,0],[1.2,0],[1.5,0],[2,0],[1,-12],[1,12],[1,0],[1,0]]
          : [[1,0],[1,1],[1,2],[1.1,2],[1.1,1],[1.1,0],[1,0],[.9,0],[1,0],[1,0]];
        const points=[],pcm=input.getChannelData(0);
        for (const [second,[rate,shift]] of controls.entries()) {
          // The incoming signal already runs at the requested rate, as it
          // does when the source playbackRate changes with preservesPitch off.
          node.pitchSemitones.setValueAtTime(shift,second);
          node.playbackRate.setValueAtTime(rate,second);
          for(let j=0;j<3;j++){
            const start=Math.floor((second+.15+j*.294)*sr);
            points.push({start,hz:440*2**(shift/12)});
            for(let i=0;i<.10*sr;i++){
              const envelope=Math.min(1,i/(.001*sr)) * Math.min(1,(sr*.1-i)/(.006*sr));
              pcm[start+i]=.75*Math.sin(2*Math.PI*i/sr*rate*440)*envelope;
            }
          }
        }
        input.copyToChannel(pcm,1);
        const source=ctx.createBufferSource();
        source.buffer=input;
        source.connect(node).connect(ctx.destination);
        source.start();
        // Offline rendering can outrun parameter delivery over MessagePort.
        const pause=ctx.suspend(.05);
        const rendering=ctx.startRendering();
        await pause;
        await new Promise(r=>setTimeout(r,40));
        await ctx.resume();
        const out=(await rendering).getChannelData(0);
        const delays=[],errors=[];
        for(const {start,hz} of points){
          let hit=start;
          while(hit<start+.23*sr && Math.abs(out[hit])<=.05)hit++;
          if(hit>=start+.23*sr) throw Error('Missing burst');
          delays.push((hit-start)*1000/sr);
          const periods=[];
          let last=0;
          for(let i=hit;i<hit+.08*sr;i++)if(out[i]>0&&out[i-1]<=0){
            if(last)periods.push(i-last);
            last=i;
          }
          periods.sort((a,b)=>a-b);
          const actual=sr/periods[Math.floor(periods.length/2)];
          errors.push(Math.abs(actual/hz-1));
        }
        rows.push({sr,test,count:delays.length,minMs:Math.min(...delays),maxMs:Math.max(...delays),
          maxPitchError:Math.max(...errors)});
      }
    }
    return rows;
  });
  console.table(results);
  for(const r of results){
    assert.equal(r.count,30);
    if(r.test==='default')continue;
    assert(r.maxMs<(r.test==='live'?1000/24:52),'Burst exceeded worklet latency bound');
    assert(r.maxPitchError<.025,'Unexpected transposition or rate compensation');
  }
} finally {await browser.close();}
