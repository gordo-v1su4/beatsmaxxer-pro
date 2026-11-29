import { describe, expect, test } from 'vitest';
import { EIGHT_VIDEO_OBSERVATION_MS, EIGHT_VIDEO_WARMUP_MS, evaluateCatalogHotSwapStress, evaluateEightVideoProof, summarizeLegacyDrift, type EightVideoProofReport } from '$lib/qa/eightVideoProof';
import { PREVIEW_TARGET_FPS } from '$lib/platform/desktopPerformance';
import { createArtifactProvenance } from '$lib/qa/artifactProvenance';
import { REDLINE_AUDIO_NAME, REDLINE_AUDIO_SOURCE_PATH, REDLINE_VIDEO_NAMES, REDLINE_VIDEO_SOURCE_PATHS } from '$lib/qa/redlineProofMedia';

function report(count=8): EightVideoProofReport {
  const slots = Array.from({ length: count }, (_, index) => ({
    moduleId: `module-${index}`, fileName: REDLINE_VIDEO_NAMES[index]!, elementIdentity: `element-${index}`,
    currentSrc: `blob:video-${index}`, readyState: 4, paused: false, currentTime: 1,
    videoWidth: 1920, videoHeight: 1080, duration: 10, totalVideoFrames: 30, droppedVideoFrames: 0,
    render: { source: `blob:video-${index}`, externalTextureImported: true, externalTextureBound: true,
      cachedTextureUploaded: false, cachedTextureBound: false, samplePath: 'external-texture', frameId: 1,
      renderCount: 100, skippedRenderCount: 0, targetFps: PREVIEW_TARGET_FPS, frameIntervalMs: 42 }
  }));
  const baselineSlots = slots.map((slot, index) => ({
    canvasId: index < count/2 ? `top-${index}` : `bottom-${index - count/2}`,
    canvasIdentity: `canvas-${index}`,
    elementIdentity: slot.elementIdentity,
    currentSrc: slot.currentSrc,
    sourceId: index < count/2 ? `top-${index}` : `bottom-${index - count/2}`
  }));
  const catalog = [
    { moduleId: 'transition', row: 'top' as const, shaderKey: 'transition', effectMode: 1 },
    { moduleId: 'punch', row: 'bottom' as const, shaderKey: 'punch', effectMode: 5 }
  ];
  const swapSlots = (activeModuleId: string, effectMode: number, frame: number) => baselineSlots.map((base, index) => ({
    ...base,
    moduleId: index === 0 || index === 4 ? activeModuleId : index < count/2 ? 'transition' : 'punch',
    currentTime: frame,
    totalVideoFrames: 100 + frame,
    driftSeconds: 0.02,
    renderCount: 200 + frame,
    bindingId: base.canvasId,
    renderedModuleId: index === 0 || index === 4 ? activeModuleId : index < count/2 ? 'transition' : 'punch',
    renderedSourceId: base.sourceId,
    effectMode: index === 0 || index === 4 ? effectMode : index < count/2 ? 1 : 5,
    rendererSource: base.currentSrc,
    samplePath: 'external-texture',
    cachedTextureBound: false
  }));
  const hotSwap: EightVideoProofReport['hotSwap'] = {
    mutationPath: 'assignModuleToSlot', catalog,
    baseline: { decoderCount: count, documentVideoCount: count, timelineGeneration: 4, slots: baselineSlots },
    steps: catalog.map((item, index) => {
      const row = item.row === 'top' ? 'top' as const : 'bottom' as const;
      const slotIndex = item.row === 'top' ? 0 : 0;
      const selectedCanvasId = item.row === 'top' ? 'top-0' : 'bottom-0';
      const selected = baselineSlots.find((slot) => slot.canvasId === selectedCanvasId)!;
      return { index, moduleId: item.moduleId, row, slotIndex, accepted: true, expectedEffectMode: item.effectMode,
        samples: Array.from({ length: 31 }, (_, frameIndex) => ({
          phase: frameIndex === 0 ? 'before' as const : 'settle' as const,
          elapsedMs: frameIndex * 40,
          decoderCount: count,
          documentVideoCount: count,
          timelineGeneration: 4,
          timelineFrameId: 10 + index * 40 + frameIndex,
          transportSeconds: 10 + index * 2 + frameIndex * 0.04,
          slots: swapSlots(item.moduleId, item.effectMode, frameIndex + 1)
        })),
        screenshot: { path: `${item.moduleId}.png`, sha256: item.moduleId.repeat(8), nonBlackPixelRatio: 0.5 },
        pgm: { selectedCanvasId, selectedElementIdentity: selected.elementIdentity, pgmElementIdentity: selected.elementIdentity,
          selectedCurrentSrc: selected.currentSrc, rendererSource: selected.currentSrc, rendererSourceId: selectedCanvasId,
          decoderCount: count, documentVideoCount: count }
      };
    })
  };
  const fixtures = [
    ...Array.from({ length: count }, (_, index) => ({ relativePath: REDLINE_VIDEO_SOURCE_PATHS[index]!, name: REDLINE_VIDEO_NAMES[index]!,
      size: 1000, sha256: (index+1).toString(16).repeat(64), durationSeconds: 10, width: 1920, height: 1080, codecs: ['h264'], formatName: 'mp4' })),
    { relativePath: REDLINE_AUDIO_SOURCE_PATH, name: REDLINE_AUDIO_NAME, size: 1000,
      sha256: 'f'.repeat(64), durationSeconds: 200, width: null, height: null, codecs: ['pcm_s24le'], formatName: 'wav' }
  ];
  const samples: EightVideoProofReport['samples'] = Array.from({ length: 31 }, (_, sampleIndex) => ({
    elapsedMs: sampleIndex * 1_000, decoderCount: count, documentVideoCount: count,
    timelineGeneration: 4, timelineFrameId: sampleIndex * 30 + 1, transportSeconds: sampleIndex + 1, maxDriftSeconds: 0.03,
    slots: slots.map((slot) => ({ ...slot, currentTime: (slot.currentTime + sampleIndex) % slot.duration,
      totalVideoFrames: 30 + sampleIndex * 30, render: { ...slot.render, frameId: sampleIndex * 30 + 1,
        renderCount: slot.render.renderCount + sampleIndex * 24, skippedRenderCount: sampleIndex * 36 } }))
  }));
  const screenshots: EightVideoProofReport['screenshots'] = slots.map((slot, index) => ({
    moduleId: slot.moduleId, firstPath: `first-${index}.png`, secondPath: `second-${index}.png`,
    firstSha256: 'a'.repeat(63) + index.toString(16), secondSha256: (index+1).toString(16).repeat(64), firstNonBlackPixelRatio: 0.7,
    secondNonBlackPixelRatio: 0.7, pixelMotionRatio: 0.2
  }));
  const lastSlots = samples.at(-1)!.slots;
  const provenance = createArtifactProvenance({
    captureId: '12345678-1234-4234-8234-123456789abc', capturedAt: new Date().toISOString(),
    source: { commit: 'c'.repeat(40), digest: 'a'.repeat(64), workingTreeDirty: false },
    build: { id: 'b'.repeat(64), digest: 'b'.repeat(64), profile: 'production' },
    server: {
      kind: 'vite-production-preview', origin: 'http://127.0.0.1:5194', buildDigest: 'b'.repeat(64),
      versionPath: '/_app/version.json', version: 'current-build', versionSha256: 'e'.repeat(64)
    },
    dependencyLock: { path: 'bun.lock', sha256: 'd'.repeat(64) },
    environment: {
      shellKind: 'browser', sourceBackend: 'html-video',
      frameProducer: 'HTMLVideoElement.copyExternalImageToTexture', releaseEvidence: true, webgpuAvailable: true,
      runtime: { name: 'Chrome', version: '128.0', userAgent: 'Chrome' },
      device: { operatingSystem: 'darwin', architecture: 'arm64', model: 'Apple M3', gpuIdentity: 'apple metal M3 native' }
    },
    capabilities: { webgpu: 'passed', mediaAdvance: 'passed', bpmMatch: 'passed', primarySamples: 'passed', contentIntegrity: 'passed' },
    contentIntegrity: {
      algorithm: 'sha256', requiredPrimarySampleCount: count,
      assets: fixtures.slice(0, count).map((fixture) => ({ name: fixture.name, sha256: fixture.sha256, size: fixture.size })),
      primarySamples: lastSlots.map((slot, index) => ({
        assetName: slot.fileName, assetSha256: fixtures[index]!.sha256, observedSource: slot.currentSrc,
        rendererSource: slot.render.source!, sourceBackend: 'html-video',
        frameProducer: 'HTMLVideoElement.copyExternalImageToTexture', sourceFrameId: slot.render.frameId!,
        sourceTimestampSeconds: slot.currentTime, outputFrameSha256: screenshots[index]!.secondSha256,
        width: slot.videoWidth, height: slot.videoHeight
      }))
    }
  });
  return {
    schemaVersion: 2, provenance,
    warmupMs: EIGHT_VIDEO_WARMUP_MS, observationMs: EIGHT_VIDEO_OBSERVATION_MS,
    environment: { browserProduct: 'Chrome/128.0', userAgent: 'Chrome', headless: false, commandLine: ['chrome', '--enable-automation'],
      gpu: { vendor: 'apple', architecture: 'metal', device: 'M3', description: 'native', isFallbackAdapter: false,
        softwareRenderer: false, deviceCreated: true } },
    humanObservation: { observed: true, operator: 'QA Operator', lagObserved: false }, fixtures,
    loadedVia: 'UI CLIPS multi-file',
    audio: { fileName: REDLINE_AUDIO_NAME, loadedVia: 'SONG -> ANALYZE', usingUploadedTrack: true,
      analysisStatus: 'ready', analysisConfidence: 0.9, bpm: 125,
      contextState: 'running', contextTimeDelta: 30, mediaTimeDelta: 30, mediaPaused: false, mediaMuted: false,
      volume: 0.72, rmsPeak: 0.1, amplitudePeak: 0.1 },
    decoderCount: count,
    samples,
    screenshots,
    pgmCuts: slots.map((slot) => ({ moduleId: slot.moduleId, decoderCount: count, documentVideoCount: count, selectedElementIdentity: slot.elementIdentity,
      pgmElementIdentity: slot.elementIdentity, selectedSourceId: `slot-${slot.moduleId}`, rendererSourceId: `slot-${slot.moduleId}`,
      selectedCurrentSrc: slot.currentSrc, rendererSource: slot.currentSrc,
      externalTextureImported: true, externalTextureBound: true, cachedTextureUploaded: false,
      cachedTextureBound: false, samplePath: 'external-texture' })),
    networkRequests: ['http://127.0.0.1:5194/', 'http://127.0.0.1:5194/__api/analyze/rhythm'],
    hotSwap,
    legacyDriftReport: summarizeLegacyDrift(samples, hotSwap),
    errors: { console: [], network: [], gpu: [], uncaught: [] }
  };
}


