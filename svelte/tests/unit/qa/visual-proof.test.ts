import { describe, expect, test } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  FIXED_VISUAL_PROOF_FIXTURE,
  FIXED_VISUAL_PROOF_TIMELINE_POSITIONS,
  FIXED_VISUAL_PROOF_VIEWPORT,
  buildVisualProofManifest,
  evaluateVisualProofReport,
  externalProofNetworkRequests,
  retainSerialVisualProofSelection,
  reduceSerialVisualProofSelection,
  realVideoMediaAdvanceSeconds,
  validateVisualProofRealAudioPhase,
  validateVisualProofRealVideoExercise,
  realAudioProofMotionOk,
  realAudioProofSignalOk,
  type VisualProofReport
} from '$lib/qa/visualProof';
import {
  REDLINE_AUDIO_NAME,
  REDLINE_AUDIO_SOURCE_PATH,
  REDLINE_MIDI_SOURCE_PATHS,
  REDLINE_VIDEO_NAMES,
  REDLINE_VIDEO_SOURCE_PATHS
} from '$lib/qa/redlineProofMedia';
import { verifyVisualProof } from '../../../scripts/verify-visual-proof-runner';
import { realMediaFileMetadata } from '../../../scripts/visual-proof-verification';
import { MODULE_PRESETS } from '$lib/modules/presets';
import { listCatalog } from '$lib/modules/catalog';
import { createArtifactProvenance } from '$lib/qa/artifactProvenance';
import type { LiveEffectPass } from '$lib/qa/liveEffectProof';

function livePrismPasses(): { passes: LiveEffectPass[]; changedPairs: number } {
  return { changedPairs: 31, passes: ['dry', 'wet'].map(label => ({ label, rows: Array.from({ length: 31 }, (_, i) => ({
    playing: true, transport: i / 10, contextTime: 10 + i / 10,
    tempoRate: 1, pitchSemitones: 0, sourceKind: 'decoded-buffer',
    framePath: `.artifacts/visual-proof/live/prism-${label}-${i}.png`,
    resident: { bankId: 2, ready: true, decodedFrames: 100, uploadedFrames: 100, htmlPaused: true },
    render: { effectModuleId: 'prism', sourceId: 'bottom-1', source: 'blob:real-video', hasVideo: 1,
      samplePath: 'resident-frame-bank', sourceFramePts: i / 24, mix: label === 'dry' ? 0 : 0.65, renderedThisFrame: true,
      rhythm: { playing: 1, beat: i / 5 } }
  })) })) };
}

/** Derived, not hardcoded. These totals were literals, so adding presets to a
 *  single module failed two unrelated release-gate tests with a bare number
 *  mismatch that says nothing about what actually broke. Counting the catalog
 *  still catches a manifest that drops or dedupes entries, which is what the
 *  gate is for -- the manifest is built by different code than these. */
const CATALOG_MODULE_COUNT = listCatalog().length;
const CATALOG_PRESET_COUNT = listCatalog().map(module => MODULE_PRESETS[module.id]).reduce(
  (total, list) => total + list.length,
  0
);

