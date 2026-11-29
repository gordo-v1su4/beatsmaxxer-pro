import { createHash } from 'node:crypto';
import { captureLiveEffectComparison } from './capture-live-effect';
import { verifyLiveEffectPasses } from './live-effect-proof';
import { readFile } from 'node:fs/promises';
import { createVisualProofOutput, publishVisualProofReportPath } from './visual-proof-output';
import { resolve } from 'node:path';
import { computeVisualProofBuildDigest, computeVisualProofSourceDigest, digestJson, parsePngMetrics, pixelDifferenceRatio, readProductionPreviewIdentity, realMediaFileMetadata } from './visual-proof-verification.ts';
import { dispatchUserGesture, dispatchVisibleButtonClick, evalPage, navigateAndReady, withChrome, type CdpSession } from './cdp.ts';
import {
  FIXED_VISUAL_PROOF_FIXTURE,
  FIXED_VISUAL_PROOF_TIMELINE_POSITIONS,
  FIXED_VISUAL_PROOF_VIEWPORT,
  buildVisualProofManifest,
  evaluateVisualProofReport,
  externalProofNetworkRequests,
  validateVisualProofRealAudioPhase,
  validateVisualProofRealVideoExercise,
  type AdvertisedControl,
  type VisualProofEvidence,
  type VisualProofReport
} from '../src/lib/qa/visualProof.ts';
import { REDLINE_EXPECTED_BPM, createArtifactProvenance, type ProofCapabilityStatus } from '../src/lib/qa/artifactProvenance.ts';
import { resolveProofEnvironment } from '../src/lib/qa/proofEnvironment.ts';
import type { SerialResidentFrame } from '../src/lib/qa/serialResidentProof.ts';
import {
  REDLINE_AUDIO_NAME,
  REDLINE_AUDIO_SOURCE_PATH,
  REDLINE_PRIMARY_MIDI_SOURCE_PATH,
  REDLINE_VIDEO_NAMES,
  REDLINE_VIDEO_SOURCE_PATHS,
  redlineVirtualPathToSourceRelative
} from '../src/lib/qa/redlineProofMedia.ts';

const QA_URL = process.env.QA_URL ?? '';

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function gitText(...args: string[]) {
  const process = Bun.spawn(['git', ...args], { cwd: '..', stdout: 'pipe', stderr: 'pipe' });
  const [text, exitCode] = await Promise.all([new Response(process.stdout).text(), process.exited]);
  if (exitCode !== 0) throw new Error(`git ${args.join(' ')} failed`);
  return text.trim();
}

const status = (passed: boolean): ProofCapabilityStatus => passed ? 'passed' : 'failed';

if (process.env.HEADLESS === '1') {
  throw new Error('Physical-browser proof capture refuses HEADLESS=1');
}
if (!QA_URL || new URL(QA_URL).searchParams.has('qaAutoplay')) {
  throw new Error('Release proof requires an explicit production-preview QA_URL without qaAutoplay');
}
if (process.env.PROOF_SERVER_KIND !== 'vite-production-preview' ||
    process.env.PROOF_SERVER_ORIGIN !== new URL(QA_URL).origin) {
  throw new Error('Release proof refuses an unowned or non-production-preview server');
}

interface BrowserControl extends AdvertisedControl {
  expectedOutcome: string;
  fileInputId?: string;
  fixtureKind?: 'audio' | 'video' | 'clips' | 'midi';
}

interface TimelineReading {
  requestedSeconds: number;
  transportSeconds: number;
  audioContextCurrentTime: number | null;
  source: string;
  centralFrameId: number;
  subscriberFrameIds: number[];
  generation: number;
  deterministicSeed: number;
  fixedStepSeconds: number;
  fixedStepIndex: number;
  uniformHash: string;
  expectedMediaTimeSeconds: number;
  actualMediaTimeSeconds: number;
  mediaTimeToleranceSeconds: number;
  fixtureClipName: string;
  currentSrc: string;
  videoWidth: number;
  videoHeight: number;
  durationSeconds: number;
  rendererHasVideo: boolean;
}

interface ScreenshotReading {
  nonBlackPixelRatio: number;
  contentHash: string;
}

interface LiveClipReading {
  residentFrame?: SerialResidentFrame;
  moduleId: string; pgmModule: string; bindingId: string; fileName: string; currentSrc: string; readyState: number;
  videoWidth: number; videoHeight: number; durationSeconds: number; mediaTimeSeconds: number;
  transportSeconds: number; contextTimeSeconds: number; centralFrameId: number;
  hasVideo: boolean; videoSize: string | null;
  externalTextureImported: boolean; externalTextureBound: boolean; samplePath: string;
  rendererSource: string | null; rendererDimensions: string | null; rendererFrameId: number | null;
}

function safeName(id: string) {
  return id.replace(/[^a-z0-9_.-]+/gi, '-');
}

