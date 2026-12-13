import { describe, expect, test, vi } from 'vitest';
import { audioEngine } from '$lib/audio';
import { BeatGrid } from '$lib/transport/BeatGrid';
import { EffectCompletion } from '$lib/runtime/effectCompletion';
import {
  midiNotesForTriggerSource,
  midiTriggerAges,
  moduleMusicalTriggers,
  timeSamplerAccentUniforms,
  timeSamplerVideoTarget,
} from '$lib/runtime/AppLoop';
import { firingNotes } from '$lib/stores/midiTrigger';
import { MODULE_FX_WGSL } from '$lib/rendering/webgpu/shaders/moduleFx.wgsl';
import type { TimelineFrame } from '$lib/transport';
import { midiLayers, moduleParams } from '$lib/stores/rack';
import { moduleTriggerSource } from '$lib/stores/midiTrigger';
import { midiUiOpen } from '$lib/stores/rackUi';
import { analysisBeatGrid } from '$lib/stores/triggerLane';
import { get } from 'svelte/store';

test('module BEATS follows the transport grid independently of attached MIDI and audio onsets',()=>{
  const sources=get(moduleTriggerSource),layers=get(midiLayers);
  try {
    moduleTriggerSource.set({tapdelay:'beat'});
    midiLayers.set({tapdelay:{name:'dense',duration:8,notes:[{time:.12,note:60,velocity:127}]}});
    const first=moduleMusicalTriggers({beatPosition:4.25,positionSeconds:2.125} as TimelineFrame).tapdelay;
    const next=moduleMusicalTriggers({beatPosition:5.1,positionSeconds:2.55} as TimelineFrame).tapdelay;
    expect(first).toEqual({age:.25,strength:1});
    expect(next.age).toBeCloseTo(.1);
    expect(moduleMusicalTriggers({beatPosition:-.2} as TimelineFrame).tapdelay).toEqual({age:1e6,strength:0});
  } finally {moduleTriggerSource.set(sources);midiLayers.set(layers);}
});

function frame(positionSeconds: number, playing = true) {
  return { positionSeconds, playing } as TimelineFrame;
}

describe('TimeSampler authoritative accent uniforms', () => {
  test('is dark by default and emits only a bounded schedule-derived pulse', () => {
    expect(timeSamplerAccentUniforms(frame(10), null)).toEqual({ aux1: 0, aux2: 2 });
    expect(timeSamplerAccentUniforms(frame(10), {
      mode: 0,
      transportSeconds: 10
    })).toEqual({ aux1: 1, aux2: 0 });
    expect(timeSamplerAccentUniforms(frame(10.1), {
      mode: 1,
      transportSeconds: 10
    })).toEqual({ aux1: expect.closeTo(Math.exp(-1.2)), aux2: 1 });
    expect(timeSamplerAccentUniforms(frame(11), {
      mode: 0,
      transportSeconds: 10
    })).toEqual({ aux1: 0, aux2: 0 });
  });

  test('stays in the transport domain across late starts and seeks', () => {
    expect(timeSamplerAccentUniforms(frame(42.1), {
      mode: 0,
      transportSeconds: 42
    }).aux1).toBeCloseTo(Math.exp(-1.2), 6);
  });

  test('WGSL consumes the event uniforms instead of rebuilding jump timing from beat', () => {
    const body = MODULE_FX_WGSL.match(/fn effectTimeSampler\([^]*?\n\}/)?.[0] ?? '';
    expect(body).toContain('let hit = clamp(u.aux1, 0.0, 1.0) * u.playing;');
    expect(body).toContain('u.aux2 < 0.5');
    expect(body).not.toContain('jumpBeats');
    expect(body).not.toContain('floor(u.beat');
  });
});

describe('TimeSampler stopped video target', () => {
  test('uses live slice time during playback and transport zero after STOP', () => {
    expect(timeSamplerVideoTarget(frame(4, true), 2.706)).toBe(2.706);
    expect(timeSamplerVideoTarget(frame(0, false), 2.706)).toBe(0);
  });
});

