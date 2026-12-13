import { outputLooks } from '$lib/modules/outputRack';
import type { DrivenInsert } from '$lib/modules/musicDrive';
import { MAP_SHADER } from '$lib/media/maps/mapAtlas';
import { STUDY_EFFECTS } from './shaders/studyEffects.wgsl';
import { WGSL_FULLSCREEN_VERTEX } from './shaders/wgslLib';

// One pipeline shared by all inserts. Sample the completed previous pass, never
// the texture being written or the temporal feedback used by a source module.
const shader=(masked:boolean)=>WGSL_FULLSCREEN_VERTEX+`
struct Settings { mode:f32, amount:f32, scale:f32, wet:f32, phase:f32, strength:f32, width:f32, height:f32,
  bass:f32, body:f32, air:f32, variation:f32
  ${masked?', sampleIndex:f32, zoom:f32, invert:f32, depth:f32':''} }
@group(0) @binding(0) var image:texture_2d<f32>;
@group(0) @binding(1) var linearSampler:sampler;
@group(0) @binding(2) var<uniform> fx:Settings;
fn readAt(p:vec2f)->vec3f {
  let reflected=vec2f(1.)-abs(fract(p*.5)*2.-vec2f(1.));
  return textureSampleLevel(image,linearSampler,reflected,0.).rgb;
}
fn lum(c:vec3f)->f32{return dot(c,vec3f(.2126,.7152,.0722));}
${masked ? MAP_SHADER : ''}
${STUDY_EFFECTS}
@fragment fn finish(v:VertexOutput)->@location(0) vec4f {
  let uv=v.uv;
  let dry=readAt(uv);
  let size=vec2f(fx.width,fx.height);
  let p=uv-.5;
  let a=fx.amount*fx.strength;
  let r=fx.scale;
  var col=dry;
  switch u32(fx.mode) {
    case ${outputLooks.facet.mode}u: {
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
    case ${outputLooks.flare.mode}u: {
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
    case ${outputLooks.rush.mode}u: {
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
    case ${outputLooks.split.mode}u: {
      let count=3.+2.*floor(r*7.);
      let lane=floor(uv.x*count)-floor(count*.5);
      let phase=select(1.,-1.,u32(abs(lane))%2u==0u);
      let q=vec2f(uv.x-lane/count*a*.85,uv.y+(phase*.1+.02*lane)*a);
      let panel=readAt(q);
      let seam=abs(fract(uv.x*count)-.5);
      col=mix(dry,panel,smoothstep(0.,.1,a))*(1.-.52*a*smoothstep(.48,.5,seam));
    }
    case ${outputLooks.ink.mode}u: {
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
    case ${outputLooks.neon.mode}u: {
      let d=vec2f((.0012+.009*r)*size.y)/size;
      let dx=lum(readAt(uv+vec2f(d.x,0.)))-lum(readAt(uv-vec2f(d.x,0.)));
      let dy=lum(readAt(uv+vec2f(0.,d.y)))-lum(readAt(uv-vec2f(0.,d.y)));
      let line=smoothstep(.045,.32,length(vec2f(dx,dy)));
      let neon=mix(vec3f(.12,.96,1.),vec3f(1.,.13,.47),smoothstep(-.14,.14,dx+dy));
      col=dry*(1.-.88*a)+neon*line*a*1.55;
    }
    case ${outputLooks.ripple.mode}u: {
      // Tilt the wave on each hit and bend the front along the picture's edges.
      let aspect=vec2f(size.x/size.y,1.);
      let slopeUV=studyRelief(uv,1.+size.y*.003);
      let lit=lum(dry);
      let pos=(p-vec2f(.43*fx.variation,.11+fx.variation*.14))*aspect;
      let lens=vec2f(1.,1.23+fx.bass*.34);
      let radius=length(pos*lens);
      let front=radius-(.22+1.14*fx.phase)+.056*(lit-.4);
      let phase=front*mix(62.,28.,r);
      let surface=sin(phase)+.29*sin(2.*phase+.32);
      let slope=cos(phase)+.58*cos(2.*phase+.32);
      let envelope=smoothstep(.09,.23,radius)*exp(-front*front*mix(112.,40.,r));
      let protect=.3+.7*smoothstep(.075,.33,length(p*aspect));
      let water=(pos*lens/max(radius,.0001)+.23*slopeUV)*envelope*a*protect;
      let bend=water*(.012+.026*r)*surface/aspect;
      let q=uv+bend;
      let glint=pow(max(0.,dot(water,vec2f(.46,-.89))*slope),4.);
      col=vec3f(readAt(q+bend*.18).r,readAt(q).g,readAt(q-bend*.18).b);
      col=col*(1.+.10*envelope*a*slope)+vec3f(.48,.82,1.)*min(.7,glint*.14);
    }
    case ${outputLooks.sweep.mode}u: {
      // The leading edge crosses the subject when the selected part hits.
      let angle=(r-.5)*6.2831853+fx.variation*.29;
      let axis=vec2f(cos(angle),sin(angle));
      let extent=dot(abs(axis),vec2f(.5));
      let cycle=(fx.phase*.57-.08)*select(1.,-1.,fx.variation<0.);
      let across=dot(p,axis)-cycle*2.*(extent+.38);
      let core=exp(-across*across*390.);
      let halo=exp(-across*across*33.);
      let tint=mix(vec3f(1.,.54,.22),vec3f(.48,.8,1.),smoothstep(-.11,.11,across));
      let glimmer=(.29+lum(dry))*(1.07*core+(.6+.33*fx.body)*halo);
      col=1.-(1.-dry)*exp(-tint*glimmer*a);
    }
    case ${outputLooks.stretch.mode}u: {
      // The same note always pulls on the same shards, including after seeking.
      let count=mix(100.,12.,r);
      let y=uv.y*count;
      let row=floor(y);
      let hash=fract(52.982*fract(row*.06711056+.172+.061*fx.variation));
      let side=select(-1.,1.,hash>.5);
      let stop=.055+(.36-.085*fx.air)*abs(2.*hash-1.);
      let x=p.x*side;
      let tail=smoothstep(stop,stop+.048,x);
      let amount=tail*smoothstep(.02,.65,a)*(.54+.46*hash);
      let anchor=vec2f(.5+side*stop,(row+.5)/count);
      let streak=readAt(anchor);
      let edge=1.-smoothstep(0.,.12,fract(y));
      let bloom=vec3f(.25,.45,.6)*edge*(.2+lum(streak));
      col=mix(dry,streak+bloom,amount);
    }
    case ${outputLooks.fluted.mode}u:  { col=flutedGlass(uv,p*size,size,a); }
    case ${outputLooks.grating.mode}u: { col=ruledGrating(uv,size,dry,a); }
    case ${outputLooks.polar.mode}u: { col=polarGlass(uv,p,dry,a); }
    case ${outputLooks.offset.mode}u: { col=offsetPress(uv,p*size,size,dry,a); }
    case ${outputLooks.fiber.mode}u: { col=fiberRelay(p*size,size,dry,a); }
    case ${outputLooks.titanium.mode}u: { col=titanium(uv,p,dry,a); }
    default: {}
  }
  return vec4f(mix(dry,clamp(col,vec3f(0.),vec3f(1.)),fx.wet${masked?'*maskAmount(uv)':''}),1.);
}
`;

