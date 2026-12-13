/** Minimal Chrome DevTools Protocol client for acceptance scripts. */
import { accessSync, constants, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CDP_TIMEOUT_MS = Number(process.env.CDP_TIMEOUT_MS ?? 20_000);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function isExecutable(path: string) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    // CI/cloud agent images ship Chromium here via PLAYWRIGHT_BROWSERS_PATH
    process.env.PLAYWRIGHT_BROWSERS_PATH
      ? `${process.env.PLAYWRIGHT_BROWSERS_PATH}/chromium`
      : undefined,
    '/opt/pw-browsers/chromium',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA
      ? `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`
      : undefined
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  throw new Error('No Chrome/Chromium binary found. Install Chrome or set CHROME_PATH.');
}

export class CdpSession {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private eventListeners = new Map<string, Array<(params: unknown) => void>>();

  constructor(private ws: WebSocket) {
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
      };
      if (!message.id) {
        const event = message as unknown as { method?: string; params?: unknown };
        if (event.method) for (const listener of this.eventListeners.get(event.method) ?? []) listener(event.params);
        return;
      }
      const entry = this.pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(message.id);
      if (message.error) {
        entry.reject(new Error(message.error.message ?? 'CDP error'));
      } else {
        entry.resolve(message.result);
      }
    });
    ws.addEventListener('close', () => {
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP websocket closed'));
      }
      this.pending.clear();
    });
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = DEFAULT_CDP_TIMEOUT_MS) {
    const id = this.nextId++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }

  on(method: string, listener: (params: unknown) => void) {
    const listeners = this.eventListeners.get(method) ?? [];
    listeners.push(listener);
    this.eventListeners.set(method, listeners);
  }
}

