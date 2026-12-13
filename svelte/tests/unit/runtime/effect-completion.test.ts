import { describe, expect, test } from 'vitest';
import { EffectCompletion, effectCompletionBeats } from '$lib/runtime/effectCompletion';
import { BeatGrid } from '$lib/transport/BeatGrid';

describe('Perform action completion', () => {
  test('Every step can interrupt a long effect but still holds two output frames',()=>{
    const state=new EffectCompletion();
    state.sync('grain',0,0,{mix:100},'source',1,{positionSeconds:0,playbackRate:1});
    expect(state.complete('grain',1,.48)).toBe(false);
    expect(state.complete('grain',.1,.04,true)).toBe(false);
    expect(state.complete('grain',1,.48,true)).toBe(true);
  });
  test('tempo-map changes cannot compress the minimum shot into a single frame', () => {
    const grid=new BeatGrid([0,1,1.1,1.2],60),state=new EffectCompletion();
    state.sync('transition',grid.sample(.99).beatPosition,0,{mix:0},'clip',0,
      {positionSeconds:.99,playbackRate:1});
    expect(state.complete('transition',grid.sample(1.01).beatPosition,1.01)).toBe(false);
    expect(state.complete('transition',grid.sample(1.08).beatPosition,1.08)).toBe(true);
  });
  test('a bypassed effect still owns two output frames before the next automatic cut', () => {
    const state = new EffectCompletion();
    const minimumBeats = (2 / 24) * (125 / 60);
    const secondsPerBeat=60/125;
    state.sync('transition', 10, 0, {mix:0}, 'clip-a', 0, {positionSeconds:5,playbackRate:1});
    expect(state.complete('transition', 10, 5)).toBe(false);
    expect(state.complete('transition', 10 + minimumBeats - .0001,5+(minimumBeats-.0001)*secondsPerBeat)).toBe(false);
    expect(state.complete('transition', 10 + minimumBeats,5+minimumBeats*secondsPerBeat)).toBe(true);
    state.sync('transition', 11, 0, {mix:0}, 'clip-b', 0, {positionSeconds:5.5,playbackRate:1});
    expect(state.complete('transition', 11.01,5.505)).toBe(false);
  });

  test('minimum shot dwell survives retriggers without shortening a longer action', () => {
    const state = new EffectCompletion();
    state.sync('transition', 0, 0, {mix:0}, 'clip', 0, {positionSeconds:0,playbackRate:1});
    state.triggerAge('transition', .05, .05, {mix:0});
    expect(state.complete('transition', .1,.05)).toBe(false);
    expect(state.complete('transition', .2,.1)).toBe(true);
    state.sync('transition', 1, 1, {duration:100}, 'clip', 1, {positionSeconds:.5,playbackRate:1});
    expect(state.complete('transition', 1.2,.6)).toBe(false);
    expect(state.complete('transition', 2,1)).toBe(true);
  });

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
