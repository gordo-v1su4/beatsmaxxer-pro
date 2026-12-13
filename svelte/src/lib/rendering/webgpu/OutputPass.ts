import { outputIds } from '$lib/modules/outputRack';
import type { DrivenInsert } from '$lib/modules/musicDrive';
import { WGSL_FULLSCREEN_VERTEX } from './shaders/wgslLib';

// One pipeline shared by all inserts. Sample the completed previous pass, never
// the texture being written or the temporal feedback used by a source module.
const WGSL=WGSL_FULLSCREEN_VERTEX+`
struct Settings { mode:f32, amount:f32, scale:f32, wet:f32, phase:f32, strength:f32, width:f32, height:f32 }
@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var<uniform> fx:Settings;
fn readAt(p:vec2f)->vec3f {
  let reflected=vec2f(1.)-abs(fract(p*.5)*2.-vec2f(1.));
  return textureSampleLevel(image,linearSampler,reflected,0.).rgb;
}
fn lum(c:vec3f)->f32{return dot(c,vec3f(.2126,.7152,.0722));}
@fragment fn finish(v:VertexOutput)->@location(0) vec4f {
  let uv=v.uv;
  let dry=readAt(uv);
  let size=vec2f(fx.width,fx.height);
  let p=uv-.5;
  let a=fx.amount*fx.strength;
  let r=fx.scale;
  var col=dry;
  switch u32(fx.mode) {
    case 0u: {
      // Bevelled vertical prisms, intentionally clear through the central face.
      let x=abs(p.x)+p.y*.13;
      let n=3.+floor(9.*(1.-r));
      let band=fract(x*n);
      let facet=sign(p.x)*(.25+band)*smoothstep(.31-.23*r,.36-.23*r,x);
      let shift=vec2f(facet,-.23*abs(facet))*a*.16;
      let q=uv-shift;
      col=vec3f(readAt(q+shift*.13).r,readAt(q).g,readAt(q-shift*.13).b);
      col*=1.+.19*a*abs(facet)*(1.-smoothstep(0.,.045,band));
    }
    case 1u: {
      // Bilateral diffraction spikes sampled from the shot's own highlights.
      var light=vec3f(0.);
      for(var i=-8;i<=8;i++){
        let f=f32(i)/8.;
        let s=readAt(uv+vec2f(f*abs(f)*(.03+.28*r),0.));
        let strength=max(max(s.r,s.b),s.g);
        light+=s*smoothstep(.59,.99,strength)*(1.-abs(f)*.8);
      }
      let flare=light*mix(vec3f(1.,.69,.38),vec3f(.48,.76,1.),r)*(.24*a);
      col=vec3f(1.)-(1.-dry)*exp(-flare);
    }
    case 2u: {
      // Integrate along a camera zoom with signed angular velocity.
      let aspect=vec2f(size.x/size.y,1.);
      let edge=smoothstep(.035,.63,length(p*aspect));
      var sum=vec3f(0.);
      for(var i=0;i<10;i++){
        let t=f32(i)*a*edge/9.;
        let ang=t*(r-.5)*.93;
        let axis=vec2f(cos(ang),sin(ang));
        let pos=p*aspect*(1.-t*.37);
        sum+=readAt(.5+vec2f(dot(axis,pos),dot(vec2f(-axis.y,axis.x),pos))/aspect);
      }
      col=sum*.1;
    }
    case 3u: {
      let count=3.+2.*floor(r*7.);
      let lane=floor(uv.x*count)-floor(count*.5);
      let phase=select(1.,-1.,u32(abs(lane))%2u==0u);
      let q=vec2f(uv.x-lane/count*a*.85,uv.y+(phase*.1+.02*lane)*a);
      let panel=readAt(q);
      let seam=abs(fract(uv.x*count)-.5);
      col=mix(dry,panel,smoothstep(0.,.1,a))*(1.-.52*a*smoothstep(.48,.5,seam));
    }
    case 4u: {
      // Screen-printed dots sampled once per cell with a rotated paper grid.
      let rot=mat2x2f(.8660254,.5,-.5,.8660254);
      let cell=(3.+r*12.)*max(1.,size.y/720.);
      let grid=rot*(p*size)/cell;
      let center=floor(grid)+.5;
      let ink=readAt(.5+(transpose(rot)*center*cell)/size);
      let tone=smoothstep(.02,.86,lum(ink));
      let dotSize=sqrt(tone)*.68;
      let paper=1.-smoothstep(dotSize-.06,dotSize+.06,length(grid-center));
      let pigment=mix(vec3f(.055,.039,.094),mix(vec3f(1.,.41,.17),vec3f(1.,.94,.77),tone),paper);
      col=mix(dry,pigment,a);
    }
    case 5u: {
      let d=vec2f((.0012+.009*r)*size.y)/size;
      let dx=lum(readAt(uv+vec2f(d.x,0.)))-lum(readAt(uv-vec2f(d.x,0.)));
      let dy=lum(readAt(uv+vec2f(0.,d.y)))-lum(readAt(uv-vec2f(0.,d.y)));
      let line=smoothstep(.045,.32,length(vec2f(dx,dy)));
      let neon=mix(vec3f(.12,.96,1.),vec3f(1.,.13,.47),smoothstep(-.14,.14,dx+dy));
      col=dry*(1.-.88*a)+neon*line*a*1.55;
    }
    case 6u: {
      // A moving wavefront refracts the picture. Use aspect-correct surface
      // normals and separate the three wavelengths only at steep ridges.
      let aspect=vec2f(size.x/size.y,1.);
      let pos=p*aspect;
      let radius=length(pos);
      // One expanding shock front per detected attack. No free-running oscillator.
      let front=radius-(.18+1.06*fx.phase);
      let phase=front*mix(62.,28.,r);
      let surface=sin(phase)+.29*sin(2.*phase+.32);
      let slope=cos(phase)+.58*cos(2.*phase+.32);
      let envelope=smoothstep(.09,.23,radius)*exp(-front*front*mix(112.,40.,r));
      let water=pos/max(radius,.0001)*envelope*a;
      let bend=water*(.012+.026*r)*surface/aspect;
      let q=uv+bend;
      let glint=pow(max(0.,dot(water,vec2f(.46,-.89))*slope),4.);
      col=vec3f(readAt(q+bend*.18).r,readAt(q).g,readAt(q-bend*.18).b);
      col=col*(1.+.10*envelope*a*slope)+vec3f(.48,.82,1.)*min(.7,glint*.14);
    }
    case 7u: {
      // The leading edge crosses the subject when the selected part hits.
      let angle=(r-.5)*6.2831853;
      let axis=vec2f(cos(angle),sin(angle));
      let extent=dot(abs(axis),vec2f(.5));
      let cycle=fx.phase*.57-.08;
      let across=dot(p,axis)-cycle*2.*(extent+.38);
      let core=exp(-across*across*390.);
      let halo=exp(-across*across*33.);
      let tint=mix(vec3f(1.,.54,.22),vec3f(.48,.8,1.),smoothstep(-.11,.11,across));
      let glimmer=(.28+lum(dry))*(.93*core+.77*halo);
      col=1.-(1.-dry)*exp(-tint*glimmer*a);
    }
    case 8u: {
      // Stretch a single source column across each shard. Lock the shard
      // boundaries to the frame, not a random number regenerated each tick.
      let count=mix(100.,12.,r);
      let y=uv.y*count;
      let row=floor(y);
      let hash=fract(52.982*fract(row*.06711056+.172));
      let side=select(-1.,1.,hash>.5);
      let stop=.035+.34*abs(2.*hash-1.);
      let x=p.x*side;
      let tail=smoothstep(stop,stop+.048,x);
      let amount=tail*smoothstep(.02,.65,a)*(.54+.46*hash);
      let anchor=vec2f(.5+side*stop,(row+.5)/count);
      let streak=readAt(anchor);
      let edge=1.-smoothstep(0.,.12,fract(y));
      let bloom=vec3f(.25,.45,.6)*edge*(.2+lum(streak));
      col=mix(dry,streak+bloom,amount);
    }
    default: {}
  }
  return vec4f(mix(dry,clamp(col,vec3f(0.),vec3f(1.)),fx.wet),1.);
}
`;

