import { OutputPass } from './OutputPass';
import { liveRack, outputRevision, usesMaps } from '$lib/modules/outputRack';
import { mapTime, sourceForMap, mapRevision } from '$lib/media/maps/mapAtlas';
import { drivenInserts, outputAttack } from '$lib/modules/musicDrive';
import { liveMusic, musicRevision } from '$lib/stores/outputMusic';
import { program, revision } from '$lib/studio/session';
import { StudioCompositor } from '$lib/studio/compositor';
import { RACK_SLOT_IDS } from '$lib/modules/rackSlots';
import {
  getPreferredCanvasFormat,
  getSharedWebGpuDevice,
  onSharedWebGpuDeviceLost
} from './SharedGpuDevice';
import { SHADER_EFFECT_MODE } from './shaders/moduleFx.wgsl';
import { ModePipelineCache, type FxVariant } from './ModePipelineCache';
import { detectFxCapabilities, type FxCapabilities } from './FxCapabilities';
import { FxUniformWriter, FX_UNIFORM_BYTES } from './FxUniforms';
import { IdleBindGroupCache } from './BindGroupCache';
import { BLIT_WGSL, advanceFeedbackTo, createFeedbackPair, createFeedbackPlaceholder, feedbackReadView, feedbackWriteView, swapFeedback, type FeedbackPair } from './feedback';
import { getModuleDef } from '$lib/modules/catalog';
import { parseAccentColor } from '$lib/modules/registry';
import { videoPool } from '$lib/media/VideoPool';
import type { TimelineFrame } from '$lib/transport';
import type { WebGpuRenderDiagnostics } from '$lib/engine/contracts';
import { resolveVideoSamplePath } from '$lib/qa/proofEnvironment';
import { LOOP_SEAM_SECONDS, VideoTextureCache } from './VideoTextureCache';
import { BlitBindGroupCache } from './BindGroupCache';
import { isTauriRuntime } from '$lib/platform/runtime';
import { PREVIEW_TARGET_FPS } from '$lib/platform/desktopPerformance';
import { latencyMarkNow, recordLatencySince } from '$lib/qa/performance';
import { timingView, type TimingTextureProvider } from '$lib/runtime/timing/contracts';
import type { OwnedVideoFrameProvider } from './OwnedVideoFrame';

export interface ModuleRenderParams {
  mix?: number;
  p0?: number;
  p1?: number;
  p2?: number;
  p3?: number;
  accent?: number;
  /** Live signal from the JS transport the shader can't derive on its own —
      speedramp passes the current playback rate here (1 = normal). */
  aux1?: number;
  /** Second live signal: speedramp cycle phase (0-1). */
  aux2?: number;
  /** Third and fourth live signals. LEAK sends BLADES and SQUEEZE. */
  aux3?: number;
  aux4?: number;
  /**
   * Beats since this module's last MIDI note or manual FIRE, or negative to
   * follow the transport's beat grid (the default).
   *
   * Expressed as an age rather than as an envelope so the shader's beatPulse
   * can substitute it for beatPhase directly and each effect keeps its own
   * decay sharpness. See the beatPulse note in moduleFx.wgsl.ts.
   */
  triggerAge?: number;
  /** Captured strength of the accepted musical action; busy notes cannot change it. */
  triggerStrength?: number;
  /** Rack groove from the PGM rail: 0 straight, 1 swing, 2 dotted. */
  feel?: number;
}

export interface FrameContext {
  beat: number;
  beatPhase: number;
  bpm: number;
  playing: boolean;
  amplitude: number;
  bassAmp: number;
  /**
   * Onset strength: positive spectral flux on the low end, fast attack and a
   * quick decay. Distinct from bassAmp, which is a smoothed LEVEL and therefore
   * cannot fire anything — it says how loud the low end is, never that a hit
   * just landed. Effects that want to trigger on the music need this one.
   */
  onsetAmp?: number;
  /**
   * Low-end level normalised against a decaying running peak, so it spans 0..1
   * regardless of how hot the track is mastered. Raw bassAmp measures around
   * 0.02-0.13 on this engine, so effects scaling by it directly barely move.
   */
  bassNorm?: number;
  /** High-band energy, for effects whose character should follow the top end. */
  highAmp?: number;
  pitchSemitones?: number;
  feedbackMix?: number;
  timeline?: TimelineFrame;
}

export interface CanvasBinding {
  bindingId: string;
  canvas: HTMLCanvasElement;
  context: GPUCanvasContext;
  pipeline: GPURenderPipeline;
  idlePipeline: GPURenderPipeline;
  blitPipeline: GPURenderPipeline;
  uniformBuffer: GPUBuffer;
  bindGroup: GPUBindGroup;
  bindGroupLayout: GPUBindGroupLayout;
  idleBindGroupLayout: GPUBindGroupLayout;
  blitBindGroupLayout: GPUBindGroupLayout;
  color: [number, number, number];
  /** Effect identity may hot-swap without changing this binding's source. */
  effectModuleId: string;
  /** @deprecated Compatibility alias for injected bindings. */
  moduleId?: string;
  /** Stable media/decode identity. Rack canvases use their canvas id. */
  sourceId: string;
  feedback: FeedbackPair;
  placeholderFeedback: GPUTexture;
  placeholderFeedbackView: GPUTextureView;
  active: boolean;
  /** A newly attached or revealed Arrange monitor has no picture yet. */
  monitorPresented?: boolean;
}

interface BindingScheduleState {
  lastOutputFrame: string;
  lastProgramFrame: TimelineFrame|null;
  lastRenderContextTimeSeconds: number;
  nextRenderContextTimeSeconds: number;
  lastChangeKey: string;
  /** The state half of lastChangeKey — what the binding shows, not how far the
      timeline has advanced. Tracked separately so a swap can bypass cadence. */
  lastStateKey: string;
  renderCount: number;
  skippedRenderCount: number;
  lastFrameIntervalMs: number | null;
}

/** Modules that remap source time and seek often — external imports flash black. */
const PERSISTENT_VIDEO_CACHE_MODULES = new Set(['timesampler', 'speedramp']);
const LOOP_SEAM_CAPTURE_EXCLUDED_MODULES = new Set(['speedramp', 'stutter', 'timesampler']);

/** Refresh the last-good-frame copy inside this window on both sides of an
 * HTMLVideo loop wrap, where the decoder can briefly report no current frame.
 * The cover frame guarantees the seam shows the clip's last real frame instead
 * of a black flash or the idle test card. */
const LOOP_SEAM_COVER_WINDOW_SECONDS = 0.3;
const LOOP_SEAM_CACHE_SECONDS = LOOP_SEAM_SECONDS;

/** How far into a clip a source still counts as "just wrapped" for the purpose
 * of a PGM cut. Cutting onto a source in this window can import an external
 * texture that is still empty even though the element reports
 * HAVE_ENOUGH_DATA, which presents as a single black program frame. Inside the
 * window the cut renders from the cached last-good frame for one frame
 * instead; the next frame takes the live external texture as usual.
 *
 * The window is generous because the cover costs exactly one frame — it is
 * gated on the pending-cut marker, which clears as soon as PGM renders — and
 * because the cache is known fresh here, having been refreshed on the way out
 * of the previous loop. Worst case a cut shows the previous loop's final frame
 * for one refresh instead of the true frame, which is imperceptible; the
 * alternative is a full black frame, which is not. */
const LOOP_SEAM_CUT_COVER_SECONDS = 1;

/** Cover granted at every wrap, cut or not — the same empty external texture the
 * cut cover handles is presented at the end of every clip. Counted in frames,
 * not seconds: a wrap has no pending-cut marker to clear it, so a time window
 * would hold the clip's first second on its previous last frame. */
const LOOP_WRAP_COVER_FRAMES = 2;

/** Frames to hold the cached last-good frame after a PGM source change. */
const PGM_CUT_COVER_FRAMES = 2;

/** Frames to hold the cached last-good frame after a seek completes. The decoder
 * can report HAVE_ENOUGH_DATA while the external texture is still empty. */
const SEEK_GAP_COVER_FRAMES = 2;

/** Backward jump in currentTime that counts as a wrap rather than float jitter.
 * A backward seek trips this too, which is correct — same empty-texture window. */
const LOOP_WRAP_DETECT_EPSILON_SECONDS = 0.01;
/** Canvas id of a monitor that mirrors PGM's finished frame (ARRANGE). */
export const PGM_MONITOR_ID = 'pgm-monitor';

/** WKWebView can accept GPUExternalTexture imports yet present them as black.
 * Desktop therefore uses an explicit GPUTexture copy for every module; web
 * keeps the lower-overhead external-texture path except where persistence is
 * part of the effect contract. */
