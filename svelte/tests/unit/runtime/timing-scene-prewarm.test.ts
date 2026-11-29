import {expect,test,vi} from 'vitest';
import {get} from 'svelte/store';
import {timingPreparationBlocked} from '$lib/runtime/timing/readiness';
import {TimingRuntime} from '$lib/runtime/timing/TimingRuntime';
import {StreamingFrameSource} from '$lib/runtime/timing/StreamingFrameSource';
import {ResidentFrameBank} from '$lib/runtime/timing/ResidentFrameBank';
import * as preparation from '$lib/runtime/timing/preparation';
import * as interpolation from '$lib/runtime/timing/interpolation';
import {arrangement} from '$lib/stores/arrangement';
import {videoLayers} from '$lib/stores/rack';
import {parseTimingSettings,timingSettings,timingCacheCapacity,timingStatus,timingSceneErrors,timingSceneFallbacks} from '$lib/stores/timing';

test.each(['failed','working'])('explicit interpolation off recovers a %s future section without a late preparation result reblocking playback',async(state)=>{
  const original=new File(['original'],`future-off-${state}.mp4`),prepared=new File(['96fps'],'prepared.mp4');
  const settings=parseTimingSettings(null),runtime=new TimingRuntime();
  let rejectPreparation!:(error:Error)=>void,resolvePreparation!:(file:File)=>void;
  const pending=new Promise<File>((resolve,reject)=>{resolvePreparation=resolve;rejectPreparation=reject;});
  const prepare=vi.spyOn(preparation,'prepareSlowMotionFile').mockReturnValue(pending);
  const stream=vi.spyOn(StreamingFrameSource.prototype,'load').mockResolvedValue();
  vi.spyOn(StreamingFrameSource.prototype,'stats','get').mockReturnValue({ready:true,frames:1,bytes:0,width:1,height:1,fps:24,duration:1,decoderDisposed:false,metadataDisposed:true,decodedFrames:0,uploadedFrames:0,loadMs:0});
  const resident=vi.spyOn(ResidentFrameBank.prototype,'load').mockResolvedValue();
  vi.spyOn(interpolation,'identifyInterpolation').mockResolvedValue(1);
  timingSettings.set(settings);videoLayers.set({});
  arrangement.set([{id:'future-off',name:'Future',bars:1,scene:{slots:{'top-0':{name:original.name,file:original,url:'blob:original'}}}}] as never);
  try{
    runtime.setActive(true,{} as GPUDevice);
    expect(prepare).toHaveBeenCalledOnce();
    expect(get(timingPreparationBlocked)).toBe(true);
    if(state==='failed'){
      rejectPreparation(new Error('download unavailable'));
      await vi.waitFor(()=>expect(get(timingSceneErrors)[original.name]).toBe('download unavailable'));
    }
    timingSettings.update(s=>({...s,gpuInterpolation:false}));
    await vi.waitFor(()=>{
      expect(get(timingSceneErrors)).toEqual({});
      expect(get(timingCacheCapacity).pending).toBe(0);
      expect(get(timingPreparationBlocked)).toBe(false);
    });
    expect(stream).toHaveBeenCalledWith(original);
    if(state==='working'){resolvePreparation(prepared);await pending;await Promise.resolve();}
    expect(get(timingPreparationBlocked)).toBe(false);
    expect(resident).not.toHaveBeenCalled();
    expect(prepare).toHaveBeenCalledOnce();
  }finally{runtime.dispose();arrangement.set([]);videoLayers.set({});vi.restoreAllMocks();}
});

