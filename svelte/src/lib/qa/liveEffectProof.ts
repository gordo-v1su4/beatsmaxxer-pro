/** Actual playback observations, never a request to override playing uniforms. */
export interface LiveEffectRow {
  playing: boolean;
  transport: number;
  contextTime: number;
  tempoRate: number;
  pitchSemitones: number;
  sourceKind: string;
  framePath?: string;
  resident: { bankId: number; ready: boolean; decodedFrames: number; uploadedFrames: number; htmlPaused: boolean };
  render: {
    effectModuleId: string; sourceId: string; source: string; hasVideo: number;
    samplePath: string; sourceFramePts: number; mix: number; renderedThisFrame: boolean;
    rhythm: { playing: number; beat: number };
  };
}

export interface LiveEffectPass { label: string; rows: LiveEffectRow[] }

/** This proves a bounded live comparison, not scanout cadence or human acceptance. */
export function evaluateLiveEffectPasses(passes: LiveEffectPass[], moduleId: string) {
  const blockers: string[] = [];
  const pairs: Array<{ before: string; after: string; sourcePts: number }> = [];
  if (passes.length !== 2 || passes[0]?.label !== 'dry' || passes[1]?.label !== 'wet') {
    return { blockers: ['live effect requires exactly dry and wet passes'], pairs };
  }
  let sourceIdentity: string | undefined;
  const frames: Array<Map<number, LiveEffectRow>> = [];
  for (const pass of passes) {
    const rows = pass.rows.filter(row => row.playing);
    const first = rows[0], last = rows.at(-1);
    if (rows.length < 30 || !first || !last ||
        !Number.isFinite(last.transport - first.transport) || last.transport - first.transport < 2 ||
        !Number.isFinite(last.contextTime - first.contextTime) || last.contextTime - first.contextTime < 2) {
      blockers.push(`${pass.label}: live transport/context did not advance for two seconds`);
    }
    const captured = new Map<number, LiveEffectRow>();
    let previous: LiveEffectRow | undefined;
    for (const row of rows) {
      const r = row.render, bank = row.resident;
      if (!r || !bank || row.sourceKind !== 'decoded-buffer' || row.tempoRate !== 1 || row.pitchSemitones !== 0 ||
          !Number.isFinite(row.transport) || !Number.isFinite(row.contextTime) ||
          r.rhythm?.playing !== 1 || !Number.isFinite(r.rhythm?.beat) ||
          r.effectModuleId !== moduleId || !r.sourceId || !r.source || r.hasVideo !== 1 ||
          r.samplePath !== 'resident-frame-bank' || !Number.isFinite(r.sourceFramePts) ||
          !bank.ready || !bank.htmlPaused || !Number.isSafeInteger(bank.bankId) || bank.bankId < 1 ||
          !Number.isSafeInteger(bank.decodedFrames) || bank.decodedFrames < 1 ||
          !Number.isSafeInteger(bank.uploadedFrames) || bank.uploadedFrames < 1 ||
          bank.decodedFrames !== bank.uploadedFrames ||
          (pass.label === 'dry' ? r.mix !== 0 : !(r.mix > 0))) {
        blockers.push(`${pass.label}: invalid live resident/audio/effect observation`);
        continue;
      }
      const identity = JSON.stringify([r.sourceId, r.source, bank.bankId, bank.decodedFrames, bank.uploadedFrames]);
      sourceIdentity ??= identity;
      if (identity !== sourceIdentity) blockers.push(`${pass.label}: source bank or decode/upload counters changed`);
      if (previous && (row.transport < previous.transport || row.contextTime < previous.contextTime)) {
        blockers.push(`${pass.label}: playback clock moved backwards`);
      }
      previous = row;
      if (row.framePath) {
        if (r.renderedThisFrame !== true) blockers.push(`${pass.label}: image was sampled without a submitted render`);
        if (captured.has(r.sourceFramePts)) blockers.push(`${pass.label}: duplicate captured source PTS`);
        captured.set(r.sourceFramePts, row);
      }
    }
    if (first && last && !(last.render?.rhythm?.beat > first.render?.rhythm?.beat)) {
      blockers.push(`${pass.label}: submitted musical clock did not advance`);
    }
    frames.push(captured);
  }
  for (const [pts, wet] of frames[1]!) {
    const dry = frames[0]!.get(pts);
    if (dry?.framePath && wet.framePath) pairs.push({ before: dry.framePath, after: wet.framePath, sourcePts: pts });
  }
  if (pairs.length < 3) blockers.push('fewer than three exact source-PTS-matched live pairs');
  return { blockers: [...new Set(blockers)], pairs };
}


