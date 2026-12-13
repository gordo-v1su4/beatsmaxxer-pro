import { beforeEach, describe, expect, it, vi } from 'vitest';
const harness=vi.hoisted(()=>({banks:[] as any[]}));
vi.mock('$lib/runtime/timing/ResidentFrameBank',()=>({
  ResidentMemoryBudget:class {used=0;constructor(public limit:number){}},
  ResidentFrameBank:class {
    ready=false; width=480;height=270;stats={};view={};dispose=vi.fn();
    resolve!:()=>void;reject!:(error:Error)=>void;
    load=vi.fn(()=>new Promise<void>((resolve,reject)=>{this.resolve=()=>{this.ready=true;resolve();};this.reject=reject;}));
    frameAt=vi.fn((seconds:number)=>this.ready?{view:this.view,pts:Math.floor(seconds*24)/24,clipSeconds:Math.floor(seconds*24)/24}:null);
    constructor(public device:unknown,public budget:unknown){harness.banks.push(this);}
  }
}));
import { PerformTimeSamplerFrames } from '$lib/runtime/PerformTimeSamplerFrames';
const source={name:'original.webm',url:'blob:original'};
const device={} as GPUDevice;
beforeEach(()=>{harness.banks.length=0;});
describe('Perform sampler original-frame ownership',()=>{
  it('keeps independently clocked slots on a shared bank without replacing another selection',async()=>{
    const cache=new PerformTimeSamplerFrames();cache.update(device,[source],720,1000);
    harness.banks[0].resolve();await Promise.resolve();
    const a=cache.select('top-0',source,1,.5)!;
    const b=cache.select('bottom-0',source,3,2)!;
    expect(cache.textureFor('top-0',source)).toBe(a);
    expect(cache.textureFor('bottom-0',source)).toBe(b);
    expect(a.pts).not.toBe(b.pts);
    expect(a.rate).toBe(.5);expect(b.rate).toBe(2);
    expect(harness.banks[0].frameAt).toHaveBeenCalledWith(1,'top-0','on-draw');
    expect(harness.banks[0].frameAt).toHaveBeenCalledWith(3,'bottom-0','on-draw');
    expect(cache.select('top-0',source,1)?.frameId).toBe(a.frameId);
    cache.dispose();
  });
  it('passes the selected atlas copy to the renderer without submitting it eagerly',()=>{
    const cache=new PerformTimeSamplerFrames();
    cache.update(device,[source],720,1000);
    const bank=harness.banks[0],encodeCopy=vi.fn();
    bank.frameAt.mockReturnValue({view:bank.view,pts:1.375,clipSeconds:1,encodeCopy});
    cache.select('top-0',source,1.01);
    const current=cache.textureFor('top-0',source);
    expect(current).toMatchObject({pts:1.375,clipSeconds:1});
    expect(cache.diagnostics.selected?.pts).toBe(1.375);
    expect(current?.encodeCopy).toBe(encodeCopy);
    expect(encodeCopy).not.toHaveBeenCalled();
    cache.dispose();
  });
  it('retries failed banks explicitly without replacing healthy shared banks',async()=>{
    const cache=new PerformTimeSamplerFrames(),other={name:'other.webm',url:'blob:other'};
    cache.update(device,[source,other],270,1000);
    harness.banks[0].reject(new Error('temporary GPU failure'));harness.banks[1].resolve();
    for(let i=0;i<5;i++)await Promise.resolve();
    expect(cache.diagnostics.assets[0].error).toBe('temporary GPU failure');
    cache.retryFailed();cache.update(device,[source,other],270,1000);
    expect(harness.banks).toHaveLength(3);
    expect(harness.banks[0].dispose).toHaveBeenCalledOnce();
    expect(harness.banks[1].dispose).not.toHaveBeenCalled();
    harness.banks[2].resolve();for(let i=0;i<5;i++)await Promise.resolve();
    expect(cache.select('top-3',source,1)).not.toBeNull();
    expect(cache.diagnostics.assets.every(asset=>!asset.error)).toBe(true);cache.dispose();
  });
  it('loads a shared original only once and advances identity only when the selected frame changes',async()=>{
    const cache=new PerformTimeSamplerFrames();
    cache.update(device,[source,source],270,1000);
    expect(harness.banks).toHaveLength(1);
    expect(cache.select('top-3',source,1)).toBeNull();
    harness.banks[0].resolve();await Promise.resolve();
    const first=cache.select('top-3',source,1)!;
    expect(cache.select('top-3',source,1.001)?.frameId).toBe(first.frameId);
    expect(cache.select('top-3',source,1.1)?.frameId).toBeGreaterThan(first.frameId);
    expect(cache.textureFor('top-3',{...source,url:'blob:replacement'})).toBeNull();
    expect(cache.textureFor('top-2',source)).toBeNull();
    expect(harness.banks[0].budget.limit).toBe(1000);
    cache.dispose();expect(harness.banks[0].dispose).toHaveBeenCalledOnce();
  });
  it('cancels removed and inactive loads and ignores their late completion',async()=>{
    const cache=new PerformTimeSamplerFrames();cache.update(device,[source],270,1000);
    const bank=harness.banks[0];cache.dispose();bank.resolve();
    await Promise.resolve();await Promise.resolve();
    expect(cache.diagnostics.assets).toEqual([]);
    expect(cache.textureFor('top-3',source)).toBeNull();
    expect(bank.dispose).toHaveBeenCalledOnce();
    expect(cache.active).toBe(false);
  });
  it('releases old banks before changing the available memory budget',()=>{
    const cache=new PerformTimeSamplerFrames();cache.update(device,[source],270,1000);
    cache.update(device,[source],270,500);
    expect(harness.banks[0].dispose).toHaveBeenCalledOnce();
    expect(harness.banks[1].budget.limit).toBe(500);
    cache.dispose();
  });
});
