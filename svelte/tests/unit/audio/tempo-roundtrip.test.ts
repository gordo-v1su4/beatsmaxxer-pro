import { expect, test, vi } from 'vitest';
import { AudioEngine } from '$lib/audio/AudioEngine';
import { audioTimeline } from '$lib/transport';

test('tempo changes preserve the measured song grid and round-trip to the exact analyzed BPM',async()=>{
  vi.useFakeTimers();
  const song = new AudioEngine();
  const bpm = 124.94787399383941;
  const beats = [0.0108, .491, .9712, 1.4514];
  const grid=vi.spyOn(audioTimeline,'setBeatGrid');
  try {
    song.applyPreparedRhythm({bpm,beats,onsets:[],duration:2});
    for (const rate of [1.1, .8, 1.2, 1]){
      song.setTempo(rate);
      vi.advanceTimersByTime(180);
      expect(song.getState().bpm).toBe(bpm*rate);
      expect(song.getSoundTouchState().tempo).toBe(rate);
      expect(grid.mock.lastCall?.[2]).toBeCloseTo(bpm,10);
      expect(song.getBeatGrid()).toEqual(beats);
    }
    song.setBPM(130);
    expect(song.getState().bpmLocked).toBe(true);
    song.unlockBPM();
    vi.advanceTimersByTime(180);
    expect(song.getState().bpm).toBe(bpm);
    expect(song.getState().bpmLocked).toBe(false);
    expect(grid.mock.lastCall?.[2]).toBeCloseTo(bpm,10);
  } finally {
    await song.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
