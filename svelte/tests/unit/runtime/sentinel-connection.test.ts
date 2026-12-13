import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioTimeline } from '$lib/transport/AudioTimeline';
import { timingInput } from '$lib/stores/timingSignals';
import { midiChannels } from '$lib/stores/midiChannels';
import { isTauriRuntime } from '$lib/platform/runtime';
import { tauriInvoke } from '$lib/platform/tauriInvoke';
import {
  enableSentinel, monitorSentinel, sentinelChannels, sentinelInputs,
  sentinelOutput, sentinelStatus, sentinelTargets,
} from '$lib/connections/sentinel';

vi.mock('$lib/platform/runtime', () => ({ isTauriRuntime: vi.fn() }));
vi.mock('$lib/platform/tauriInvoke', () => ({ tauriInvoke: vi.fn() }));
vi.mock('$lib/stores/timingSignals', async () => ({
  timingInput: (await import('svelte/store')).writable(null),
}));
vi.mock('$lib/stores/midiChannels', async () => ({
  midiChannels: (await import('svelte/store')).writable([]),
}));
vi.mock('$lib/audio', () => ({
  audioEngine: {
    getUploadedTrackLoadGeneration: () => 7,
    getState: () => ({ bpm: 131, amplitude: 0.5 }),
  },
}));

const clock = { currentTime: 0, sampleRate: 48000 };
let stop: (() => void) | undefined;

