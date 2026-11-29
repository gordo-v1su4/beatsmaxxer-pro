import { afterEach, describe, expect, test, vi } from 'vitest';
import { get } from 'svelte/store';
import { arrangement, activeSectionIndex, resetArrangement } from '$lib/stores/arrangement';
import { timingSettings, setTimingTrigger, effectiveTimingTrigger } from '$lib/stores/timing';
import { setArrangementMode } from '$lib/arrangement/transportMode';
import { captureTakeSection, captureRecalledTakeSection, applyTakeSection, applyTakeAt } from '$lib/arrangement/takeSnapshot';
import { beginArrangementRecording, endArrangementRecording } from '$lib/arrangement/recorder';
import * as scenes from '$lib/arrangement/sectionScenes';
import { viewMode, playbackWorkspace } from '$lib/stores/rackUi';
import { buildTimingSchedule, sampleTimingSchedule, defaultTimingTrigger } from '$lib/runtime/timing/triggers';
import { defaultClipTiming } from '$lib/runtime/timing/envelope';
import { videoLayers,moduleParams } from '$lib/stores/rack';
import { moduleTriggerSource } from '$lib/stores/midiTrigger';

afterEach(()=>{setArrangementMode('live',0);viewMode.set('perform');resetArrangement();vi.restoreAllMocks();});
describe('section take reproduction',()=>{
  test('PLAY and seek retain the performed bank until its recorded delayed recall',()=>{
    const previous=get(moduleParams);
    try {
    resetArrangement();playbackWorkspace.set('perform');
    const base=get(arrangement)[0];
    moduleParams.set({focus:{mix:12}});captureTakeSection(0,120);
    const verse=get(arrangement)[0].deckSnapshot!;
    arrangement.set([{...base,id:'verse',timeStartS:0,timeEndS:4,deckSnapshot:verse},
      {...base,id:'chorus',timeStartS:4,timeEndS:8,deckSnapshot:{...verse,params:{focus:{mix:75}},recalledAtSeconds:4.5}}] as never);
    applyTakeAt(4.2,120);expect(get(moduleParams).focus.mix).toBe(12);
    applyTakeAt(4.5,120);expect(get(moduleParams).focus.mix).toBe(75);
    applyTakeAt(4.1,120);expect(get(moduleParams).focus.mix).toBe(12);
    } finally { moduleParams.set(previous); }
  });
  test('Perform replays recorded effect settings and sources without inventing a FIRE, then restores the live settings',()=>{
    const previousParams=get(moduleParams),previousSources=get(moduleTriggerSource);
    try{
      resetArrangement();playbackWorkspace.set('perform');
      moduleParams.set({punch:{mix:15,trig:1}});moduleTriggerSource.set({punch:'audio'});
      captureTakeSection(0,120);
      moduleParams.set({punch:{mix:97,trig:4}});moduleTriggerSource.set({punch:'midi'});
      setArrangementMode('play',0);
      expect(get(moduleParams).punch).toEqual({mix:15,trig:4});
      expect(get(moduleTriggerSource).punch).toBe('audio');
      setArrangementMode('live',0);
      expect(get(moduleParams).punch).toEqual({mix:97,trig:4});
      expect(get(moduleTriggerSource).punch).toBe('midi');
    }finally{moduleParams.set(previousParams);moduleTriggerSource.set(previousSources);}
  });
  test('records the actual rack when a planned section clip is unavailable',()=>{
    const previous=get(videoLayers);
    try{
      resetArrangement();
      const section=get(arrangement)[0];
      arrangement.set([{...section,timeStartS:0,timeEndS:4,scene:{slots:{'top-0':{name:'missing-planned.mp4',url:'blob:missing'}}}}]);
      videoLayers.set({'top-0':{name:'actual-on-air.mp4',url:'blob:actual'}} as never);
      captureTakeSection(1,120);
      expect(get(arrangement)[0].deckSnapshot?.scene.slots['top-0']?.name).toBe('actual-on-air.mp4');
      expect(get(arrangement)[0].scene?.slots['top-0']?.name).toBe('missing-planned.mp4');
    }finally{videoLayers.set(previous);}
  });
  test('same snapshot, seed and song position reproduce ramps and jump slices after seeks',()=>{
    const signal={label:'MIDI',beats:[],bpm:120,duration:30,channels:[{name:'drums',events:Array.from({length:30},(_,i)=>({time:i,strength:(i%10+1)/10}))}]};
    const trigger={...defaultTimingTrigger(),source:'midi' as const,density:70,repeatStyle:'energy' as const,threshold:0};
    for(const slot of ['top-0','top-1']){
      const config=defaultClipTiming(slot);config.stutter.mode='jump';
      const first=buildTimingSchedule(config,trigger,signal,3,12);
      const replay=buildTimingSchedule(structuredClone(config),structuredClone(trigger),signal,3,12);
      for(const at of [0,.5,9.12,3.25,17.3,1])expect(sampleTimingSchedule(replay,at)).toEqual(sampleTimingSchedule(first,at));
    }
  });
  test('keeps distinct section settings, locks edits, and restores the live workspace on exit',()=>{
    resetArrangement();viewMode.set('timing');viewMode.set('arrange');playbackWorkspace.set('timing');
    const base=get(arrangement)[0];
    arrangement.set([{...base,id:'verse',timeStartS:0,timeEndS:4},{...base,id:'chorus',timeStartS:4,timeEndS:8}]);
    timingSettings.update(s=>({...s,scope:'global',trigger:{...s.trigger,seed:11}}));
    const live=structuredClone(get(timingSettings));
    setArrangementMode('rec',0);
    setTimingTrigger({seed:999});expect(get(timingSettings).trigger.seed).toBe(11);
    setArrangementMode('live',3);
    setTimingTrigger({seed:22});captureTakeSection(5,120);
    expect(get(arrangement)[0].deckSnapshot?.timing.trigger.seed).toBe(11);
    expect(get(arrangement)[1].deckSnapshot?.timing.trigger.seed).toBe(22);
    setArrangementMode('play',0);
    expect(effectiveTimingTrigger(get(timingSettings),'top-0').seed).toBe(11);
    applyTakeSection(get(arrangement)[1]);expect(get(timingSettings).trigger.seed).toBe(22);
    applyTakeSection(get(arrangement)[0]);expect(get(timingSettings).trigger.seed).toBe(11);
    viewMode.set('timing');expect(get(timingSettings).trigger.seed).toBe(22);
    expect(live.trigger.seed).toBe(11);
  });
  test.each(['finish','restart'] as const)('records and restores Timesampler %s retrigger mode for take replay and export',(retrigger)=>{
    resetArrangement();viewMode.set('timing');playbackWorkspace.set('timing');
    const config=defaultClipTiming();config.effect='timesampler';
    config.sampler.controls={...config.sampler.controls,mode:3,loops:4,rate:72,accent:1,slices:16};
    config.sampler.retrigger=retrigger;
    timingSettings.update(s=>({...s,scope:'deck',clips:{...s.clips,'top-1':config}}));
    captureTakeSection(0,120);
    timingSettings.update(s=>({...s,clips:{...s.clips,'top-1':defaultClipTiming('top-1')}}));
    setArrangementMode('play',0);
    expect(get(timingSettings).clips['top-1'].sampler).toEqual(config.sampler);
    expect(get(timingSettings).clips['top-1'].effect).toBe('timesampler');
    const signal={label:'MIDI',beats:[],bpm:120,duration:8,channels:[{name:'vocals',events:[.1,.7,1.2,3].map(time=>({time,strength:1}))}]};
    const trigger={...defaultTimingTrigger(),source:'midi' as const,threshold:0};
    config.sampler.controls.chance=100;
    const saved=structuredClone(get(timingSettings).clips['top-1']);saved.sampler.controls.chance=100;
    const expected=buildTimingSchedule(config,trigger,signal,1,12);
    expect(buildTimingSchedule(saved,trigger,signal,1,12).bursts).toEqual(expected.bursts);
    expect(expected.bursts[1].at).toBe(retrigger==='restart'?1:3);
    setArrangementMode('live',0);
    expect(get(timingSettings).clips['top-1'].effect).toBe('stutter');
  });
});

