import { PREVIEW_TARGET_FPS } from '$lib/platform/desktopPerformance';
import { RACK_SLOT_COUNT } from '$lib/modules/rackSlots';
import { residentPreparationBlockers, residentFrameCadenceBlockers, type ResidentPresentedFrame, type ResidentProofSnapshot, type ResidentFrameProof } from './residentProof';
import {
  PROOF_REPORT_SCHEMA_VERSION,
  REDLINE_EXPECTED_BPM,
  validateArtifactProvenance,
  type ArtifactProvenance
} from '$lib/qa/artifactProvenance';
import { REDLINE_AUDIO_NAME, REDLINE_VIDEO_NAMES, REDLINE_VIDEO_SOURCE_PATHS } from '$lib/qa/redlineProofMedia';

export const EIGHT_VIDEO_WARMUP_MS = 5_000;
export const EIGHT_VIDEO_OBSERVATION_MS = 30_000;
export const EIGHT_VIDEO_SLOT_COUNT = 8;
export const LEGACY_DRIFT_REPORT_THRESHOLD_SECONDS = 0.4;

export interface EightVideoSlotSample {
  ownedFrame?: ResidentFrameProof;
  moduleId: string;
  fileName: string;
  elementIdentity: string;
  currentSrc: string;
  readyState: number;
  paused: boolean;
  currentTime: number;
  videoWidth: number;
  videoHeight: number;
  duration: number;
  totalVideoFrames: number;
  droppedVideoFrames: number;
  render: {
    source: string | null;
    sourceFrameId?: number | null;
    sourceFramePts?: number | null;
    externalTextureImported: boolean;
    externalTextureBound: boolean;
    cachedTextureUploaded: boolean;
    cachedTextureBound: boolean;
    samplePath: string;
    frameId: number | null;
    renderCount: number;
    skippedRenderCount: number;
    targetFps: number;
    frameIntervalMs: number | null;
  };
}

export interface EightVideoScreenshotEvidence {
  frozenFrame?: {frameId:number;pts:number;afterFrameId:number;afterPts:number};
  moduleId: string;
  firstPath: string;
  secondPath: string;
  firstSha256: string;
  secondSha256: string;
  firstNonBlackPixelRatio: number;
  secondNonBlackPixelRatio: number;
  pixelMotionRatio: number;
}

export interface CatalogHotSwapSlotSample {
  externalTextureImported?:boolean;
  externalTextureBound?:boolean;
  cachedTextureUploaded?:boolean;
  sourceFramePts?: number;
  canvasId: string;
  canvasIdentity: string;
  moduleId: string;
  sourceId: string;
  elementIdentity: string;
  currentSrc: string;
  currentTime: number;
  totalVideoFrames: number;
  driftSeconds: number;
  renderCount: number;
  bindingId: string;
  renderedModuleId: string;
  renderedSourceId: string;
  effectMode: number;
  rendererSource: string | null;
  samplePath: string;
  cachedTextureBound: boolean;
}

export interface CatalogHotSwapFrameSample {
  phase: 'before' | 'settle';
  elapsedMs: number;
  decoderCount: number;
  documentVideoCount: number;
  timelineGeneration: number;
  timelineFrameId: number;
  transportSeconds: number;
  slots: CatalogHotSwapSlotSample[];
}

export interface CatalogHotSwapStressEvidence {
  resident?: boolean;
  mutationPath: 'assignModuleToSlot';
  catalog: Array<{ moduleId: string; row: 'top' | 'bottom' | 'both'; shaderKey: string; effectMode: number }>;
  baseline: {
    decoderCount: number;
    documentVideoCount: number;
    timelineGeneration: number;
    slots: Array<Pick<CatalogHotSwapSlotSample, 'canvasId' | 'canvasIdentity' | 'elementIdentity' | 'currentSrc' | 'sourceId'>>;
  };
  steps: Array<{
    index: number;
    moduleId: string;
    row: 'top' | 'bottom';
    slotIndex: number;
    accepted: boolean;
    expectedEffectMode: number;
    samples: CatalogHotSwapFrameSample[];
    screenshot: { path: string; sha256: string; nonBlackPixelRatio: number };
    pgm: {
      selectedCanvasId: string;
      selectedElementIdentity: string;
      pgmElementIdentity: string;
      selectedCurrentSrc: string;
      rendererSource: string | null;
      rendererSourceId: string;
      decoderCount: number;
      documentVideoCount: number;
    };
  }>;
}

