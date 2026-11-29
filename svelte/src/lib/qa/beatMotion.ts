/** Observe the whole window: endpoint phases can coincide after complete beats. */
export function beatPhaseRange(samples: ReadonlyArray<{ beatPhase: number }>): number {
  if (samples.length < 2) return 0;
  const phases = samples.map(sample => sample.beatPhase);
  if (phases.some(phase => !Number.isFinite(phase))) return 0;
  return Math.max(...phases) - Math.min(...phases);
}
