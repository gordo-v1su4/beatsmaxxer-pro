import { ALL_FORMATS, AudioBufferSource, AudioSampleSink, BlobSource, BufferTarget, canEncodeAudio, Conversion, EncodedPacketSink, Input, Mp4OutputFormat, Output, VideoSample } from 'mediabunny';
import { CaptureClock } from './captureClock';

export interface NativeExportVideo {
  width:number; height:number;
  frame(timestamp:number,duration:number):Promise<VideoSample>;
}

/** Canvas capture is variable-rate even when captureStream receives an FPS. */
export async function finalizeRecording(recording:Blob,fps:24|30|60,options:{signal:AbortSignal;onProgress:(progress:number)=>void;nativeVideo?:NativeExportVideo;nativeAudio?:AudioBuffer;videoTimestamp?:(timestamp:number)=>number}):Promise<Blob>{
  options.signal.throwIfAborted();
  const input=new Input({formats:ALL_FORMATS,source:new BlobSource(recording)});
  const output=new Output({format:new Mp4OutputFormat({fastStart:'in-memory'}),target:new BufferTarget()});
  let conversion:Conversion|undefined;
  let songSource:AudioBufferSource|undefined;
  let previousFrame:VideoSample|undefined;
  let cancellation:Promise<void>|undefined;
  const cancel=async()=>{
    await conversion?.cancel();
    if((songSource||!conversion)&&output.state!=='canceled'&&output.state!=='finalized')await output.cancel();
  };
  const abort=()=>{cancellation??=cancel();void cancellation.catch(()=>{});};
  options.signal.addEventListener('abort',abort,{once:true});
  try{
    const [videoTrack,audioTrack]=await Promise.all([input.getPrimaryVideoTrack(),input.getPrimaryAudioTrack()]);
    const videoEnd=videoTrack?await videoTrack.computeDuration():0;
    const nativeAudio=options.nativeAudio;
    if(nativeAudio){
      const codec='aac';
      const bitrate=256000;
      if(await canEncodeAudio(codec,{bitrate,sampleRate:nativeAudio.sampleRate,numberOfChannels:nativeAudio.numberOfChannels})){
        songSource=new AudioBufferSource({codec,bitrate});
      }
    }
    let mediaEnd=songSource&&nativeAudio?nativeAudio.duration:videoEnd;
    if(audioTrack&&!songSource){
      const last=await new AudioSampleSink(audioTrack).getSample(await audioTrack.computeDuration());
      if(last){try{mediaEnd=Math.max(mediaEnd,last.timestamp+last.duration);}finally{last.close();}}
    }
    options.signal.throwIfAborted();
    const clock=new CaptureClock();
    const audioDurations:number[]=[];
    let audioStart=0;
    if(audioTrack&&!songSource){
      for await(const sample of new AudioSampleSink(audioTrack).samples()){
        try{
          options.signal.throwIfAborted();
          if(!audioDurations.length)audioStart=sample.timestamp;
          audioDurations.push(sample.duration);
        }finally{sample.close();}
      }
      // The decoder has already made PCM continuous; the demuxer's packet
      // durations may include capture gaps. Pair raw PTS with decoded durations.
      const packetTimes:number[]=[];
      for await(const packet of new EncodedPacketSink(audioTrack).packets(undefined,undefined,{metadataOnly:true})){
        options.signal.throwIfAborted();
        packetTimes.push(packet.timestamp);
      }
      if(packetTimes.length===audioDurations.length){
        packetTimes.forEach((timestamp,index)=>clock.add(timestamp,audioDurations[index]));
      }else{
        // Some decoders discard empty packets. Healthy recordings do not need
        // a one-to-one mapping; only reject when drift needs an unsafe repair.
        const decodedEnd=audioStart+audioDurations.reduce((sum,duration)=>sum+duration,0);
        const encodedEnd=(packetTimes.at(-1)??0)+(audioDurations.at(-1)??0);
        if(Math.abs(encodedEnd-decodedEnd)>0.1)throw new Error('Audio capture samples could not be synchronized. Try exporting again.');
      }
    }
    options.signal.throwIfAborted();
    if(clock.drifted)mediaEnd=clock.end;
    const mapVideo=songSource&&options.videoTimestamp?options.videoTimestamp:clock.drifted?(time:number)=>clock.map(time):undefined;
    let padded=false;
    let nextFrame=0;
    const process=options.nativeVideo?async(sample:VideoSample)=>{
      const end=sample.timestamp+1/fps>=videoEnd-1e-6?mediaEnd:
        Math.min(mediaEnd,(clock.drifted?clock.map(sample.timestamp):sample.timestamp)+1/fps);
      const frames:VideoSample[]=[];
      try{
        while(nextFrame/fps<end-1e-6){
          options.signal.throwIfAborted();
          frames.push(await options.nativeVideo!.frame(nextFrame++/fps,1/fps));
        }
        return frames;
      }catch(error){frames.forEach(frame=>frame.close());throw error;}
    }:mapVideo?(sample:VideoSample)=>{
      // MediaRecorder can timestamp audio by wall time while an overloaded
      // audio device stalls. Keep video on the captured PCM clock, including
      // real silent audio, and snap the result back to explicit CFR frames.
      const atEnd=sample.timestamp+1/fps>=videoEnd-1e-6;
      const frames:VideoSample[]=[];
      const emitUntil=(end:number,source:VideoSample)=>{
        while(nextFrame/fps<end-1e-6){
          const frame=source.clone();frame.setTimestamp(nextFrame++/fps);frame.setDuration(1/fps);frames.push(frame);
        }
      };
      emitUntil(Math.min(mapVideo(sample.timestamp),mediaEnd),previousFrame??sample);
      previousFrame?.close();previousFrame=sample.clone();
      if(atEnd)emitUntil(mediaEnd,previousFrame);
      return frames;
    }:mediaEnd>videoEnd+1e-6?(sample:VideoSample)=>{
      if(padded||sample.timestamp+1/fps<videoEnd-1e-6)return sample;
      padded=true;sample.setDuration(1/fps);
      const frames=[sample];
      // Canvas capture can stop before the last audio packet. Preserve the
      // player's existing final-frame hold as explicit constant-rate frames.
      for(let index=Math.round(sample.timestamp*fps)+1;index/fps<mediaEnd-1e-6;index++){
        const held=sample.clone();held.setTimestamp(index/fps);held.setDuration(1/fps);frames.push(held);
      }
      return frames;
    }:undefined;
    let audioTime=audioStart;
    // Chrome can record AAC through MediaRecorder on platforms where the
    // WebCodecs AAC encoder is unavailable. Preserve valid AAC packets when
    // no clock repair is needed; an explicit bitrate would force re-encoding.
    const capturedAudioCodec=await audioTrack?.getCodec();
    conversion=await Conversion.init({input,output,...(songSource?{composable:true}:{}),
      ...(songSource&&!options.nativeVideo&&!mapVideo&&mediaEnd<videoEnd?{trim:{end:mediaEnd}}:{}),
      video:{codec:'avc',frameRate:fps,bitrate:fps===60?16000000:10000000,process,
      ...(options.nativeVideo?{processedWidth:options.nativeVideo.width,processedHeight:options.nativeVideo.height}: {})},
      audio:songSource?{discard:true}:{codec:'aac',...(capturedAudioCodec==='aac'?{}:{bitrate:256000}),...(clock.drifted?{process:sample=>{sample.setTimestamp(audioTime);audioTime+=sample.duration;return sample;}}:{})},
      showWarnings:!songSource});
    options.signal.throwIfAborted();
    if(!conversion.isValid||!videoTrack||conversion.discardedTracks.some(({track})=>!songSource||track.type!=='audio'))throw new Error('This browser cannot finalize all recorded audio/video tracks as H.264/AAC MP4. Try current Chrome or Edge with hardware acceleration enabled. No incomplete export was saved.');
    conversion.onProgress=progress=>options.onProgress(Math.max(0,Math.min(1,progress)));
    if(songSource&&nativeAudio){
      const source=songSource;
      output.addAudioTrack(source);
      await output.start();
      await Promise.all([conversion.execute(),source.add(nativeAudio).then(()=>source.close())]);
      options.signal.throwIfAborted();
      await output.finalize();
    }else await conversion.execute();
    options.signal.throwIfAborted();
    const buffer=output.target.buffer;
    if(!buffer?.byteLength)throw new Error('Video finalization returned an empty file.');
    return new Blob([buffer],{type:'video/mp4'});
  }finally{
    previousFrame?.close();
    options.signal.removeEventListener('abort',abort);
    try{
      if(cancellation)await cancellation;
      else if(output.state!=='finalized'&&output.state!=='canceled')await cancel();
    }finally{input.dispose();}
  }
}