export interface EightVideoProofReport {
  analysisReference?: { path:'/presets/redline-studio.json'; sha256:string; songSha256:string; bpm:number };
  resident?: { preparedWhilePlaying: boolean; prepared: ResidentProofSnapshot; afterStress: ResidentProofSnapshot;
    presented: Record<string,ResidentPresentedFrame[]> };
  schemaVersion: typeof PROOF_REPORT_SCHEMA_VERSION;
  provenance: ArtifactProvenance;
  warmupMs: number;
  observationMs: number;
  environment: {
    browserProduct: string;
    userAgent: string;
    headless: boolean;
    commandLine: string[];
    /** Optional runtime label, e.g. `web`, `tauri-macos-native`. */
    runtime?: string;
    gpu: {
      vendor: string;
      architecture: string;
      device: string;
      description: string;
      isFallbackAdapter: boolean | null;
      softwareRenderer: boolean;
      deviceCreated: boolean;
    };
  };
  humanObservation: { observed: boolean; operator: string; lagObserved: boolean };
  fixtures: Array<{
    relativePath: string;
    name: string;
    size: number;
    sha256: string;
    durationSeconds: number;
    width: number | null;
    height: number | null;
    codecs: string[];
    formatName: string;
  }>;
  loadedVia: 'UI CLIPS multi-file';
  audio: {
    sourceKind?: string;
    transportTimeDelta?: number;
    fileName: string;
    loadedVia: 'SONG -> ANALYZE';
    usingUploadedTrack: boolean;
    analysisStatus: string;
    analysisConfidence: number | null;
    bpm: number;
    contextState: string;
    contextTimeDelta: number;
    mediaTimeDelta: number;
    mediaPaused: boolean;
    mediaMuted: boolean;
    volume: number;
    rmsPeak: number;
    amplitudePeak: number;
  };
  decoderCount: number;
  samples: Array<{
    resident?: ResidentProofSnapshot;
    elapsedMs: number;
    decoderCount: number;
    documentVideoCount: number;
    timelineGeneration: number;
    timelineFrameId: number;
    transportSeconds: number;
    maxDriftSeconds: number;
    slots: EightVideoSlotSample[];
  }>;
  networkRequests: string[];
  screenshots: EightVideoScreenshotEvidence[];
  pgmCuts: Array<{
    selectedOwnedFrameId?: number;
    pgmOwnedFrameId?: number | null;
    selectedOwnedFramePts?: number;
    pgmOwnedFramePts?: number | null;
    moduleId: string;
    decoderCount: number;
    documentVideoCount: number;
    selectedElementIdentity: string;
    pgmElementIdentity: string;
    selectedSourceId: string;
    rendererSourceId: string;
    selectedCurrentSrc: string;
    rendererSource: string | null;
    externalTextureImported: boolean;
    externalTextureBound: boolean;
    cachedTextureUploaded: boolean;
    cachedTextureBound: boolean;
    samplePath: string;
  }>;
  hotSwap: CatalogHotSwapStressEvidence;
  legacyDriftReport: {
    thresholdSeconds: typeof LEGACY_DRIFT_REPORT_THRESHOLD_SECONDS;
    releaseCriterion: false;
    maxObservedSeconds: number;
    exceeded: boolean;
  };
  errors: { console: string[]; network: string[]; gpu: string[]; uncaught: string[] };
}

