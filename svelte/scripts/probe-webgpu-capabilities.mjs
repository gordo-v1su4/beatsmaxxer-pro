import { chromium } from 'playwright';
import { createServer } from 'node:net';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { release, tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';

const [surface, executable, output, webBuild = 'svelte/build'] = process.argv.slice(2);
if (!['chrome', 'edge', 'webview2'].includes(surface) || !executable || !output) {
  throw new Error('Usage: bun svelte/scripts/probe-webgpu-capabilities.mjs <chrome|edge|webview2> <exe> <receipt.json> [web-build]');
}

function observeApp() {
  const receipt = window.capabilityReceipt = {
    adapters: [], devices: [], canvases: [], setImmediatesCalls: 0, errors: []
  };
  const observe = (prototype, key, decorate) => {
    if (typeof prototype?.[key] === 'function') prototype[key] = decorate(prototype[key]);
  };
  const fields = (object) => Object.fromEntries(
    Object.keys(Object.getPrototypeOf(object)).filter(key => typeof object[key] !== 'function')
      .map(key => [key, object[key]])
  );
  observe(globalThis.GPU?.prototype, 'requestAdapter', original => async function (options) {
    const adapter = await original.call(this, options);
    receipt.adapters.push(adapter && {
      options: options ?? null, features: [...adapter.features].sort(),
      info: fields(adapter.info), limits: fields(adapter.limits)
    });
    return adapter;
  });
  observe(globalThis.GPUAdapter?.prototype, 'requestDevice', original => async function (descriptor) {
    const device = await original.call(this, descriptor);
    receipt.devices.push({
      descriptor: descriptor ?? null, features: [...device.features].sort(), limits: fields(device.limits)
    });
    device.addEventListener('uncapturederror', ({ error }) => receipt.errors.push(error.message));
    return device;
  });
  observe(globalThis.GPUCanvasContext?.prototype, 'configure', original => function (descriptor) {
    const { format, colorSpace, toneMapping } = descriptor;
    receipt.canvases.push({ format, colorSpace: colorSpace ?? 'srgb', toneMapping: toneMapping?.mode ?? 'standard' });
    return original.call(this, descriptor);
  });
  observe(globalThis.GPURenderPassEncoder?.prototype, 'setImmediates', original => function (...args) {
    receipt.setImmediatesCalls++;
    return original.apply(this, args);
  });
}

async function probeCandidates() {
  const gpu = navigator.gpu;
  const adapter = await gpu.requestAdapter();
  if (!adapter) throw new Error('No default adapter');
  const features = [...gpu.wgslLanguageFeatures].sort();
  const results = {};
  async function attempt(name, feature, probe) {
    if (feature && !adapter.features.has(feature)) {
      results[name] = { status: 'unavailable on adapter' };
      return;
    }
    let device;
    try {
      const freshAdapter = await gpu.requestAdapter();
      device = await freshAdapter.requestDevice(feature ? { requiredFeatures: [feature] } : {});
      device.pushErrorScope('validation');
      const details = await probe(device);
      const error = await device.popErrorScope();
      if (error) throw error;
      results[name] = { status: 'passed', details: details ?? null };
    } catch (error) {
      results[name] = { status: 'failed', error: String(error.message ?? error) };
    } finally {
      device?.destroy();
    }
  }
  function compute(code) {
    return async (device) => {
      const module = device.createShaderModule({ code });
      await device.createComputePipelineAsync({ layout: 'auto', compute: { module } });
    };
  }

  await attempt('timestamp-query', 'timestamp-query', async device => {
    const querySet = device.createQuerySet({ type: 'timestamp', count: 2 });
    const resolve = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    const read = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.beginComputePass({
      timestampWrites: { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 }
    }).end();
    encoder.resolveQuerySet(querySet, 0, 2, resolve, 0);
    encoder.copyBufferToBuffer(resolve, 0, read, 0, 16);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const [start, end] = new BigUint64Array(read.getMappedRange());
    if (start === 0n || end < start) throw new Error('Invalid timestamp pair');
    return { start: String(start), end: String(end) };
  });
  await attempt('shader-f16', 'shader-f16', compute(
    'enable f16; @compute @workgroup_size(1) fn main() { let x: f16 = 0.5h; }'
  ));
  await attempt('subgroups', 'subgroups', compute(
    'enable subgroups; @compute @workgroup_size(32) fn main() { let x = subgroupAdd(1u); }'
  ));
  await attempt('subgroup-size-control', 'subgroup-size-control', compute(
    'enable subgroups, subgroup_size_control; @compute @workgroup_size(32) @subgroup_size(32) fn main() { let x = subgroupAdd(1u); }'
  ));
  if (features.includes('linear_indexing')) {
    await attempt('linear_indexing', null, compute(
      'requires linear_indexing; @compute @workgroup_size(4, 2) fn main(@builtin(global_invocation_index) i: u32, @builtin(workgroup_index) j: u32) { let x = i + j; }'
    ));
  }
  if (features.includes('buffer_view')) {
    await attempt('buffer_view', null, compute(
      'requires buffer_view; @group(0) @binding(0) var<storage, read_write> data: buffer; @compute @workgroup_size(1) fn main() { *bufferView<u32>(&data, 0) = bufferLength(&data); }'
    ));
  }
  if (typeof GPUTextureUsage.TRANSIENT_ATTACHMENT === 'number') {
    await attempt('transient attachment', null, async device => {
      const texture = device.createTexture({
        size: [4, 4], format: 'rgba8unorm', sampleCount: 4,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TRANSIENT_ATTACHMENT
      });
      const target = device.createTexture({ size: [4, 4], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT });
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({
        colorAttachments: [{
          view: texture.createView(), resolveTarget: target.createView(), loadOp: 'clear',
          clearValue: [0.25, 0.5, 0.75, 1], storeOp: 'discard'
        }]
      }).end();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
    });
  }
  for (const colorSpace of ['srgb-linear', 'display-p3-linear']) {
    await attempt(colorSpace, null, async device => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 4;
      const context = canvas.getContext('webgpu');
      context.configure({ device, format: 'rgba16float', colorSpace, toneMapping: { mode: 'extended' } });
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          loadOp: 'clear', clearValue: [1.25, 0.5, 0.125, 1], storeOp: 'store'
        }]
      }).end();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      const configuredColor = context.getConfiguration()?.colorSpace;
      context.unconfigure();
      if (configuredColor !== colorSpace) throw new Error('Canvas configuration did not retain the requested color space');
      return { configuredColor, displayReportsHighDynamicRange: matchMedia('(dynamic-range: high)').matches };
    });
  }
  return { wgslLanguageFeatures: features, transientAttachmentUsage: GPUTextureUsage.TRANSIENT_ATTACHMENT ?? null, results };
}

