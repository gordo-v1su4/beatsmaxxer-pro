import { describe, expect, test } from "vitest";
import type {
  TransportEvent,
  TransportSample,
} from "$lib/transport";
import {
  LiveScheduleRuntime,
  LiveTimeSamplerSchedule,
  jumpSizeBeatsFromControl,
  timeSamplerParamsFromControls,
} from "$lib/timesampler/integration";
import { createTimeSamplerState } from "$lib/timesampler/reducer";
import { BeatGrid } from "$lib/transport/BeatGrid";
import { compilePerformCutCues } from "$lib/runtime/pgm/PerformCutCues";
import { EffectCompletion, PERFORM_MINIMUM_SHOT_SECONDS } from '$lib/runtime/effectCompletion';

function transport(
  beatPosition: number,
  overrides: Partial<TransportSample> = {},
): TransportSample {
  return {
    transportSeconds: beatPosition * 0.5,
    audioOutputTimeSeconds: beatPosition * 0.5,
    performanceTimeSeconds: beatPosition * 0.5,
    presentationTimeSeconds: beatPosition * 0.5,
    playing: true,
    discontinuityGeneration: 0,
    beatPosition,
    beatPhase: beatPosition - Math.floor(beatPosition),
    beatIntervalSeconds: 0.5,
    beatIndex: Math.floor(beatPosition),
    source: "bpm-fallback",
    fallbackReason: null,
    transportSecondsAtBeat: (beat) => beat * 0.5,
    ...overrides,
  };
}

const CONTROLS = {
  mode: 0,
  size: 50,
  slices: 4,
  loops: 1,
  rate: 43,
  accent: 0,
};