function completeReport(): VisualProofReport {
  const manifest = buildVisualProofManifest([
    { id: 'button:play', label: 'Play', kind: 'button', state: 'base' },
    { id: 'privacy:analyze', label: 'ANALYZE', kind: 'button', state: 'audio-consent' },
    { id: 'privacy:local', label: 'LOCAL ONLY', kind: 'button', state: 'audio-consent' },
    { id: 'privacy:cancel', label: 'CANCEL', kind: 'button', state: 'audio-consent' }
  ]);
  const evidence = manifest.items.map((item, index) => ({
    itemId: item.id,
    before: `.artifacts/visual-proof/${item.id}-before.png`,
    after: `.artifacts/visual-proof/${item.id}-after.png`,
    timelinePositionSeconds: FIXED_VISUAL_PROOF_TIMELINE_POSITIONS[index % FIXED_VISUAL_PROOF_TIMELINE_POSITIONS.length],
    expectedOutcome: `${item.label} produces its advertised visual or state change`,
    beforeState: { active: false },
    afterState: { active: true },
    changed: true,
    blackFrame: false,
    nonBlackPixelRatio: 0.75,
    beforeContentHash: 'before',
    afterContentHash: 'after',
    screenshotContentChanged: true,
    timeline: {
      source: 'AudioContext.currentTime' as const,
      centralFrameId: 42,
      subscriberFrameIds: [42, 42],
      generation: 2,
      deterministicSeed: 1234,
      fixedStepSeconds: 1 / 60,
      fixedStepIndex: 30,
      uniformHash: 'deadbeef',
      expectedMediaTimeSeconds: FIXED_VISUAL_PROOF_TIMELINE_POSITIONS[index % FIXED_VISUAL_PROOF_TIMELINE_POSITIONS.length],
      actualMediaTimeSeconds: FIXED_VISUAL_PROOF_TIMELINE_POSITIONS[index % FIXED_VISUAL_PROOF_TIMELINE_POSITIONS.length] + 0.01,
      mediaTimeToleranceSeconds: 2 / 30,
      fixtureClipName: REDLINE_VIDEO_NAMES[0], currentSrc: 'blob:real-video',
      videoWidth: 1920, videoHeight: 1080, durationSeconds: 10, rendererHasVideo: true,
      bindingId: 'pgm', externalTextureImported: true, externalTextureBound: true, samplePath: 'external-texture',
      rendererSource: 'blob:real-video', rendererDimensions: '1920x1080', rendererFrameId: 42
    },
    ...(item.kind === 'control' ? {} : { configuration: {
      moduleId: item.subjectId.split(':')[0], fixtureClipName: REDLINE_VIDEO_NAMES[0],
      beforeBypassed: true, afterBypassed: false,
      beforeParams: { mix: 50 }, afterParams: { mix: 75 },
      intendedParameterDelta: { mix: { before: 50, after: 75 } }, clipSha256: '1'.repeat(64), currentSrc: 'blob:real-video'
    } })
  }));
  const videoExercise = REDLINE_VIDEO_NAMES.map((fileName, index) => ({
    fileName, relativePath: REDLINE_VIDEO_SOURCE_PATHS[index]!, sha256: '1'.repeat(64), size: 1000,
    selectedFileSha256: '1'.repeat(64), selectedFileSize: 1000,
    currentSrc: `blob:video-${index}`, pgmModule: 'transition', bindingId: 'pgm', videoWidth: 1920, videoHeight: 1080, durationSeconds: 10,
    readyState: 4, hasVideo: true, externalTextureImported: true, externalTextureBound: true,
    samplePath: 'external-texture', rendererSource: `blob:video-${index}`, rendererDimensions: '1920x1080', rendererFrameId: index + 1,
    videoSize: '1920x1080',
    firstTimelineSeconds: 1, secondTimelineSeconds: 2, firstMediaTimeSeconds: 1, secondMediaTimeSeconds: 2,
    firstCentralFrameId: index * 2 + 1, secondCentralFrameId: index * 2 + 2,
    firstScreenshot: `.artifacts/visual-proof/real-${index}-a.png`, secondScreenshot: `.artifacts/visual-proof/real-${index}-b.png`,
    firstContentHash: `a${index}`, secondContentHash: `b${index}`, nonBlackPixelRatio: 0.75, pixelMotionRatio: 0.2,
    sampleCount: 65, p95IntervalMs: 17, maxIntervalMs: 17, droppedFrames: 0, stalledFrames: 0, released: true, previousSourceUnbound: true,
    frameIntervalsMs: Array(65).fill(17)
  }));
  const provenance = createArtifactProvenance({
    captureId: '12345678-1234-4234-8234-123456789abc',
    capturedAt: new Date().toISOString(),
    source: { commit: 'e'.repeat(40), digest: 'a'.repeat(64), workingTreeDirty: false },
    build: { id: 'd'.repeat(64), digest: 'd'.repeat(64), profile: 'production' },
    server: {
      kind: 'vite-production-preview', origin: 'http://127.0.0.1:5194', buildDigest: 'd'.repeat(64),
      versionPath: '/_app/version.json', version: 'current-build', versionSha256: 'e'.repeat(64)
    },
    dependencyLock: { path: 'bun.lock', sha256: 'f'.repeat(64) },
    environment: {
      shellKind: 'browser', sourceBackend: 'html-video',
      frameProducer: 'HTMLVideoElement.copyExternalImageToTexture', releaseEvidence: true, webgpuAvailable: true,
      runtime: { name: 'Chrome', version: '128.0.0.0', userAgent: 'Mozilla Chrome/128.0.0.0' },
      device: { operatingSystem: 'darwin', architecture: 'arm64', model: 'Apple M3 Pro', gpuIdentity: 'apple common-3 Apple M3 Pro Metal' }
    },
    capabilities: { webgpu: 'passed', mediaAdvance: 'passed', bpmMatch: 'passed', primarySamples: 'passed', contentIntegrity: 'passed' },
    contentIntegrity: {
      algorithm: 'sha256', requiredPrimarySampleCount: videoExercise.length,
      assets: videoExercise.map((clip) => ({ name: clip.fileName, sha256: clip.sha256, size: clip.size })),
      primarySamples: videoExercise.map((clip, index) => ({
        assetName: clip.fileName, assetSha256: clip.sha256, observedSource: clip.currentSrc,
        rendererSource: clip.rendererSource, sourceBackend: 'html-video',
        frameProducer: 'HTMLVideoElement.copyExternalImageToTexture', sourceFrameId: clip.rendererFrameId,
        sourceTimestampSeconds: clip.secondMediaTimeSeconds, outputFrameSha256: String((index % 9) + 1).repeat(64),
        width: clip.videoWidth, height: clip.videoHeight
      }))
    }
  });

  return {
    schemaVersion: 2,
    manifest,
    environment: {
      browserName: 'Chrome',
      browserVersion: '128.0.0.0',
      headless: false,
      fixture: FIXED_VISUAL_PROOF_FIXTURE,
      viewport: FIXED_VISUAL_PROOF_VIEWPORT,
      timelineSource: 'AudioContext.currentTime',
      timelinePositionsSeconds: FIXED_VISUAL_PROOF_TIMELINE_POSITIONS,
      cdpProduct: 'Chrome/128.0.0.0',
      cdpUserAgent: 'Mozilla Chrome/128.0.0.0',
      browserCommandLine: ['chrome', '--enable-automation', '--remote-debugging-port=9970'],
      gpu: {
        api: 'WebGPU', provenanceSource: 'navigator.gpu.requestAdapter', adapterInfoAvailable: true,
        vendor: 'apple', architecture: 'common-3', device: 'Apple M3 Pro', description: 'Metal',
        isFallbackAdapter: false, deviceCreated: true, deviceLabel: '', deviceFeatures: ['bgra8unorm-storage'],
        softwareRenderer: false
      }
    },
    humanObservationAttestation: {
      observed: true,
      lagObserved: false,
      operator: 'Real Person',
      statement: 'Human-observed headed browser; this attestation is not machine-verifiable.'
    },
    provenance: {
      ...provenance, catalogDigest: 'b'.repeat(64), controlInventoryDigest: 'c'.repeat(64),
      fixtureFiles: [
        ...REDLINE_VIDEO_NAMES.map((name, index) => ({ relativePath: REDLINE_VIDEO_SOURCE_PATHS[index]!, name, kind: 'video' as const,
          size: 1000, sha256: '1'.repeat(64), durationSeconds: 10, width: 1920, height: 1080, codecs: ['h264'], formatName: 'mov,mp4' })),
        { relativePath: REDLINE_AUDIO_SOURCE_PATH, name: REDLINE_AUDIO_NAME, kind: 'audio' as const,
          size: 1000, sha256: '2'.repeat(64), durationSeconds: 200, width: null, height: null, codecs: ['pcm_s24le'], formatName: 'wav' }
      ]
    },
    realMedia: {
      selectedVia: 'CLIP', assignedVia: 'serial QA target helper from one selected File object',
      videoExercise,
      audioExercise: { fileName: REDLINE_AUDIO_NAME, relativePath: REDLINE_AUDIO_SOURCE_PATH,
        sha256: '2'.repeat(64), size: 1000, loadedVia: 'SONG -> LOCAL ONLY', volume: 0.72, observationDurationMs: 3000,
        contextStateBefore: 'running', contextStateAfter: 'running', contextTimeBefore: 1, contextTimeAfter: 4,
        mediaTimeBefore: 1, mediaTimeAfter: 4, rmsPeak: 0.1, amplitudePeak: 0.1, currentSrc: 'blob:redline', mediaPaused: false, mediaMuted: false,
        expectedBpm: 125, detectedBpm: 125 },
      assignments: Object.fromEntries(manifest.items.filter((item) => item.kind === 'module')
        .map((item) => [item.subjectId, { fileName: REDLINE_VIDEO_NAMES[0], sha256: '1'.repeat(64) }])),
      noNetwork: { requests: [], externalRequests: [] }, pausedBeforeEffectMatrix: true, maxSimultaneousDecoded: 1,
      adjacentCrossFileDifferenceRatios: Array(12).fill(0.2)
    },
    evidence,
    consoleErrors: [],
    uncaughtErrors: [],
    networkRequests: [],
    gpuErrors: [],
    captureErrors: []
  };
}

