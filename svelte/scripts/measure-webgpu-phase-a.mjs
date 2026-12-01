import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const svelte = dirname(dirname(fileURLToPath(import.meta.url)));
const build = resolve(svelte, 'build');
const media = process.env.BMX_DEMO_MEDIA_ROOT;
const prepared = process.env.BMX_PHASE_A_PREPARED_JOBS_ROOT;
const chrome = process.env.BMX_CHROME_PATH;
const desktop = process.env.BMX_DESKTOP_EXE;
const evidence = process.env.BMX_PHASE_A_OUTPUT;
const runCount = Number(process.env.BMX_PHASE_A_RUNS ?? 3);
const windowMs = Number(process.env.BMX_PHASE_A_PLAYBACK_MS ?? 36000);
const firstRun = Number(process.env.BMX_PHASE_A_FIRST_RUN ?? 1);
const modes = (process.env.BMX_PHASE_A_MODES ?? 'perform,timing').split(',');
const diagnostic = process.env.BMX_PHASE_A_GPU_TIMESTAMPS === '1';
const compositor = process.env.BMX_PHASE_A_CAPTURE_COMPOSITOR === '1';
const transportLoop = process.env.BMX_PHASE_A_TRANSPORT_LOOP === '1';
const skipExport = process.env.BMX_PHASE_A_SKIP_EXPORT === '1';
const revision = process.env.BMX_PHASE_A_REVISION ??
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: svelte, encoding: 'utf8' }).trim();
if (!media || (!chrome && !desktop) || !evidence) {
  throw new Error('Set BMX_DEMO_MEDIA_ROOT, BMX_CHROME_PATH or BMX_DESKTOP_EXE, and BMX_PHASE_A_OUTPUT.');
}
if (!Number.isSafeInteger(runCount) || runCount < 1 || !Number.isSafeInteger(firstRun) || firstRun < 0 ||
    !Number.isFinite(windowMs) || windowMs < 1000 || modes.some((mode) => mode !== 'perform' && mode !== 'timing')) {
  throw new Error('Specify positive run count, playback window, and supported workspace modes.');
}
await mkdir(evidence, { recursive: true });

const manifestBytes = await readFile(resolve(media, 'manifest.json'));
const manifest = JSON.parse(manifestBytes);
const hash = (bytes) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
const nativeExecutableSha256 = desktop ? hash(await Bun.file(desktop).bytes()) : undefined;
const assetNames = new Set(['manifest.json', ...[manifest.song, manifest.analysis, manifest.midi,
  manifest.structure, ...manifest.clips].map((asset) => asset.path.split('/').at(-1))]);
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/__api/gate') return Response.json({ enabled: false });
    const jobId = /^\/__api\/media\/demo\/jobs\/([a-f0-9]{64})$/.exec(path)?.[1];
    if (prepared && jobId && request.method === 'GET') {
      const receipt = Bun.file(resolve(prepared, jobId + '.json'));
      if (!await receipt.exists()) return new Response('Missing prepared demo job', { status: 404 });
      const job = await receipt.json();
      const artifactPath = '/phase-a-prepared/' + job.artifact.sha256 + '.mp4';
      return Response.json({ ...job, artifact: { ...job.artifact, url: new URL(artifactPath, request.url).href } });
    }
    const preparedFile = /^\/phase-a-prepared\/([a-f0-9]{64}\.mp4)$/.exec(path)?.[1];
    if (prepared && preparedFile) {
      const file = Bun.file(resolve(prepared, preparedFile));
      return await file.exists() ? new Response(file, { headers: { 'Access-Control-Allow-Origin': '*' } }) :
        new Response('Missing prepared demo clip', { status: 404 });
    }
    const demoPath = path.startsWith('/demo-media/') ? path.slice(12) : null;
    let file;
    if (demoPath !== null) {
      if (!assetNames.has(demoPath)) return new Response('Missing demo asset', { status: 404 });
      file = Bun.file(resolve(media, demoPath));
    } else {
      const filePath = resolve(build, path === '/' ? 'index.html' : '.' + path);
      if (!filePath.startsWith(build + (process.platform === 'win32' ? '\\' : '/'))) {
        return new Response('Outside build', { status: 404 });
      }
      file = Bun.file(filePath);
    }
    return await file.exists() ? new Response(file) : new Response('Missing file', { status: 404 });
  }
});

