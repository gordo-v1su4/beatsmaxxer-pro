export type Hit = {time:number; strength:number};
export const bandNames=['low','mid','high'] as const;
export type BandHits = Record<typeof bandNames[number],Hit[]>;

// Positive spectral flux rather than loudness. Sustained notes should not
// keep retriggering an effect. All analysis runs once, off the render loop.
export function detectBandHits(channels:Float32Array[],rate:number):BandHits {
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
  const flux=bandNames.map(()=>new Float32Array(count));
  const upper=Math.min(hop,Math.ceil(14000*n/rate));
  // Analyse channels independently so out-of-phase stereo still registers.
  for(const channel of channels){
    const previous=new Float32Array(upper);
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
        const magnitude=Math.sqrt(real[k]*real[k]+imag[k]*imag[k])/n;
        const delta=magnitude-previous[k];
        previous[k]=magnitude;
        if(delta<=.00004)continue;
        const hz=k*rate/n;
        flux[hz<160?0:hz<2400?1:2][frame]+=delta;
      }
    }
  }
  const result:BandHits={low:[],mid:[],high:[]};
  for(const [index,band] of bandNames.entries()){
    const values=flux[index],hits=result[band];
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
  return result;
}
