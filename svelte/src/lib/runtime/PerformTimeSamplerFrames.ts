import { writable } from 'svelte/store';
import { ResidentFrameBank, ResidentMemoryBudget } from './timing/ResidentFrameBank';
import type { OwnedVideoFrame } from '$lib/rendering/webgpu/OwnedVideoFrame';
export const performPreparationBlocked = writable(false);

export interface SamplerFrameSource { name: string; url: string; file?: File }
type Entry = { source:SamplerFrameSource; bank:ResidentFrameBank; loading:boolean; error:string|null; frames:number; total:number };

/** Perform's slice jumps select original GPU-resident frames, without RIFE. */
export class PerformTimeSamplerFrames {
  readonly status = writable({pending:0,usedBytes:0,frames:0,total:0,error:null as string|null});
  private device:GPUDevice|null=null;
  private budget:ResidentMemoryBudget|null=null;
  private height=-1;
  private limit=0;
  private entries=new Map<File|string,Entry>();
  private selected:OwnedVideoFrame|null=null;
  private selectedKey:File|string|null=null;
  private slot:string|null=null;
  private revision=0;
  private selections=new Map<string,{key:File|string;frame:OwnedVideoFrame}>();
  private published={pending:0,usedBytes:0,frames:0,total:0,error:null as string|null};

  readonly textureFor = (slot:string, source:SamplerFrameSource|null) => {
    const selected=this.selections.get(slot);
    return source && selected?.key===(source.file??source.url)?selected.frame:null;
  };
  get active() { return this.device !== null; }
  readonly sourceFactor=(source:File|string)=>this.entries.get(source)?.bank.stats.ready?1:null;

  update(device:GPUDevice|null,sources:readonly SamplerFrameSource[],height:number,limit:number) {
    limit=Math.max(1,Math.floor(limit));
    if(device!==this.device||height!==this.height||limit!==this.limit) {
      this.dispose(); this.device=device; this.height=height; this.limit=limit;
      this.budget=new ResidentMemoryBudget(limit);
    }
    const wanted=new Set(sources.filter(s=>s.file||s.url).map(s=>s.file??s.url));
    for(const [key,entry] of this.entries)if(!wanted.has(key)) {
      entry.bank.dispose();this.entries.delete(key);
      for(const [slot,selection] of this.selections)if(selection.key===key)this.selections.delete(slot);
      if(this.selectedKey===key){this.selected=null;this.selectedKey=null;}
    }
    if(!device||!this.budget){this.publish();return;}
    for(const source of sources) {
      const key=source.file??source.url;
      if(!key||this.entries.has(key))continue;
      const entry:Entry={source,bank:new ResidentFrameBank(device,this.budget),loading:true,error:null,frames:0,total:0};
      this.entries.set(key,entry);
      void entry.bank.load(key,p=>{
        if(this.entries.get(key)===entry){entry.frames=p.frames;entry.total=p.total;this.publish();}
      },height).catch(error=>{
        if(this.entries.get(key)===entry)entry.error=error instanceof Error?error.message:String(error);
      }).finally(()=>{
        if(this.entries.get(key)===entry){entry.loading=false;this.publish();}
      });
    }
    this.publish();
  }

  select(slot:string,source:SamplerFrameSource|null,seconds:number):OwnedVideoFrame|null {
    this.slot=slot;
    const key=source?.file??source?.url;
    const entry=key?this.entries.get(key):null;
    const frame=entry?.bank.frameAt(seconds,slot);
    if(!entry||!frame){this.selections.delete(slot);this.selected=null;this.selectedKey=null;return null;}
    const previous=this.selections.get(slot);
    const changed=previous?.key!==key||previous?.frame.pts!==frame.pts;
    if(changed)this.revision++;
    this.selectedKey=key!;
    this.selected={view:frame.view,pts:frame.pts,frameId:changed?this.revision:previous!.frame.frameId,
      width:entry.bank.width,height:entry.bank.height};
    this.selections.set(slot,{key:key!,frame:this.selected});
    return this.selected;
  }

  get diagnostics() {
    return {usedBytes:this.budget?.used??0,limit:this.limit,
      assets:[...this.entries.values()].map(e=>({name:e.source.name,loading:e.loading,error:e.error,...e.bank.stats})),
      selected:this.selected?{slot:this.slot,pts:this.selected.pts,frameId:this.selected.frameId}:null};
  }

  retryFailed() {
    for(const [key,entry] of this.entries)if(entry.error&&!entry.loading) {
      entry.bank.dispose();this.entries.delete(key);
      if(this.selectedKey===key){this.selected=null;this.selectedKey=null;}
    }
    this.publish();
  }

  dispose() {
    for(const entry of this.entries.values())entry.bank.dispose();
    this.entries.clear();this.selected=null;this.selectedKey=null;this.slot=null;
    this.selections.clear();
    this.device=null;this.budget=null;this.height=-1;this.limit=0;
    this.publish();
  }

  private publish() {
    performPreparationBlocked.set(this.active && [...this.entries.values()].some(e=>e.loading||!!e.error));
    const entries=[...this.entries.values()];
    const next={pending:entries.filter(e=>e.loading).length,
      frames:entries.reduce((sum,e)=>sum+e.frames,0),total:entries.reduce((sum,e)=>sum+e.total,0),
      usedBytes:this.budget?.used??0,error:[...this.entries.values()].find(e=>e.error)?.error??null};
    if(next.pending!==this.published.pending||next.usedBytes!==this.published.usedBytes||next.error!==this.published.error||next.frames!==this.published.frames||next.total!==this.published.total) {
      this.published=next;this.status.set(next);
    }
  }
}

export const performTimeSamplerFrames = new PerformTimeSamplerFrames();
export const performSamplerStatus = performTimeSamplerFrames.status;