function residentReport():EightVideoProofReport {
  const value=report(12);
  const assets=value.fixtures.filter(f=>f.width!==null).map((f,index)=>({id:index+1,name:f.name,ready:true,loading:false,error:null,
    width:1280,height:720,frames:240,bytes:1000,decodedFrames:240,uploadedFrames:240,decoderDisposed:true}));
  const prepared={usedBytes:12000,limit:20000,assets};
  value.resident={preparedWhilePlaying:false,prepared,afterStress:structuredClone(prepared),presented:{}};
  for(const slot of value.samples[0].slots)value.resident.presented[slot.moduleId]=Array.from({length:721},(_,i)=>({
    elapsedMs:i*1000/24,pts:(i/24)%10,frameId:i+1,rate:1,samplePath:'resident-frame-bank',hasVideo:true}));
  value.provenance.environment.sourceBackend='resident-frame-bank';
  value.provenance.environment.frameProducer='ResidentFrameBank.ownedTexture';
  for(const sample of value.samples){
    sample.resident=structuredClone(prepared);
    for(const slot of sample.slots){
      slot.paused=true;slot.totalVideoFrames=0;
      slot.ownedFrame={frameId:slot.render.frameId!,pts:slot.currentTime,width:1280,height:720};
      slot.render={...slot.render,sourceFrameId:slot.ownedFrame.frameId,sourceFramePts:slot.ownedFrame.pts,
        samplePath:'resident-frame-bank',externalTextureImported:false,externalTextureBound:false,cachedTextureBound:true};
      slot.currentTime=0;slot.videoWidth=0;slot.videoHeight=0;
    }
  }
  const last=value.samples.at(-1)!.slots;
  for(const [i,sample] of value.provenance.contentIntegrity.primarySamples.entries()){
    sample.sourceBackend='resident-frame-bank';sample.frameProducer='ResidentFrameBank.ownedTexture';
    sample.sourceFrameId=last[i].render.sourceFrameId!;sample.sourceTimestampSeconds=last[i].render.sourceFramePts!;
    sample.width=1280;sample.height=720;
  }
  for(const cut of value.pgmCuts){cut.samplePath='resident-frame-bank';cut.externalTextureImported=false;
    cut.externalTextureBound=false;cut.cachedTextureBound=true;cut.selectedOwnedFrameId=123;cut.pgmOwnedFrameId=123;cut.selectedOwnedFramePts=1;cut.pgmOwnedFramePts=1;}
  value.audio.sourceKind='decoded-buffer';value.audio.transportTimeDelta=31;value.audio.mediaPaused=true;value.audio.mediaTimeDelta=0;
  value.hotSwap.resident=true;
  for(const step of value.hotSwap.steps)for(const sample of step.samples)for(const slot of sample.slots){
    slot.samplePath='resident-frame-bank';slot.cachedTextureBound=true;slot.externalTextureImported=false;slot.externalTextureBound=false;slot.cachedTextureUploaded=false;slot.totalVideoFrames=0;slot.sourceFramePts=sample.elapsedMs/1000+1;
  }
  for(const [index,shot] of value.screenshots.entries()){
    const frame=value.samples.at(-1)!.slots[index].render;
    shot.frozenFrame={frameId:frame.sourceFrameId!,pts:frame.sourceFramePts!,afterFrameId:frame.sourceFrameId!,afterPts:frame.sourceFramePts!};
  }
  return value;
}

