import { derived, get, writable } from 'svelte/store';
import { audioTimeline, type TimelineFrame } from '$lib/transport/AudioTimeline';
import { audioEngine } from '$lib/audio';
import { timingInput } from '$lib/stores/timingSignals';
import { midiChannels } from '$lib/stores/midiChannels';
import { tauriInvoke } from '$lib/platform/tauriInvoke';
import { isTauriRuntime } from '$lib/platform/runtime';
import type { TimingChannel } from '$lib/runtime/timing/triggers';
import { defaultLightTarget, LIGHT_TARGETS, LightEventCursor, lightEvents } from './sentinelEvents';

export const sentinelChannels = writable<TimingChannel[]>([]);
type Preferences = {
  configured: boolean;
  inputs: string[];
  targets: number[];
  settings: { threshold: number; gapMs: number; decayMs: number };
};
const preferenceKey = 'beatsmaxxer.sentinel.inputs.v1';
let saved: Partial<Preferences> = {};
if (typeof window !== 'undefined')
  try {
    saved = JSON.parse(localStorage.getItem(preferenceKey) ?? '{}') ?? {};
  } catch {
    /* Use defaults for invalid saved preferences. */
  }
const six = <T>(items: T[] | undefined, fallback: T) =>
  Array.from({ length: 6 }, (_, i) => items?.[i] ?? fallback);
const inputs = six(saved.inputs, '').map(name => typeof name === 'string' ? name : '');
export const sentinelInputs = writable(inputs);
export const sentinelTargets = writable(six(saved.targets, 0).map(target =>
  Number.isInteger(target) && LIGHT_TARGETS[target] ? target : 0));
function setting(value: number | undefined, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;
}
export const sentinelSettings = writable({
  threshold: setting(saved.settings?.threshold, 0, 1, 0.2),
  gapMs: setting(saved.settings?.gapMs, 20, 1000, 90),
  decayMs: setting(saved.settings?.decayMs, 30, 2000, 220),
});
let inputsConfigured = saved.configured ?? inputs.some(Boolean);
let initializing = true;
function savePreferences() {
  if (!initializing && typeof window !== 'undefined')
    try {
      localStorage.setItem(
        preferenceKey,
        JSON.stringify({
          configured: inputsConfigured,
          inputs: get(sentinelInputs),
          targets: get(sentinelTargets),
          settings: get(sentinelSettings),
        }),
      );
    } catch {
      /* Playback remains available if storage is full. */
    }
}
sentinelInputs.subscribe(savePreferences);
sentinelTargets.subscribe(savePreferences);
sentinelSettings.subscribe(savePreferences);
initializing = false;

export function canSendSentinel() {
  return Boolean(import.meta.env.BMX_DESKTOP_SENTINEL && isTauriRuntime());
}

export const sentinelStatus = writable({
  enabled: false,
  packets: 0,
  counts: [] as number[],
  levels: [] as number[],
  bpm: 0,
  position: 0,
  message: 'OFF',
  error: false,
});
export type SentinelOutput = 'off' | 'starting' | 'sending' | 'error';
export const sentinelOutput = derived(sentinelStatus, (status): SentinelOutput =>
  status.error ? 'error' : !status.enabled ? 'off' : status.packets ? 'sending' : 'starting');
let monitoring = false;
let stop: (() => void) | null = null;
let models: LightEventCursor[] = [];
let cachedChannels: TimingChannel[] = [];
let cachedInputs: string[] = [];
let cachedTargets: number[] = [];
const groupCounts = [0, 0, 0, 0, 0];
let previousCounts: number[] = [];
const session = 1 + Math.floor(Math.random() * 8000000);
let sequence = 0;
let sourceGeneration = -1;
let inflight = false;
let pending: number[] | null = null;
let lastPreviewPosition = -Infinity;
let lastPreviewGeneration = -1;

export function mapSentinelInputs() {
  const channels = get(sentinelChannels);
  if (!channels.length) return;
  inputsConfigured = true;
  const selected = six(channels.map(channel => channel.name), '');
  sentinelInputs.set(selected);
  sentinelTargets.set(selected.map(defaultLightTarget));
}

function refreshChannels() {
  const input = get(timingInput);
  sourceGeneration = audioEngine.getUploadedTrackLoadGeneration();
  const valid = input?.generation === sourceGeneration;
  const channels =
    valid && input.midi.length
      ? input.midi
      : get(midiChannels).map((c) => ({
          name: c.name,
          events:
            c.notes?.map((n) => ({ time: n.time, strength: n.velocity / 127 })) ??
            c.onsets.map((time) => ({ time, strength: 1 })),
        }));
  sentinelChannels.set(channels);
  if (!inputsConfigured) mapSentinelInputs();
}

