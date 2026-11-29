import { get } from 'svelte/store';
import { qaTimelineFrame } from '$lib/qa/timelineFrame';
import { beatPhaseRange } from '$lib/qa/beatMotion';
import type { ResidentPresentedFrame } from '$lib/qa/residentProof';
import type { SerialResidentFrame } from '$lib/qa/serialResidentProof';
import { rateToY } from '$lib/runtime/timing/envelope';
import { webGpuEngine } from '$lib/rendering/webgpu/WebGpuEngine';
import { videoPool } from '$lib/media/VideoPool';
import { audioEngine } from '$lib/audio';
import { clipStatus } from '$lib/stores/clipStatus';
import { rackTop, rackBottom, videoLayers, moduleParams, updateParam, updateParams, clearParams, bypassed, assignModuleToSlot, currentRackSlotForModule, activeRackSlotIds, RACK_SLOT_IDS } from '$lib/stores/rack';
import { pgmSource, cutImmediate } from '$lib/stores/pgm';
import { capabilities } from '$lib/stores/capabilities';
import { listCatalog } from '$lib/modules/catalog';
import { MODULE_PRESETS } from '$lib/modules/presets';
import { SHADER_EFFECT_MODE } from '$lib/rendering/webgpu/shaders/moduleFx.wgsl';
import { fetchManifestClipFiles, loadRackClipsFromFiles } from '$lib/media/loadRackClips';
import { mediaRuntime, mediaPublicationHistory } from '$lib/runtime/media/MediaRuntime';
import { audioTimeline } from '$lib/transport';
import { moduleCollapsed, fxLibOpen, pgmRailOpen } from '$lib/stores/rackUi';
import { reduceSerialVisualProofSelection } from '$lib/qa/visualProof';
import { clearLatencySamples, getLatencySamples } from '$lib/qa/performance';
import { timingRuntime } from '$lib/runtime/timing/TimingRuntime';
import { performTimeSamplerFrames } from '$lib/runtime/PerformTimeSamplerFrames';
import { timingSettings, timingStatus, timingLive } from '$lib/stores/timing';
import { playbackWorkspace } from '$lib/stores/rackUi';
import {
  beginArrangementRecording,
  endArrangementRecording,
  tickArrangementRecorder,
} from '$lib/arrangement/recorder';
import {
  arrangementClips,
  arrangementLoopRegion,
  arrangementRecording,
  arrangementTotalSteps,
  arrangementTriggers,
  cuts,
} from '$lib/stores/arrangement';
import {
  commitTriggerMarksToCuts,
  deleteTriggerMark,
  moveTriggerMark,
} from '$lib/arrangement/triggerMarks';
import { loopSeekTargetSeconds } from '$lib/arrangement/loopTransport';
import { analysisBeatGrid } from '$lib/stores/triggerLane';
import { sequencerArmed, sequencerLastStep } from '$lib/stores/sequencer';
import { arrangement, activeSectionIndex } from '$lib/stores/arrangement';
import { arrangementMode } from '$lib/arrangement/transportMode';

export interface BmxQaSnapshot {
  webgpu: boolean;
  sequencerArmed: boolean;
  sequencerLastStep: number;
  arrangementCutCount: number;
  beatPhase: number;
  beat: number;
  bpm: number;
  bpmLocked: boolean;
  playing: boolean;
  amplitude: number;
  pgmModule: string;
  clipsLoaded: number;
  modules: Record<
    string,
    {
      hasReadyFrame: boolean;
      clipStatus: string;
      clipName: string | null;
      videoWidth: number;
      videoHeight: number;
      currentTime: number;
      playbackRate: number;
      sourceKind: 'resident-frame-bank'|'html-video';
      htmlCurrentTime: number;
      htmlPaused: boolean;
    }
  >;
  /** Per-module renderer state — what the GPU actually did last frame. */
  render: Record<string, unknown>;
  analysisStatus: string;
  analysisError: string | null;
  analysisConfidence: number | null;
  transportSeconds: number;
  soundTouchActive: boolean;
  soundTouch: {
    tempo: number;
    pitchSemitones: number;
    key: string;
    volume: number;
  };
  usingUploadedTrack: boolean;
  trackName: string;
  uploadedTrackLoadGeneration: number;
  params: Record<string, Record<string, number>>;
  loopStartSeconds: number | null;
  loopEndSeconds: number | null;
  triggerMarkCount: number;
}

export function visualProofExpectedMediaTime(
  moduleId: string,
  transportSeconds: number,
  durationSeconds: number,
  timeSamplerSourceSeconds?: number
) {
  const sourceSeconds = moduleId === 'timesampler' && Number.isFinite(timeSamplerSourceSeconds)
    ? timeSamplerSourceSeconds!
    : transportSeconds;
  return ((sourceSeconds % durationSeconds) + durationSeconds) % durationSeconds;
}

function serialResidentFrame(sourceId: string): SerialResidentFrame | undefined {
  if (get(playbackWorkspace) !== 'perform') return undefined;
  const source = get(videoLayers)[sourceId];
  const owned = performTimeSamplerFrames.textureFor(sourceId, source ?? null);
  if (!source || !owned) return undefined;
  const bankId = Number(performTimeSamplerFrames.sourceIdentity(source).replace('resident:', ''));
  const bank = performTimeSamplerFrames.diagnostics.assets.find(asset => asset.id === bankId);
  if (!bank) return undefined;
  return { bankId, ready: bank.ready && !bank.loading && !bank.error, decodedFrames: bank.decodedFrames,
    uploadedFrames: bank.uploadedFrames, htmlPaused: videoPool.get(sourceId)?.paused === true,
    sourceFrameId: owned.frameId, sourcePts: owned.pts, width: owned.width, height: owned.height };
}

export function visualProofSlotForModule(moduleId: string) {
  const mod = listCatalog().find((item) => item.id === moduleId);
  if (!mod) return null;
  const row = mod.row === 'bottom' ? 'bottom' as const : 'top' as const;
  const eligible = listCatalog().filter((item) => item.row === row || item.row === 'both');
  const eligibleIndex = eligible.findIndex((item) => item.id === moduleId);
  return `${row}-${Math.max(0, eligibleIndex) % 4}`;
}

function buildSnapshot(): BmxQaSnapshot {
  const moduleIds = [...new Set([...get(rackTop), ...get(rackBottom)])];
  const layers = get(videoLayers);
  const statuses = get(clipStatus);
  const audio = audioEngine.getState();
  const caps = get(capabilities);
  const st = audioEngine.getSoundTouchState();

  const modules: BmxQaSnapshot['modules'] = {};
  for (const id of moduleIds) {
    const sourceId = currentRackSlotForModule(id);
    const v = sourceId ? videoPool.get(sourceId) : undefined;
    const resident=get(playbackWorkspace)==='perform';
    const owned=resident&&sourceId?performTimeSamplerFrames.textureFor(sourceId,layers[sourceId]??null):null;
    modules[id] = {
      hasReadyFrame:resident?!!owned:sourceId ? videoPool.hasReadyFrame(sourceId) : false,
      clipStatus: sourceId ? statuses[sourceId]?.status ?? 'idle' : 'idle',
      clipName: sourceId ? layers[sourceId]?.name ?? null : null,
      videoWidth: resident?owned?.width??0:v?.videoWidth ?? 0,
      videoHeight: resident?owned?.height??0:v?.videoHeight ?? 0,
      currentTime: resident?owned?.pts??0:v?.currentTime ?? 0,
      playbackRate: resident?owned?.rate??1:v?.playbackRate ?? 1,
      sourceKind:resident?'resident-frame-bank':'html-video',htmlCurrentTime:v?.currentTime??0,htmlPaused:v?.paused??true
    };
  }

  return {
    webgpu: caps.webgpu,
    beatPhase: audio.beatPhase,
    beat: audio.beat,
    bpm: audio.bpm,
    bpmLocked: audio.bpmLocked,
    playing: audio.playing,
    amplitude: audio.amplitude,
    pgmModule: get(pgmSource),
    sequencerArmed: get(sequencerArmed),
    sequencerLastStep: get(sequencerLastStep),
    arrangementCutCount: get(cuts).length,
    clipsLoaded: Object.values(modules).filter(module=>module.hasReadyFrame).length,
    modules,
    render: webGpuEngine.getRenderDiagnostics(),
    analysisStatus: audio.analysisStatus,
    analysisError: audio.analysisError,
    analysisConfidence: audio.analysisConfidence,
    transportSeconds: audio.time,
    soundTouchActive: audioEngine.isSoundTouchActive(),
    soundTouch: {
      tempo: st.tempo,
      pitchSemitones: st.pitchSemitones,
      key: st.key,
      volume: st.volume
    },
    usingUploadedTrack: audio.usingUploadedTrack,
    trackName: audio.trackName,
    uploadedTrackLoadGeneration: audioEngine.getUploadedTrackLoadGeneration(),
    params: get(moduleParams),
    loopStartSeconds: get(arrangementLoopRegion)?.startSeconds ?? null,
    loopEndSeconds: get(arrangementLoopRegion)?.endSeconds ?? null,
    triggerMarkCount: get(arrangementTriggers).length
  };
}

