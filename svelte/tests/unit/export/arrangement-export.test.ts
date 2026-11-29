import { describe, expect, test } from 'vitest';
import { exportFileName, pickRecorderMime, resolveExportRange } from '$lib/export/arrangementExport';

describe('arrangement export helpers', () => {
  test('prefers MP4 capture while allowing internal formats for MP4 conversion', () => {
    expect(pickRecorderMime(() => true)).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(pickRecorderMime((m) => m === 'video/webm')).toBe('video/webm');
    expect(pickRecorderMime((m) => m.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(pickRecorderMime(() => false)).toBeNull();
  });

  test('song range is the whole track; loop range needs a real loop', () => {
    expect(resolveExportRange('song', 180, null)).toEqual({ startSeconds: 0, endSeconds: 180 });
    expect(resolveExportRange('song', 0, null)).toBeNull();
    expect(resolveExportRange('loop', 180, { startSeconds: 30, endSeconds: 60 })).toEqual({ startSeconds: 30, endSeconds: 60 });
    expect(resolveExportRange('loop', 180, null)).toBeNull();
    expect(resolveExportRange('loop', 50, { startSeconds: 30, endSeconds: 60 })).toEqual({ startSeconds: 30, endSeconds: 50 });
  });

  test('user video file names always identify MP4 output', () => {
    const at = new Date('2026-10-05T23:10:00Z');
    expect(exportFileName(at)).toBe('beatsmaxxer-2026-10-05-23-10-00.mp4');
  });

  test('rejects stale or non-finite loops instead of exporting an empty range', () => {
    expect(resolveExportRange('loop', 50, { startSeconds: 60, endSeconds: 80 })).toBeNull();
    expect(resolveExportRange('loop', 0, { startSeconds: 0, endSeconds: 10 })).toBeNull();
    expect(resolveExportRange('song', Infinity, null)).toBeNull();
    expect(resolveExportRange('loop', 50, { startSeconds: NaN, endSeconds: 20 })).toBeNull();
    expect(resolveExportRange('loop', 50, { startSeconds: -2, endSeconds: 10 })).toEqual({ startSeconds: 0, endSeconds: 10 });
  });
});