function insertPipeline(device:GPUDevice,format:GPUTextureFormat,masked=false):GPURenderPipelineDescriptor{
  const module=device.createShaderModule({label:masked?'Mapped program inserts':'Program inserts',code:shader(masked)});
  return {label:'Program inserts',layout:'auto',vertex:{module,entryPoint:'vertexMain'},
    fragment:{module,entryPoint:'finish',targets:[{format}]}};
}

// The unmasked pipeline has no atlas binding, extra texture samples or mask branch.
// Precompile the optional variant before publishing a prepared map for playback.
const mapped = new WeakMap<GPUDevice, {format: GPUTextureFormat; pipeline: GPURenderPipeline}>();
export async function prepareMappedOutput(device: GPUDevice,format: GPUTextureFormat){
  if(mapped.get(device)?.format===format)return;
  const pipeline=await device.createRenderPipelineAsync(insertPipeline(device,format,true));
  mapped.set(device,{format,pipeline});
}

export class OutputPass {
  private pipeline:GPURenderPipeline;
  private sampler:GPUSampler;
  private uniforms:GPUBuffer[]=[];
  private targets:GPUTexture[]=[];
  private views:GPUTextureView[]=[];
  private bindings:{source:GPUTextureView;mask?:GPUTextureView;group:GPUBindGroup}[]=[];
  private params=new Float32Array(12);
  private maskParams=new Float32Array(16);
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
      const data=this.uniforms[i]??=this.device.createBuffer({label:'Program insert',size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
      const mask=fx.mask;
      const p=mask?this.maskParams:this.params;
      let pipeline=this.pipeline;
      if(mask){
        const ready=mapped.get(this.device);
        if(!ready||ready.format!==this.format)throw Error('The map pipeline is unavailable on this GPU.');
        pipeline=ready.pipeline;
        p[12]=mask.sampleIndex;p[13]=mask.zoom;p[14]=Number(mask.invert);p[15]=Number(mask.depth);
      }
      p[0]=outputLooks[fx.id].mode;p[1]=fx.amount/100;p[2]=fx.scale/100;p[3]=fx.mix/100;
      p[4]=fx.phase;p[5]=fx.strength;p[6]=width;p[7]=height;
      p[8]=fx.bass;p[9]=fx.body;p[10]=fx.air;p[11]=fx.variation;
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
      if(this.bindings[i]?.source!==source || this.bindings[i].mask!==mask?.view){
        const entries:GPUBindGroupEntry[]=[
          {binding:0,resource:source},{binding:1,resource:this.sampler},{binding:2,resource:{buffer:data}}];
        if(mask)entries.push({binding:3,resource:mask.view});
        const group=this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
        this.bindings[i]={source,group,mask:mask?.view};
      }
      const {group}=this.bindings[i];
      const pass=encoder.beginRenderPass({colorAttachments:[{view,clearValue:[0,0,0,1],loadOp:'clear',storeOp:'store'}]});
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();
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