export function summarizeLegacyDrift(
  samples: EightVideoProofReport['samples'],
  hotSwap: CatalogHotSwapStressEvidence
): EightVideoProofReport['legacyDriftReport'] {
  const values = [
    ...samples.map((sample) => Math.abs(sample.maxDriftSeconds)),
    ...hotSwap.steps.flatMap((step) => step.samples.flatMap((sample) =>
      sample.slots.map((slot) => Math.abs(slot.driftSeconds))))
  ].filter(Number.isFinite);
  const maxObservedSeconds = values.length ? Math.max(...values) : 0;
  return {
    thresholdSeconds: LEGACY_DRIFT_REPORT_THRESHOLD_SECONDS,
    releaseCriterion: false,
    maxObservedSeconds,
    exceeded: maxObservedSeconds > LEGACY_DRIFT_REPORT_THRESHOLD_SECONDS
  };
}

export function evaluateCatalogHotSwapStress(evidence: CatalogHotSwapStressEvidence | undefined) {
  const count=evidence?.resident?RACK_SLOT_COUNT:EIGHT_VIDEO_SLOT_COUNT;
  const blockers: string[] = [];
  const fail = (condition: unknown, message: string) => { if (condition) blockers.push(message); };
  if (!evidence) return { passed: false, blockers: ['all-catalog hot-swap evidence is missing'] };

  fail(evidence.mutationPath !== 'assignModuleToSlot', 'hot swaps did not use the rack assignment domain path');
  fail(evidence.catalog.length < 1, 'runtime catalog discovery returned no modules');
  fail(new Set(evidence.catalog.map((item) => item.moduleId)).size !== evidence.catalog.length,
    'runtime catalog contains duplicate module IDs');
  fail(evidence.catalog.some((item) => !item.shaderKey || !Number.isFinite(item.effectMode)),
    'runtime catalog contains an unregistered shader effect mode');
  fail(evidence.baseline.decoderCount !== count ||
    evidence.baseline.documentVideoCount !== count ||
    evidence.baseline.slots.length !== count,
  'hot-swap baseline must contain exactly eight decoders, videos, and slots');

  const baseline = new Map(evidence.baseline.slots.map((slot) => [slot.canvasId, slot]));
  fail(baseline.size !== count ||
    new Set(evidence.baseline.slots.map((slot) => slot.canvasIdentity)).size !== count ||
    new Set(evidence.baseline.slots.map((slot) => slot.elementIdentity)).size !== count ||
    new Set(evidence.baseline.slots.map((slot) => slot.currentSrc)).size !== count,
  'hot-swap baseline identities and sources must be eight distinct stable values');

  const catalogById = new Map(evidence.catalog.map((item) => [item.moduleId, item]));
  fail(evidence.steps.length !== evidence.catalog.length, 'every discovered catalog module requires one deterministic swap step');
  fail(new Set(evidence.steps.map((step) => step.moduleId)).size !== evidence.catalog.length ||
    evidence.catalog.some((item) => !evidence.steps.some((step) => step.moduleId === item.moduleId)),
  'hot-swap steps do not cover every discovered catalog module exactly once');

  const generations = new Set<number>([evidence.baseline.timelineGeneration]);
  for (const [expectedIndex, step] of evidence.steps.entries()) {
    const catalog = catalogById.get(step.moduleId);
    fail(step.index !== expectedIndex, `hot-swap step order is not deterministic: ${step.moduleId}`);
    fail(!catalog || (catalog.row !== 'both' && catalog.row !== step.row), `hot-swap row affinity failed: ${step.moduleId}`);
    fail(!step.accepted, `rack assignment rejected catalog module: ${step.moduleId}`);
    fail(!catalog || step.expectedEffectMode !== catalog.effectMode, `shader effect mode mismatch: ${step.moduleId}`);
    fail(step.samples.length < 30 || step.samples[0]?.phase !== 'before' || !step.samples.some((sample) => sample.phase === 'settle') ||
      (step.samples.at(-1)?.elapsedMs ?? 0) < 1_000,
      `rAF evidence does not span before mutation through settle: ${step.moduleId}`);
    fail(!step.screenshot.path || !step.screenshot.sha256 || step.screenshot.nonBlackPixelRatio < 0.02,
      `swap screenshot evidence is missing or black: ${step.moduleId}`);

    const before = step.samples[0];
    const after = step.samples.at(-1);
    for (const sample of step.samples) {
      generations.add(sample.timelineGeneration);
      fail(sample.decoderCount !== count || sample.documentVideoCount !== count ||
        sample.slots.length !== count, `decoder/video count changed during swap: ${step.moduleId}`);
      for (const slot of sample.slots) {
        const base = baseline.get(slot.canvasId);
        fail(!base || (!evidence.resident && slot.canvasIdentity !== base.canvasIdentity) || slot.elementIdentity !== base.elementIdentity ||
          slot.currentSrc !== base.currentSrc || slot.sourceId !== base.sourceId,
        `slot media or canvas identity changed during swap: ${step.moduleId}:${slot.canvasId}`);
        fail(slot.bindingId !== slot.canvasId || slot.renderedModuleId !== slot.moduleId ||
          slot.renderedSourceId !== slot.sourceId || slot.rendererSource !== slot.currentSrc,
        `renderer binding/effect/source mismatch: ${step.moduleId}:${slot.canvasId}`);
        const expected = catalogById.get(slot.moduleId)?.effectMode;
        fail(expected === undefined || slot.effectMode !== expected,
          `rendered shader effect mode mismatch: ${step.moduleId}:${slot.canvasId}`);
        fail(evidence.resident ? slot.samplePath!=='resident-frame-bank'||!slot.cachedTextureBound||
          slot.externalTextureImported!==false||slot.externalTextureBound!==false||slot.cachedTextureUploaded!==false :
          !['external-texture', 'cached-video-texture'].includes(slot.samplePath),
          `synthetic or missing video sample appeared during swap: ${step.moduleId}:${slot.canvasId}`);
        fail(!evidence.resident && slot.cachedTextureBound && slot.moduleId !== 'timesampler',
          `persistent video cache was used outside timesampler: ${step.moduleId}:${slot.canvasId}`);
      }
    }
    fail(!before || !after || after.timelineFrameId <= before.timelineFrameId ||
      after.transportSeconds <= before.transportSeconds,
    `timeline did not advance through swap: ${step.moduleId}`);
    if (before && after) {
      const beforeSlots = new Map(before.slots.map((slot) => [slot.canvasId, slot]));
      fail(after.slots.some((slot) => {
        const prior = beforeSlots.get(slot.canvasId);
        if(evidence.resident){
          // Module changes can reattach a binding and reset its render counter.
          // Compare only samples from that binding's current lifetime.
          const lifetime=step.samples.flatMap(sample=>sample.slots.filter(item=>item.canvasId===slot.canvasId &&
            item.canvasIdentity===slot.canvasIdentity && item.moduleId===slot.moduleId));
          return !prior || lifetime.length<2 || slot.renderCount<=lifetime[0].renderCount ||
            lifetime.some(item=>!Number.isFinite(item.sourceFramePts)) || new Set(lifetime.map(item=>item.sourceFramePts)).size<2 ||
            (prior.moduleId===slot.moduleId && prior.canvasIdentity!==slot.canvasIdentity);
        }
        return !prior || (!evidence.resident && slot.totalVideoFrames <= prior.totalVideoFrames) || slot.renderCount <= prior.renderCount;
      }), `video decode/render frames did not advance through swap: ${step.moduleId}`);
    }
    const selected = baseline.get(step.pgm.selectedCanvasId);
    fail(!selected || step.pgm.decoderCount !== count ||
      step.pgm.documentVideoCount !== count ||
      step.pgm.selectedElementIdentity !== selected.elementIdentity ||
      step.pgm.pgmElementIdentity !== selected.elementIdentity ||
      step.pgm.selectedCurrentSrc !== selected.currentSrc || step.pgm.rendererSource !== selected.currentSrc ||
      step.pgm.rendererSourceId !== step.pgm.selectedCanvasId,
    `PGM did not reuse the selected slot decoder after swap: ${step.moduleId}`);
  }
  fail(generations.size !== 1, 'timeline generation changed during catalog hot swaps');
  return { passed: blockers.length === 0, blockers };
}

