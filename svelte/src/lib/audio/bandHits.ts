export type Hit = {time:number; strength:number};
export const bandNames=['low','mid','high'] as const;
type Band = typeof bandNames[number];
export type BandHits = Record<Band,Hit[]>;
export type BandEnergy = Record<Band,Float32Array> & {intervalSeconds:number;duration:number};
export type SpectrumMode = 'full'|'energy-only';

/** Song time is absolute, so a seek or an export never needs to warm up a filter. */
export function sampleEnergy(energy:BandEnergy|null|undefined,seconds:number,band:Band):number {
  if(!energy||!(seconds>=0&&seconds<energy.duration))return 0;
  const values=energy[band],frame=seconds/energy.intervalSeconds;
  const i=Math.floor(frame),a=values[i]??0,b=values[i+1]??a;
  const level=a+(b-a)*(frame-i);
  return level>0?Math.min(1,level):0;
}

// Positive spectral flux rather than loudness. Sustained notes should not
// keep retriggering an effect. All analysis runs once, off the render loop.
export function detectBandHits(channels:Float32Array[],rate:number):BandHits {
  return analyzeSpectrum(channels,rate).bands;
}

export function analyzeSpectrum(channels:Float32Array[],rate:number,mode:SpectrumMode='full') {
  const n=1024, hop=n/2, count=Math.ceil(channels[0].length/hop);
  const real=new Float32Array(n), imag=new Float32Array(n);
  const window=new Float32Array(n), reverse=new Uint16Array(n);
  const cosine=new Float32Array(hop), sine=new Float32Array(hop);
  for(let i=0;i<n;i++){
    const angle=2*Math.PI*i/n;
    window[i]=.5-.5*Math.cos(angle);
    reverse[i]=(reverse[i>>1]>>1)|((i&1)*hop);
    if(i<hop){cosine[i]=Math.cos(angle);sine[i]=-Math.sin(angle);}
  }
  const flux=mode==='full'?bandNames.map(()=>new Float32Array(count)):[];
  const power=bandNames.map(()=>new Float32Array(count));
  const lowEnd=Math.ceil(160*n/rate),midEnd=Math.ceil(2400*n/rate);
  const upper=Math.min(hop,Math.ceil(14000*n/rate));
  // Analyse channels independently so out-of-phase stereo still registers.
  for(const channel of channels){
    const previous=mode==='full'?new Float32Array(upper):null;
    for(let frame=0;frame<count;frame++){
      const offset=frame*hop-hop;
      for(let j=0;j<n;j++)real[reverse[j]]=(channel[offset+j]??0)*window[j];
      imag.fill(0);
      for(let half=1;half<n;half*=2){
        const step=hop/half;
        for(let block=0;block<n;block+=2*half){
          for(let j=0;j<half;j++){
            const a=block+j,b=a+half;
            const c=cosine[j*step],s=sine[j*step];
            const r=c*real[b]-s*imag[b],i=s*real[b]+c*imag[b];
            real[b]=real[a]-r;imag[b]=imag[a]-i;
            real[a]+=r;imag[a]+=i;
          }
        }
      }
      for(let k=1;k<upper;k++){
        const binPower=real[k]*real[k]+imag[k]*imag[k];
        const band=k<lowEnd?0:k<midEnd?1:2;
        power[band][frame]+=binPower;
        if(!previous)continue;
        const magnitude=Math.sqrt(binPower)/n;
        const delta=magnitude-previous[k];
        previous[k]=magnitude;
        if(delta<=.00004)continue;
        flux[band][frame]+=delta;
      }
    }
  }
  const result:BandHits={low:[],mid:[],high:[]};
  for(const [index,values] of flux.entries()){
    const hits=result[bandNames[index]];
    let peak=0;
    for(const v of values)peak=Math.max(peak,v);
    const radius=Math.round(.115*rate/hop);
    for(let i=0;i<count;i++){
      const v=values[i];
      if(v<Math.max(.0006,peak*.045)||v<(values[i-1]??0)||v<=(values[i+1]??0))continue;
      let sum=0;
      const a=Math.max(0,i-radius),b=Math.min(count,i+radius+1);
      for(let j=a;j<b;j++)sum+=values[j];
      if(v<1.32*sum/(b-a))continue;
      const time=i*hop/rate,strength=v/peak;
      const prior=hits.at(-1);
      if(prior&&time-prior.time<.065){
        prior.strength=Math.max(prior.strength,strength);
      }else hits.push({time,strength});
    }
  }
  // Reuse the power buffers for RMS envelopes. Compute both time constants
  // in song seconds, keeping the response independent of render cadence.
  const intervalSeconds=hop/rate;
  const attack=1-Math.exp(-intervalSeconds/.010),release=1-Math.exp(-intervalSeconds/.075);
  // Limit weaker bands to 4x the loudest band's gain. A lone bass note
  // leaks into neighbouring FFT bins and should not drive a full mid sweep.
  const peaks=power.map(values=>values.reduce((peak,v)=>Math.max(peak,v),0));
  const floor=Math.max(Math.max(...peaks)/16,channels.length*(n*.02)**2);
  for(const [index,values] of power.entries()){
    const reference=Math.max(peaks[index],floor);
    let envelope=0;
    for(let i=0;i<count;i++){
      const level=Math.sqrt(values[i]/reference);
      envelope+=(level-envelope)*(level>envelope?attack:release);
      values[i]=envelope<.001?0:envelope;
    }
  }
  const energy={
    intervalSeconds,duration:channels[0].length/rate,
    low:power[0],mid:power[1],high:power[2]
  } satisfies BandEnergy;
  return {bands:result,energy};
}
