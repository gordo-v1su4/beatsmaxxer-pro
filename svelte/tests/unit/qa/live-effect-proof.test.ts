import { describe, expect, it } from 'vitest';
import { evaluateLiveEffectPasses, type LiveEffectPass } from '../../../scripts/live-effect-proof';

function capture(): LiveEffectPass[] {
  return ['dry', 'wet'].map(label => ({ label, rows: Array.from({ length: 31 }, (_, i) => ({
    playing: true, transport: i / 10, contextTime: 10 + i / 10,
    tempoRate: 1, pitchSemitones: 0, sourceKind: 'decoded-buffer', framePath: `${label}-${i}.png`,
    resident: { bankId: 2, ready: true, decodedFrames: 100, uploadedFrames: 100, htmlPaused: true },
    render: { effectModuleId: 'prism', sourceId: 'bottom-1', source: 'blob:original', hasVideo: 1,
      samplePath: 'resident-frame-bank', sourceFramePts: i / 24, mix: label === 'dry' ? 0 : 0.65, renderedThisFrame: true,
      rhythm: { playing: 1, beat: i / 5 } }
  })) }));
}

describe('live effect evidence', () => {
  it('matches genuine advancing dry/wet observations by exact source PTS', () => {
    const result = evaluateLiveEffectPasses(capture(), 'prism');
    expect(result.blockers).toEqual([]);
    expect(result.pairs).toHaveLength(31);
  });
  it.each(['paused', 'uniform', 'transport', 'context', 'tempo', 'pitch', 'upload', 'source', 'bank', 'missing', 'streaming', 'pts', 'beat', 'unsubmitted'])('rejects %s evidence', failure => {
    const passes = capture();
    for (const row of passes[1]!.rows) {
      if (failure === 'paused') row.playing = false;
      if (failure === 'uniform') row.render.rhythm.playing = 0;
      if (failure === 'transport') row.transport = 0;
      if (failure === 'context') row.contextTime = Number.NaN;
      if (failure === 'tempo') row.tempoRate = 0.9765625;
      if (failure === 'pitch') row.pitchSemitones = 1;
      if (failure === 'upload') row.resident.uploadedFrames++;
      if (failure === 'source') row.render.source = 'blob:other';
      if (failure === 'bank') row.resident.bankId++;
      if (failure === 'missing') row.render.hasVideo = 0;
      if (failure === 'streaming') row.render.samplePath = 'external-texture';
      if (failure === 'pts') row.render.sourceFramePts += 0.000001;
      if (failure === 'beat') row.render.rhythm.beat = 0;
      if (failure === 'unsubmitted') row.render.renderedThisFrame = false;
    }
    expect(evaluateLiveEffectPasses(passes, 'prism').blockers.length).toBeGreaterThan(0);
  });
  it.each([0,-1,1.5,Number.NaN,Number.POSITIVE_INFINITY,Number.MAX_SAFE_INTEGER+1])('rejects invalid resident bank/counter values %s', invalid => {
    for (const field of ['bankId','decodedFrames','uploadedFrames'] as const) {
      const passes = capture();
      for (const pass of passes) for (const row of pass.rows) row.resident[field] = invalid;
      expect(evaluateLiveEffectPasses(passes, 'prism').blockers.length).toBeGreaterThan(0);
    }
  });
});
