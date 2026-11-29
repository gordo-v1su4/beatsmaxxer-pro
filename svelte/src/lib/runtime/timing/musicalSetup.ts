import { get } from 'svelte/store';
import { arrangementMode } from '$lib/arrangement/transportMode';
import { arrangement } from '$lib/stores/arrangement';
import { clipGroups, assignClipGroupToAll, removeUnusedClipGroup } from '$lib/arrangement/clipGroups';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { videoLayers, currentRackModuleForSlot } from '$lib/stores/rack';
import { timingSettings, selectedTimingSlot } from '$lib/stores/timing';
import { setClipOrder, cutImmediate } from '$lib/stores/pgm';
import { defaultClipTiming } from './envelope';
import { rampPreset } from './rampPresets';
import { transportDisplay } from '$lib/stores/transportDisplay';

/** A controlled first comparison: one bank, one input, no probabilistic drops. */
export function setupMusicalTiming() {
  if(get(arrangementMode)!=='live')return;
  const layers=get(videoLayers),previous=get(timingSettings);
  const trigger={...previous.trigger,source:'midi' as const,channel:'synth',rampChance:100,density:50,threshold:0,gapSeconds:0};
  const names=['HIT-SLOW','SMASH','DOWN','UP','DIP','BUMP','LATE+','LATE-','EASE+','EASE-','INV-S','SLAM'];
  const settings={...previous,scope:'deck' as const,order:'hold' as const,soloSlot:null,cutOrder:'balanced' as const,trigger,
    clips:{...previous.clips},deckTriggers:{...previous.deckTriggers}};
  for(const [index,slot] of RACK_SLOT_IDS.entries()){
    settings.clips[slot]={...(previous.clips[slot]??defaultClipTiming(slot)),effect:'ramp',lastEffect:'ramp',
      enabled:!!layers[slot],ramp:{...rampPreset(names[index%names.length],index===0?2:[4,8,16][index%3]),retrigger:'finish'}};
    settings.deckTriggers[slot]={...trigger};
  }
  timingSettings.set(settings);
  const bankA=get(clipGroups).find(group=>group.id==='demo-verse');
  if(bankA){assignClipGroupToAll(bankA.id);removeUnusedClipGroup('demo-chorus');}
  arrangement.update(sections=>sections.map(section=>section.deckSnapshot?{
    ...section,deckSnapshot:{...section.deckSnapshot,timing:structuredClone(settings)}
  }:section));
  setClipOrder('hold');
  const first=RACK_SLOT_IDS.find(slot=>layers[slot]);
  if(first){selectedTimingSlot.set(first);const module=currentRackModuleForSlot(first);if(module)cutImmediate(module);}
}

/** Three distinct roles with an explicit beat of normal playback after each gesture. */
export function setupMusicalTimingMix() {
  if(get(arrangementMode)!=='live'||get(transportDisplay).playing)return;
  setupMusicalTiming();
  const layers=get(videoLayers);
  const slots=RACK_SLOT_IDS.filter(slot=>layers[slot]).slice(0,3);
  const gapSeconds=60/Math.max(1,get(transportDisplay).bpm);
  timingSettings.update(previous=>{
    const settings={...previous,order:'linear' as const,soloSlot:null,deckInterpolation:{...previous.deckInterpolation},
      clips:{...previous.clips},deckTriggers:{...previous.deckTriggers},
      trigger:{...previous.trigger,gapSeconds,repeatStyle:'fixed' as const}};
    for(const slot of RACK_SLOT_IDS){
      const index=slots.indexOf(slot),effect=index===1?'stutter':index===2?'timesampler':'ramp';
      const config=previous.clips[slot]??defaultClipTiming(slot);
      settings.clips[slot]={...config,enabled:index>=0,effect,lastEffect:effect,
        ramp:{...rampPreset('HIT-SLOW',2),retrigger:'finish'},
        stutter:{...config.stutter,division:.25,repeats:2,mode:'repeat',groove:'straight'},
        sampler:{...config.sampler,behavior:'phrase',launchBeats:1,retrigger:'finish',groove:'straight',
          controls:{...config.sampler.controls,mode:1,slices:4,loops:1,size:0,rate:100*(1-.25)/1.75,chance:100}}};
      settings.deckTriggers[slot]={...settings.trigger};
      // Stutter and sampling use original source frames; only Ramp uses RIFE.
      if(index===1||index===2)settings.deckInterpolation[slot]=false;
    }
    return settings;
  });
  const settings=get(timingSettings);
  arrangement.update(sections=>sections.map(section=>section.deckSnapshot?{
    ...section,deckSnapshot:{...section.deckSnapshot,timing:structuredClone(settings)}
  }:section));
  setClipOrder('linear');
}

/** Event-driven audition: role selection follows the music, not a slot rotation. */
export function setupPatternFollowingTiming() {
  if(get(arrangementMode)!=='live'||get(transportDisplay).playing)return;
  setupMusicalTiming();
  const slots=RACK_SLOT_IDS.filter(slot=>get(videoLayers)[slot]).slice(0,2);
  timingSettings.update(previous=>{
    const settings={...previous,order:'pass' as const,cutOrder:'balanced' as const,soloSlot:null,
      clips:{...previous.clips},deckTriggers:{...previous.deckTriggers},deckInterpolation:{...previous.deckInterpolation}};
    for(const slot of RACK_SLOT_IDS){
      const index=slots.indexOf(slot),config=previous.clips[slot]??defaultClipTiming(slot);
      settings.clips[slot]={...config,enabled:index>=0,effect:index===1?'stutter':'ramp',lastEffect:index===1?'stutter':'ramp',
        ramp:{...rampPreset('PHRASE-TAIL',1),retrigger:'finish'},stutter:{...config.stutter,mode:'repeat'}};
      settings.deckTriggers[slot]={...previous.trigger,source:index===1?'midi-repeats':'phrase-tails',channel:'vocals',
        rampChance:100,stutterChance:100,density:100,repeatStyle:'fixed',threshold:0,gapSeconds:0};
      if(index===1)settings.deckInterpolation[slot]=false;
    }
    settings.trigger=settings.deckTriggers[slots[0]]??previous.trigger;
    return settings;
  });
  const settings=get(timingSettings);
  arrangement.update(sections=>sections.map(section=>section.deckSnapshot?{
    ...section,deckSnapshot:{...section.deckSnapshot,timing:structuredClone(settings)}
  }:section));
  setClipOrder('hold'); // Timing Pass uses the event-driven program above.
}
