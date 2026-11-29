import {writable} from 'svelte/store';
import type {MidiChannel} from '$lib/stores/midiChannels';
import {TRIGGER_SOURCES,densityFloor,type TimingSignal} from '../timing/triggers';
import {musicalAccentCues} from './musicalAccents';

export const PERFORM_CUT_SOURCES=[...TRIGGER_SOURCES.filter(([id])=>id!=='pgm'&&id!=='continuous'),['live-fft','LIVE FFT'] as const];
export const performCutStatus=writable({label:'MIDI NOTES',count:0,missing:'MIDI MISSING' as string|undefined});

export function performMidiSignal(channels:readonly MidiChannel[]):TimingSignal['channels']{
  return channels.map(channel=>{
    const notes=channel.notes??[],maximum=Math.max(1,...notes.map(n=>n.velocity));
    return {name:channel.name,events:channel.onsets.map(time=>({time,strength:
      notes.filter(n=>Math.abs(n.time-time)<=.025).reduce((value,n)=>Math.max(value,n.velocity/maximum),0)||.5}))};
  });
}

/** Analysis and MIDI share salience/hold selection, never move their event timestamps.
 * Count merged eligible accents from song start, before the live completion gate.
 * This keeps interval phase stable across seeks, loops and scheduled bank changes.
 */
export function compilePerformCutCues(channels:TimingSignal['channels'],hold:number,bankChanges:readonly number[],density=100,threshold=0,everyTriggers=1){
  const floor=Math.max(threshold,densityFloor(channels.flatMap(c=>c.events.map(e=>e.strength)),density/100));
  return musicalAccentCues(channels.map(channel=>{
    const events=channel.events.filter(e=>Number.isFinite(e.time)&&e.time>=0&&e.strength>=floor);
    return {name:channel.name,onsets:events.map(e=>e.time),notes:events.map(e=>({time:e.time,velocity:e.strength}))};
  }),hold,bankChanges).filter((_,index)=>index % (everyTriggers===2?2:1)===0);
}
