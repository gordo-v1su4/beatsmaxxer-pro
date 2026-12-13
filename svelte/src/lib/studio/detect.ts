import { get } from 'svelte/store';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { transportPlaying } from '$lib/stores/capabilities';
import { videoLayers } from '$lib/stores/rack';
import type { VideoLayer } from '$lib/engine/contracts';
import type { Shot } from './score';

let active: AbortController | undefined;
export function cancelClipInspection() { active?.abort(); }
const sourceKey = (layer: VideoLayer | null) => layer?.file ?? layer?.url;

// Clip inspection owns a separate decoder only while the transport is stopped.
// Capture the rack once so an edit cannot mix a previous clip with its replacement.
export async function inspectClips(control: AbortController, onClip: (name: string) => void) {
  cancelClipInspection();
  active = control;
  const sources = get(videoLayers);
  const keys = RACK_SLOT_IDS.map(slot => sourceKey(sources[slot]));
  const stopPlayback = transportPlaying.subscribe(playing => { if (playing) control.abort(); });
  const stopSources = videoLayers.subscribe(layers => {
    if (RACK_SLOT_IDS.some((slot, index) => sourceKey(layers[slot]) !== keys[index])) control.abort();
  });
  try {
    return await inspectSources(sources, control.signal, onClip);
  } finally {
    stopPlayback();
    stopSources();
    if (active === control) active = undefined;
  }
}

async function inspectSources(sources: Record<string, VideoLayer | null>, signal: AbortSignal, onClip: (name: string) => void) {
  const shots: Shot[] = [];
  for (const [index, slot] of RACK_SLOT_IDS.entries()) {
    signal.throwIfAborted();
    const layer = sources[slot];
    if (!layer) continue;
    onClip(layer.name);
    let file = layer.file;
    if (!file && layer.url) {
      const response = await fetch(layer.url, { signal });
      if (!response.ok) throw new Error('Cannot inspect ' + layer.name);
      file = new File([await response.blob()], layer.name, { type: 'video/mp4' });
    }
    if (file) shots.push(await inspectClip(file, index, signal));
  }
  if (!shots.length) throw new Error('Load at least one video clip.');
  return shots;
}

// Read only a small luminance thumbnail. Keep the longest continuous region for editing.
export async function inspectClip(file:File,slot:number,signal:AbortSignal):Promise<Shot>{
  signal.throwIfAborted();
  const url=URL.createObjectURL(file), video=document.createElement('video');
  video.muted=true;video.playsInline=true;
  const wait=(event:string)=>new Promise<void>((resolve,reject)=>{
    const stop=()=>{clearTimeout(timer);video.removeEventListener(event,ok);video.removeEventListener('error',fail);signal.removeEventListener('abort',fail);};
    const ok=()=>{stop();resolve();},fail=()=>{stop();reject(signal.reason??new Error('Could not inspect '+file.name));};
    const timer=setTimeout(fail,8000);
    video.addEventListener(event,ok);video.addEventListener('error',fail);signal.addEventListener('abort',fail,{once:true});
  });
  try{
    const ready=wait('loadeddata');video.src=url;await ready;
    const ctx=new OffscreenCanvas(40,22).getContext('2d',{willReadFrequently:true})!;
    const n=Math.min(48,Math.ceil(video.duration*3)),dt=video.duration/n;
    let previous:Uint8ClampedArray|undefined, start=0,best=0,from=0,energy=0,r=0,g=0,b=0;
    for(let i=0;i<n;i++){
      signal.throwIfAborted();
      const next=wait('seeked');video.currentTime=(i+.5)*dt;await next;
      ctx.drawImage(video,0,0,40,22);
      const p=ctx.getImageData(0,0,40,22).data;
      let delta=0;
      for(let j=0;j<p.length;j+=4){
        r+=p[j];g+=p[j+1];b+=p[j+2];
        if(previous)delta+=Math.abs(p[j]-previous[j])+Math.abs(p[j+1]-previous[j+1])+Math.abs(p[j+2]-previous[j+2]);
      }
      delta/=880*3*255;
      if(delta>.23){if(i*dt-start>best){best=i*dt-start;from=start;}start=i*dt;}
      else energy+=delta;
      previous=p;
    }
    if(video.duration-start>best){best=video.duration-start;from=start;}
    const scene=Math.max(r,g,b)-Math.min(r,g,b)<Math.max(r,g,b)*.15?'Neutral':r>g&&r>b?'Warm':b>g?'Blue':'Green';
    const color={Neutral:'#b6bdcf',Warm:'#f27d71',Blue:'#58b7ed',Green:'#4ac7a8'}[scene];
    return {slot,name:file.name,scene,color,duration:best,start:from,motion:Math.min(1,energy*9/n)};
  }finally{video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
}