describe('eight-video research benchmark gate', () => {
  test.each(['external-texture','cached-video-texture'])('rejects %s fallback anywhere in resident evidence',path=>{
    for(const stage of ['slot','pgm','swap']){
      const value=residentReport();
      const sample=stage==='slot'?value.samples[4].slots[0].render:stage==='pgm'?value.pgmCuts[0]:value.hotSwap.steps[0].samples[4].slots[0];
      sample.samplePath=path;
      expect(evaluateEightVideoProof(value).passed).toBe(false);
    }
  });
  test('rejects bank replacement with identical per-bank counter totals',()=>{
    const value=residentReport();value.samples[4].resident!.assets[0].id++;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });
  test('rejects a frozen source redrawn at 24 fps and moved only for the final screenshot',()=>{
    const value=residentReport(),points=value.resident!.presented[value.samples[0].slots[0].moduleId];
    points.forEach(point=>{point.pts=0;});points.at(-1)!.pts=1;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });
  test('rejects a screenshot whose image changed after its frame metadata was frozen',()=>{
    const value=residentReport();value.screenshots[0].frozenFrame!.afterPts++;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });

  test('uses the hash-bound bundled analysis BPM without pretending a new upload occurred',()=>{
    const value=residentReport();
    value.analysisReference={path:'/presets/redline-studio.json',sha256:'a'.repeat(64),
      songSha256:value.fixtures.at(-1)!.sha256,bpm:125.01390075683594};
    value.audio.bpm=value.analysisReference.bpm;
    value.networkRequests=['http://127.0.0.1:5194/presets/redline-studio.json'];
    expect(evaluateEightVideoProof(value).passed).toBe(true);
    value.audio.bpm=128;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
    value.audio.bpm=value.analysisReference.bpm;value.analysisReference.songSha256='0'.repeat(64);
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });
  test('observes a new render-counter lifetime only when the module changes',()=>{
    const value=residentReport(),step=value.hotSwap.steps[0];
    step.samples[0].slots[0].moduleId='punch';
    step.samples[0].slots[0].renderedModuleId='punch';
    step.samples[0].slots[0].effectMode=5;
    step.samples[0].slots[0].renderCount=1000;
    for(const [i,sample] of step.samples.slice(1).entries()){
      sample.slots[0].canvasIdentity='reattached';sample.slots[0].renderCount=i+1;
    }
    expect(evaluateEightVideoProof(value)).toEqual({passed:true,blockers:[]});
    step.samples[0].slots[0].moduleId=step.samples.at(-1)!.slots[0].moduleId;
    step.samples[0].slots[0].renderedModuleId=step.samples[0].slots[0].moduleId;
    step.samples[0].slots[0].effectMode=1;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });
  test('accepts twelve resident slots while their HTML videos stay paused and undecoded',()=>{
    expect(evaluateEightVideoProof(residentReport())).toEqual({passed:true,blockers:[]});
  });
  test.each(['preload','decode','upload','budget','missing-frame','pgm','html-playing'])('rejects resident %s violations',fault=>{
    const value=residentReport();
    if(fault==='preload')value.resident!.preparedWhilePlaying=true;
    if(fault==='decode')value.samples[4].resident!.assets[0].decodedFrames++;
    if(fault==='upload')value.samples[4].resident!.assets[0].uploadedFrames++;
    if(fault==='budget')value.samples[4].resident!.limit=1;
    if(fault==='missing-frame')value.samples[4].slots[0].render.sourceFrameId=null;
    if(fault==='pgm')value.pgmCuts[0].pgmOwnedFramePts=999;
    if(fault==='html-playing')value.samples[4].slots[0].paused=false;
    expect(evaluateEightVideoProof(value).passed).toBe(false);
  });
  test('rejects autoplay-policy bypass in release evidence', () => {
    const value = report();
    value.environment.commandLine.push('--autoplay-policy=no-user-gesture-required');
    expect(evaluateEightVideoProof(value).blockers)
      .toContain('release proof must use a visible PLAY gesture without an autoplay-policy bypass');
  });
  test('accepts simultaneous native eight-decoder evidence', () => {
    expect(evaluateEightVideoProof(report())).toEqual({ passed: true, blockers: [] });
  });

  test('fails closed on missing or stale shared provenance', () => {
    const missing = report();
    (missing as { provenance?: EightVideoProofReport['provenance'] }).provenance = undefined;
    expect(evaluateEightVideoProof(missing).blockers).toContain('artifact provenance is missing or has an unsupported schema');

    const stale = report();
    stale.provenance.capturedAt = '2020-01-01T00:00:00.000Z';
    stale.provenance.freshness.expiresAt = '2020-01-02T00:00:00.000Z';
    expect(evaluateEightVideoProof(stale).blockers).toContain('artifact provenance is stale');
  });

  test('accepts authoritative 125 BPM and rejects stale 128 BPM evidence', () => {
    expect(evaluateEightVideoProof(report()).passed).toBe(true);
    const stale = report();
    stale.audio.bpm = 128;
    expect(evaluateEightVideoProof(stale).blockers).toContain('Redline BPM mismatch: expected 125');
  });

  test('fails closed on zero media advance and exact BPM mismatch', () => {
    const value = report();
    for (const sample of value.samples) sample.slots[0]!.currentTime = 1;
    value.samples.at(-1)!.slots[0]!.totalVideoFrames = value.samples[0]!.slots[0]!.totalVideoFrames;
    value.audio.bpm = 127;
    const blockers = evaluateEightVideoProof(value).blockers;
    expect(blockers).toContain('slot did not play concurrently: module-0');
    expect(blockers).toContain('Redline BPM mismatch: expected 125');
  });

  test('fails closed when WebGPU is false or unavailable', () => {
    const value = report();
    (value.environment as { gpu?: EightVideoProofReport['environment']['gpu'] }).gpu = undefined;
    value.provenance.environment.webgpuAvailable = false;
    value.provenance.capabilities.webgpu = 'failed';
    const blockers = evaluateEightVideoProof(value);
    expect(blockers.blockers).toContain('WebGPU is false or unavailable in captured provenance');
    expect(blockers.blockers).toContain('WebGPU device provenance is missing');
  });

  test('fails closed on missing primary samples and content-integrity mismatch', () => {
    const missing = report();
    missing.provenance.contentIntegrity.primarySamples = [];
    expect(evaluateEightVideoProof(missing).blockers).toContain('primary content-integrity samples are missing');

    const mismatched = report();
    mismatched.provenance.contentIntegrity.primarySamples[0]!.rendererSource = 'blob:wrong';
    const blockers = evaluateEightVideoProof(mismatched).blockers;
    expect(blockers).toContain(`content-integrity source diagnostics mismatch: ${REDLINE_VIDEO_NAMES[0]}`);
    expect(blockers).toContain('content-integrity sample does not match observed eight-video diagnostics: module-0');
  });

  test('fails closed on shell/backend mismatch or test-synthetic release evidence', () => {
    const mismatch = report();
    mismatch.environment.runtime = 'tauri-macos-native';
    expect(evaluateEightVideoProof(mismatch).blockers).toContain('report shell identity does not match captured runtime');

    const backendMismatch = report();
    backendMismatch.provenance.environment.frameProducer = 'test-synthetic';
    expect(evaluateEightVideoProof(backendMismatch).blockers).toContain('shell/source-backend frame producer mismatch');

    const synthetic = report();
    synthetic.provenance.environment.sourceBackend = 'test-synthetic';
    synthetic.provenance.environment.frameProducer = 'test-synthetic';
    synthetic.provenance.contentIntegrity.primarySamples.forEach((sample) => {
      sample.sourceBackend = 'test-synthetic';
      sample.frameProducer = 'test-synthetic';
    });
    expect(evaluateEightVideoProof(synthetic).blockers).toContain('test-synthetic backend cannot be release evidence');
  });

  test('reports legacy drift without using 400ms as a release pass criterion', () => {
    const value = report();
    value.samples[1]!.maxDriftSeconds = 0.5;
    value.legacyDriftReport = summarizeLegacyDrift(value.samples, value.hotSwap);
    expect(evaluateEightVideoProof(value)).toEqual({ passed: true, blockers: [] });
    expect(value.legacyDriftReport).toMatchObject({ exceeded: true, releaseCriterion: false });
  });

  test('accepts an explicit tauri-desktop shell only when runtime and HTML-video backend agree', () => {
    const value = report();
    value.environment.runtime = 'tauri-macos-native';
    value.provenance.environment.shellKind = 'tauri-desktop';
    value.provenance.environment.runtime = { name: 'Tauri WebView', version: '2.0', userAgent: 'WebView2' };
    value.provenance.server = {
      kind: 'tauri-bundled-static', origin: 'http://tauri.localhost', buildDigest: value.provenance.build.digest,
      versionPath: '/_app/version.json', version: 'current-build', versionSha256: 'e'.repeat(64)
    };
    expect(evaluateEightVideoProof(value)).toEqual({ passed: true, blockers: [] });
  });

  test('rejects serial, duplicate, short, and synthetic evidence', () => {
    const value = report();
    value.observationMs = 29_999;
    value.decoderCount = 1;
    value.samples[0]!.slots[1]!.elementIdentity = value.samples[0]!.slots[0]!.elementIdentity;
    value.samples[0]!.slots[1]!.currentSrc = value.samples[0]!.slots[0]!.currentSrc;
    const blockers = evaluateEightVideoProof(value).blockers;
    expect(blockers).toContain('observation was shorter than 30 seconds');
    expect(blockers).toContain('exactly eight video decoders must be active');
    expect(blockers).toContain('HTMLVideoElement identities are not unique');
    expect(blockers).toContain('currentSrc identities are not unique');
  });

  test('rejects a ninth PGM decoder and frozen or muted playback', () => {
    const value = report();
    value.pgmCuts[0]!.pgmElementIdentity = 'ninth-element';
    value.screenshots[0]!.pixelMotionRatio = 0;
    value.audio.mediaMuted = true;
    const blockers = evaluateEightVideoProof(value).blockers;
    expect(blockers).toContain('PGM used a ninth or mismatched decoder: module-0');
    expect(blockers).toContain('slot rendered a frozen image: module-0');
    expect(blockers).toContain('audible audio diagnostics failed');
  });

  test('rejects a PGM source ID that differs from the selected stable slot', () => {
    const value = report();
    value.pgmCuts[0]!.rendererSourceId = 'ninth-source';
    expect(evaluateEightVideoProof(value).blockers).toContain('PGM used a ninth or mismatched decoder: module-0');
  });

  test('rejects missing Essentia evidence or a fallback BPM', () => {
    const value = report();
    value.audio.analysisStatus = 'local';
    value.audio.bpm = 0;
    value.networkRequests = ['http://127.0.0.1:5194/'];
    const blockers = evaluateEightVideoProof(value).blockers;
    expect(blockers).toContain('Redline did not complete the consented Essentia rhythm path with a usable BPM');
    expect(blockers).toContain('expected at least one same-origin Essentia rhythm analysis request');
  });

  test('accepts a persistent real-video cache during a timesampler seek gap', () => {
    const value = report();
    const sample = value.samples[5]!.slots[3]!;
    sample.readyState = 1;
    sample.render.externalTextureImported = false;
    sample.render.externalTextureBound = false;
    sample.render.cachedTextureBound = true;
    sample.render.samplePath = 'cached-video-texture';
    value.networkRequests.push('http://127.0.0.1:5194/src/lib/audio/prepareAnalysisUpload.ts');
    expect(evaluateEightVideoProof(value)).toEqual({ passed: true, blockers: [] });
  });
});