async function sendLatest(values: number[]) {
  if (!import.meta.env.BMX_DESKTOP_SENTINEL || !isTauriRuntime()) return;
  pending = values;
  if (inflight) return;
  inflight = true;
  try {
    while (pending) {
      const next = pending;
      pending = null;
      await tauriInvoke('sentinel_send', { values: next });
      sentinelStatus.update((s) => ({
        ...s,
        packets: s.packets + 1,
        message: s.enabled ? 'SENDING · receiver status is shown in Sentinel' : 'OFF',
      }));
    }
  } catch (error) {
    pending = null;
    sentinelStatus.update((s) => ({ ...s, enabled: false, error: true, message: String(error) }));
    syncTimeline();
  } finally {
    inflight = false;
  }
}

function sampleFrame(frame: TimelineFrame) {
  if (sourceGeneration !== audioEngine.getUploadedTrackLoadGeneration()) {
    refreshChannels();
    models = [];
  }
  const available = get(sentinelChannels),
    inputs = get(sentinelInputs),
    targets = get(sentinelTargets),
    settings = get(sentinelSettings);
  if (
    models.length !== inputs.length ||
    available !== cachedChannels ||
    inputs !== cachedInputs ||
    targets !== cachedTargets
  ) {
    cachedChannels = available;
    cachedInputs = inputs;
    cachedTargets = targets;
    models = inputs.map(name => {
      const source = available.find(channel => channel.name === name);
      return new LightEventCursor(lightEvents(source?.events ?? []));
    });
    previousCounts = models.map(() => 0);
    lastPreviewPosition = -Infinity;
  }
  const wall = performance.now() / 1000;
  models.forEach((model) =>
    model.sample(
      frame.positionSeconds,
      frame.generation,
      frame.playing,
      wall,
      settings.threshold,
      settings.gapMs / 1000,
      settings.decayMs / 1000,
    ),
  );
  const state = audioEngine.getState();
  const bpm = Math.max(20, Math.min(300, state.bpm));
  // Sample every transport frame for hit timing. Publish only visible meter changes.
  if (monitoring && (lastPreviewGeneration !== frame.generation ||
    Math.abs(frame.positionSeconds - lastPreviewPosition) >= 1 / 30)) {
    lastPreviewPosition = frame.positionSeconds;
    lastPreviewGeneration = frame.generation;
    sentinelStatus.update((s) => ({
      ...s,
      counts: models.map((m) => m.count),
      levels: models.map((m) => m.envelope * (1 - m.phase)),
      bpm,
      position: frame.positionSeconds,
    }));
  }
  if (get(sentinelStatus).enabled) void sendLatest(framePacket(frame, bpm, state.amplitude));
}

function framePacket(frame: TimelineFrame, bpm: number, amplitude: number): number[] {
  const targets = get(sentinelTargets);
  const energy = frame.playing ? Math.min(1, Math.max(0, amplitude)) : 0;
  const values = [
    session,
    ++sequence,
    frame.generation,
    frame.positionSeconds,
    bpm,
    frame.beatPosition,
    frame.playing ? 1 : 0,
    energy,
    frame.playbackRate,
  ];
  for (let group = 1; group <= 5; group++) {
    let phase = 1,
      envelope = 0;
    models.forEach((model, index) => {
      if (targets[index] !== group) return;
      groupCounts[group - 1] += Math.max(0, model.count - (previousCounts[index] ?? 0));
      if (frame.playing && model.envelope * (1 - model.phase) > envelope) {
        envelope = model.envelope * (1 - model.phase);
        phase = model.phase;
      }
    });
    values.push(groupCounts[group - 1], phase, envelope);
  }
  previousCounts = models.map((model) => model.count);
  return values;
}

// The panel and the sender share one cursor per lane and one transport subscription.
function syncTimeline() {
  if (!monitoring && !get(sentinelStatus).enabled) {
    stop?.();
    stop = null;
    models = [];
    cachedChannels = [];
    sentinelChannels.set([]);
    return;
  }
  if (stop) return;
  const stopInputs = derived([timingInput, midiChannels], sources => sources).subscribe(refreshChannels);
  const stopTimeline = audioTimeline.subscribe(sampleFrame, 100);
  stop = () => {
    stopInputs();
    stopTimeline();
  };
}

export function monitorSentinel() {
  monitoring = true;
  lastPreviewPosition = -Infinity;
  syncTimeline();
  const frame = audioTimeline.getLastFrame();
  if (frame && !get(sentinelStatus).enabled) sampleFrame(frame);
  return () => {
    monitoring = false;
    syncTimeline();
  };
}

export function enableSentinel(enabled: boolean) {
  if (get(sentinelStatus).enabled === enabled || (enabled && !canSendSentinel())) return;
  sentinelStatus.update((s) => ({
    ...s, enabled, packets: enabled ? 0 : s.packets, error: false, message: enabled ? 'STARTING' : 'OFF',
  }));
  const frame = audioTimeline.getLastFrame();
  if (enabled) {
    // Never replay hits that occurred while previewing before Connect.
    models = [];
    syncTimeline();
    if (frame) sampleFrame(frame);
  } else {
    if (frame) {
      const bpm = Math.max(20, Math.min(300, audioEngine.getState().bpm));
      void sendLatest(framePacket({ ...frame, playing: false }, bpm, 0));
    }
    syncTimeline();
  }
}
