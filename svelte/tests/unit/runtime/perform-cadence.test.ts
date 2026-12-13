import { expect, test } from 'vitest';
// Load the standalone Bun scorer as a script, outside the app's TypeScript graph.
const script = '../../../scripts/score-perform.mjs';
const { scoreCadence, scoreLabCadence } = await import(script);

const deckIds = Array.from({ length: 12 }, (_, n) => (n < 6 ? 'top-' : 'bottom-') + n % 6);
function draw(time: number, pts: number, submits: number, slot = 'top-0') {
  return {
    time, slot, pts, selected: pts, texturePts: pts, submits, dt: submits === 1 ? 0 : 20,
    decks: deckIds.map(id => [id, id === slot ? pts : time, 0, 1, submits])
  };
}

test('separates regular ticks, same-tick submissions, scheduled holds and unexpected source repeats', () => {
  const result = [
    draw(0, 0, 1), draw(.02, 0, 2), draw(.045, 0, 3), draw(.09, 4/96, 4),
    draw(.13, 0, 5, 'top-1'), draw(.17, 0, 6, 'top-2')
  ];
  // The GPU still has the previous copy even though the new frame was selected.
  result[3].texturePts = 0;
  const expected = result.map(({ slot, pts }) => ({ slot, pts }));
  expect(scoreCadence({ result, updates: [] }, expected)).toMatchObject({
    regularTicks: 5, sameTickDraws: 1, queueSubmissions: 6,
    repeatedDraws: 3, sameTickRepeats: 1, regularRepeats: 2,
    expectedHolds: 2, unexpectedRepeats: 1, unverifiedRepeats: 0,
    residentChecks: 72, residentMisses: 0
  });
});

test('reports callback stalls separately from draw gaps, missing regular ticks and absent resident selections', () => {
  const result = [draw(0, 0, 1), draw(.046, .04, 2), draw(.19, .18, 3)];
  result[1].dt = 84; // Startup gap with a regular draw in each of the first two ticks.
  result[2].dt = 144;
  result[2].decks.pop();
  const updates = [0, 16, 100, 101].map(interval => ({ interval }));
  expect(scoreCadence({ result, updates }, undefined, .25)).toMatchObject({
    regularTicks: 3, missingTicks: 3, sameTickDraws: 0, repeatedDraws: 0,
    drawGapsOverTwoTicks: 2, longestDrawGapMs: 144, callbackStallsOver100ms: 1,
    longestCallbackGapMs: 101, residentChecks: 36, residentMisses: 1
  });
});

test('standalone results keep repeats unclassified without schedule targets or a copy probe', () => {
  const result = [0, .025].map(time => ({ time, slot: 'top-0', pts: 0, selected: 0 }));
  expect(scoreCadence({ result, updates: [] })).toMatchObject({
    sourceEvidence: 'renderer', residentChecks: 2, residentMisses: 0,
    repeatedDraws: 1, unverifiedRepeats: 1, expectedHolds: 0, unexpectedRepeats: 0,
    callbackStallsOver100ms: null, longestDrawGapMs: null
  });
});

test('deck selections alone do not establish the copied program timestamp', () => {
  const result = [draw(0, 0, 1), draw(.025, 0, 2)].map(({ texturePts, ...row }) => row);
  expect(scoreCadence({ result })).toMatchObject({
    sourceEvidence: 'renderer', residentChecks: 24, residentMisses: 0,
    repeatedDraws: 1, unverifiedRepeats: 1, deckRepeats: 1
  });
});

test('Frame Lab reports all-deck repeated PTS and cache counters only when observed', () => {
  const slots = deckIds.map((_, i) => ({ repeatedPts: i < 3 ? 1 : 0 }));
  const decks = deckIds.map((_, i) => ({ stats: { cacheMisses: i === 4 ? 2 : 0 } }));
  const rack = { slots, sameTickDraws: 6 };
  expect(scoreLabCadence({ rack, decks, stalls: 1 })).toEqual({
    sameTickDraws: 6, deckRepeats: 3, cacheMisses: 2, callbackStallsOver100ms: 1
  });
  expect(scoreLabCadence({ rack: {}, decks: decks.slice(1) })).toMatchObject({
    deckRepeats: null, cacheMisses: null, callbackStallsOver100ms: null
  });
});
