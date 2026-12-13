import {writable} from 'svelte/store';
import type {BandEnergy,BandHits,SpectrumMode} from './bandHits';
import type {LocalRhythm} from './localRhythm';

export const songBands=writable<BandHits|null>(null);
export const songEnergy=writable<BandEnergy|null>(null);
let pending:Worker|undefined;

function resetAnalysis(){
  pending?.terminate();
  pending=undefined;
  songEnergy.set(null);
}

export function clearBands(){
  resetAnalysis();
  songBands.set(null);
}

export function analyzeBands(audio:AudioBuffer,onGrid?:(rhythm:LocalRhythm)=>void,mode:SpectrumMode='full') {
  resetAnalysis();
  if(mode==='full')songBands.set(null);
  if(typeof Worker==='undefined')return;
  try {
    const worker=pending=new Worker(new URL('./bandHits.worker.ts',import.meta.url),{type:'module'});
    worker.onmessage=({data}:{data:{bands:BandHits;energy:BandEnergy;rhythm:LocalRhythm|null}})=>{
      if(worker!==pending)return;
      pending=undefined;
      worker.terminate();
      songEnergy.set(data.energy);
      if(mode==='energy-only')return;
      songBands.set(data.bands);
      if(data.rhythm)onGrid?.(data.rhythm);
    };
    worker.onerror=()=>{
      if(worker===pending)resetAnalysis();
    };
    // Never transfer the channel memory owned by the playback buffer.
    const channels=Array.from({length:Math.min(2,audio.numberOfChannels)},(_,i)=>audio.getChannelData(i).slice());
    worker.postMessage({channels,rate:audio.sampleRate,mode,estimate:mode==='full'&&!!onGrid},channels.map(c=>c.buffer));
  }catch{
    // Use the existing onset track if this browser cannot start a worker.
    resetAnalysis();
  }
}