test('prewarms the actual ramp derivative and retains it when its scene is off air',async()=>{
  const original=new File(['original'],'future.mp4'),prepared=new File(['96fps'],'future.mp4');
  const settings=parseTimingSettings(null);
  const runtime=new TimingRuntime();
  const prepare=vi.spyOn(preparation,'prepareSlowMotionFile').mockResolvedValue(prepared);
  const load=vi.spyOn(ResidentFrameBank.prototype,'load').mockResolvedValue();
  const dispose=vi.spyOn(ResidentFrameBank.prototype,'dispose');
  vi.spyOn(ResidentFrameBank.prototype,'stats','get').mockReturnValue({ready:true,frames:1,bytes:1,width:1,height:1,fps:96,duration:1,decoderDisposed:true,decodedFrames:1,uploadedFrames:1,loadMs:0});
  vi.spyOn(interpolation,'identifyInterpolation').mockResolvedValue(4);
  timingSettings.set(settings);videoLayers.set({});
  arrangement.set([{id:'future',name:'Future',bars:1,deckSnapshot:{timing:settings,scene:{slots:{'top-0':{name:original.name,file:original,url:'blob:original'}}}}}] as never);
  try{
    runtime.setActive(true,{} as GPUDevice);
    await vi.waitFor(()=>expect(load).toHaveBeenCalledWith(prepared,expect.any(Function),0));
    expect(prepare).toHaveBeenCalledWith(original,expect.any(Function));
    expect(load).not.toHaveBeenCalledWith(original,expect.any(Function),0);
    await vi.waitFor(()=>expect(get(timingCacheCapacity).pending).toBe(0));
    videoLayers.set({'top-0':{name:original.name,file:prepared,url:'blob:prepared'}} as never);
    expect(get(timingStatus)['top-0'].state).toBe('ready');
    videoLayers.set({});
    expect(dispose).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledOnce();
  }finally{runtime.dispose();arrangement.set([]);videoLayers.set({});vi.restoreAllMocks();}
});

test.each(['failed','ready'])('retries an off-air section with a %s worker job',async(state)=>{
  const original=new File(['original'],'future-retry.mp4'),prepared=new File(['96fps'],'future-retry.mp4');
  const settings=parseTimingSettings(null),runtime=new TimingRuntime(),jobId='a'.repeat(64);
  const prepare=vi.spyOn(preparation,'prepareSlowMotionFile')
    .mockImplementationOnce(async(_file,notify)=>{notify({stage:'failed',completed:0,total:0,jobId});throw new Error('temporary worker failure');})
    .mockResolvedValue(prepared);
  vi.spyOn(StreamingFrameSource.prototype,'load').mockResolvedValue();
  vi.spyOn(StreamingFrameSource.prototype,'stats','get').mockReturnValue({ready:true,frames:1,bytes:0,width:1,height:1,fps:24,duration:1,decoderDisposed:false,metadataDisposed:true,decodedFrames:0,uploadedFrames:0,loadMs:0});
  const fetcher=vi.fn().mockResolvedValue(new Response(JSON.stringify({id:jobId,state}),{status:200}));
  vi.stubGlobal('fetch',fetcher);
  vi.spyOn(ResidentFrameBank.prototype,'load').mockResolvedValue();
  vi.spyOn(ResidentFrameBank.prototype,'stats','get').mockReturnValue({ready:true,frames:1,bytes:1,width:1,height:1,fps:96,duration:1,decoderDisposed:true,decodedFrames:1,uploadedFrames:1,loadMs:0});
  vi.spyOn(interpolation,'identifyInterpolation').mockResolvedValue(4);
  timingSettings.set(settings);videoLayers.set({});
  arrangement.set([{id:'future-retry',name:'Future',bars:1,deckSnapshot:{timing:settings,scene:{slots:{'top-0':{name:original.name,file:original,url:'blob:original'}}}}}] as never);
  try{
    runtime.setActive(true,{} as GPUDevice);
    await vi.waitFor(()=>expect(get(timingSceneErrors)[original.name]).toBe('temporary worker failure'));
    expect(get(timingSceneFallbacks)).toEqual({});
    expect(get(timingPreparationBlocked)).toBe(true);
    expect(StreamingFrameSource.prototype.load).not.toHaveBeenCalled();
    await runtime.retryScenes();
    await vi.waitFor(()=>{expect(get(timingSceneErrors)).toEqual({});expect(get(timingCacheCapacity).pending).toBe(0);});
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith(`/__api/media/jobs/${jobId}`,expect.objectContaining({cache:'no-store'}));
    if(state==='failed')expect(fetcher).toHaveBeenCalledWith(`/__api/media/jobs/${jobId}/retry`,expect.objectContaining({method:'POST'}));
    else expect(fetcher).toHaveBeenCalledOnce();
  }finally{runtime.dispose();arrangement.set([]);videoLayers.set({});vi.restoreAllMocks();vi.unstubAllGlobals();}
});