export function shouldUsePersistentVideoTexture(moduleId: string, tauri = isTauriRuntime()) {
  return tauri || PERSISTENT_VIDEO_CACHE_MODULES.has(moduleId);
}

export class WebGpuEngine {
  private previewCadenceFps = PREVIEW_TARGET_FPS;
  private device: GPUDevice | null = null;
  private format: GPUTextureFormat = 'bgra8unorm';
  private bindings = new Map<string, CanvasBinding>();
  private renderDiag = new Map<string, WebGpuRenderDiagnostics>();
  private renderParams = new Map<string, ModuleRenderParams>();
  private renderParamVersions = new Map<string, number>();
  private bindingSchedule = new Map<string, BindingScheduleState>();
  private videoIdentities = new WeakMap<HTMLVideoElement, number>();
  private nextVideoIdentity = 0;
  /** Pending PGM source change awaiting its first submitted frame, for cut-latency QA. */
  private pendingPgmCut: { at: number; sourceId: string } | null = null;
  /** Monotonic count of frames that actually encoded work, used to bound seam cover. */
  private frameIndex = 0;
  /** Per-source loop-wrap state: last observed time, and the frame index through
   * which this source's seam still renders from the cached last-good frame. */
  private loopWrapCover = new Map<string, {
    lastTime: number;
    lastTarget: number | null;
    coverUntilFrame: number;
    hasWrapped: boolean;
  }>();
  private seekGapCover = new Map<string, { wasSeeking: boolean; coverUntilFrame: number }>();
  /** Per-source PGM cut cover budget — holds last-good frame across the cut. */
  private pgmCutCover = new Map<string, number>();
  private taskExternalTextures: Map<HTMLVideoElement, GPUExternalTexture> | null = null;
  private videoTextureCache = new VideoTextureCache();
  private pgmLiveModuleId = 'transition';
  private pgmLiveSourceId = 'top-0';
  /** PGM's last finished frame, for the monitor. */
  private pgmOutputView: GPUTextureView | null = null;
  private inserts?:OutputPass;
  private studio?:StudioCompositor;
  private studioOutput?:GPUTexture;
  private studioView?:GPUTextureView;
  private timingTextures: TimingTextureProvider | null = null;
  private ownedVideoFrames: OwnedVideoFrameProvider | null = null;
  private timingVersion = 0;
  private paused = false;
  private frameCtx: FrameContext = {
    beat: 0,
    beatPhase: 0,
    bpm: 128,
    playing: false,
    amplitude: 0,
    bassAmp: 0
  };
  private sampler: GPUSampler | null = null;
  private blitPipeline: GPURenderPipeline | null = null;
  private blitBindGroupLayout: GPUBindGroupLayout | null = null;
  /** The module FX shader is ~100KB of WGSL and every canvas used to compile
   * its own copy of it plus the idle derivation, so a desktop rack paid 22
   * compilations of two identical programs before the first frame. Nothing in
   * either pipeline varies per canvas — both render into an offscreen
   * rgba8unorm feedback target, not the swapchain — so they are built once
   * here and shared by every binding. Only the blit pipeline touches
   * this.format, and it was already shared.
   *
   * On the phone this is also what a resize costs: PGM reattaches to follow
   * its box, so a URL bar collapsing used to recompile both programs mid
   * performance.
   *
   * They are further split per effect mode — see ModePipelineCache. On devices
   * accepting owned views in external bindings, both variants share one
   * pipeline per mode. The two fields below retain the legacy dry fallbacks. */
  private modePipelines: ModePipelineCache | null = null;
  private fxCapabilities: FxCapabilities = { immediates: false, sharedTextures: false };
  private uniformWriters = new WeakMap<GPUBuffer, FxUniformWriter>();
  private modePipelinesPromise: Promise<void> | null = null;
  private fxBindGroupLayout: GPUBindGroupLayout | null = null;
  private fxIdleBindGroupLayout: GPUBindGroupLayout | null = null;
  private fxPipeline: GPURenderPipeline | null = null;
  private fxIdlePipeline: GPURenderPipeline | null = null;
  private placeholderFeedback: GPUTexture | null = null;
  private placeholderFeedbackView: GPUTextureView | null = null;
  private idleBindGroupCache = new IdleBindGroupCache();
  private blitBindGroupCache = new BlitBindGroupCache();
  private initPromise: Promise<boolean> | null = null;
  private unsubscribeDeviceLost: (() => void) | null = null;
  /** Bumped on every device loss so a canvas can tell it must re-attach. */
  private deviceGeneration = 0;
  private readonly deviceLostListeners = new Set<() => void>();

  /**
   * The current device incarnation. A canvas that attached under an earlier one
   * holds nothing usable; comparing this is how it knows without being told.
   */
  get generation() {
    return this.deviceGeneration;
  }

  /**
   * Called after the GPU device has been lost and everything built from it has
   * been dropped. Canvases re-attach from here; the engine cannot do it for
   * them because it does not own their elements.
   */
  onDeviceLost(listener: () => void) {
    this.deviceLostListeners.add(listener);
    return () => this.deviceLostListeners.delete(listener);
  }

  /**
   * Forget everything the lost device produced.
   *
   * Every binding's pipelines, buffers and textures died with it, and calling
   * destroy() on any of them is at best pointless and at worst an error, so
   * they are dropped rather than torn down. Clearing `initPromise` is what lets
   * the next init() acquire a fresh device instead of resolving to the memo of
   * the dead one.
   */
  private handleDeviceLost() {
    this.inserts?.dispose();this.inserts=undefined;
    this.device = null;
    this.initPromise = null;
    this.sampler = null;
    this.blitPipeline = null;
    this.blitBindGroupLayout = null;
    this.modePipelines?.dispose();
    this.modePipelines = null;
    this.modePipelinesPromise = null;
    this.fxCapabilities = { immediates: false, sharedTextures: false };
    this.uniformWriters = new WeakMap();
    this.fxPipeline = null;
    this.fxIdlePipeline = null;
    this.fxBindGroupLayout = null;
    this.fxIdleBindGroupLayout = null;
    this.placeholderFeedback = null;
    this.placeholderFeedbackView = null;
    this.bindings.clear();
    this.bindingSchedule.clear();
    this.renderDiag.clear();
    this.loopWrapCover.clear();
    this.seekGapCover.clear();
    this.pgmCutCover.clear();
    // destroy() on a resource of a lost device is a defined no-op, so the
    // normal teardown is safe here and keeps the cache's own bookkeeping right.
    this.videoTextureCache.dispose();
    this.pgmOutputView = null;
    this.idleBindGroupCache.clear();
    this.blitBindGroupCache.clear();
    this.deviceGeneration += 1;
    for (const listener of [...this.deviceLostListeners]) {
      try {
        listener();
      } catch (err) {
        console.error('[webgpu] device-lost re-attach threw:', err);
      }
    }
  }

  /** Idempotent, race-safe init: concurrent callers share one in-flight attempt. */
  async init(): Promise<boolean> {
    if (this.device) return true;
    if (!this.initPromise) this.initPromise = this.initOnce();
    return this.initPromise;
  }

