import {writable} from 'svelte/store';
export const waveform=writable<number[]>([]);
export function summarizeWaveform(audio:AudioBuffer){
  const data=audio.getChannelData(0),count=Math.min(4096,data.length);
  const stride=Math.max(1,Math.floor(data.length/count));
  waveform.set(Array.from({length:count},(_,i)=>{
    let power=0;
    for(let j=i*stride;j<(i+1)*stride;j+=4)power+=data[j]**2;
    return Math.min(1,Math.sqrt(power/Math.ceil(stride/4))*2.5);
  }));
}
