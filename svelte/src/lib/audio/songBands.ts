import {writable} from 'svelte/store';
import type {BandHits} from './bandHits';
import type {LocalRhythm} from './localRhythm';

export const songBands=writable<BandHits|null>(null);
let pending:Worker|undefined;

export function clearBands(){
  pending?.terminate();
  pending=undefined;
  songBands.set(null);
}

export function analyzeBands(audio:AudioBuffer,onGrid?:(rhythm:LocalRhythm)=>void) {
  if(typeof Worker==='undefined')return;
  try {
    const worker=pending=new Worker(new URL('./bandHits.worker.ts',import.meta.url),{type:'module'});
    worker.onmessage=({data}:{data:{bands:BandHits;rhythm:LocalRhythm|null}})=>{
      if(worker!==pending)return;
      pending=undefined;
      worker.terminate();
      songBands.set(data.bands);
      if(data.rhythm)onGrid?.(data.rhythm);
    };
    worker.onerror=()=>{
      if(worker===pending)clearBands();
    };
    // Never transfer the channel memory owned by the playback buffer.
    const channels=Array.from({length:Math.min(2,audio.numberOfChannels)},(_,i)=>audio.getChannelData(i).slice());
    worker.postMessage({channels,rate:audio.sampleRate,estimate:!!onGrid},channels.map(c=>c.buffer));
  }catch{
    // Use the existing onset track if this browser cannot start a worker.
    clearBands();
  }
}
