import { expect, test, vi } from 'vitest';
import { encodeStudioEdit, editFrameCount } from '$lib/export/encodeStudioEdit';

const hooks=vi.hoisted(()=>({register:vi.fn(),write:vi.fn(),audio:vi.fn(),cancel:vi.fn(),done:vi.fn()}));
vi.mock('@mediabunny/aac-encoder',()=>({registerAacEncoder:hooks.register}));
vi.mock('mediabunny',()=>({
  canEncodeAudio:async()=>false,
  AudioBufferSource:class {add=hooks.audio;close(){}},
  VideoSampleSource:class {add=hooks.write;close(){}},
  Mp4OutputFormat:class {},BufferTarget:class {},
  Output:class {
    state='pending';target={buffer:new ArrayBuffer(8)};
    addVideoTrack(){}addAudioTrack(){}
    async start(){this.state='started';}
    async finalize(){this.state='finalized';hooks.done();}
    async cancel(){this.state='canceled';hooks.cancel();}
  }
}));

const sound={duration:48.495653-33.130472,sampleRate:44100,numberOfChannels:2} as AudioBuffer;
test('scored video encodes the same 369 frames on the source song clock with AAC fallback',async()=>{
  const close=vi.fn();
  const frame=vi.fn(async(timestamp:number,duration:number)=>({timestamp,duration,close} as any));
  const progress=vi.fn();
  const result=await encodeStudioEdit({width:1280,height:720,frame},sound,24,new AbortController().signal,progress);
  expect(result.type).toBe('video/mp4');
  expect(hooks.register).toHaveBeenCalledOnce();
  expect(hooks.audio).toHaveBeenCalledWith(sound);
  expect(frame).toHaveBeenCalledTimes(369);
  expect(frame.mock.calls[185][0]).toBe(185/24);
  expect(close).toHaveBeenCalledTimes(369);
  expect(progress).toHaveBeenLastCalledWith(1);
  expect(hooks.done).toHaveBeenCalledOnce();
  expect(hooks.cancel).not.toHaveBeenCalled();
});

test('a cancelled edit closes the current frame and never finalizes the incomplete MP4',async()=>{
  vi.clearAllMocks();
  const control=new AbortController(),close=vi.fn();
  const frame=vi.fn(async()=>({close} as any));
  await expect(encodeStudioEdit({width:1280,height:720,frame},sound,24,control.signal,()=>control.abort())).rejects.toThrow();
  expect(hooks.cancel).toHaveBeenCalledOnce();
  expect(hooks.done).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
test('empty or invalid time ranges are rejected',()=>{
  for(const seconds of [0,-1,Infinity,NaN])expect(()=>editFrameCount(seconds,24)).toThrow();
});