function insertPipeline(device:GPUDevice,format:GPUTextureFormat):GPURenderPipelineDescriptor{
  const module=device.createShaderModule({label:'Program inserts',code:WGSL});
  return {label:'Program inserts',layout:'auto',vertex:{module,entryPoint:'vertexMain'},
    fragment:{module,entryPoint:'finish',targets:[{format}]}};
}

export class OutputPass {
  private pipeline:GPURenderPipeline;
  private sampler:GPUSampler;
  private uniforms:GPUBuffer[]=[];
  private targets:GPUTexture[]=[];
  private views:GPUTextureView[]=[];
  private bindings:{source:GPUTextureView;group:GPUBindGroup}[]=[];
  private params=new Float32Array(8);
  // Compile during the shared FX warmup. Leave scratch images and uniforms
  // unallocated until an insert is audible and its output size is known.
  static async prepare(device:GPUDevice,format:GPUTextureFormat){
    const pipeline=await device.createRenderPipelineAsync(insertPipeline(device,format));
    return new OutputPass(device,format,pipeline);
  }
  constructor(readonly device:GPUDevice,private format:GPUTextureFormat,pipeline?:GPURenderPipeline){
    this.pipeline=pipeline??device.createRenderPipeline(insertPipeline(device,format));
    this.sampler=device.createSampler({magFilter:'linear',minFilter:'linear'});
  }
  draw(encoder:GPUCommandEncoder,source:GPUTextureView,width:number,height:number,stages:DrivenInsert[],output?:GPUTextureView){
    if(this.targets.length&&(this.targets[0].width!==width||this.targets[0].height!==height))this.releaseImages();
    // Live and offline callers supply identical song-relative envelopes.
    for(let i=0;i<stages.length;i++){
      const fx=stages[i];
      const data=this.uniforms[i]??=this.device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      const p=this.params;
      p[0]=outputIds.indexOf(fx.id);p[1]=fx.amount/100;p[2]=fx.scale/100;p[3]=fx.mix/100;
      p[4]=fx.phase;p[5]=fx.strength;p[6]=width;p[7]=height;
      this.device.queue.writeBuffer(data,0,p);
      const slot=i%2;
      let view=i===stages.length-1?output:undefined;
      if(!view){
        if(!this.views[slot]){
          this.targets[slot]=this.device.createTexture({size:[width,height],format:this.format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
          this.views[slot]=this.targets[slot].createView();
        }
        view=this.views[slot];
      }
      if(this.bindings[i]?.source!==source){
        const group=this.device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
          {binding:0,resource:source},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:data}}]});
        this.bindings[i]={source,group};
      }
      const {group}=this.bindings[i];
      const pass=encoder.beginRenderPass({colorAttachments:[{view,clearValue:[0,0,0,1],loadOp:'clear',storeOp:'store'}]});
      pass.setPipeline(this.pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();
      source=view;
    }
    return source;
  }
  releaseImages(){
    this.targets.forEach(t=>t.destroy());
    this.targets.length=this.views.length=this.bindings.length=0;
  }
  dispose(){this.releaseImages();this.uniforms.forEach(b=>b.destroy());this.uniforms=[];}
}
