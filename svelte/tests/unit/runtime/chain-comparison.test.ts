import { get } from 'svelte/store';
import { expandedOutput, triggerStrip } from '$lib/studio/triggerStrip';
import { afterEach, expect, it } from 'vitest';
import { alternateChain, auditionChain, chainName, editOutput, swapChain } from '$lib/modules/chainComparison';
import { liveRack, outputRack, parseOutput } from '$lib/modules/outputRack';

afterEach(()=>outputRack.set(parseOutput()));

it('retains independent edits across A/B swaps and does not save a second rack',()=>{
  auditionChain('glass');
  editOutput({bypass:true,inserts:liveRack.inserts.map(fx=>({...fx,amount:7,area:'near'}))});
  const before=liveRack;
  auditionChain('wire');
  expect(chainName(liveRack)?.id).toBe('wire');
  expect(get(alternateChain)).toEqual(before);
  editOutput({...liveRack,inserts:liveRack.inserts.map(fx=>({...fx,slot:3}))});
  const after=liveRack;
  swapChain();
  expect(liveRack).toEqual(before);
  expect(parseOutput(liveRack)).toEqual(before);
  swapChain();
  expect(liveRack).toEqual(after);
  expect(chainName({...liveRack,inserts:liveRack.inserts.slice().reverse()})).toBeUndefined();
});

it('keeps the monitored insert when changing panels and releases it on an empty rack',()=>{
  auditionChain('stage');
  expandedOutput.set(2);
  const monitor=triggerStrip.subscribe(()=>{});
  const first=get(triggerStrip);
  monitor();
  editOutput({...liveRack,bypass:true});
  expect(get(expandedOutput)).toBe(2);
  expect(get(triggerStrip)).toEqual(first);
  outputRack.set(parseOutput());
  expect(get(expandedOutput)).toBe(-1);
});

it('forgets the prior song on workflow load and ignores unknown recipes',()=>{
  auditionChain('alloy');
  auditionChain('bad');
  expect(chainName(liveRack)?.id).toBe('alloy');
  outputRack.set(parseOutput());
  expect(get(alternateChain)).toBeNull();
  swapChain();
  expect(liveRack.inserts).toEqual([]);
});
