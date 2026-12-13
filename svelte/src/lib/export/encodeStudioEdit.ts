import {AudioBufferSource,BufferTarget,canEncodeAudio,Mp4OutputFormat,Output,VideoSampleSource} from 'mediabunny';
import type { NativeExportVideo } from './finalizeRecording';

let wasm:Promise<void>|undefined;

async function ensureAudioEncoder(song:AudioBuffer){
  const settings={sampleRate:song.sampleRate,numberOfChannels:song.numberOfChannels,bitrate:256000};
  if(!await canEncodeAudio('aac',settings)){
    // Chrome on Windows can record AAC without exposing a WebCodecs AAC encoder.
    // Load the fallback only for offline renders on affected devices.
    wasm??=import('@mediabunny/aac-encoder').then(({registerAacEncoder})=>registerAacEncoder())
      .catch(error=>{wasm=undefined;throw error;});
    await wasm;
  }
}

export function editFrameCount(duration:number,fps:number){
  const count=Math.ceil(duration*fps-1e-6);
  if(!Number.isSafeInteger(count)||count<1)throw new Error('Empty edit range.');
  return count;
}

// One authoritative time range for both streams. Decoding and GPU throughput
// can affect how long export takes, never where a gesture or downbeat lands.
export async function encodeStudioEdit(video:NativeExportVideo,song:AudioBuffer,fps:number,
  signal:AbortSignal,onProgress:(progress:number)=>void){
  signal.throwIfAborted();
  const count=editFrameCount(song.duration,fps);
  await ensureAudioEncoder(song);
  signal.throwIfAborted();
  const output=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target:new BufferTarget()});
  const picture=new VideoSampleSource({codec:'avc',bitrate:fps===60?16000000:10000000});
  const sound=new AudioBufferSource({codec:'aac',bitrate:256000});
  output.addVideoTrack(picture,{frameRate:fps});
  output.addAudioTrack(sound);
  let canceled:Promise<void>|undefined;
  const abort=()=>{
    if(output.state!=='finalized'&&output.state!=='canceled')canceled??=output.cancel().catch(()=>{});
  };
  const writePicture=async()=>{
    for(let index=0;index<count;index++){
      signal.throwIfAborted();
      if(canceled)break;
      const frame=await video.frame(index/fps,1/fps);
      try{await picture.add(frame);}finally{frame.close();}
      onProgress((index+1)/count);
    }
    picture.close();
  };
  const writeSong=async()=>{await sound.add(song);sound.close();};
  signal.addEventListener('abort',abort,{once:true});
  try{
    await output.start();
    const pending=[writePicture(),writeSong()];
    try{await Promise.all(pending);}
    catch(error){abort();await Promise.allSettled(pending);throw error;}
    signal.throwIfAborted();
    await output.finalize();
    const bytes=output.target.buffer;
    if(!bytes?.byteLength)throw new Error('Empty video export.');
    return new Blob([bytes],{type:'video/mp4'});
  }finally{
    signal.removeEventListener('abort',abort);
    abort();
    await canceled;
  }
}
