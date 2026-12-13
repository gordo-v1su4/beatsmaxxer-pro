import {detectBandHits} from './bandHits';

import {localRhythm} from './localRhythm';

self.onmessage=({data}:{data:{channels:Float32Array[];rate:number;estimate:boolean}})=>{
  const bands=detectBandHits(data.channels,data.rate);
  const rhythm=data.estimate?localRhythm(bands,data.channels[0].length/data.rate):null;
  self.postMessage({bands,rhythm});
};