export function installBmxQaHook() {
  if (typeof window === 'undefined') return;
  document.documentElement.dataset.bmxQa = '1';

  const eightVideoElementIds = new WeakMap<HTMLVideoElement, string>();
  let nextEightVideoElementId = 0;
  const eightVideoCanvasIds = new WeakMap<HTMLCanvasElement, string>();
  let nextEightVideoCanvasId = 0;
  const eightVideoIdentity = (video: HTMLVideoElement) => {
    let identity = eightVideoElementIds.get(video);
    if (!identity) {
      identity = `rack-video-${++nextEightVideoElementId}`;
      eightVideoElementIds.set(video, identity);
    }
    return identity;
  };
  const eightVideoCanvasIdentity = (canvas: HTMLCanvasElement) => {
    let identity = eightVideoCanvasIds.get(canvas);
    if (!identity) {
      identity = `rack-canvas-${++nextEightVideoCanvasId}`;
      eightVideoCanvasIds.set(canvas, identity);
    }
    return identity;
  };

  const rackSlotEntries = () => {
    const top = get(rackTop);
    return [
      ...top.map((moduleId, slotIndex) => ({ row: 'top' as const, slotIndex, canvasId: `top-${slotIndex}`, moduleId })),
      ...get(rackBottom).map((moduleId, slotIndex) => ({ row: 'bottom' as const, slotIndex, canvasId: `bottom-${slotIndex}`, moduleId }))
    ];
  };
  const videoForRackSlot = (canvasId: string) => videoPool.get(canvasId);
  const targetForRackSlot = (canvasId: string) => videoPool.getTimelineTarget(canvasId);
  const visualProofInitialRack = { top: [...get(rackTop)], bottom: [...get(rackBottom)] };
  const visualProofModuleSlots = new Map<string, string>();
  const ensureVisualProofModuleSlot = (moduleId: string) => {
    const mod = listCatalog().find((item) => item.id === moduleId);
    if (!mod) throw new Error(`Unknown visual-proof module: ${moduleId}`);
    const slotId = visualProofSlotForModule(moduleId)!;
    const [row, index] = slotId.split('-');
    const slotIndex = Number(index);
    if (currentRackSlotForModule(moduleId) !== slotId) {
      const accepted = assignModuleToSlot(row as 'top' | 'bottom', slotIndex, moduleId);
      if (!accepted || currentRackSlotForModule(moduleId) !== slotId) {
        throw new Error(`Could not assign ${moduleId} to stable proof slot ${slotId}`);
      }
    }
    visualProofModuleSlots.set(moduleId, slotId);
    return slotId;
  };

  let visualProofRealFiles: File[] = [];
  let visualProofSelectionGeneration = 0;
  let visualProofSelectionError = '';
  let visualProofSelectionHash: Promise<string> = Promise.resolve('');
  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file' || !input.accept.startsWith('video/')) return;
    const next = reduceSerialVisualProofSelection({
      generation: visualProofSelectionGeneration,
      files: visualProofRealFiles,
      error: visualProofSelectionError
    }, input.files ?? []);
    if (next.generation === visualProofSelectionGeneration) return;
    visualProofSelectionGeneration = next.generation;
    visualProofRealFiles = next.files;
    visualProofSelectionError = next.error;
    if (visualProofRealFiles[0]) {
      const selected = visualProofRealFiles[0];
      visualProofSelectionHash = selected.arrayBuffer().then(async (bytes) => {
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
      });
    } else {
      visualProofSelectionHash = Promise.resolve('');
    }
  }, { capture: true });
  const proofOverlay = document.createElement('div');
  proofOverlay.dataset.bmxRealMediaOverlay = 'true';
  proofOverlay.style.cssText = 'display:none;position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483647;padding:10px 16px;background:#05070aee;border:2px solid #22d3ee;color:#fff;font:700 15px/1.2 ui-monospace,monospace;letter-spacing:.04em;box-shadow:0 0 24px #22d3ee88;pointer-events:none';
  document.body.appendChild(proofOverlay);
  let stopResidentFrames:(()=>void)|null=null;
  let residentPresented:Record<string,ResidentPresentedFrame[]>={};

  const api = {
    mediaHistory(){return mediaPublicationHistory.slice();},
    arrangementSnapshot() {
      return {mode:get(arrangementMode),time:audioTimeline.getPositionSeconds(),pgm:get(pgmSource),
        cuts:get(cuts),sections:get(arrangement),activeSectionIndex:get(activeSectionIndex),
        loop:get(arrangementLoopRegion),timing:get(timingSettings)};
    },
    /** Read-only production Timing diagnostics; does not run the benchmark harness. */
    timingSnapshot() {
      return { workspace:get(playbackWorkspace), ...timingRuntime.diagnostics,
        settings:get(timingSettings),status:get(timingStatus),live:get(timingLive),
        render:webGpuEngine.getRenderDiagnostics(),
        htmlVideos:Object.fromEntries(activeRackSlotIds().map(slot=>{const video=videoPool.get(slot);return [slot,{paused:video?.paused,time:video?.currentTime}];})) };
    },
    snapshot: buildSnapshot,
    /** Assign a module to a rack slot through the production domain path. */
    assignModule(row: 'top' | 'bottom', slotIndex: number, moduleId: string) {
      return assignModuleToSlot(row, slotIndex, moduleId);
    },
    /** Load a QA-served clip into a specific rack slot (drives the add-slot flow). */
    async loadClipIntoSlot(slotId: string, clipName: string) {
      const url = `/qa-media/${clipName}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`clip fetch failed: ${response.status}`);
      const blob = await response.blob();
      const file = new File([blob], clipName, { type: blob.type || 'video/mp4' });
      const result = await mediaRuntime.registerModuleClip(slotId, clipName, url, file);
      await videoPool.prewarm(slotId);
      videoPool.tick(true);
      return result.status;
    },
    /** PGM cut latency (scheduler decision -> first submitted PGM frame), ms. */
    cutLatency() {
      const cuts = getLatencySamples().filter((s) => s.label === 'pgm-cut');
      const sorted = cuts.map((s) => s.ms).sort((a, b) => a - b);
      const p = (q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
      return {
        count: sorted.length,
        mean: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0,
        p50: p(0.5),
        p95: p(0.95),
        max: sorted.length ? sorted[sorted.length - 1] : 0,
        samples: sorted
      };
    },
    async prepareEightVideoBenchmark(timeoutMs = 60_000) {
      const slots = rackSlotEntries();
      if (get(playbackWorkspace) === 'perform') {
        const deadline = performance.now() + timeoutMs;
        while (performance.now() < deadline) {
          const assets = performTimeSamplerFrames.diagnostics.assets;
          if (assets.length && assets.every(asset => asset.ready && !asset.loading && !asset.error) &&
            slots.every(({canvasId}) => performTimeSamplerFrames.textureFor(canvasId,get(videoLayers)[canvasId]??null))) {
            return this.eightVideoSnapshot();
          }
          await new Promise(resolve => setTimeout(resolve,100));
        }
        throw new Error('Timed out preparing all resident Perform clips');
      }
      if (slots.length !== 8) throw new Error(`Eight-video benchmark requires exactly 8 rack slots; found ${slots.length}`);
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        if (slots.every(({ canvasId }) => videoPool.hasReadyFrame(canvasId))) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!slots.every(({ canvasId }) => videoPool.hasReadyFrame(canvasId))) throw new Error('Timed out waiting for eight concurrent decoded clips');
      for (const { canvasId } of slots) videoPool.markFreeRun(canvasId);
      if (!audioEngine.getState().playing) await audioEngine.start();
      videoPool.tick(audioTimeline.getLastFrame() ?? true);
      return this.eightVideoSnapshot();
    },
    configureResidentBenchmark() {
      timingSettings.update(settings => ({...settings,preloadHeight:720,budgetGiB:20,performRemapping:true,
        performRamps:Object.fromEntries(RACK_SLOT_IDS.map(slot=>[slot,{enabled:true,ramp:{cycleBeats:2,shape:'linear' as const,
          points:[{id:'start',x:0,y:rateToY(1),tension:0},{id:'end',x:1,y:rateToY(1),tension:0}]}}]))}));
      moduleParams.update(params => Object.fromEntries(Object.entries(params).map(([id,value]) => [id,{...value,mix:0}])));
    },
    beginResidentFrameObservation(){
      stopResidentFrames?.();residentPresented={};
      const start=performance.now(),last=new Map<string,number>();
      stopResidentFrames=audioTimeline.subscribe(()=>{
        const diagnostics=webGpuEngine.getRenderDiagnostics();
        for(const {canvasId,moduleId} of rackSlotEntries()){
          const render=diagnostics[canvasId];
          if(!render || render.renderCount===last.get(canvasId))continue;
          last.set(canvasId,render.renderCount);
          const owned=performTimeSamplerFrames.textureFor(canvasId,get(videoLayers)[canvasId]??null);
          (residentPresented[moduleId]??=[]).push({elapsedMs:performance.now()-start,pts:render.sourceFramePts??-1,
            frameId:render.sourceFrameId??0,rate:owned?.rate??0,samplePath:render.samplePath,hasVideo:render.hasVideo===1});
        }
      },40);
    },
    endResidentFrameObservation(){
      stopResidentFrames?.();stopResidentFrames=null;
      return residentPresented;
    },
    async freezeResidentProofFrames(){
      // Keep the rendered images and their diagnostics fixed during PNG capture.
      // Playback clocks continue; these intentional pauses are outside observation.
      proofOverlay.textContent='CAPTURING FROZEN PROOF FRAMES · outside playback observation';
      proofOverlay.style.display='block';
      for(const {canvasId} of rackSlotEntries())webGpuEngine.setCanvasActive(canvasId,false);
      await webGpuEngine.getDevice()?.queue.onSubmittedWorkDone();
      return this.eightVideoSnapshot();
    },
    restoreResidentProofFrames(){
      for(const {canvasId} of rackSlotEntries())webGpuEngine.setCanvasActive(canvasId,true);
      proofOverlay.style.display='none';
    },
    performSamplerSnapshot() { return performTimeSamplerFrames.diagnostics; },
    upcomingSceneSnapshot() { return mediaRuntime.upcomingSceneSnapshot; },
    eightVideoSnapshot() {
      const top = get(rackTop);
      const ids = [...top, ...get(rackBottom)];
      const layers = get(videoLayers);
      const diagnostics = webGpuEngine.getRenderDiagnostics();
      const frame = audioTimeline.getLastFrame();
      if (!frame) throw new Error('Eight-video diagnostics require an active shared timeline');
      const slots = ids.map((moduleId, index) => {
        const canvasId = index < top.length ? `top-${index}` : `bottom-${index - top.length}`;
        const video = videoPool.get(canvasId);
        if (!video) throw new Error(`Eight-video rack slot has no HTMLVideoElement: ${canvasId}`);
        const owned = get(playbackWorkspace) === 'perform'
          ? performTimeSamplerFrames.textureFor(canvasId,layers[canvasId]??null) : null;
        const render = diagnostics[canvasId] as {
          source?: string | null; externalTextureImported?: boolean; externalTextureBound?: boolean;
          cachedTextureUploaded?: boolean; cachedTextureBound?: boolean; samplePath?: string; frameId?: number | null;
          sourceFrameId?:number|null; sourceFramePts?:number|null;
          renderCount?: number; skippedRenderCount?: number; targetFps?: number; frameIntervalMs?: number | null;
        } | undefined;
        const quality = typeof video.getVideoPlaybackQuality === 'function'
          ? video.getVideoPlaybackQuality()
          : { totalVideoFrames: 0, droppedVideoFrames: 0 };
        const duration = video.duration;
        const target = videoPool.getTimelineTarget(canvasId) ?? (Number.isFinite(duration) && duration > 0
          ? ((frame.positionSeconds % duration) + duration) % duration : video.currentTime);
        let drift = target - video.currentTime;
        if (Number.isFinite(duration) && duration > 0 && Math.abs(drift) > duration / 2) {
          drift += drift > 0 ? -duration : duration;
        }
        return {
          moduleId,
          canvasId,
          ownedFrame: owned ? {frameId:owned.frameId,pts:owned.pts,width:owned.width,height:owned.height} : undefined,
          fileName: layers[canvasId]?.name ?? '',
          elementIdentity: eightVideoIdentity(video),
          currentSrc: video.currentSrc,
          readyState: video.readyState,
          paused: video.paused,
          currentTime: video.currentTime,
          duration,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          totalVideoFrames: quality.totalVideoFrames,
          droppedVideoFrames: quality.droppedVideoFrames,
          driftSeconds: drift,
          render: {
            source: render?.source ?? null,
            externalTextureImported: render?.externalTextureImported === true,
            externalTextureBound: render?.externalTextureBound === true,
            cachedTextureUploaded: render?.cachedTextureUploaded === true,
            cachedTextureBound: render?.cachedTextureBound === true,
            samplePath: render?.samplePath ?? '',
            frameId: render?.frameId ?? null,
            sourceFrameId:render?.sourceFrameId??null,
            sourceFramePts:render?.sourceFramePts??null,
            renderCount: render?.renderCount ?? 0,
            skippedRenderCount: render?.skippedRenderCount ?? 0,
            targetFps: render?.targetFps ?? 0,
            frameIntervalMs: render?.frameIntervalMs ?? null
          }
        };
      });
      return {
        resident: get(playbackWorkspace) === 'perform' ? performTimeSamplerFrames.diagnostics : undefined,
        decoderCount: rackSlotEntries().filter(({ canvasId }) => !!videoPool.get(canvasId)).length,
        documentVideoCount: document.querySelectorAll('video').length,
        timelineGeneration: frame.generation,
        timelineFrameId: frame.frameId,
        transportSeconds: frame.transportSeconds,
        maxDriftSeconds: Math.max(...slots.map((slot) => Math.abs(slot.driftSeconds))),
        slots
      };
    },
    catalogHotSwapCatalog() {
      return listCatalog().map((mod) => ({
        moduleId: mod.id,
        row: mod.row,
        shaderKey: mod.shaderKey ?? mod.id,
        effectMode: SHADER_EFFECT_MODE[mod.shaderKey ?? mod.id] ?? Number.NaN
      }));
    },
    catalogHotSwapSnapshot(phase: 'before' | 'settle' = 'settle', elapsedMs = 0) {
      const frame = audioTimeline.getLastFrame();
      if (!frame) throw new Error('Catalog hot-swap diagnostics require an active shared timeline');
      const diagnostics = webGpuEngine.getRenderDiagnostics();
      const slots = rackSlotEntries().map(({ canvasId, moduleId }) => {
        const video = videoForRackSlot(canvasId);
        const canvas = document.querySelector(`[data-canvas-id="${canvasId}"]`);
        if (!video) throw new Error(`Catalog hot-swap slot has no HTMLVideoElement: ${canvasId}`);
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error(`Catalog hot-swap slot has no stable canvas: ${canvasId}`);
        const render = diagnostics[canvasId] as unknown as Record<string, unknown> | undefined;
        const duration = video.duration;
        const target = targetForRackSlot(canvasId) ?? (Number.isFinite(duration) && duration > 0
          ? ((frame.positionSeconds % duration) + duration) % duration : video.currentTime);
        let drift = target - video.currentTime;
        if (Number.isFinite(duration) && duration > 0 && Math.abs(drift) > duration / 2) {
          drift += drift > 0 ? -duration : duration;
        }
        const quality = typeof video.getVideoPlaybackQuality === 'function'
          ? video.getVideoPlaybackQuality()
          : { totalVideoFrames: 0 };
        return {
          canvasId,
          canvasIdentity: eightVideoCanvasIdentity(canvas),
          moduleId,
          sourceId: String(render?.sourceId ?? canvasId),
          elementIdentity: eightVideoIdentity(video),
          currentSrc: video.currentSrc,
          currentTime: video.currentTime,
          totalVideoFrames: quality.totalVideoFrames,
          driftSeconds: drift,
          renderCount: Number(render?.renderCount ?? 0),
          bindingId: String(render?.bindingId ?? ''),
          renderedModuleId: String(render?.effectModuleId ?? render?.moduleId ?? ''),
          renderedSourceId: String(render?.sourceId ?? ''),
          effectMode: Number(render?.effectMode ?? Number.NaN),
          rendererSource: typeof render?.source === 'string' ? render.source : null,
          samplePath: String(render?.samplePath ?? ''),
          sourceFramePts: Number(render?.sourceFramePts ?? Number.NaN),
          externalTextureImported: render?.externalTextureImported===true,
          externalTextureBound: render?.externalTextureBound===true,
          cachedTextureUploaded: render?.cachedTextureUploaded===true,
          cachedTextureBound: render?.cachedTextureBound === true
        };
      });
      return {
        phase,
        elapsedMs,
        decoderCount: rackSlotEntries().filter(({ canvasId }) => !!videoForRackSlot(canvasId)).length,
        documentVideoCount: document.querySelectorAll('video').length,
        timelineGeneration: frame.generation,
        timelineFrameId: frame.frameId,
        transportSeconds: frame.transportSeconds,
        slots
      };
    },
    catalogHotSwapBaseline() {
      const snapshot = this.catalogHotSwapSnapshot('before', 0);
      return {
        decoderCount: snapshot.decoderCount,
        documentVideoCount: snapshot.documentVideoCount,
        timelineGeneration: snapshot.timelineGeneration,
        slots: snapshot.slots.map(({ canvasId, canvasIdentity, elementIdentity, currentSrc, sourceId }) =>
          ({ canvasId, canvasIdentity, elementIdentity, currentSrc, sourceId }))
      };
    },
    async stressCatalogModule(moduleId: string, preferredSlotIndex: number, settleMs = 1_000) {
      const def = listCatalog().find((item) => item.id === moduleId);
      if (!def) throw new Error(`Unknown catalog module: ${moduleId}`);
      const row = def.row === 'bottom' ? 'bottom' as const : 'top' as const;
      const rowSlots = row === 'top' ? get(rackTop) : get(rackBottom);
      if (rowSlots.length < 2) throw new Error(`Catalog hot-swap requires at least two ${row} slots`);
      let slotIndex = ((preferredSlotIndex % rowSlots.length) + rowSlots.length) % rowSlots.length;
      if (rowSlots[slotIndex] === moduleId) slotIndex = (slotIndex + 1) % rowSlots.length;

      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const before = this.catalogHotSwapSnapshot('before', 0);
      const accepted = assignModuleToSlot(row, slotIndex, moduleId);
      const start = performance.now();
      const samples = [before];
      const settleDurationMs = Math.min(5_000, Math.max(1_000, settleMs));
      do {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        samples.push(this.catalogHotSwapSnapshot('settle', performance.now() - start));
      } while (performance.now() - start < settleDurationMs);

      const selectedCanvasId = `${row}-${slotIndex}`;
      const selectedSlot = samples.at(-1)?.slots.find((slot) => slot.canvasId === selectedCanvasId);
      const selectedVideo = selectedSlot ? videoForRackSlot(selectedCanvasId) : undefined;
      if (!selectedSlot || !selectedVideo) throw new Error(`Selected swap slot is unavailable: ${selectedCanvasId}`);
      cutImmediate(moduleId);
      webGpuEngine.setPgmLiveModule(moduleId, selectedCanvasId);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const pgmRender = webGpuEngine.getRenderDiagnostics().pgm as { source?: string | null; sourceId?: string } | undefined;
      const pgmVideo = pgmRender?.sourceId ? videoPool.get(pgmRender.sourceId) : undefined;
      return {
        moduleId,
        row,
        slotIndex,
        accepted,
        expectedEffectMode: SHADER_EFFECT_MODE[def.shaderKey ?? def.id] ?? Number.NaN,
        samples,
        pgm: {
          selectedCanvasId,
          selectedElementIdentity: eightVideoIdentity(selectedVideo),
          pgmElementIdentity: pgmVideo ? eightVideoIdentity(pgmVideo) : '',
          selectedCurrentSrc: selectedVideo.currentSrc,
          rendererSource: pgmRender?.source ?? null,
          rendererSourceId: pgmRender?.sourceId ?? '',
          decoderCount: rackSlotEntries().filter(({ canvasId }) => !!videoForRackSlot(canvasId)).length,
          documentVideoCount: document.querySelectorAll('video').length
        }
      };
    },
    async cutEightVideoPgm(moduleId: string, settleMs = 250) {
      const selectedCanvasId = currentRackSlotForModule(moduleId);
      const selected = selectedCanvasId ? videoPool.get(selectedCanvasId) : undefined;
      if (!selected) throw new Error(`Cannot cut missing eight-video slot: ${moduleId}`);
      cutImmediate(moduleId);
      webGpuEngine.setPgmLiveModule(moduleId, selectedCanvasId!);
      await new Promise((resolve) => setTimeout(resolve, settleMs));
      if(get(playbackWorkspace)==='perform'){
        const deadline=performance.now()+500;
        do{
          await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
          const pgm=webGpuEngine.getRenderDiagnostics().pgm;
          const frame=performTimeSamplerFrames.textureFor(selectedCanvasId!,get(videoLayers)[selectedCanvasId!]??null);
          if(pgm?.sourceId===selectedCanvasId && frame && pgm.sourceFramePts===frame.pts)break;
        }while(performance.now()<deadline);
      }
      const render = webGpuEngine.getRenderDiagnostics().pgm as {
        sourceId?: string;
        sourceFrameId?:number|null;
        sourceFramePts?:number|null;
        source?: string | null; externalTextureImported?: boolean; externalTextureBound?: boolean;
        cachedTextureUploaded?: boolean; cachedTextureBound?: boolean; samplePath?: string;
      } | undefined;
      const rendererVideo = render?.sourceId ? videoPool.get(render.sourceId) : undefined;
      const owned=selectedCanvasId?performTimeSamplerFrames.textureFor(selectedCanvasId,get(videoLayers)[selectedCanvasId]??null):null;
      return {
        moduleId,
        selectedOwnedFrameId:owned?.frameId,
        pgmOwnedFrameId:render?.sourceFrameId,
        selectedOwnedFramePts:owned?.pts,
        pgmOwnedFramePts:render?.sourceFramePts,
        decoderCount: rackSlotEntries().filter(({ canvasId }) => !!videoPool.get(canvasId)).length,
        documentVideoCount: document.querySelectorAll('video').length,
        selectedElementIdentity: eightVideoIdentity(selected),
        pgmElementIdentity: rendererVideo ? eightVideoIdentity(rendererVideo) : '',
        selectedSourceId: selectedCanvasId,
        rendererSourceId: render?.sourceId ?? '',
        selectedCurrentSrc: selected.currentSrc,
        rendererSource: render?.source ?? null,
        externalTextureImported: render?.externalTextureImported === true,
        externalTextureBound: render?.externalTextureBound === true,
        cachedTextureUploaded: render?.cachedTextureUploaded === true,
        cachedTextureBound: render?.cachedTextureBound === true,
        samplePath: render?.samplePath ?? ''
      };
    },
    realAudioSnapshot() {
      const state = audioEngine.getState();
      return {
        ...audioEngine.getProofPlaybackDiagnostics(),
        transportSeconds: audioTimeline.getLastFrame()?.positionSeconds ?? 0,
        bpm: state.bpm,
        analysisStatus: state.analysisStatus,
        analysisConfidence: state.analysisConfidence
      };
    },
    async waitForClips(count = 8, timeoutMs = 30_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const snap = buildSnapshot();
        if (snap.clipsLoaded >= count) return snap;
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`Timed out waiting for ${count} ready clips`);
    },
    /** Redline (or other upload) decoded — required before transport can play for real. */
    async waitForSongReady(timeoutMs = 90_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const snap = buildSnapshot();
        const media = audioEngine.getProofPlaybackDiagnostics();
        if (
          snap.usingUploadedTrack &&
          media.mediaReadyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
          Number.isFinite(media.mediaDurationSeconds) &&
          media.mediaDurationSeconds > 0
        ) {
          return snap;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('Timed out waiting for uploaded song decode');
    },
    /** Hosted/fallback rhythm finished — matches `?qaAutoplay=1` boot before `start()`. */
    async waitForRhythmReady(timeoutMs = 90_000) {
      await audioEngine.waitForRhythmReady(timeoutMs);
      return buildSnapshot();
    },
    async waitForAnalysis(expected: string | string[] = 'ready', timeoutMs = 90_000) {
      const targets = Array.isArray(expected) ? expected : [expected];
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const snap = buildSnapshot();
        if (targets.includes(snap.analysisStatus)) return snap;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`Timed out waiting for analysis status ${targets.join('|')}`);
    },
    async waitForPlaying(timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (audioEngine.getState().playing) return buildSnapshot();
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('Timed out waiting for playback');
    },
    async waitForSequencerArmed(timeoutMs = 90_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (buildSnapshot().sequencerArmed) return buildSnapshot();
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('Timed out waiting for sequencer ARM');
    },
    /** Headed proof: uploaded track may show playing while element time stalls until frames publish. */
    async waitForUploadPlaybackMotion(timeoutMs = 45_000) {
      const deadline = Date.now() + timeoutMs;
      const initialTransport =
        audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      const initialMedia = audioEngine.getProofPlaybackDiagnostics().mediaCurrentTime;
      while (Date.now() < deadline) {
        audioTimeline.publishFrame();
        videoPool.tick(audioTimeline.getLastFrame() ?? true);
        const d = audioEngine.getProofPlaybackDiagnostics();
        const transport =
          audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
        const mediaMoved = d.mediaCurrentTime - initialMedia > 0.04;
        const transportMoved = transport - initialTransport > 0.04;
        if (
          d.usingUploadedTrack &&
          audioEngine.getState().playing &&
          !d.mediaPaused &&
          d.contextState === 'running' &&
          (mediaMoved || transportMoved || d.mediaCurrentTime > 0.05)
        ) {
          return { ...d, transportSeconds: transport };
        }
        if (!audioEngine.getState().playing || d.mediaPaused || d.contextState !== 'running') {
          await audioEngine.resumeAfterBackground();
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(
        'Upload playback motion timeout: ' +
          JSON.stringify({
            ...audioEngine.getProofPlaybackDiagnostics(),
            transportSeconds:
              audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds()
          })
      );
    },
    async waitForUploadedTrackLoad(afterGeneration: number, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const snap = buildSnapshot();
        if (snap.uploadedTrackLoadGeneration > afterGeneration) return snap;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for uploaded track load after generation ${afterGeneration}`);
    },
    stopTransport() {
      audioEngine.stop('qa');
      return buildSnapshot();
    },
    async startTransport() {
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        if (!audioEngine.getState().playing) {
          await audioEngine.start();
        }
        if (audioEngine.getState().playing) return buildSnapshot();
        await new Promise((r) => setTimeout(r, 250));
      }
      return buildSnapshot();
    },
    /** Simulates TopBar CLIPS — fetch fixture files and run the same loader. */
    async loadTopBarClips(count = 8) {
      const files = await fetchManifestClipFiles(count);
      const result = await loadRackClipsFromFiles(files);
      const want = Math.min(count, result.loaded);
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const snap = buildSnapshot();
        if (snap.clipsLoaded >= want) return { ...result, snap };
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`Timed out waiting for ${want} ready clips after TopBar load`);
    },
    /** Load the committed fixtures into the eight stable rack media slots once. */
    async loadVisualProofFixtures() {
      const files = await fetchManifestClipFiles(8);
      if (files.length !== 8) throw new Error(`Visual proof requires 8 fixture clips; received ${files.length}`);
      const result = await loadRackClipsFromFiles(files);
      if (result.loaded !== 8) throw new Error(`Fixture assignment loaded ${result.loaded}/8 stable slots`);
      const slotIds = activeRackSlotIds();
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const missing = slotIds.filter((slotId) => !videoPool.hasReadyFrame(slotId));
        if (missing.length === 0) {
          return {
            loaded: slotIds.length,
            assignments: Object.fromEntries(slotIds.map((slotId) => [slotId, get(videoLayers)[slotId]?.name ?? null]))
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error('Timed out waiting for eight fixed visual-proof slot fixtures');
    },
    visualProofRealMediaSelectionState() {
      return { generation: visualProofSelectionGeneration };
    },
    async waitForVisualProofRealMediaSelection(afterGeneration: number, expectedName: string, timeoutMs = 5_000) {
      const deadline = performance.now() + timeoutMs;
      while (visualProofSelectionGeneration <= afterGeneration && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (visualProofSelectionGeneration <= afterGeneration) throw new Error(`Timed out waiting for capture-phase File selection: ${expectedName}`);
      if (visualProofSelectionError) throw new Error(visualProofSelectionError);
      const file = visualProofRealFiles[0];
      if (!file || file.name !== expectedName) throw new Error(`Captured ${file?.name ?? 'no file'}; expected ${expectedName}`);
      return { generation: visualProofSelectionGeneration, name: file.name, size: file.size, sha256: await visualProofSelectionHash };
    },
    async attachVisualProofRealClipToModule(moduleId: string) {
      const file = visualProofRealFiles[0];
      if (!file) throw new Error('No single real-media File was retained from the visible CLIP picker');
      const selectedCanvasId = ensureVisualProofModuleSlot(moduleId);
      const result = await mediaRuntime.registerModuleFileClip(selectedCanvasId, file);
      if (result.status !== 'success') throw new Error(`Real-media clip failed to load: ${file.name}`);
      cutImmediate(moduleId);
      webGpuEngine.setPgmLiveModule(moduleId, selectedCanvasId);
      if (get(playbackWorkspace) === 'perform') {
        await this.waitForVisualProofClip(moduleId, file.name, 60_000);
        return this.readVisualProofLiveClip();
      }
      videoPool.tick(audioTimeline.getLastFrame() ?? false);
      const deadline = performance.now() + 30_000;
      while (performance.now() < deadline) {
        const video = videoPool.get(selectedCanvasId);
        const pgm = webGpuEngine.getRenderDiagnostics().pgm as {
          bindingId?: string; source?: string | null; externalTextureImported?: boolean;
          externalTextureBound?: boolean; samplePath?: string;
        } | undefined;
        if (video && videoPool.hasReadyFrame(selectedCanvasId) && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
            video.videoWidth > 0 && video.videoHeight > 0 && Number.isFinite(video.duration) && video.duration > 0 &&
            pgm?.bindingId === 'pgm' && pgm.source === video.currentSrc && pgm.externalTextureImported === true &&
            pgm.externalTextureBound === true && pgm.samplePath === 'external-texture') {
          return { moduleId, sourceId: selectedCanvasId, fileName: file.name, currentSrc: video.currentSrc, videoWidth: video.videoWidth, videoHeight: video.videoHeight, durationSeconds: video.duration };
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      throw new Error(`Timed out waiting for decoded PGM frame for ${file.name} on ${moduleId}`);
    },
    async releaseVisualProofRealClip(moduleId: string, previousSource = '') {
      const sourceId = visualProofModuleSlots.get(moduleId) ?? currentRackSlotForModule(moduleId);
      const previousBank = sourceId ? serialResidentFrame(sourceId)?.bankId : undefined;
      if (sourceId) await mediaRuntime.removeModuleClip(sourceId);
      visualProofModuleSlots.delete(moduleId);
      const deadline = performance.now() + 5_000;
      let pgm = webGpuEngine.getRenderDiagnostics().pgm as { source?: string | null; hasVideo?: number } | undefined;
      while (((previousSource && pgm?.source === previousSource) ||
          (previousBank !== undefined && performTimeSamplerFrames.diagnostics.assets.some(asset => asset.id === previousBank))) && performance.now() < deadline) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        pgm = webGpuEngine.getRenderDiagnostics().pgm as { source?: string | null; hasVideo?: number } | undefined;
      }
      return {
        moduleId,
        released: (!sourceId || !videoPool.get(sourceId)) &&
          (previousBank === undefined || !performTimeSamplerFrames.diagnostics.assets.some(asset => asset.id === previousBank)),
        previousSourceUnbound: !previousSource || pgm?.source !== previousSource,
        decodedCount: activeRackSlotIds().filter((slotId) => videoPool.hasReadyFrame(slotId)).length
      };
    },
    async releaseAllVisualProofClips() {
      for (const slotId of RACK_SLOT_IDS) {
        if (videoPool.get(slotId) || get(videoLayers)[slotId]) await mediaRuntime.removeModuleClip(slotId);
      }
      visualProofModuleSlots.clear();
      // Let resident reconciliation observe the empty rack before a same-file reattach.
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return { decodedCount: activeRackSlotIds().filter((slotId) => videoPool.hasReadyFrame(slotId)).length };
    },
    realMediaDecodedCount() {
      return activeRackSlotIds().filter((slotId) => videoPool.hasReadyFrame(slotId)).length;
    },
    focusVisualProofModule(moduleId: string) {
      const sourceId = ensureVisualProofModuleSlot(moduleId);
      cutImmediate(moduleId);
      webGpuEngine.setPgmLiveModule(moduleId, sourceId);
      return { moduleId, sourceId, pgmModule: get(pgmSource) };
    },
    showVisualProofRealVideoProgress(index: number, total: number, fileName: string) {
      proofOverlay.textContent = `REAL VIDEO ${index}/${total} — ${fileName}`;
      proofOverlay.style.display = 'block';
      return proofOverlay.textContent;
    },
    hideVisualProofRealVideoProgress() {
      proofOverlay.style.display = 'none';
    },
    async waitForVisualProofClip(moduleId: string, fileName: string, timeoutMs = 30_000) {
      const { sourceId } = this.focusVisualProofModule(moduleId);
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        const video = videoPool.get(sourceId);
        const pgm = webGpuEngine.getRenderDiagnostics().pgm as {
          bindingId?: string; source?: string | null; externalTextureImported?: boolean;
          externalTextureBound?: boolean; samplePath?: string;
        } | undefined;
        const resident = serialResidentFrame(sourceId);
        if (get(playbackWorkspace) === 'perform') {
          if (get(videoLayers)[sourceId]?.name === fileName && resident?.ready && resident.htmlPaused &&
              pgm?.bindingId === 'pgm' && pgm.samplePath === 'resident-frame-bank' && pgm.source === video?.currentSrc) {
            return { moduleId, sourceId, pgmModule: get(pgmSource), currentSrc: video!.currentSrc, bindingId: pgm.bindingId };
          }
        } else if (get(videoLayers)[sourceId]?.name === fileName && video && videoPool.hasReadyFrame(sourceId) &&
            pgm?.bindingId === 'pgm' && pgm.source === video.currentSrc && pgm.externalTextureImported === true &&
            pgm.externalTextureBound === true && pgm.samplePath === 'external-texture') {
          return { moduleId, sourceId, pgmModule: get(pgmSource), currentSrc: video.currentSrc, bindingId: pgm.bindingId };
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(`Timed out waiting for serial real clip ${fileName} on ${moduleId}`);
    },
    readVisualProofLiveClip() {
      const moduleId = get(pgmSource);
      const frame = audioTimeline.getLastFrame();
      const render = webGpuEngine.getRenderDiagnostics().pgm as {
        sourceId?: string;
        bindingId?: string;
        hasVideo?: number; externalTextureImported?: boolean; externalTextureBound?: boolean;
        samplePath?: string; source?: string | null; dimensions?: string | null; frameId?: number | null;
        videoSize?: string; timelineFrameId?: number;
      } | undefined;
      const sourceId = render?.sourceId ?? visualProofModuleSlots.get(moduleId) ?? '';
      const video = sourceId ? videoPool.get(sourceId) : undefined;
      if (!video || !frame) throw new Error('Live real-media diagnostics are unavailable');
      const resident = serialResidentFrame(sourceId);
      if (get(playbackWorkspace) === 'perform' && !resident) throw new Error('Resident real-media frame is unavailable');
      return {
        moduleId,
        pgmModule: get(pgmSource),
        bindingId: render?.bindingId ?? '',
        sourceId,
        fileName: get(videoLayers)[sourceId]?.name ?? '',
        currentSrc: video.currentSrc,
        readyState: video.readyState,
        videoWidth: resident?.width ?? video.videoWidth,
        videoHeight: resident?.height ?? video.videoHeight,
        durationSeconds: video.duration,
        mediaTimeSeconds: resident?.sourcePts ?? video.currentTime,
        transportSeconds: frame.transportSeconds,
        contextTimeSeconds: frame.contextTimeSeconds,
        centralFrameId: frame.frameId,
        hasVideo: render?.hasVideo === 1,
        externalTextureImported: render?.externalTextureImported === true,
        externalTextureBound: render?.externalTextureBound === true,
        samplePath: render?.samplePath ?? '',
        rendererSource: render?.source ?? null,
        rendererDimensions: render?.dimensions ?? null,
        rendererFrameId: render?.frameId ?? null,
        videoSize: resident ? `${resident.width}x${resident.height}` : render?.videoSize ?? null,
        residentFrame: resident
      };
    },
    async warmVisualProofRealClip(moduleId: string, durationMs = 900) {
      const { sourceId } = this.focusVisualProofModule(moduleId);
      if (!audioEngine.getState().playing) {
        await this.startTransport();
      }
      if (get(playbackWorkspace) === 'perform') {
        const deadline = performance.now() + durationMs;
        while (performance.now() < deadline) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        return this.readVisualProofLiveClip();
      }
      const video = videoPool.get(sourceId);
      if (video?.paused) {
        try {
          await video.play();
        } catch {
          /* headed proof may reject until gesture; transport tick still advances decode */
        }
      }
      const decodeDeadline = performance.now() + Math.min(6_000, durationMs + 2_000);
      while (performance.now() < decodeDeadline) {
        audioTimeline.publishFrame();
        videoPool.tick(audioTimeline.getLastFrame() ?? true);
        const clip = videoPool.get(sourceId);
        if (
          clip &&
          clip.videoWidth > 0 &&
          clip.videoHeight > 0 &&
          clip.readyState >= 2 &&
          videoPool.hasReadyFrame(sourceId)
        ) {
          break;
        }
        if (clip && clip.duration > 0.1 && clip.currentTime < 0.02) {
          clip.currentTime = 0.05;
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const deadline = performance.now() + durationMs;
      while (performance.now() < deadline) {
        audioTimeline.publishFrame();
        videoPool.tick(audioTimeline.getLastFrame() ?? true);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return this.readVisualProofLiveClip();
    },
    async sampleVisualProofFrameCadence(durationMs = 1100) {
      const before = this.readVisualProofLiveClip();
      const intervals: number[] = [];
      const residentFrames: Array<{wall:number;renderFrameId:number;sourceFrameId:number;sourcePts:number}> = [];
      const started = performance.now();
      let previous = performance.now();
      const deadline = previous + durationMs;
      while (performance.now() < deadline) {
        await new Promise<void>((resolve) => requestAnimationFrame((now) => {
          audioTimeline.publishFrame();
          if (!before.residentFrame) videoPool.tick(audioTimeline.getLastFrame() ?? true);
          if (before.residentFrame) {
            const render = webGpuEngine.getRenderDiagnostics().pgm;
            const last = residentFrames.at(-1);
            if (render?.frameId != null && render.sourceFramePts != null && render.sourceFrameId != null &&
                (!last || render.sourceFramePts !== last.sourcePts)) {
              residentFrames.push({wall:now,renderFrameId:render.frameId,sourceFrameId:render.sourceFrameId,sourcePts:render.sourceFramePts});
            }
          }
          intervals.push(now - previous);
          previous = now;
          resolve();
        }));
      }
      const sorted = [...intervals].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? Infinity;
      return {
        before,
        after: this.readVisualProofLiveClip(),
        residentFrames,
        durationMs: performance.now() - started,
        frameIntervalsMs: intervals,
        sampleCount: intervals.length,
        p95IntervalMs: p95,
        maxIntervalMs: Math.max(...intervals),
        droppedFrames: intervals.filter((value) => value > 34).length,
        stalledFrames: intervals.filter((value) => value > 100).length
      };
    },
    async sampleRealAudioPlayback(durationMs = 3000) {
      audioEngine.setVolume(0.72);
      if (!audioEngine.getState().playing) await audioEngine.start();
      await audioEngine.resumeAfterBackground();
      const before = audioEngine.getProofPlaybackDiagnostics();
      const transportBefore =
        audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      let rmsPeak = before.rms;
      let amplitudePeak = before.amplitude;
      const deadline = performance.now() + durationMs;
      while (performance.now() < deadline) {
        audioTimeline.publishFrame();
        videoPool.tick(audioTimeline.getLastFrame() ?? true);
        const sample = audioEngine.getProofPlaybackDiagnostics();
        if (sample.contextState !== 'running') {
          await audioEngine.resumeAfterBackground();
        }
        rmsPeak = Math.max(rmsPeak, sample.rms);
        amplitudePeak = Math.max(amplitudePeak, sample.amplitude);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      const after = audioEngine.getProofPlaybackDiagnostics();
      const transportAfter =
        audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      return {
        before,
        after,
        rmsPeak,
        amplitudePeak,
        transportAdvanceSeconds: transportAfter - transportBefore,
        transportTimeBefore: transportBefore,
        transportTimeAfter: transportAfter,
        observationDurationMs: durationMs
      };
    },
    async resetVisualProofUiState() {
      moduleCollapsed.set({});
      fxLibOpen.set(true);
      pgmRailOpen.set(true);
      clearParams();
      audioEngine.setTempo(1);
      audioEngine.setPitch(0);
      audioEngine.setVolume(0.72);
      const keyShift = audioEngine.getSoundTouchState().keySemitones;
      if (keyShift !== 0) audioEngine.nudgeKey(-keyShift);
      if (!audioEngine.getState().usingUploadedTrack) {
        throw new Error('Visual proof requires Redline loaded through SONG -> LOCAL ONLY');
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return buildSnapshot();
    },
    async restoreVisualProofRack() {
      rackTop.set([...visualProofInitialRack.top]);
      rackBottom.set([...visualProofInitialRack.bottom]);
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      return { top: [...get(rackTop)], bottom: [...get(rackBottom)] };
    },
    async exerciseAudioControls() {
      const before = buildSnapshot();
      audioEngine.setTempo(1.35);
      audioEngine.setPitch(2);
      audioEngine.setVolume(0.65);
      audioEngine.cycleKey();
      await new Promise((r) => setTimeout(r, 100));
      const after = buildSnapshot();
      const rateEvents = audioEngine
        .drainTransportEvents()
        .filter((e) => e.type === 'immediate-parameter-change' && e.parameter === 'rate');
      return {
        before,
        after,
        rateEvents: rateEvents.length,
        controlsApplied:
          after.soundTouch.tempo === 1.35 &&
          after.soundTouch.pitchSemitones === 2 &&
          after.soundTouch.key !== before.soundTouch.key &&
          after.soundTouch.volume === 0.65
      };
    },
    async sampleBeatMotion(durationMs = 1500) {
      const samples: Array<{ t: number; beatPhase: number; beat: number; transportSeconds: number }> = [];
      const start = performance.now();
      while (performance.now() - start < durationMs) {
        const s = buildSnapshot();
        samples.push({
          t: performance.now() - start,
          beatPhase: s.beatPhase,
          beat: s.beat,
          transportSeconds: s.transportSeconds
        });
        await new Promise((r) => setTimeout(r, 120));
      }
      const phaseDelta = beatPhaseRange(samples);
      const transportDelta =
        samples.length > 1 ? samples.at(-1)!.transportSeconds - samples[0]!.transportSeconds : 0;
      return { samples, phaseDelta, transportDelta, playing: buildSnapshot().playing };
    },
    seedQaTriggerMarksForCommit() {
      arrangementTriggers.set([
        { id: 'qa-trigger-a', slotIndex: 1, seconds: 1 },
        { id: 'qa-trigger-b', slotIndex: 4, seconds: 2.05 },
      ]);
      return { triggerMarkCount: get(arrangementTriggers).length };
    },
    moveQaTriggerMark(id: string, seconds: number) {
      moveTriggerMark(id, seconds);
      return get(arrangementTriggers).find((mark) => mark.id === id) ?? null;
    },
    deleteQaTriggerMark(id: string) {
      deleteTriggerMark(id);
      return { triggerMarkCount: get(arrangementTriggers).length };
    },
    commitQaTriggerMarksForQa() {
      const cutCountBefore = get(cuts).length;
      const grid = get(analysisBeatGrid);
      const bpm = buildSnapshot().bpm || 120;
      const totalSteps = get(arrangementTotalSteps);
      const result = commitTriggerMarksToCuts('all', totalSteps, grid, bpm);
      return {
        ...result,
        cutCountBefore,
        cutCountAfter: get(cuts).length,
        beatGridLength: grid.length,
        totalSteps,
      };
    },
    /** Simulate REC ticks — PGM clip span + one trigger mark (issue #25 REC gate). */
    exerciseQaArrangementRec() {
      const modules = [...get(rackTop), ...get(rackBottom)];
      const liveModule = get(pgmSource);
      const frameAt = (positionSeconds: number, playing = true) => {
        const bpm = buildSnapshot().bpm || 120;
        return qaTimelineFrame(positionSeconds, bpm, playing);
      };
      beginArrangementRecording(1, true);
      tickArrangementRecorder(frameAt(1.25), modules, {});
      tickArrangementRecorder(frameAt(1.75), modules, { [liveModule]: 0.05 });
      tickArrangementRecorder(frameAt(2), modules, { [liveModule]: 0.2 });
      endArrangementRecording(2.5);
      const clips = get(arrangementClips);
      const triggers = get(arrangementTriggers);
      return {
        recording: get(arrangementRecording),
        clipCount: clips.length,
        triggerCount: triggers.length,
        clip: clips[0] ?? null,
        trigger: triggers[0] ?? null,
      };
    },
    /** Mirror transport poll loop wrap (ARRANGE/PERFORM + ARMED). */
    applyLoopTransportPoll() {
      const loop = get(arrangementLoopRegion);
      const frame = audioTimeline.getLastFrame();
      if (!loop || !frame) {
        return { applied: false as const, reason: 'no-loop-or-frame' };
      }
      const target = loopSeekTargetSeconds(loop, frame.playing, frame.positionSeconds);
      if (target == null) {
        return {
          applied: false as const,
          loop,
          positionSeconds: frame.positionSeconds,
          playing: frame.playing
        };
      }
      audioEngine.seek(target);
      audioTimeline.seek(target, 'loop-wrap');
      audioTimeline.publishFrame();
      const after = audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      return { applied: true as const, loop, target, positionAfter: after };
    },
    async exerciseQaLoopWrapWithArmed() {
      const loop = get(arrangementLoopRegion);
      if (!loop) throw new Error('Loop region is not set');
      if (!get(sequencerArmed)) throw new Error('Sequencer not armed');
      if (!audioEngine.getState().playing) {
        await this.startTransport();
      }
      const atLoopEnd = Math.max(loop.startSeconds + 0.5, loop.endSeconds - 0.015);
      audioEngine.seek(atLoopEnd);
      audioTimeline.seek(atLoopEnd);
      const settleDeadline = performance.now() + 2_500;
      while (performance.now() < settleDeadline) {
        audioTimeline.publishFrame();
        const pos =
          audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
        if (pos >= atLoopEnd - 0.04) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      let wrapped = this.applyLoopTransportPoll();
      for (let i = 0; i < 24 && wrapped.applied !== true; i++) {
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        audioTimeline.publishFrame();
        wrapped = this.applyLoopTransportPoll();
      }
      const positionSeconds =
        audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      return {
        loop,
        wrapped: wrapped.applied === true,
        positionSeconds,
        detail: wrapped
      };
    },
    async exerciseQaArmedSequencerCut(options?: { durationMs?: number; pollMs?: number }) {
      const before = buildSnapshot();
      if (!before.sequencerArmed) {
        throw new Error('Sequencer not armed');
      }
      if (!before.playing) {
        await audioEngine.start();
      }
      const durationMs = options?.durationMs ?? 18_000;
      const pollMs = options?.pollMs ?? 250;
      clearLatencySamples();
      let stepMoved = false;
      let pgmMoved = false;
      let lastStep = before.sequencerLastStep;
      let lastPgm = before.pgmModule;
      const deadline = performance.now() + durationMs;

      while (performance.now() < deadline) {
        await new Promise((r) => setTimeout(r, pollMs));
        const snap = buildSnapshot();
        if (snap.sequencerLastStep !== lastStep && snap.sequencerLastStep >= 0) {
          stepMoved = true;
        }
        if (lastPgm && snap.pgmModule && snap.pgmModule !== lastPgm) {
          pgmMoved = true;
          break;
        }
        lastStep = snap.sequencerLastStep;
        lastPgm = snap.pgmModule;
        const pgmCutCount = getLatencySamples().filter((s) => s.label === 'pgm-cut').length;
        if (pgmCutCount > 0) break;
      }

      const after = buildSnapshot();
      const pgmCutCount = getLatencySamples().filter((s) => s.label === 'pgm-cut').length;
      if (after.sequencerLastStep !== before.sequencerLastStep && after.sequencerLastStep >= 0) {
        stepMoved = true;
      }
      if (after.pgmModule && before.pgmModule && after.pgmModule !== before.pgmModule) {
        pgmMoved = true;
      }
      const transportDeltaSeconds = (after.transportSeconds ?? 0) - (before.transportSeconds ?? 0);
      return {
        before,
        after,
        stepMoved,
        pgmMoved,
        pgmCutCount,
        transportDeltaSeconds,
        cutLatency: this.cutLatency()
      };
    },
    async nudgeArmedSequencerForQa(seekAheadSeconds = 24) {
      const before = buildSnapshot();
      if (!before.sequencerArmed) {
        throw new Error('Sequencer not armed');
      }
      const startPos =
        audioTimeline.getLastFrame()?.transportSeconds ?? audioTimeline.getPositionSeconds();
      const target = Math.max(0, startPos + seekAheadSeconds);
      audioEngine.seek(target);
      audioTimeline.seek(target);
      for (let i = 0; i < 32; i++) {
        audioTimeline.publishFrame();
        videoPool.tick(audioTimeline.getLastFrame() ?? true);
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      }
      const after = buildSnapshot();
      return {
        before,
        after,
        stepMoved:
          after.sequencerLastStep !== before.sequencerLastStep && after.sequencerLastStep >= 0,
        pgmMoved:
          Boolean(before.pgmModule) &&
          Boolean(after.pgmModule) &&
          after.pgmModule !== before.pgmModule,
        pgmCutCount: getLatencySamples().filter((s) => s.label === 'pgm-cut').length
      };
    },
    /** Sample time-manipulation modules while transport runs — beat should advance. */
    async sampleTimeModules(durationMs = 3000) {
      const ids = ['speedramp', 'tapdelay', 'timesampler', 'transition'] as const;
      const samples: Array<Record<string, unknown>> = [];
      const start = performance.now();
      while (performance.now() - start < durationMs) {
        const snap = buildSnapshot();
        const row: Record<string, unknown> = {
          t: performance.now() - start,
          beat: snap.beat,
          beatPhase: snap.beatPhase,
          playing: snap.playing
        };
        for (const id of ids) {
          const m = snap.modules[id];
          if (m) {
            row[`${id}_time`] = m.currentTime;
            row[`${id}_rate`] = m.playbackRate;
            row[`${id}_ready`] = m.hasReadyFrame;
          }
        }
        samples.push(row);
        await new Promise((r) => setTimeout(r, 150));
      }
      const first = samples[0] ?? {};
      const last = samples.at(-1) ?? {};
      const beatMoved = Number(last.beat) > Number(first.beat);
      const speedrampRateVaried =
        samples.some((s) => Number(s.speedramp_rate) !== Number(first.speedramp_rate));
      const timesamplerTimeMoved = Math.abs(Number(last.timesampler_time) - Number(first.timesampler_time)) > 0.05;
      return {
        samples,
        beatMoved,
        speedrampRateVaried,
        timesamplerTimeMoved,
        allReady: ids.every((id) => samples.every((s) => s[`${id}_ready`] === true))
      };
    },
    /** Randomize params on all rack modules while clips play — no throw = pass. */
    async exerciseLiveControls(iterations = 20) {
      const ids = [...new Set([...get(rackTop), ...get(rackBottom)])];
      const params = get(moduleParams);
      const errors: string[] = [];
      for (let i = 0; i < iterations; i++) {
        for (const id of ids) {
          const modParams = params[id];
          if (!modParams) continue;
          const keys = Object.keys(modParams);
          const key = keys[i % keys.length];
          if (!key) continue;
          try {
            const next = Math.round(Math.random() * 100);
            updateParam(id, key, next);
          } catch (err) {
            errors.push(`${id}.${key}: ${String(err)}`);
          }
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      const snap = buildSnapshot();
      return {
        ok: errors.length === 0 && snap.clipsLoaded >= 8,
        errors,
        clipsLoaded: snap.clipsLoaded,
        playing: snap.playing
      };
    },
    /** List catalog modules and whether each has a WGSL effect mode registered. */
    auditShaderCatalog() {
      return listCatalog().map((mod) => ({
        id: mod.id,
        shaderKey: mod.shaderKey ?? mod.id,
        effectMode: SHADER_EFFECT_MODE[mod.shaderKey ?? mod.id] ?? null,
        hasShader: (mod.shaderKey ?? mod.id) in SHADER_EFFECT_MODE
      }));
    },
    visualProofCatalog() {
      return listCatalog().flatMap((mod) => {
        const shaderKey = mod.shaderKey ?? mod.id;
        return [
          { id: `module:${mod.id}`, kind: 'module', subjectId: mod.id, label: mod.name },
          {
            id: `shader:${shaderKey}`,
            kind: 'shader',
            subjectId: shaderKey,
            label: `${mod.name} WGSL effect`,
            effectMode: SHADER_EFFECT_MODE[shaderKey] ?? null
          },
          ...(MODULE_PRESETS[mod.id] ?? []).map((preset) => ({
            id: `preset:${mod.id}:${preset.n}`,
            kind: 'preset',
            subjectId: `${mod.id}:${preset.n}`,
            label: `${mod.name} — ${preset.title}`
          }))
        ];
      });
    },
    async prepareVisualProofBaseline(itemId: string) {
      const [kind, moduleId, presetNumber] = itemId.split(':');
      const mod = listCatalog().find((entry) => {
        return kind === 'shader' ? (entry.shaderKey ?? entry.id) === moduleId : entry.id === moduleId;
      });
      if (!mod || !['module', 'shader', 'preset'].includes(kind)) {
        throw new Error(`Unsupported visual-proof item: ${itemId}`);
      }
      const sourceId = ensureVisualProofModuleSlot(mod.id);
      updateParams(mod.id, mod.params);
      if (kind === 'preset') {
        const preset = (MODULE_PRESETS[mod.id] ?? []).find((entry) => entry.n === presetNumber);
        if (!preset) throw new Error(`Preset not found: ${itemId}`);
        // A preset may be the product default. Establish a different parameter
        // state so applying it still has to demonstrate the intended change.
        const current = get(moduleParams)[mod.id];
        if (Object.entries(preset.set).every(([key, value]) => current[key] === value)) {
          const [key, value] = Object.entries(preset.set)[0];
          updateParam(mod.id, key, value >= 100 ? value - 1 : value + 1);
        }
      }
      bypassed.update((state) => ({ ...state, [mod.id]: true }));
      // Rack bypass controls automatic source selection; it does not mute the
      // shader. A dry visual baseline must explicitly set effect MIX to zero.
      updateParam(mod.id, 'mix', 0);
      cutImmediate(mod.id);
      webGpuEngine.setPgmLiveModule(mod.id, sourceId);
      await new Promise((resolve) => setTimeout(resolve, 120));
      return {
        snapshot: buildSnapshot(),
        moduleId: mod.id,
        sourceId,
        fixtureClipName: get(videoLayers)[sourceId]?.name ?? '',
        currentSrc: videoPool.get(sourceId)?.currentSrc ?? '',
        bypassed: true,
        params: { ...get(moduleParams)[mod.id] }
      };
    },
    async applyVisualProofItem(itemId: string) {
      const [kind, moduleId, presetNumber] = itemId.split(':');
      const mod = listCatalog().find((entry) => {
        return kind === 'shader' ? (entry.shaderKey ?? entry.id) === moduleId : entry.id === moduleId;
      });
      if (!mod || !['module', 'shader', 'preset'].includes(kind)) {
        throw new Error(`Unsupported visual-proof item: ${itemId}`);
      }
      const sourceId = ensureVisualProofModuleSlot(mod.id);
      updateParams(mod.id, mod.params);
      if (kind === 'preset') {
        const preset = (MODULE_PRESETS[mod.id] ?? []).find((entry) => entry.n === presetNumber);
        if (!preset) throw new Error(`Preset not found: ${itemId}`);
        updateParams(mod.id, preset.set);
      } else {
        const [key, value] = Object.entries(mod.params)[0] ?? [];
        if (!key || value === undefined) throw new Error(`No proof parameter exists for ${mod.id}`);
        updateParam(mod.id, key, value >= 100 ? value - 1 : value + 1);
      }
      bypassed.update((state) => ({ ...state, [mod.id]: false }));
      cutImmediate(mod.id);
      webGpuEngine.setPgmLiveModule(mod.id, sourceId);
      await new Promise((resolve) => setTimeout(resolve, 180));
      const after = buildSnapshot();
      const render = after.render.pgm as { effectMode?: number; effectModuleId?: string; sourceId?: string } | undefined;
      const expectedMode = SHADER_EFFECT_MODE[mod.shaderKey ?? mod.id];
      if (expectedMode === undefined || render?.effectMode !== expectedMode ||
          render.effectModuleId !== mod.id || render.sourceId !== sourceId) {
        throw new Error(
          `WGSL effect did not render for ${itemId}: expected mode ${String(expectedMode)}, got ${String(render?.effectMode)}`
        );
      }
      return {
        snapshot: after,
        expectedMode,
        moduleId: mod.id,
        sourceId,
        fixtureClipName: get(videoLayers)[sourceId]?.name ?? '',
        currentSrc: videoPool.get(sourceId)?.currentSrc ?? '',
        bypassed: false,
        params: { ...get(moduleParams)[mod.id] }
      };
    },
    async setVisualProofTimelinePosition(targetSeconds: number) {
      if (!audioEngine.getState().usingUploadedTrack) {
        throw new Error('Fixed visual proof requires the uploaded QA audio fixture');
      }
      audioTimeline.pause();
      audioTimeline.seek(targetSeconds);
      const moduleId = get(pgmSource);
      const sourceId = visualProofModuleSlots.get(moduleId) ?? ensureVisualProofModuleSlot(moduleId);
      webGpuEngine.setPgmLiveModule(moduleId, sourceId);
      const video = videoPool.get(sourceId);
      if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error(`Fixed fixture media is not ready for ${moduleId}`);
      }
      // TimeSampler owns source-time actuation. Prime its deterministic schedule
      // before seeking so the generic transport target cannot race AppLoop.
      let timeSamplerSourceSeconds: number | undefined;
      if (moduleId === 'timesampler') {
        audioTimeline.publishFrame();
        timeSamplerSourceSeconds = audioEngine.getLiveScheduleFrame()?.timeSampler.sourceTimestampSeconds;
      }
        // Priming can render the stopped frame itself. Invalidate PGM again so
        // the observation below can prove consumption of its published frame.
        webGpuEngine.setPgmLiveModule(moduleId, sourceId);
      const expectedMediaTimeSeconds = visualProofExpectedMediaTime(
        moduleId,
        targetSeconds,
        video.duration,
        timeSamplerSourceSeconds
      );
      const seekDeadline = performance.now() + 15_000;
      const residentPath = get(playbackWorkspace) === 'perform';
      if (!residentPath) {
      while (video.seeking && performance.now() < seekDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      videoPool.seekModule(sourceId, expectedMediaTimeSeconds);
      while (
        (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth < 1 || video.videoHeight < 1 ||
          Math.abs(video.currentTime - expectedMediaTimeSeconds) > 2 / 30) &&
        performance.now() < seekDeadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (video.seeking || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
          Math.abs(video.currentTime - expectedMediaTimeSeconds) > 2 / 30) {
        throw new Error(`Post-seek decoded frame is not ready for ${moduleId}`);
      }
      if (moduleId !== 'timesampler' && moduleId !== 'speedramp') videoPool.markFreeRun(sourceId);
      }
      type ProofRender = {
        bindingId?: string;
        timelineFrameId?: number;
        timelineGeneration?: number;
        fixedStepIndex?: number;
        uniformHash?: string;
        hasVideo?: number;
        externalTextureImported?: boolean;
        externalTextureBound?: boolean;
        samplePath?: string;
        source?: string | null;
        sourceId?: string;
        effectModuleId?: string;
        dimensions?: string | null;
        frameId?: number | null;
        sourceFrameId?: number | null;
        sourceFramePts?: number | null;
      };
      let frame = audioTimeline.getLastFrame()!;
      let proofSubscriberFrames: number[] = [];
      let render: ProofRender | undefined;
      const renderDeadline = performance.now() + 5_000;
      do {
        proofSubscriberFrames = [];
        const unsubscribe = audioTimeline.subscribe((published) => proofSubscriberFrames.push(published.frameId), 1000);
        frame = audioTimeline.publishFrame();
        unsubscribe();
        render = webGpuEngine.getRenderDiagnostics().pgm as ProofRender | undefined;
        const resident = serialResidentFrame(sourceId);
        const bindingReady = residentPath ? resident?.ready && resident.htmlPaused &&
          render?.samplePath === 'resident-frame-bank' && render.sourceFrameId === resident.sourceFrameId &&
          render.sourceFramePts === resident.sourcePts && Math.abs(resident.sourcePts - expectedMediaTimeSeconds) <= 2 / 30 :
          render?.externalTextureImported === true && render.externalTextureBound === true && render.samplePath === 'external-texture';
        if (render?.bindingId === 'pgm' && render.timelineFrameId === frame.frameId && render.hasVideo === 1 && bindingReady &&
            render.sourceId === sourceId && render.effectModuleId === moduleId && render.source === video.currentSrc) break;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      } while (performance.now() < renderDeadline);
      const residentFrame = serialResidentFrame(sourceId);
      const bindingReady = residentPath ? residentFrame?.ready && residentFrame.htmlPaused &&
        render?.samplePath === 'resident-frame-bank' && render.sourceFrameId === residentFrame.sourceFrameId &&
        render.sourceFramePts === residentFrame.sourcePts && Math.abs(residentFrame.sourcePts - expectedMediaTimeSeconds) <= 2 / 30 :
        render?.externalTextureImported === true && render.externalTextureBound === true && render.samplePath === 'external-texture';
      if (!render || render.bindingId !== 'pgm' || render.timelineFrameId !== frame.frameId || render.hasVideo !== 1 || !bindingReady ||
          render.sourceId !== sourceId || render.effectModuleId !== moduleId || render.source !== video.currentSrc) {
        throw new Error(`Renderer did not consume central frame ${frame.frameId} for ${moduleId}`);
      }
      return {
        requestedSeconds: targetSeconds,
        transportSeconds: frame.transportSeconds,
        audioContextCurrentTime: frame.contextTimeSeconds,
        source: 'AudioContext.currentTime' as const,
        centralFrameId: frame.frameId,
        subscriberFrameIds: [frame.frameId, ...proofSubscriberFrames, render.timelineFrameId],
        generation: frame.generation,
        deterministicSeed: frame.deterministicSeed,
        fixedStepSeconds: frame.fixedStepSeconds,
        fixedStepIndex: frame.fixedStepIndex,
        uniformHash: render.uniformHash,
        expectedMediaTimeSeconds,
        actualMediaTimeSeconds: residentFrame?.sourcePts ?? video.currentTime,
        mediaTimeToleranceSeconds: 2 / 30,
        sourceId,
        fixtureClipName: get(videoLayers)[sourceId]?.name ?? '',
        currentSrc: video.currentSrc,
        videoWidth: residentFrame?.width ?? video.videoWidth,
        videoHeight: residentFrame?.height ?? video.videoHeight,
        durationSeconds: video.duration,
        rendererHasVideo: render.hasVideo === 1,
        bindingId: render.bindingId,
        externalTextureImported: render.externalTextureImported === true,
        externalTextureBound: render.externalTextureBound === true,
        samplePath: render.samplePath ?? '',
        rendererSource: render.source ?? null,
        rendererDimensions: render.dimensions ?? null,
        rendererFrameId: render.frameId ?? null,
        residentFrame,
        moduleId
      };
    },
    /** Cycle PGM through every catalog module; confirm ready frame + shader mode. */
    async exerciseAllShaderModes(delayMs = 400) {
      const results: Array<{
        id: string;
        effectMode: number | null;
        hasReadyFrame: boolean;
        videoWidth: number;
      }> = [];
      for (const mod of listCatalog()) {
        const sourceId = ensureVisualProofModuleSlot(mod.id);
        cutImmediate(mod.id);
        webGpuEngine.setPgmLiveModule(mod.id, sourceId);
        await new Promise((r) => setTimeout(r, delayMs));
        const video = videoPool.get(sourceId);
        const render = webGpuEngine.getRenderDiagnostics().pgm;
        results.push({
          id: mod.id,
          effectMode: render?.effectModuleId === mod.id && render?.sourceId === sourceId
            ? render.effectMode : null,
          hasReadyFrame: videoPool.hasReadyFrame(sourceId),
          videoWidth: video?.videoWidth ?? 0
        });
      }
      return {
        ok: results.every((r) => r.hasReadyFrame && r.videoWidth > 0 && r.effectMode !== null),
        results,
        rackReady: results.filter((r) => r.hasReadyFrame).length,
        rackTotal: results.length,
        shaderModesRegistered: results.filter((r) => r.effectMode !== null).length,
        catalogTotal: results.length
      };
    },
    sampleCanvasPixel(canvasId: string) {
      const canvas = document.querySelector(
        `[data-canvas-id="${canvasId}"]`
      ) as HTMLCanvasElement | null;
      if (!canvas) return null;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { method: 'webgpu-only' as const };
      const w = canvas.width;
      const h = canvas.height;
      if (w < 1 || h < 1) return { r: 0, g: 0, b: 0, w, h };
      const d = ctx.getImageData(Math.floor(w / 2), Math.floor(h / 2), 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], w, h };
    },
    getEngine() {
      return { webGpuEngine, videoPool, audioEngine };
    }
  };

  (window as Window & { __BMX_QA__?: typeof api }).__BMX_QA__ = api;
}
