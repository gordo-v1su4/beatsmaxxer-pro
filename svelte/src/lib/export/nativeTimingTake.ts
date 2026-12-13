import {get} from 'svelte/store';
import {mapTime} from '$lib/media/maps/mapAtlas';
import {outputRack} from '$lib/modules/outputRack';
import {drivenInserts,shotPulse} from '$lib/modules/musicDrive';
import {liveMusic} from '$lib/stores/outputMusic';
import {score,fxBypass,editing} from '$lib/studio/session';
import {sample} from '$lib/studio/score';
import {RACK_SLOT_IDS} from '$lib/modules/rackSlots';
import {videoLayers} from '$lib/stores/rack';
import {BeatGrid,audioTimeline,type TimelineFrame} from '$lib/transport';
import {audioEngine} from '$lib/audio';
import {applyTakeAt} from '$lib/arrangement/takeSnapshot';
import {primeTakePgmAt} from '$lib/arrangement/playbackCut';
import {currentRackSlotForModule} from '$lib/stores/rack';
import {pgmSource} from '$lib/stores/pgm';
import {analysisBeatGrid} from '$lib/stores/triggerLane';
import {playbackWorkspace} from '$lib/stores/rackUi';
import {timingCacheCapacity,timingSceneErrors,timingStatus} from '$lib/stores/timing';
import {timingPreparationBlocked} from '$lib/runtime/timing/readiness';
import {timingRuntime} from '$lib/runtime/timing/TimingRuntime';
import {NativeTimingVideo,resolveTimingExportSize,type TimingExportSize} from './nativeTimingVideo';

/** Step the same saved take/Timing runtime; the UI's stopped rAF cannot advance it. */
export async function prepareNativeTimingTake(start:number,end:number,bpm:number,rate:number,signal:AbortSignal,output?:TimingExportSize){
  const edit=editing()?get(score):null;
  if(!edit&&get(playbackWorkspace)!=='timing')return null;
  const size=resolveTimingExportSize(output);
  const rack=get(outputRack), music=liveMusic;
  const grid=new BeatGrid(get(analysisBeatGrid),bpm/Math.max(.01,rate));
  if(edit){
    const sources=get(videoLayers),states=get(timingStatus),bypass=get(fxBypass);
    const source=(index:number,seconds:number)=>{
      const id=RACK_SLOT_IDS[index],layer=sources[id];
      if(!layer)throw new Error('Missing Auto Edit source '+(index+1));
      const status=states[id];
      return {source:layer.file??layer.url,name:layer.name,seconds,fps:status?.fps,prepared:(status?.interpolationFactor??1)>1};
    };
    const video=new NativeTimingVideo(async t=>{
      signal.throwIfAborted();
      const positionSeconds=Math.min(end-1e-6,start+t*rate);
      const clock={positionSeconds,...grid.sample(positionSeconds)};
      const scene=sample(edit,positionSeconds);
      scene.pulse=shotPulse(music,clock,scene.main.look);
      if(bypass)scene.main={...scene.main,look:'Clean',mix:0};
      const time=mapTime(sources[RACK_SLOT_IDS[scene.main.slot]]?.file,scene.mix===1?scene.second:scene.seconds,scene);
      return {...source(scene.a.slot,scene.seconds),stages:drivenInserts(rack,scene.main.slot,music,clock,time),
        composition:{scene,
        second:scene.b?source(scene.b.slot,scene.second):undefined,
        history:['Motion echo','Time panels'].includes(scene.main.look)?source(scene.a.slot,scene.history):undefined}};
    },signal,size);
    try{await video.prepare();return {video,release:()=>video.dispose()};}
    catch(error){video.dispose();throw error;}
  }
  const session=timingRuntime.beginNativeExport();
  const base=audioTimeline.getLastFrame();
  const generation=(base?.generation??0)+1;
  let index=0;
  const video=new NativeTimingVideo(async timestamp=>{
    signal.throwIfAborted();
    const position=Math.max(start,Math.min(end-1e-6,start+timestamp*rate));
    audioEngine.seek(position);
    const recalled=await applyTakeAt(position,bpm);
    if(recalled?.failed.length)throw new Error('An original take clip could not be recalled.');
    const deadline=Date.now()+120000;
    while(get(timingPreparationBlocked)||get(timingCacheCapacity).pending>0){
      signal.throwIfAborted();
      const failure=Object.values(get(timingStatus)).find(s=>s.state==='error');
      const sceneFailure=Object.entries(get(timingSceneErrors))[0];
      if(failure||sceneFailure)throw new Error(failure?.message??`Take source ${sceneFailure[0]} is unavailable.`);
      if(Date.now()>deadline)throw new Error('Native take preparation timed out.');
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    primeTakePgmAt(position,bpm);
    const slot=currentRackSlotForModule(get(pgmSource));
    if(!slot)throw new Error('The take has no program source at this position.');
    const fixed=position*60;
    const frame:TimelineFrame={...grid.sample(position),frameId:++index,audioFrameId:index,contextTimeSeconds:timestamp,
      positionSeconds:position,transportSeconds:position,playbackRate:rate,playing:true,generation,reason:'seek',
      bpm,fixedStepSeconds:1/60,fixedStepIndex:Math.floor(fixed),fixedStepPhase:fixed-Math.floor(fixed),deterministicSeed:0,events:[]};
    const selected=session.sample(frame,slot);
    return {...selected,stages:drivenInserts(rack,RACK_SLOT_IDS.findIndex(s=>s===slot),music,frame,
      mapTime(selected.source,selected.seconds))};
  },signal,size);
  try{await video.prepare();return {video,release:()=>{video.dispose();session.release();}};}
  catch(error){video.dispose();session.release();throw error;}
}
