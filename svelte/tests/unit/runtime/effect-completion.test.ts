import { describe, expect, test } from 'vitest';
import { EffectCompletion, effectCompletionBeats } from '$lib/runtime/effectCompletion';

describe('Perform action completion', () => {
  test('captures musical strength until completion and accepts the next offbeat event', () => {
    const state = new EffectCompletion(), params = {snap:100};
    state.sync('punch', 0, 0, params, undefined, 0);
    expect(state.complete('punch', 0)).toBe(true);
    expect(state.triggerAge('punch', .13, .13, params, .25)).toBe(0);
    state.triggerAge('punch', .2, .2, params, 1);
    expect(state.strength('punch')).toBe(.25);
    expect(state.complete('punch', .2)).toBe(false);
    expect(state.triggerAge('punch', .6, .2, params, 1)).toBeCloseTo(.47);
    expect(state.strength('punch')).toBe(.25); // Busy hit cannot be deferred.
    expect(state.triggerAge('punch', .63, .63, params, .8)).toBe(0);
    expect(state.strength('punch')).toBe(.8);
    expect(effectCompletionBeats('focus', {})).toBeCloseTo(-Math.log(.01)/5);
  });
  test('busy notes are discarded and cannot restart the action when it finishes', () => {
    const state = new EffectCompletion();
    const params = { duration: 100 };
    state.sync('transition', 10, 0, params);
    expect(state.triggerAge('transition', 10.2, 10.2, params)).toBeCloseTo(.2);
    expect(state.complete('transition', 10.99)).toBe(false);
    expect(state.complete('transition', 11)).toBe(true);
    expect(state.triggerAge('transition', 11.1, 10.2, params)).toBeCloseTo(1.1);
    expect(state.triggerAge('transition', 11.3, 11.3, params)).toBe(0);
    expect(state.complete('transition', 12)).toBe(false);
  });

  test('continuous looks run four beats and seek clears prior ownership', () => {
    const state = new EffectCompletion();
    state.sync('vhs', 8, 0, {});
    expect(state.complete('vhs', 11.99)).toBe(false);
    expect(state.complete('vhs', 12)).toBe(true);
    state.sync('vhs', 2, 1, {});
    expect(state.triggerAge('vhs', 2, null, {})).toBe(0);
    expect(state.complete('vhs', 5.9)).toBe(false);
  });

  test('completion follows each shader envelope and captured dial values', () => {
    expect(effectCompletionBeats('transition', {duration: 0})).toBe(.15);
    expect(effectCompletionBeats('transition', {duration: 100})).toBe(1);
    expect(effectCompletionBeats('punch', {snap: 100})).toBeLessThan(effectCompletionBeats('punch', {snap: 0}));
    expect(effectCompletionBeats('leak', {freq: 100, hold: 100})).toBeCloseTo(.46);
    expect(effectCompletionBeats('tapdelay', {time: 100, gate: 100})).toBeCloseTo(.35);
    expect(effectCompletionBeats('timesampler', {size: 30, loops: 3})).toBe(1.5);
    expect(effectCompletionBeats('timesampler', {})).toBe(2);
    expect(effectCompletionBeats('streak', {})).toBeCloseTo(-Math.log(.01)/4);
    expect(effectCompletionBeats('grain', {mix: 0})).toBe(0);
    const state = new EffectCompletion();
    state.sync('transition', 0, 0, {duration: 100});
    state.triggerAge('transition', .3, .3, {duration: 0});
    expect(state.complete('transition', .5)).toBe(false);
  });
});
