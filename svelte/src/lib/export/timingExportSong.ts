import type { AudioEngine } from '$lib/audio/AudioEngine';

type ExportSong = NonNullable<ReturnType<AudioEngine['getTimingExportSong']>>;

/** Render from the requested song position on the same clock as the native video. */
export async function renderTimingExportSong(
  song: ExportSong, start: number, end: number, signal: AbortSignal,
): Promise<AudioBuffer | undefined> {
  try {
    signal.throwIfAborted();
    const length = Math.max(1, Math.round((end - start) / song.rate * song.sampleRate));
    const context = new OfflineAudioContext(2, length, song.sampleRate);
    const response = await fetch(song.url, { signal });
    if (!response.ok) return;
    const audio = await context.decodeAudioData(await response.arrayBuffer());
    signal.throwIfAborted();

    const source = context.createBufferSource();
    source.buffer = audio;
    source.playbackRate.value = song.rate;
    const gain = context.createGain();
    gain.gain.value = song.volume;
    source.connect(gain).connect(context.destination);
    source.start(0, start, end - start);
    const rendered = await context.startRendering();
    signal.throwIfAborted();
    if (Math.abs(song.pitchCorrection - 1) < 1e-6) return rendered;

    const [{ SoundTouch, registerInterpolationStrategy }, { registerLanczosStrategy }] = await Promise.all([
      import('@soundtouchjs/core'), import('@soundtouchjs/interpolation-strategy-lanczos'),
    ]);
    registerLanczosStrategy({ registerInterpolationStrategy });
    const processor = new SoundTouch({ sampleRate: song.sampleRate, interpolationStrategy: 'lanczos' });
    processor.pitch = song.pitchCorrection;
    const result = context.createBuffer(2, length, song.sampleRate);
    const left = rendered.getChannelData(0), right = rendered.getChannelData(1);
    const outLeft = result.getChannelData(0), outRight = result.getChannelData(1);
    const block = new Float32Array(256);
    const extracted = new Float32Array(block.length);
    let written = 0;
    for (let input = 0; written < length; input += block.length / 2) {
      signal.throwIfAborted();
      if (input >= length + song.sampleRate * 2) return;
      for (let i = 0; i < block.length / 2; i++) {
        block[i * 2] = left[input + i] ?? 0;
        block[i * 2 + 1] = right[input + i] ?? 0;
      }
      processor.inputBuffer.putSamples(block);
      processor.process();
      // The realtime worklet fills underruns with zeros. Offline we can wait for
      // actual DSP output and flush with silence beyond the selected song range.
      while (processor.outputBuffer.frameCount && written < length) {
        const count = Math.min(processor.outputBuffer.frameCount, extracted.length / 2, length - written);
        processor.outputBuffer.extract(extracted, 0, count);
        processor.outputBuffer.receive(count);
        for (let i = 0; i < count; i++, written++) {
          outLeft[written] = extracted[i * 2];
          outRight[written] = extracted[i * 2 + 1];
        }
      }
    }
    return result;
  } catch {
    signal.throwIfAborted();
    // Keep the recorder path for sources the offline decoder cannot open.
  }
}
