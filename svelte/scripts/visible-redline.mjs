// Physical desktop gate. These checks deliberately require an on-screen
// Chrome window, the real program controls and the hardware renderer.
import { chromium } from 'playwright';
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';

export async function openStudio(args = []) {
  await mkdir('.artifacts/music-video/qa',{recursive:true});
  const url = process.env.DEV_URL || 'http://localhost:5174/';
  assert(['127.0.0.1','localhost'].includes(new URL(url).hostname));
  const browser = await chromium.launch({
    channel: 'chrome', headless: false,
    args: ['--start-maximized', ...args]
  });
  try {
    const page = await browser.newPage({viewport: null, acceptDownloads: true});
    // Keep the actual Vite module URLs, including hot-update query strings.
    // Importing a second unversioned AudioEngine would inspect a new instance.
    await page.addInitScript(()=>performance.setResourceTimingBufferSize(4096));
    await page.bringToFront();
    page.setDefaultTimeout(20000);
    const load = async (preset='auto') => {
      await page.goto(url, {waitUntil:'domcontentloaded'});
      await page.getByRole('button',{name:'WORKFLOW',exact:true}).waitFor();
      await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
      await foreground(page);
      const gpu = await page.evaluate(async () => {
        const adapter = await navigator.gpu?.requestAdapter();
        return adapter && [adapter.info.vendor, adapter.info.architecture, adapter.info.isFallbackAdapter];
      });
      console.log('GPU',gpu,await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]));
      assert(gpu?.[0] && gpu[1] && !gpu[2] && !/swiftshader|software|llvmpipe/i.test(gpu.join(' ')));
      const vol = page.locator('.vol-block input');
      const box = await vol.boundingBox();
      assert(box);
      await vol.click({position:{x:box.width*.3,y:box.height/2}});
      // Pixel rounding on a scaled rack can put the same click at 29% or
      // 30%. Use the keyboard to make comparative AAC exports reproducible.
      const steps=30-Math.round(Number(await vol.inputValue())*100);
      for(let i=0;i<Math.abs(steps);i++)await vol.press(steps>0?'ArrowRight':'ArrowLeft');
      assert.equal(Number(await vol.inputValue()),.3);
      await page.getByRole('button',{name:'WORKFLOW',exact:true}).click();
      const demo = page.getByRole('button',{name:preset==='pulse'?'REDLINE · 12 SHOTS / LIVE PULSE':'REDLINE · 12 SHOTS / AUTO EDIT',exact:true});
      await demo.waitFor();
      const t0 = performance.now();
      await demo.click();
      if(preset==='pulse')await liveReady(page);
      else await prepared(page);
      console.log('All 12 decks ready and Play enabled',Math.round(performance.now()-t0),'ms');
    };
    return {browser, page, load};
  } catch (error) {
    await browser.close();
    throw error;
  }
}

// Test-only observation of actual atlas copies, shared by both app views.
export async function installAtlasProbe(page){
  await page.evaluate(()=>{
    // Associate the actual atlas copy origins with their frame timestamps.
    // Carry that identity through finish() and submit() without a GPU readback.
    const atlas=new Map(),gpuFrames=new Map(),encoded=new WeakMap(),finished=new WeakMap();
    const textures=new Map();
    window.traceAtlas=entries=>{
      for(const {bank} of entries){
        for(const f of bank.frames){
          if(!atlas.has(f.texture))atlas.set(f.texture,new Map());
          atlas.get(f.texture).set(f.origin.join(','),f.pts);
        }
        for(const output of bank.outputs){
          textures.set(output.view,output.texture);
          if(output.frameIndex>=0)gpuFrames.set(output.texture,bank.frames[output.frameIndex].pts);
        }
      }
      const proto=GPUCommandEncoder.prototype,textureCopy=proto.copyTextureToTexture,finish=proto.finish;
      proto.copyTextureToTexture=function(src,dst,size){
        const value=textureCopy.call(this,src,dst,size);
        const mapping=atlas.get(src.texture);
        if(mapping){
          if(!encoded.has(this))encoded.set(this,[]);
          encoded.get(this).push([dst.texture,mapping.get(src.origin.join(','))]);
        }
        return value;
      };
      proto.finish=function(...args){
        const buffer=finish.apply(this,args);
        if(encoded.has(this))finished.set(buffer,encoded.get(this));
        return buffer;
      };
      return {
        submitted(buffers){
          for(const buffer of buffers){
            const copies=finished.get(buffer);
            if(copies)for(const [texture,pts] of copies)gpuFrames.set(texture,pts);
          }
        },
        pts:view=>gpuFrames.get(textures.get(view))
      };
    };
  });
}

export async function foreground(page) {
  assert(await page.evaluate(()=>document.hasFocus() && document.visibilityState === 'visible'),
    'Chrome must be visible and in the foreground during video checks');
}

export async function liveReady(page){
  await page.waitForFunction(()=>{
    const text=document.body.innerText;
    return text.includes('WORKFLOW')&&text.includes('LIVE RACK')&&text.includes('TIME REMAPPING')
      &&(text.includes('GPU CLIPS READY')||text.includes('GPU CACHE:'))
      &&[...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='PLAY'&&!b.disabled);
  },null,{timeout:90000,polling:100});
  await foreground(page);
  const ready=await page.evaluate(async()=>{
    const path='/src/lib/runtime/PerformTimeSamplerFrames.ts';
    const {performTimeSamplerFrames}=await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    return performTimeSamplerFrames.diagnostics.assets.filter(s=>s.ready&&s.fps>=95.99&&!s.loading).map(s=>s.name);
  });
  assert.equal(new Set(ready).size,12,'All twelve Perform clips must be resident');
}

export async function prepared(page) {
  await page.locator('.auto-edit').waitFor({state:'visible', timeout:90000});
  await page.waitForFunction(()=>{
    const txt = document.body.innerText;
    return txt.includes('WORKFLOW') && txt.includes('EDIT ON') && (txt.match(/96 FPS/gi)||[]).length >= 12 &&
      [...document.querySelectorAll('button')].some(b=>b.innerText.trim()==='PLAY'&&!b.disabled);
  }, null, {timeout:90000, polling:100});
  await foreground(page);
  const ready = await page.evaluate(async () => {
    const path = '/src/lib/runtime/timing/TimingRuntime.ts';
    const {timingRuntime} = await import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path);
    return timingRuntime.diagnostics.assets.filter(s=>s.ready && s.fps>=95.99 && !s.loading).map(s=>s.name);
  });
  assert.equal(new Set(ready).size,12,'Every prepared bank must be resident and ready');
}
