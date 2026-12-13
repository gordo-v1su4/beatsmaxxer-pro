import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

// Apache-2.0 fp16 checkpoints. Both exports accept float32 RGB tensors.
// Keep the revision and checksum together so cached weights cannot drift.
const models={
  depth:{
    label:'Depth Anything V2 Small',width:252,height:140,size:49_642_442,
    url:'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx',
    sha256:'2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04',
    mean:[.485,.456,.406],std:[.229,.224,.225]
  },
  person:{
    label:'MODNet',width:1280,height:736,size:12_984_781,
    url:'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_fp16.onnx',
    sha256:'25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6',
    mean:[.5,.5,.5],std:[.5,.5,.5]
  }
} as const;

type Kind=keyof typeof models;
type Progress=(message:string)=>void;

async function verifiedBytes(response:Response,kind:Kind,progress?:Progress){
  const {size,label,sha256}=models[kind];
  const reader=response.body?.getReader();
  if(!reader)return null;
  // One bounded allocation even for chunked downloads with no Content-Length.
  const bytes=new Uint8Array(size);
  let offset=0,step=0;
  while(true){
    const chunk=await reader.read();
    if(chunk.done)break;
    if(chunk.value.length>size-offset){
      await reader.cancel();
      return null;
    }
    bytes.set(chunk.value,offset);
    offset+=chunk.value.length;
    if(progress&&offset>=(step+1)*size/10){
      step=Math.floor(offset*10/size);
      progress(`Downloading ${label} ${step*10}%`);
    }
  }
  if(offset!==size)return null;
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  const digest=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
  return digest===sha256?bytes:null;
}

async function weights(kind:Kind,progress?:Progress){
  const {label,url}=models[kind];
  let cache:Cache|undefined;
  try{
    cache=await caches.open('beatsmaxxer-map-models-v1');
    const hit=await cache.match(url);
    if(hit){
      const bytes=await verifiedBytes(hit,kind);
      if(bytes)return bytes;
      await cache.delete(url);
    }
  }catch{ /* Private browsing can disable Cache Storage. */ }
  progress?.(`Downloading ${label}`);
  const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
  if(!response.ok)throw new Error(`${label} download failed (HTTP ${response.status}).`);
  const bytes=await verifiedBytes(response,kind,progress);
  if(!bytes)throw new Error(`${label} failed its integrity check. Retry preparation.`);
  if(cache)await cache.put(url,new Response(bytes)).catch(()=>progress?.(`Using ${label} without disk cache`));
  return bytes;
}

/** Created only in the preparation worker. The render device owns no model resources. */
export async function createInference(kind:Kind,progress?:Progress){
  if(!globalThis.navigator?.gpu)throw new Error('Map preparation requires WebGPU.');
  const {label,width,height,mean,std}=models[kind];
  const count=width*height;
  const [red,green,blue]=mean.map((offset,c)=>
    Float32Array.from({length:256},(_,v)=>(v/255-offset)/std[c]));
  progress?.(`Loading ${label}`);
  const bytes=await weights(kind,progress);
  const ort=await import('onnxruntime-web/webgpu');
  ort.env.wasm.numThreads=1;
  ort.env.wasm.wasmPaths={wasm:new URL(wasmUrl,self.location.href).href};
  progress?.(`Warming up ${label}`);
  const session=await ort.InferenceSession.create(bytes,{
    // MODNet's grouped convolutions give broken mattes after automatic
    // channels-last conversion. Preserve its pretrained layout.
    executionProviders:kind==='person'?[{name:'webgpu',preferredLayout:'NCHW'}]:['webgpu'],
    freeDimensionOverrides:{batch_size:1,height,width}
  });
  const rgb=new Float32Array(count*3);
  const input=new ort.Tensor('float32',rgb,[1,3,height,width]);
  const feeds={[session.inputNames[0]]:input};
  const outputName=session.outputNames[0];
  let pending:Promise<Float32Array>|undefined;
  let closed=false;

  async function infer(){
    const output=(await session.run(feeds))[outputName];
    try{
      const values=output.data;
      if(!(values instanceof Float32Array)||values.length!==count||
        output.dims.at(-2)!==height||output.dims.at(-1)!==width){
        throw new Error(`Unexpected output dimensions for ${label}.`);
      }
      // Preserve the native inverse-depth scale across frames. MODNet already
      // produces alpha in [0,1]. The caller owns this frame's CPU array.
      return values;
    }finally{output.dispose();}
  }

  async function run(pixels:Uint8ClampedArray){
    if(closed||pending)throw new Error(`${label} is closed or busy.`);
    if(pixels.length!==count*4)throw new Error(`${label} requires ${width}×${height} RGBA pixels.`);
    for(let i=0,j=0;i<count;i++,j+=4){
      rgb[i]=red[pixels[j]];
      rgb[count+i]=green[pixels[j+1]];
      rgb[2*count+i]=blue[pixels[j+2]];
    }
    pending=infer();
    try{return await pending;}finally{pending=undefined;}
  }

  async function dispose(){
    if(closed)return;
    closed=true;
    await pending?.catch(()=>{});
    input.dispose();
    await session.release();
  }

  try{await infer();}catch(error){await dispose();throw error;}
  return {width,height,run,dispose};
}
