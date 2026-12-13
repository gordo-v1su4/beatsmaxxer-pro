import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasMap, mapTime, maskFor, sourceForMap, syncMapSources, uploadMap } from '$lib/media/maps/mapAtlas';
import { cacheKey } from '$lib/media/maps/mapCache';
import { mapKind, packMap, reduceAlpha, sampleIndex, validMap } from '$lib/media/maps/mapData';
import { compileMusic, drivenInserts, outputAttack } from '$lib/modules/musicDrive';
import { fromPreset } from '$lib/modules/outputRack';

const at = (t:number) => ({positionSeconds:t, beatPosition:t*2, beatIntervalSeconds:.5});
const bank = compileMusic({bands:{low:[{time:.1, strength:1}], mid:[], high:[]}});
const rack = {inserts:[{...fromPreset('fluted'),area:'person' as const}], bypass:false};
const clip = new Blob(['video']);
const second = new Blob(['other']);
const texture = {destroy:vi.fn(),createView:vi.fn(()=>({}))};
const device = {createTexture:vi.fn(()=>texture),queue:{writeTexture:vi.fn()}};
const upload = (source=clip) => uploadMap(device as unknown as GPUDevice,source,
  packMap('person',1,1,3,[0,.25,1],[Uint8Array.of(0),Uint8Array.of(125),Uint8Array.of(255)]));

describe('precomputed person and depth passes',()=>{
  beforeEach(()=>{
    vi.stubGlobal('GPUTextureUsage',{TEXTURE_BINDING:4,COPY_DST:2});
    syncMapSources([clip,second]);
  });
  afterEach(()=>{
    syncMapSources([]);
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('keeps scheduled mattes ready through a live A to B to A change with no upload', () => {
    upload();
    upload(second);
    const schedule = [{file:clip}, {file:second}];
    for (const file of [clip, second, clip]) {
      syncMapSources([file], schedule);
      expect(sourceForMap(0)).toBe(file);
      expect(maskFor('person', mapTime(sourceForMap(0),.25)!)?.sampleIndex).toBe(1);
    }
    expect(device.queue.writeTexture).toHaveBeenCalledTimes(6);
    expect(texture.destroy).not.toHaveBeenCalled();
    syncMapSources([clip]);
    expect(hasMap(second,'person')).toBe(false);
    expect(texture.destroy).toHaveBeenCalledTimes(1);
  });

  it('keys by bytes, pass and version independent of filename',async()=>{
    const key=await cacheKey(clip,'person');
    expect(key).toMatch(/^v2-1280x736-24-[a-f0-9]{64}\/person\/[a-f0-9]{64}$/);
    expect(await cacheKey(clip,'depth')).toMatch(/^v1-252x140-24-[a-f0-9]{64}\/depth\/[a-f0-9]{64}$/);
    expect(await cacheKey(new Blob(['video']),'person')).toBe(key);
    expect(await cacheKey(clip,'depth')).not.toBe(key);
    expect(await cacheKey(second,'person')).not.toBe(key);
    expect(['person','background','near','far','all'].map(area=>mapKind(area as Parameters<typeof mapKind>[0])))
      .toEqual(['person','person','depth','depth',undefined]);
  });

  it('retains antialiased boundaries and rejects invalid or incomplete mattes',()=>{
    const matte=Float32Array.from({length:64},(_,i)=>i<32?(i%8<4?1:.5):0);
    expect(reduceAlpha(matte,8,8)).toEqual(Uint8Array.of(255,128,0,0));
    matte[60]=NaN;
    expect(()=>reduceAlpha(matte,8,8)).toThrow(/Invalid value/);
    expect(()=>reduceAlpha(matte,4,4)).toThrow(/dimensions/);
    expect(()=>packMap('person',1,1,2,[0,1],[Uint8Array.of(1)])).toThrow(/Incomplete/);
    expect(()=>packMap('person',1,1,2,[0,0],[Uint8Array.of(1),Uint8Array.of(2)])).toThrow(/timestamps/);
  });

  it('normalizes depth once across the whole clip and checks persisted records',()=>{
    const map=packMap('depth',1,1,2,[0,.3,.8],[Float32Array.of(8),Float32Array.of(9),Float32Array.of(12)]);
    expect(map.pixels).toEqual(Uint8Array.of(0,64,255));
    expect(validMap(map,'person')).toBe(false);
    expect(validMap({...map,pixels:new Uint8Array(1)},'depth')).toBe(false);
    expect(validMap({...map,times:Float32Array.of(0,.04,Infinity)},'depth')).toBe(false);
    expect(()=>packMap('depth',1,1,1,[0],[Float32Array.of(10)])).toThrow(/depth range/);
  });

  it('matches real source time, without an incremental clock during holds, ramps or seeks',()=>{
    const times=Float32Array.of(0,.0625,.125,.5);
    expect([1,.125,.25,.25,-1].map(t=>sampleIndex(times,t))).toEqual([3,2,2+1/3,2+1/3,0]);
    expect(mapTime(clip,1,{transition:'Jump cut',progress:.5})?.zoom).toBeCloseTo(1.16);
    expect(mapTime(clip,1,{transition:'Match zoom',progress:.5})?.zoom).toBeCloseTo(1.105);
    expect(mapTime(clip,1,{transition:'Whip',progress:.5})).toBeUndefined();
    expect(mapTime(clip,1,{transition:'Luma',progress:.5})).toBeUndefined();
    expect(mapTime(clip,1,{transition:'Cut',progress:1})?.zoom).toBe(1);
  });

  it('never flashes a whole-frame effect or schedules an extra attack for an unprepared source',()=>{
    const time=mapTime(clip,.125)!;
    expect(outputAttack(rack,0,bank,at(0),at(.1))).toBe(false);
    expect(drivenInserts(rack,0,bank,at(.1),time)).toEqual([]);
    upload();
    expect(outputAttack(rack,0,bank,at(0),at(.1))).toBe(true);
    expect(outputAttack(rack,1,bank,at(0),at(.1))).toBe(false);
    expect(drivenInserts(rack,0,bank,at(.1),time)[0]?.mask).toMatchObject({sampleIndex:.5,invert:false,depth:false});
    expect(maskFor('background',time)).toMatchObject({sampleIndex:.5,invert:true});
    expect(maskFor('near',time)).toBeUndefined();
    expect(drivenInserts(rack,1,bank,at(.1),mapTime(second,.125))).toEqual([]);
    expect(drivenInserts(rack,0,bank,at(.1))).toEqual([]);
  });

  it('uploads once per distinct source and frees resources on replacement',()=>{
    upload(); upload();
    expect(device.createTexture).toHaveBeenCalledTimes(1);
    expect(device.queue.writeTexture).toHaveBeenCalledTimes(3);
    syncMapSources([second,clip]);
    expect(hasMap(clip,'person')).toBe(true);
    expect(texture.destroy).not.toHaveBeenCalled();
    syncMapSources([second]);
    expect(hasMap(clip,'person')).toBe(false);
    expect(texture.destroy).toHaveBeenCalledTimes(1);
  });
});
