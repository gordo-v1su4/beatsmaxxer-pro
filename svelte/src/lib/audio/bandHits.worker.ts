import {analyzeSpectrum,type SpectrumMode} from './bandHits';
import {localRhythm} from './localRhythm';

self.onmessage=({data}:{data:{channels:Float32Array[];rate:number;estimate:boolean;mode:SpectrumMode}})=>{
  const {bands,energy}=analyzeSpectrum(data.channels,data.rate,data.mode);
  const rhythm=data.estimate?localRhythm(bands,energy.duration):null;
  self.postMessage({bands,energy,rhythm},{transfer:[energy.low.buffer,energy.mid.buffer,energy.high.buffer]});
};
