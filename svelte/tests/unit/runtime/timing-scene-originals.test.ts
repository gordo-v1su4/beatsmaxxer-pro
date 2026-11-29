import { expect, test } from 'vitest';
import { timingOriginalSceneClips } from '$lib/runtime/timing/sceneOriginals';
import { parseTimingSettings } from '$lib/stores/timing';
import { defaultClipTiming } from '$lib/runtime/timing/envelope';
import { defaultTimingTrigger, type TimingSignal } from '$lib/runtime/timing/triggers';

test('stages future original clocks while leaving interpolated ramps resident',()=>{
 const stutter=new File(['original'],'original.mp4'),ramp=new File(['ramp'],'ramp.mp4');
 const settings={...parseTimingSettings(null),scope:'deck' as const,clips:{'top-0':{...defaultClipTiming('top-0'),effect:'ramp' as const},'top-1':{...defaultClipTiming('top-1'),effect:'off' as const,lastEffect:'stutter' as const}}};
 const signal:TimingSignal={channels:[],beats:[],bpm:120,duration:60,label:'test'};
 const changes=[{slotId:'top-0',clip:{name:ramp.name,file:ramp,url:''}},{slotId:'top-1',clip:{name:stutter.name,file:stutter,url:''}}];
 const result=timingOriginalSceneClips(changes,settings,10,()=>signal,()=>6);
 expect(result).toHaveLength(1);expect(result[0].slotId).toBe('top-1');
 // Slot1 starts at .5s in a six-second clip; ten song seconds lands at4.5.
 expect(result[0].clip.file).toBe(stutter);expect(result[0].positionSeconds).toBe(4.5);
});

test('does not stage an unknown-duration decoder and uses deck-specific signals',()=>{
 const file=new File(['original'],'original.mp4');
 const trigger={...defaultTimingTrigger(),source:'midi' as const,channel:'synth'};
 const settings={...parseTimingSettings(null),scope:'deck' as const,clips:{'top-1':{...defaultClipTiming('top-1'),effect:'stutter' as const}},deckTriggers:{'top-1':trigger}};
 const signals:unknown[]=[];const signal:TimingSignal={channels:[],beats:[],bpm:120,duration:60,label:'missing',missing:'no notes'};
 const changes=[{slotId:'top-1',clip:{name:file.name,file,url:''}}];
 expect(timingOriginalSceneClips(changes,settings,10,t=>{signals.push(t);return signal;},()=>0)).toEqual([]);
 const result=timingOriginalSceneClips(changes,settings,10,t=>{signals.push(t);return signal;},()=>6);
 expect(signals).toContain(trigger);expect(result[0].positionSeconds).toBeGreaterThanOrEqual(0);expect(result[0].positionSeconds).toBeLessThan(6);
});
