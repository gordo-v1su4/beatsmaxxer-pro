import {describe,expect,it} from 'vitest';
import {audioPeaks, waveColumns, panWindow} from '$lib/studio/wave';

describe('song timeline',()=>{
  const buffer=(...data:number[][])=>({
    sampleRate:400,length:data[0].length,numberOfChannels:data.length,
    getChannelData:(channel:number)=>Float32Array.from(data[channel])
  } as AudioBuffer);
  it('uses the loudest sample in either channel and includes the last partial bin',()=>{
    const audio=buffer([0,0,.25,0,0,0,0,0,.125],[0,0,0,0,0,-.5,0,0,0]);
    expect(audioPeaks(audio)).toEqual([.5,1,.25]);
    expect(audioPeaks(buffer([0,0,0,0,0]))).toEqual([0,0]);
  });
  it('keeps short transients at song scale, lifts quiet detail and maps loops to actual seconds',()=>{
    const p=[0,.25,0,1,.5,0,0,0];
    expect(waveColumns(p,0,.08,2)).toEqual([1,Math.pow(.5,.72)]);
    expect(waveColumns(p,.01,.03,2)).toEqual([Math.pow(.25,.72),0]);
    expect(waveColumns(p,.08,.12,2)).toEqual([0,0]);
    expect(waveColumns([],0,1,1)).toEqual([0]);
  });
  it('pans tracks together without changing the zoom or jumping past song edges',()=>{
    const view={startSeconds:4,endSeconds:12};
    expect(panWindow(view,20,-7)).toEqual({startSeconds:0,endSeconds:8});
    expect(panWindow(view,20,15)).toEqual({startSeconds:12,endSeconds:20});
    expect(panWindow(view,20,2)).toEqual({startSeconds:6,endSeconds:14});
  });
});