beforeEach(() => {
  vi.stubEnv('BMX_DESKTOP_SENTINEL', '1');
  vi.mocked(isTauriRuntime).mockReturnValue(true);
  vi.mocked(tauriInvoke).mockResolvedValue(undefined);
  clock.currentTime = 0;
  audioTimeline.bindContext(clock);
  audioTimeline.configureSource({ durationSeconds: 12 });
  audioTimeline.play(0);
  audioTimeline.publishFrame();
  timingInput.set({
    generation: 7, name: 'song', beats: [], duration: 12, bpm: 131, features: {},
    midi: [{ name: 'Drums', events: [{ time: 1, strength: 0.85 }] }],
  });
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  enableSentinel(false);
  await Promise.resolve();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Sentinel MIDI monitor and desktop OSC', () => {
  it('previews real MIDI in a browser, releases the timeline on close and never sends', () => {
    vi.mocked(isTauriRuntime).mockReturnValue(false);
    stop = monitorSentinel();
    enableSentinel(true);
    expect(get(sentinelInputs)).toEqual(['Drums', '', '', '', '', '']);
    expect(get(sentinelTargets)[0]).toBe(1);
    clock.currentTime = 1.01;
    audioTimeline.publishFrame();
    expect(get(sentinelStatus).counts[0]).toBe(1);
    expect(get(sentinelStatus).levels[0]).toBeCloseTo(0.85);
    expect(get(sentinelOutput)).toBe('off');
    stop();
    stop = undefined;
    clock.currentTime = 2;
    audioTimeline.publishFrame();
    expect(get(sentinelStatus).position).toBeCloseTo(1.01);
    expect(tauriInvoke).not.toHaveBeenCalled();
  });

  it('blocks the sender on web builds even when a desktop bridge is present', () => {
    vi.stubEnv('BMX_DESKTOP_SENTINEL', '');
    enableSentinel(true);
    audioTimeline.publishFrame();
    expect(get(sentinelOutput)).toBe('off');
    expect(tauriInvoke).not.toHaveBeenCalled();
  });

  it('falls back to global MIDI when Timing belongs to a different song', () => {
    midiChannels.set([{
      id: 'midi-1', name: 'Keys', onsets: [1.5], noteCount: 1, firstOnset: 1.5,
      duration: 2, color: '#fff',
    }]);
    stop = monitorSentinel();
    expect(get(sentinelChannels)[0].name).toBe('Drums');
    timingInput.update(input => input && { ...input, generation: 6 });
    expect(get(sentinelChannels)).toEqual([{ name: 'Keys', events: [{ time: 1.5, strength: 1 }] }]);
    expect(get(sentinelInputs)[0]).toBe('Drums');
    midiChannels.set([]);
  });

  it('requires explicit connect, preserves the OSC payload while closed and sends a final stop', async () => {
    stop = monitorSentinel();
    expect(tauriInvoke).not.toHaveBeenCalled();
    enableSentinel(true);
    await Promise.resolve();
    expect(get(sentinelOutput)).toBe('sending');
    stop();
    stop = undefined;
    clock.currentTime = 1.01;
    audioTimeline.publishFrame();
    await Promise.resolve();
    const packets = vi.mocked(tauriInvoke).mock.calls;
    expect(packets).toHaveLength(2);
    const packet = (index: number) => (packets[index][1] as { values: number[] }).values;
    expect(packets[1][0]).toBe('sentinel_send');
    expect(packet(1)).toHaveLength(24);
    expect(packet(1)[4]).toBe(131);
    expect(packet(1).slice(6, 12)).toEqual([1, 0.5, 1, 1, 0, 0.85]);
    enableSentinel(false);
    await Promise.resolve();
    expect(packet(2)[6]).toBe(0);
    expect(get(sentinelOutput)).toBe('off');
    audioTimeline.publishFrame();
    expect(packets).toHaveLength(3);
  });

  it('stops sending after a bridge failure, keeps preview working and allows a retry', async () => {
    vi.mocked(tauriInvoke).mockRejectedValueOnce(new Error('Bridge unavailable'));
    stop = monitorSentinel();
    enableSentinel(true);
    await Promise.resolve();
    expect(get(sentinelOutput)).toBe('error');
    expect(get(sentinelStatus).message).toContain('Bridge unavailable');
    clock.currentTime = 1.1;
    audioTimeline.publishFrame();
    expect(get(sentinelStatus).counts[0]).toBe(1);
    expect(tauriInvoke).toHaveBeenCalledTimes(1);
    enableSentinel(true);
    await Promise.resolve();
    expect(get(sentinelOutput)).toBe('sending');
  });

  it('reuses one live sender across menu toggles without replaying preview hits', async () => {
    stop = monitorSentinel();
    clock.currentTime = 1.05;
    audioTimeline.publishFrame();
    expect(get(sentinelStatus).counts[0]).toBe(1);
    enableSentinel(true);
    await Promise.resolve();
    const packets = vi.mocked(tauriInvoke).mock.calls;
    const values = (index: number) => (packets[index][1] as { values: number[] }).values;
    expect(values(0)[11]).toBe(0);
    const count = values(0)[9];
    stop();
    stop = monitorSentinel();
    enableSentinel(true);
    expect(packets).toHaveLength(1);
    clock.currentTime = 1.15;
    audioTimeline.publishFrame();
    await Promise.resolve();
    expect(packets).toHaveLength(2);
    expect(values(1)[9]).toBe(count);
  });

  it('recovers legacy blank routes, then restores explicit choices without enabling OSC', async () => {
    const song = get(timingInput);
    let saved = JSON.stringify({ inputs: Array(6).fill(''), settings: { threshold: 0.35 } });
    const storage = {
      getItem: vi.fn(() => saved),
      setItem: vi.fn((_key: string, value: string) => { saved = value; }),
    };
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', storage);
    try {
      vi.resetModules();
      const first = await import('$lib/connections/sentinel');
      const { timingInput: input } = await import('$lib/stores/timingSignals');
      input.set(null);
      const close = first.monitorSentinel();
      expect(storage.setItem).not.toHaveBeenCalled();
      input.set(song);
      expect(get(first.sentinelInputs)[0]).toBe('Drums');
      first.sentinelTargets.set([3, 0, 0, 0, 0, 0]);
      close();

      vi.resetModules();
      const reopened = await import('$lib/connections/sentinel');
      const stopPreview = reopened.monitorSentinel();
      expect(get(reopened.sentinelTargets)[0]).toBe(3);
      expect(get(reopened.sentinelSettings).threshold).toBe(0.35);
      expect(get(reopened.sentinelOutput)).toBe('off');
      expect(tauriInvoke).not.toHaveBeenCalled();
      stopPreview();
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