  private async initOnce(): Promise<boolean> {
    this.device = await getSharedWebGpuDevice();
    if (!this.device) return false;
    this.unsubscribeDeviceLost?.();
    this.unsubscribeDeviceLost = onSharedWebGpuDeviceLost((info) => {
      console.warn(`[webgpu] device lost (${info.reason || 'unknown'}): ${info.message}`);
      this.handleDeviceLost();
    });
    this.format = getPreferredCanvasFormat();
    this.sampler = this.device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.placeholderFeedback = createFeedbackPlaceholder(this.device);
    this.placeholderFeedbackView = this.placeholderFeedback.createView();

    const blitModule = this.device.createShaderModule({ code: BLIT_WGSL });
    this.blitBindGroupLayout = this.device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} }
      ]
    });
    this.blitPipeline = this.device.createRenderPipeline({
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.blitBindGroupLayout] }),
      vertex: { module: blitModule, entryPoint: 'vertexMain' },
      fragment: {
        module: blitModule,
        entryPoint: 'fragmentMain',
        targets: [{ format: this.format }]
      },
      primitive: { topology: 'triangle-list' }
    });
    const device=this.device,generation=this.deviceGeneration;
    // A silent opening can leave the output shader cold until the first
    // vocal or drum hit. Build it alongside the catalog before enabling Play.
    const inserts=OutputPass.prepare(device,this.format).then(pass=>{
      if(this.device!==device||generation!==this.deviceGeneration||this.inserts)pass.dispose();
      else this.inserts=pass;
    }).catch(error=>{
      if(this.device===device&&generation===this.deviceGeneration)
        console.warn('[webgpu] insert warmup failed, retrying on first use',error);
    });
    await Promise.all([this.ensureModulePipelines(device),inserts]);
    return this.device===device&&generation===this.deviceGeneration;
  }

  /**
   * Build the shared module-FX programs. Called once from init so the cost
   * lands during device acquisition rather than on the first canvas attach.
   *
   * Resolves once every effect's pipeline has settled (built or failed);
   * `fxPipelineWarmup` reports how far that has got. A mode that failed keeps
   * the dry fallback until a later get() rebuilds it.
   */
  private ensureModulePipelines(device: GPUDevice): Promise<void> {
    if (this.modePipelinesPromise) return this.modePipelinesPromise;
    const generation = this.deviceGeneration;
    this.modePipelinesPromise = (async () => {
      const detected = await detectFxCapabilities(device);
      const attempts = detected.immediates || detected.sharedTextures
        ? [detected, { immediates: false, sharedTextures: false }]
        : [detected];
      for (const capabilities of attempts) {
        if (generation !== this.deviceGeneration || this.device !== device) return;
        this.fxBindGroupLayout = device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, externalTexture: {} },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} }
          ]
        });
        this.fxIdleBindGroupLayout = capabilities.sharedTextures ? this.fxBindGroupLayout : device.createBindGroupLayout({
          entries: [
            { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} }
          ]
        });
        const cache = new ModePipelineCache(device, {
          video: this.fxBindGroupLayout,
          idle: this.fxIdleBindGroupLayout
        }, capabilities);
        this.modePipelines = cache;
        // Wait for every effect, not just the dry pair. Rendering on the dry
        // fallback meant the first frame — often the only frame while the
        // transport is stopped — showed the bare test card with no effect, and
        // nothing repainted it once the real pipeline landed. The builds are async
        // and parallel (~3s cold), so this costs no GPU-process stall, and the
        // splash already holds until warmup settles.
        await cache.warmAll();
        // A device loss mid-build replaces the cache; never install stale results.
        if (this.modePipelines !== cache || generation !== this.deviceGeneration) return;
        const video = cache.isReady('video', 0) ? cache.get('video', 0) : null;
        const idle = cache.isReady('idle', 0) ? cache.get('idle', 0) : null;
        if (cache.readyCount === cache.totalCount && video && idle) {
          this.fxCapabilities = capabilities;
          this.fxPipeline = video;
          this.fxIdlePipeline = idle;
          return;
        }
        cache.dispose();
        this.modePipelines = null;
        if (capabilities.immediates || capabilities.sharedTextures) {
          console.warn('[webgpu] optimized FX catalog incomplete; retrying the legacy WebGPU paths');
        } else {
          console.error('[webgpu] FX catalog failed to build; the next attach retries');
        }
      }
      this.modePipelinesPromise = null;
    })().catch((error) => {
      // A stale device's rejection must not tear down its replacement.
      if (generation === this.deviceGeneration && this.device === device) {
        this.modePipelines?.dispose();
        this.modePipelines = null;
        this.modePipelinesPromise = null;
        console.error('[webgpu] FX pipeline setup failed; the next attach retries', error);
      }
      // attachCanvas reports false when no FX pipeline is ready. Its mounted
      // callers do not catch setup rejections, so retain that non-throwing path.
    });
    return this.modePipelinesPromise;
  }

  /** The pipeline for this binding's effect, or `pipeline` (the binding's own
   * dry one) while the effect's is still compiling or there is no cache, as
   * for injected test bindings. The variant comes from the encode branch that
   * picked the bind group, so pipeline and bind group layout always agree. */
  private pipelineForMode(variant: FxVariant, pipeline: GPURenderPipeline, mode: number) {
    if (!this.modePipelines) return pipeline;
    return this.modePipelines.get(variant, mode) ?? pipeline;
  }

  /** True once at least one binding has been encoded and submitted. */
  get hasRenderedFrame() {
    return this.frameIndex > 0;
  }

  /** How far the per-effect pipelines have got. The splash holds until this
      settles so the first frame the user sees already has its effects. */
  get fxPipelineWarmup() {
    const cache = this.modePipelines;
    return cache
      ? { settled: cache.settledCount, ready: cache.readyCount, total: cache.totalCount, frame: this.frameIndex }
      : { settled: 0, ready: 0, total: 0, frame: this.frameIndex };
  }

  /** The element a binding draws into — the PGM monitor is what export records. */
  getCanvas(id: string): HTMLCanvasElement | null {
    return this.bindings.get(id)?.canvas ?? null;
  }

  /** How many canvases have registered. */
  get boundCanvasCount() {
    return this.bindings.size;
  }

  setPgmLiveModule(moduleId: string, sourceId: string) {
    if (sourceId !== this.pgmLiveSourceId) {
      this.pendingPgmCut = { at: latencyMarkNow(), sourceId };
      this.pgmCutCover.set(sourceId, Number.POSITIVE_INFINITY);
    }
    this.pgmLiveModuleId = moduleId;
    this.pgmLiveSourceId = sourceId;
    const binding = this.bindings.get('pgm');
    if (binding) binding.sourceId = sourceId;
    this.bindingSchedule.delete('pgm');
  }

  setPaused(paused: boolean) {
    this.paused = paused;
  }

  setOwnedVideoFrames(provider:OwnedVideoFrameProvider|null) {
    this.ownedVideoFrames=provider;
  }

  setFrameContext(ctx: FrameContext) {
    this.frameCtx = ctx;
  }

  setModuleParams(moduleId: string, params: ModuleRenderParams) {
    const previous = this.renderParams.get(moduleId);
    if (!previous || !sameRenderParams(previous, params)) {
      this.renderParamVersions.set(moduleId, (this.renderParamVersions.get(moduleId) ?? 0) + 1);
    }
    this.renderParams.set(moduleId, params);
  }

  setCanvasActive(canvasId: string, active: boolean): boolean {
    const binding = this.bindings.get(canvasId);
    if (!binding) return false;
    if (canvasId === PGM_MONITOR_ID && !active) binding.monitorPresented = false;
    binding.active = active;
    return true;
  }

  /** Update which effect module a stable preview slot renders — no GPU reattach. */
  setCanvasModule(canvasId: string, moduleId: string): boolean {
    // PGM selection is owned exclusively by setPgmLiveModule(). Allowing the
    // viewer's reactive moduleId prop to update this binding created a second,
    // competing render source.
    if (canvasId === 'pgm') return false;
    const binding = this.bindings.get(canvasId);
    if (!binding) return false;
    binding.effectModuleId = moduleId;
    binding.moduleId = moduleId;
    this.bindingSchedule.delete(canvasId);
    return true;
  }

  /** Hot-swap idle/test-card accent when a rack slot's module changes. */
  setCanvasAccent(canvasId: string, color: [number, number, number]): boolean {
    if (canvasId === 'pgm') return false;
    const binding = this.bindings.get(canvasId);
    if (!binding) return false;
    binding.color = color;
    this.bindingSchedule.delete(canvasId);
    return true;
  }

  async attachCanvas(
    id: string,
    canvas: HTMLCanvasElement,
    color: [number, number, number] = [0.2, 0.4, 0.8],
    moduleId?: string
  ): Promise<boolean> {
    // Canvases mount before the engine finishes acquiring the GPU device. This
    // used to return false and never retry, so NO canvas was ever bound and
    // renderAll bailed on an empty binding set — every preview stayed black
    // while video decoded fine. Wait for (or trigger) init instead of dropping.
    if (!this.device) {
      const ok = await this.init();
      if (!ok || !this.device) return false;
    }
    // The device-loss path: handleDeviceLost() drops everything the dead
    // device produced, and the re-attach that follows rebuilds it here.
    if (!this.fxPipeline) {
      await this.ensureModulePipelines(this.device);
      if (!this.device || !this.fxPipeline) return false;
    }
    const context = canvas.getContext('webgpu');
    if (!context) return false;

    context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
      // COPY_SRC is what makes the canvas readable back out: without it the
      // swapchain texture is render-only, so toDataURL() and every headless
      // screenshot come back blank/black even while the GPU renders correctly.
      // Acceptance gates cannot produce a PNG of a real frame without this.
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
    });

    const existing = this.bindings.get(id);
    if (existing) {
      if (id === 'pgm') this.pgmOutputView = null;
      existing.uniformBuffer.destroy();
      existing.feedback.textures[0].destroy();
      existing.feedback.textures[1].destroy();
    }

    const w = canvas.width || 320;
    const h = canvas.height || 180;
    const feedback = createFeedbackPair(this.device, w, h);
    const placeholderFb = this.placeholderFeedbackView!;

    // Shared across every binding — see ensureModulePipelines(), awaited at the
    // top of this method.
    //
    // A binding still carries its own pipeline references rather than reading
    // the engine's, so injected test bindings can substitute one.
    const pipeline = this.fxPipeline!;
    const idlePipeline = this.fxIdlePipeline!;
    const bindGroupLayout = this.fxBindGroupLayout!;
    const idleBindGroupLayout = this.fxIdleBindGroupLayout!;

    const uniformBuffer = this.device.createBuffer({
      // 40 f32/u32 words. The Uniforms struct fills 37 (aux3/aux4 for LEAK's
      // BLADES and SQUEEZE, then onsetAmp/bassNorm/highAmp for audio drive);
      // the pad keeps the size on a 16-byte boundary. Adding another member
      // means growing this AND the Float32Array in encodeBinding, or the new
      // field silently reads garbage.
      size: FX_UNIFORM_BYTES,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });

    this.bindings.set(id, {
      bindingId: id,
      canvas,
      context,
      pipeline,
      idlePipeline,
      blitPipeline: this.blitPipeline!,
      uniformBuffer,
      bindGroup: null as unknown as GPUBindGroup,
      bindGroupLayout,
      idleBindGroupLayout,
      blitBindGroupLayout: this.blitBindGroupLayout!,
      color,
      effectModuleId: moduleId ?? id,
      moduleId: moduleId ?? id,
      sourceId: id,
      feedback,
      placeholderFeedback: this.placeholderFeedback!,
      placeholderFeedbackView: placeholderFb,
      active: true
    });
    this.bindingSchedule.delete(id);

    return true;
  }

  detachCanvas(id: string) {
    const binding = this.bindings.get(id);
    if (binding) {
      if (id === 'pgm') this.pgmOutputView = null;
      binding.uniformBuffer.destroy();
      binding.feedback.textures[0].destroy();
      binding.feedback.textures[1].destroy();
      this.bindings.delete(id);
      this.bindingSchedule.delete(id);
      this.renderDiag.delete(id);
    }
  }

  start() {
    // Compatibility no-op: AppLoop is the sole requestAnimationFrame owner.
  }

  stop() {
    // Compatibility no-op: AppLoop owns lifecycle and cadence.
  }

  renderAll(frame: TimelineFrame) {
    if (this.paused || !this.device || this.bindings.size === 0) return;
    this.frameCtx.timeline = frame;
    const scheduled: Array<[string, CanvasBinding, string, string, string, string]> = [];

    for (const [id, binding] of this.bindings) {
      // A monitor shows PGM's finished frame; it is drawn after PGM, below.
      if (id === PGM_MONITOR_ID) continue;
      // Older injected test bindings predate bindingId; normalize them at the
      // map boundary so diagnostics remain keyed by the stable canvas slot.
      binding.bindingId ||= id;
      let moduleId = binding.effectModuleId ?? binding.moduleId ?? id;
      let sourceId = binding.sourceId ?? id;
      if (id === 'pgm') {
        moduleId = this.pgmLiveModuleId;
        sourceId = this.pgmLiveSourceId;
      }
      const video = videoPool.get(sourceId);
      const stateKey = this.bindingStateKey(binding, moduleId, sourceId, video);
      const changeKey = this.bindingChangeKey(stateKey, video, frame);
      const skipReason = this.bindingSkipReason(id, binding, frame, changeKey, stateKey);
      if (skipReason !== 'none') {
        this.recordSkippedBinding(id, moduleId, skipReason);
        continue;
      }
      scheduled.push([id, binding, moduleId, sourceId, changeKey, stateKey]);
    }

    if (scheduled.length === 0) {
      // Switching from Perform while stopped can mount a blank Arrange monitor
      // without changing PGM. Present the cached image without stepping effects.
      if (!frame.playing) this.encodePgmMonitor();
      return;
    }
    this.frameIndex += 1;
    if (!this.timingTextures) {
      this.markLoopWraps(scheduled);
      this.markSeekGaps(scheduled);
      this.markPgmCutCovers(scheduled);
    }
    const encoder = this.device.createCommandEncoder();
    this.taskExternalTextures = new Map<HTMLVideoElement, GPUExternalTexture>();
    this.videoTextureCache.beginFrame();
    try {
      for (const [id, binding, moduleId, sourceId, changeKey, stateKey] of scheduled) {
        // A change in WHAT the binding shows must re-run the effect even when
        // the timeline has not stepped (transport stopped): otherwise the blit
        // just re-presents the stale feedback frame.
        const stateChanged = this.bindingSchedule.get(id)?.lastStateKey !== stateKey;
        this.encodeBinding(encoder, binding, binding.color, moduleId, sourceId, stateChanged);
        this.recordRenderedBinding(id, moduleId, frame, changeKey, stateKey);
      }
      this.encodePgmMonitor(encoder);
    } finally {
      // GPUExternalTexture objects are task-scoped and must never survive this call.
      this.taskExternalTextures = null;
    }
    this.device.queue.submit([encoder.finish()]);
    if (this.pendingPgmCut) {
      const pgmRendered = scheduled.some(
        ([id, , , sourceId]) => id === 'pgm' && sourceId === this.pendingPgmCut?.sourceId
      );
      if (pgmRendered) {
        recordLatencySince('pgm-cut', this.pendingPgmCut.at);
        this.pendingPgmCut = null;
      }
    }
  }

  /** Detect wraps once per frame per source, before any binding is encoded: PGM
   * and a preview sharing a source must reach the same cover decision, and the
   * budget must be spent once rather than once per canvas. */
  private markLoopWraps(scheduled: Array<[string, CanvasBinding, string, string, string, string]>) {
    const seen = new Set<string>();
    for (const [, , , sourceId] of scheduled) {
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);
      const video = videoPool.get(sourceId);
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) continue;
      const current = video.currentTime;
      const target = videoPool.getTimelineTarget(sourceId);
      const state = this.loopWrapCover.get(sourceId);
      if (!state) {
        this.loopWrapCover.set(sourceId, {
          lastTime: current,
          lastTarget: target,
          coverUntilFrame: 0,
          hasWrapped: false
        });
        continue;
      }
      const timelineWrapped = target !== null && state.lastTarget !== null &&
        target < state.lastTarget - LOOP_WRAP_DETECT_EPSILON_SECONDS;
      if (current < state.lastTime - LOOP_WRAP_DETECT_EPSILON_SECONDS || timelineWrapped) {
        state.coverUntilFrame = this.frameIndex + LOOP_WRAP_COVER_FRAMES;
        state.hasWrapped = true;
      }
      state.lastTime = current;
      state.lastTarget = target;
    }
  }

  /** Exclusive bound: a wrap on frame N covers N .. N+LOOP_WRAP_COVER_FRAMES-1. */
  private isCoveringLoopWrap(sourceId: string) {
    const state = this.loopWrapCover.get(sourceId);
    return !!state && this.frameIndex < state.coverUntilFrame;
  }

  private isInCachedLoopSeam(sourceId: string) {
    const state = this.loopWrapCover.get(sourceId);
    const target = videoPool.getTimelineTarget(sourceId);
    return !!state?.hasWrapped && target !== null && target <= LOOP_SEAM_CACHE_SECONDS;
  }

  /** Detect seek start/end once per frame per source, before encoding bindings. */
  private markSeekGaps(scheduled: Array<[string, CanvasBinding, string, string, string, string]>) {
    const seen = new Set<string>();
    for (const [, , , sourceId] of scheduled) {
      if (seen.has(sourceId)) continue;
      seen.add(sourceId);
      const video = videoPool.get(sourceId);
      if (!video) continue;
      const seeking = video.seeking;
      const state = this.seekGapCover.get(sourceId) ?? { wasSeeking: false, coverUntilFrame: 0 };
      if (state.wasSeeking && !seeking) {
        state.coverUntilFrame = this.frameIndex + SEEK_GAP_COVER_FRAMES;
      }
      state.wasSeeking = seeking;
      this.seekGapCover.set(sourceId, state);
    }
  }

  private isCoveringSeekGap(sourceId: string, video: HTMLVideoElement) {
    if (video.seeking) return true;
    const state = this.seekGapCover.get(sourceId);
    return !!state && this.frameIndex < state.coverUntilFrame;
  }

  /** Arm PGM cut cover on the first render frame after a source change. */
  private markPgmCutCovers(scheduled: Array<[string, CanvasBinding, string, string, string, string]>) {
    for (const [id, , , sourceId] of scheduled) {
      if (id !== 'pgm') continue;
      const pending = this.pgmCutCover.get(sourceId);
      if (pending === Number.POSITIVE_INFINITY) {
        this.pgmCutCover.set(sourceId, this.frameIndex + PGM_CUT_COVER_FRAMES);
      }
    }
  }

  private isCoveringPgmCut(sourceId: string) {
    const until = this.pgmCutCover.get(sourceId);
    return until !== undefined && until !== Number.POSITIVE_INFINITY && this.frameIndex < until;
  }

  /** WHAT the binding is showing. Excludes anything that advances with the
      timeline, so a change here always means the card is displaying something
      stale — a different module, source, parameter set, or canvas size. */
  private bindingStateKey(binding: CanvasBinding, moduleId: string, sourceId: string, video: HTMLVideoElement | undefined) {
    let videoIdentity = video ? this.videoIdentities.get(video) : 0;
    if (video && videoIdentity === undefined) {
      videoIdentity = ++this.nextVideoIdentity;
      this.videoIdentities.set(video, videoIdentity);
    }
    return [
      this.timingVersion,
      binding.bindingId==='pgm'?outputRevision+musicRevision+mapRevision:0,
      binding.bindingId==='pgm'&&program ? revision+':'+program.index+':'+program.progress : '',
      this.timingTextures?.(sourceId)?.pts ?? 'empty',
      JSON.stringify(this.timingTextures?.(sourceId)?.sampler?.controls ?? null),
      moduleId,
      sourceId,
      // A slot can first render its test card before decode completes, or
      // receive another element at the same time zero. Both change its picture
      // while stopped: bypass cadence and force the effect pass once. Media
      // time/frame revisions remain outside this key to preserve playback caps.
      videoIdentity,
      video ? videoPool.hasReadyFrame(sourceId) : false,
      // HTML metadata may already be ready while its resident bank is still
      // preparing. Repaint once the owned frame arrives on a stopped clock.
      Boolean(this.ownedVideoFrames?.(sourceId)),
      video?.currentSrc || video?.src || '',
      this.renderParamVersions.get(moduleId) ?? 0,
      binding.canvas?.width ?? 0,
      binding.canvas?.height ?? 0,
      this.effectPipelineReady(moduleId) ? 'fx' : 'dry'
    ].join(':');
  }

  /** Whether this module's effect renders with its own pipeline rather than
      the dry fallback. Part of the state key: a card drawn on the fallback is
      showing the wrong picture, and must repaint once its pipeline lands. */
  private effectPipelineReady(moduleId: string) {
    if (!this.modePipelines) return true;
    const mode = SHADER_EFFECT_MODE[getModuleDef(moduleId)?.shaderKey ?? moduleId] ?? 0;
    return this.modePipelines.isReady('idle', mode) && this.modePipelines.isReady('video', mode);
  }

  private bindingChangeKey(
    stateKey: string,
    video: HTMLVideoElement | undefined,
    frame: TimelineFrame
  ) {
    const sourceTime = video && Number.isFinite(video.currentTime)
      ? Math.floor(video.currentTime * this.previewCadenceFps)
      : -1;
    return [
      stateKey,
      frame.generation,
      frame.fixedStepIndex,
      sourceTime,
      video?.seeking ? 'seeking' : 'ready'
    ].join(':');
  }

  private bindingSkipReason(
    id: string,
    binding: CanvasBinding,
    frame: TimelineFrame,
    changeKey: string,
    stateKey: string
  ): WebGpuRenderDiagnostics['skipReason'] {
    // PGM's own canvas is hidden in ARRANGE; it still renders for the monitor.
    if (binding.active === false && !(id === 'pgm' && this.pgmMonitorActive())) return 'inactive';
    const state = this.bindingSchedule.get(id);
    if (!state) return 'none';
    // A stopped clock cannot reach the next cadence tick. Repaint changed
    // content on that frozen clock. During playback, effects and decode state
    // can change on every display frame, so they wait for the output cadence.
    // An explicit PGM cut clears its schedule and is handled above.
    if (!frame.playing && stateKey !== state.lastStateKey) return 'none';
    // Perform and Timing frames are selected on the audible song clock. The audio
    // processing clock can jitter relative to it, so a separate deadline can
    // otherwise render the same source sample twice and skip the next one.
    if (frame.playing && (this.ownedVideoFrames || this.timingTextures)) {
      if(id==='pgm'&&program?.transition==='Jump cut'&&stateKey!==state.lastStateKey)return 'none';
      if(state.lastOutputFrame!==this.outputFrameKey(frame))return 'none';
      if(id==='pgm'&&outputAttack(liveRack,program?.main.slot??RACK_SLOT_IDS.findIndex(s=>s===this.pgmLiveSourceId),
          liveMusic,state.lastProgramFrame,frame,program?.main))return 'none';
      return 'cadence';
    }
    const contextTimeSeconds = frame.contextTimeSeconds ?? frame.positionSeconds ?? 0;
    if (contextTimeSeconds + Number.EPSILON < state.nextRenderContextTimeSeconds) return 'cadence';
    if (changeKey === state.lastChangeKey) return 'unchanged';
    return 'none';
  }

  private outputFrameKey(frame: TimelineFrame) {
    return `${frame.generation}:${Math.floor(frame.positionSeconds * this.previewCadenceFps + 1e-6)}`;
  }

  private recordRenderedBinding(
    id: string,
    moduleId: string,
    frame: TimelineFrame,
    changeKey: string,
    stateKey: string
  ) {
    const previous = this.bindingSchedule.get(id);
    const contextTimeSeconds = frame.contextTimeSeconds ?? frame.positionSeconds ?? 0;
    const intervalMs = previous
      ? Math.max(0, (contextTimeSeconds - previous.lastRenderContextTimeSeconds) * 1000)
      : null;
    const frameInterval = 1 / this.previewCadenceFps;
    let nextRenderContextTimeSeconds = contextTimeSeconds + frameInterval;
    if (previous) {
      nextRenderContextTimeSeconds = previous.nextRenderContextTimeSeconds;
      while (nextRenderContextTimeSeconds <= contextTimeSeconds + Number.EPSILON) {
        nextRenderContextTimeSeconds += frameInterval;
      }
    }
    const state: BindingScheduleState = {
      lastOutputFrame: this.outputFrameKey(frame),
      lastProgramFrame:id==='pgm'?frame:null,
      lastRenderContextTimeSeconds: contextTimeSeconds,
      nextRenderContextTimeSeconds,
      lastChangeKey: changeKey,
      lastStateKey: stateKey,
      renderCount: (previous?.renderCount ?? 0) + 1,
      skippedRenderCount: previous?.skippedRenderCount ?? 0,
      lastFrameIntervalMs: intervalMs
    };
    this.bindingSchedule.set(id, state);
    const diag = this.renderDiag.get(id) ?? this.renderDiag.get(moduleId);
    if (!diag) return;
    const scheduledDiag = {
      ...diag,
      bindingId: id,
      renderCount: state.renderCount,
      skippedRenderCount: state.skippedRenderCount,
      targetFps: this.previewCadenceFps,
      frameIntervalMs: intervalMs,
      lastRenderContextTimeSeconds: contextTimeSeconds,
      renderedThisFrame: true,
      skipReason: 'none' as const
    };
    this.renderDiag.set(id, scheduledDiag);
    // Compatibility for injected test encoders that still publish by effect.
    // Never retain that alias: stable binding IDs are the production truth.
    if (moduleId !== id) this.renderDiag.delete(moduleId);
  }

  private recordSkippedBinding(
    id: string,
    moduleId: string,
    skipReason: Exclude<WebGpuRenderDiagnostics['skipReason'], 'none'>
  ) {
    const state = this.bindingSchedule.get(id);
    if (state) state.skippedRenderCount += 1;
    const previous = this.renderDiag.get(id);
    if (!previous) return;
    const diag = {
      ...previous,
      bindingId: id,
      skippedRenderCount: state?.skippedRenderCount ?? previous.skippedRenderCount,
      renderedThisFrame: false,
      skipReason
    };
    this.renderDiag.set(id, diag);
  }

  private encodeBinding(
    encoder: GPUCommandEncoder,
    binding: CanvasBinding,
    color: [number, number, number],
    moduleId: string,
    sourceId: string,
    forceEffectPass = false
  ) {
    if (!this.device || !this.sampler) return;
    const sampler = this.sampler;
    if (this.timingTextures) {
      this.encodeTimingBinding(encoder, binding, sourceId);
      return;
    }

    const def = getModuleDef(moduleId);
    const rp = this.renderParams.get(moduleId) ?? {};
    const shaderKey = def?.shaderKey ?? moduleId;
    const effectMode = SHADER_EFFECT_MODE[shaderKey] ?? 0;
    const ownedFrame=this.ownedVideoFrames?.(sourceId)??null;
    ownedFrame?.encodeCopy?.(encoder);
    // An installed resident provider owns this path, including missing frames.
    // Never hide an incomplete bank behind streaming decoder playback.
    const video = this.ownedVideoFrames && !ownedFrame ? null : videoPool.get(sourceId);
    const hasVideo = ownedFrame || (video && videoPool.hasReadyFrame(sourceId)) ? 1 : 0;
    const accent = def ? parseAccentColor(def.accentColor) : color;

    const pitch = this.frameCtx.pitchSemitones ?? 0;
    const timeline = this.frameCtx.timeline;
    const data = new Float32Array(40);
    data[0] = timeline?.beatPosition ?? this.frameCtx.beat;
    data[1] = timeline?.beatPhase ?? this.frameCtx.beatPhase;
    data[2] = timeline?.bpm ?? this.frameCtx.bpm;
    data[3] = (timeline?.playing ?? this.frameCtx.playing) ? 1 : 0;
    data[4] = this.frameCtx.amplitude;
    data[5] = this.frameCtx.bassAmp;
    data[6] = (rp.mix ?? 100) / 100;
    data[7] = effectMode;
    data[8] = (rp.p0 ?? 50) / 100;
    data[9] = (rp.p1 ?? 50) / 100;
    data[10] = (rp.p2 ?? 50) / 100;
    data[11] = (rp.p3 ?? 50) / 100;
    data[12] = rp.accent ?? 0;
    data[13] = pitch;
    data[14] = hasVideo;
    data[15] = accent[0];
    data[16] = accent[1];
    data[17] = accent[2];
    data[18] = pitch / 12;
    // every preview and the PGM monitor are 16:9; fall back to that if the
    // canvas has not been laid out yet, so rotations/iris never skew
    const cw = binding.canvas.width || 0;
    const ch = binding.canvas.height || 0;
    data[19] = ch > 0 && cw > 0 ? cw / ch : 16 / 9;
    data[20] = rp.aux1 ?? 1;
    data[21] = rp.aux2 ?? 0;
    // Written after the timeline block below would overwrite nothing here:
    // index 30 sits past the timeline's 22-29 window.
    data[30] = rp.triggerAge ?? -1;
    data[31] = rp.feel ?? 0;
    data[32] = rp.aux3 ?? 0;
    data[33] = rp.aux4 ?? 0;
    data[34] = this.frameCtx.onsetAmp ?? 0;
    data[35] = this.frameCtx.bassNorm ?? 0;
    data[36] = this.frameCtx.highAmp ?? 0;
    data[37] = rp.triggerStrength ?? 1;
    if (timeline) writeTimelineUniformData(data, timeline);

    let shaderHasVideo = hasVideo;
    let externalTextureImported = false;
    let externalTextureBound = false;
    let cachedTextureUploaded = false;
    let cachedTextureBound = false;
    let cachedLoopSeamPts: number | null = null;
    const preferPersistentVideoTexture = !!ownedFrame || shouldUsePersistentVideoTexture(moduleId);
    let cachedVideoView = ownedFrame?.view ?? (video ? this.videoTextureCache.cachedView(sourceId, video) : null);
    const duration = video?.duration ?? 0;
    const hasTimedSource = !!video && Number.isFinite(duration) && duration > 0;
    // Refresh the last-good copy while the clip runs out, never once it has
    // wrapped: copying in the post-wrap window can capture the same empty frame
    // this cache exists to cover, overwriting the good frame with black.
    const approachingLoopEnd =
      hasTimedSource && duration - video!.currentTime < LOOP_SEAM_COVER_WINDOW_SECONDS;
    const justWrapped = hasTimedSource && video!.currentTime < LOOP_SEAM_CUT_COVER_SECONDS;
    const pendingPgmTarget = this.pendingPgmCut?.sourceId === sourceId;
    const canUploadFrame = !ownedFrame &&
      !!video &&
      !video.seeking &&
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    const captureLoopSeam = !!video &&
      !LOOP_SEAM_CAPTURE_EXCLUDED_MODULES.has(moduleId) &&
      this.videoTextureCache.needsLoopSeamCapture(sourceId, video);
    if (
      hasVideo &&
      video &&
      canUploadFrame &&
      (preferPersistentVideoTexture || approachingLoopEnd || !cachedVideoView || pendingPgmTarget || captureLoopSeam)
    ) {
      try {
        const copied = this.videoTextureCache.diagnostics.copiedFrames;
        cachedVideoView = this.videoTextureCache.upload(
          this.device,
          sourceId,
          video,
          { captureLoopSeam }
        );
        cachedTextureUploaded = this.videoTextureCache.diagnostics.copiedFrames > copied;
      } catch {
        // A seek can invalidate the current external frame between readiness
        // inspection and upload. Preserve the last successfully cached frame.
      }
    }
    const loopTarget = video ? videoPool.getTimelineTarget(sourceId) : null;
    const cachedLoopSeam = !ownedFrame && video && loopTarget !== null && this.isInCachedLoopSeam(sourceId)
      ? this.videoTextureCache.loopSeamFrame(sourceId, video, loopTarget)
      : null;
    if (cachedLoopSeam) {
      cachedVideoView = cachedLoopSeam.view;
      cachedLoopSeamPts = cachedLoopSeam.pts;
    }
    // PGM cuts and drift-correction seeks can import an external texture that is
    // still empty. Hold the last-good cached frame for a bounded window instead.
    const coverPgmCut =
      binding.bindingId === 'pgm' && this.isCoveringPgmCut(sourceId) && !!cachedVideoView;
    const coverSeekGap =
      !!video && this.isCoveringSeekGap(sourceId, video) && !!cachedVideoView;
    // Legacy wrap-at-cut guard — still covers loop-start cuts on PGM.
    const coverCutSeam =
      binding.bindingId === 'pgm' &&
      this.pendingPgmCut?.sourceId === sourceId &&
      justWrapped &&
      !!cachedVideoView;
    // The wrap itself, cut or not, on PGM and previews alike.
    const coverLoopWrap = (this.isCoveringLoopWrap(sourceId) || !!cachedLoopSeam) && !!cachedVideoView;
    const coverFromCache =
      coverPgmCut || coverSeekGap || coverCutSeam || coverLoopWrap;
    data[14] = shaderHasVideo;

    const fb = binding.feedback;
    const feedbackAdvance = timeline
      ? advanceFeedbackTo(fb, timeline.generation, timeline.fixedStepIndex)
      : { reset: false, steps: 1, degraded: false, skippedSteps: 0 };
    const readView = !feedbackAdvance.reset
      ? feedbackReadView(fb)
      : binding.placeholderFeedbackView;

    // Per-frame render diagnostics: black previews are ambiguous from the
    // outside (no clip? external import failed? canvas sized 0? feedback stuck
    // at 2x2 and upscaled?). Recording it here makes __BMX_QA__ answer that in
    // one shot instead of a guessing round-trip.
    let bindGroup: GPUBindGroup;
    let pipeline = binding.idlePipeline;
    let variant: FxVariant = 'idle';
    if (
      shaderHasVideo &&
      (ownedFrame || video) &&
      (preferPersistentVideoTexture || coverFromCache)
    ) {
      shaderHasVideo = cachedVideoView ? 1 : 0;
      data[14] = shaderHasVideo;
      bindGroup = this.getIdleBindGroup(
        binding,
        cachedVideoView ?? binding.placeholderFeedbackView,
        readView
      );
      cachedTextureBound = cachedVideoView !== null;
      pipeline = binding.idlePipeline;
    } else if (shaderHasVideo && video) {
      try {
        bindGroup = importAndBindExternalVideo(
          this.device,
          binding.bindGroupLayout,
          binding.uniformBuffer,
          video,
          this.sampler,
          readView,
          this.taskExternalTextures ?? undefined
        ).bindGroup;
        pipeline = binding.pipeline;
        variant = 'video';
        externalTextureImported = true;
        externalTextureBound = true;
      } catch {
        shaderHasVideo = cachedVideoView ? 1 : 0;
        data[14] = shaderHasVideo;
        bindGroup = this.getIdleBindGroup(
          binding,
          cachedVideoView ?? binding.placeholderFeedbackView,
          readView
        );
        cachedTextureBound = cachedVideoView !== null;
        if (cachedTextureBound) pipeline = binding.idlePipeline;
      }
    } else if (video && cachedVideoView) {
      shaderHasVideo = 1;
      data[14] = 1;
      bindGroup = this.getIdleBindGroup(binding, cachedVideoView, readView);
      pipeline = binding.idlePipeline;
      cachedTextureBound = true;
    } else {
      bindGroup = this.getIdleBindGroup(
        binding,
        binding.placeholderFeedbackView,
        readView
      );
    }

    // attachCanvas allocates one uniform buffer per binding; each writer owns
    // that buffer's last uploaded static values exclusively.
    let uniforms = this.uniformWriters.get(binding.uniformBuffer);
    if (!uniforms) {
      uniforms = new FxUniformWriter();
      this.uniformWriters.set(binding.uniformBuffer, uniforms);
    }
    const uniformUploaded = uniforms.write(this.device, binding.uniformBuffer, data, this.fxCapabilities.immediates);

    this.renderDiag.set(binding.bindingId ?? moduleId, {
      bindingId: binding.bindingId ?? '',
      effectModuleId: moduleId,
      sourceId,
      canvas: `${binding.canvas.width}x${binding.canvas.height}`,
      cssSize: `${Math.round(binding.canvas.clientWidth)}x${Math.round(binding.canvas.clientHeight)}`,
      effectMode,
      hasVideo: shaderHasVideo,
      externalTextureImported,
      externalTextureBound,
      cachedTextureUploaded,
      cachedTextureBound,
      coveredLoopWrap: coverLoopWrap && cachedTextureBound,
      coveredSeekGap: coverSeekGap && cachedTextureBound,
      coveredPgmCut: coverPgmCut && cachedTextureBound,
      samplePath: ownedFrame ? 'resident-frame-bank' : resolveVideoSamplePath(externalTextureBound, cachedTextureBound, Boolean(shaderHasVideo)),
      sourceFrameId:ownedFrame?.frameId??null,
      sourceFramePts:ownedFrame?.pts??cachedLoopSeamPts,
      source: video?.currentSrc || video?.src || null,
      dimensions: ownedFrame ? `${ownedFrame.width}x${ownedFrame.height}`
        : video ? `${video.videoWidth}x${video.videoHeight}` : null,
      frameId: timeline?.frameId ?? null,
      videoSize: video ? `${video.videoWidth}x${video.videoHeight}` : null,
      feedback: `${binding.feedback.width}x${binding.feedback.height}`,
      mix: data[6],
      rhythm: { beat: data[0], beatPhase: data[1], playing: data[3], triggerAge: data[30], triggerStrength: data[37] },
      timelineFrameId: timeline?.frameId ?? null,
      timelineGeneration: timeline?.generation ?? null,
      fixedStepIndex: timeline?.fixedStepIndex ?? null,
      feedbackDegraded: feedbackAdvance.degraded,
      feedbackSkippedSteps: feedbackAdvance.skippedSteps,
      uniformHash: hashUniformData(data),
      parameterPath: this.fxCapabilities.immediates ? 'immediates' : 'uniform-buffer',
      sharedTextureBindings: this.fxCapabilities.sharedTextures,
      uniformUploaded,
      renderCount: 0,
      skippedRenderCount: 0,
      targetFps: 0,
      frameIntervalMs: null,
      lastRenderContextTimeSeconds: timeline?.contextTimeSeconds ?? 0,
      renderedThisFrame: true,
      skipReason: 'none'
    });

    const writeView = feedbackWriteView(fb);

    let blitSource = readView;

    if (feedbackAdvance.steps > 0 || forceEffectPass) {
      const fxPass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: writeView,
            clearValue: { r: 0.04, g: 0.05, b: 0.07, a: 1 },
            loadOp: 'clear',
            storeOp: 'store'
          }
        ]
      });
      fxPass.setPipeline(this.pipelineForMode(variant, pipeline, effectMode));
      if (this.fxCapabilities.immediates) fxPass.setImmediates(0, uniforms.immediateData);
      fxPass.setBindGroup(0, bindGroup);
      fxPass.draw(3);
      fxPass.end();
      blitSource = writeView;
      swapFeedback(fb);
    }

    if(binding.bindingId==='pgm')blitSource=this.finishProgram(encoder,binding,sourceId,blitSource,
      ownedFrame?.clipSeconds??cachedLoopSeamPts??video?.currentTime);
    const blitBindGroup = this.blitBindGroupCache.get(blitSource, () =>
      this.device!.createBindGroup({
        layout: binding.blitBindGroupLayout,
        entries: [
          { binding: 0, resource: blitSource },
          { binding: 1, resource: sampler }
        ]
      })
    );

    const canvasPass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: binding.context.getCurrentTexture().createView(),
          clearValue: { r: 0.04, g: 0.05, b: 0.07, a: 1 },
          loadOp: 'clear',
          storeOp: 'store'
        }
      ]
    });
    canvasPass.setPipeline(binding.blitPipeline);
    canvasPass.setBindGroup(0, blitBindGroup);
    canvasPass.draw(3);
    canvasPass.end();
    if (binding.bindingId === 'pgm') this.pgmOutputView = blitSource;
  }

  private pgmMonitorActive() {
    return this.bindings.get(PGM_MONITOR_ID)?.active === true;
  }

  /** Blit PGM's finished frame into the monitor canvas (ARRANGE's program view). */
  private encodePgmMonitor(encoder?: GPUCommandEncoder) {
    const monitor = this.bindings.get(PGM_MONITOR_ID);
    const view = this.pgmOutputView;
    if (!monitor || !monitor.active || !view || !this.device || !this.sampler) return;
    if (!encoder && monitor.monitorPresented) return;
    const commands = encoder ?? this.device.createCommandEncoder();
    const group = this.blitBindGroupCache.get(view, () => this.device!.createBindGroup({
      layout: monitor.blitBindGroupLayout,
      entries: [{ binding: 0, resource: view }, { binding: 1, resource: this.sampler! }]
    }));
    const pass = commands.beginRenderPass({ colorAttachments: [{
      view: monitor.context.getCurrentTexture().createView(),
      clearValue: { r: 0.02, g: 0.025, b: 0.03, a: 1 }, loadOp: 'clear', storeOp: 'store'
    }] });
    pass.setPipeline(monitor.blitPipeline);
    pass.setBindGroup(0, group);
    pass.draw(3);
    pass.end();
    if (!encoder) this.device.queue.submit([commands.finish()]);
    monitor.monitorPresented = true;
  }

  /** A separate processing path, sharing canvases, cadence and the GPU device. */
  setTimingTextures(provider: TimingTextureProvider | null, outputFps = PREVIEW_TARGET_FPS) {
    const cadence = provider && (outputFps === 30 || outputFps === 60) ? outputFps : PREVIEW_TARGET_FPS;
    if (provider === this.timingTextures && cadence === this.previewCadenceFps) return;
    this.timingTextures = provider;
    this.previewCadenceFps = cadence;
    this.timingVersion++;
    this.bindingSchedule.clear();
  }

  private finishProgram(encoder: GPUCommandEncoder,binding:CanvasBinding,sourceId:string,source:GPUTextureView,clipSeconds?:number) {
    if(!liveRack.inserts.length || !this.device) {
      this.inserts?.releaseImages();
      return source;
    }
    const slot=program?.main.slot??RACK_SLOT_IDS.findIndex(s=>s===sourceId);
    const frame=this.frameCtx.timeline;
    if(!frame)return source;
    // Map samples start at the first displayed picture, even on a nonzero-PTS track.
    const time=usesMaps ? mapTime(sourceForMap(slot),clipSeconds??NaN,program) : undefined;
    const chain=drivenInserts(liveRack,slot,liveMusic,frame,time);
    if(!chain.length)return source;
    this.inserts??=new OutputPass(this.device,this.format);
    const {width,height}=binding.canvas;
    return this.inserts.draw(encoder,source,width,height,chain);
  }

  private encodeTimingBinding(encoder: GPUCommandEncoder, binding: CanvasBinding, sourceId: string) {
    const disabled=this.timingTextures?.isDisabled?.(sourceId)===true;
    const selected = disabled?null:this.timingTextures?.(sourceId) ?? null;
    // Until a clip's frame bank has decoded (one clip at a time, seconds each),
    // show its plain video frame rather than an empty tile.
    const fallbackView = disabled||selected ? null : this.timingFallbackView(sourceId);
    let view = timingView(selected,encoder) ?? fallbackView;
    if(binding.bindingId==='pgm'&&this.device&&program&&this.timingTextures){
      const src=timingView(this.timingTextures(RACK_SLOT_IDS[program.a.slot]),encoder);
      const dst=program.b?timingView(this.timingTextures(RACK_SLOT_IDS[program.b.slot]),encoder):undefined;
      if(src){
        const {width,height}=binding.canvas;
        if(this.studio?.device!==this.device){
          this.studio?.dispose();this.studioOutput?.destroy();this.studioOutput=undefined;
          this.studio=new StudioCompositor(this.device,this.format);
        }
        if(!this.studioOutput||this.studioOutput.width!==width||this.studioOutput.height!==height){
          this.studioOutput?.destroy();
          this.studioOutput=this.device.createTexture({size:[width,height],format:this.format,usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
          this.studioView=this.studioOutput.createView();
        }
        view=this.studioView!;
        this.studio.draw(encoder,view,program,src,dst,timingView(this.timingTextures('studio-history'),encoder));
      }
    }
    const frame = this.frameCtx.timeline;
    if (binding.bindingId === 'pgm') {
      if(view){
        const picture=usesMaps&&program?this.timingTextures?.(RACK_SLOT_IDS[program.main.slot]):selected;
        view=this.finishProgram(encoder,binding,sourceId,view,picture?.clipSeconds);
      }
      this.pgmOutputView = view;
    }
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: binding.context.getCurrentTexture().createView(),
      clearValue: { r: 0.02, g: 0.025, b: 0.03, a: 1 }, loadOp: 'clear', storeOp: 'store'
    }] });
    if (view && this.device && this.sampler) {
      const group = this.blitBindGroupCache.get(view, () => this.device!.createBindGroup({
        layout: binding.blitBindGroupLayout,
        entries: [{ binding: 0, resource: view }, { binding: 1, resource: this.sampler! }]
      }));
      pass.setPipeline(binding.blitPipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
    }
    pass.end();
    this.renderDiag.set(binding.bindingId, {
      bindingId: binding.bindingId, effectModuleId: selected?.effect ?? 'off', sourceId,
      canvas: `${binding.canvas.width}x${binding.canvas.height}`,
      cssSize: `${binding.canvas.clientWidth}x${binding.canvas.clientHeight}`,
      effectMode: 0, hasVideo: view ? 1 : 0,
      externalTextureImported: false, externalTextureBound: false,
      cachedTextureUploaded: false, cachedTextureBound: false,
      samplePath: selected ? selected.samplePath ?? 'resident-frame-bank' : fallbackView ? 'cached-video-texture' : 'unsupported', source: sourceId,
      dimensions: selected ? `${selected.width}x${selected.height}` : null,
      videoSize: selected ? `${selected.width}x${selected.height}` : null,
      frameId: frame?.frameId ?? null, feedback: 'none', mix: 1,
      timelineFrameId: frame?.frameId ?? null, timelineGeneration: frame?.generation ?? null,
      fixedStepIndex: frame?.fixedStepIndex ?? null, feedbackDegraded: false, feedbackSkippedSteps: 0,
      uniformHash: `timing:${selected?.pts ?? 'loading'}`, renderCount: 0, skippedRenderCount: 0,
      targetFps: 0, frameIntervalMs: null, lastRenderContextTimeSeconds: frame?.contextTimeSeconds ?? 0,
      renderedThisFrame: true, skipReason: 'none'
    });
  }

  /** The clip's current video frame as a texture, or null when it has none yet. */
  /** Preserve newly committed decoded frames before transport can seek them. */
  primeVideoFrames(sourceIds: readonly string[]) {
    if (!this.device) return;
    for (const sourceId of sourceIds) {
      const video = videoPool.get(sourceId);
      if (!video || this.videoTextureCache.cachedView(sourceId, video)) continue;
      if (video.seeking || !videoPool.hasReadyFrame(sourceId)) continue;
      try { this.videoTextureCache.upload(this.device, sourceId, video); }
      catch { /* A decoder can invalidate readiness; retry on the next frame. */ }
    }
  }

  private timingFallbackView(sourceId: string): GPUTextureView | null {
    const video = videoPool.get(sourceId);
    if (!this.device || !video) return null;
    // A seek temporarily has no new decoded frame; hold this video's last
    // uploaded texture instead of clearing the picture to black.
    if (!videoPool.hasReadyFrame(sourceId)) return this.videoTextureCache.cachedView(sourceId, video);
    try {
      return this.videoTextureCache.upload(this.device, sourceId, video);
    } catch {
      return this.videoTextureCache.cachedView(sourceId, video);
    }
  }

  timingVideoFrame(sourceId: string) { return this.timingFallbackView(sourceId); }

  getDevice() {
    return this.device;
  }

  private getIdleBindGroup(
    binding: CanvasBinding,
    videoView: GPUTextureView,
    feedbackView: GPUTextureView
  ): GPUBindGroup {
    return this.idleBindGroupCache.get(binding.uniformBuffer, videoView, feedbackView, () =>
      createIdleBindGroup(
        this.device!,
        binding.idleBindGroupLayout,
        binding.uniformBuffer,
        videoView,
        this.sampler!,
        feedbackView
      )
    );
  }

  /** @internal Test hook for bind-group cache behavior. */
  _resetBindGroupCachesForTests() {
    this.idleBindGroupCache.clear();
    this.blitBindGroupCache.clear();
  }

  /** Snapshot of what the renderer did on the last frame, per module. */
  getRenderDiagnostics(): Record<string, WebGpuRenderDiagnostics> {
    return Object.fromEntries(this.renderDiag);
  }

  dispose() {
    this.inserts?.dispose();this.inserts=undefined;
    this.studio?.dispose();this.studio=undefined;this.studioOutput?.destroy();this.studioOutput=undefined;this.studioView=undefined;
    this.stop();
    this.unsubscribeDeviceLost?.();
    this.unsubscribeDeviceLost = null;
    this.deviceLostListeners.clear();
    for (const id of [...this.bindings.keys()]) {
      this.detachCanvas(id);
    }
    this.modePipelines?.dispose();
    this.modePipelines = null;
    this.modePipelinesPromise = null;
    this.fxPipeline = null;
    this.fxIdlePipeline = null;
    this.fxBindGroupLayout = null;
    this.fxIdleBindGroupLayout = null;
    this.blitPipeline = null;
    this.blitBindGroupLayout = null;
    this.sampler = null;
    this.device = null;
    this.initPromise = null;
    this.bindingSchedule.clear();
    this.renderDiag.clear();
    this.loopWrapCover.clear();
    this.seekGapCover.clear();
    this.pgmCutCover.clear();
    this.videoTextureCache.dispose();
    this.pgmOutputView = null;
  }
}

