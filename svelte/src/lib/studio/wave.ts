import { writable } from 'svelte/store';
import type { TimelineViewport } from '$lib/arrangement/timelineScale';

const PEAKS_HZ = 100;
export const waveform = writable<number[]>([]);

// Use the already decoded song. Read each channel once at load, keeping one
// absolute peak per 10 ms so isolated transients survive a full-song view.
export function audioPeaks(audio: AudioBuffer) {
  const samplesPerBin = audio.sampleRate / PEAKS_HZ;
  const peaks = new Array<number>(Math.ceil(audio.length / samplesPerBin)).fill(0);
  let max = 0;
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    let start = 0;
    for (let bin = 0; bin < peaks.length; bin++) {
      const end = Math.min(data.length, Math.ceil((bin + 1) * samplesPerBin));
      let peak = peaks[bin];
      for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(data[i]));
      peaks[bin] = peak;
      max = Math.max(max, peak);
      start = end;
    }
  }
  if (max > 1e-4) for (let i = 0; i < peaks.length; i++) peaks[i] /= max;
  return peaks;
}

export function summarizeWaveform(audio: AudioBuffer) {
  waveform.set(audioPeaks(audio));
}

// Creative Studio Pro Sound uses the tallest peak in each display column
// and lifts the quieter contours without clipping the loudest ones.
export function waveColumns(peaks: readonly number[], start: number, end: number, width: number) {
  const first = start * PEAKS_HZ;
  const step = (end - start) * PEAKS_HZ / Math.max(1, width);
  return Array.from({ length: width }, (_, x) => {
    const from = Math.max(0, Math.floor(first + x * step + 1e-8));
    const to = Math.min(peaks.length, Math.ceil(first + (x + 1) * step - 1e-8));
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
    return peak ** 0.72;
  });
}

export function panWindow(view: TimelineViewport, duration: number, delta: number): TimelineViewport {
  const span = Math.min(duration, view.endSeconds - view.startSeconds);
  const startSeconds = Math.max(0, Math.min(duration - span, view.startSeconds + delta));
  return { startSeconds, endSeconds: startSeconds + span };
}
