import { afterEach, expect, test, vi } from 'vitest';
import { get } from 'svelte/store';
import { AudioEngine } from '$lib/audio/AudioEngine';
import { playbackWorkspace } from '$lib/stores/rackUi';
import { audioTimeline } from '$lib/transport';

const oldWorkspace = get(playbackWorkspace);
const engines: AudioEngine[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.dispose();
  playbackWorkspace.set(oldWorkspace);
});

function fixture() {
  playbackWorkspace.set('perform');
  const control = (value = 1) => ({ value, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() });
  const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
  const source = () => ({ ...node(), start: vi.fn(), stop: vi.fn(), playbackRate: control(), loop: false });
  const voices: ReturnType<typeof source>[] = [];
  const ctx = {
    state: 'running', currentTime: 11, sampleRate: 48000, resume: vi.fn(async () => {}), close: vi.fn(async () => {}),
    createGain: () => ({ ...node(), gain: control() }),
    createBufferSource() {
      const voice = source();
      voices.push(voice);
      return voice;
    }
  };
  const media = { currentTime: 1, duration: 120, loop: true, playbackRate: 1, play: vi.fn(async () => {}),
    pause: vi.fn(), load: vi.fn() };
  const sound = { ...node(), pitch: control(), pitchSemitones: control(0), playbackRate: control() };
  const engine = new AudioEngine();
  engines.push(engine);
  audioTimeline.bindContext(ctx);
  Object.assign(engine, { ctx, mediaElement: media, mediaSource: node(), gainNode: node(), soundTouchNode: sound,
    soundTouchReady: true, decodedSong: { duration: 120 }, _usingUploadedTrack: true,
    _loadedUploadName: 'song.wav', ensureContext: vi.fn(async () => {}) });
  return { engine, voices, media, sound, ctx };
}

test('the first transposition keeps the song clock and hands off without a media seek or a restart', async () => {
  const { engine, voices, media, sound, ctx } = fixture();
  await engine.start();
  expect(voices).toHaveLength(1);
  ctx.currentTime += 3;
  audioTimeline.publishFrame();
  const before = engine.getState().time;
  engine.nudgeKey(1);
  expect(media.currentTime).toBe(1);
  expect(voices).toHaveLength(2);
  expect(voices[1].connect).toHaveBeenCalledWith(sound);
  expect(voices[1].start.mock.calls[0][1]).toBeCloseTo(before + .026, 3);
  expect(voices[0].stop.mock.calls[0][0]).toBeGreaterThan(ctx.currentTime + .03);
  expect(engine.getState().time).toBe(before);
  engine.setPitch(1);
  engine.setTempo(1.1);
  expect(sound.pitch.value).toBeCloseTo(2 ** (1 / 12));
  expect(sound.pitchSemitones.value).toBe(1);
  expect(voices[1].playbackRate.value).toBe(1.1);
  expect(media.playbackRate).toBe(1.1);
  ctx.currentTime += 2;
  audioTimeline.publishFrame();
  expect(engine.getState().time).toBeCloseTo(before + 2.2);
  engine.nudgeKey(-1);
  engine.setPitch(0);
  engine.setTempo(1);
  expect(voices).toHaveLength(2);
  expect(media.play).toHaveBeenCalledTimes(1);
  expect(media.pause).not.toHaveBeenCalled();
  expect(media.currentTime).toBe(1);
  expect(engine.getState().playing).toBe(true);
});

test('a seek or stop during the short handoff silences both voices and a seek retains the live controls', async () => {
  const { engine, voices, media, sound, ctx } = fixture();
  await engine.start();
  ctx.currentTime += 1;
  engine.setTempo(.9);
  playbackWorkspace.set('timing');
  engine.seek(8);
  expect(voices).toHaveLength(3);
  expect(voices[0].disconnect).toHaveBeenCalled();
  expect(voices[1].disconnect).toHaveBeenCalled();
  expect(voices[2].connect).toHaveBeenCalledWith(sound);
  expect(voices[2].playbackRate.value).toBe(.9);
  expect(media.currentTime).toBe(8);
  engine.stop();
  expect(voices[2].disconnect).toHaveBeenCalled();
  expect(engine.getState().playing).toBe(false);
});

test('changing tabs and restoring tempo never replaces a running Timing media stream', async () => {
  const { engine, voices, media } = fixture();
  playbackWorkspace.set('timing');
  await engine.start();
  engine.setPitch(2);
  playbackWorkspace.set('perform');
  engine.setPitch(0);
  expect(voices).toHaveLength(0);
  expect(media.play).toHaveBeenCalledTimes(1);
  expect(engine.getState().playing).toBe(true);
});
