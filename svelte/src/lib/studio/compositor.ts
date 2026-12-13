import {looks, transitions, type sample} from './score';
type Frame=ReturnType<typeof sample>;
// One pipeline, three resident views. No shader compilation or intermediate surfaces on a cue change.
export const studioShader = /* wgsl */ `
struct Params { fx:f32, trans:f32, progress:f32, mixAmount:f32, size:f32, gain:f32, pulse:f32, frame:f32 }
@group(0) @binding(0) var a:texture_2d<f32>;
@group(0) @binding(1) var b:texture_2d<f32>;
@group(0) @binding(2) var past:texture_2d<f32>;
@group(0) @binding(3) var smp:sampler;
@group(0) @binding(4) var<uniform> p:Params;
struct Output { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn vs(@builtin(vertex_index) i:u32)->Output{
  let u=vec2f(f32((i<<1u)&2u),f32(i&2u));
  return Output(vec4f(u*2.-1.,0.,1.),vec2f(u.x,1.-u.y));
}
fn luminance(c:vec3f)->f32{return dot(c,vec3f(.2126,.7152,.0722));}
fn source(uv:vec2f)->vec3f{return textureSampleLevel(a,smp,uv,0.).rgb;}
fn incoming(uv:vec2f)->vec3f{return textureSampleLevel(b,smp,uv,0.).rgb;}
fn soft(uv:vec2f,r:f32,threshold:f32)->vec3f{
  var total=vec3f(0.);
  for(var j=0;j<12;j++){
    let t=f32(j)*2.399963;
    let px=source(uv+vec2f(cos(t)*.5625,sin(t))*r*sqrt((f32(j)+.5)/12.));
    total+=px*smoothstep(threshold-.12,threshold+.12,luminance(px));
  }
  return total/12.;
}
@fragment fn fs(o:Output)->@location(0) vec4f{
  let k=i32(p.trans);
  let punch=select(1.,1.+.32*p.progress,k==2);
  let center=(o.uv-.5)/punch;
  let uv=.5+center;
  let raw=source(uv);
  var col=raw;
  let amp=p.gain*(.12+.88*p.pulse);
  let radius=.002+.022*p.size;
  switch i32(p.fx) {
    case 1:{let bloom=soft(uv,radius,.48)+soft(uv,radius*.43,.6);col+=bloom*amp*1.35*(1.-col);}
    case 2:{
      var streak=vec3f(0.);
      for(var i=-8;i<=8;i++){
        let c=source(uv+vec2f(f32(i)*radius*.96,0.));
        streak+=c*smoothstep(.56,.94,luminance(c))*(1.-abs(f32(i))/9.);
      }
      col+=streak*vec3f(.34,.77,1.)*.48*amp;
    }
    case 3:{let old=textureSampleLevel(past,smp,uv,0.).rgb;col=mix(raw,max(raw,old*vec3f(.65,.94,1.)),amp);}
    case 4:{
      let strip=floor(uv.x*(4.+floor(12.*p.size)));
      let old=textureSampleLevel(past,smp,uv+vec2f(0.,sin(strip)*radius*amp),0.).rgb;
      col=mix(col,old,select(.0,amp,strip%2.==0.));
    }
    case 5:{let depth=smoothstep(.08,.35,abs(center.y+center.x*.28));col=mix(col,soft(uv,radius,-.2),depth*amp);}
    case 6:{let shift=center*radius*amp*3.;col=vec3f(source(uv-shift).r,col.g,source(uv+shift).b);}
    case 7:{
      let seed=p.frame*vec2f(13.17,3.47);
      let grain=fract(52.982*fract(dot(floor(uv*vec2f(1280.,720.))+seed,vec2f(.06711056,.00583715))))-.5;
      let weave=vec2f(sin(seed.x),cos(seed.y))*.0013*p.size;
      let stock=(source(uv+weave)-.5)*vec3f(1.19,1.09,.92)+.5;
      col=mix(col,stock+grain*.085,amp);
    }
    default:{}
  }
  col=mix(raw,col,p.mixAmount);
  // A hard splice or a spatial edge. No transition overlays two scenes.
  let t=smoothstep(0.,1.,p.progress);
  if(t>0.){
    switch k {
      case 1:{col=incoming(uv);}
      case 3:{
        let dest=incoming(uv);
        let front=.7*uv.x+.3*(1.-luminance(dest));
        col=select(col,dest,front<t);
      }
      case 4:{
        let x=uv.x+t;
        var smear=vec3f(0.);
        for(var i=-3;i<=3;i++){
          let offset=f32(i)*.072*t*(1.-t);
          if(x>=1.){smear+=incoming(vec2f(x-1.+offset,uv.y));}
          else{smear+=source(vec2f(x+offset,uv.y));}
        }
        col=smear/7.;
      }
      case 5:{col=source(.5+center/(1.+t*t*.42));}
      case 6:{col+=vec3f(.94,.53,.23)*t*smoothstep(0.,1.,1.3-abs(uv.x-t));}
      default:{}
    }
  }
  return vec4f(col,1.);
}`;

export class StudioCompositor{
  private pipeline:GPURenderPipeline;
  private uniform:GPUBuffer;
  private sampler:GPUSampler;
  private values=new Float32Array(8);
  private group?:GPUBindGroup;
  private last:GPUTextureView[]=[];
  constructor(readonly device:GPUDevice,readonly format:GPUTextureFormat){
    const module=device.createShaderModule({code:studioShader,label:'Music video • transitions and lenses'});
    this.pipeline=device.createRenderPipeline({layout:'auto',vertex:{module,entryPoint:'vs'},
      fragment:{module,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'}});
    this.sampler=device.createSampler({minFilter:'linear',magFilter:'linear'});
    this.uniform=device.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
  }
  draw(encoder:GPUCommandEncoder,target:GPUTextureView,frame:Frame,a:GPUTextureView,b=a,past=a){
    const c=frame.main;
    this.values.set([looks.indexOf(c.look),transitions.indexOf(frame.transition),frame.progress,c.mix/100,c.size/100,c.amount/100,frame.pulse,Math.floor(frame.seconds*24)]);
    this.device.queue.writeBuffer(this.uniform,0,this.values);
    if(!this.group||this.last[0]!==a||this.last[1]!==b||this.last[2]!==past){
      this.last=[a,b,past];
      this.group=this.device.createBindGroup({layout:this.pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:a},{binding:1,resource:b},{binding:2,resource:past},
        {binding:3,resource:this.sampler},{binding:4,resource:{buffer:this.uniform}}]});
    }
    const pass=encoder.beginRenderPass({colorAttachments:[{view:target,loadOp:'clear',storeOp:'store',clearValue:[0,0,0,1]}]});
    pass.setPipeline(this.pipeline);pass.setBindGroup(0,this.group);pass.draw(3);pass.end();
  }
  dispose(){this.uniform.destroy();this.last=[];this.group=undefined;}
}
