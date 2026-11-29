type Progress=(completed:number,total:number,attempt:number)=>void;
let active=0;
const waiting:Array<()=>void>=[];
/** Bound browser TLS/body transfers; retries never authorize fallback playback. */
export async function downloadInterpolation(url:string,progress:Progress):Promise<ArrayBuffer>{
  if(active>=2)await new Promise<void>(resolve=>waiting.push(resolve));
  else active++;
  try{
    for(let attempt=1;attempt<=3;attempt++){
      let retryable=true;
      let failure='network transfer failed';
      try{
        progress(0,0,attempt);
        const response=await fetch(url,{signal:AbortSignal.timeout(120000)});
        if(!response.ok){retryable=response.status===429||response.status>=500;failure=`HTTP ${response.status}`;throw new Error(failure);}
        const total=Number(response.headers.get('content-length'))||0;
        if(!response.body)return await response.arrayBuffer();
        const reader=response.body.getReader(),chunks:Uint8Array[]=[];let completed=0;
        try{for(;;){const {done,value}=await reader.read();if(done)break;chunks.push(value);completed+=value.byteLength;progress(completed,total,attempt);}}
        finally{reader.releaseLock();}
        const bytes=new Uint8Array(completed);let offset=0;
        for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
        return bytes.buffer;
      }catch(error){
        // Browser exceptions can contain signed URLs; retain only safe failure categories.
        if(error instanceof DOMException&&error.name==='TimeoutError')failure='download timed out';
        if(!retryable||attempt===3)throw new Error(`Prepared clip download failed (${failure}, attempt ${attempt} of 3). Check the connection and retry preparation.`);
        await new Promise(resolve=>setTimeout(resolve,attempt*500));
      }
    }
    throw new Error('Prepared clip download failed');
  }finally{const next=waiting.shift();if(next)next();else active--;}
}