describe('all-catalog hot-swap stress gate', () => {
  test('rejects evidence that does not cover every discovered catalog module', () => {
    expect(evaluateCatalogHotSwapStress(undefined).passed).toBe(false);
  });

  test('rejects a swap observation shorter than one second of rAF samples', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples = value.steps[0]!.samples.slice(0, 10);
    expect(evaluateCatalogHotSwapStress(value).blockers).toContain(
      'rAF evidence does not span before mutation through settle: transition'
    );
  });

  test('rejects decoder growth during a swap', () => {
    const value = report().hotSwap;
    const sample = value.steps[0]!.samples[1]!;
    sample.decoderCount = 9;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('decoder/video count changed during swap: transition');
  });

  test('rejects a stable canvas remount during a swap', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples[1]!.slots[0]!.canvasIdentity = 'replacement-canvas';
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('slot media or canvas identity changed during swap: transition:top-0');
  });

  test('rejects a stable video source rebind during a swap', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples[1]!.slots[1]!.currentSrc = 'blob:replacement-video';
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('slot media or canvas identity changed during swap: transition:top-1');
  });

  test('rejects a renderer effect binding that differs from the rack assignment', () => {
    const value = report().hotSwap;
    const slot = value.steps[1]!.samples[1]!.slots[4]!;
    slot.renderedModuleId = 'wrong-effect';
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('renderer binding/effect/source mismatch: punch:bottom-0');
  });

  test('rejects the wrong WGSL effect mode after a swap', () => {
    const value = report().hotSwap;
    value.steps[1]!.samples[1]!.slots[4]!.effectMode = 99;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('rendered shader effect mode mismatch: punch:bottom-0');
  });

  test('rejects a synthetic test card during a swap', () => {
    const value = report().hotSwap;
    value.steps[1]!.samples[1]!.slots[4]!.samplePath = 'test-card';
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('synthetic or missing video sample appeared during swap: punch:bottom-0');
  });

  test('rejects persistent cache use outside timesampler', () => {
    const value = report().hotSwap;
    value.steps[1]!.samples[1]!.slots[4]!.cachedTextureBound = true;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('persistent video cache was used outside timesampler: punch:bottom-0');
  });

  test('rejects a timeline generation discontinuity', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples[1]!.timelineGeneration = 5;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('timeline generation changed during catalog hot swaps');
  });

  test('keeps the old 400ms drift threshold as report-only legacy evidence', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples[1]!.slots[0]!.driftSeconds = 0.401;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).not.toContain('shared timeline drift exceeded 400ms during swap: transition:top-0');
  });

  test('rejects a stalled decoded slot through a swap', () => {
    const value = report().hotSwap;
    value.steps[0]!.samples.at(-1)!.slots[1]!.totalVideoFrames = value.steps[0]!.samples[0]!.slots[1]!.totalVideoFrames;
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('video decode/render frames did not advance through swap: transition');
  });

  test('rejects a PGM decoder that is not the selected rack slot decoder', () => {
    const value = report().hotSwap;
    value.steps[0]!.pgm.pgmElementIdentity = 'ninth-video';
    const blockers = evaluateCatalogHotSwapStress(value).blockers;
    expect(blockers).toContain('PGM did not reuse the selected slot decoder after swap: transition');
  });

  test('rejects a PGM source ID that is not the selected stable slot', () => {
    const value = report().hotSwap;
    value.steps[0]!.pgm.rendererSourceId = 'top-1';
    expect(evaluateCatalogHotSwapStress(value).blockers).toContain(
      'PGM did not reuse the selected slot decoder after swap: transition'
    );
  });
});
