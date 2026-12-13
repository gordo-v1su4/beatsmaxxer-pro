import { beatAt } from '$lib/stores/triggerLane';

interface AccentChannel {
  name: string;
  onsets: readonly number[];
  notes?: readonly {time: number; velocity: number}[];
}

/** Fixed seconds for a fixed hold, or one beat of the original song. */
export type AccentSpacing = number | { grid: readonly number[]; bpm: number };

const coincidence = .025;

/** Resolve chords in a small window around each onset without scanning the
 * entire part per note. Some imported tracks are not in timestamp order. */
export function onsetStrengths({ notes = [], onsets }: AccentChannel) {
  const ordered = [...notes].sort((a, b) => a.time - b.time);
  const maximum = ordered.reduce((max, note) => Math.max(max, note.velocity), 1);
  return onsets.map(time => {
    let lo = 0, hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ordered[mid].time < time - coincidence) lo = mid + 1;
      else hi = mid;
    }
    let velocity = 0;
    for (let i = lo; i < ordered.length && ordered[i].time <= time + coincidence; i++)
      velocity = Math.max(velocity, ordered[i].velocity);
    return { time, strength: velocity / maximum || .5 };
  });
}

/** Rank the original performed accents ahead of playback. An early weak note
 * cannot consume the hold before a stronger nearby attack. Phrase entrances
 * and agreement across selected parts increase salience without moving notes. */
export function musicalAccentCues(channels: readonly AccentChannel[], spacing: AccentSpacing, bankChanges: readonly number[] = []) {
  const position = typeof spacing === 'number'
    ? (time: number) => time / Math.max(.001, spacing)
    : (time: number) => beatAt(time, spacing.grid, spacing.bpm);
  const candidates = channels.flatMap(channel =>
    onsetStrengths(channel).map(({ time, strength }, index) => {
      const at = position(time);
      const gap = index ? at - position(channel.onsets[index - 1]) : 2;
      return { time, at, part: channel.name, strength: strength + .5 * Math.min(1, gap / 2) };
    })
  ).filter(c => Number.isFinite(c.time) && c.time >= 0).sort((a, b) => a.time - b.time);
  const clusters: typeof candidates = [];
  for (let i = 0; i < candidates.length;) {
    const start = candidates[i].time, group: typeof candidates = [];
    while (i < candidates.length && candidates[i].time - start <= coincidence) group.push(candidates[i++]);
    const strongest = group.reduce((a, b) => b.strength > a.strength ? b : a);
    clusters.push({ ...strongest, strength: strongest.strength + .5 * (new Set(group.map(c => c.part)).size - 1) });
  }

  // Each unit is one hold. Only neighboring bins can overlap. Reserve both
  // sides of an authored bank change before considering individual accents.
  const minimum = 1 - 1e-8;
  const boundaries = bankChanges.map(position);
  const chosen = new Map<number, typeof candidates[number]>();
  for (const candidate of clusters.sort((a, b) => b.strength - a.strength || a.time - b.time)) {
    const bin = Math.floor(candidate.at / minimum);
    const overlaps = (at: number) => Math.abs(at - candidate.at) < minimum;
    if (boundaries.some(overlaps)) continue;
    if ([bin - 1, bin, bin + 1].some(id => {
      const other = chosen.get(id);
      return other && overlaps(other.at);
    })) continue;
    chosen.set(bin, candidate);
  }
  return [...chosen.values()].sort((a, b) => a.time - b.time).map(({ time }) => ({ time }));
}
