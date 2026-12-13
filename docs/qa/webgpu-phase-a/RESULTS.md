# Redline baseline results

> This is the historical Windows baseline from [PR #71](https://github.com/gordo-v1su4/beatsmaxxer-pro/pull/71). Measurements refer to the build below. The original evidence remains pinned to its source revision.

Runtime revision `155cdf65dd87fed4b09cc53e3e32fad2605cfcf8`. See the [frame-path audit](README.md) and [evidence index](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/overview.json). Each index row points to the compressed raw trace, per-run summary and, where available, independent export receipt and decoded frame hashes.

## Workloads and equipment

- **RTX 5090** ran Windows 11 Pro 10.0.26200, AMD Ryzen 9 9950X, 126 GiB RAM, NVIDIA 621.40, and headed Chrome 158.0.8127.88. Chrome reports the active NVIDIA Blackwell adapter and lists D3D12 for the default discrete WebGPU backend. The display was 3840×2160 at 59 Hz.
- **Surfaces** were headed Chrome with a 1440×900 viewport at DPR 1 and the native Tauri app with WebView2 158.0.4370.45 at its default window geometry, reported as 1920×1181 CSS pixels at DPR 1.5. Program backing surfaces were 484×272 and 971×546 respectively. The launch used `--enable-unsafe-webgpu` with a new profile each time. One test session ran on the RTX 5090 at a time after the previous QA receiver stopped driving the GPU. Normal OS and background application load remained present. The results cover one hardware and driver combination. [Build receipt](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/build-receipt.json)
- Both surfaces used a production frontend build and the original built-in demo bytes. The harness hosts those bytes on loopback. Tauri uses its embedded frontend and requests the files through its stock native IPC with a process-local origin override. The [catalog receipt](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/manifest-receipt.json) pins its SHA-256 (`f73bbd87e649f389d76c7ee950978b5fb9ffbfc79e13cf38bbb9c2e960188900`), ten original clips in two banks, Redline song, analysis, MIDI and section data. All measured takes used the default song clock (~124.95 BPM) and 24 FPS output with default effects. Timing used the published MIDI preset, seed 42, 270p resident height and 8 GiB budget. The 36-second windows start after 1.5 seconds of live playback. Early 12-second pilots are retained separately.
- The Chrome fallback comparison isolates the app from the hosted worker. The default eligible Speedramp setting stayed enabled. Requests for the ten prepared variants received HTTP 404 from the local fixture origin, and the app played the originals through its stated real-time fallback. The prepared workloads serve hash-verified, pre-existing public job artifacts locally. All ten assets are 96 FPS, 4× RIFE v4.6. Browser preparation and residency timings exclude hosted generation and transfer latency. [Prepared artifact receipts](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/prepared-job-receipts.json)
- Timing export used Arrange → VERSE 1 → LOOP → EXPORT, 0.52–25.46 seconds, 1280×720 at 24 FPS. Start Export to the completed browser download is wall time. MediaRecorder start/stop and WebCodecs activity come from the instrumented page. File decoding, packet timestamps and song correlation come from FFmpeg outside Chrome.

## Startup and live playback

The startup time is navigation to the first successful Workflow interaction. It includes the splash and the automation's observation delay. Fresh profiles started with an empty browser profile cache. OS and driver caches remained warm or in their existing state.

| Surface and workload | Launches | Interactive | Program draws/s | Program draw interval p50 / p95 | CPU render encode→submit p95 | Queue notification p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chrome Perform | 3 | 3.81–4.33 s | 23.83–23.90 | ~33.5 / 66.9 ms | 1.9–2.2 ms | 9.2–9.6 ms |
| Chrome Timing, original fallback | 3 | 4.06–4.36 s | 23.94–23.97 | 34.1–34.4 / 65.5–65.6 ms | 0.6 ms | 8.2–21.5 ms |
| Desktop Perform | 2 | 5.12–5.13 s | 23.85–23.86 | 33.7–33.8 / 67.2–67.3 ms | 2.4–2.9 ms | 9.1–10.6 ms |
| Desktop Timing, prepared | 2 | 5.14–5.15 s | 23.69–23.84 | ~33.6 / 67.0–67.1 ms | 0.5–0.8 ms | 7.3–10.8 ms |

- The Chrome startup hook observed 24 pipeline API calls per run. The last pipeline call for the fallback workloads completed at about 3.39–3.59 seconds. A pipeline promise's completion is wall time, including work the client cannot split into compilation and scheduling.
- Desktop initial navigation reached the Workflow button with its regular splash. Its startup adapter and pipeline capture used a separate instrumented reload in the same run. Reloads took 1.18–1.23 seconds to reach Workflow, with the last pipeline call completing at 0.29–0.40 seconds. The startup table keeps first navigation and instrumented reload timing separate. Early desktop failures include missed first-document instrumentation and a hosted catalog that stayed unavailable in the native harness. The measured retry uses the native IPC and the verified loopback fixture.
- Chrome fallback runs observed 18 Program selections in Perform and 31 in Timing, with zero samples of Program missing a video source. Perform observed 24 backward HTML playback-clock jumps per run and confirmed seam-cover use via the renderer's explicit flag. Timing observed 32 backward clock jumps per run. Timing's effect-controlled seeks and repeats contribute to those counts.
- Separate RTX 5090 runs set the song loop through Arrange and observed the Verse 1 master clock wrap back to 0.53 s in Perform and 0.58 s in Timing. Both kept rendering Program near 24 draws/s. The first Perform attempt failed because the Arrange view presents two buttons named Perform. The raw failure is retained and the retry scopes the workspace navigation.
- The 36-second baseline retained both browser-reported source frame counts and drops only for video elements with matching start/end identities. Drops in those subsets were about 1.1–1.2% in Perform and 0.7–1.0% in Timing. The denominators count browser source-video frames across slots. The Program draw rate and inactive, replaced, or resident sources use separate observations.
- The sampled compositor sequence shows a change from TimeSampler to Rack Focus around song time 3.8 s, and a still-populated bottom-2 seam around 9.2 s. These captures corroborate visible browser content at sampled times. They cannot guarantee a panel showed every frame between samples. [Before cut](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/compositor-1-perform-pgm-cut--150.jpg) · [After cut](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/compositor-1-perform-pgm-cut-150.jpg) · [Loop cover](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/compositor-1-perform-loop-cover-0.jpg)
- Desktop observed 18 Program selections and 24 source-window backward jumps in each Perform run, and 31 selections and 13 HTML clock jumps in each prepared Timing run. Its observed source paths were owned video textures and resident frames. Desktop Perform made 7,989–8,436 external-image copies into owned textures versus 822–829 in Chrome Perform. The surfaces used different PGM backing resolutions, and the persistent copy path remains the desktop compatibility policy.
- Chrome's default device requested `core-features-and-limits`. Its adapter advertised `timestamp-query`, `shader-f16`, `subgroups` and `subgroup-size-control`, with a 32-wide subgroup in the report. Chrome Perform used the immediate parameter path and shared texture bindings where recorded. The raw startup snapshots include full exposed adapter and WGSL feature lists.
- The separate Chrome timestamp runs sampled 19 Perform and 21 Timing fallback submissions. Summed timed passes had p95 of 0.085 ms and 0.028 ms respectively. The sums exclude work between passes, copies outside passes, decode and compositor latency. Queue callbacks in the repeated Chrome fallback baseline took up to 23.2 ms, with separate longer outliers in diagnostic or prepared runs.
- The WebView2 diagnostic sampled 17 Perform submissions. Its summed timed passes peaked at 0.293 ms with a 428×241 Program backing surface. The WebView2 diagnostics reported the RTX 5090 D3D12 backend, captured the same TimeSampler-to-Focus cut, and observed a populated bottom-2 seam around 9.2 s. [Desktop before cut](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/desktop-pgm-cut-before.jpg) · [Desktop after cut](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/desktop-pgm-cut-after.jpg) · [Desktop seam](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/desktop-loop-cover.jpg)
- Both surfaces recorded zero uncaptured WebGPU errors or device loss during instrumented startup and playback. The later diagnostics also checked scoped validation. The T3 preview browser reported no WebGPU device. Headed Chrome supplied the web measurements.

## Downloaded Timing exports

| Surface and timing path | Runs | Wall time | After recorder stop | Real-time throughput |
| --- | ---: | ---: | ---: | ---: |
| Chrome, original fallback | 3 | 65.9–70.8 s | 40.8–45.7 s | 0.35–0.38× |
| Chrome, prepared | 1 | 55.2 s | 30.1 s | 0.45× |
| Desktop, prepared | 2 | 59.0–60.3 s | 34.0–35.1 s | 0.41–0.42× |

The browser spent about 25 seconds in MediaRecorder and continued with native Timing finalization. All six downloads contained VP9/Opus WebM, 1280×720, 16:9, 24/1, 24.959–25.000 seconds, and 599–600 unique decoded frames. Each prepared export contained 600 distinct decoded frames. Decoded references show advancing choreography and full-frame 16:9 geometry. This take has matching source/output aspect ratios. Contain geometry for genuinely mixed shapes remains covered by the earlier study and unit checks. [Decoded Chrome fallback frame](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/decoded-windows-fallback.jpg) · [Decoded desktop prepared frame](https://github.com/gordo-v1su4/beatsmaxxer-pro/blob/bd9e1de3a9e976c63e41af3a85815857990bffe7/docs/qa/webgpu-phase-a/evidence/decoded-desktop-prepared.jpg)

The 48 kHz stereo Opus packets began 19–35 ms after the first video packet and ended 12–27 ms earlier than video. Across 2, 12, and 22 s decoded audio windows, the best matching Redline source samples occurred roughly 153–172 ms earlier than the requested source clock in Chrome fallback, 166–174 ms in Chrome prepared, and 170–182 ms in desktop prepared. This is sample-domain evidence of delayed song content relative to the requested source clock. The probe reports packet edges independently of that correlation. Perceptual sync and input-to-photon latency remain unmeasured.

## Ranked candidates

1. **Timing export decode and clock alignment.** The highest measured wait is after the recorder stops. Each ~600-frame export configured and flushed a video decoder roughly 602–603 times. Investigate sequential sample reuse within monotonic spans and bounded indexed seek on cuts or reverse motion. Separately trace the repeated audio offset from transport seek, capture start and finalization so an optimization does not hide it. Include byte/PTS checks across effects, mixed shapes, and both prepared and original sources.
2. **Prepared frame-bank submissions.** Both surfaces reached six 96 FPS-ready slots before play and recorded 5,190 atlas-to-slot texture copies and copy-only submits per 36 s run. Compare coalescing these copies with the frame's render submission, or sampling atlas regions directly. Capture queue tails with labeled passes, retain recording fidelity, and profile bank preparation and memory separately. Chrome queue notification p95 was 11.0 ms, with a 335.8 ms outlier. Desktop saw 7.3–10.8 ms p95 and maxima of 29.1–29.3 ms. Isolate the outlier before adopting a renderer change.
3. **Startup pipeline critical path.** Collect asset decode, compile span and first compositor frame independently, then compare a genuinely cold OS/driver state to a fresh-profile warm-cache state. The Chrome pipeline completions close to the end of the observed startup make this a measurable candidate.
4. **Perform binding and upload costs.** Chrome created about 9,200 bind groups across 36 s, mostly on the task-scoped external-texture path. Desktop issues more owned-texture uploads and uses the larger Program buffer. Render encode-to-submit p95 stayed within 2.9 ms, so profile changed-size and CPU-limited workloads before prioritizing it. Validate desktop source stability and cut coverage if modifying its persistent path.
5. **Shader fusion and optional features.** Keep f16, subgroups, new storage layouts, transient attachments, and color workflow experiments in the research lane. The timed Chrome passes make live shader fusion a lower priority for this host. Immediates and shared bindings are already available in the measured Chrome Perform path.

The evidence is ready for [media/frame-path research #60](https://github.com/gordo-v1su4/beatsmaxxer-pro/issues/60) and [selection #62](https://github.com/gordo-v1su4/beatsmaxxer-pro/issues/62). Implementation decisions belong to those tickets.

## Reproduce

From the repo root, build the pinned runtime first. The QA scripts can be supplied from the audit revision when the runtime checkout is at the baseline SHA. Use the existing workspace's built-in Redline demo directory and leave it read-only.

```powershell
bun install --frozen-lockfile
bun run build
$env:BMX_DEMO_MEDIA_ROOT = '<absolute folder containing Redline manifest.json and the hashed demo files>'
$env:BMX_CHROME_PATH = '<absolute path to the installed Chrome executable>'
$env:BMX_PHASE_A_OUTPUT = '<new absolute evidence directory>'
bun svelte/scripts/measure-webgpu-phase-a.mjs
bun svelte/scripts/inspect-phase-a-export.mjs "$env:BMX_PHASE_A_OUTPUT/baseline-1-timing-summary.json" $env:BMX_DEMO_MEDIA_ROOT
```

Use `BMX_PHASE_A_GPU_TIMESTAMPS=1` for separate instrumented pass measurements, `BMX_PHASE_A_CAPTURE_COMPOSITOR=1` for sampled cut and seam screenshots, and `BMX_PHASE_A_TRANSPORT_LOOP=1` to exercise a Verse 1 song wrap through the Arrange controls. For cached prepared footage, run `cache-phase-a-prepared-demo.mjs <fallback-raw.json> <prepared-directory> <public HTTPS app origin>` first. It only reads existing demo jobs and verifies download hashes. Set `BMX_PHASE_A_PREPARED_JOBS_ROOT` to that directory and `BMX_PHASE_A_MODES=timing`. Use fresh output directories or `BMX_PHASE_A_FIRST_RUN` to preserve previous runs.

For native desktop reproduction, build the Tauri executable from the pinned runtime with its production frontend. Use a new output directory, `BMX_DESKTOP_EXE` pointing to the built executable, and the same prepared fixture directory. The harness launches a separate WebView2 profile and uses its own loopback port for the native API origin. Windows SDK and Rust setup follow the [desktop README](../../../desktop/README.md).

```powershell
Push-Location desktop
bun install --frozen-lockfile
bunx --no-install tauri build --debug --no-bundle
Pop-Location
$env:BMX_DESKTOP_EXE = '<absolute path to beatsmaxxer-pro-desktop.exe>'
$env:BMX_PHASE_A_OUTPUT = '<new absolute desktop evidence directory>'
$env:BMX_PHASE_A_PREPARED_JOBS_ROOT = '<absolute directory containing cached verified jobs>'
$env:BMX_PHASE_A_MODES = 'perform,timing'
bun svelte/scripts/measure-webgpu-phase-a.mjs
```
