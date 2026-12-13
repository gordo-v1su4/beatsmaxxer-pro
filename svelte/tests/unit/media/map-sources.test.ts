import { expect, test } from 'vitest';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import { collectSources, JobSet, jobsFor } from '$lib/media/maps/mapSources';
import type { ArrangementSection } from '$lib/stores/arrangement';

const clip = (name: string) => new Blob([name]) as File;
const a = clip('first'), b = clip('second'), c = clip('replay');
const scene = (file: File) => ({ slots: { [RACK_SLOT_IDS[0]]: { file, name:'clip', url:'' } } });
const sections = [a,b,a].map(file => ({ scene:scene(file), deckSnapshot:{ scene:scene(c) } } as ArrangementSection));
const fx = { area:'person' as const, slot:-1 };

test('live, scheduled and replay maps use the Perform scene rules and keep each file once', () => {
  const live = [a, b];
  const files = (enabled: boolean, replay=false) => collectSources(live, sections, replay, enabled);
  expect(jobsFor(fx, files(true)).map(j => j.file)).toEqual([a,b]);
  const first = { ...fx, slot:0 };
  expect(jobsFor(first, files(false)).map(j => j.file)).toEqual([a]);
  expect(jobsFor(first, files(true)).map(j => j.file)).toEqual([a,b]);
  expect(jobsFor(first, files(false,true)).map(j => j.file)).toEqual([a,c]);
  const chorus = collectSources([b], sections, false, true);
  expect(jobsFor(first, chorus).map(j => j.file)).toEqual([b,a]);
  expect(jobsFor({ ...fx, area:'all' }, chorus)).toEqual([]);
});

test('both kinds of result belong to the same file after one cold cache check', () => {
  const targets = new JobSet();
  const source = { file:a, slot:0 };
  const person = { ...source, kind:'person' as const }, depth = { ...source, kind:'depth' as const };
  targets.add(person);
  targets.add(depth);
  expect([person, depth].every(targets.has)).toBe(true);
  targets.delete(person);
  expect(targets.has(depth)).toBe(true);
  expect(targets.has(person)).toBe(false);
  expect(targets.has({ ...depth, file:b })).toBe(false);
});
