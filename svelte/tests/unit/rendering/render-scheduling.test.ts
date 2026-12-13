import { afterEach, describe, expect, test, vi } from 'vitest';
import { PGM_MONITOR_ID, WebGpuEngine, type CanvasBinding } from '$lib/rendering/webgpu/WebGpuEngine';
import type { TimelineFrame } from '$lib/transport';
import { PREVIEW_TARGET_FPS } from '$lib/platform/desktopPerformance';
import { videoPool } from '$lib/media/VideoPool';

afterEach(() => vi.restoreAllMocks());

function frame(contextTimeSeconds: number, fixedStepIndex: number, generation = 1, playing = false): TimelineFrame {
  return {
    contextTimeSeconds,
    positionSeconds: fixedStepIndex / 60,
    fixedStepIndex,
    generation,
    playing
  } as TimelineFrame;
}

function binding(moduleId: string, active = true): CanvasBinding {
  return {
    moduleId,
    active,
    color: [0.1, 0.2, 0.3],
    canvas: { width: 320, height: 180 }
  } as CanvasBinding;
}

function scheduledEngine(active = true) {
  const engine = new WebGpuEngine();
  const finish = vi.fn(() => ({} as GPUCommandBuffer));
  const submit = vi.fn();
  const createCommandEncoder = vi.fn(() => ({ finish }));
  const renderDiag = new Map<string, Record<string, unknown>>();
  const encodeBinding = vi.fn(
    (_: unknown, __: unknown, ___: unknown, moduleId: string, _sourceId?: string, _force?: boolean) => {
      renderDiag.set(moduleId, {});
    }
  );
  const bindings = new Map<string, CanvasBinding>([
    ['pgm', binding('transition', active)],
    ...Array.from({ length: 8 }, (_, index) => [
      `slot-${index}`,
      binding(`module-${index}`, active)
    ] as [string, CanvasBinding])
  ]);
  Object.assign(engine, {
    device: { createCommandEncoder, queue: { submit } },
    bindings,
    renderDiag,
    encodeBinding
  });
  return { engine, encodeBinding, createCommandEncoder, submit, bindings };
}