test('explicit beat triggers follow grid boundaries independently of MIDI and onset strength', () => {
  const runtime = new LiveScheduleRuntime();
  runtime.configureTimeSampler({controls: CONTROLS, sourceDurationSeconds: 8,
    beatTriggers: true, midiNotes: [{time: .3}]});
  expect(runtime.generatedTriggerEvents(transport(.2), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(transport(.8), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(transport(1.2), 0)).toEqual([
    {type: 'beat-trigger', transportSeconds: .5}
  ]);
  expect(runtime.generatedTriggerEvents(transport(3.1), 100)).toEqual([
    {type: 'beat-trigger', transportSeconds: 1},
    {type: 'beat-trigger', transportSeconds: 1.5}
  ]);
  expect(runtime.generatedTriggerEvents(transport(8, {discontinuityGeneration: 1}), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(transport(8.5, {discontinuityGeneration: 1, playing: false}), 100)).toEqual([]);
});

test('hosted beat triggers wait for the first analyzed beat instead of firing extrapolated pre-roll beats', () => {
  const runtime = new LiveScheduleRuntime();
  const grid = new BeatGrid([2, 2.5, 3.2], 120);
  const sample = (seconds: number) => transport(0, {
    ...grid.sample(seconds), transportSeconds: seconds,
    transportSecondsAtBeat: beat => grid.transportSecondsAtBeat(beat),
  });
  runtime.configureTimeSampler({controls: CONTROLS, sourceDurationSeconds: 8, beatTriggers: true});
  expect(runtime.generatedTriggerEvents(sample(0), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(sample(1.9), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(sample(2.1), 0)).toEqual([
    {type: 'beat-trigger', transportSeconds: 2},
  ]);
  expect(runtime.generatedTriggerEvents(sample(3.3), 0)).toEqual([
    {type: 'beat-trigger', transportSeconds: 2.5},
    {type: 'beat-trigger', transportSeconds: 3.2},
  ]);
});

test('changing trigger routes and seeking re-arm beat scanning without replaying old boundaries', () => {
  const runtime = new LiveScheduleRuntime();
  const config = {controls: CONTROLS, sourceDurationSeconds: 8, sourceKey: 'clip-a'};
  runtime.configureTimeSampler({...config, triggerKey: 'audio'});
  runtime.generatedTriggerEvents(transport(.2), 0);
  runtime.configureTimeSampler({...config, triggerKey: 'beat', beatTriggers: true});
  expect(runtime.generatedTriggerEvents(transport(3.2), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(transport(4.1), 100)).toEqual([
    {type: 'beat-trigger', transportSeconds: 2},
  ]);
  expect(runtime.generatedTriggerEvents(transport(.2, {discontinuityGeneration: 1}), 100)).toEqual([]);
  expect(runtime.generatedTriggerEvents(transport(1.1, {discontinuityGeneration: 1}), 0)).toEqual([
    {type: 'beat-trigger', transportSeconds: .5},
  ]);
  runtime.configureTimeSampler({...config, sourceKey: 'clip-b', triggerKey: 'beat', beatTriggers: true});
  expect(runtime.generatedTriggerEvents(transport(6.2, {discontinuityGeneration: 1}), 100)).toEqual([]);
});

test.each([0.5, 1, 2])('beat events retain analyzed song times at %sx playback under sparse presentation', (rate) => {
  const runtime = new LiveScheduleRuntime();
  const grid = new BeatGrid([2, 2.5, 3.2, 3.6, 4.4], 120);
  runtime.configureTimeSampler({controls: CONTROLS, sourceDurationSeconds: 8, beatTriggers: true});
  const events = [];
  // Sample on a wall clock: changing rate changes sampling density, while
  // the accepted cue timestamps must remain on the nonuniform song grid.
  for (let wall = 0; wall <= 5 / rate + .21; wall += .2) {
    const seconds = wall * rate;
    events.push(...runtime.generatedTriggerEvents(transport(0, {
      ...grid.sample(seconds), transportSeconds: seconds,
      performanceTimeSeconds: wall, presentationTimeSeconds: wall,
      transportSecondsAtBeat: beat => grid.transportSecondsAtBeat(beat),
    }), 100));
  }
  expect(events.filter(event => event.transportSeconds! <= 4.4)).toEqual(
    [2, 2.5, 3.2, 3.6, 4.4].map(transportSeconds => ({type: 'beat-trigger', transportSeconds})),
  );
});

test('Time Sampler starts its on-air action on the cut frame without a delayed rewind', () => {
  const runtime = new LiveScheduleRuntime<string>();
  let active = 'outgoing';
  const notes = [{time:5.13}];
  const presented: Array<{time:number;source:number;cut:boolean}> = [];
  for (let tick=0;tick<=270;tick++) {
    const seconds=tick/50;
    runtime.configureTimeSampler({controls:CONTROLS,sourceDurationSeconds:9.125,sourceKey:'resident:street',
      actionKey:active==='timesampler'?'on-air':undefined,
      actionKeyForPgm:source=>source==='timesampler'?'on-air':undefined});
    runtime.configurePgm({active,sources:['outgoing','timesampler'],queued:null,autoRandom:false,linear:true,
      intervalBeats:.001,feel:0,midiNotes:notes});
    const frame=runtime.advance(transport(seconds*2),[]);
    if(frame.pgm.selected)active=frame.pgm.selected;
    if(active==='timesampler')presented.push({time:seconds,source:frame.timeSampler.sourceTimestampSeconds,cut:frame.pgm.selected!==null});
  }
  expect(presented.length).toBeGreaterThan(2);
  expect(presented[0].cut).toBe(true);
  expect(presented[0].source).toBe(0);
  expect(presented[1].source).toBeGreaterThan(0);
});

test('incoming Time Sampler retains the quantized end of all three swing repeats', () => {
  const runtime=new LiveScheduleRuntime<string>(),completion=new EffectCompletion();
  const notes=[{time:2}],params={mix:100,size:50,loops:3};
  let active='outgoing',actualRepeatEnd=0;
  for(let tick=0;tick<=200;tick++){
    const beat=tick/50;
    completion.sync(active,beat,0,params,active);
    runtime.configureTimeSampler({controls:{...CONTROLS,loops:3},sourceDurationSeconds:8,sourceKey:'street',finishRepeats:true,feel:1,
      actionKey:active==='timesampler'?'on-air':undefined,actionKeyForPgm:source=>source==='timesampler'?'on-air':undefined,
      onRepeatAction:(end,key)=>{
        actualRepeatEnd=end;
        if(key==='on-air'){
          completion.sync('timesampler',beat,0,params,'timesampler');
        }
        completion.holdUntil('timesampler',end);
      }});
    runtime.configurePgm({active,sources:['outgoing','timesampler'],queued:null,autoRandom:false,linear:true,intervalBeats:.001,feel:0,midiNotes:notes});
    const result=runtime.advance(transport(beat),[]);
    if(result.pgm.selected)active=result.pgm.selected;
    completion.sync(active,beat,0,params,active);
  }
  expect(active).toBe('timesampler');
  expect(actualRepeatEnd).toBeCloseTo(7+1/3);
  expect(completion.complete('timesampler',7.1,3.55)).toBe(false);
  expect(completion.complete('timesampler',actualRepeatEnd,actualRepeatEnd/2)).toBe(true);
});

test('dense dry MIDI cuts retain the minimum shot dwell through real schedule publications', () => {
  const runtime = new LiveScheduleRuntime<string>(), completion = new EffectCompletion();
  const notes = Array.from({length:60}, (_,i)=>({time:(i+1)*.01}));
  let active = 'a';
  const cuts: number[] = [];
  // Match timeline ordering: observe current source before advancing the
  // schedule, then publish the selected source for the next frame.
  for(let frame=0;frame<30;frame++) {
    const seconds=frame/60, beat=seconds/.5;
    completion.sync(active,beat,0,{mix:0},active,0,{positionSeconds:seconds,playbackRate:1});
    runtime.configurePgm({active,sources:['a','b'],queued:null,autoRandom:false,linear:true,
      intervalBeats:.001,feel:0,midiNotes:notes,canAutoAdvance:(b,_generation,seconds)=>completion.complete(active,b,seconds)});
    const result=runtime.advance(transport(beat),[],0).pgm;
    if(result.selected) { active=result.selected;cuts.push(seconds); }
  }
  expect(cuts.length).toBeGreaterThan(2);
  expect(cuts[0]).toBeGreaterThanOrEqual(PERFORM_MINIMUM_SHOT_SECONDS);
  for(let i=1;i<cuts.length;i++)expect(cuts[i]-cuts[i-1]+1e-9).toBeGreaterThanOrEqual(PERFORM_MINIMUM_SHOT_SECONDS);
});

test('effects receive the same live FFT crossing even while a cut is busy, with captured strength',()=>{
  const runtime=new LiveScheduleRuntime<string>();
  runtime.configurePgm({active:'a',sources:['a','b'],queued:null,autoRandom:true,intervalBeats:1,feel:0,
    liveFft:{threshold:.5,everyTriggers:1},canAutoAdvance:()=>false});
  const sample=(beat:number,level:number,generation=0)=>runtime.advance(transport(beat,{discontinuityGeneration:generation}),[],level).pgm;
  expect(sample(0,.2).fftTrigger).toBeUndefined();
  expect(sample(.13,.7)).toMatchObject({selected:null,fftTrigger:{time:.065,strength:.7}});
  expect(sample(.2,.9).fftTrigger).toEqual({time:.065,strength:.7});
  sample(.3,.2);
  expect(sample(.37,.8).fftTrigger).toEqual({time:.185,strength:.8});
  expect(sample(4,.8,1).fftTrigger).toBeUndefined();
});

test('live FFT cuts only on rearmed crossings, preserving completion and manual priority',()=>{
  const runtime=new LiveScheduleRuntime<string>();
  const config={active:'a',sources:['a','b','c'],queued:null as string|null,autoRandom:false,linear:true,
    intervalBeats:1,queueIntervalBeats:4,feel:0 as const,liveFft:{threshold:.5,everyTriggers:1 as const},canAutoAdvance:()=>true};
  runtime.configurePgm(config);
  const sample=(beat:number,level:number,generation=0)=>runtime.advance(transport(beat,{discontinuityGeneration:generation}),[],level).pgm;
  expect(sample(0,.8).selected).toBeNull(); // Starting loud does not manufacture an edge.
  expect(sample(.1,.2).selected).toBeNull();
  expect(sample(.2,.6).selected).toBe('b');
  runtime.configurePgm({...config,active:'b'});
  expect(sample(.3,.9).selected).toBeNull();
  expect(sample(.4,.475).selected).toBeNull(); // Still above the hysteresis floor.
  expect(sample(.5,.6).selected).toBeNull();
  sample(.6,.2);
  runtime.configurePgm({...config,active:'b',canAutoAdvance:()=>false});
  expect(sample(.7,.6).selected).toBeNull();
  runtime.configurePgm({...config,active:'b'});
  expect(sample(.8,.7).selected).toBeNull(); // Busy crossings are discarded, never deferred.
  sample(.9,.2);
  runtime.configurePgm({...config,active:'b',queued:'a'});
  expect(sample(1,.7).selected).toBeNull();
  expect(sample(4,.8).selected).toBe('a');
  runtime.configurePgm(config);
  expect(sample(8,.8,1).selected).toBeNull();
  sample(8.1,.2,1);
  expect(sample(8.2,.8,1).selected).toBe('b');
});

test('live FFT can retrigger FX during the one beat minimum between automatic cuts',()=>{
  const runtime=new LiveScheduleRuntime<string>();
  const config={active:'a',sources:['a','b'],queued:null,autoRandom:false,linear:true,
    intervalBeats:1,feel:0 as const,liveFft:{threshold:.5,everyTriggers:1 as const}};
  runtime.configurePgm(config);
  const sample=(beat:number,level:number)=>runtime.advance(transport(beat),[],level).pgm;
  sample(0,.1);
  expect(sample(.2,.8).selected).toBe('b');
  runtime.configurePgm({...config,active:'b'});
  sample(.3,.1);
  expect(sample(.4,.9)).toMatchObject({selected:null,fftTrigger:{time:.2,strength:.9}});
  sample(1.1,.1);
  expect(sample(1.2,.8).selected).toBe('a');
});

test('live FFT Every2 counts crossings before the completion gate and resets on seek',()=>{
  const runtime=new LiveScheduleRuntime<string>();
  runtime.configurePgm({active:'a',sources:['a','b'],queued:null,autoRandom:false,linear:true,
    intervalBeats:1,feel:0,liveFft:{threshold:.5,everyTriggers:2},canAutoAdvance:beat=>beat>.5});
  const sample=(beat:number,level:number,generation=0)=>runtime.advance(transport(beat,{discontinuityGeneration:generation}),[],level).pgm.selected;
  sample(0,0);expect(sample(.1,.8)).toBeNull(); // first eligible crossing was busy
  sample(.2,0);expect(sample(.8,.8)).toBeNull(); // second is filtered
  sample(.9,0);expect(sample(1,.8)).toBe('b');
  sample(2,0,1);expect(sample(2.1,.8,1)).toBe('b');
});

test('random preparation and selection exclude duplicated on-air footage',()=>{
  const identities={a:'clip1',b:'clip1',c:'clip2'};
  const runtime=new LiveScheduleRuntime<keyof typeof identities>();
  runtime.configurePgm({active:'a',sources:['a','b','c'],queued:null,autoRandom:true,intervalBeats:1,feel:0,
    sourceIdentity:source=>identities[source]});
  runtime.advance(transport(0),[]);
  expect(runtime.getPgmPreparation().source).toBe('c');
  expect(runtime.advance(transport(1),[]).pgm.selected).toBe('c');
});

test('manual bar launches keep straight bar boundaries while automatic cuts use swing',()=>{
  const runtime=new LiveScheduleRuntime<string>();
  runtime.configurePgm({active:'a',sources:['a','b'],queued:'b',autoRandom:false,linear:true,
    intervalBeats:1,queueIntervalBeats:4,feel:1,midiNotes:[{time:2.6}]});
  expect(runtime.advance(transport(5),[]).pgm.queuedBoundaryBeat).toBe(8);
  expect(runtime.advance(transport(6),[]).pgm.selected).toBeNull();
  expect(runtime.advance(transport(8),[]).pgm.selected).toBe('b');
});

test("Perform advances on selected MIDI notes and holds for a beat after each cut", () => {
  const runtime = new LiveScheduleRuntime<string>();
  const input = { active: "a", sources: ["a", "b", "c"], queued: null, autoRandom: false, linear: true,
    intervalBeats: 1, feel: 0 as const, midiNotes: [{ time: .23 }, { time: .4 }, { time: .75 }, { time: 3 }] };
  runtime.configurePgm(input);
  expect(runtime.advance(transport(0), []).pgm.selected).toBeNull();
  expect(runtime.advance(transport(.46), []).pgm.selected).toBe("b");
  runtime.configurePgm({ ...input, active: "b" });
  expect(runtime.advance(transport(.8), []).pgm.selected).toBeNull();
  expect(runtime.advance(transport(1.46), []).pgm.selected).toBeNull();
  expect(runtime.advance(transport(1.5), []).pgm.selected).toBe("c");
  expect(runtime.advance(transport(7, { discontinuityGeneration: 1 }), []).pgm.selected).toBeNull();
});

function triggerEvents(
  events: ReturnType<LiveScheduleRuntime["generatedTriggerEvents"]>,
): TransportEvent[] {
  return events.map((event, sequence) => ({
    ...event,
    sequence,
    transportSeconds: event.transportSeconds ?? 0
  }));
}

describe("live TimeSampler integration", () => {
  test('Perform finishes all three slice repeats and discards intervening trigger events', () => {
    const schedule = new LiveTimeSamplerSchedule();
    const input = {controls: {...CONTROLS, loops:3}, sourceDurationSeconds:8, finishRepeats:true};
    schedule.sample(transport(0), [], input);
    schedule.sample(transport(.2), [{type:'midi-trigger', transportSeconds:.1}], input);
    expect(schedule.sample(transport(1), [], input).loopIteration).toBe(2);
    const third = schedule.sample(transport(2), [{type:'midi-trigger', transportSeconds:1}], input);
    expect(third.loopIteration).toBe(3);
    expect(third.jumpReason).toBe('scheduled');
    expect(schedule.sample(transport(3), [], input).jumpReason).toBe('scheduled');
    schedule.sample(transport(4.2), [{type:'midi-trigger', transportSeconds:2.1}], input);
    expect(schedule.sample(transport(5), [], input).jumpReason).toBe('forced');
  });

  test('Perform initial repeat completion includes the third long swing division', () => {
    const ends: number[] = [];
    const schedule = new LiveTimeSamplerSchedule();
    const input = {controls: {...CONTROLS, loops:3}, sourceDurationSeconds:8,
      finishRepeats:true, feel:1 as const, onRepeatAction:(end:number)=>ends.push(end)};
    schedule.sample(transport(0), [], input);
    expect(ends[0]).toBeCloseTo(10/3);
    expect(schedule.sample(transport(3), [{type:'midi-trigger',transportSeconds:1.5}], input).jumpReason).not.toBe('forced');
    expect(schedule.sample(transport(10/3), [], input).jumpReason).toBe('scheduled');
  });
  test("incoming clip identity previews the same reset that its first live frame will use", () => {
    const runtime = new LiveScheduleRuntime<string>();
    const input = {controls:CONTROLS,sourceDurationSeconds:8,sourceKey:'clip-a'};
    runtime.configureTimeSampler(input);
    runtime.advance(transport(0), []);
    runtime.advance(transport(3.2), []);
    const current = runtime.getFrame();
    const preview = runtime.previewTimeSamplerSource(16,'clip-b')!;
    expect(runtime.getFrame()).toBe(current);
    expect(preview.sourceTimestampSeconds).toBe(0);
    runtime.configureTimeSampler({...input,sourceDurationSeconds:16,sourceKey:'clip-b'});
    const actual = runtime.advance(transport(3.2),[]).timeSampler;
    expect(actual.sourceTimestampSeconds).toBe(preview.sourceTimestampSeconds);
    expect(actual.jumpGeneration).toBe(preview.jumpGeneration);
  });
  test("previews an incoming clip's duration without advancing the live slice state", () => {
    const sampler = new LiveTimeSamplerSchedule();
    const input = {controls:CONTROLS,sourceDurationSeconds:8};
    sampler.sample(transport(0), [], input);
    const frame = transport(3.2), current = sampler.sample(frame, [], input);
    const incoming = {...input,sourceDurationSeconds:16};
    const preview = sampler.preview(frame, incoming);
    expect(preview.sourceTimestampSeconds).not.toBe(current.sourceTimestampSeconds);
    expect(sampler.preview(frame,incoming)).toEqual(preview);
    expect(sampler.sample(frame,[],input).sourceTimestampSeconds).toBe(current.sourceTimestampSeconds);
    const actual = sampler.sample(frame,[],incoming);
    expect(actual.sourceTimestampSeconds).toBe(preview.sourceTimestampSeconds);
    expect(actual.jumpGeneration).toBe(preview.jumpGeneration);
  });
  test("maps production controls to the frozen reducer contract", () => {
    expect(
      [10, 30, 50, 70, 90].map(jumpSizeBeatsFromControl),
    ).toEqual([0.25, 0.5, 1, 2, 4]);
    expect(timeSamplerParamsFromControls(CONTROLS, 8)).toMatchObject({
      sourceDurationSeconds: 8,
      sliceCount: 4,
      mode: "FWD",
      jumpSizeBeats: 1,
      loopCount: 1,
      accentMode: "LUM",
      randomSeed: 0x12345678,
    });
  });

  test("the rack groove moves the sampler's slice boundary", () => {
    // TIMESAMPLER ran on a straight grid regardless of the PGM rail, so the one
    // module whose whole job is landing on the beat ignored the groove. CONTROLS
    // size 50 is a 1-beat jump, so straight lands the first boundary on 1,
    // swing on 4/3 and dotted on 1.5.
    const boundaryFor = (feel: 0 | 1 | 2) =>
      createTimeSamplerState(
        transport(0),
        timeSamplerParamsFromControls(CONTROLS, 8, feel),
      ).nextState.nextBoundaryBeat;

    expect(boundaryFor(0)).toBeCloseTo(1, 4);
    expect(boundaryFor(1)).toBeCloseTo(4 / 3, 4);
    expect(boundaryFor(2)).toBeCloseTo(1.5, 4);
  });

  test("feel reaches the reducer params, defaulting to straight", () => {
    expect(timeSamplerParamsFromControls(CONTROLS, 8).feel).toBe(0);
    expect(timeSamplerParamsFromControls(CONTROLS, 8, 1).feel).toBe(1);
  });

  test("swapping the clip clears state that described the old one", () => {
    // This is the regression the duplicated runtime hid. Two copies of this
    // file existed; only the one the app did NOT import reset on a source
    // change, and `accent` is the LUM/RGB channel the shader reads. A stale
    // accent survives into the new clip and decays against a playhead that has
    // moved elsewhere, so the channel appears to work or not work depending on
    // whether the clip change landed mid-accent.
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      sourceKey: "clip-a",
    });
    runtime.advance(transport(0), []);
    expect(runtime.getFrame()).not.toBeNull();

    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      sourceKey: "clip-b",
    });
    expect(runtime.getFrame()).toBeNull();
  });

  test("reconfiguring the SAME clip keeps the frame", () => {
    // The reset must key on the clip, not on any reconfigure: AppLoop pushes
    // this input every frame, so resetting unconditionally would clear the
    // sampler continuously and it would never advance at all.
    const runtime = new LiveScheduleRuntime<string>();
    const input = {
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      sourceKey: "clip-a",
    };
    runtime.configureTimeSampler(input);
    runtime.advance(transport(0), []);
    const before = runtime.getFrame();

    runtime.configureTimeSampler({ ...input });
    expect(runtime.getFrame()).toBe(before);
  });

  test("preview and PGM read one centrally reduced frame", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
    });

    const advanced = runtime.advance(transport(0), []);
    const preview = runtime.getFrame();
    const pgm = runtime.getFrame();

    expect(preview).toBe(advanced);
    expect(pgm).toBe(advanced);
    expect(pgm?.timeSampler.jumpGeneration).toBe(0);
  });

  test("local consumer onset values cannot independently reduce shared state", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      onsetSensitivity: 0.5,
    });
    runtime.advance(transport(0), []);
    runtime.generatedTriggerEvents(transport(0), 0);

    const current = transport(0.5);
    const generated = runtime.generatedTriggerEvents(current, 1.5);
    const frame = runtime.advance(current, triggerEvents(generated));

    expect(generated).toEqual([
      { type: "onset-trigger", transportSeconds: 0.25 },
    ]);
    expect(runtime.getFrame()).toBe(frame);
  });

  test("an initial transport trigger is not dropped during schedule creation", () => {
    const schedule = new LiveTimeSamplerSchedule();
    schedule.sample(
      transport(0),
      [{ type: "midi-trigger", transportSeconds: 0 }],
      {
        controls: CONTROLS,
        sourceDurationSeconds: 8,
      },
    );
    const output = schedule.sample(transport(1), [], {
      controls: CONTROLS,
      sourceDurationSeconds: 8,
    });

    expect(output.jumpReason).toBe("forced");
    expect(output.jumpGeneration).toBe(1);
  });

  test("stopped presentation frames never advance source time", () => {
    const schedule = new LiveTimeSamplerSchedule();
    const input = {
      controls: CONTROLS,
      sourceDurationSeconds: 8,
    };
    const stopped = transport(0.5, {
      transportSeconds: 0.25,
      playing: false,
      discontinuityGeneration: 1,
    });
    const first = schedule.sample(stopped, [], input);
    const laterPresentation = schedule.sample(
      {
        ...stopped,
        presentationTimeSeconds: 10,
        performanceTimeSeconds: 10,
      },
      [],
      input,
    );

    expect(laterPresentation.sourceTimestampSeconds).toBe(
      first.sourceTimestampSeconds,
    );
    expect(laterPresentation.jumpGeneration).toBe(first.jumpGeneration);
  });

  test("central MIDI scanning emits one timestamped deterministic trigger", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      midiNotes: [{ time: 0.6 }],
      midiDurationSeconds: 2,
    });

    runtime.generatedTriggerEvents(transport(0), 0);
    const current = transport(1.5, { transportSeconds: 0.75 });
    const events = runtime.generatedTriggerEvents(current, 0);
    runtime.advance(transport(0), []);
    const frame = runtime.advance(current, triggerEvents(events));

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("midi-trigger");
    expect(events[0]?.transportSeconds).toBeCloseTo(0.6);
    expect(frame.timeSampler.jumpGeneration).toBe(1);
    expect(frame.timeSampler.jumpReason).toBeNull();

    const boundary = runtime.advance(transport(2), []);
    expect(boundary.timeSampler.jumpReason).toBe("forced");
    expect(boundary.timeSampler.activeSlice).toBe(2);
  });

  test("paused MIDI transport never emits a catch-up trigger", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      triggerKey: "part-a:1",
      midiNotes: [{ time: 0.6 }],
    });

    runtime.generatedTriggerEvents(transport(0), 0);
    expect(runtime.generatedTriggerEvents(transport(2, {
      transportSeconds: 1,
      playing: false,
    }), 0)).toEqual([]);
    expect(runtime.generatedTriggerEvents(transport(2.2, {
      transportSeconds: 1.1,
      playing: true,
    }), 0)).toEqual([]);
  });

  test("changing only the MIDI trigger route re-arms scanning without dropping the video frame", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      sourceKey: "clip-a",
      triggerKey: "part-a:1",
      midiNotes: [{ time: 0.6 }],
    });
    runtime.advance(transport(0), []);
    const before = runtime.getFrame();
    runtime.generatedTriggerEvents(transport(0), 0);

    runtime.configureTimeSampler({
      controls: CONTROLS,
      sourceDurationSeconds: 8,
      sourceKey: "clip-a",
      triggerKey: "part-b:0.4",
      midiNotes: [{ time: 0.7 }],
    });

    expect(runtime.getFrame()).toBe(before);
    expect(runtime.generatedTriggerEvents(transport(2, { transportSeconds: 1 }), 0)).toEqual([]);
  });
});