// The baseline leaves feature requests unchanged. Timestamp sampling is a
// separate diagnostic because requesting a feature and resolving queries adds work.
function installProbe({ diagnostic }) {
  const calls = [];
  const errors = [];
  const log = (kind, detail, at = performance.now()) => calls.push({ at, kind, ...detail });
  const ops = Object.create(null);
  const activeEncoders = new WeakMap();
  const activeCommands = new WeakMap();
  const queueDevices = new WeakMap();
  const queueSamples = [];
  const gpuSamples = [];
  const mediaEvents = [];
  const longTasks = [];
  const maximumPasses = 96;
  let submissionNumber = 0;
  let measuring = false;

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: 'longtask', buffered: true });
  } catch { /* This observer is optional. */ }
  addEventListener('error', (event) => errors.push(['window', performance.now(), event.message]));
  addEventListener('unhandledrejection', (event) => errors.push(['promise', performance.now(), String(event.reason)]));
  Object.assign(window, {
    __phaseA: { calls, errors, queueSamples, gpuSamples, mediaEvents, longTasks,
      measuring(value) { measuring = value; } }
  });

  function hook(prototype, name, wrap) {
    const original = prototype?.[name];
    if (typeof original !== 'function') return;
    prototype[name] = wrap(original);
  }
  const count = (name) => { ops[name] = (ops[name] ?? 0) + 1; };
  const describe = (info) => Object.fromEntries(
    ['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter', 'subgroupMinSize', 'subgroupMaxSize']
      .map((key) => [key, info?.[key]])
  );
  hook(globalThis.GPU?.prototype, 'requestAdapter', (original) => async function (...args) {
    const start = performance.now();
    const adapter = await original.apply(this, args);
    log('adapter', { start, args, features: adapter ? [...adapter.features].sort() : [],
      limits: adapter ? Object.fromEntries(['maxTextureDimension2D', 'maxTextureArrayLayers', 'maxBufferSize', 'maxImmediateSize']
        .map((key) => [key, adapter.limits[key]])) : null, info: describe(adapter?.info) });
    return adapter;
  });
  hook(globalThis.GPUAdapter?.prototype, 'requestDevice', (original) => async function (descriptor) {
    const start = performance.now();
    const timestamp = diagnostic && this.features.has('timestamp-query');
    const requested = timestamp ? { ...descriptor, requiredFeatures: [
      ...new Set([...(descriptor?.requiredFeatures ?? []), 'timestamp-query'])
    ] } : descriptor;
    const device = await original.call(this, requested);
    queueDevices.set(device.queue, device);
    log('device', { start, features: [...device.features].sort(), diagnosticTimestamp: timestamp });
    device.addEventListener('uncapturederror', (event) => {
      errors.push([event.error.constructor.name, performance.now(), event.error.message]);
    });
    void device.lost.then((info) => {
      if (info.reason !== 'destroyed') errors.push(['device lost', performance.now(), info.message]);
    });
    return device;
  });
  hook(globalThis.GPUDevice?.prototype, 'popErrorScope', (original) => async function (...args) {
    const error = await original.apply(this, args);
    if (error) errors.push(['scoped ' + error.constructor.name, performance.now(), error.message]);
    return error;
  });
  for (const name of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline',
    'createComputePipelineAsync', 'createShaderModule']) {
    hook(globalThis.GPUDevice?.prototype, name, (original) => function (descriptor) {
      const start = performance.now();
      const result = original.call(this, descriptor);
      const done = () => log(name, { start, label: descriptor?.label ?? '', entryPoint: descriptor?.fragment?.entryPoint });
      if (result instanceof Promise) void result.then(done, (error) => errors.push([name, performance.now(), String(error)]));
      else done();
      return result;
    });
  }
  const rawCreateBuffer = globalThis.GPUDevice?.prototype.createBuffer;
  const rawCopyBuffer = globalThis.GPUCommandEncoder?.prototype.copyBufferToBuffer;
  hook(globalThis.GPUDevice?.prototype, 'createCommandEncoder', (original) => function (...args) {
    const start = performance.now();
    const encoder = original.apply(this, args);
    const record = { start, passes: [] };
    if (diagnostic && measuring && submissionNumber % 30 === 0 && this.features.has('timestamp-query')) {
      record.device = this;
    }
    activeEncoders.set(encoder, record);
    return encoder;
  });
  for (const name of ['beginRenderPass', 'beginComputePass']) {
    hook(globalThis.GPUCommandEncoder?.prototype, name, (original) => function (descriptor) {
      count(name);
      const record = activeEncoders.get(this);
      if (!record?.device || descriptor?.timestampWrites || record.passes.length >= maximumPasses) {
        return original.call(this, descriptor);
      }
      record.query ??= record.device.createQuerySet({ type: 'timestamp', count: maximumPasses * 2 });
      const index = record.passes.length * 2;
      record.passes.push({ type: name, label: descriptor?.label ?? '' });
      return original.call(this, { ...descriptor, timestampWrites: {
        querySet: record.query, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1
      } });
    });
  }
  hook(globalThis.GPUCommandEncoder?.prototype, 'finish', (original) => function (...args) {
    const record = activeEncoders.get(this);
    if (record?.query) {
      const bytes = record.passes.length * 16;
      record.resolve = rawCreateBuffer.call(record.device, {
        size: bytes, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
      });
      record.read = rawCreateBuffer.call(record.device, {
        size: bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
      });
      this.resolveQuerySet(record.query, 0, record.passes.length * 2, record.resolve, 0);
      rawCopyBuffer.call(this, record.resolve, 0, record.read, 0, bytes);
    }
    const command = original.apply(this, args);
    if (record) activeCommands.set(command, record);
    return command;
  });
  for (const [prototype, names] of [
    [globalThis.GPUDevice?.prototype, ['createTexture', 'createBuffer', 'createBindGroup', 'importExternalTexture']],
    [globalThis.GPUQueue?.prototype, ['copyExternalImageToTexture', 'writeBuffer', 'writeTexture']],
    [globalThis.GPUCommandEncoder?.prototype, ['copyTextureToTexture', 'copyTextureToBuffer', 'copyBufferToTexture']]
  ]) {
    for (const name of names) {
      hook(prototype, name, (original) => function (...args) {
        count(name);
        return original.apply(this, args);
      });
    }
  }
  hook(globalThis.GPUQueue?.prototype, 'submit', (original) => function (commands) {
    const number = ++submissionNumber;
    const start = performance.now();
    const records = Array.from(commands, (command) => activeCommands.get(command)).filter(Boolean);
    const result = original.call(this, commands);
    const at = performance.now();
    log('submit', { number, apiMs: at - start, encodeToSubmitMs: records.length ? start - records[0].start : null,
      ops: { ...ops } }, at);
    for (const key of Object.keys(ops)) delete ops[key];
    if (measuring && number % 30 === 0 && queueDevices.has(this)) {
      void this.onSubmittedWorkDone().then(() => queueSamples.push({ number, at, noticeMs: performance.now() - at }),
        (error) => errors.push(['queue', performance.now(), String(error)]));
    }
    for (const record of records) {
      if (!record.read) continue;
      void record.read.mapAsync(GPUMapMode.READ).then(() => {
        const values = new BigUint64Array(record.read.getMappedRange());
        gpuSamples.push({ number, at, passes: record.passes.map((pass, index) => ({
          ...pass, ms: Number(values[index * 2 + 1] - values[index * 2]) / 1e6
        })) });
        record.read.unmap();
      }).catch((error) => errors.push(['timestamp read', performance.now(), String(error)]))
        .finally(() => { record.query.destroy(); record.resolve.destroy(); record.read.destroy(); });
    }
    return result;
  });
  hook(globalThis.GPUCanvasContext?.prototype, 'getCurrentTexture', (original) => function () {
    const texture = original.call(this);
    const canvas = this.canvas;
    const id = canvas.dataset?.canvasId;
    if (id) log('canvas', { id, width: texture.width, height: texture.height });
    return texture;
  });
  hook(globalThis.HTMLCanvasElement?.prototype, 'captureStream', (original) => function (fps) {
    mediaEvents.push({ kind: 'captureStream', at: performance.now(), fps, width: this.width, height: this.height });
    return original.call(this, fps);
  });
  hook(globalThis.MediaRecorder?.prototype, 'start', (original) => function (...args) {
    mediaEvents.push({ kind: 'recorder start', at: performance.now(), mime: this.mimeType });
    this.addEventListener('stop', () => mediaEvents.push({ kind: 'recorder stop', at: performance.now() }), { once: true });
    return original.apply(this, args);
  });
  for (const name of ['VideoDecoder', 'VideoEncoder', 'AudioEncoder']) {
    for (const method of ['configure', 'flush']) {
      hook(globalThis[name]?.prototype, method, (original) => function (config) {
        mediaEvents.push({ kind: name + ' ' + method, at: performance.now(), config });
        return original.apply(this, arguments);
      });
    }
  }
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1];
}

