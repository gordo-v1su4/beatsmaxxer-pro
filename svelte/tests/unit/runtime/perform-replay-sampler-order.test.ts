import {afterEach,expect,test,vi} from 'vitest';
import {get} from 'svelte/store';
import type {TimelineFrame} from '$lib/transport';
const harness=vi.hoisted(()=>({configure:null as null|((frame:TimelineFrame)=>void)}));
vi.mock('$lib/transport',async original=>({...await original<object>(),audioTimeline:{
  subscribe:(callback:(frame:TimelineFrame)=>void,priority:number)=>{
    if(priority===-10)harness.configure=callback;
    return ()=>{};
  }
}}));
import {audioEngine} from '$lib/audio';
import {startAppLoop,stopAppLoop} from '$lib/runtime/AppLoop';
import {setArrangementMode,arrangementOverridden} from '$lib/arrangement/transportMode';
import {arrangement,cuts} from '$lib/stores/arrangement';
import {pgmSource} from '$lib/stores/pgm';
import {rackTop} from '$lib/stores/rack';
import {playbackWorkspace} from '$lib/stores/rackUi';
import {sequencerArmed} from '$lib/stores/sequencer';

afterEach(()=>{stopAppLoop();vi.restoreAllMocks();vi.unstubAllGlobals();});
test('Perform replay selects the incoming sampler before configuring the audio schedule',async()=>{
  vi.stubGlobal('requestAnimationFrame',()=>1);
  const configure=vi.spyOn(audioEngine,'configureTimeSampler').mockImplementation(()=>{});
  playbackWorkspace.set('perform');await setArrangementMode('live',0);arrangementOverridden.set(false);sequencerArmed.set(true);
  rackTop.set(['transition','speedramp','tapdelay','timesampler','leak','vhs']);pgmSource.set('transition');
  arrangement.set([{id:'replay',name:'Replay',bars:8,hue:'#2dd4bf',bank:{top:get(rackTop),bottom:[]},pattern:Array(16).fill(null)}]);
  cuts.set([{step:0,slotIndex:0,timeSeconds:0},{step:8,slotIndex:3,timeSeconds:1}]);
  await setArrangementMode('play',0);
  startAppLoop();
  harness.configure!({positionSeconds:1,beatPosition:2,beatPhase:0,bpm:120,beatIntervalSeconds:.5,playing:true,playbackRate:1,generation:1} as TimelineFrame);
  expect(get(pgmSource)).toBe('timesampler');
  expect(configure).toHaveBeenLastCalledWith(expect.objectContaining({actionKey:'on-air'}));
});
