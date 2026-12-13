// A continuous example of the output stack, measured from the WebGPU inputs.
import {openStudio,foreground} from './visible-redline.mjs';
import {checkSources, beginRecording, local} from './studio-recording.mjs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const label='live-glass',dir=resolve(local,'showcase',label+'-'+Date.now())
const {browser,page,load}=await openStudio(['--auto-select-tab-capture-source-by-title=BMX-Proof-'+label]);
const b=name=>page.getByRole('button',{name,exact:true}).first();
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
console.log('take',dir)
try{
 const sources=await checkSources()
 await load()
 await b('PERFORM').click()
 await b('EDIT ON').waitFor()
 await page.getByLabel('Output chain preset',{exact:true}).selectOption('glass')
 const info=await page.evaluate(async()=>{
   const lib=path=>import(performance.getEntriesByType('resource').find(r=>new URL(r.name).pathname===path)?.name??path)
   const {serializeWorkflow}=await lib('/src/lib/runtime/workflowFile.ts')
   const {audioEngine:audio}=await lib('/src/lib/audio/AudioEngine.ts')
   const {webGpuEngine:g}=await lib('/src/lib/rendering/webgpu/WebGpuEngine.ts')
   const {liveMusic}=await lib('/src/lib/stores/outputMusic.ts')
   const {liveRack,outputIds}=await lib('/src/lib/modules/outputRack.ts')
   const {driveFor,driveLane}=await lib('/src/lib/modules/musicDrive.ts')
   const modes=liveRack.inserts.map(fx=>outputIds.indexOf(fx.id))
   const names=liveRack.inserts.map(f=>({name:f.id,source:driveLane(liveMusic,f)}))
   const {workflow}=JSON.parse(serializeWorkflow())
   const start=workflow.signals.timing.beats[109]
   audio.seek(start-1.37)
   const data=[],queue=g.getDevice().queue,write=queue.writeBuffer,render=g.renderAll
   const gpu=[0,0,0]
   queue.writeBuffer=function(...args){
     const v=args[2]
     if(args[0].label==='Program insert'&&v instanceof Float32Array){
       const i=modes.indexOf(v[0])
       if(i>=0)gpu[i]=v[5]
     }
     return write.apply(this,args)
   }
   g.renderAll=function(frame){
     gpu.fill(0)
     const result=render.call(this,frame)
     if(frame.playing&&window.studioProof){
       const draw=this.getRenderDiagnostics().pgm
       if(draw?.renderedThisFrame)data.push({ms:performance.now()-window.studioProof.start,t:frame.positionSeconds,slot:draw.sourceId,
         gpu:[...gpu],fx:liveRack.inserts.map(fx=>driveFor(liveMusic,fx,frame).strength)})
     }
     return result
   }
   window.finishTrace=()=>{queue.writeBuffer=write;g.renderAll=render;return data}
   return {names,start}
 })
 assert.deepEqual(info.names.map(f=>f.name),['fluted','polar','grating'])
 await page.waitForTimeout(690)
 const rec=await beginRecording({page,label,dir,sources})
 await rec.mark('Ready')
 await page.waitForTimeout(620)
 await b('PLAY').click()
 await rec.mark('Play')
 await page.mouse.move(280,80)
 await page.waitForTimeout(7300)
 await b('STOP').click()
 await rec.mark('Stop')
 await page.waitForTimeout(200)
 const frames=await page.evaluate(()=>window.finishTrace())
 await foreground(page)
 const receipt=await rec.finish()
 const peaks=[0,1,2].map(i=>Math.max(...frames.map(f=>f.gpu[i])))
 console.log(info,peaks,frames.length)
 await Bun.write(resolve(dir,'inserts.json'),JSON.stringify({raw:receipt.rawSha256,...info,peaks,frames}))
 assert(frames.length>160&&peaks.every(x=>x>.08))
 assert.deepEqual(errors,[])
}finally{await browser.close()}