describe('TimeSampler module MIDI contract', () => {
  test('hosted song offset cannot turn one MIDI note into repeated actions', () => {
    const saved={layers:get(midiLayers),params:get(moduleParams),sources:get(moduleTriggerSource),grid:get(analysisBeatGrid)};
    const rawGrid=[.5,1,1.5,2], grid=new BeatGrid(rawGrid,120);
    const engineGrid=vi.spyOn(audioEngine,'getBeatGrid').mockReturnValue(rawGrid);
    try {
      // The UI's song-start anchored grid is intentionally a different coordinate.
      analysisBeatGrid.set([0,.5,1,1.5]);
      moduleTriggerSource.set({prism:'midi'});moduleParams.set({prism:{density:100}});
      midiLayers.set({prism:{name:'offbeat',duration:3,notes:[{time:.25,note:60,velocity:127}]}});
      const state=new EffectCompletion();state.sync('prism',-1,1,{},undefined,0);
      let previous=-1;
      for(const time of [.25,.35,.55,.71,.8,1.1]) {
        const beat=grid.sample(time).beatPosition;
        const signal=midiTriggerAges({positionSeconds:time,beatPosition:beat,bpm:120,playbackRate:1} as TimelineFrame).prism;
        expect(signal.age).toBeCloseTo((time-.25)*2);
        const age=state.triggerAge('prism',beat,beat-signal.age,{},signal.strength);
        expect(age).toBeGreaterThanOrEqual(previous);previous=age;
      }
    } finally {engineGrid.mockRestore();midiLayers.set(saved.layers);moduleParams.set(saved.params);moduleTriggerSource.set(saved.sources);analysisBeatGrid.set(saved.grid);}
  });
  test('attribute modulation can read its MIDI part while effect triggers remain audio-routed',()=>{
    const saved={layers:get(midiLayers),params:get(moduleParams),sources:get(moduleTriggerSource),grid:get(analysisBeatGrid)};
    try{
      analysisBeatGrid.set([]);moduleTriggerSource.set({punch:'audio'});
      moduleParams.set({punch:{density:100}});
      midiLayers.set({punch:{name:'bass',duration:3,notes:[{time:.25,note:48,velocity:127}]}});
      const f={positionSeconds:.3,beatPosition:.6,bpm:120,playbackRate:1} as TimelineFrame;
      expect(midiTriggerAges(f).punch).toBeUndefined();
      expect(midiTriggerAges(f,true).punch).toEqual({age:expect.closeTo(.1),strength:1});
    }finally{midiLayers.set(saved.layers);moduleParams.set(saved.params);moduleTriggerSource.set(saved.sources);analysisBeatGrid.set(saved.grid);}
  });
  test('independent card notes retain offbeat timing and velocity with MIDI UI closed', () => {
    const saved = {layers:get(midiLayers), params:get(moduleParams), sources:get(moduleTriggerSource), open:get(midiUiOpen), grid:get(analysisBeatGrid)};
    try {
      analysisBeatGrid.set([]); midiUiOpen.set(false);
      moduleTriggerSource.set({punch:'midi',focus:'midi'});
      moduleParams.set({punch:{density:100},focus:{density:100}});
      midiLayers.set({punch:{name:'a',duration:3,notes:[{time:.13,note:60,velocity:32},{time:.13,note:65,velocity:64}]},
        focus:{name:'b',duration:3,notes:[{time:.31,note:60,velocity:127}]}});
      const sample = (time:number) => midiTriggerAges({positionSeconds:time,beatPosition:time*2,bpm:120,playbackRate:1} as TimelineFrame);
      expect(sample(.1).punch).toEqual({age:1e6,strength:0});
      expect(sample(.2).punch.age).toBeCloseTo(.14);
      expect(sample(.2).punch.strength).toBeCloseTo(64/127);
      expect(sample(.2).focus.strength).toBe(0);
      expect(sample(.4).focus.age).toBeCloseTo(.18);
      expect(sample(.4).focus.strength).toBe(1);
    } finally {
      midiLayers.set(saved.layers);moduleParams.set(saved.params);moduleTriggerSource.set(saved.sources);midiUiOpen.set(saved.open);analysisBeatGrid.set(saved.grid);
    }
  });
  const layer = {
    name: 'real-part.mid',
    duration: 3,
    notes: Array.from({ length: 24 }, (_, index) => ({
      time: index * 0.125,
      note: 60 + (index % 4),
      velocity: 20 + index * 4
    }))
  };

  test('audio routing ignores the attached part', () => {
    expect(midiNotesForTriggerSource('audio', layer, 0.5)).toBeNull();
  });

  test('runtime receives the exact identities retained by the shared DENS rule', () => {
    const expected = firingNotes(layer, 0.45).map(({ note }) => note);
    const actual = midiNotesForTriggerSource('midi', layer, 0.45);
    expect(actual).toEqual(expected);
    expect(actual?.every((note) => layer.notes.includes(note))).toBe(true);
  });
});