describe("central deterministic PGM schedule", () => {
  const sources = ["a", "b", "c", "d"] as const;

  test.each([0,1,2] as const)('distributes held steps without changing groove %i or skipping a manual cut',feel=>{
    const runtime=new LiveScheduleRuntime<string>();
    const config={active:'a',sources,queued:null,autoRandom:false,linear:true,intervalBeats:1,feel,queueIntervalBeats:4};
    const boundary=(n:number)=>feel===2?n*1.5:feel===1&&n%2?n+1/3:n;
    runtime.configurePgm({...config,skipPercent:50});
    runtime.advance(transport(0),[]);
    for(let n=1;n<=8;n++){
      expect(runtime.advance(transport(boundary(n)),[]).pgm.selected).toBe(n%2?null:'b');
    }
    runtime.configurePgm({...config,skipPercent:0});
    expect(runtime.advance(transport(boundary(9)),[]).pgm.selected).toBe('b');
    runtime.configurePgm({...config,skipPercent:100,queued:'d'});
    const queued=runtime.advance(transport(boundary(9)+.01),[]).pgm.queuedBoundaryBeat!;
    expect(runtime.advance(transport(queued),[]).pgm).toMatchObject({selected:'d',consumedQueued:true});
    runtime.configurePgm({...config,skipPercent:100});
    expect(runtime.advance(transport(queued+8),[]).pgm.selected).toBeNull();
  });

  test('every-other accents reach the real scheduler without replaying busy or skipped events', () => {
    const runtime = new LiveScheduleRuntime<string>();
    const midiNotes=compilePerformCutCues([{name:'mix',events:[.25,.75,1.25,1.75,2.25].map(time=>({time,strength:1}))}],.001,[],100,0,2);
    runtime.configurePgm({active:'a',sources,queued:null,autoRandom:false,linear:true,
      intervalBeats:.001,queueIntervalBeats:4,feel:0,midiNotes,canAutoAdvance:beat=>beat>=2});
    runtime.advance(transport(0),[]);
    expect(runtime.advance(transport(.5),[]).pgm.selected).toBeNull(); // busy first accent
    expect(runtime.advance(transport(1.5),[]).pgm.selected).toBeNull(); // skipped second
    expect(runtime.advance(transport(2.1),[]).pgm.selected).toBeNull(); // no deferred cut
    expect(runtime.advance(transport(2.5),[]).pgm).toMatchObject({selected:'b',midiCueSeconds:1.25});
    expect(runtime.advance(transport(3.5),[]).pgm.selected).toBeNull();
    expect(runtime.advance(transport(4.5),[]).pgm).toMatchObject({selected:'b',midiCueSeconds:2.25});
  });

  test('busy musical cues are consumed without a deferred cut; manual bar picks still land', () => {
    const runtime = new LiveScheduleRuntime<string>();
    const input = { active: 'a', sources, queued: null as string | null, autoRandom: false,
      linear: true, intervalBeats: .001, queueIntervalBeats: 4, feel: 0 as const,
      midiNotes: [{time: .25}, {time: .75}, {time: 1.25}],
      canAutoAdvance: (beat: number) => beat >= 2 };
    runtime.configurePgm(input);
    runtime.advance(transport(0), []);
    expect(runtime.advance(transport(.5), []).pgm.selected).toBeNull();
    expect(runtime.advance(transport(1.5), []).pgm.selected).toBeNull();
    expect(runtime.advance(transport(2.1), []).pgm.selected).toBeNull();
    expect(runtime.advance(transport(2.5), []).pgm.selected).toBe('b');
    runtime.configurePgm({...input, queued: 'd', canAutoAdvance: () => false});
    runtime.advance(transport(3), []);
    expect(runtime.advance(transport(4), []).pgm).toMatchObject({selected:'d', consumedQueued:true});
  });

  test("queued selection wins over auto-random in the shared advance", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configurePgm({
      active: "a",
      sources,
      queued: "c",
      autoRandom: true,
      intervalBeats: 1,
      feel: 0,
    });

    runtime.advance(transport(0), []);
    const boundary = runtime.advance(transport(1), []);

    expect(boundary.pgm.selected).toBe("c");
    expect(boundary.pgm.consumedQueued).toBe(true);
  });

  test("seeded auto switching replays identically under sparse sampling", () => {
    const run = () => {
      const runtime = new LiveScheduleRuntime<string>(0x12345678);
      runtime.configurePgm({
        active: "a",
        sources,
        queued: null,
        autoRandom: true,
        intervalBeats: 1,
        feel: 0,
      });
      runtime.advance(transport(0), []);
      return runtime.advance(transport(4), []).pgm;
    };

    expect(run()).toEqual(run());
  });

  test("next random source is knowable before the boundary without consuming it", () => {
    const runtime = new LiveScheduleRuntime<string>(0x12345678);
    runtime.configurePgm({
      active: "a",
      sources,
      queued: null,
      autoRandom: true,
      intervalBeats: 1,
      feel: 0,
    });

    runtime.advance(transport(0), []);
    const prepared = runtime.getPgmPreparation();
    const boundary = runtime.advance(transport(1), []);

    expect(prepared.boundaryBeat).toBe(1);
    expect(prepared.source).not.toBeNull();
    expect(boundary.pgm.selected).toBe(prepared.source);
  });

  test("discontinuity re-arms the next boundary without an immediate cut", () => {
    const runtime = new LiveScheduleRuntime<string>();
    runtime.configurePgm({
      active: "a",
      sources,
      queued: "b",
      autoRandom: false,
      intervalBeats: 4,
      feel: 0,
    });
    runtime.advance(transport(0), []);
    const seek = runtime.advance(
      transport(7.5, { discontinuityGeneration: 1 }),
      [],
    );

    expect(seek.pgm.selected).toBeNull();
    expect(seek.pgm.nextBoundaryBeat).toBe(8);
  });

  test("1BT swing RAND fires on long-then-short pair boundaries", () => {
    const runtime = new LiveScheduleRuntime<string>(0xdeadbeef);
    runtime.configurePgm({
      active: "a",
      sources,
      queued: null,
      autoRandom: true,
      intervalBeats: 1,
      feel: 1,
    });
    runtime.advance(transport(0), []);

    const atLong = runtime.advance(transport(4 / 3), []);
    expect(atLong.pgm.selected).not.toBeNull();
    expect(atLong.pgm.selected).not.toBe("a");

    runtime.configurePgm({
      active: atLong.pgm.selected ?? "b",
      sources,
      queued: null,
      autoRandom: true,
      intervalBeats: 1,
      feel: 1,
    });
    const atPair = runtime.advance(transport(2), []);
    expect(atPair.pgm.selected).not.toBeNull();
  });
});