async function installErrorCapture(session: CdpSession) {
  const protocol = { exceptions: [] as string[], logs: [] as string[], requests: [] as string[] };
  session.on('Runtime.exceptionThrown', (params) => protocol.exceptions.push(JSON.stringify(params)));
  session.on('Log.entryAdded', (params) => {
    const entry = params as { entry?: { level?: string } };
    if (entry.entry?.level === 'error') protocol.logs.push(JSON.stringify(params));
  });
  session.on('Network.requestWillBeSent', (params) => {
    const request = params as { request?: { url?: string } };
    if (request.request?.url) protocol.requests.push(request.request.url);
  });
  await Promise.all([session.send('Page.enable'), session.send('Runtime.enable'), session.send('Log.enable'), session.send('Network.enable')]);
  await session.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      window.__BMX_PROOF_CONSOLE_ERRORS__ = [];
      window.__BMX_PROOF_UNCAUGHT_ERRORS__ = [];
      window.__BMX_PROOF_GPU_ERRORS__ = [];
      window.__BMX_PROOF_GPU_PROVENANCE__ = null;
      const original = console.error.bind(console);
      console.error = (...args) => {
        window.__BMX_PROOF_CONSOLE_ERRORS__.push(args.map(String).join(' '));
        original(...args);
      };
      addEventListener('error', (event) => {
        window.__BMX_PROOF_UNCAUGHT_ERRORS__.push(String(event.error || event.message));
      });
      addEventListener('unhandledrejection', (event) => {
        window.__BMX_PROOF_UNCAUGHT_ERRORS__.push(String(event.reason));
      });
      if (navigator.gpu) {
        const originalRequestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
        navigator.gpu.requestAdapter = async (...args) => {
          const adapter = await originalRequestAdapter(...args);
          if (adapter) {
            let adapterInfo = adapter.info;
            if (!adapterInfo && typeof adapter.requestAdapterInfo === 'function') {
              try { adapterInfo = await adapter.requestAdapterInfo(); } catch { /* captured as unavailable below */ }
            }
            const readInfo = (key) => {
              const value = adapterInfo?.[key];
              return typeof value === 'string' ? value : '';
            };
            const identity = [readInfo('vendor'), readInfo('architecture'), readInfo('device'), readInfo('description')].join(' ');
            const isFallbackAdapter = typeof adapterInfo?.isFallbackAdapter === 'boolean'
              ? adapterInfo.isFallbackAdapter
              : typeof adapter.isFallbackAdapter === 'boolean' ? adapter.isFallbackAdapter : null;
            window.__BMX_PROOF_GPU_PROVENANCE__ = {
              api: 'WebGPU',
              provenanceSource: 'navigator.gpu.requestAdapter',
              adapterInfoAvailable: Boolean(adapterInfo),
              vendor: readInfo('vendor'),
              architecture: readInfo('architecture'),
              device: readInfo('device'),
              description: readInfo('description'),
              isFallbackAdapter,
              deviceCreated: false,
              deviceLabel: '',
              deviceFeatures: [],
              softwareRenderer: /swiftshader|llvmpipe|lavapipe|software(?:\\s+renderer)?|microsoft basic render|\\bwarp\\b/i.test(identity)
                || isFallbackAdapter === true
            };
            const originalRequestDevice = adapter.requestDevice.bind(adapter);
            adapter.requestDevice = async (...deviceArgs) => {
              const device = await originalRequestDevice(...deviceArgs);
              window.__BMX_PROOF_GPU_PROVENANCE__ = {
                ...window.__BMX_PROOF_GPU_PROVENANCE__,
                deviceCreated: true,
                deviceLabel: typeof device.label === 'string' ? device.label : '',
                deviceFeatures: Array.from(device.features || []).map(String).sort()
              };
              device.addEventListener('uncapturederror', event => window.__BMX_PROOF_GPU_ERRORS__.push(String(event.error?.message || event.error)));
              device.lost.then(info => window.__BMX_PROOF_GPU_ERRORS__.push('device lost: ' + info.reason + ' ' + info.message));
              return device;
            };
          }
          return adapter;
        };
      }
      return true;
    })()` });
  return protocol;
}

type LeakControlPage = 'FIELD' | 'LENS' | 'TIME';

async function selectLeakControlPage(session: CdpSession, page: LeakControlPage) {
  await evalPage(session, `(async () => {
    const module = document.querySelector('[data-bmx-module-id="leak"]');
    const button = [...(module?.querySelectorAll('button') ?? [])].find(candidate =>
      candidate.textContent?.trim() === ${JSON.stringify(page)});
    if (!button) throw new Error('Leak control page is unavailable');
    button.click();
    await new Promise(resolve => requestAnimationFrame(resolve));
  })()`);
}

async function discoverControls(session: CdpSession): Promise<BrowserControl[]> {
  return (
    (await evalPage<BrowserControl[]>(
      session,
      `(() => {
        const selector = 'button:not([disabled]),input:not([disabled]),select:not([disabled]),[role="button"]:not([aria-disabled="true"]),[role="slider"]:not([aria-disabled="true"]),[data-bmx-mouse-control]';
        const seen = new Map();
        const controls = [];
        for (const element of document.querySelectorAll(selector)) {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (style.display === 'none' || style.visibility === 'hidden' || rect.width < 1 || rect.height < 1) continue;
          if (element instanceof HTMLInputElement && element.type === 'hidden') continue;
          const kind = element.getAttribute('role') === 'slider' ? 'slider'
            : element instanceof HTMLButtonElement || element.getAttribute('role') === 'button' ? 'button'
            : element instanceof HTMLSelectElement ? 'select' : element.hasAttribute('data-bmx-mouse-control') ? 'mouse' : 'input';
          const label = (element.getAttribute('aria-label') || element.getAttribute('title') ||
            element.textContent || element.getAttribute('name') || element.getAttribute('type') || kind)
            .replace(/\\s+/g, ' ').trim();
          const moduleId = element.closest('[data-bmx-module-id]')?.getAttribute('data-bmx-module-id');
          // Song loading updates section times in the title; the section's
          // stable target identity survives that relabeling.
          const explicit = element.getAttribute('data-bmx-proof-id') ||
            (element.hasAttribute('data-song-section-target')
              ? 'song-section:' + element.getAttribute('data-song-section-target') : null);
          const base = (explicit || [moduleId, element.id || element.getAttribute('name') || label || kind].filter(Boolean).join(':'))
            .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || kind;
          const occurrence = (seen.get(base) || 0) + 1;
          seen.set(base, occurrence);
          let id = base + ':' + occurrence;
          element.dataset.bmxProofRuntimeId = id;
          let fileInput = null;
          let fixtureKind = undefined;
          if (element instanceof HTMLButtonElement) {
            const text = element.textContent?.replace(/\s+/g, ' ').trim().toUpperCase() || '';
            if (text.includes('SONG')) {
              fileInput = document.querySelector('.topbar-shell input[type=file][accept^="audio"]');
              fixtureKind = 'audio';
            } else if (text.includes('CLIPS')) {
              fileInput = element.closest('.topbar-shell')?.querySelector('input[type=file][multiple]');
              fixtureKind = fileInput ? 'clips' : undefined;
            } else if (text === 'MIDI') {
              fileInput = element.parentElement?.querySelector('input[type=file][accept*="midi"]');
              fixtureKind = 'midi';
            } else if (text.includes('CLIP') || label.toUpperCase() === 'LOAD CLIP') {
              fileInput = element.parentElement?.querySelector('input[type=file][accept^="video"]');
              fixtureKind = 'video';
            }
          }
          if (fixtureKind === 'clips' && fileInput) {
            id = 'clips:1';
            element.dataset.bmxProofRuntimeId = id;
          }
          const fileInputId = fileInput ? 'file:' + id : undefined;
          if (fileInput) fileInput.dataset.bmxProofFileId = fileInputId;
          controls.push({ id, label, kind, state: element.closest('[role="dialog"]') ? 'audio-consent' : 'base', fileInputId, fixtureKind, expectedOutcome: element.getAttribute('title') ||
            element.getAttribute('aria-label') || label });
        }
        return controls;
      })()`
    )) ?? []
  );
}

async function elementState(session: CdpSession, id: string) {
  return evalPage<Record<string, unknown>>(
    session,
    `(() => {
      const element = document.querySelector('[data-bmx-proof-runtime-id="${id.replaceAll('"', '\\"')}"]');
      if (!element) return { missing: true };
      const input = element instanceof HTMLInputElement ? element : null;
      return {
        missing: false,
        text: element.textContent?.replace(/\\s+/g, ' ').trim() || '',
        value: input?.value ?? (element instanceof HTMLSelectElement ? element.value : null),
        checked: input?.checked ?? null,
        disabled: element.matches(':disabled'),
        ariaPressed: element.getAttribute('aria-pressed'),
        ariaExpanded: element.getAttribute('aria-expanded'),
        ariaSelected: element.getAttribute('aria-selected'),
        ariaValueNow: element.getAttribute('aria-valuenow'),
        rackOrder: [...document.querySelectorAll('[data-rack-slot]')].map(slot => ({
          row: slot.getAttribute('data-row'), index: slot.getAttribute('data-index'),
          module: slot.querySelector('[data-bmx-module-id]')?.getAttribute('data-bmx-module-id')
        })),
        openDialogs: Array.from(document.querySelectorAll('dialog[open], [role="dialog"]'))
          .filter(dialog => { const rect = dialog.getBoundingClientRect(); return rect.width > 0 && rect.height > 0; })
          .map(dialog => ({ label: dialog.getAttribute('aria-label'), labelledBy: dialog.getAttribute('aria-labelledby'), text: dialog.textContent?.replace(/\\s+/g, ' ').trim() })),
        className: element.className,
        dataset: { ...element.dataset },
        qa: (() => {
          const snapshot = window.__BMX_QA__?.snapshot?.();
          if (!snapshot) return null;
          return {
            playing: snapshot.playing,
            pgmModule: snapshot.pgmModule,
            modules: snapshot.modules,
            soundTouch: snapshot.soundTouch,
            usingUploadedTrack: snapshot.usingUploadedTrack,
            trackName: snapshot.trackName,
            uploadedTrackLoadGeneration: snapshot.uploadedTrackLoadGeneration,
            params: snapshot.params
          };
        })()
      };
    })()`
  );
}

async function assignFixtureFile(session: CdpSession, control: BrowserControl, resolveAudioChoice = true) {
  const selector = `[data-bmx-proof-file-id="${control.fileInputId}"]`;
  const documentNode = await session.send('DOM.getDocument', { depth: -1, pierce: true }) as {
    root?: { nodeId?: number };
  };
  const rootNodeId = documentNode.root?.nodeId;
  if (!rootNodeId) throw new Error('CDP document node unavailable');
  const queried = await session.send('DOM.querySelector', { nodeId: rootNodeId, selector }) as { nodeId?: number };
  if (!queried.nodeId) throw new Error(`fixture file input unavailable for ${control.id}`);
  const files = control.fixtureKind === 'audio'
    ? [resolve(REDLINE_AUDIO_SOURCE_PATH)]
    : control.fixtureKind === 'midi'
      ? [resolve(REDLINE_PRIMARY_MIDI_SOURCE_PATH)]
      : control.fixtureKind === 'clips'
        ? [resolve(REDLINE_VIDEO_SOURCE_PATHS[0]!)]
        : [resolve(REDLINE_VIDEO_SOURCE_PATHS[0]!)];
  await session.send('DOM.setFileInputFiles', { nodeId: queried.nodeId, files });
  await evalPage(session, `(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) throw new Error('fixture file input disappeared');
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  if (control.fixtureKind === 'audio' && resolveAudioChoice) {
    await evalPage(session, `(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      const local = [...document.querySelectorAll('button')].find(button =>
        button.textContent?.replace(/\\s+/g, ' ').trim().toUpperCase().includes('LOCAL'));
      if (!local) {
        if (localStorage.getItem('bmx.hostedAnalysis.consent') === 'local') return;
        throw new Error('local-only audio choice is unavailable');
      }
      local.click();
      await new Promise(resolve => setTimeout(resolve, 250));
    })()`);
  } else {
    await evalPage(session, `new Promise(resolve => setTimeout(resolve, 1200))`);
  }
}