test.each(['landed','section changed','take changed','stopped'])('async section capture: %s',async(change)=>{
  const previous=get(videoLayers);
  resetArrangement();
  const base=get(arrangement)[0];
  const chorus={...base,id:'chorus',clipGroupId:'chorus-group',timeStartS:4,timeEndS:8,
    scene:{slots:{'top-0':{name:'chorus.mp4',url:'blob:chorus'}}}};
  arrangement.set([{...base,id:'verse',timeStartS:0,timeEndS:4},chorus]);
  videoLayers.set({'top-0':{name:'verse.mp4',url:'blob:verse'}} as never);
  let finish!:()=>void;
  vi.spyOn(scenes,'recallScene').mockImplementation(async()=>{
    await new Promise<void>(resolve=>finish=resolve);
    videoLayers.set({'top-0':{name:'chorus.mp4',url:'blob:chorus'}} as never);
    return {loaded:1,failed:[]};
  });
  beginArrangementRecording(4);activeSectionIndex.set(1);
  try{
    const capture=captureRecalledTakeSection(chorus,4.5,120);
    expect(get(arrangement)[1].deckSnapshot).toBeUndefined();
    if(change==='section changed')activeSectionIndex.set(0);
    if(change==='take changed')beginArrangementRecording(4);
    if(change==='stopped')endArrangementRecording(4.5);
    finish();await capture;
    if(change==='landed'){
      expect(get(arrangement)[1].deckSnapshot?.scene.slots['top-0']?.name).toBe('chorus.mp4');
      expect(get(arrangement)[1].deckSnapshot?.recalledAtSeconds).toBe(4.5);
    }
    else expect(get(arrangement)[1].deckSnapshot).toBeUndefined();
  }finally{endArrangementRecording(5);videoLayers.set(previous);}
});

test('replays musical settings without increasing the current GPU cache budget or changing output FPS',()=>{
 resetArrangement();viewMode.set('timing');playbackWorkspace.set('timing');
 timingSettings.update(s=>({...s,budgetGiB:24,preloadHeight:720,outputFps:60,trigger:{...s.trigger,seed:71}}));
 captureTakeSection(0,120);
 timingSettings.update(s=>({...s,budgetGiB:1,preloadHeight:360,outputFps:24,trigger:{...s.trigger,seed:99}}));
 applyTakeSection(get(arrangement)[0]);
 const settings=get(timingSettings);expect(settings.trigger.seed).toBe(71);expect(settings.budgetGiB).toBe(1);expect(settings.preloadHeight).toBe(360);expect(settings.outputFps).toBe(24);
});
