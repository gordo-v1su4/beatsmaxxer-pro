import {expect,test,vi} from 'vitest';
import {AudioEngine,isRhythmAnalysisReady} from '$lib/audio/AudioEngine';
import {rhythmStatusBadge} from '$lib/audio/analysisStatusBadges';
import * as bands from '$lib/audio/songBands';
import type {LocalRhythm} from '$lib/audio/localRhythm';

const detected:LocalRhythm={bpm:125,beats:[.12,.60,1.08],onsets:[.12,.48,.60],duration:3};
function engine(){
  const audio=new AudioEngine();
  Object.assign(audio,{ctx:{currentTime:0,state:'running',decodeAudioData:async()=>({duration:3,length:9,sampleRate:3,
    numberOfChannels:1,getChannelData:()=>new Float32Array(9)})},gainNode:{gain:{value:1}}});
  vi.spyOn(audio as any,'ensureContext').mockResolvedValue(undefined);
  vi.spyOn(audio as any,'attachMediaElement').mockImplementation(()=>{
    Object.assign(audio,{mediaElement:{currentTime:0,playbackRate:1,duration:3,pause(){},load(){}}});
  });
  vi.spyOn(audio,'stop').mockImplementation(()=>{});
  return audio;
}

test('local rhythm is marked distinctly and never borrows the previous song’s hit times',async()=>{
  const audio=engine();
  const worker=vi.spyOn(bands,'analyzeBands').mockImplementation(()=>{});
  try {
    audio.applyPreparedRhythm({...detected,onsets:[1,2]});
    await audio.loadAudioFile(new File(['song'],'local.wav'));
    expect(audio.getBeatGrid()).toEqual([]);
    expect(audio.getAnalysisOnsets()).toEqual([]);
    worker.mock.calls[0][1]!(detected);
    const state=audio.getState();
    expect(state.analysisStatus).toBe('local');
    expect(isRhythmAnalysisReady(true,state.analysisStatus)).toBe(true);
    expect(rhythmStatusBadge(state).label).toBe('RHY·LOC');
    expect(audio.getAnalysisBpm()).toBe(125);
    expect(audio.getBeatGrid()).toEqual(detected.beats);
    expect(audio.getAnalysisOnsets()).toEqual(detected.onsets);
  } finally {worker.mockRestore();audio.clearUploadedTrack();}
});

test.each(['play','lock','cancel','restore','replace'])('a late worker leaves %s alone',async action=>{
  const audio=engine();
  const worker=vi.spyOn(bands,'analyzeBands').mockImplementation(()=>{});
  try {
    await audio.loadAudioFile(new File(['song'],'first.wav'));
    if(action==='play')Object.assign(audio,{_playing:true});
    if(action==='lock')audio.setBPM(110);
    if(action==='cancel')audio.cancelPendingAnalysis();
    if(action==='restore')audio.applyPreparedRhythm({...detected,bpm:87,beats:[0,.69,1.38]});
    if(action==='replace')await audio.loadAudioFile(new File(['next'],'second.wav'));
    const state=audio.getState(),beats=audio.getBeatGrid();
    worker.mock.calls[0][1]!(detected);
    expect(audio.getState().bpm).toBe(state.bpm);
    expect(audio.getState().analysisStatus).toBe(state.analysisStatus);
    expect(audio.getBeatGrid()).toEqual(beats);
  } finally {worker.mockRestore();audio.clearUploadedTrack();}
});