async function exerciseControl(session: CdpSession, control: BrowserControl) {
  if (control.fileInputId) {
    try {
      await assignFixtureFile(session, control);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }
  return evalPage<{ ok: boolean; error?: string }>(
    session,
    `(async () => {
      const element = document.querySelector('[data-bmx-proof-runtime-id="${control.id.replaceAll('"', '\\"')}"]');
      if (!element) return { ok: false, error: 'control became unreachable' };
      try {
        if (element.matches('.palette-card[data-module-id]')) {
          const moduleId = element.getAttribute('data-module-id');
          element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
          await new Promise(resolve => requestAnimationFrame(resolve));
          const target = [...document.querySelectorAll('[data-keyboard-drop-target]')].find(button =>
            button.getAttribute('aria-disabled') !== 'true' &&
            button.closest('[data-rack-slot]')?.querySelector('[data-bmx-module-id]')?.getAttribute('data-bmx-module-id') !== moduleId);
          if (!target) throw new Error('Palette module has no different compatible drop target');
          target.click();
        } else if (element instanceof HTMLInputElement && element.type === 'range') {
          const min = Number(element.min || 0), max = Number(element.max || 100);
          const current = Number(element.value);
          element.value = String(current < max ? Math.min(max, current + Math.max(1, (max - min) / 4)) : min);
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (element instanceof HTMLInputElement && element.type === 'number') {
          const min = element.min === '' ? -Infinity : Number(element.min);
          const max = element.max === '' ? Infinity : Number(element.max);
          const current = Number.isFinite(element.valueAsNumber) ? element.valueAsNumber : (Number.isFinite(min) ? min : 0);
          const step = Number(element.step) || 1;
          const next = current + step <= max ? current + step : Math.max(min, current - step);
          if (next === current) return { ok: false, error: 'number input has no alternate legal value' };
          element.value = String(next);
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (element.getAttribute('role') === 'slider') {
          const maximum = element.getAttribute('aria-valuemax');
          const atMaximum = maximum !== null && Number(element.getAttribute('aria-valuenow')) >= Number(maximum);
          element.dispatchEvent(new KeyboardEvent('keydown', { key: atMaximum ? 'ArrowLeft' : 'ArrowRight', bubbles: true }));
        } else if (element instanceof HTMLSelectElement) {
          if (element.options.length < 2) return { ok: false, error: 'select has no alternate option' };
          element.selectedIndex = (element.selectedIndex + 1) % element.options.length;
          element.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          element.click();
          const label = (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '')
            .replace(/\s+/g, ' ').trim().toUpperCase();
          if (label === 'TAP' || label.startsWith('TAP ')) {
            await new Promise(resolve => setTimeout(resolve, 400));
            element.click();
          }
        }
        await new Promise(resolve => setTimeout(resolve, 220));
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error) };
      }
    })()`
  );
}

async function capturePng(
  session: CdpSession,
  relativePath: string,
  selector?: string
): Promise<ScreenshotReading> {
  let clip: Record<string, number> | undefined;
  if (selector) {
    const rect = await evalPage<{ x: number; y: number; width: number; height: number }>(
      session,
      `(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      })()`
    );
    if (!rect || rect.width < 1 || rect.height < 1) throw new Error(`Screenshot target missing: ${selector}`);
    clip = { ...rect, scale: 1 };
  }
  const result = (await session.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false,
    ...(clip ? { clip } : {})
  })) as { data?: string };
  if (!result.data) throw new Error(`Screenshot capture failed: ${relativePath}`);
  await Bun.write(relativePath, Buffer.from(result.data, 'base64'));
  const analysis = await evalPage<ScreenshotReading>(
    session,
    `(async () => {
      const binary = atob(${JSON.stringify(result.data)});
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2D screenshot analysis unavailable');
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let sampled = 0, nonBlack = 0, hash = 2166136261;
      for (let i = 0; i < pixels.length; i += 64) {
        sampled++;
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 18) nonBlack++;
        hash ^= pixels[i]; hash = Math.imul(hash, 16777619);
        hash ^= pixels[i + 1]; hash = Math.imul(hash, 16777619);
        hash ^= pixels[i + 2]; hash = Math.imul(hash, 16777619);
      }
      bitmap.close();
      return { nonBlackPixelRatio: sampled ? nonBlack / sampled : 0, contentHash: (hash >>> 0).toString(16) };
    })()`,
    30_000
  );
  if (!analysis || typeof analysis.nonBlackPixelRatio !== 'number' || !analysis.contentHash) {
    throw new Error(`Screenshot analysis failed: ${relativePath}`);
  }
  return analysis;
}

const OUTPUT_DIR = await createVisualProofOutput(process.cwd(), process.env.VISUAL_PROOF_OUTPUT_DIR);
const REPORT_PATH = `${OUTPUT_DIR}/report.json`;

