import { describe, expect, it, vi } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  browserProfilesRoot,
  chromeLaunchArgs,
  dispatchVisibleButtonClick,
  evalPage,
  navigateAndReady,
  waitForArmedClips,
  type CdpSession
} from '../../../scripts/cdp';

const svelteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('CDP browser isolation', () => {
  it('allows Windows headless GPU testing without forcing a software adapter',()=>{
    vi.stubEnv('QA_NATIVE_GPU','1');
    try{
      const flags=chromeLaunchArgs('chrome',9222,'profile',false,false,'win32');
      expect(flags).toContain('--headless=new');
      expect(flags.join(' ')).not.toContain('swiftshader');
      expect(chromeLaunchArgs('chrome',9222,'profile',false,false,'linux')).toContain('--use-webgpu-adapter=swiftshader');
    }finally{vi.unstubAllEnvs();}
  });

  it('keeps Chrome profiles repo-local and outside Vite\'s watched root', () => {
    expect(browserProfilesRoot()).toBe(resolve(svelteRoot, '../.artifacts/browser-profiles'));
    expect(browserProfilesRoot().startsWith(`${svelteRoot}/`)).toBe(false);
    expect(browserProfilesRoot()).not.toContain('/tmp/');
  });

  it('disables extensions and background network work for proof profiles', () => {
    const userDataDir = resolve(svelteRoot, '../.artifacts/browser-profiles/proof');
    const args = chromeLaunchArgs('/Applications/Google Chrome', 10036, userDataDir, true);

    expect(args).toContain('--disable-background-networking');
    expect(args).toContain('--disable-extensions');
    expect(args).toContain('--no-first-run');
    expect(args).toContain('--enable-automation');
    expect(args).toContain(`--remote-debugging-port=10036`);
    expect(args).toContain(`--user-data-dir=${userDataDir}`);
    expect(args).not.toContain('--headless=new');
    expect(args).not.toContain('--enable-unsafe-swiftshader');
    expect(args).not.toContain('--enable-unsafe-webgpu');
    expect(args).not.toContain('--use-angle=swiftshader');
    expect(args).not.toContain('--use-gl=angle');
    expect(args).not.toContain('--autoplay-policy=no-user-gesture-required');
  });

  it('keeps autoplay bypass diagnostic-only and opt-in', () => {
    const args = chromeLaunchArgs('/Applications/Google Chrome', 10036, '/repo/.artifacts/browser-profiles/proof', true, true);
    expect(args).toContain('--autoplay-policy=no-user-gesture-required');
  });

  it('keeps headed Windows automation rendering when its window is occluded', () => {
    const args = chromeLaunchArgs('/chrome', 10036, '/proof', true, false, 'win32');
    expect(args).toContain('--disable-backgrounding-occluded-windows');
    expect(args).toContain('--disable-renderer-backgrounding');
    expect(args).toContain('--disable-features=CalculateNativeWinOcclusion');
    expect(args).not.toContain('--headless=new');
    const headless = chromeLaunchArgs('/chrome', 10036, '/proof', false, false, 'win32');
    expect(headless).not.toContain('--disable-features=CalculateNativeWinOcclusion');
  });

  it('clicks PLAY through trusted CDP mouse input at the visible button coordinates', async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const session = {
      send: (method: string, params: Record<string, unknown> = {}) => {
        calls.push({ method, params });
        if (method === 'Runtime.evaluate') return Promise.resolve({ result: { value: { x: 50, y: 75 } } });
        return Promise.resolve({});
      }
    } as unknown as CdpSession;

    await dispatchVisibleButtonClick(session, 'PLAY');

    expect(calls.slice(1).map(({ method }) => method)).toEqual([
      'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent'
    ]);
    expect(calls[1]?.params).toMatchObject({ type: 'mousePressed', x: 50, y: 75, button: 'left' });
    expect(calls[2]?.params).toMatchObject({ type: 'mouseReleased', x: 50, y: 75, button: 'left' });
  });

  it('enables CDP command-line provenance without changing the headed native-GPU contract', () => {
    const args = chromeLaunchArgs('/Applications/Google Chrome', 10036, '/repo/.artifacts/browser-profiles/proof', true);

    expect(args).toContain('--enable-automation');
    expect(args.some((arg) => arg.includes('--headless'))).toBe(false);
    expect(args.some((arg) => /swiftshader|llvmpipe|disable-gpu|use-angle|use-gl/i.test(arg))).toBe(false);
  });

  it('uses X11 and software Vulkan only for the Linux CI smoke window', () => {
    const argsFor = (platform: NodeJS.Platform) =>
      chromeLaunchArgs('/chrome', 10036, '/test-profile', true, false, platform);
    const softwareFlags = /swiftshader|use-angle|use-gl|ozone-platform|unsafe-webgpu/;
    expect(argsFor('linux').some(arg => softwareFlags.test(arg))).toBe(false);

    vi.stubEnv('BMX_CI_SWIFTSHADER', '1');
    try {
      const linux = argsFor('linux');
      expect(linux).toEqual(expect.arrayContaining([
        '--ozone-platform=x11', '--use-gl=angle', '--enable-features=Vulkan',
        '--use-vulkan=swiftshader', '--use-webgpu-adapter=swiftshader',
        '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
        '--window-size=1180,880'
      ]));
      expect(linux.some(arg => arg.startsWith('--headless'))).toBe(false);
      expect(linux).not.toContain('--autoplay-policy=no-user-gesture-required');
      expect(argsFor('win32').some(arg => softwareFlags.test(arg))).toBe(false);
      expect(argsFor('darwin').some(arg => softwareFlags.test(arg))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('opens Arrange only after the arm, media and song gates on software CI', async () => {
    const events: string[] = [];
    const session = {
      async send(method: string, args: { expression?: string; type?: string }) {
        if (method === 'Input.dispatchMouseEvent') {
          events.push(args.type!);
          return {};
        }
        const expr = args.expression ?? '';
        const action = /waitFor\w+|ARRANGE|arrange-workspace/.exec(expr)?.[0] ?? 'unknown';
        events.push(action);
        const value = action === 'ARRANGE' ? { x: 300, y: 25 } : true;
        return { result: { value } };
      }
    } as unknown as CdpSession;
    const ready = ['waitForSequencerArmed', 'waitForClips', 'waitForSongReady', 'waitForRhythmReady'];
    await waitForArmedClips(session, 45_000);
    expect(events).toEqual(ready);
    vi.stubEnv('BMX_CI_SWIFTSHADER', '1');
    try {
      events.length = 0;
      await waitForArmedClips(session, 180_000);
      expect(events).toEqual([...ready, 'ARRANGE', 'mousePressed', 'mouseReleased', 'arrange-workspace']);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('keeps the explicit Windows headless software fallback', () => {
    const args = chromeLaunchArgs('/Applications/Google Chrome', 10036, '/repo/.artifacts/browser-profiles/test', false, true, 'win32');

    expect(args).toContain('--headless=new');
    expect(args).toContain('--enable-unsafe-swiftshader');
    expect(args).toContain('--use-angle=swiftshader');
  });

  it('keeps Linux headless compositing and WebGPU on the same SwiftShader Vulkan backend',()=>{
    const args=chromeLaunchArgs('/chrome',10036,'/tmp/test-profile',false,true,'linux');
    expect(args).toContain('--use-angle=vulkan');
    expect(args).toContain('--use-vulkan=swiftshader');
    expect(args).toContain('--use-webgpu-adapter=swiftshader');
    expect(args).toContain('--enable-features=Vulkan');
    expect(args).not.toContain('--use-angle=swiftshader');
  });

  it('labels a timed-out evaluation with its action', async () => {
    const session = {
      send: () => Promise.reject(new Error('CDP timeout: Runtime.evaluate (8000ms)'))
    } as unknown as CdpSession;

    await expect(evalPage(session, 'window.expensiveAction()', 8_000, 'fixture assignment'))
      .rejects.toThrow('CDP evaluation "fixture assignment" failed: CDP timeout: Runtime.evaluate (8000ms)');
  });

  it('preserves Runtime.evaluate exception details instead of returning null', async () => {
    const session = {
      send: () => Promise.resolve({
        result: { type: 'object', subtype: 'error', description: 'Error: decoded frame unavailable' },
        exceptionDetails: {
          text: 'Uncaught (in promise) Error: decoded frame unavailable',
          exception: { description: 'Error: decoded frame unavailable\n    at attachClip (bmxQa.ts:218:13)' }
        }
      })
    } as unknown as CdpSession;

    await expect(evalPage(session, 'window.__BMX_QA__.attachClip()', 8_000, 'fixture assignment'))
      .rejects.toThrow('CDP evaluation "fixture assignment" failed: Error: decoded frame unavailable\n    at attachClip (bmxQa.ts:218:13)');
  });

  it('retries a transient readiness evaluation stall within the overall deadline', async () => {
    vi.stubGlobal('Bun', { sleep: () => Promise.resolve() });
    let readinessAttempts = 0;
    const session = {
      send: (method: string) => {
        if (method !== 'Runtime.evaluate') return Promise.resolve({});
        readinessAttempts++;
        if (readinessAttempts === 1) {
          return Promise.reject(new Error('CDP timeout: Runtime.evaluate (8000ms)'));
        }
        return Promise.resolve({ result: { value: true } });
      }
    } as unknown as CdpSession;

    await navigateAndReady(session, 'http://127.0.0.1:5174/?qa=1', undefined, 1_000);
    expect(readinessAttempts).toBe(2);
    vi.unstubAllGlobals();
  });
});