export async function connectCdp(debugPort: number, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`, {
        signal: AbortSignal.timeout(2_000)
      });
      const targets = (await res.json()) as Array<{
        type?: string;
        webSocketDebuggerUrl?: string;
      }>;
      const target =
        targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) ??
        targets.find((t) => t.webSocketDebuggerUrl) ??
        targets[0];
      if (target?.webSocketDebuggerUrl) {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('CDP websocket open timeout')), 5_000);
          ws.addEventListener('open', () => {
            clearTimeout(timer);
            resolve();
          });
          ws.addEventListener('error', () => {
            clearTimeout(timer);
            reject(new Error('CDP websocket failed'));
          });
        });
        return new CdpSession(ws);
      }
    } catch {
      /* Chrome may still be booting */
    }
    await Bun.sleep(150);
  }
  throw new Error(`Timed out connecting to Chrome CDP on port ${debugPort}`);
}

export async function waitForDevServer(url: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return;
    } catch {
      /* still starting */
    }
    await Bun.sleep(100);
  }
  throw new Error(`Timed out waiting for dev server at ${url}`);
}

export async function evalPage<T>(
  session: CdpSession,
  expression: string,
  timeoutMs = DEFAULT_CDP_TIMEOUT_MS,
  label = expression.replace(/\s+/g, ' ').trim().slice(0, 160),
  options?: { userGesture?: boolean }
): Promise<T | null> {
  try {
    const result = (await session.send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: true,
        ...(options?.userGesture ? { userGesture: true } : {})
      },
      timeoutMs
    )) as {
      result?: { value?: T; description?: string };
      exceptionDetails?: {
        text?: string;
        exception?: { description?: string; value?: unknown };
      };
    };
    if (result.exceptionDetails) {
      const exception = result.exceptionDetails.exception;
      const detail = exception?.description
        ?? (exception?.value === undefined ? undefined : String(exception.value))
        ?? result.exceptionDetails.text
        ?? 'Runtime.evaluate threw an unknown exception';
      throw new Error(detail);
    }
    return result.result?.value ?? null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`CDP evaluation "${label || '<empty expression>'}" failed: ${message}`);
  }
}

export async function screenshotPng(session: CdpSession, path: string) {
  const result = (await session.send('Page.captureScreenshot', {
    format: 'png'
  })) as { data?: string };
  if (!result.data) throw new Error('Screenshot failed');
  await Bun.write(path, Buffer.from(result.data, 'base64'));
}

export function pickDebugPort(base = 9600, span = 400) {
  return base + Math.floor(Math.random() * span);
}

export function chromeLaunchArgs(
  chrome: string,
  debugPort: number,
  userDataDir: string,
  headed = process.env.HEADLESS !== '1',
  allowAutoplayBypass =
    process.env.QA_AUTOPLAY_BYPASS === '1' ||
    (!headed && process.env.QA_AUTOPLAY_BYPASS !== '0'),
  platform: NodeJS.Platform = process.platform
) {
  // The cloud smoke test has a virtual X display and no physical GPU. Keep
  // this opt-in separate from native desktop runs and from proof capture.
  const ciWindow = headed && platform === 'linux' && process.env.BMX_CI_SWIFTSHADER === '1';
  const nativeWindows = platform === 'win32' && process.env.QA_NATIVE_GPU === '1';
  const software = ciWindow || (!headed && !nativeWindows);
  return [
    chrome,
    ...(headed ? [] : ['--headless=new']),
    ...(!headed && nativeWindows ? [
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding'
    ] : []),
    ...(ciWindow ? ['--ozone-platform=x11'] : []),
    ...(software ? [
      '--enable-unsafe-swiftshader',
      '--enable-unsafe-webgpu',
      '--use-gl=angle',
      // Dawn's swap textures need the Vulkan compositor on Linux. Under
      // X11 use ANGLE's software path without a native Vulkan surface.
      ...(platform === 'linux' ? [
        '--enable-features=Vulkan',
        ciWindow ? '--use-angle=swiftshader' : '--use-angle=vulkan',
        '--use-vulkan=swiftshader',
        '--use-webgpu-adapter=swiftshader',
        '--disable-vulkan-surface'
      ] : ['--use-angle=swiftshader'])
    ] : []),
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-extensions',
    '--no-first-run',
    // Browser.getBrowserCommandLine intentionally refuses provenance unless
    // Chrome was launched as an automation session. This does not make the
    // browser headless or select a GPU backend.
    '--enable-automation',
    // Window occlusion can suspend rAF before startup reaches the QA hook.
    ...(headed && (platform === 'win32' || ciWindow) ? [
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding'
    ] : []),
    ...(headed && platform === 'win32' ? ['--disable-features=CalculateNativeWinOcclusion'] : []),
    ...(allowAutoplayBypass ? ['--autoplay-policy=no-user-gesture-required'] : []),
    // default window was 774x441, which cropped every module preview out of the
    // screenshot artifact — a "proof" PNG that could not show a rendered frame
    ciWindow ? '--window-size=1180,880' : '--window-size=1680,1050',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ];
}

/** Click a visible labeled button through CDP input so browser gesture policy is genuinely exercised. */
export async function dispatchVisibleButtonClick(session: CdpSession, label: string) {
  const rect = await evalPage<{ x: number; y: number }>(session, `(() => {
    const target = ${JSON.stringify(label.trim().toUpperCase())};
    const button = [...document.querySelectorAll('button')].find((candidate) => {
      const text = (candidate.textContent || '').replace(/\\s+/g, ' ').trim().toUpperCase();
      const bounds = candidate.getBoundingClientRect();
      return text === target && !candidate.disabled && bounds.width > 0 && bounds.height > 0;
    });
    if (!button) return null;
    const bounds = button.getBoundingClientRect();
    return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  })()`, 10_000, `locate visible ${label} button`);
  if (!rect) throw new Error(`Visible ${label} button is unavailable`);
  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1
  });
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1
  });
}

export function spawnChrome(
  debugPort: number,
  userDataDir: string,
  headed = process.env.HEADLESS !== '1'
) {
  const chrome = chromePath();
  const args = chromeLaunchArgs(chrome, debugPort, userDataDir, headed);
  return Bun.spawn(args, { stdout: 'ignore', stderr: 'pipe' });
}

export async function dispatchUserGesture(session: CdpSession) {
  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: 120,
    y: 120,
    button: 'left',
    clickCount: 1
  });
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 120,
    y: 120,
    button: 'left',
    clickCount: 1
  });
}

export async function ensureTransportPlaying(session: CdpSession) {
  await dispatchUserGesture(session);
  for (let attempt = 0; attempt < 3; attempt++) {
    await dispatchUserGesture(session);
    await evalPage(session, 'window.__BMX_QA__?.startTransport?.()', 25_000);
    const playing = await evalPage<boolean>(
      session,
      'window.__BMX_QA__?.snapshot?.()?.playing',
      10_000,
    );
    if (playing) return;
    await Bun.sleep(500);
  }
  await evalPage(session, 'window.__BMX_QA__?.waitForPlaying?.(15000)', 20_000);
}

/** Match `+page.svelte` ?qaAutoplay boot before CDP starts transport. */
export async function waitForQaSongAndRhythm(session: CdpSession, timeoutMs = 90_000) {
  const budget = timeoutMs + 5_000;
  await evalPage(session, `window.__BMX_QA__?.waitForSongReady?.(${timeoutMs})`, budget);
  await evalPage(session, `window.__BMX_QA__?.waitForRhythmReady?.(${timeoutMs})`, budget);
}

/** Load through the same Arrange controls a sequencer user has on screen. */
export async function waitForArmedClips(session: CdpSession, clipWaitMs: number) {
  await evalPage(
    session,
    'window.__BMX_QA__?.waitForSequencerArmed?.(90000)',
    95_000,
    'wait for qaSequencerArm autoload'
  );
  await evalPage(
    session,
    `window.__BMX_QA__?.waitForClips?.(4, ${clipWaitMs})`,
    clipWaitMs + 10_000
  );
  await waitForQaSongAndRhythm(session);
  if (process.env.BMX_CI_SWIFTSHADER === '1') {
    // Keep Program visible in Arrange while the software renderer handles
    // playback. Perform would also draw twelve independent preview effects.
    await dispatchVisibleButtonClick(session, 'ARRANGE');
    const visible = await evalPage(session, `new Promise(resolve => {
      const check = () => document.querySelector('.arrange-workspace')?.clientHeight
        ? resolve(true) : requestAnimationFrame(check);
      check();
    })`, 30_000, 'open Arrange');
    if (!visible) throw new Error('Arrange did not open');
  }
}

export async function navigateAndReady(
  session: CdpSession,
  url: string,
  readyExpr = 'document.documentElement?.dataset.bmxQa === "1"',
  timeoutMs = process.env.BMX_CI_SWIFTSHADER === '1' ? 90_000 : 30_000
) {
  const startedAt = Date.now();
  console.log(`[cdp] navigating to ${url}`);
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  // --window-size is ignored under --headless=new, so screenshots came back at
  // 774x441 with every module preview cropped out. Override device metrics so
  // the artifact actually contains the rack.
  await session.send('Emulation.setDeviceMetricsOverride', {
    width: Number(process.env.QA_VIEWPORT_W ?? 1680),
    height: Number(process.env.QA_VIEWPORT_H ?? 1050),
    deviceScaleFactor: 1,
    mobile: false
  });
  await session.send('Page.navigate', { url }, 30_000);
  if(process.env.HEADLESS!=='1')await session.send('Page.bringToFront');

  const deadline = Date.now() + timeoutMs;
  let stalledProbes = 0;
  while (Date.now() < deadline) {
    const remainingMs = deadline - Date.now();
    try {
      const ready = await evalPage<boolean>(
        session,
        readyExpr,
        Math.min(8_000, Math.max(1, remainingMs)),
        'page readiness marker'
      );
      if (ready) {
        console.log(`[cdp] page ready after ${Date.now() - startedAt}ms (${stalledProbes} stalled probe(s))`);
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('CDP timeout: Runtime.evaluate')) throw error;
      stalledProbes++;
      console.log(
        `[cdp] readiness probe ${stalledProbes} stalled while the page main thread was busy; ` +
        `${Math.max(0, deadline - Date.now())}ms remain`
      );
    }
    await Bun.sleep(250);
  }
  throw new Error(
    `Timed out waiting for page ready: ${url} ` +
    `(overall ${timeoutMs}ms deadline; ${stalledProbes} stalled readiness probe(s))`
  );
}

export async function withChrome<T>(
  label: string,
  portBase: number,
  fn: (session: CdpSession) => Promise<T>
): Promise<T> {
  const port = pickDebugPort(portBase);
  const profilesRoot = browserProfilesRoot();
  mkdirSync(profilesRoot, { recursive: true });
  const userDataDir = resolve(profilesRoot, `${label}-${Date.now()}-${port}`);
  console.log(`[${label}] Chrome debug port ${port}`);
  console.log(`[${label}] Chrome profile ${userDataDir}`);
  const proc = spawnChrome(port, userDataDir);
  // Consume continuously: an unread pipe can block Chrome once its buffer is
  // full, and discarding it hides the GPU-process reason behind InstanceDropped.
  let chromeStderr='';
  const decoder=new TextDecoder();
  const stderrAbort=new AbortController();
  const stderrDrain=proc.stderr.pipeTo(new WritableStream<Uint8Array>({
    write(chunk){chromeStderr=(chromeStderr+decoder.decode(chunk,{stream:true})).slice(-12000);}
  }),{signal:stderrAbort.signal}).catch(()=>{});
  try {
    await Bun.sleep(500);
    const session = await connectCdp(port);
    session.on('Runtime.consoleAPICalled', (event) => {
      const message = event as { type?: string; args?: Array<{ value?: unknown; description?: string }> };
      if (!['error', 'warning'].includes(message.type ?? '') ||
          !String(message.args?.[0]?.value).startsWith('[webgpu]')) return;
      console.error(`[${label}] WebGPU:`, message.args?.map(arg => arg.value ?? arg.description));
    });
    await session.send('Runtime.enable');
    try {
      return await fn(session);
    } catch (error) {
      try {
        console.error(`[${label}] startup diagnostics`, await evalPage(session, `(() => {
          const state = window.__BMX_QA__?.snapshot?.();
          return { splash: document.querySelector('.splash')?.textContent,
            webgpu: state?.webgpu, clipsLoaded: state?.clipsLoaded,
            sequencerArmed: state?.sequencerArmed, playing: state?.playing };
        })()`, 5_000, 'startup failure diagnostics'));
      } catch { /* Preserve the original failure if the browser also stopped responding. */ }
      throw error;
    }
  } catch (error) {
    if(chromeStderr)console.error(`[${label}] Chrome stderr tail`,chromeStderr);
    throw error;
  } finally {
    // SIGKILL on a Linux browser can leave an orphaned GPU process
    // holding the stderr pipe. Let Chrome close its own children first.
    const graceful = process.platform === 'linux';
    const deadline = graceful ? setTimeout(() => proc.kill(9), 5_000) : undefined;
    try {
      proc.kill(graceful ? 15 : 9);
      await proc.exited;
    } finally {
      clearTimeout(deadline);
      stderrAbort.abort();
      await stderrDrain;
    }
  }
}

export function browserProfilesRoot() {
  // Vite watches the svelte/ project root. Chrome writes hundreds of profile
  // files while a proof is running, so profiles must live at the repository
  // artifact root rather than under svelte/.artifacts.
  return resolve(REPO_ROOT, '.artifacts/browser-profiles');
}

export function cleanupStaleTestChrome() {
  // Exact spawned PIDs are terminated by withChrome; broad process killing is forbidden.
}