describe('linear PGM ordering',()=>{
  test('a landed hand cut restarts an eight-beat RAND interval without disabling RAND',()=>{
    const runtime=new LiveScheduleRuntime<string>();
    const config={active:'a',sources:['a','b','c'],queued:null as string|null,autoRandom:true,intervalBeats:8,queueIntervalBeats:4,feel:0 as const};
    runtime.configurePgm(config);runtime.advance(transport(0),[]);
    runtime.configurePgm({...config,queued:'b'});runtime.advance(transport(1),[]);
    expect(runtime.advance(transport(4),[]).pgm).toMatchObject({selected:'b',consumedQueued:true,nextBoundaryBeat:12});
    runtime.configurePgm({...config,active:'b'});
    expect(runtime.advance(transport(8),[]).pgm.selected).toBeNull();
    expect(runtime.advance(transport(12),[]).pgm.selected).not.toBeNull();
  });
  test('prepares the next source, wraps and gives manual queued cuts priority across skipped boundaries',()=>{
    const runtime=new LiveScheduleRuntime<string>();
    const config={active:'a',sources:['a','c','d'],queued:null as string|null,autoRandom:false,linear:true,intervalBeats:1,feel:0 as const};
    runtime.configurePgm(config);runtime.advance(transport(0),[]);
    expect(runtime.getPgmPreparation().source).toBe('c');
    expect(runtime.advance(transport(1),[]).pgm.selected).toBe('c');
    runtime.configurePgm({...config,active:'d'});
    expect(runtime.advance(transport(2),[]).pgm.selected).toBe('a');
    runtime.configurePgm({...config,queued:'d'});
    expect(runtime.advance(transport(5),[]).pgm).toMatchObject({selected:'d',consumedQueued:true});
  });
  test('a single eligible clip takes over from a manual pick on the next grid line, then holds',()=>{
    const runtime = new LiveScheduleRuntime<string>();
    const config = { active: 'manual', sources: ['intro'], queued: null, autoRandom: false, linear: true, intervalBeats: 2, feel: 0 as const };
    runtime.configurePgm(config);
    runtime.advance(transport(0), []);
    expect(runtime.getPgmPreparation().source).toBe('intro');
    expect(runtime.advance(transport(1), []).pgm.selected).toBeNull();
    expect(runtime.advance(transport(2), []).pgm.selected).toBe('intro');
    runtime.configurePgm({ ...config, active: 'intro' });
    expect(runtime.getPgmPreparation().source).toBeNull();
    expect(runtime.advance(transport(4), []).pgm.selected).toBeNull();
  });
  test('zero or one already active source never creates automatic cuts',()=>{
    for(const sources of [[],['a']]){
      const runtime=new LiveScheduleRuntime<string>();runtime.configurePgm({active:'a',sources,queued:null,autoRandom:false,linear:true,intervalBeats:1,feel:0});
      runtime.advance(transport(0),[]);expect(runtime.getPgmPreparation().source).toBeNull();expect(runtime.advance(transport(4),[]).pgm.selected).toBeNull();
    }
  });
});

describe('PGM launch quantize (hand cuts land on the bar)', () => {
  test('a queued source waits for the next bar even with a 1-beat cadence, and reports where it lands', () => {
    const runtime = new LiveScheduleRuntime<string>();
    const config = { active: 'a', sources: ['a', 'b'], queued: null as string | null, autoRandom: true, linear: false, intervalBeats: 1, queueIntervalBeats: 4, feel: 0 as const };
    runtime.configurePgm(config);
    runtime.advance(transport(1.2), []);
    runtime.configurePgm({ ...config, queued: 'b' });
    const waiting = runtime.advance(transport(2.1), []).pgm;
    expect(waiting.queuedBoundaryBeat).toBe(4);
    expect(waiting.selected).toBeNull();
    expect(runtime.advance(transport(3.5), []).pgm.selected).toBeNull();
    const landed = runtime.advance(transport(4.01), []).pgm;
    expect(landed).toMatchObject({ selected: 'b', consumedQueued: true, queuedBoundaryBeat: null });
  });
});