const native = surface === 'webview2';
const root = resolve(webBuild);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/__api/gate') return Response.json({ required: false, unlocked: true });
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    if (!target.startsWith(root + sep) || !extname(target)) return new Response(null, { status: 404 });
    const file = Bun.file(target);
    return await file.exists() ? new Response(file) : new Response(null, { status: 404 });
  }
});
const listener = createServer();
await new Promise((done, fail) => listener.listen(0, '127.0.0.1', done).once('error', fail));
const { port } = listener.address();
await new Promise(done => listener.close(done));
const endpoint = `http://127.0.0.1:${port}`;
const profile = await mkdtemp(join(tmpdir(), 'bmx-capability-'));
const debugging = [`--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'];
const args = native ? [] : [`--user-data-dir=${profile}`, ...debugging, '--no-first-run', 'about:blank'];
const child = Bun.spawn([executable, ...args], {
  env: native ? { ...process.env, BMX_API_BASE_URL: server.url.origin, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: debugging.join(' ') } : process.env,
  stdout: 'ignore',
  stderr: 'ignore'
});
let browser;
try {
  for (let n = 0; n < 100; n++) {
    const response = await fetch(endpoint + '/json/version').catch(() => null);
    if (response?.ok) break;
    if (child.exitCode !== null) throw new Error(`${surface} exited: ${child.exitCode}`);
    await Bun.sleep(200);
  }
  browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 });
  const page = browser.contexts()[0].pages()[0];
  if (native) await page.waitForURL(url => url.protocol !== 'about:', { timeout: 15000 });
  await page.addInitScript(observeApp);
  if (native) await page.reload({ waitUntil: 'domcontentloaded' });
  else await page.goto(server.url.href, { waitUntil: 'domcontentloaded' });
  try {
    await page.getByRole('button', { name: 'WORKFLOW', exact: true }).click({ timeout: 20000 });
  } catch (error) {
    console.error('Startup state:', await page.evaluate(() => ({
      scheme: location.protocol, title: document.title, secureContext: isSecureContext,
      adapter: !!navigator.gpu, receipt: window.capabilityReceipt
    })));
    throw error;
  }
  const app = await page.evaluate(() => ({
    ...window.capabilityReceipt, secureContext: isSecureContext, webCodecs: !!globalThis.VideoDecoder,
    scheme: location.protocol, rendererCanvas: !!document.querySelector('canvas[data-canvas-id="pgm"]')
  }));
  if (!app.rendererCanvas || !app.devices?.length || app.errors.length) {
    throw new Error('The app did not complete GPU startup: ' + JSON.stringify(app));
  }
  const cdp = await browser.newBrowserCDPSession();
  const { gpu } = await cdp.send('SystemInfo.getInfo');
  const version = await cdp.send('Browser.getVersion');
  const artifact = native ? executable : join(root, 'index.html');
  const artifactSha256 = new Bun.CryptoHasher('sha256').update(await Bun.file(artifact).bytes()).digest('hex');
  const hardware = { osRelease: release(), devices: gpu.devices, status: gpu.featureStatus.webgpu };
  const receipt = {
    capturedAt: new Date().toISOString(), surface, artifactSha256,
    arguments: (native ? debugging : args).map(arg => arg.replace(profile, '<fresh profile>')),
    version, hardware, app, standalone: await page.evaluate(probeCandidates)
  };
  await mkdir(resolve(output, '..'), { recursive: true });
  await Bun.write(output, JSON.stringify(receipt, null, 2) + '\n');
  console.log(surface, version.product, app.devices[0].features, receipt.standalone.results);
} finally {
  try {
    await browser?.close();
  } finally {
    if (child.exitCode === null) child.kill();
    server?.stop();
  }
  await child.exited;
}
