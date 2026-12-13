import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleMapFrames } from '$lib/media/maps/mapFrames';

const media = vi.hoisted(() => ({
  timestamps: [] as number[], trackEnd: 0, frameDuration: 0, resolution: 90000,
  missing: false, decodable: true, failAt: -1,
  openSamples: 0, openFrames: 0, pulled: 0, drawn: -1,
  source: vi.fn(), dispose: vi.fn(), returned: vi.fn(), stats: vi.fn(),
  closeFrame: vi.fn(), closeSample: vi.fn(), draw: vi.fn(),
}));

vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  BlobSource: class { constructor(blob: Blob) { media.source(blob); } },
  Input: class {
    dispose = media.dispose;
    async getPrimaryVideoTrack() {
      if (media.missing) return null;
      return {
        canDecode: async () => media.decodable,
        computeDuration: async () => media.trackEnd,
        getTimeResolution: async () => media.resolution,
        computePacketStats: media.stats,
      };
    }
  },
  VideoSampleSink: class {
    samples() {
      return {
        async next() {
          const index = media.pulled;
          if (index === media.failAt) throw new Error('Decoder failure');
          if (index >= media.timestamps.length) return { done: true };
          media.pulled++;
          media.openSamples++;
          return { done: false, value: {
            timestamp: media.timestamps[index], duration: media.frameDuration,
            close() { media.openSamples--; media.closeSample(index); },
            toVideoFrame() {
              media.openFrames++;
              return { index, close() { media.openFrames--; media.closeFrame(index); } };
            },
          } };
        },
        return: media.returned,
      };
    }
  },
}));

function clip(fps: number, count: number, start: number) {
  media.frameDuration = 1 / fps;
  media.trackEnd = start + count / fps;
  media.timestamps = Array.from({ length: count }, (_, i) => start + i / fps);
}

const source = new Blob(['local clip'], { type: 'video/mp4' });
const accept = async () => {};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(media, {
    resolution: 90000, missing: false, decodable: true, failAt: -1,
    openSamples: 0, openFrames: 0, pulled: 0, drawn: -1,
  });
  clip(96, 96, 0.375);
  vi.stubGlobal('VideoDecoder', class {});
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      return {
        drawImage(frame: { index: number }, ...args: number[]) {
          media.drawn = frame.index;
          media.draw(...args);
        },
        getImageData(_x: number, _y: number, width: number, height: number) {
          return { data: new Uint8ClampedArray(width * height * 4).fill(media.drawn) };
        },
      };
    }
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  expect(media.openSamples).toBe(0);
  expect(media.openFrames).toBe(0);
});