describe('visual proof release gate', () => {
  test('uses only manifest-backed repo Redline media and actual MIDI stems', () => {
    expect(FIXED_VISUAL_PROOF_FIXTURE.source).toBe('tests/fixtures/media/manifest.json');
    expect(FIXED_VISUAL_PROOF_FIXTURE.clips).toHaveLength(13);
    expect(FIXED_VISUAL_PROOF_FIXTURE.midi).toHaveLength(7);
    expect([...REDLINE_VIDEO_SOURCE_PATHS, REDLINE_AUDIO_SOURCE_PATH, ...REDLINE_MIDI_SOURCE_PATHS]
      .every((path) => path.startsWith('../test_media/'))).toBe(true);
    expect(JSON.stringify(FIXED_VISUAL_PROOF_FIXTURE)).not.toContain('.artifacts/real-media');
    expect(JSON.stringify(FIXED_VISUAL_PROOF_FIXTURE)).not.toContain('qa.mid');
  });

  test('capture-phase retention survives the normal UI handler clearing its file input', () => {
    const selected = { name: REDLINE_VIDEO_NAMES[0], size: 123 };
    const input = { files: [selected] as Array<typeof selected>, value: '/fake/path/video.mp4' };
    const retained = retainSerialVisualProofSelection(input.files);
    input.value = '';
    input.files = [];
    expect(retained).toEqual([selected]);
    expect(input.files).toEqual([]);
    expect(() => retainSerialVisualProofSelection([selected, selected])).toThrow('exactly one selected real MP4');
  });

  test('ignores empty follow-up changes without erasing a valid captured selection', () => {
    const selected = { name: REDLINE_VIDEO_NAMES[0], size: 123 };
    const initial = { generation: 0, files: [] as Array<typeof selected>, error: '' };
    const captured = reduceSerialVisualProofSelection(initial, [selected]);
    const afterUiClear = reduceSerialVisualProofSelection(captured, []);
    const afterSyntheticEmptyChange = reduceSerialVisualProofSelection(afterUiClear, []);
    expect(afterSyntheticEmptyChange).toEqual({ generation: 1, files: [selected], error: '' });
  });

  test('a missing selection does not advance generation and therefore remains timeout-eligible', () => {
    const initial = { generation: 7, files: [] as Array<{ name: string }>, error: '' };
    expect(reduceSerialVisualProofSelection(initial, [])).toBe(initial);
    expect(reduceSerialVisualProofSelection(initial, []).generation).toBe(7);
  });

  test('accepts complete physical-browser proof for every manifest item', () => {
    const result = evaluateVisualProofReport(completeReport());

    expect(result).toEqual({ passed: true, blockers: [] });
  });

  test('requires valid live playback when paused screenshots cannot show the effect', () => {
    const report = completeReport();
    const prism = report.evidence.find(item => item.itemId === 'module:prism')!;
    prism.afterContentHash = prism.beforeContentHash;
    prism.screenshotContentChanged = false;
    expect(evaluateVisualProofReport(report).passed).toBe(false);
    prism.liveEffect = livePrismPasses();
    expect(evaluateVisualProofReport(report).blockers).toEqual([]);
    for (const row of prism.liveEffect.passes[1]!.rows) row.render.rhythm.playing = 0;
    expect(evaluateVisualProofReport(report).blockers.join('\n')).toContain('invalid live');
  });

  test('rejects live images bound to another clip or an escaping artifact path', () => {
    const report = completeReport();
    const prism = report.evidence.find(item => item.itemId === 'module:prism')!;
    prism.liveEffect = livePrismPasses();
    prism.liveEffect.passes[1]!.rows[0]!.render.source = 'blob:other';
    expect(evaluateVisualProofReport(report).blockers.join('\n')).toContain('live');
    prism.liveEffect = livePrismPasses();
    prism.liveEffect.passes[1]!.rows[0]!.framePath = '../escape.png';
    expect(evaluateVisualProofReport(report).blockers.join('\n')).toContain('live');
  });

  test('fails closed on missing or stale shared provenance', async () => {
    const missing = completeReport();
    (missing as { provenance?: VisualProofReport['provenance'] }).provenance = undefined;
    expect(evaluateVisualProofReport(missing).blockers).toContain('artifact provenance is missing or has an unsupported schema');
    expect(await verifyVisualProof(missing)).toContain('artifact provenance is missing or has an unsupported schema');

    const stale = completeReport();
    stale.provenance.capturedAt = '2020-01-01T00:00:00.000Z';
    stale.provenance.freshness.expiresAt = '2020-01-02T00:00:00.000Z';
    expect(evaluateVisualProofReport(stale).blockers).toContain('artifact provenance is stale');
  });

  test('accepts authoritative 125 BPM and rejects stale 128 BPM evidence', () => {
    expect(evaluateVisualProofReport(completeReport()).passed).toBe(true);
    const stale = completeReport();
    stale.realMedia.audioExercise.expectedBpm = 128;
    stale.realMedia.audioExercise.detectedBpm = 128;
    expect(evaluateVisualProofReport(stale).blockers).toContain('Redline BPM mismatch: expected 125');
  });

  test('fails closed on zero media advance and BPM mismatch', () => {
    const value = completeReport();
    value.realMedia.videoExercise[0]!.secondMediaTimeSeconds = value.realMedia.videoExercise[0]!.firstMediaTimeSeconds;
    value.realMedia.audioExercise.detectedBpm = 127;
    const blockers = evaluateVisualProofReport(value).blockers;
    expect(blockers).toContain(`real MP4 was not visibly decoded and moving: ${REDLINE_VIDEO_NAMES[0]}`);
    expect(blockers).toContain('Redline BPM mismatch: expected 125');
  });

  test('fails closed on missing primary samples and content-integrity mismatch', () => {
    const value = completeReport();
    value.provenance.contentIntegrity.primarySamples = [];
    expect(evaluateVisualProofReport(value).blockers).toContain('primary content-integrity samples are missing');

    const mismatched = completeReport();
    mismatched.provenance.contentIntegrity.primarySamples[0]!.rendererSource = 'blob:wrong';
    const blockers = evaluateVisualProofReport(mismatched).blockers;
    expect(blockers).toContain(`content-integrity source diagnostics mismatch: ${REDLINE_VIDEO_NAMES[0]}`);
    expect(blockers).toContain(`content-integrity sample does not match observed visual diagnostics: ${REDLINE_VIDEO_NAMES[0]}`);
  });

  test('fails closed on shell/backend mismatch or test-synthetic release evidence', () => {
    const mismatch = completeReport();
    mismatch.provenance.environment.shellKind = 'tauri-desktop';
    expect(evaluateVisualProofReport(mismatch).blockers).toContain('report shell identity does not match the headed browser capture');

    const backendMismatch = completeReport();
    backendMismatch.provenance.environment.frameProducer = 'test-synthetic';
    expect(evaluateVisualProofReport(backendMismatch).blockers).toContain('shell/source-backend frame producer mismatch');

    const synthetic = completeReport();
    synthetic.provenance.environment.sourceBackend = 'test-synthetic';
    synthetic.provenance.environment.frameProducer = 'test-synthetic';
    synthetic.provenance.contentIntegrity.primarySamples.forEach((sample) => {
      sample.sourceBackend = 'test-synthetic';
      sample.frameProducer = 'test-synthetic';
    });
    expect(evaluateVisualProofReport(synthetic).blockers).toContain('test-synthetic backend cannot be release evidence');
  });

  test('accepts headed CDP provenance from an automated Chrome using a native hardware adapter', () => {
    const report = completeReport();
    const blockers = evaluateVisualProofReport(report).blockers;

    expect(report.environment.browserCommandLine).toContain('--enable-automation');
    expect(blockers).not.toContain('browser identity must come from a headed CDP browser session');
    expect(blockers).not.toContain('WebGPU adapter/device provenance is missing or unknown');
    expect(blockers).not.toContain(
      'physical proof requires a native hardware WebGPU adapter, not software or fallback rendering'
    );
  });

  test('blocks headless evidence even when screenshots exist', () => {
    const report = completeReport();
    report.environment.headless = true;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      'explicit, separately identified human observation attestation is required'
    );
  });

  test.each([
    ['SwiftShader adapter', { description: 'Google SwiftShader' }],
    ['llvmpipe adapter', { description: 'llvmpipe (LLVM 18.1.8)' }],
    ['fallback adapter', { isFallbackAdapter: true }],
    ['software launch flag', null]
  ])('blocks %s instead of accepting it as physical GPU proof', (_label, gpuPatch) => {
    const report = completeReport();
    if (gpuPatch) Object.assign(report.environment.gpu, gpuPatch);
    else report.environment.browserCommandLine.push('--use-angle=swiftshader');

    expect(evaluateVisualProofReport(report).blockers).toContain(
      'physical proof requires a native hardware WebGPU adapter, not software or fallback rendering'
    );
  });

  test('blocks unavailable or unknown adapter/device provenance', () => {
    const report = completeReport();
    Object.assign(report.environment.gpu, {
      adapterInfoAvailable: false, vendor: '', architecture: '', device: '', description: '',
      isFallbackAdapter: null, deviceCreated: false
    });

    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('WebGPU adapter/device provenance is missing or unknown');
    expect(blockers).toContain(
      'physical proof requires a native hardware WebGPU adapter, not software or fallback rendering'
    );
  });

  test('blocks evidence that was not observed in a physical browser', () => {
    const report = completeReport();
    report.humanObservationAttestation.observed = false;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      'explicit, separately identified human observation attestation is required'
    );
  });

  test('blocks observer-visible lag and bad measured frame cadence', () => {
    const report = completeReport();
    report.humanObservationAttestation.lagObserved = true;
    report.realMedia.videoExercise[0]!.p95IntervalMs = 80;
    report.realMedia.videoExercise[0]!.stalledFrames = 2;
    expect(evaluateVisualProofReport(report).blockers).toContain(
      'explicit, separately identified human observation attestation is required'
    );
    expect(evaluateVisualProofReport(report).blockers).toContain(
      `real MP4 was not visibly decoded and moving: ${REDLINE_VIDEO_NAMES[0]}`
    );
  });

  test('blocks concurrent decoder fan-out or an unreleased serial clip', () => {
    const report = completeReport();
    report.realMedia.maxSimultaneousDecoded = 2;
    report.realMedia.videoExercise[0]!.released = false;
    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('real-media proof decoded more than one video at a time');
    expect(blockers).toContain(`real MP4 was not visibly decoded and moving: ${REDLINE_VIDEO_NAMES[0]}`);
  });

  test('rejects copied/test-card video instead of the WebGPU external-texture path', () => {
    const report = completeReport();
    report.realMedia.videoExercise[0]!.externalTextureImported = false;
    report.realMedia.videoExercise[0]!.samplePath = 'test-card';
    report.evidence[0]!.timeline.externalTextureBound = false;
    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain(`real MP4 was not visibly decoded and moving: ${REDLINE_VIDEO_NAMES[0]}`);
    expect(blockers).toContain(`fixed fixture media is not synchronized within tolerance: ${report.evidence[0]!.itemId}`);
  });

  test('resident serial evidence requires immutable banks and genuine advancing source frames', () => {
    const clip = completeReport().realMedia.videoExercise[0]!;
    const before = {bankId:1,ready:true,decodedFrames:240,uploadedFrames:240,htmlPaused:true,
      sourceFrameId:1,sourcePts:1,width:1920,height:1080};
    clip.resident = {before,after:{...before,sourceFrameId:25,sourcePts:2},durationMs:1000,
      frames:Array.from({length:24},(_,i)=>({wall:i*1000/24,renderFrameId:i+1,sourceFrameId:i+1,sourcePts:1+i/24}))};
    clip.externalTextureImported=false;clip.externalTextureBound=false;clip.samplePath='resident-frame-bank';
    expect(validateVisualProofRealVideoExercise(clip)).toEqual([]);
    clip.samplePath='cached-video-texture';
    expect(validateVisualProofRealVideoExercise(clip)).toContain('resident render binding mismatch');
    clip.samplePath='resident-frame-bank';clip.resident.after.bankId=2;
    expect(validateVisualProofRealVideoExercise(clip)).toContain('resident bank replaced');
    clip.resident.after.bankId=1;clip.resident.frames.forEach(frame=>{frame.sourcePts=1;frame.sourceFrameId=1;});
    expect(validateVisualProofRealVideoExercise(clip)).toContain('resident source frame did not advance');
  });

  test('rejects thirteen claimed files that reuse one PGM source and screenshot', () => {
    const report = completeReport();
    for (const clip of report.realMedia.videoExercise) {
      clip.currentSrc = 'blob:reused-source';
      clip.rendererSource = 'blob:reused-source';
      clip.firstContentHash = 'same-frame';
    }
    report.realMedia.adjacentCrossFileDifferenceRatios.fill(0);
    expect(evaluateVisualProofReport(report).blockers).toContain(
      'real-video sequence reused the same PGM source or screenshot content'
    );
  });

  test('real-audio phase accepts motion fallback when analyser peak is low', () => {
    const playback = {
      before: { contextCurrentTime: 1, mediaCurrentTime: 0, contextState: 'running', playing: true, volume: 0.72 },
      after: {
        contextCurrentTime: 3,
        mediaCurrentTime: 2,
        contextState: 'running',
        playing: true,
        volume: 0.72,
        usingUploadedTrack: true,
        trackName: REDLINE_AUDIO_NAME,
        mediaPaused: false,
        mediaMuted: false
      },
      rmsPeak: 0,
      amplitudePeak: 0,
      transportAdvanceSeconds: 2
    };
    expect(realAudioProofMotionOk(playback)).toBe(true);
    expect(realAudioProofSignalOk(playback, true)).toBe(true);
    expect(validateVisualProofRealAudioPhase(playback)).toEqual([]);
  });

  test('real-audio phase reports signal failure when motion and analyser are flat', () => {
    const playback = {
      before: { contextCurrentTime: 1, mediaCurrentTime: 0, contextState: 'running', playing: true, volume: 0.72 },
      after: {
        contextCurrentTime: 1.1,
        mediaCurrentTime: 0.05,
        contextState: 'running',
        playing: true,
        volume: 0.72,
        usingUploadedTrack: true,
        trackName: REDLINE_AUDIO_NAME,
        mediaPaused: false,
        mediaMuted: false
      },
      rmsPeak: 0,
      amplitudePeak: 0,
      transportAdvanceSeconds: 0.05
    };
    const failures = validateVisualProofRealAudioPhase(playback);
    expect(failures.some((f) => f.startsWith('motion('))).toBe(true);
    expect(failures.some((f) => f.startsWith('signal('))).toBe(true);
  });

  test('accepts live media advancement across a valid looping boundary', () => {
    const clip = completeReport().realMedia.videoExercise[0]!;
    clip.durationSeconds = 15.092993;
    clip.firstMediaTimeSeconds = 15.02261;
    clip.secondMediaTimeSeconds = 1.117828;
    expect(realVideoMediaAdvanceSeconds(clip)).toBeCloseTo(1.188211, 5);
    expect(validateVisualProofRealVideoExercise(clip)).toEqual([]);
  });

  test('reports granular blockers for a stalled real clip', () => {
    const clip = completeReport().realMedia.videoExercise[0]!;
    clip.pixelMotionRatio = 0;
    const blockers = validateVisualProofRealVideoExercise(clip);
    expect(blockers.some((b) => b.includes('pixelMotionRatio'))).toBe(true);
    expect(blockers).toContain(`real MP4 was not visibly decoded and moving: ${clip.fileName}`);
  });

  test('a failed real clip prevents the matrix branch from starting', () => {
    const clips = completeReport().realMedia.videoExercise;
    clips[5]!.pixelMotionRatio = 0;
    let matrixStarted = false;
    expect(() => {
      for (const clip of clips) {
        const blockers = validateVisualProofRealVideoExercise(clip);
        if (blockers.length) throw new Error(blockers.join('; '));
      }
      matrixStarted = true;
    }).toThrow(REDLINE_VIDEO_NAMES[5]);
    expect(matrixStarted).toBe(false);
  });

  test('matrix retained-File attach awaits decoded PGM readiness instead of commit alone', async () => {
    const source = await readFile('src/lib/qa/bmxQa.ts', 'utf8');
    const attach = source.slice(source.indexOf('async attachVisualProofRealClipToModule'), source.indexOf('async releaseVisualProofRealClip'));
    expect(attach).toContain('while (performance.now() < deadline)');
    expect(attach).toContain('HTMLMediaElement.HAVE_CURRENT_DATA');
    expect(attach).toContain("pgm?.bindingId === 'pgm'");
    expect(attach).toContain("pgm.samplePath === 'external-texture'");
  });

  test('deterministic shots await a post-seek decoded frame and exact subsequent PGM render', async () => {
    const source = await readFile('src/lib/qa/bmxQa.ts', 'utf8');
    const timeline = source.slice(source.indexOf('async setVisualProofTimelinePosition'), source.indexOf('/** Cycle PGM'));
    expect(timeline.indexOf('videoPool.seekModule')).toBeLessThan(timeline.lastIndexOf('audioTimeline.publishFrame'));
    expect(timeline).toContain('video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA');
    expect(timeline).toContain("render.source === video.currentSrc");
    expect(timeline).toContain("render.samplePath === 'external-texture'");
  });

  test('capture allocates fresh output instead of deleting prior evidence', async () => {
    const source = await readFile('scripts/capture-visual-proof-runner.ts', 'utf8');
    expect(source).not.toContain('await rm(OUTPUT_DIR');
    expect(source.indexOf('await createVisualProofOutput(')).toBeLessThan(source.indexOf('await withChrome'));
  });

  test('real-audio capture validates phase and retries low analyser peak once', async () => {
    const source = await readFile('scripts/capture-visual-proof-runner.ts', 'utf8');
    const phase = source.slice(source.indexOf('REAL AUDIO: audible volume'), source.indexOf('REAL VIDEO: selecting staged MP4s'));
    expect(phase).toContain('validateVisualProofRealAudioPhase');
    expect(phase).toContain('low analyser peak');
    expect(phase).toContain('sampleRealAudio(4500');
    expect(phase.indexOf('sampleRealAudio(3000')).toBeLessThan(phase.indexOf('sampleRealAudio(4500'));
  });

  test('real-video capture uses four escalating warm/cadence attempts per clip', async () => {
    const source = await readFile('scripts/capture-visual-proof-runner.ts', 'utf8');
    const loop = source.slice(source.indexOf('warmCadenceAttempts'), source.indexOf('for (const attempt of warmCadenceAttempts)'));
    expect(loop).toContain("suffix: '-retry3'");
    expect(loop).toContain('warmMs: 3200');
    expect(loop.indexOf("suffix: ''")).toBeLessThan(loop.indexOf("suffix: '-retry'"));
    expect(loop.indexOf("suffix: '-retry2'")).toBeLessThan(loop.indexOf("suffix: '-retry3'"));
  });

  test('PLAY proof awaits actual playback before sampling and restores paused transport after evidence', async () => {
    const source = await readFile('scripts/capture-visual-proof-runner.ts', 'utf8');
    const controlProof = source.slice(source.indexOf('const isPlayControl'), source.indexOf("if (control.fixtureKind === 'video' || control.fixtureKind === 'clips') {", source.indexOf('evidence.push({')));
    const click = controlProof.indexOf('exerciseControl(session, control)');
    const playback = controlProof.indexOf('waitForPlaying?.(10000)');
    const afterState = controlProof.indexOf('afterState = await elementState');
    const evidence = controlProof.indexOf('evidence.push({');
    const restore = controlProof.indexOf('stopTransport?.()');

    expect(controlProof).toContain("control.label.replace(/\\s+/g, ' ').trim().toUpperCase() === 'PLAY'");
    expect(controlProof).toContain("dispatchVisibleButtonClick(session, 'PLAY')");
    expect(controlProof).not.toContain('startTransport');
    expect(click).toBeLessThan(playback);
    expect(playback).toBeLessThan(afterState);
    expect(afterState).toBeLessThan(evidence);
    expect(evidence).toBeLessThan(restore);
  });

  test('rejects autoplay-policy bypass in release evidence', () => {
    const report = completeReport();
    report.environment.browserCommandLine.push('--autoplay-policy=no-user-gesture-required');
    expect(evaluateVisualProofReport(report).blockers)
      .toContain('release proof must use a visible PLAY gesture without an autoplay-policy bypass');
  });

  test('SONG proof observes a new real local-only upload generation before sampling state', async () => {
    const [engine, qa, runner] = await Promise.all([
      readFile('src/lib/audio/AudioEngine.ts', 'utf8'),
      readFile('src/lib/qa/bmxQa.ts', 'utf8'),
      readFile('scripts/capture-visual-proof-runner.ts', 'utf8')
    ]);
    const fileLoad = engine.slice(engine.indexOf('async loadAudioFile'), engine.indexOf('async loadAudioUrl'));
    const afterState = runner.indexOf('afterState = await elementState', runner.indexOf('const isPlayControl'));
    const controlProof = runner.slice(runner.indexOf('const isPlayControl'), runner.indexOf('const afterShot', afterState));

    expect(fileLoad.indexOf('prepareUploadedTrack')).toBeLessThan(fileLoad.indexOf('uploadedTrackLoadGeneration += 1'));
    expect(qa).toContain('if (snap.uploadedTrackLoadGeneration > afterGeneration) return snap');
    expect(controlProof).toContain("control.fixtureKind === 'audio'");
    expect(controlProof.indexOf('exerciseControl(session, control)')).toBeLessThan(controlProof.indexOf('waitForUploadedTrackLoad'));
    expect(controlProof.indexOf('waitForUploadedTrackLoad')).toBeLessThan(controlProof.indexOf('afterState = await elementState'));
  });

  test('rejects reports that accumulated cascading capture failures', () => {
    const report = completeReport();
    report.captureErrors = ['module:transition: decode failed', 'shader:transition: missing frame'];
    expect(evaluateVisualProofReport(report).blockers).toContain(
      'cascading visual-proof errors are invalid; capture must fail fast'
    );
  });

  test('blocks a missing module, preset, shader, or control evidence item', () => {
    const report = completeReport();
    const missing = report.evidence.find((item) => item.itemId.startsWith('preset:'))!;
    report.evidence = report.evidence.filter((item) => item !== missing);

    expect(evaluateVisualProofReport(report).blockers).toContain(
      `missing visual proof: ${missing.itemId}`
    );
  });

  test('blocks evidence without distinct before and after screenshots', () => {
    const report = completeReport();
    report.evidence[0].after = report.evidence[0].before;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      `before/after screenshots must be distinct: ${report.evidence[0].itemId}`
    );
  });

  test('blocks screenshots whose sampled pixel content is unchanged', () => {
    const report = completeReport();
    report.evidence[0].afterContentHash = report.evidence[0].beforeContentHash;
    report.evidence[0].screenshotContentChanged = false;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      `before/after screenshot content is unchanged: ${report.evidence[0].itemId}`
    );
  });

  test('blocks missing same-frame and deterministic renderer diagnostics', () => {
    const report = completeReport();
    report.evidence[0].timeline.subscriberFrameIds = [41, 42];
    report.evidence[0].timeline.uniformHash = 'not-hex';

    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain(`subscribers did not observe the central timeline frame: ${report.evidence[0].itemId}`);
    expect(blockers).toContain(`fixed-step/uniform/generation/seed diagnostics missing: ${report.evidence[0].itemId}`);
  });

  test('blocks fixture media outside the declared timeline tolerance', () => {
    const report = completeReport();
    report.evidence[0].timeline.actualMediaTimeSeconds = 0.8;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      `fixed fixture media is not synchronized within tolerance: ${report.evidence[0].itemId}`
    );
  });

  test('blocks black frames and unchanged advertised controls', () => {
    const report = completeReport();
    const control = report.evidence.find((item) => item.itemId.startsWith('control:'))!;
    control.blackFrame = true;
    control.changed = false;

    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain(`black frame detected: ${control.itemId}`);
    expect(blockers).toContain(`no intended before/after change observed: ${control.itemId}`);
  });

  test('blocks console and uncaught browser errors', () => {
    const report = completeReport();
    report.consoleErrors.push('WebGPU validation error');
    report.uncaughtErrors.push('Unhandled rejection');

    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('browser console errors: WebGPU validation error');
    expect(blockers).toContain('uncaught browser errors: Unhandled rejection');
  });

  test('blocks an incomplete advertised-control inventory', () => {
    const report = completeReport();
    report.manifest.controlInventory.discoveredCount = 2;

    expect(evaluateVisualProofReport(report).blockers).toContain(
      'manifest must include every enabled advertised UI control'
    );
  });

  test('blocks non-deterministic fixture, viewport, or timeline configuration', () => {
    const report = completeReport();
    report.environment.fixture = { ...FIXED_VISUAL_PROOF_FIXTURE, audio: 'other.wav' };
    report.environment.viewport = { width: 800, height: 600, deviceScaleFactor: 1 };
    report.environment.timelineSource = 'requestAnimationFrame';
    report.environment.timelinePositionsSeconds = [0];

    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('fixed QA fixture does not match the release manifest');
    expect(blockers).toContain('fixed viewport does not match the release manifest');
    expect(blockers).toContain('timeline must be sourced from AudioContext.currentTime');
    expect(blockers).toContain('fixed timeline positions do not match the release manifest');
  });

  test('manifest includes every catalog module, preset, and registered shader effect', () => {
    const manifest = buildVisualProofManifest([]);
    const modules = manifest.items.filter((item) => item.kind === 'module');
    const presets = manifest.items.filter((item) => item.kind === 'preset');
    const shaders = manifest.items.filter((item) => item.kind === 'shader');

    expect(modules).toHaveLength(CATALOG_MODULE_COUNT);
    expect(presets).toHaveLength(CATALOG_PRESET_COUNT);
    expect(shaders).toHaveLength(CATALOG_MODULE_COUNT);
    expect(shaders.map((item) => item.subjectId).sort()).toEqual(
      modules.map((item) => item.subjectId).sort()
    );
  });

  test('blocks capture diagnostics instead of treating unsupported items as proof', () => {
    const report = completeReport();
    report.captureErrors.push('control:file-upload: fixture assignment unavailable');

    expect(evaluateVisualProofReport(report).blockers).toContain(
      'visual proof capture errors: control:file-upload: fixture assignment unavailable'
    );
  });

  test('rejects synthetic/stale clip bindings and missing real-media motion', () => {
    const report = completeReport();
    report.realMedia.videoExercise[0]!.fileName = 'clip1.webm';
    report.realMedia.videoExercise[1]!.pixelMotionRatio = 0.001;
    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('real-media phase must exercise every staged MP4 in manifest order');
  });

  test('rejects silent, muted, or network-uploaded Redline evidence', () => {
    const report = completeReport();
    report.realMedia.audioExercise.mediaMuted = true;
    report.realMedia.audioExercise.rmsPeak = 0;
    report.realMedia.noNetwork.requests.push('http://127.0.0.1:5194/__api/analyze/rhythm');
    const blockers = evaluateVisualProofReport(report).blockers;
    expect(blockers).toContain('real Redline audio was not audibly played through SONG -> LOCAL ONLY');
    expect(blockers).toContain('network analysis/upload traffic occurred during the real-media phase');
  });

  test('accepts decoded song playback with source-owned transport and analyser signal', () => {
    const report = completeReport();
    Object.assign(report.realMedia.audioExercise, {
      sourceKind: 'decoded-buffer', sourcePlaying: true, tempoRate: 1, pitchSemitones: 0,
      transportTimeBefore: 10, transportTimeAfter: 13,
      mediaTimeBefore: 0.032, mediaTimeAfter: 0.032, mediaPaused: true
    });
    expect(evaluateVisualProofReport(report).blockers).not.toContain(
      'real Redline audio was not audibly played through SONG -> LOCAL ONLY'
    );
  });

  test.each([
    { transportTimeAfter: 10 },
    { transportTimeAfter: Number.NaN },
    { transportTimeBefore: undefined },
    { transportTimeBefore: null },
    { sourcePlaying: false },
    { rmsPeak: 0, amplitudePeak: 0 },
    { sourceKind: 'unknown' }
  ])('rejects decoded playback without source motion or audible signal: %j', (invalid) => {
    const report = completeReport();
    Object.assign(report.realMedia.audioExercise, {
      sourceKind: 'decoded-buffer', sourcePlaying: true, tempoRate: 1, pitchSemitones: 0,
      transportTimeBefore: 10, transportTimeAfter: 13,
      mediaTimeBefore: 0.032, mediaTimeAfter: 0.032,
      ...invalid
    });
    expect(evaluateVisualProofReport(report).blockers).toContain(
      'real Redline audio was not audibly played through SONG -> LOCAL ONLY'
    );
  });

  test.each([{ tempoRate: 125 / 128 }, { pitchSemitones: 1 }, { tempoRate: undefined }])(
    'rejects changed or unrecorded song transforms: %j', (transform) => {
    const report = completeReport();
    Object.assign(report.realMedia.audioExercise, {
      sourceKind: 'media-element', tempoRate: 1, pitchSemitones: 0, ...transform
    });
    expect(evaluateVisualProofReport(report).blockers).toContain(
      'real Redline audio was not audibly played through SONG -> LOCAL ONLY'
    );
  });

  test('distinguishes inline resources from external network requests', () => {
    expect(externalProofNetworkRequests([
      'data:image/jpeg;base64,AAAA', 'blob:http://127.0.0.1:5194/clip',
      'http://127.0.0.1:5194/local', 'https://example.test/clip.mp4', 'invalid-url'
    ], 'http://127.0.0.1:5194')).toEqual(['https://example.test/clip.mp4', 'invalid-url']);
  });

  test('verifies the local media request interval against the full captured trace', () => {
    const report = completeReport();
    const local = 'http://127.0.0.1:5194/local';
    const later = 'https://example.test/interpolation.mp4';
    report.networkRequests = [local, later];
    report.realMedia.noNetwork = { requests: [local], externalRequests: [], requestRange: { start: 0, end: 1 } };
    expect(evaluateVisualProofReport(report).blockers).not.toContain('network analysis/upload traffic occurred during the real-media phase');
    expect(evaluateVisualProofReport(report).blockers).not.toContain('real-media network interval does not match captured request trace');
    report.realMedia.noNetwork.requestRange!.end = 2;
    expect(evaluateVisualProofReport(report).blockers).toContain('real-media network interval does not match captured request trace');
    report.realMedia.noNetwork.requests.push(later);
    report.realMedia.noNetwork.externalRequests.push(later);
    expect(evaluateVisualProofReport(report).blockers).toContain('network analysis/upload traffic occurred during the real-media phase');
  });

  test('classifies Redline as audio despite its embedded cover-art video stream', async () => {
    const audioPath = REDLINE_AUDIO_SOURCE_PATH;
    const { access } = await import('node:fs/promises');
    try {
      await access(audioPath);
    } catch {
      return;
    }
    const [metadata] = await realMediaFileMetadata([audioPath]);
    expect(metadata?.kind).toBe('audio');
    expect(metadata?.width).toBeNull();
    expect(metadata?.height).toBeNull();
    expect(metadata?.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  test('rejects a whole-catalog report backed by one-byte artifacts', async () => {
    const report = completeReport();
    report.manifest.items = report.manifest.items.filter((item) => item.kind !== 'control' || item.subjectId === 'button:play');
    report.manifest.controlInventory.discoveredCount = 1;
    report.manifest.controlInventory.includedCount = 1;
    report.evidence = report.evidence.filter((item) => report.manifest.items.some((manifestItem) => manifestItem.id === item.itemId));
    // one module + one shader entry each, every preset, and the single
    // surviving control the filter above leaves in place.
    expect(report.manifest.items).toHaveLength(CATALOG_MODULE_COUNT * 2 + CATALOG_PRESET_COUNT + 1);
    await mkdir('.artifacts/visual-proof', { recursive: true });
    await Promise.all([
      writeFile('.artifacts/visual-proof/one-byte-before.png', Uint8Array.of(0)),
      writeFile('.artifacts/visual-proof/one-byte-after.png', Uint8Array.of(1))
    ]);
    for (const evidence of report.evidence) {
      evidence.before = '.artifacts/visual-proof/one-byte-before.png';
      evidence.after = '.artifacts/visual-proof/one-byte-after.png';
    }
    // A plausible live trace cannot substitute for independently readable PNGs.
    report.evidence.find(item => item.itemId === 'module:prism')!.liveEffect = livePrismPasses();
    const oldObserved = process.env.PHYSICAL_BROWSER_OBSERVED;
    const oldOperator = process.env.PHYSICAL_BROWSER_OPERATOR;
    process.env.PHYSICAL_BROWSER_OBSERVED = '1';
    process.env.PHYSICAL_BROWSER_OPERATOR = report.humanObservationAttestation.operator;
    try {
      const blockers = await verifyVisualProof(report);
      expect(blockers.some((blocker) => blocker.includes('artifact is too small to be a PNG screenshot'))).toBe(true);
      expect(blockers.some((blocker) => blocker.includes('invalid live image pair'))).toBe(true);
    } finally {
      if (oldObserved === undefined) delete process.env.PHYSICAL_BROWSER_OBSERVED;
      else process.env.PHYSICAL_BROWSER_OBSERVED = oldObserved;
      if (oldOperator === undefined) delete process.env.PHYSICAL_BROWSER_OPERATOR;
      else process.env.PHYSICAL_BROWSER_OPERATOR = oldOperator;
    }
  });
});
