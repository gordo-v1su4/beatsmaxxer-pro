import { derived, writable } from 'svelte/store';
import { outputLooks, outputRack } from '$lib/modules/outputRack';
import { driveLane } from '$lib/modules/musicDrive';
import { outputMusic } from '$lib/stores/outputMusic';
import { midiChannels } from '$lib/stores/midiChannels';
import { analysisBeatGrid } from '$lib/stores/triggerLane';

// Monitor the open insert. Keep level/knob changes out of waveform redraws.
export const expandedOutput=writable(-1);
// Timing and Perform mount separate copies of the same rack UI. Preserve
// the monitored insert on a view change and release it when it disappears.
outputRack.subscribe(({inserts}) => {
  expandedOutput.update(index => index < inserts.length ? index : -1);
});
const route=derived([expandedOutput,outputRack,outputMusic],([index,rack,music])=>{
  const fx=rack.inserts[index];
  return fx?driveLane(music,fx):'';
});
const color=derived([expandedOutput,outputRack],([index,rack])=>{
  const fx=rack.inserts[index];
  return fx?outputLooks[fx.id].color:'#d6a363';
});
export const triggerStrip=derived(
  [route,color,outputMusic,midiChannels,analysisBeatGrid],
  ([lane,color,music,channels,beats])=>{
    if(!lane){
      const midi=channels.flatMap(c=>c.onsets).sort((a,b)=>a-b);
      return {color,lane,label:midi.length?'All MIDI':'Beats',times:midi.length?midi:beats};
    }
    if(lane==='beat')return {color,lane,label:'Beat grid',times:beats};
    const part=music.get(lane);
    return {color,lane,label:part?.label??'Missing',times:part?.hits.map(h=>h.time)??[]};
  }
);