/** External textures expire after the current JavaScript task. Import and bind
 * together at the render call site; callers must never cache either result. */
export function importAndBindExternalVideo(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  uniformBuffer: GPUBuffer,
  source: HTMLVideoElement,
  sampler: GPUSampler,
  feedbackView: GPUTextureView,
  taskExternalTextures?: Map<HTMLVideoElement, GPUExternalTexture>
) {
  let externalTexture = taskExternalTextures?.get(source);
  if (!externalTexture) {
    externalTexture = device.importExternalTexture({ source });
    taskExternalTextures?.set(source, externalTexture);
  }
  const bindGroup = device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: externalTexture },
      { binding: 2, resource: sampler },
      { binding: 3, resource: feedbackView },
      { binding: 4, resource: sampler }
    ]
  });
  return { externalTexture, bindGroup };
}

function sameRenderParams(a: ModuleRenderParams, b: ModuleRenderParams) {
  return a.mix === b.mix && a.p0 === b.p0 && a.p1 === b.p1 && a.p2 === b.p2 &&
    a.p3 === b.p3 && a.accent === b.accent && a.aux1 === b.aux1 && a.aux2 === b.aux2 &&
    a.aux3 === b.aux3 && a.aux4 === b.aux4 &&
    a.triggerAge === b.triggerAge && a.triggerStrength === b.triggerStrength && a.feel === b.feel;
}

function createIdleBindGroup(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  uniformBuffer: GPUBuffer,
  placeholderView: GPUTextureView,
  sampler: GPUSampler,
  feedbackView: GPUTextureView
) {
  return device.createBindGroup({
    layout,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer } },
      { binding: 1, resource: placeholderView },
      { binding: 2, resource: sampler },
      { binding: 3, resource: feedbackView },
      { binding: 4, resource: sampler }
    ]
  });
}

export const webGpuEngine = new WebGpuEngine();

export function hashUniformData(data: Float32Array) {
  let hash = 0x811c9dc5;
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function writeTimelineUniformData(data: Float32Array, timeline: TimelineFrame) {
  if (data.length < 30) throw new Error('timeline uniform buffer requires 30 words');
  const words = new Uint32Array(data.buffer, data.byteOffset, data.length);
  data[22] = timeline.positionSeconds;
  data[23] = timeline.fixedStepSeconds;
  words[24] = timeline.fixedStepIndex >>> 0;
  data[25] = timeline.fixedStepPhase;
  data[26] = timeline.playbackRate;
  words[27] = timeline.generation >>> 0;
  words[28] = timeline.deterministicSeed >>> 0;
  words[29] = timeline.audioFrameId >>> 0;
  return data;
}
