import { VideoSample } from 'mediabunny';
import { getPreferredCanvasFormat, getSharedWebGpuDevice } from '$lib/rendering/webgpu/SharedGpuDevice';
import { StudioCompositor } from './compositor';
import type { sample } from './score';

// Export reads native decoded frames, independent of the preview atlas resolution.
import {OutputPass} from '$lib/rendering/webgpu/OutputPass';
import type {DrivenInsert} from '$lib/modules/musicDrive';
export class ExportSurface{
  private inserts?:OutputPass;
  private composed?:GPUTexture;
  private canvas:OffscreenCanvas;
  private ctx:GPUCanvasContext;
  private textures:GPUTexture[]=[];
  private renderer:StudioCompositor;
  private constructor(private device:GPUDevice,width:number,height:number){
    this.canvas=new OffscreenCanvas(width,height);
    const ctx=this.canvas.getContext('webgpu');
    if(!ctx)throw new Error('WebGPU export surface is unavailable.');
    this.ctx=ctx;
    const format=getPreferredCanvasFormat();
    ctx.configure({device,format,alphaMode:'opaque'});
    this.renderer=new StudioCompositor(device,format);
  }
  static async create(width:number,height:number){
    const device=await getSharedWebGpuDevice();
    if(!device)throw new Error('WebGPU is required for an Auto Edit export.');
    return new ExportSurface(device,width,height);
  }
  private upload(sample:VideoSample,index:number){
    const frame=sample.toVideoFrame();
    try{
      const width=frame.displayWidth,height=frame.displayHeight;
      let texture=this.textures[index];
      if(!texture||texture.width!==width||texture.height!==height){
        texture?.destroy();
        texture=this.textures[index]=this.device.createTexture({format:'rgba8unorm',size:[width,height],
          usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.RENDER_ATTACHMENT});
      }
      this.device.queue.copyExternalImageToTexture({source:frame},{texture},[width,height]);
      return texture.createView();
    }finally{frame.close();}
  }
  draw(time:number,duration:number,scene:ReturnType<typeof sample>|undefined,a:VideoSample,b?:VideoSample,old?:VideoSample,stages:DrivenInsert[]=[]){
    const encoder=this.device.createCommandEncoder();
    const {width,height}=this.canvas;
    const final=this.ctx.getCurrentTexture().createView();
    let source=this.upload(a,0);
    if(scene){
      const intermediate=stages.length?(this.composed??=this.device.createTexture({format:getPreferredCanvasFormat(),size:[width,height],
          usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.RENDER_ATTACHMENT})).createView():final;
      this.renderer.draw(encoder,intermediate,scene,source,b?this.upload(b,1):undefined,old?this.upload(old,2):undefined);
      source=intermediate;
    }
    if(stages.length){
      this.inserts??=new OutputPass(this.device,getPreferredCanvasFormat());
      this.inserts.draw(encoder,source,width,height,stages,final);
    }
    this.device.queue.submit([encoder.finish()]);
    return new VideoSample(this.canvas,{timestamp:time,duration});
  }
  dispose(){this.inserts?.dispose();this.composed?.destroy();this.textures.forEach(t=>t.destroy());this.renderer.dispose();this.ctx.unconfigure();}
}