export function evaluateEightVideoProof(report: EightVideoProofReport) {
  const resident=report.provenance?.environment?.sourceBackend==='resident-frame-bank';
  const count=resident?RACK_SLOT_COUNT:EIGHT_VIDEO_SLOT_COUNT;
  const sourceTime=(slot:EightVideoSlotSample)=>resident?slot.render.sourceFramePts??Number.NaN:slot.currentTime;
  const width=(slot:EightVideoSlotSample)=>resident?slot.ownedFrame?.width??0:slot.videoWidth;
  const height=(slot:EightVideoSlotSample)=>resident?slot.ownedFrame?.height??0:slot.videoHeight;
  const blockers: string[] = [];
  const fail = (condition: unknown, message: string) => { if (condition) blockers.push(message); };
  const first = report.samples[0];
  const last = report.samples.at(-1);
  const firstSlots = first?.slots ?? [];
  const lastByModule = new Map((last?.slots ?? []).map((slot) => [slot.moduleId, slot]));
  const isRealVideoSample = (render: EightVideoSlotSample['render']) => resident ?
    render.cachedTextureBound && render.samplePath === 'resident-frame-bank' &&
      !render.externalTextureImported && !render.externalTextureBound && !render.cachedTextureUploaded &&
      Number.isFinite(render.sourceFrameId) && (render.sourceFrameId??0)>0 && Number.isFinite(render.sourceFramePts) && (render.sourceFramePts??-1)>=0 :
    (render.externalTextureImported && render.externalTextureBound && render.samplePath === 'external-texture') ||
    (render.cachedTextureBound && render.samplePath === 'cached-video-texture');

  fail(report.schemaVersion !== PROOF_REPORT_SCHEMA_VERSION, 'unsupported report schema');
  blockers.push(...validateArtifactProvenance(report.provenance));
  fail(report.loadedVia !== 'UI CLIPS multi-file', 'clips were not loaded through the UI CLIPS multi-file path');
  fail(report.warmupMs < EIGHT_VIDEO_WARMUP_MS, 'warmup was shorter than 5 seconds');
  fail(report.observationMs < EIGHT_VIDEO_OBSERVATION_MS, 'observation was shorter than 30 seconds');
  fail(report.environment.headless, 'benchmark must use headed Chrome');
  fail(!report.humanObservation.observed || !report.humanObservation.operator.trim() || report.humanObservation.lagObserved,
    'headed playback requires explicit lag-free physical-browser observation provenance');
  fail(!/Chrome\//.test(report.environment.browserProduct), 'browser is not Chrome');
  const shellKind = report.provenance?.environment?.shellKind;
  const runtimeClaimsTauri = /^tauri/i.test(report.environment.runtime ?? '');
  fail(runtimeClaimsTauri && shellKind !== 'tauri-desktop', 'report shell identity does not match captured runtime');
  fail(!runtimeClaimsTauri && !['browser', 'pwa'].includes(shellKind ?? ''),
    'report shell identity does not match captured runtime');
  const command = report.environment.commandLine.join(' ').toLowerCase();
  fail(command.includes('--autoplay-policy=no-user-gesture-required'),
    'release proof must use a visible PLAY gesture without an autoplay-policy bypass');
  fail(!report.environment.commandLine.includes('--enable-automation'), 'Chrome command-line provenance is unavailable');
  const gpu = report.environment.gpu;
  const gpuText = gpu ? Object.values(gpu).join(' ').toLowerCase() : '';
  fail(!gpu || gpu.softwareRenderer || gpu.isFallbackAdapter === true ||
    /swiftshader|llvmpipe|software/.test(`${command} ${gpuText}`), 'software or fallback GPU is forbidden');
  fail(!gpu?.deviceCreated, 'WebGPU device provenance is missing');
  fail(!gpu || ![gpu.vendor, gpu.architecture, gpu.device, gpu.description].some((value) => value.trim()),
    'GPU adapter identity metadata is missing');
  fail(report.fixtures.length !== count+1 || report.fixtures.filter((f) => f.width !== null).length !== count,
    'fixture metadata must contain exactly eight videos and Redline');
  const expectedVideoNames = REDLINE_VIDEO_NAMES.slice(0, count);
  const videoFixtures = report.fixtures.filter((fixture) => fixture.width !== null);
  fail(JSON.stringify(videoFixtures.map((fixture) => fixture.name)) !== JSON.stringify(expectedVideoNames) ||
    JSON.stringify(videoFixtures.map((fixture) => fixture.relativePath)) !== JSON.stringify(REDLINE_VIDEO_SOURCE_PATHS.slice(0, count)),
  'eight-video fixtures do not match the authoritative Redline manifest');
  fail(!report.fixtures.some((fixture) => fixture.name === REDLINE_AUDIO_NAME) ||
    report.fixtures.some((fixture) => fixture.size < 1 || fixture.durationSeconds <= 0 || fixture.codecs.length === 0 ||
      (fixture.width !== null && (fixture.width < 1 || (fixture.height ?? 0) < 1))), 'fixture codec metadata is incomplete');
  fail(new Set(report.fixtures.map((f) => f.sha256)).size !== report.fixtures.length, 'fixtures are not distinct');
  if(resident){
    fail(!report.resident || report.resident.preparedWhilePlaying,'resident preload was not observed before Play');
    blockers.push(...residentPreparationBlockers(report.resident?.prepared,
      [...report.samples.map(s=>s.resident),report.resident?.afterStress],expectedVideoNames));
    fail(report.hotSwap?.resident!==true,'resident catalog evidence is missing');
  }
  fail(report.decoderCount !== count, 'exactly eight video decoders must be active');
  fail(report.samples.some((sample) => sample.decoderCount !== count ||
    sample.documentVideoCount !== count || sample.slots.length !== count ||
    new Set(sample.slots.map((slot) => slot.elementIdentity)).size !== count ||
    new Set(sample.slots.map((slot) => slot.currentSrc)).size !== count),
  'every observation sample must prove exactly eight unique active video elements and sources');
  fail(firstSlots.length !== count || (last?.slots.length ?? 0) !== count,
    'every sample must contain eight rack slots');
  fail(report.samples.length < 25 || !first || !last || last.elapsedMs - first.elapsedMs < EIGHT_VIDEO_OBSERVATION_MS - 1_000,
    'observation sampling did not span the full 30-second window');
  fail(new Set(firstSlots.map((s) => s.elementIdentity)).size !== count,
    'HTMLVideoElement identities are not unique');
  fail(new Set(firstSlots.map((s) => s.currentSrc)).size !== count,
    'currentSrc identities are not unique');
  fail(new Set(firstSlots.map((s) => s.fileName)).size !== count, 'rack files are not unique');
  fail(report.samples.some((sample) => sample.slots.some((slot) =>
    (!resident && slot.readyState < 2 && slot.render.samplePath !== 'cached-video-texture') || width(slot) < 1 ||
    height(slot) < 1 || (resident ? !slot.paused : slot.paused) || !isRealVideoSample(slot.render) || slot.render.source !== slot.currentSrc)),
  'every slot must remain ready, playing, and backed by a real video texture throughout observation');

  for (const slot of firstSlots) {
    if(resident)blockers.push(...residentFrameCadenceBlockers(report.resident?.presented?.[slot.moduleId],report.observationMs)
      .map(message=>`${message}: ${slot.moduleId}`));
    const end = lastByModule.get(slot.moduleId);
    const shot = report.screenshots.find((item) => item.moduleId === slot.moduleId);
    if(resident)fail(!shot?.frozenFrame || !end || shot.frozenFrame.frameId!==end.render.sourceFrameId ||
      shot.frozenFrame.pts!==end.render.sourceFramePts || shot.frozenFrame.afterFrameId!==shot.frozenFrame.frameId ||
      shot.frozenFrame.afterPts!==shot.frozenFrame.pts,
    `resident screenshot was not captured from its frozen frame: ${slot.moduleId}`);
    const slotSeries = report.samples.map((sample) => sample.slots.find((item) => item.moduleId === slot.moduleId));
    let cumulativeAdvance = 0;
    for (let index = 1; index < slotSeries.length; index++) {
      const previous = slotSeries[index - 1], current = slotSeries[index];
      if (previous && current && previous.duration > 0) {
        cumulativeAdvance += ((sourceTime(current) - sourceTime(previous)) % previous.duration + previous.duration) % previous.duration;
      }
    }
    fail(!end || (!resident && (slot.readyState < 2 || end.readyState < 2)) || width(slot) < 1 || height(slot) < 1,
      `slot is not decoded: ${slot.moduleId}`);
    fail(!end || slotSeries.some((item) => !item || (resident ? !item.paused : item.paused)) || cumulativeAdvance < 1,
      `slot did not play concurrently: ${slot.moduleId}`);
    fail(!resident && (!end || end.totalVideoFrames <= slot.totalVideoFrames), `slot decoded no new frames: ${slot.moduleId}`);
    fail(!end || end.render.renderCount <= slot.render.renderCount || end.render.targetFps !== PREVIEW_TARGET_FPS ||
      slotSeries.some((item) => !item || item.render.frameIntervalMs === null || item.render.frameIntervalMs > 100),
      `slot render cadence/frame-time telemetry failed: ${slot.moduleId}`);
    fail(!resident && (!end || end.droppedVideoFrames - slot.droppedVideoFrames > Math.max(12, (end.totalVideoFrames - slot.totalVideoFrames) * 0.3)),
      `slot dropped excessive frames: ${slot.moduleId}`);
    fail(!end || (resident?end.render.renderCount-slot.render.renderCount:end.totalVideoFrames-slot.totalVideoFrames) / (report.observationMs / 1000) < 18,
      `slot decode cadence fell below 18 fps: ${slot.moduleId}`);
    fail(!isRealVideoSample(slot.render) || slot.render.source !== slot.currentSrc,
      `slot did not render through a real video texture: ${slot.moduleId}`);
    fail(!resident && !slotSeries.some((item) => item?.render.externalTextureImported && item.render.externalTextureBound &&
      item.render.samplePath === 'external-texture'), `slot never proved its live external-texture path: ${slot.moduleId}`);
    fail(!shot || shot.firstNonBlackPixelRatio < 0.02 || shot.secondNonBlackPixelRatio < 0.02,
      `slot rendered black: ${slot.moduleId}`);
    fail(!shot || shot.firstSha256 === shot.secondSha256 || shot.pixelMotionRatio < 0.002,
      `slot rendered a frozen image: ${slot.moduleId}`);
    const sample = report.provenance?.contentIntegrity?.primarySamples
      .find((entry) => entry.assetName === slot.fileName);
    if (!sample || !end || !shot || sample.assetSha256 !== report.fixtures.find((fixture) => fixture.name === slot.fileName)?.sha256 ||
        sample.observedSource !== end.currentSrc || sample.rendererSource !== end.render.source ||
        sample.sourceFrameId !== (resident?end.render.sourceFrameId:end.render.frameId) || Math.abs(sample.sourceTimestampSeconds - sourceTime(end)) > 1e-6 ||
        sample.outputFrameSha256 !== shot.secondSha256 || sample.width !== width(end) || sample.height !== height(end)) {
      blockers.push(`content-integrity sample does not match observed eight-video diagnostics: ${slot.moduleId}`);
    }
  }

  const expectedLegacyDrift = summarizeLegacyDrift(report.samples, report.hotSwap);
  fail(report.legacyDriftReport?.thresholdSeconds !== expectedLegacyDrift.thresholdSeconds ||
    report.legacyDriftReport?.releaseCriterion !== false ||
    report.legacyDriftReport?.maxObservedSeconds !== expectedLegacyDrift.maxObservedSeconds ||
    report.legacyDriftReport?.exceeded !== expectedLegacyDrift.exceeded,
  'legacy 400ms drift evidence is missing or inconsistent');
  fail(new Set(report.samples.map((sample) => sample.timelineGeneration)).size !== 1,
    'timeline generation changed during observation');
  fail(report.pgmCuts.length !== count || new Set(report.pgmCuts.map((cut) => cut.moduleId)).size !== count,
    'PGM did not cut across all eight slots');
  for (const cut of report.pgmCuts) {
    fail(cut.decoderCount !== count || cut.documentVideoCount !== count ||
      cut.pgmElementIdentity !== cut.selectedElementIdentity || cut.rendererSource !== cut.selectedCurrentSrc ||
      cut.rendererSourceId !== cut.selectedSourceId,
      `PGM used a ninth or mismatched decoder: ${cut.moduleId}`);
    fail(!(resident ? cut.cachedTextureBound && cut.samplePath==='resident-frame-bank' &&
      !cut.externalTextureImported && !cut.externalTextureBound && !cut.cachedTextureUploaded && (cut.selectedOwnedFrameId??0)>0 &&
      (cut.pgmOwnedFrameId??0)>0 && Number.isFinite(cut.selectedOwnedFramePts) && cut.selectedOwnedFramePts===cut.pgmOwnedFramePts :
      (cut.externalTextureImported && cut.externalTextureBound && cut.samplePath === 'external-texture') ||
      (cut.cachedTextureBound && cut.samplePath === 'cached-video-texture')),
      `PGM video texture path failed: ${cut.moduleId}`);
  }
  fail(report.audio.fileName !== REDLINE_AUDIO_NAME || report.audio.loadedVia !== 'SONG -> ANALYZE' ||
    !report.audio.usingUploadedTrack || report.audio.analysisStatus !== 'ready' ||
    !Number.isFinite(report.audio.bpm), 'Redline did not complete the consented Essentia rhythm path with a usable BPM');
  const reference=resident?report.analysisReference:undefined;
  if(reference)fail(reference.path!=='/presets/redline-studio.json'||!Number.isFinite(reference.bpm)||
    !/^[a-f0-9]{64}$/.test(reference.sha256)||reference.songSha256!==report.fixtures.find(f=>f.name===REDLINE_AUDIO_NAME)?.sha256,
  'bundled rhythm reference does not match the uploaded song');
  fail(Math.abs(report.audio.bpm - (reference?.bpm??REDLINE_EXPECTED_BPM)) > 0.01,
    `Redline BPM mismatch: expected ${REDLINE_EXPECTED_BPM}`);
  fail(report.audio.contextState !== 'running' || report.audio.contextTimeDelta < 25 || (resident?(report.audio.transportTimeDelta??0)<25:report.audio.mediaTimeDelta < 25) ||
    (resident?report.audio.sourceKind!=='decoded-buffer':report.audio.mediaPaused) || report.audio.mediaMuted || report.audio.volume < 0.25 ||
    report.audio.rmsPeak <= 0.005 || report.audio.amplitudePeak <= 0.005, 'audible audio diagnostics failed');
  fail(Object.values(report.errors).some((errors) => errors.length > 0), 'console, network, GPU, or uncaught errors were captured');
  blockers.push(...evaluateCatalogHotSwapStress(report.hotSwap).blockers);
  const analysisRequests = report.networkRequests.filter((request) => {
    try {
      const url = new URL(request);
      return ['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/__api\/analyze\/(?:fast|rhythm|structure)$/.test(url.pathname);
    } catch {
      return false;
    }
  });
  fail(
    reference ? !report.networkRequests.some(request=>{try{return new URL(request).pathname===reference.path;}catch{return false;}}) :
      analysisRequests.length < 1 || !analysisRequests.some((request) => request.endsWith('/__api/analyze/rhythm')),
    'expected at least one same-origin Essentia rhythm analysis request',
  );
  fail(
    analysisRequests.some((request) => request.endsWith('/__api/analyze/fast')),
    'expected rhythm-only analysis path, not /analyze/fast',
  );
  fail(report.networkRequests.some((request) => {
    if (/^(?:blob:|data:)/.test(request)) return false;
    try {
      const url = new URL(request);
      if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return true;
      if (/^\/__api\/analyze\/(?:fast|rhythm|structure)$/.test(url.pathname)) return false;
      return /^\/(?:__api|api)\/analyze(?:\/|$)/.test(url.pathname);
    } catch {
      return !/^(?:blob:|data:)/.test(request);
    }
  }), 'external or unexpected upload network requests occurred');
  return { passed: blockers.length === 0, blockers };
}
