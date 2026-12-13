import {afterEach, expect, test, vi} from 'vitest';
import {get} from 'svelte/store';
import {TimingRuntime} from '$lib/runtime/timing/TimingRuntime';
import {PerformTimeSamplerFrames} from '$lib/runtime/PerformTimeSamplerFrames';
import {ResidentFrameBank, ResidentMemoryBudget} from '$lib/runtime/timing/ResidentFrameBank';
import * as interpolation from '$lib/runtime/timing/interpolation';
import * as preparation from '$lib/runtime/timing/preparation';
import {arrangement, DEFAULT_ARRANGEMENT} from '$lib/stores/arrangement';
import {videoLayers} from '$lib/stores/rack';
import {parseTimingSettings, timingSettings, timingStatus} from '$lib/stores/timing';
import {RACK_SLOT_IDS} from '$lib/modules/rackSlots';
import {defaultClipTiming} from '$lib/runtime/timing/envelope';

const device={} as GPUDevice;
const timing=new TimingRuntime();
const rack=new PerformTimeSamplerFrames();
const sources=Array.from({length:12},(_,i)=>({name:'scene'+i,url:'blob:clip-'+i}));
const limit=2**30;
const destroy=vi.fn();

function setup() {
  const settings=parseTimingSettings(null);
  settings.budgetGiB=1;
  settings.preloadHeight=540;
  settings.scope='deck';
  for(const slot of RACK_SLOT_IDS) settings.clips[slot]={...defaultClipTiming(slot),effect:'ramp'};
  timingSettings.set(settings);
  arrangement.set([]);
  videoLayers.set(Object.fromEntries(RACK_SLOT_IDS.map((id,i)=>[id,sources[i]])));
  const identify=vi.spyOn(interpolation,'identifyInterpolation').mockResolvedValue(4);
  const load=vi.spyOn(ResidentFrameBank.prototype,'load').mockImplementation(async function(this:ResidentFrameBank,_key,_cb,height){
    const bank=this as unknown as {budget:ResidentMemoryBudget};
    bank.budget.claim(4);
    Object.assign(this,{ready:true,bytes:4,fps:96,duration:1,preloadHeight:height,
      textures:[{destroy}],frames:[{pts:0}],decodedFrames:1,uploadedFrames:1});
  });
  return {load,identify};
}
afterEach(()=>{
  timing.dispose();
  rack.dispose();
  videoLayers.set({});
  arrangement.set([]);
  destroy.mockClear();
  vi.restoreAllMocks();
});

test('switches the same twelve completed banks twice, keeping one budget and the verified factors',async()=>{
  const {load,identify}=setup();
  timing.setActive(true,device);
  await vi.waitFor(()=>expect(timing.diagnostics.capacity.pending).toBe(0));
  expect(timing.diagnostics.usedBytes).toBe(48);
  expect(load).toHaveBeenCalledTimes(12);
  rack.update(device,sources,540,limit,timing);
  timing.setActive(false,device);
  expect(rack.diagnostics.usedBytes).toBe(48);
  expect(timing.diagnostics.usedBytes).toBe(0);
  expect(rack.diagnostics.assets.every(a=>a.ready&&!a.loading)).toBe(true);
  timing.setActive(true,device,rack);
  rack.dispose();
  expect(timing.diagnostics.capacity).toMatchObject({pending:0,usedBytes:48});
  expect(get(timingStatus)['top-0']?.interpolationFactor).toBe(4);
  expect(load).toHaveBeenCalledTimes(12);
  expect(identify).toHaveBeenCalledTimes(12);
  expect(destroy).not.toHaveBeenCalled();
  timing.dispose();
  expect(destroy).toHaveBeenCalledTimes(12);
  expect(timing.diagnostics.usedBytes).toBe(0);
});

test('a live-first bank still gets its interpolation verified on the first edit',async()=>{
  const {load,identify}=setup();
  rack.update(device,sources,540,limit);
  await vi.waitFor(()=>expect(rack.diagnostics.assets.every(a=>!a.loading)).toBe(true));
  timing.setActive(true,device,rack);
  rack.dispose();
  await vi.waitFor(()=>expect(timing.diagnostics.capacity.pending).toBe(0));
  expect(load).toHaveBeenCalledTimes(12);
  expect(identify).toHaveBeenCalledTimes(12);
  expect(get(timingStatus)['top-0']?.interpolationFactor).toBe(4);
  expect(destroy).not.toHaveBeenCalled();
});