function distribution(values) {
  return { n: values.length, p50: percentile(values, .5), p95: percentile(values, .95), max: percentile(values, 1) };
}

async function nativeDebugPort() {
  return new Promise((done, reject) => {
    const listener = createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close((error) => error ? reject(error) : done(port));
    });
  });
}

async function initNativeDocument(endpoint, source, nativeProcess) {
  const deadline = Date.now() + 20000;
  let target;
  while (!target && Date.now() < deadline && nativeProcess.exitCode === null) {
    const result = await fetch(endpoint + '/json/list', { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (result?.ok) target = (await result.json()).find((entry) => entry.type === 'page');
    if (!target) await Bun.sleep(80);
  }
  if (!target) throw new Error('The disposable WebView2 session did not expose a debugger target.');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  let nextId = 0;
  await new Promise((done, reject) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const send = (method, params = {}) => new Promise((done, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', receive);
      reject(new Error('Timed out calling ' + method));
    }, 5000);
    function receive(event) {
      const result = JSON.parse(event.data);
      if (result.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', receive);
      if (result.error) reject(new Error(result.error.message));
      else done(result.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method, params }));
  });
  try {
    await send('Page.addScriptToEvaluateOnNewDocument', { source, runImmediately: true });
    await send('Runtime.runIfWaitingForDebugger');
  } finally { socket.close(); }
}

function aggregate(record) {
  const { start, end, raf, snapshots, initialQuality, finalQuality } = record.playback;
  const submits = record.probe.calls.filter((entry) => entry.kind === 'submit' && start <= entry.at && entry.at < end);
  const canvas = record.probe.calls.filter((entry) => entry.kind === 'canvas' && start <= entry.at && entry.at < end);
  const canvasIds = new Set(canvas.map((entry) => entry.id));
  const deltas = (entries) => entries.slice(1).map((value, i) => value - entries[i]);
  const sum = (items) => items.reduce((total, value) => total + value, 0);
  const paths = new Set(snapshots.flatMap((sample) => Object.values(sample.render).map((render) => render.samplePath)));
  const program = snapshots.map((sample) => sample.render.pgm).filter(Boolean);
  const cutEvents = snapshots.filter((sample, i) => i > 0 && sample.pgm !== snapshots[i - 1].pgm);
  const sourceSeams = snapshots.flatMap((sample, i) => i === 0 ? [] : Object.entries(sample.sources).filter(([slot, current]) => {
    const previous = snapshots[i - 1].sources[slot];
    return previous?.elementIdentity === current.elementIdentity && current.duration &&
      previous.currentTime - current.currentTime > Math.min(.5, current.duration / 2);
  }).map(([slot, current]) => ({ at: sample.at, song: sample.song, slot, file: current.fileName,
    before: snapshots[i - 1].sources[slot].currentTime, after: current.currentTime })));
  const quality = Object.fromEntries(Object.entries(finalQuality).map(([slot, current]) => {
    const initial = initialQuality[slot];
    const same = initial?.elementIdentity === current.elementIdentity;
    return [slot, same ? { total: current.totalVideoFrames - initial.totalVideoFrames,
      dropped: current.droppedVideoFrames - initial.droppedVideoFrames } : null];
  }));
  return {
    startup: record.startup, loadMs: record.loadMs, windowMs: end - start,
    rafGapMs: distribution(deltas(raf)), submitIntervalMs: distribution(deltas(submits.map((entry) => entry.at))),
    submitApiMs: distribution(submits.map((entry) => entry.apiMs)),
    encoderCreationToSubmitMs: distribution(submits.map((entry) => entry.encodeToSubmitMs).filter(Number.isFinite)),
    queueNotificationMs: distribution(record.probe.queueSamples.filter((sample) => sample.at >= start && sample.at < end).map((sample) => sample.noticeMs)),
    gpuTimedSubmissions: record.probe.gpuSamples.length,
    gpuPassMs: distribution(record.probe.gpuSamples.flatMap((sample) => sample.passes.map((pass) => pass.ms))),
    ops: Object.fromEntries([...new Set(submits.flatMap((entry) => Object.keys(entry.ops)))]
      .map((key) => [key, sum(submits.map((entry) => entry.ops[key] ?? 0))])),
    canvases: Object.fromEntries([...canvasIds].map((id) => {
      const draws = canvas.filter((entry) => entry.id === id);
      return [id, { fps: draws.length / ((end - start) / 1000), intervalMs: distribution(deltas(draws.map((entry) => entry.at))),
        dimensions: [...new Set(draws.map((entry) => `${entry.width}x${entry.height}`))] }];
    })),
    pgmCuts: cutEvents.map(({ at, song, pgm }) => ({ at, song, pgm })),
    songWraps: snapshots.filter((sample, i) => i > 0 && sample.song < snapshots[i - 1].song - .5).map(({ at, song }) => ({ at, song })),
    sourceSeams, samplePaths: [...paths].sort(), observedPgmWithoutVideo: program.filter((entry) => !entry.hasVideo).length,
    loopCoverSamples: snapshots.filter((sample) => Object.values(sample.render).some((entry) => entry.coveredLoopWrap)).length,
    quality, visibleThroughout: snapshots.every((sample) => sample.visible),
    playbackLongTasks: record.probe.longTasks.filter(([at]) => at >= start && at < end),
    validation: record.probe.errors, browserErrors: record.browserErrors, export: record.export
  };
}

const output = (name, data) => writeFile(resolve(evidence, name), JSON.stringify(data, null, 2) + '\n');
const receipt = Bun.file(resolve(evidence, 'manifest-receipt.json'));
const manifestHash = hash(manifestBytes);
if (await receipt.exists()) {
  const previous = await receipt.json();
  if (previous.revision !== revision || previous.sha256 !== manifestHash) {
    throw new Error('Choose a fresh evidence directory for a different build or fixture.');
  }
} else await output('manifest-receipt.json', { revision, sha256: manifestHash, manifest });

async function measure(run, mode) {
  const label = diagnostic ? 'timestamp' : compositor ? 'compositor' :
    transportLoop ? 'transport-loop' : prepared || desktop ? 'prepared' : 'baseline';
  const prefix = `${label}-${run}-${mode}`;
  const record = { revision, prefix, mode, diagnostic, compositor, preparedDemoJobs: !!prepared,
    surface: desktop ? 'tauri-webview2' : 'chrome', nativeExecutableSha256, browserErrors: [], httpErrors: [] };
  const gpuLoad = () => {
    try {
      return execFileSync('nvidia-smi', [
        '--query-gpu=timestamp,name,driver_version,utilization.gpu,memory.used', '--format=csv,noheader'
      ], { encoding: 'utf8', windowsHide: true }).trim();
    } catch { return null; }
  };
  record.gpuBefore = gpuLoad();
  let browser;
  let page;
  let snapshot;
  let nativeProcess;
  const file = (name) => resolve(evidence, prefix + '-' + name);
  if (await Bun.file(file('raw.json')).exists()) throw new Error(`Evidence already exists for ${prefix}.`);
  const mark = (phase) => {
    record.phase = phase;
    console.log(`${prefix}: ${phase}`);
  };
  try {
    const args = ['--enable-unsafe-webgpu'];
    if (process.env.BMX_CHROME_EXTRA_ARG) args.push(process.env.BMX_CHROME_EXTRA_ARG);
    record.chromeArgs = args;
    mark('launch');
    let context;
    const nativeProbe = `if (!window.__phaseA) { Object.defineProperty(navigator, 'webdriver', { value: true }); (${installProbe.toString()})(${JSON.stringify({ diagnostic })}); }`;
    if (desktop) {
      const port = await nativeDebugPort();
      const profile = await mkdtemp(resolve(tmpdir(), 'bmx-phase-a-webview-'));
      const endpoint = `http://127.0.0.1:${port}`;
      const launchedAt = Date.now();
      nativeProcess = Bun.spawn([desktop], {
        env: { ...process.env, BMX_API_BASE_URL: server.url.origin, WEBVIEW2_USER_DATA_FOLDER: profile,
          WEBVIEW2_WAIT_FOR_SCRIPT_DEBUGGER: '1',
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `${args.join(' ')} --remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` },
        stdout: 'ignore', stderr: 'ignore'
      });
      await initNativeDocument(endpoint, nativeProbe, nativeProcess);
      record.nativeDebuggerAttachMs = Date.now() - launchedAt;
      browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 });
      context = browser.contexts()[0];
      page = context.pages()[0];
      if (!page) throw new Error('The native app did not expose a page.');
      await page.bringToFront();
      await page.getByRole('button', { name: 'WORKFLOW', exact: true }).click({ timeout: 35000 });
      record.nativeFirstNavigation = await page.evaluate(() => ({
        interactiveMs: performance.now(),
        firstPaintMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
        probeSawAdapter: window.__phaseA?.calls.some((call) => call.kind === 'adapter') ?? false,
        qaInstalled: !!window.__BMX_QA__
      }));
      await page.keyboard.press('Escape');
      record.nativeFirstDocumentProbe =
        record.nativeFirstNavigation.probeSawAdapter && record.nativeFirstNavigation.qaInstalled;
      if (!record.nativeFirstDocumentProbe) {
        await page.addInitScript({ content: nativeProbe });
        await page.reload({ waitUntil: 'domcontentloaded' });
      }
    } else {
      browser = await chromium.launch({ executablePath: chrome, headless: false, args, timeout: 20000 });
      context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
      await context.addInitScript(installProbe, { diagnostic });
      page = await context.newPage();
    }
    page.on('pageerror', (error) => record.browserErrors.push(['pageerror', error.message]));
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') record.browserErrors.push([message.type(), message.text()]);
    });
    page.on('response', (response) => {
      if (response.status() < 400) return;
      const url = new URL(response.url());
      record.httpErrors.push({ status: response.status(), method: response.request().method(), path: url.pathname });
    });
    const cdp = await browser.newBrowserCDPSession();
    record.system = await cdp.send('SystemInfo.getInfo');
    delete record.system.commandLine;
    record.browser = await cdp.send('Browser.getVersion');
    const button = (name) => page.getByRole('button', { name, exact: true });
    mark('startup');
    if (!desktop) await page.goto(server.url.href);
    await page.waitForFunction(() => !!window.__BMX_QA__ && document.querySelector('canvas[data-canvas-id="pgm"]'),
      null, { timeout: 35000 });
    await button('WORKFLOW').click({ timeout: 35000 });
    record.startup = await page.evaluate(() => {
      const calls = window.__phaseA.calls;
      const navigation = performance.getEntriesByType('navigation')[0];
      return { interactiveObservedMs: performance.now(), domContentLoadedMs: navigation.domContentLoadedEventEnd,
        firstPaintMs: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
        firstProgramTextureMs: calls.find((entry) => entry.kind === 'canvas' && entry.id === 'pgm')?.at ?? null,
        adapters: calls.filter((entry) => entry.kind === 'adapter'), devices: calls.filter((entry) => entry.kind === 'device'),
        wgslFeatures: [...(navigator.gpu?.wgslLanguageFeatures ?? [])].sort(),
        pipelineCalls: calls.filter((entry) => entry.kind.includes('Pipeline')),
        timeOrigin: performance.timeOrigin, hardwareConcurrency: navigator.hardwareConcurrency,
        devicePixelRatio: devicePixelRatio, viewport: [innerWidth, innerHeight], visible: !document.hidden };
    });
    if (!record.startup.devices.length) throw new Error('App did not create a WebGPU device');
    mark('demo load');
    const loadStart = Date.now();
    await button(`REDLINE · COMPLETE ${mode.toUpperCase()} DEMO`).click({ timeout: 15000 });
    await page.getByText('redline.mp3', { exact: true }).first().waitFor({ timeout: 75000 });
    await page.getByRole('button', { name: /^CLIPS\s+(10|12)\/12$/ }).waitFor({ timeout: 75000 });
    if (mode === 'timing') {
      await page.locator('.media-patch-status').getByText('RDY', { exact: true }).first().waitFor({ timeout: 120000 });
      if (prepared) {
        await page.waitForFunction(() => {
          const slots = Object.values(window.__BMX_QA__.timingSnapshot().status);
          return slots.length >= 10 && slots.every((slot) => slot.state === 'ready') &&
            slots.some((slot) => slot.interpolationFactor >= 4 && slot.fps >= 96);
        }, null, { timeout: 180000 });
      }
      const outputText = await button('OUTPUT').innerText();
      if (!outputText.includes('24 FPS')) throw new Error('Timing playback is not at the 24 FPS default');
    }
    if (transportLoop) {
      await button('ARRANGE').click();
      await page.getByRole('button', { name: 'Select VERSE 1 section', exact: true }).press('Enter');
      await button('LOOP').click();
      await page.getByLabel('Workspace').getByRole('button', { name: mode.toUpperCase(), exact: true }).click();
    }
    record.loadMs = Date.now() - loadStart;
    record.settings = await page.evaluate(() => {
      const qa = window.__BMX_QA__;
      const arrangement = qa.arrangementSnapshot();
      const rack = qa.eightVideoSnapshot();
      return { loop: arrangement.loop, bpm: qa.snapshot().bpm, params: qa.snapshot().params,
        cuts: arrangement.cuts, sections: arrangement.sections.map(({ name, timeStartS, timeEndS }) =>
          ({ name, timeStartS, timeEndS })), timing: arrangement.timing,
        timingStatus: qa.timingSnapshot().status,
        rack: rack.slots.map(({ canvasId, moduleId, fileName, videoWidth, videoHeight, duration }) =>
          ({ canvasId, moduleId, fileName, videoWidth, videoHeight, duration })) };
    });
    await button('PLAY').click();
    mark('playback');
    await button('STOP').waitFor();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: file('playing-start.png') });
    const compositorFrames = [];
    let screencast;
    if (compositor) {
      screencast = await context.newCDPSession(page);
      screencast.on('Page.screencastFrame', (frame) => {
        compositorFrames.push(frame);
        if (compositorFrames.length > 2400) compositorFrames.shift();
        void screencast.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
      });
      await screencast.send('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1100, maxHeight: 720 });
    }
    record.playback = await page.evaluate(async (duration) => {
      const probe = window.__phaseA;
      const qa = window.__BMX_QA__;
      const raf = [];
      const snapshots = [];
      const quality = () => {
        try {
          return Object.fromEntries(qa.eightVideoSnapshot().slots.map(({ canvasId, ...slot }) => [canvasId, slot]));
        } catch {
          return {};
        }
      };
      const initialQuality = quality();
      const start = performance.now();
      probe.measuring(true);
      let lastPoll = 0;
      await new Promise((done, reject) => {
        const timeout = setTimeout(() => reject(new Error('Animation frame sample did not complete')), duration + 10000);
        function tick(now) {
          raf.push(now);
          if (now - lastPoll >= 75) {
            const app = qa.snapshot();
            const sources = quality();
            snapshots.push({ at: now, song: app.transportSeconds, pgm: app.pgmModule, playing: app.playing,
              visible: !document.hidden, render: app.render, sources: Object.fromEntries(Object.entries(sources).map(
                ([slot, { currentTime, elementIdentity, duration, fileName }]) =>
                  [slot, { currentTime, elementIdentity, duration, fileName }])) });
            lastPoll = now;
          }
          if (now - start >= duration) {
            clearTimeout(timeout);
            done();
          } else requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
      const end = performance.now();
      probe.measuring(false);
      return { start, end, raf, snapshots, initialQuality, finalQuality: quality() };
    }, windowMs);
    if (transportLoop && !record.playback.snapshots.some((sample, index, snapshots) =>
      index > 0 && snapshots[index - 1].song - sample.song > 10)) {
      throw new Error('The selected song loop did not wrap during the sample.');
    }
    if (screencast) {
      await screencast.send('Page.stopScreencast');
      const samples = record.playback.snapshots;
      const cut = samples.find((sample, index) => index > 1 && sample.pgm !== samples[index - 1].pgm);
      const seam = samples.find((sample, index) => index > 1 &&
        Object.entries(sample.render).some(([slot, value]) =>
          value.coveredLoopWrap && !samples[index - 1].render[slot]?.coveredLoopWrap));
      record.compositorFrames = [];
      for (const [kind, marker] of [['pgm-cut', cut], ['loop-cover', seam]]) {
        if (!marker) continue;
        for (const offset of [-150, -70, 0, 70, 150]) {
          let nearest;
          let distance = Infinity;
          for (const frame of compositorFrames) {
            const at = frame.metadata.timestamp * 1000 - record.startup.timeOrigin;
            const delta = Math.abs(at - marker.at - offset);
            if (delta < distance) { nearest = { frame, at }; distance = delta; }
          }
          if (!nearest || distance > 200) continue;
          const name = `${kind}-${offset}.jpg`;
          await writeFile(file(name), Buffer.from(nearest.frame.data, 'base64'));
          record.compositorFrames.push({ kind, file: prefix + '-' + name, at: nearest.at,
            markerAt: marker.at, song: marker.song, pgm: marker.pgm,
            covered: Object.entries(marker.render).filter(([, value]) => value.coveredLoopWrap).map(([slot]) => slot) });
        }
      }
      await screencast.detach();
    }
    await page.screenshot({ path: file('playing-end.png') });
    await button('STOP').click();
    if (mode === 'timing' && !diagnostic && !compositor && !transportLoop && !skipExport) {
      await button('ARRANGE').click();
      await page.getByRole('button', { name: 'Select VERSE 1 section', exact: true }).press('Enter');
      await button('LOOP').click();
      await button('EXPORT').click();
      await page.getByRole('radio', { name: 'LOOP', exact: true }).click({ timeout: 8000 });
      const fps = await page.getByRole('radio', { name: '24', exact: true }).getAttribute('aria-checked');
      if (fps !== 'true') throw new Error('Arrange did not default to 24 FPS');
      await page.getByRole('combobox', { name: 'Export output size', exact: true }).selectOption('1280x720');
      const loop = await page.evaluate(() => window.__BMX_QA__.arrangementSnapshot().loop);
      await page.screenshot({ path: file('export-settings.png') });
      const download = page.waitForEvent('download', { timeout: 200000 });
      const start = await page.evaluate(() => performance.now());
      const wallStart = Date.now();
      mark('download');
      await button('START EXPORT').click();
      const saved = await Promise.race([download,
        page.locator('.arr-export-error').waitFor({ timeout: 200000 }).then(async () => {
          throw new Error(await page.locator('.arr-export-error').innerText());
        })]);
      const wallMs = Date.now() - wallStart;
      const end = await page.evaluate(() => performance.now());
      const path = file(saved.suggestedFilename());
      await saved.saveAs(path);
      await page.screenshot({ path: file('export-complete.png') });
      record.export = { start, end, wallMs, loop, fps: 24, requestedOutput: '1280x720',
        file: saved.suggestedFilename(), storedAs: path.split(/[\\/]/).at(-1), bytes: Bun.file(path).size };
    }
    if (diagnostic) {
      mark('diagnostics');
      let internals;
      try {
        internals = await context.newPage();
        await internals.goto('chrome://gpu');
        record.dawnAdapters = await internals.evaluate(async () => {
          for (let attempt = 0; attempt < 30; attempt++) {
            const lines = [];
            function visit(root) {
              if (root.innerText) lines.push(...root.innerText.split('\n'));
              for (const node of root.querySelectorAll('*')) if (node.shadowRoot) visit(node.shadowRoot);
              if (root instanceof ShadowRoot) {
                for (const node of root.children) if (node.innerText) lines.push(...node.innerText.split('\n'));
              }
            }
            visit(document.body);
            const adapters = [...new Set(lines.map((line) => line.trim()).filter((line) =>
              /\b(D3D12|D3D11|Metal|Vulkan|OpenGL|OpenGLES) backend\b/.test(line)))];
            if (adapters.length) return adapters;
            await new Promise((done) => setTimeout(done, 100));
          }
          return [];
        });
      } catch (error) { record.dawnProbeError = String(error); }
      finally { await internals?.close().catch(() => {}); }
    }
  } catch (error) {
    record.failure = String(error);
    if (desktop && record.phase === 'demo load') {
      record.nativeFixtureReadback = await page?.evaluate(async () => {
        try {
          const bytes = await window.__TAURI_INTERNALS__.invoke('hosted_demo_request', { path: '/demo-media/manifest.json' });
          return { bytes: bytes.byteLength };
        } catch (error) { return { error: typeof error === 'string' ? error : error.message, status: error.status }; }
      }).catch(() => undefined);
    }
    record.failureText = await page?.locator('body').innerText({ timeout: 1000 }).catch(() => undefined);
    await page?.screenshot({ path: file('failed.png'), timeout: 5000 }).catch(() => {});
  } finally {
    mark(record.failure ? 'failed' : 'captured');
    if (page) snapshot = await page.evaluate(() => ({ ...window.__phaseA })).catch(() => undefined);
    record.probe = snapshot;
    try { await browser?.close(); }
    catch (error) { record.shutdownError = String(error); }
    finally { nativeProcess?.kill(); }
    record.gpuAfter = gpuLoad();
    await output(prefix + '-raw.json', record);
  }
  if (record.playback && record.probe) {
    const summary = aggregate(record);
    await output(prefix + '-summary.json', summary);
    console.log(JSON.stringify({ prefix, failure: record.failure, loadMs: record.loadMs,
      pgm: summary.canvases.pgm, pgmCuts: summary.pgmCuts.length, sourceSeams: summary.sourceSeams.length,
      errors: summary.validation.length, export: record.export }));
  } else {
    console.error(`${prefix}: ${record.failure}`);
  }
  return !record.failure;
}

try {
  let failures = 0;
  for (let run = firstRun; run < firstRun + runCount; run++) {
    for (const mode of modes) if (!await measure(run, mode)) failures++;
  }
  process.exitCode = failures ? 1 : 0;
} finally {
  server.stop();
}
