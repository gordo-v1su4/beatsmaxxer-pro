import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { detectRepeatedNotes, detectPhraseTails } from '../src/lib/runtime/timing/musicalEvents';
import { buildTimingSchedule, defaultTimingTrigger, programTimeline } from '../src/lib/runtime/timing/triggers';
import { defaultClipTiming } from '../src/lib/runtime/timing/envelope';
import { rampPreset } from '../src/lib/runtime/timing/rampPresets';

const base='.artifacts/benchmark-fixtures/benchmark/';
const analysis=JSON.parse(readFileSync(base+'redline-analysis.json','utf8'));
const midi=JSON.parse(readFileSync(base+'redline-midi.json','utf8'));
if(analysis.sourceSha256!==midi.sourceSha256)throw Error('MIDI and stem analysis do not match');
const repeated=midi.stems.map((stem:any)=>({name:stem.name,events:detectRepeatedNotes(stem.notes,analysis.beats,analysis.bpm)}));
const tails=Object.entries(analysis.features).map(([name,feature]:[string,any])=>({name,events:detectPhraseTails(feature.envelope,analysis.beats,analysis.bpm)}));
const trigger={...defaultTimingTrigger(),channel:'vocals',threshold:0,density:100,rampChance:100,gapSeconds:0,repeatStyle:'fixed' as const};
const signal={label:'actual Redline musical events',bpm:analysis.bpm,beats:analysis.beats,duration:analysis.duration};
const ramp={...defaultClipTiming(),effect:'ramp' as const,ramp:{...rampPreset('PHRASE-TAIL',1),retrigger:'finish' as const}};
const stutter={...defaultClipTiming(),effect:'stutter' as const};
const plans=[buildTimingSchedule(ramp,{...trigger,source:'phrase-tails'},{...signal,channels:tails},0,14),
  buildTimingSchedule(stutter,{...trigger,source:'midi-repeats'},{...signal,channels:repeated},1,14)];
for(const burst of plans[1].bursts){
  const detected=repeated.find((s:any)=>s.name==='vocals').events.find((e:any)=>e.time===burst.at);
  if(JSON.stringify(burst.repeats.slice(0,-1))!==JSON.stringify(detected.pattern.onsets))throw Error('Stutter changed the detected note times');
}
if(!plans[0].bursts.length||!plans[1].bursts.length)throw Error('Real song produced no testable musical events');
const result={sourceSha256:analysis.sourceSha256,bpm:analysis.bpm,duration:analysis.duration,
  method:'Offline repeated-pitch attack runs; RMS activity-to-quiet phrase tails. Candidates require owner listening review.',
  repeated,tails,cuts:programTimeline(plans.map(p=>p.bursts),'balanced'),
  checks:{matchingSong:true,stutterAttackTimesUnchanged:true,rampTails:plans[0].bursts.length,stutterRuns:plans[1].bursts.length}};
mkdirSync('.artifacts/musical-playback',{recursive:true});
writeFileSync('.artifacts/musical-playback/musical-events-audit.json',JSON.stringify(result,null,2));
console.log(JSON.stringify({checks:result.checks,repeated:repeated.map((s:any)=>({name:s.name,count:s.events.length})),tails:tails.map(s=>({name:s.name,count:s.events.length})),firstCuts:result.cuts.slice(0,12)},null,2));
