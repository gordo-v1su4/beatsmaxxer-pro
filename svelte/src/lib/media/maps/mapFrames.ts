import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';

import { maxSamples } from './mapData';

const MAP_FPS = 24;

/**
 * Worker-only preparation pass. Use the resident bank's WebCodecs sink and
 * presentation timestamps, without touching playback or its GPU resources.
 */
export async function sampleMapFrames(
  source: Blob,
  width: number,
  height: number,
  accept: (rgba: Uint8ClampedArray, seconds: number) => Promise<void>,
): Promise<{ duration: number }> {
  if (!(source instanceof Blob) || !source.size) {
    throw new Error('Map preparation needs a non-empty video file.');
  }
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Map dimensions must be positive whole numbers.');
  }
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    throw new Error('Map preparation requires WebCodecs video decoding and OffscreenCanvas.');
  }

  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not create the map sampling canvas.');
  context.globalCompositeOperation = 'copy';
  context.imageSmoothingQuality = 'medium';

  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(source) });
  try {
    const track = await input.getPrimaryVideoTrack().catch((cause: unknown) => {
      throw new Error('Cannot read this clip for map preparation. Try an MP4 or WebM file.', { cause });
    });
    if (!track) throw new Error('The selected clip has no video track for map preparation.');
    if (!(await track.canDecode())) {
      throw new Error('This browser cannot decode the clip for maps. Try H.264 MP4 or VP9 WebM.');
    }
    const [trackEnd, resolution] = await Promise.all([track.computeDuration(), track.getTimeResolution()]);
    if (!Number.isFinite(trackEnd) || trackEnd <= 0) throw new Error('The clip has no finite video duration.');

    // One sample per absolute time bin. Allow a container tick for rounded PTS
    // (notably millisecond WebM), but always report the actual displayed PTS.
    const tolerance = Math.min(0.001, Math.max(0.000001, 1 / resolution));
    let firstPts: number | undefined;
    let lastPts = -Infinity;
    let lastDuration = 0;
    let lastBin = -1;
    const samples = new VideoSampleSink(track).samples();
    try {
      while (true) {
        const result = await samples.next();
        if (result.done) break;
        const sample = result.value;
        let pixels: Uint8ClampedArray;
        let seconds: number;
        try {
          if (!Number.isFinite(sample.timestamp) || sample.timestamp < lastPts) {
            throw new Error('Invalid presentation timestamps in the video track.');
          }
          if (firstPts === undefined) {
            firstPts = sample.timestamp;
            if ((trackEnd - firstPts - tolerance) * MAP_FPS > maxSamples) {
              throw new Error('Choose a clip under two minutes for this pass.');
            }
          }
          lastPts = sample.timestamp;
          lastDuration = sample.duration;
          seconds = lastPts - firstPts;
          const bin = Math.floor((seconds + tolerance) * MAP_FPS);
          if (bin === lastBin) continue;
          lastBin = bin;
          const frame = sample.toVideoFrame();
          try {
            context.drawImage(frame, 0, 0, width, height);
          } finally {
            frame.close();
          }
          pixels = context.getImageData(0, 0, width, height).data;
        } finally {
          sample.close();
        }
        // The sink bounds WebCodecs prefetch. Hold no decoded frame across
        // inference, and never request another sample while accept is pending.
        await accept(pixels, seconds);
      }
    } finally {
      // Reclaim prefetched frames on normal exhaustion and failed next() too.
      await samples.return(undefined);
    }

    if (firstPts === undefined) throw new Error('No decodable video frames for map preparation.');
    if (!(lastDuration > 0)) {
      const stats = await track.computePacketStats();
      lastDuration = 1 / Math.max(1, stats.averagePacketRate);
    }
    // Match ResidentFrameBank even when the final PTS falls between map samples.
    const duration = Math.max(trackEnd, lastPts + lastDuration) - firstPts;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid map timeline duration.');
    return { duration };
  } finally {
    input.dispose();
    canvas.width = canvas.height = 0;
  }
}
