import { describe, expect, it } from 'vitest';
import { beatPhaseRange } from '../../../src/lib/qa/beatMotion';

describe('beat motion observation', () => {
  it('detects moving phases even when the window ends at its starting phase', () => {
    expect(beatPhaseRange([0.95, 0.2, 0.45, 0.7, 0.95].map(beatPhase => ({ beatPhase })))).toBeGreaterThan(0.7);
  });

  it('rejects frozen, absent and invalid observations', () => {
    expect(beatPhaseRange([{ beatPhase: 0.4 }, { beatPhase: 0.4 }])).toBe(0);
    expect(beatPhaseRange([])).toBe(0);
    expect(beatPhaseRange([{ beatPhase: 0.4 }, { beatPhase: NaN }])).toBe(0);
  });
});