test('two slots using the same clip move just one allocation', async () => {
  const {load,identify}=setup();
  const shot=sources[0];
  videoLayers.set({'top-0':shot,'bottom-5':{...shot}});
  timing.setActive(true,device);
  await vi.waitFor(()=>expect(timing.diagnostics.capacity.pending).toBe(0));
  rack.update(device,[shot,{...shot}],540,limit,timing);
  timing.setActive(false,device);
  expect(rack.diagnostics.assets).toHaveLength(1);
  expect(rack.diagnostics.usedBytes).toBe(4);
  timing.setActive(true,device,rack);
  rack.dispose();
  expect(get(timingStatus)['top-0']?.interpolationFactor).toBe(4);
  expect(get(timingStatus)['bottom-5']?.interpolationFactor).toBe(4);
  expect(timing.diagnostics.usedBytes).toBe(4);
  expect(identify).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(destroy).not.toHaveBeenCalled();
});

test('an unfinished bank stays with its original owner even when metadata finishes late', async () => {
  const {load,identify}=setup();
  const shot=sources[0];
  videoLayers.set({'top-0':shot});
  let finish!: (factor:number) => void;
  const pending=new Promise<number>(resolve=>{finish=resolve;});
  identify.mockReturnValueOnce(pending);
  timing.setActive(true,device);
  await vi.waitFor(()=>expect(identify).toHaveBeenCalledTimes(1));
  expect(timing.diagnostics.capacity.pending).toBe(1);
  rack.update(device,[shot],540,limit,timing);
  timing.setActive(false,device);
  finish(4);
  await vi.waitFor(()=>expect(rack.diagnostics.assets[0]?.loading).toBe(false));
  expect(load).toHaveBeenCalledTimes(2);
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(timing.diagnostics.usedBytes).toBe(0);
  expect(rack.diagnostics.usedBytes).toBe(4);
  expect(rack.diagnostics.assets[0].ready).toBe(true);
});

test('claims a scheduled scene’s prepared bank before the live rack is released', async()=>{
  const {load}=setup();
  const original=new File(['source'],'cut.mp4');
  const prepared=new File(['96fps'],'cut-prepared.mp4');
  const sceneSource={name:original.name,url:'blob:cut',file:original};
  vi.spyOn(preparation,'preparedSlowMotionFile').mockImplementation(file=>file===original?prepared:null);
  const prepare=vi.spyOn(preparation,'prepareSlowMotionFile').mockResolvedValue(prepared);
  arrangement.set([{...DEFAULT_ARRANGEMENT[0],scene:{slots:{'top-0':sceneSource}}}]);
  rack.update(device,[...sources,{...sceneSource,file:prepared}],540,limit);
  await vi.waitFor(()=>expect(rack.diagnostics.assets.every(a=>!a.loading)).toBe(true));
  timing.setActive(true,device,rack);
  rack.dispose();
  await vi.waitFor(()=>expect(timing.diagnostics.capacity.pending).toBe(0));
  expect(load).toHaveBeenCalledTimes(13);
  expect(prepare).not.toHaveBeenCalled();
  expect(destroy).not.toHaveBeenCalled();
  expect(timing.diagnostics.usedBytes).toBe(52);
});

test.each(['device','height','limit','file'] as const)('reloads a different %s and releases unmatched banks',async change=>{
  const {load}=setup();
  timing.setActive(true,device);
  await vi.waitFor(()=>expect(timing.diagnostics.capacity.pending).toBe(0));
  const changed=change==='file' ? [{...sources[0],file:new File(['new'],'scene0')},...sources.slice(1)] : sources;
  rack.update(change==='device'?{} as GPUDevice:device,changed,change==='height'?720:540,change==='limit'?limit*2:limit,timing);
  timing.setActive(false,device);
  expect(load).toHaveBeenCalledTimes(change==='file'?13:24);
  expect(destroy).toHaveBeenCalledTimes(change==='file'?1:12);
  expect(timing.diagnostics.usedBytes).toBe(0);
  expect(rack.diagnostics.usedBytes).toBe(48);
});
