import {intervalBeats,feel,setClipOrder} from '$lib/stores/pgm';
import {timingSettings,type TimingSettings} from '$lib/stores/timing';

export const livePatterns=[
  {id:'pulse',name:'Live Pulse · 1 BT dotted',feel:2,interval:1,skip:0,chance:40},
  {id:'swing',name:'Swing · 1 BT · 25% skip',feel:1,interval:1,skip:25,chance:30},
  {id:'two',name:'Straight · 2 BT',feel:0,interval:2,skip:0,chance:25},
  {id:'four',name:'Straight · 4 BT',feel:0,interval:4,skip:0,chance:15}
] as const;

type Pattern=typeof livePatterns[number];

// Only change the automatic cut grid and the pulse. Keep the scene edit,
// insert chain, individual clip curves, loaded sources and manual picks.
export function patternSettings(s:TimingSettings,pattern:Pattern):TimingSettings{
  return {...s,performCutSource:'beat',performEveryStep:true,performSkipPercent:pattern.skip,
    performRemapping:true,performPulse:true,performPulseChance:pattern.chance};
}

export function applyLiveGrid(pattern:Pattern){
  intervalBeats.set(pattern.interval);
  feel.set(pattern.feel);
  setClipOrder('linear');
}

export function applyLivePattern(pattern:Pattern){
  timingSettings.update(s=>patternSettings(s,pattern));
  applyLiveGrid(pattern);
}
