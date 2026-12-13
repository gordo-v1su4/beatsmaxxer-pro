import { derived, writable } from 'svelte/store';
import { insertPack, liveRack, outputChains, outputRack, type OutputRack } from './outputRack';

// Keep the comparison through tab changes and control edits. External writes
// (a new workflow, song or reset) start a fresh session. Only the active
// chain is part of the saved workflow and the render path.
type Pair = { current: OutputRack; previous: OutputRack };
const pair = writable<Pair | null>(null);
let current: Pair | null = null;
outputRack.subscribe(rack => {
  if (current && current.current !== rack) {
    current = null;
    pair.set(null);
  }
});

export const alternateChain = derived(pair, value => value?.previous ?? null);

export function editOutput(next: OutputRack) {
  if (current) current.current = next;
  outputRack.set(next);
}

function compare(next: OutputRack) {
  current = { current: next, previous: liveRack };
  pair.set(current);
  outputRack.set(next);
}

export function auditionChain(id: string) {
  const inserts = insertPack('chain:' + id);
  if (inserts.length) compare({ inserts, bypass: false });
}

export function swapChain() {
  if (current) compare(current.previous);
}

// Keep the recipe name while adjusting controls. Show a custom chain as
// soon as stages are added, removed or reordered.
export function chainName(rack: OutputRack) {
  return outputChains.find(({ stages }) =>
    stages.length === rack.inserts.length && stages.every(([id], i) => rack.inserts[i].id === id)
  );
}