await withChrome('capture-visual-proof', 9970, async (session) => {
  console.log('[visual-proof] installing protocol error capture');
  const protocolCapture = await installErrorCapture(session);
  try {
    await navigateAndReady(
      session,
      QA_URL,
      'document.documentElement?.dataset?.bmxQa === "1" && document.visibilityState === "visible" && !document.querySelector(".splash")',
      120_000
    );
  } catch (error) {
    console.error(JSON.stringify({
      stage: 'page readiness marker',
      error: String(error),
      protocolExceptions: protocolCapture.exceptions,
      protocolErrors: protocolCapture.logs
    }, null, 2));
    throw error;
  }
  console.log('[visual-proof] discovering interactive controls');
  const controls = await discoverControls(session);
  const leakControlPages = new Map<string, LeakControlPage>();
  // Include every Leak page, and retain the page needed to exercise each
  // newly discovered control. Local tab state is independent of QA resets.
  for (const page of ['LENS', 'TIME'] as const) {
    await selectLeakControlPage(session, page);
    for (const control of await discoverControls(session)) {
      if (!controls.some(existing => existing.id === control.id)) {
        controls.push(control);
        leakControlPages.set(control.id, page);
      }
    }
  }
  await selectLeakControlPage(session, 'FIELD');
  const songControl = controls.find((control) => control.fixtureKind === 'audio');
  if (!songControl) throw new Error('stable SONG picker control is missing');
  console.log(`[visual-proof] REAL AUDIO: selecting ${REDLINE_AUDIO_NAME} through SONG (local-only)`);
  const realPhaseRequestStart = protocolCapture.requests.length;
  await evalPage(
    session,
    `localStorage.removeItem('bmx.hostedAnalysis.consent')`,
    5_000,
    'require explicit privacy choice for proof upload'
  );
  await assignFixtureFile(session, songControl, false);
  const consentVisible = await evalPage<boolean>(
    session,
    `(() => [...document.querySelectorAll('button')].some((b) =>
      (b.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase().includes('LOCAL ONLY') &&
      b.getBoundingClientRect().width > 0))()`
  );
  const consentControls = consentVisible ? await discoverControls(session) : [];
  if (!consentVisible) throw new Error('Local-only privacy dialog unavailable for proof upload');
  if (consentVisible) {
    console.log('[visual-proof] REAL AUDIO: consent dialog still visible — CDP LOCAL ONLY');
    await dispatchVisibleButtonClick(session, 'LOCAL ONLY');
    await evalPage(session, `new Promise((r) => setTimeout(r, 400))`);
  }
  await evalPage(session, `window.__BMX_QA__?.waitForSongReady?.(120000)`, 125_000, 'wait for Redline decode');
  await evalPage(
    session,
    `window.__BMX_QA__?.waitForAnalysis?.(['ready','fallback','error'], 120000)`,
    125_000,
    'wait for rhythm analysis after Redline upload'
  );
  await dispatchUserGesture(session);
  await dispatchVisibleButtonClick(session, 'PLAY');
  // Headed automation: CDP mouse events may not unlock AudioContext; complete start()
  // with a CDP userGesture evaluate immediately after the visible PLAY click.
  await evalPage(
    session,
    `(async () => {
      const engine = window.__BMX_QA__?.getEngine?.()?.audioEngine;
      if (!engine) throw new Error('audio engine unavailable for proof playback');
      if (!engine.getState().playing) await engine.start();
      await window.__BMX_QA__?.waitForPlaying?.(25000);
      return window.__BMX_QA__?.realAudioSnapshot?.();
    })()`,
    40_000,
    'start uploaded playback after visible PLAY',
    { userGesture: true }
  );
  await evalPage(
    session,
    `window.__BMX_QA__?.waitForUploadPlaybackMotion?.(45000)`,
    55_000,
    'wait for upload playback motion after PLAY'
  );
  const sampleRealAudio = async (durationMs: number, label: string) =>
    evalPage<any>(
      session,
      `window.__BMX_QA__?.sampleRealAudioPlayback?.(${durationMs})`,
      20_000 + durationMs,
      label
    );

  console.log('[visual-proof] REAL AUDIO: audible volume 72%; observing playback and analyser for 3 seconds');
  let audioPlayback = await sampleRealAudio(3000, 'observe real Redline playback');
  let audioFailures = validateVisualProofRealAudioPhase(audioPlayback, REDLINE_AUDIO_NAME);
  if (audioFailures.includes('uploaded-track-binding')) {
    throw new Error('Redline did not remain bound to uploaded playback');
  }
  if (audioFailures.some((f) => f.startsWith('signal('))) {
    console.log('[visual-proof] REAL AUDIO: low analyser peak — retry with user gesture and 4.5s sample');
    await dispatchUserGesture(session);
    await evalPage(
      session,
      `(async () => {
        const engine = window.__BMX_QA__?.getEngine?.()?.audioEngine;
        if (engine) await engine.resumeAfterBackground();
        return window.__BMX_QA__?.realAudioSnapshot?.();
      })()`,
      10_000,
      'resume audio context before real-audio retry',
      { userGesture: true }
    );
    audioPlayback = await sampleRealAudio(4500, 'retry real Redline playback sample');
    audioFailures = validateVisualProofRealAudioPhase(audioPlayback, REDLINE_AUDIO_NAME);
    if (audioFailures.includes('uploaded-track-binding')) {
      throw new Error('Redline did not remain bound to uploaded playback after retry');
    }
  }
  const audioSnapshot = await evalPage<any>(session, 'window.__BMX_QA__?.realAudioSnapshot?.()');
  const analyzeLeak = protocolCapture.requests
    .slice(realPhaseRequestStart)
    .some((url) => /\/(?:__api|api)\/analyze\//.test(url));
  const failures = [...audioFailures];
  if (audioPlayback.after.tempoRate !== 1 || audioPlayback.after.pitchSemitones !== 0) {
    failures.push('original-audio-transform');
  }
  if (analyzeLeak) failures.push('hosted-analyze-request');
  if (failures.length > 0) {
    throw new Error(
      `Real-audio phase failed before video/matrix: ${failures.join('; ')} ${JSON.stringify({ audioPlayback, audioSnapshot })}`
    );
  }

  const clipControl = controls.find((control) => control.fixtureKind === 'video' && control.id.includes('transition'));
  if (!clipControl?.fileInputId) throw new Error('visible Transition CLIP picker control is missing');
  console.log('[visual-proof] REAL VIDEO: selecting staged MP4s one at a time through the visible Transition CLIP picker');
  const clipsSelector = `[data-bmx-proof-file-id="${clipControl.fileInputId}"]`;
  const documentNode = await session.send('DOM.getDocument', { depth: -1, pierce: true }) as { root?: { nodeId?: number } };
  const clipInput = await session.send('DOM.querySelector', { nodeId: documentNode.root?.nodeId, selector: clipsSelector }) as { nodeId?: number };
  if (!clipInput.nodeId) throw new Error('visible CLIP file input is unavailable');

  const mediaPaths = [
    ...REDLINE_VIDEO_SOURCE_PATHS,
    REDLINE_AUDIO_SOURCE_PATH
  ];
  const mediaMetadata = await realMediaFileMetadata(mediaPaths);
  const mediaByName = new Map(mediaMetadata.map((entry) => [entry.name, entry]));
  const videoExercise: VisualProofReport['realMedia']['videoExercise'] = [];
  const realFirstFrames: ReturnType<typeof parsePngMetrics>[] = [];
  let maxSimultaneousDecoded = 0;
  await evalPage(session, `window.__BMX_QA__?.focusVisualProofModule?.('transition')`);
  for (let index = 0; index < REDLINE_VIDEO_NAMES.length; index++) {
    const fileName = REDLINE_VIDEO_NAMES[index]!;
    console.log(`[visual-proof] REAL VIDEO ${index + 1}/13: ${fileName} — UI load, live motion/cadence, then full release`);
    await evalPage(session, `window.__BMX_QA__?.showVisualProofRealVideoProgress?.(${index + 1}, 13, ${JSON.stringify(fileName)})`);
    const selectionBefore = await evalPage<{ generation: number }>(session, `window.__BMX_QA__?.visualProofRealMediaSelectionState?.()`);
    await session.send('DOM.setFileInputFiles', { nodeId: clipInput.nodeId, files: [resolve(redlineVirtualPathToSourceRelative(FIXED_VISUAL_PROOF_FIXTURE.clips[index]!))] });
    const capturedSelection = await evalPage<{ generation: number; name: string; size: number; sha256: string }>(session,
      `window.__BMX_QA__?.waitForVisualProofRealMediaSelection?.(${selectionBefore.generation}, ${JSON.stringify(fileName)}, 5000)`, 10_000,
      `retain capture-phase selected File: ${fileName}`);
    await evalPage(session, `window.__BMX_QA__?.waitForVisualProofClip?.('transition', ${JSON.stringify(fileName)}, 30000)`, 35_000);
    await evalPage(session, `new Promise(resolve => setTimeout(resolve, 300))`);
    const metadata = mediaByName.get(fileName)!;
    const warmCadenceAttempts = [
      { warmMs: 900, cadenceMs: 1100, suffix: '' },
      { warmMs: 1600, cadenceMs: 1600, suffix: '-retry' },
      { warmMs: 2400, cadenceMs: 2000, suffix: '-retry2' },
      { warmMs: 3200, cadenceMs: 2600, suffix: '-retry3' }
    ] as const;
    let exercise: VisualProofReport['realMedia']['videoExercise'][number] | null = null;
    let firstPngForSequence: ReturnType<typeof parsePngMetrics> | null = null;
    let lastBlockers: string[] = [];
    for (const attempt of warmCadenceAttempts) {
      if (attempt.suffix) {
        console.log(`[visual-proof] REAL VIDEO ${index + 1}/13: retry motion sample for ${fileName}`);
      }
      await evalPage(
        session,
        `window.__BMX_QA__?.warmVisualProofRealClip?.('transition', ${attempt.warmMs})`,
        Math.max(20_000, attempt.warmMs + 12_000),
        `warm decode motion for ${fileName}${attempt.suffix}`
      );
      const firstTimeline = await evalPage<LiveClipReading>(session, `window.__BMX_QA__?.readVisualProofLiveClip?.()`);
      const selected = firstTimeline;
      const firstScreenshot = `${OUTPUT_DIR}/real-video-${index + 1}-frame-a${attempt.suffix}.png`;
      const firstShot = await capturePng(session, firstScreenshot, '[data-canvas-id="pgm"]');
      const cadence = await evalPage<any>(
        session,
        `window.__BMX_QA__?.sampleVisualProofFrameCadence?.(${attempt.cadenceMs})`,
        8_000,
        `observe motion for ${fileName}${attempt.suffix}`
      );
      const secondTimeline = cadence.after as LiveClipReading;
      const secondScreenshot = `${OUTPUT_DIR}/real-video-${index + 1}-frame-b${attempt.suffix}.png`;
      const secondShot = await capturePng(session, secondScreenshot, '[data-canvas-id="pgm"]');
      const [firstPng, secondPng] = await Promise.all([readFile(firstScreenshot), readFile(secondScreenshot)]).then(([a, b]) => [parsePngMetrics(a), parsePngMetrics(b)] as const);
      const candidateWithoutRelease = {
        fileName, relativePath: metadata.relativePath, sha256: metadata.sha256, size: metadata.size,
        selectedFileSha256: capturedSelection.sha256, selectedFileSize: capturedSelection.size,
        currentSrc: selected.currentSrc, pgmModule: selected.pgmModule, bindingId: selected.bindingId,
        videoWidth: selected.videoWidth, videoHeight: selected.videoHeight,
        durationSeconds: selected.durationSeconds, readyState: secondTimeline.readyState, hasVideo: secondTimeline.hasVideo,
        externalTextureImported: secondTimeline.externalTextureImported, externalTextureBound: secondTimeline.externalTextureBound,
        samplePath: secondTimeline.samplePath, rendererSource: secondTimeline.rendererSource,
        rendererDimensions: secondTimeline.rendererDimensions, rendererFrameId: secondTimeline.rendererFrameId,
        videoSize: secondTimeline.videoSize ?? '',
        firstTimelineSeconds: firstTimeline.transportSeconds, secondTimelineSeconds: secondTimeline.transportSeconds,
        firstMediaTimeSeconds: firstTimeline.mediaTimeSeconds, secondMediaTimeSeconds: secondTimeline.mediaTimeSeconds,
        firstCentralFrameId: firstTimeline.centralFrameId, secondCentralFrameId: secondTimeline.centralFrameId,
        firstScreenshot, secondScreenshot, firstContentHash: firstShot.contentHash, secondContentHash: secondShot.contentHash,
        nonBlackPixelRatio: Math.min(firstShot.nonBlackPixelRatio, secondShot.nonBlackPixelRatio),
        pixelMotionRatio: pixelDifferenceRatio(firstPng, secondPng), sampleCount: cadence.sampleCount,
        p95IntervalMs: cadence.p95IntervalMs, maxIntervalMs: cadence.maxIntervalMs,
        droppedFrames: cadence.droppedFrames, stalledFrames: cadence.stalledFrames,
        frameIntervalsMs: cadence.frameIntervalsMs,
        ...(firstTimeline.residentFrame && secondTimeline.residentFrame ? {
          resident: {before:firstTimeline.residentFrame,after:secondTimeline.residentFrame,
            frames:cadence.residentFrames,durationMs:cadence.durationMs}
        } : {})
      };
      lastBlockers = validateVisualProofRealVideoExercise({
        ...candidateWithoutRelease,
        released: true,
        previousSourceUnbound: true
      });
      if (lastBlockers.length === 0) {
        const release = await evalPage<any>(session, `window.__BMX_QA__?.releaseVisualProofRealClip?.('transition', ${JSON.stringify(selected.currentSrc)})`, 15_000, `release real clip ${fileName}`);
        maxSimultaneousDecoded = Math.max(maxSimultaneousDecoded, 1 + Number(release.decodedCount));
        exercise = {
          ...candidateWithoutRelease,
          released: release.released && release.decodedCount === 0,
          previousSourceUnbound: release.previousSourceUnbound === true
        };
        firstPngForSequence = firstPng;
        break;
      }
    }
    if (!exercise || !firstPngForSequence) {
      throw new Error(`Real-video phase failed before matrix: ${lastBlockers.join('; ')}`);
    }
    realFirstFrames.push(firstPngForSequence);
    videoExercise.push(exercise);
  }
  await evalPage(session, `window.__BMX_QA__?.hideVisualProofRealVideoProgress?.()`);
  const adjacentCrossFileDifferenceRatios = realFirstFrames.slice(1).map((frame, index) => pixelDifferenceRatio(realFirstFrames[index]!, frame));
  if (new Set(videoExercise.map((entry) => entry.currentSrc)).size !== REDLINE_VIDEO_NAMES.length ||
      new Set(videoExercise.map((entry) => entry.firstContentHash)).size < 10 ||
      adjacentCrossFileDifferenceRatios.filter((ratio) => ratio > 0.01).length < 8) {
    throw new Error('Real-video phase failed before matrix: PGM sources or screenshots were reused across files');
  }
  console.log('[visual-proof] REAL MEDIA: all MP4s visibly exercised; centrally pausing before deterministic effect matrix');
  const realPhaseRequestEnd = protocolCapture.requests.length;
  await evalPage(session, `window.__BMX_QA__?.stopTransport?.()`);
  const pausedDiagnostics = await evalPage<any>(session, `window.__BMX_QA__?.getEngine?.().audioEngine.getProofPlaybackDiagnostics()`);
  const matrixAssignments: Record<string, { fileName: string; sha256: string }> = {};
  const manifestControls = [...controls, ...consentControls.filter((control) => !controls.some((base) => base.id === control.id))];
  const manifest = buildVisualProofManifest(manifestControls);
  const evidence: VisualProofEvidence[] = [];
  const captureErrors: string[] = [];
  let timelineSource = 'unavailable';
  let activeMatrixModule: string | null = null;

  for (let index = 0; index < manifest.items.length; index++) {
    const item = manifest.items[index]!;
    console.log(`[visual-proof] item ${index + 1}/${manifest.items.length}: ${item.id}`);
    const position = FIXED_VISUAL_PROOF_TIMELINE_POSITIONS[index % FIXED_VISUAL_PROOF_TIMELINE_POSITIONS.length]!;
    const beforePath = `${OUTPUT_DIR}/${safeName(item.id)}-before.png`;
    const afterPath = `${OUTPUT_DIR}/${safeName(item.id)}-after.png`;
    try {
      if (item.kind !== 'control') {
        const moduleId = item.subjectId.split(':')[0]!;
        if (moduleId !== activeMatrixModule) {
          if (activeMatrixModule) await evalPage(session, `window.__BMX_QA__?.releaseVisualProofRealClip?.(${JSON.stringify(activeMatrixModule)})`, 15_000);
          const binding = await evalPage<any>(session, `window.__BMX_QA__?.attachVisualProofRealClipToModule?.(${JSON.stringify(moduleId)})`, 30_000,
            `serial matrix clip attach: ${moduleId}`);
          const metadata = mediaByName.get(binding.fileName)!;
          matrixAssignments[moduleId] = { fileName: binding.fileName, sha256: metadata.sha256 };
          activeMatrixModule = moduleId;
          maxSimultaneousDecoded = Math.max(maxSimultaneousDecoded,
            await evalPage<number>(session, `window.__BMX_QA__?.realMediaDecodedCount?.()`));
        }
      }
      await evalPage(session, `window.__BMX_QA__?.resetVisualProofUiState?.()`, 15_000);
      await selectLeakControlPage(session, leakControlPages.get(item.subjectId) ?? 'FIELD');
      let currentControls = await discoverControls(session);

      let beforeState: unknown;
      let afterState: unknown;
      let actionOk = true;
      let actionError: string | undefined;
      const isControl = item.kind === 'control';
      if (isControl) {
        if (activeMatrixModule && activeMatrixModule !== 'transition') {
          await evalPage(session, `window.__BMX_QA__?.releaseVisualProofRealClip?.(${JSON.stringify(activeMatrixModule)})`, 15_000);
          activeMatrixModule = null;
        }
        await evalPage(session, `window.__BMX_QA__?.restoreVisualProofRack?.()`, 15_000);
        if (!activeMatrixModule) {
          await evalPage(session, `window.__BMX_QA__?.attachVisualProofRealClipToModule?.('transition')`, 30_000);
          activeMatrixModule = 'transition';
        }
        if (item.controlState === 'audio-consent') {
          const currentSong = currentControls.find((control) => control.fixtureKind === 'audio');
          if (!currentSong) throw new Error('SONG picker unavailable for privacy scenario');
          await assignFixtureFile(session, currentSong, false);
          currentControls = await discoverControls(session);
        }
        const control = currentControls.find((entry) => entry.id === item.subjectId);
        if (!control) throw new Error('discovered control is no longer in the inventory');
        const originalTab = await evalPage<string | null>(session, `(async () => {
          const element = document.querySelector('[data-bmx-proof-runtime-id="${control.id}"]');
          if (element?.getAttribute('role') !== 'tab') return null;
          const tabs = [...(element.closest('[role="tablist"]')?.querySelectorAll('button[role="tab"]') ?? [])];
          const selected = tabs.find(tab => tab.getAttribute('aria-selected') === 'true');
          if (selected === element) {
            const other = tabs.find(tab => tab !== element);
            if (!other) throw new Error('Selected tab has no alternate state to exercise');
            other.click();
            await new Promise(resolve => requestAnimationFrame(resolve));
          }
          return selected?.getAttribute('title') ?? null;
        })()`);
        // Prove workspace selection from another view, including an initially selected tab.
        if (['PERFORM', 'TIMING', 'ARRANGE'].includes(control.label.trim().toUpperCase())) {
          const selected = await evalPage<boolean>(session, `document.querySelector('[data-bmx-proof-runtime-id="${control.id}"]')?.getAttribute('aria-pressed') === 'true'`);
          if (selected) await dispatchVisibleButtonClick(session, control.label.trim().toUpperCase() === 'ARRANGE' ? 'PERFORM' : 'ARRANGE');
        }
        const isPlayControl = control.label.replace(/\s+/g, ' ').trim().toUpperCase() === 'PLAY';
        const uploadedTrackLoadGeneration = control.fixtureKind === 'audio'
          ? await evalPage<number>(session, `window.__BMX_QA__?.snapshot?.().uploadedTrackLoadGeneration ?? -1`)
          : null;
        const timeline = await evalPage<TimelineReading>(session, `window.__BMX_QA__?.setVisualProofTimelinePosition?.(${position})`, 15_000);
        if (!timeline) throw new Error('shared timeline hook is unavailable');
        if (timeline.source !== 'AudioContext.currentTime') throw new Error(`invalid timeline source: ${timeline.source}`);
        timelineSource = timeline.source;
        await evalPage(session, `(() => {
          const element = document.querySelector('[data-bmx-proof-runtime-id="${control.id}"]');
          if (element?.hasAttribute('data-song-section-target') && element.getAttribute('aria-pressed') === 'true') {
            element.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
          }
        })()`);
        // A selected radio-style rack option must start from another option.
        // Keep the before/after assertion strict instead of accepting a no-op.
        const selectionPrecondition = await evalPage<string | null>(session, `(async () => {
          const element = document.querySelector('[data-bmx-proof-runtime-id="${control.id}"]');
          const triggerInterval = element?.closest('[role="group"][aria-label="Global automatic cut trigger interval"]');
          const selectedTrigger = triggerInterval && element?.matches('button[aria-pressed="true"]');
          const selectedCurve = element?.closest('[data-bmx-module-id="speedramp"]') &&
            element.matches('button[aria-pressed="true"]') && element.querySelector('svg');
          const selectedFeel = element?.matches('button.feel-btn[aria-pressed="true"]');
          const selectedPressedOption = selectedTrigger || selectedCurve || selectedFeel;
          const accentLabels = ['LUM', 'RGB', 'OFF'];
          const selectedAccent = element?.closest('[data-bmx-module-id="timesampler"]') &&
            accentLabels.includes(element.textContent?.trim() ?? '');
          if (!selectedPressedOption && !element?.matches('button.rack-btn.is-active')) return null;
          const alternate = [...(element.parentElement?.children ?? [])].find(other =>
            (!selectedAccent || accentLabels.includes(other.textContent?.trim() ?? '')) &&
            other instanceof HTMLButtonElement && (selectedPressedOption
              ? other.matches('[aria-pressed="false"]') : other.matches('.rack-btn:not(.is-active)')) &&
            !other.disabled && other.getBoundingClientRect().width > 0);
          if (!alternate) return null;
          alternate.click();
          await new Promise(resolve => requestAnimationFrame(resolve));
          return alternate.textContent?.trim() || alternate.getAttribute('title') || '';
        })()`);
        beforeState = await elementState(session, control.id);
        const beforeShot = await capturePng(session, beforePath);
        if (control.fixtureKind === 'video' || control.fixtureKind === 'clips') {
          await evalPage(session, `window.__BMX_QA__?.releaseAllVisualProofClips?.()`, 30_000);
          activeMatrixModule = null;
        }
        const action = isPlayControl
          ? await dispatchVisibleButtonClick(session, 'PLAY').then(() => ({ ok: true }))
          : await exerciseControl(session, control);
        actionOk = Boolean(action?.ok);
        actionError = action?.error;
        if (uploadedTrackLoadGeneration !== null && actionOk) {
          const upload = await evalPage<{ uploadedTrackLoadGeneration: number }>(
            session,
            `window.__BMX_QA__?.waitForUploadedTrackLoad?.(${uploadedTrackLoadGeneration}, 10000)`,
            15_000,
            'observe SONG local-only load'
          );
          if (!(upload?.uploadedTrackLoadGeneration > uploadedTrackLoadGeneration)) {
            throw new Error('SONG -> LOCAL ONLY did not load the selected track');
          }
        }
        if (isPlayControl && actionOk) {
          const playback = await evalPage<{ playing: boolean }>(
            session,
            `window.__BMX_QA__?.waitForPlaying?.(10000)`,
            15_000,
            'observe PLAY transport start'
          );
          if (!playback?.playing) throw new Error('PLAY did not start the transport');
        }
        afterState = await elementState(session, control.id);
        const afterShot = await capturePng(session, afterPath);
        const changed = actionOk && JSON.stringify(beforeState) !== JSON.stringify(afterState);
        if (!changed) throw new Error(actionError ?? 'advertised control produced no observable outcome');
        evidence.push({
          itemId: item.id,
          before: beforePath,
          after: afterPath,
          timelinePositionSeconds: position,
          expectedOutcome: control.expectedOutcome,
          beforeState,
          afterState,
          selectionPrecondition,
          changed,
          blackFrame: beforeShot.nonBlackPixelRatio <= 0.01 || afterShot.nonBlackPixelRatio <= 0.01,
          nonBlackPixelRatio: Math.min(beforeShot.nonBlackPixelRatio, afterShot.nonBlackPixelRatio),
          beforeContentHash: beforeShot.contentHash,
          afterContentHash: afterShot.contentHash,
          screenshotContentChanged: beforeShot.contentHash !== afterShot.contentHash,
          timeline: { ...timeline, source: timeline.source }
        });
        if (isPlayControl) {
          await evalPage(session, `window.__BMX_QA__?.stopTransport?.()`, 15_000, 'restore paused transport after PLAY proof');
        }
        if (control.label === 'Quick workflow diagrams, Timing controls, beats and bars') {
          await dispatchVisibleButtonClick(session, 'Back to decks ×');
        }
        if (originalTab) {
          await evalPage(session, `(async () => {
            const tab = [...document.querySelectorAll('button[role="tab"]')].find(tab => tab.getAttribute('title') === ${JSON.stringify(originalTab)});
            if (!tab) throw new Error('Original tab became unavailable');
            tab.click();
            await new Promise(resolve => requestAnimationFrame(resolve));
          })()`);
          currentControls = await discoverControls(session);
        }
        if (control.label.startsWith('Grab ') && control.label.endsWith(' to move to a rack slot')) {
          await evalPage(session, `window.__BMX_QA__?.releaseAllVisualProofClips?.()`, 30_000);
          activeMatrixModule = null;
        }
        if (['PERFORM', 'TIMING', 'ARRANGE'].includes(control.label.trim().toUpperCase())) {
          // The next deterministic baseline needs Perform and a fresh resident binding.
          await dispatchVisibleButtonClick(session, 'PERFORM');
          await evalPage(session, `window.__BMX_QA__?.releaseAllVisualProofClips?.()`, 30_000);
          activeMatrixModule = null;
        }
        if (control.fixtureKind === 'video' || control.fixtureKind === 'clips') {
          await evalPage(session, `window.__BMX_QA__?.releaseAllVisualProofClips?.()`, 30_000);
        }
      } else {
        beforeState = await evalPage(session, `window.__BMX_QA__?.prepareVisualProofBaseline?.(${JSON.stringify(item.id)})`, 15_000);
        const beforeTimeline = await evalPage<TimelineReading>(session, `window.__BMX_QA__?.setVisualProofTimelinePosition?.(${position})`, 15_000);
        if (!beforeTimeline || beforeTimeline.source !== 'AudioContext.currentTime') throw new Error('baseline timeline hook is unavailable');
        const beforeShot = await capturePng(session, beforePath, '[data-canvas-id="pgm"]');
        afterState = await evalPage(session, `window.__BMX_QA__?.applyVisualProofItem?.(${JSON.stringify(item.id)})`, 15_000);
        if (!afterState) throw new Error('module/preset/shader QA action returned no state');
        const timeline = await evalPage<TimelineReading>(session, `window.__BMX_QA__?.setVisualProofTimelinePosition?.(${position})`, 15_000);
        if (!timeline) throw new Error('shared timeline hook is unavailable');
        if (timeline.source !== 'AudioContext.currentTime') throw new Error(`invalid timeline source: ${timeline.source}`);
        timelineSource = timeline.source;
        if (Math.abs(timeline.transportSeconds - position) > 0.075) {
          throw new Error(`timeline missed fixed position ${position}: ${timeline.transportSeconds}`);
        }
        const afterShot = await capturePng(session, afterPath, '[data-canvas-id="pgm"]');
        const changed = JSON.stringify(beforeState) !== JSON.stringify(afterState);
        const beforeConfig = beforeState as { moduleId?: string; fixtureClipName?: string; currentSrc?: string; bypassed?: boolean; params?: Record<string, number> };
        const afterConfig = afterState as { moduleId?: string; fixtureClipName?: string; currentSrc?: string; bypassed?: boolean; params?: Record<string, number> };
        if (
          beforeConfig.moduleId !== afterConfig.moduleId ||
          beforeConfig.fixtureClipName !== afterConfig.fixtureClipName ||
          beforeConfig.fixtureClipName !== timeline.fixtureClipName ||
          beforeTimeline.requestedSeconds !== timeline.requestedSeconds
        ) throw new Error('module, fixture, or timeline changed across proof comparison');
        const intendedParameterDelta = Object.fromEntries(
          Object.keys(afterConfig.params ?? {}).flatMap((key) => {
            const before = beforeConfig.params?.[key];
            const after = afterConfig.params?.[key];
            return before !== undefined && after !== undefined && before !== after
              ? [[key, { before, after }]] : [];
          })
        );
        if (Object.keys(intendedParameterDelta).length < 1) throw new Error('proof action produced no intended parameter delta');
        const live = await captureLiveEffectComparison(session, item.id, `${OUTPUT_DIR}/live/${safeName(item.id)}`);
        for (const [passIndex, expected] of [beforeConfig, afterConfig].entries()) {
          const actual = live.configurations[passIndex];
          if (actual?.moduleId !== expected.moduleId || actual.currentSrc !== expected.currentSrc ||
              JSON.stringify(actual.params) !== JSON.stringify(expected.params)) {
            throw new Error(`Live ${passIndex === 0 ? 'dry' : 'wet'} configuration differs from fixed proof`);
          }
        }
        const verifiedLive = await verifyLiveEffectPasses(live.passes, afterConfig.moduleId!, process.cwd(), OUTPUT_DIR);
        if (!verifiedLive.passed) throw new Error(`Live effect failed: ${verifiedLive.blockers.join('; ')}`);
        evidence.push({
          itemId: item.id,
          before: beforePath,
          after: afterPath,
          timelinePositionSeconds: position,
          expectedOutcome: `${item.label} changes its configuration at the fixed position and renders its effect during actual PLAY`,
          beforeState,
          afterState,
          changed,
          blackFrame: beforeShot.nonBlackPixelRatio <= 0.01 || afterShot.nonBlackPixelRatio <= 0.01,
          nonBlackPixelRatio: Math.min(beforeShot.nonBlackPixelRatio, afterShot.nonBlackPixelRatio),
          beforeContentHash: beforeShot.contentHash,
          afterContentHash: afterShot.contentHash,
          screenshotContentChanged: beforeShot.contentHash !== afterShot.contentHash,
          liveEffect: { passes: live.passes, changedPairs: verifiedLive.images.filter(image => image.difference > 0.001).length },
          timeline: { ...timeline, source: timeline.source },
          configuration: {
            moduleId: afterConfig.moduleId!,
            fixtureClipName: afterConfig.fixtureClipName!,
            beforeBypassed: beforeConfig.bypassed === true,
            afterBypassed: afterConfig.bypassed === true,
            beforeParams: beforeConfig.params ?? {},
            afterParams: afterConfig.params ?? {},
            intendedParameterDelta,
            clipSha256: mediaByName.get(afterConfig.fixtureClipName!)?.sha256 ?? '',
            currentSrc: afterConfig.currentSrc ?? ''
          }
        });
      }
    } catch (error) {
      await evalPage(session, `window.__BMX_QA__?.releaseAllVisualProofClips?.()`, 30_000).catch(() => null);
      throw new Error(`Effect matrix failed fast at ${item.id}: ${String(error)}`);
    }
  }

  if (activeMatrixModule) await evalPage(session, `window.__BMX_QA__?.releaseVisualProofRealClip?.(${JSON.stringify(activeMatrixModule)})`, 15_000);

  const cdpVersion = await session.send('Browser.getVersion') as {
    product?: string; revision?: string; userAgent?: string;
  };
  const commandLine = await session.send('Browser.getBrowserCommandLine') as { arguments?: string[] };
  const actualViewport = await evalPage<{ width: number; height: number; deviceScaleFactor: number }>(session,
    `({ width: innerWidth, height: innerHeight, deviceScaleFactor: devicePixelRatio })`);
  if (JSON.stringify(actualViewport) !== JSON.stringify(FIXED_VISUAL_PROOF_VIEWPORT)) {
    captureErrors.push(`actual viewport mismatch: ${JSON.stringify(actualViewport)}`);
  }
  const errors = await evalPage<{ consoleErrors: string[]; uncaughtErrors: string[]; gpuErrors: string[] }>(
    session,
    `({
      consoleErrors: window.__BMX_PROOF_CONSOLE_ERRORS__ || [],
      uncaughtErrors: window.__BMX_PROOF_UNCAUGHT_ERRORS__ || [],
      gpuErrors: window.__BMX_PROOF_GPU_ERRORS__ || []
    })`
  );
  const gpu = await evalPage<VisualProofReport['environment']['gpu']>(
    session,
    'window.__BMX_PROOF_GPU_PROVENANCE__',
    10_000,
    'WebGPU adapter/device provenance'
  );
  if (!gpu) captureErrors.push('WebGPU adapter/device provenance was not captured from navigator.gpu.requestAdapter');

  const [sourceDigest, buildDigest, sourceCommit, dirtyStatus, lockBytes, previewIdentity] = await Promise.all([
    computeVisualProofSourceDigest(),
    computeVisualProofBuildDigest(),
    gitText('rev-parse', 'HEAD'),
    gitText('status', '--porcelain', '--untracked-files=normal'),
    readFile('bun.lock'),
    readProductionPreviewIdentity(new URL(QA_URL).origin)
  ]);
  const capturedAt = new Date().toISOString();
  const contentAssets = videoExercise.map((clip) => ({ name: clip.fileName, sha256: clip.sha256, size: clip.size }));
  const primarySamples = await Promise.all(videoExercise.map(async (clip) => ({
    assetName: clip.fileName,
    assetSha256: clip.sha256,
    observedSource: clip.currentSrc,
    rendererSource: clip.rendererSource ?? '',
    sourceBackend: clip.resident ? 'resident-frame-bank' as const : 'html-video' as const,
    frameProducer: clip.resident ? 'ResidentFrameBank.ownedTexture' as const : 'HTMLVideoElement.copyExternalImageToTexture' as const,
    sourceFrameId: clip.resident?.after.sourceFrameId ?? clip.rendererFrameId ?? 0,
    sourceTimestampSeconds: clip.secondMediaTimeSeconds,
    outputFrameSha256: sha256(await readFile(clip.secondScreenshot)),
    width: clip.videoWidth,
    height: clip.videoHeight
  })));
  const detectedBpm = Number(audioSnapshot?.bpm ?? 0);
  const mediaAdvanced = videoExercise.every((clip) => clip.secondMediaTimeSeconds !== clip.firstMediaTimeSeconds);
  const contentIntegrityPassed = primarySamples.length === videoExercise.length && primarySamples.every((sample) =>
    sample.rendererSource === sample.observedSource && sample.sourceFrameId > 0 && /^[0-9a-f]{64}$/.test(sample.outputFrameSha256));
  const proofEnv = resolveProofEnvironment({samplePath:videoExercise.every(clip=>clip.resident) ? 'resident-frame-bank' : 'external-texture'});
  const artifactProvenance = createArtifactProvenance({
    captureId: crypto.randomUUID(),
    capturedAt,
    source: { commit: sourceCommit, digest: sourceDigest, workingTreeDirty: dirtyStatus.length > 0 },
      build: { id: buildDigest, digest: buildDigest, profile: 'production' },
      server: {
        kind: 'vite-production-preview',
        origin: new URL(QA_URL).origin,
        buildDigest,
        ...previewIdentity
      },
    dependencyLock: { path: 'bun.lock', sha256: sha256(lockBytes) },
    environment: {
      shellKind: proofEnv.shellKind,
      sourceBackend: proofEnv.sourceBackend,
      frameProducer: proofEnv.frameProducer,
      releaseEvidence: proofEnv.releaseEvidence,
      webgpuAvailable: gpu?.deviceCreated === true,
      runtime: {
        name: cdpVersion.product?.split('/')[0] ?? '',
        version: cdpVersion.product?.split('/')[1] ?? '',
        userAgent: cdpVersion.userAgent ?? ''
      },
      device: {
        operatingSystem: process.platform,
        architecture: process.arch,
        model: [gpu?.vendor, gpu?.device].filter(Boolean).join(' ') || 'unknown',
        gpuIdentity: [gpu?.vendor, gpu?.architecture, gpu?.device, gpu?.description].filter(Boolean).join(' ')
      }
    },
    capabilities: {
      webgpu: status(gpu?.deviceCreated === true),
      mediaAdvance: status(mediaAdvanced),
      bpmMatch: status(Math.abs(detectedBpm - REDLINE_EXPECTED_BPM) <= 0.01),
      primarySamples: status(primarySamples.length === videoExercise.length),
      contentIntegrity: status(contentIntegrityPassed)
    },
    contentIntegrity: {
      algorithm: 'sha256',
      requiredPrimarySampleCount: videoExercise.length,
      assets: contentAssets,
      primarySamples
    }
  });

  const report: VisualProofReport = {
    schemaVersion: 2,
    manifest,
    environment: {
      browserName: cdpVersion.product?.split('/')[0] ?? 'unknown',
      browserVersion: cdpVersion.product?.split('/')[1] ?? 'unknown',
      headless: false,
      fixture: FIXED_VISUAL_PROOF_FIXTURE,
      viewport: FIXED_VISUAL_PROOF_VIEWPORT,
      timelineSource,
      timelinePositionsSeconds: FIXED_VISUAL_PROOF_TIMELINE_POSITIONS,
      cdpProduct: cdpVersion.product ?? '',
      cdpUserAgent: cdpVersion.userAgent ?? '',
      browserCommandLine: commandLine.arguments ?? [],
      gpu: gpu ?? {
        api: 'WebGPU', provenanceSource: 'navigator.gpu.requestAdapter', adapterInfoAvailable: false,
        vendor: '', architecture: '', device: '', description: '', isFallbackAdapter: null,
        deviceCreated: false, deviceLabel: '', deviceFeatures: [], softwareRenderer: false
      }
    },
    humanObservationAttestation: {
      observed: process.env.PHYSICAL_BROWSER_OBSERVED === '1',
      lagObserved: process.env.PHYSICAL_BROWSER_LAG_OBSERVED !== '0',
      operator: process.env.PHYSICAL_BROWSER_OPERATOR?.trim() ?? '',
      statement: 'Human-observed headed browser; this attestation is not machine-verifiable.'
    },
    provenance: {
      ...artifactProvenance,
      catalogDigest: digestJson(manifest.items.filter((item) => item.kind !== 'control')),
      controlInventoryDigest: digestJson(manifest.items.filter((item) => item.kind === 'control')),
      fixtureFiles: mediaMetadata
    },
    realMedia: {
      selectedVia: 'CLIP',
      assignedVia: 'serial QA target helper from one selected File object',
      videoExercise,
      audioExercise: {
        fileName: REDLINE_AUDIO_NAME,
        relativePath: mediaByName.get(REDLINE_AUDIO_NAME)!.relativePath,
        sha256: mediaByName.get(REDLINE_AUDIO_NAME)!.sha256,
        size: mediaByName.get(REDLINE_AUDIO_NAME)!.size,
        loadedVia: 'SONG -> LOCAL ONLY', volume: audioPlayback.after.volume,
        observationDurationMs: audioPlayback.observationDurationMs,
        contextStateBefore: audioPlayback.before.contextState, contextStateAfter: audioPlayback.after.contextState,
        contextTimeBefore: audioPlayback.before.contextCurrentTime, contextTimeAfter: audioPlayback.after.contextCurrentTime,
        mediaTimeBefore: audioPlayback.before.mediaCurrentTime, mediaTimeAfter: audioPlayback.after.mediaCurrentTime,
        sourceKind: audioPlayback.after.sourceKind,
        sourcePlaying: audioPlayback.after.playing,
        tempoRate: audioPlayback.after.tempoRate,
        pitchSemitones: audioPlayback.after.pitchSemitones,
        transportTimeBefore: audioPlayback.transportTimeBefore,
        transportTimeAfter: audioPlayback.transportTimeAfter,
        rmsPeak: audioPlayback.rmsPeak, amplitudePeak: audioPlayback.amplitudePeak,
        currentSrc: audioPlayback.after.currentSrc, mediaPaused: audioPlayback.after.mediaPaused,
        mediaMuted: audioPlayback.after.mediaMuted,
        expectedBpm: REDLINE_EXPECTED_BPM,
        detectedBpm
      },
      assignments: matrixAssignments,
      noNetwork: {
        requests: protocolCapture.requests.slice(realPhaseRequestStart, realPhaseRequestEnd),
        externalRequests: externalProofNetworkRequests(
          protocolCapture.requests.slice(realPhaseRequestStart, realPhaseRequestEnd), new URL(QA_URL).origin),
        requestRange: { start: realPhaseRequestStart, end: realPhaseRequestEnd }
      },
      pausedBeforeEffectMatrix: pausedDiagnostics?.playing === false && pausedDiagnostics?.mediaPaused === true,
      maxSimultaneousDecoded,
      adjacentCrossFileDifferenceRatios
    },
    evidence,
    consoleErrors: [...(errors?.consoleErrors ?? []), ...protocolCapture.logs],
    uncaughtErrors: [...(errors?.uncaughtErrors ?? []), ...protocolCapture.exceptions],
    networkRequests: protocolCapture.requests,
    gpuErrors: errors?.gpuErrors ?? [],
    captureErrors
  };

  await Bun.write(REPORT_PATH, JSON.stringify(report, null, 2));
  await publishVisualProofReportPath(REPORT_PATH);
  const result = evaluateVisualProofReport(report);
  console.log(JSON.stringify({ report: REPORT_PATH, evidence: evidence.length, ...result }, null, 2));
  session.close();
  if (!result.passed) throw new Error(`Physical-browser capture completed with ${result.blockers.length} blocker(s)`);
});