describe('bounded WebGPU render scheduling', () => {
  test('repaints a resident source once its bank becomes ready on a stopped clock', () => {
    const { engine, encodeBinding } = scheduledEngine();
    let ready = false;
    engine.setOwnedVideoFrames(id => id === 'slot-0' && ready ? {
      view: {} as GPUTextureView, pts: 0, clipSeconds: 0, frameId: 1, width: 1280, height: 720
    } : null);
    engine.renderAll(frame(0, 0));
    encodeBinding.mockClear();
    ready = true;
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).toHaveBeenCalledOnce();
    expect(encodeBinding.mock.calls[0].slice(3)).toEqual(['module-0', 'slot-0', true]);
    encodeBinding.mockClear();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();
  });

  test('resident Perform presents each audible output frame once despite hardware clock jitter',()=>{
    const {engine,encodeBinding}=scheduledEngine();
    engine.setOwnedVideoFrames(()=>null);
    const outputs:number[]=[];
    for(let i=0;i<120;i++){
      const position=.002+i/120+.003*Math.sin(i);
      encodeBinding.mockClear();
      engine.renderAll({...frame(i/120,Math.floor(position*60),1,true),positionSeconds:position});
      if(encodeBinding.mock.calls.some(call=>call[3]==='transition'))outputs.push(Math.floor(position*24));
    }
    expect(outputs.length).toBeGreaterThanOrEqual(24);
    expect(new Set(outputs).size).toBe(outputs.length);
  });

  test.each([24,30,60])('Timing presents every selected %i fps song tick once despite hardware clock jitter',fps=>{
    const {engine,encodeBinding}=scheduledEngine();
    engine.setTimingTextures(()=>null,fps);
    const expected=new Set<number>(),outputs:number[]=[];
    for(let i=0;i<120;i++){
      const position=.002+i/120+.003*Math.sin(i);
      const tick=Math.floor(position*fps+1e-6);expected.add(tick);
      encodeBinding.mockClear();
      engine.renderAll({...frame(i/120,Math.floor(position*60),1,true),positionSeconds:position});
      if(encodeBinding.mock.calls.some(call=>call[3]==='transition'))outputs.push(tick);
    }
    expect(outputs).toEqual([...expected]);
  });

  test('caps PGM and previews at the 24 fps output cadence', () => {
    const { engine, encodeBinding } = scheduledEngine();

    // Drive one second of 60fps display frames. PGM and previews share the
    // 24fps output cadence: running the full-resolution program effect at the
    // display refresh rate only repeats source frames and can starve decoding.
    // Counting over a second keeps this honest if the budget changes.
    const DISPLAY_FPS = 60;
    for (let i = 0; i < DISPLAY_FPS; i++) engine.renderAll(frame(i / DISPLAY_FPS, i));

    const rendered = encodeBinding.mock.calls.map((call) => call[3] as string);
    expect(rendered.filter((id) => id === 'transition')).toHaveLength(
      PREVIEW_TARGET_FPS
    );
    for (let slot = 0; slot < 8; slot++) {
      expect(rendered.filter((id) => id === `module-${slot}`)).toHaveLength(
        PREVIEW_TARGET_FPS
      );
    }

    const cadence = engine.getRenderDiagnostics()['slot-0'];
    expect(cadence).toMatchObject({ bindingId: 'slot-0', targetFps: PREVIEW_TARGET_FPS });
    expect(cadence?.renderCount).toBe(PREVIEW_TARGET_FPS);
    expect(cadence?.frameIntervalMs).toBeGreaterThanOrEqual(1000 / PREVIEW_TARGET_FPS);
    expect(cadence?.frameIntervalMs).toBeLessThanOrEqual(
      1000 / PREVIEW_TARGET_FPS + 1000 / DISPLAY_FPS
    );
    expect(engine.getRenderDiagnostics().pgm).toMatchObject({
      bindingId: 'pgm',
      targetFps: PREVIEW_TARGET_FPS,
      renderCount: PREVIEW_TARGET_FPS
    });
  });

  test('the first frame renders every binding', () => {
    const { engine, encodeBinding, submit } = scheduledEngine();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).toHaveBeenCalledTimes(9);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  test('keeps changing effect and decode state within the 24 fps playing cadence', () => {
    const { engine, encodeBinding } = scheduledEngine();
    const video = { currentTime: 0 } as HTMLVideoElement;
    let decoded = true;
    vi.spyOn(videoPool, 'get').mockImplementation(id => id === 'slot-1' ? video : undefined);
    vi.spyOn(videoPool, 'hasReadyFrame').mockImplementation(id => id === 'slot-1' && decoded);

    for (let i = 0; i < 60; i++) {
      decoded = i % 2 === 0;
      engine.setModuleParams('transition', { triggerAge: i / 60 });
      engine.renderAll(frame(i / 60, i, 1, true));
    }

    expect(encodeBinding.mock.calls.filter(call => call[3] === 'transition')).toHaveLength(24);
    expect(encodeBinding.mock.calls.filter(call => call[4] === 'slot-1')).toHaveLength(24);
  });

  test('uses the selected Timing output cadence and restores 24 fps in Perform', () => {
    const { engine, encodeBinding } = scheduledEngine();
    engine.setTimingTextures(() => null, 30);
    for (let i = 0; i < 60; i++) engine.renderAll(frame(i / 60, i, 1, true));
    expect(encodeBinding.mock.calls.filter(call => call[3] === 'transition')).toHaveLength(30);

    encodeBinding.mockClear();
    engine.setTimingTextures(null);
    for (let i = 60; i < 120; i++) engine.renderAll(frame(i / 60, i, 1, true));
    expect(encodeBinding.mock.calls.filter(call => call[3] === 'transition')).toHaveLength(24);
  });

  test('renders sparse previews only after logical input changes', () => {
    const { engine, encodeBinding } = scheduledEngine();
    engine.renderAll(frame(0, 4));

    encodeBinding.mockClear();
    engine.renderAll(frame(0.1, 4));
    expect(encodeBinding).not.toHaveBeenCalled();

    engine.setModuleParams('module-3', { mix: 75 });
    encodeBinding.mockClear();
    engine.renderAll(frame(0.2, 4));
    expect(encodeBinding).toHaveBeenCalledOnce();
    expect(encodeBinding.mock.calls.map((call) => call[3])).toEqual(['module-3']);
  });

  test('renders a PGM cut immediately even inside the cadence interval', () => {
    const { engine, encodeBinding } = scheduledEngine();
    engine.renderAll(frame(0, 0, 1, true));

    encodeBinding.mockClear();
    engine.setPgmLiveModule('module-4', 'slot-4');
    engine.renderAll(frame(0.01, 1, 1, true));

    expect(encodeBinding.mock.calls.map((call) => [call[3], call[4]])).toContainEqual([
      'module-4',
      'slot-4'
    ]);
  });

  test('repaints a stopped preview, effect pass forced, once its effect pipeline lands', () => {
    const { engine, encodeBinding } = scheduledEngine();
    let ready = false;
    Object.assign(engine, { modePipelines: { isReady: () => ready } });

    // Transport stopped: context time and fixed step never advance, so the
    // cadence gate alone would hold the dry-fallback frame forever.
    engine.renderAll(frame(0, 0));
    engine.renderAll(frame(0, 0));
    encodeBinding.mockClear();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();

    ready = true;
    encodeBinding.mockClear();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).toHaveBeenCalledTimes(9);
    expect(encodeBinding.mock.calls.every((call) => call[5] === true)).toBe(true);

    encodeBinding.mockClear();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();
  });

  test('repaints a newly decoded stopped source once without a clock or parameter change', () => {
    const { engine, encodeBinding } = scheduledEngine();
    const video = { currentTime: 0, seeking: false, readyState: 1, videoWidth: 0, videoHeight: 0 } as HTMLVideoElement;
    vi.spyOn(videoPool, 'get').mockImplementation(id => id === 'slot-0' ? video : undefined);
    vi.spyOn(videoPool, 'hasReadyFrame').mockImplementation(id => id === 'slot-0' && video.readyState >= 2 && video.videoWidth > 0);
    engine.renderAll(frame(0, 0));
    encodeBinding.mockClear();

    Object.assign(video, { readyState: 4, videoWidth: 1280, videoHeight: 720 });
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).toHaveBeenCalledOnce();
    expect(encodeBinding.mock.calls[0].slice(3)).toEqual(['module-0', 'slot-0', true]);

    encodeBinding.mockClear();
    for (let i = 0; i < 10; i++) engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();
  });

  test('repaints an equally ready replacement in the same stopped slot once', () => {
    const { engine, encodeBinding } = scheduledEngine();
    let video = { currentTime: 0, seeking: false, readyState: 4, videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    vi.spyOn(videoPool, 'get').mockImplementation(id => id === 'slot-0' ? video : undefined);
    vi.spyOn(videoPool, 'hasReadyFrame').mockImplementation(id => id === 'slot-0');
    engine.renderAll(frame(0, 0));
    encodeBinding.mockClear();

    video = { ...video };
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).toHaveBeenCalledOnce();
    expect(encodeBinding.mock.calls[0].slice(3)).toEqual(['module-0', 'slot-0', true]);

    encodeBinding.mockClear();
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();
  });

  test('keeps the playback cadence cap as ready video frames advance', () => {
    const { engine, encodeBinding } = scheduledEngine();
    const video = { currentTime: 0, seeking: false, readyState: 4, videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    vi.spyOn(videoPool, 'get').mockImplementation(id => id === 'slot-0' ? video : undefined);
    vi.spyOn(videoPool, 'hasReadyFrame').mockImplementation(id => id === 'slot-0');
    for (let i = 0; i < 60; i++) {
      video.currentTime = i / 60;
      engine.renderAll(frame(i / 60, i));
    }
    expect(encodeBinding.mock.calls.filter(call => call[4] === 'slot-0')).toHaveLength(PREVIEW_TARGET_FPS);
  });

  test('presents the stopped program once on a new or reactivated Arrange monitor', () => {
    const {engine,bindings,submit,encodeBinding,createCommandEncoder}=scheduledEngine();
    const still=frame(0,0);
    engine.renderAll(still);
    submit.mockClear();
    encodeBinding.mockClear();
    engine.setCanvasActive('pgm',false);

    const draw=vi.fn();
    const pass={draw, setPipeline:vi.fn(), setBindGroup:vi.fn(), end:vi.fn()};
    createCommandEncoder.mockImplementation(()=>({finish:vi.fn(),beginRenderPass:()=>pass}));
    const view={} as GPUTextureView;
    const get=vi.fn(()=>({}));
    Object.assign(engine,{sampler:{},blitBindGroupCache:{get}});
    const monitor=()=>Object.assign(binding(PGM_MONITOR_ID),{
      context:{getCurrentTexture:()=>({createView:()=>({})})}
    });
    bindings.set(PGM_MONITOR_ID, monitor());
    engine.renderAll(still);
    expect(submit).not.toHaveBeenCalled(); // No finished program image yet.
    Object.assign(engine,{pgmOutputView:view});
    engine.renderAll(still);
    engine.renderAll(still);
    expect(get).toHaveBeenCalledWith(view,expect.any(Function));
    expect(draw).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();

    engine.setCanvasActive(PGM_MONITOR_ID,false);
    engine.renderAll(still);
    expect(submit).toHaveBeenCalledOnce();
    engine.setCanvasActive(PGM_MONITOR_ID,true);
    engine.renderAll(still);
    engine.setCanvasActive(PGM_MONITOR_ID,true);
    engine.renderAll(still);
    expect(submit).toHaveBeenCalledTimes(2);
    bindings.set(PGM_MONITOR_ID, monitor()); // New backing store on resize.
    engine.renderAll(still);
    engine.renderAll(still);
    expect(draw).toHaveBeenCalledTimes(3);
    expect(submit).toHaveBeenCalledTimes(3);
    expect(encodeBinding).not.toHaveBeenCalled();
  });

  test('never encodes inactive bindings and avoids empty command submissions', () => {
    const { engine, encodeBinding, createCommandEncoder, submit, bindings } = scheduledEngine(false);
    engine.renderAll(frame(0, 0));
    expect(encodeBinding).not.toHaveBeenCalled();
    expect(createCommandEncoder).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();

    bindings.get('pgm')!.active = true;
    engine.renderAll(frame(1 / 60, 1));
    expect(encodeBinding).toHaveBeenCalledOnce();
  });

  test('makes identical scheduling decisions for identical timeline sequences', () => {
    const first = scheduledEngine();
    const second = scheduledEngine();
    const sequence = [frame(0, 0), frame(0.01, 1), frame(0.05, 3), frame(0.1, 6, 2)];

    for (const next of sequence) {
      first.engine.renderAll(next);
      second.engine.renderAll(next);
    }

    expect(first.encodeBinding.mock.calls.map((call) => call[3]))
      .toEqual(second.encodeBinding.mock.calls.map((call) => call[3]));
  });
});