describe('worker map-frame sampling', () => {
  it.each([24, 96])('matches the original displayed PTS on %i fps sources', async (fps) => {
    clip(fps, fps, 0.375);
    const times: number[] = [];
    const result = await sampleMapFrames(source, 6, 4, async (rgba, seconds) => {
      expect(rgba).toHaveLength(6 * 4 * 4);
      expect(rgba[0]).toBe(times.length * (fps / 24));
      expect(seconds).toBeCloseTo(times.length / 24, 9);
      times.push(seconds);
    });
    expect(times).toHaveLength(24);
    expect(result.duration).toBeCloseTo(1);
    expect(media.source).toHaveBeenCalledWith(source);
    expect(media.draw).toHaveBeenCalledWith(0, 0, 6, 4);
    expect(media.closeFrame).toHaveBeenCalledTimes(24);
    expect(media.closeSample).toHaveBeenCalledTimes(fps);
    expect(media.stats).not.toHaveBeenCalled();
    expect(media.returned).toHaveBeenCalledOnce();
    expect(media.dispose).toHaveBeenCalledOnce();
  });

  it('rejects very long tracks before drawing or running inference', async () => {
    clip(24, 2, 10);
    media.trackEnd = 131;
    const accept = vi.fn();
    await expect(sampleMapFrames(source, 6, 4, accept)).rejects.toThrow(/two minutes/);
    expect(accept).not.toHaveBeenCalled();
    expect(media.draw).not.toHaveBeenCalled();
    expect(media.closeSample).toHaveBeenCalledTimes(1);
    expect(media.dispose).toHaveBeenCalledOnce();
  });

  it('retains the displayed WebM timestamps despite millisecond rounding', async () => {
    const webm = new Blob(['webm'], { type: 'video/webm' });
    clip(24, 48, 0);
    media.resolution = 1000;
    media.timestamps = media.timestamps.map(time => Math.round(time * 1000) / 1000);
    const times: number[] = [];
    await sampleMapFrames(webm, 2, 2, async (_rgba, seconds) => { times.push(seconds); });
    expect(times).toEqual(media.timestamps);
    expect(media.source).toHaveBeenCalledWith(webm);
  });

  it('uses absolute bins for variable-rate clips and includes the unsampled tail in duration', async () => {
    media.timestamps = [2, 2.01, 2.047, 2.085, 2.09, 2.5, 2.51];
    media.trackEnd = 2.51;
    media.frameDuration = 0;
    media.stats.mockResolvedValueOnce({ averagePacketRate: 50 });
    const indexes: number[] = [];
    const result = await sampleMapFrames(source, 2, 2, async (rgba, seconds) => {
      indexes.push(rgba[0]);
      expect(seconds).toBeCloseTo(media.timestamps[rgba[0]] - 2, 9);
    });
    expect(indexes).toEqual([0, 2, 3, 5]);
    expect(result.duration).toBeCloseTo(0.53);
  });

  it('holds zero frames and stops pulling while asynchronous inference runs', async () => {
    let release!: () => void;
    let started!: () => void;
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { started = resolve; });
    let active = 0;
    const job = sampleMapFrames(source, 4, 4, async () => {
      expect(++active).toBe(1);
      expect(media.openFrames).toBe(0);
      expect(media.openSamples).toBe(0);
      started();
      await blocked;
      active--;
    });
    await ready;
    expect(media.pulled).toBe(1);
    release();
    await job;
    expect(active).toBe(0);
  });

  it.each(['draw', 'accept', 'decode'])('releases all decoder resources on %s failure', async (step) => {
    if (step === 'draw') media.draw.mockImplementationOnce(() => { throw new Error('Canvas failure'); });
    if (step === 'decode') media.failAt = 2;
    const job = sampleMapFrames(source, 2, 2, async () => {
      if (step === 'accept') throw new Error('Inference failure');
    });
    await expect(job).rejects.toThrow('failure');
    expect(media.returned).toHaveBeenCalledOnce();
    expect(media.dispose).toHaveBeenCalledOnce();
    expect(media.closeSample).toHaveBeenCalledTimes(media.pulled);
    expect(media.closeFrame).toHaveBeenCalledOnce();
  });

  it('rejects unavailable decoding, empty media and unsupported tracks before inference', async () => {
    const callback = vi.fn(accept);
    await expect(sampleMapFrames(new Blob(), 2, 2, callback)).rejects.toThrow('non-empty');
    await expect(sampleMapFrames(source, 0, 2, callback)).rejects.toThrow('dimensions');
    media.missing = true;
    await expect(sampleMapFrames(source, 2, 2, callback)).rejects.toThrow('no video track');
    media.missing = false;
    media.decodable = false;
    await expect(sampleMapFrames(source, 2, 2, callback)).rejects.toThrow('cannot decode');
    media.decodable = true;
    media.timestamps = [];
    await expect(sampleMapFrames(source, 2, 2, callback)).rejects.toThrow('No decodable');
    vi.stubGlobal('VideoDecoder', undefined);
    await expect(sampleMapFrames(source, 2, 2, callback)).rejects.toThrow('WebCodecs');
    expect(media.dispose).toHaveBeenCalledTimes(3);
    expect(callback).not.toHaveBeenCalled();
  });
});
