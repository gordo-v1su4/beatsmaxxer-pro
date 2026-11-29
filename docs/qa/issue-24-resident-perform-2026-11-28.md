# Issue 24 resident Perform checkpoint

GitHub [#24](https://github.com/gordo-v1su4/beatsmaxxer-pro/issues/24) is open. This is candidate evidence, not a completion or owner acceptance record. No PR has been opened. The earlier 320×180 A/B was rejected. The first resident candidate was rejected for choosing the wrong musical accents; the revised accent selection received “better”, which is not blanket approval.

## Latest correction: cancellation and export picture timing

At `1a9fba93bcbb80619e3e0280962fc3135e7a1493`, the native WebView2 main Perform pass loaded ten 540p banks at 6.8287 GiB under 12 GiB, with every decoder disposed before Play. Decode/upload/frame counts and asset bytes stayed unchanged through playback. Its 971×546 stereo Program capture recorded 203 resident submissions, ten selected MIDI matches, no missing images and no page errors. This native live pass is separate from export verification.

Native export then exposed a hardware VP9 decode failure for odd canvas widths. The retained 971×546 recording failed WebView2 decoding; controlled 970×546 and 854×546 recordings decoded, while the same odd recording decoded with a software preference. `80879ece2f926f7070934cd2b2570fc63135681f` rounds Program backing dimensions to even pixels without reducing the desktop floor. The native export rerun completed: 970×546, 24 fps, 192 decoded frames, ten selected MIDI matches and no missing live submissions. Pixel-matched export changes were −33.36 to +8.80 ms from the recorded event times; five source-audio correlation windows measured −6.5 ms (minimum correlation 0.99907). These observations are within one 24 fps frame and do not supply owner listening approval.

Current native artifacts are `native-resident-current/` and `export-native-current/`. The latter retains the failed odd-width raw recording, controlled decoder probe results, successful raw/final exports, clock trace and `decoded-export.webm-presented-report.json`. The isolated native setup failures (web-compiled bridge unavailable; QA hook absent before setting the automation flag) are harness/configuration failures, not product playback failures. Svelte autofixer reported existing imperative canvas-effect/binding suggestions; those lifecycle operations intentionally resize/rebind external GPU resources. Svelte check and the production build passed after the even-dimension correction.

`e6bc9b9102f1f726bf63615d426e64f2b402a059` fixes a reproduced resident loading cancellation fault: disposing a demuxer while metadata is pending can leave its metadata promise unresolved and block the shared upload queue. The regression failed before the fix; cancellable metadata waits now let cleanup release the queue. Eighteen focused resident/lifecycle tests and Svelte check passed. The identical live probe then completed loading, REC and export. The earlier failed attempt is a preparation timeout, not a capacity failure; its harness message incorrectly labelled every preparation failure as a 720p budget error. The saved JSON has zero allocated bytes and ten queued banks, with no reported capacity error.

Raw recording and export-time render observations identified approximately 48–56 ms of picture offset in most changes, consistent with the audible output queue; two samples also waited about another capture frame. `adc212af76a525d0564685bda5e5499b2ee65a08` requests Perform frames after renders and records a mapping from recorder elapsed time to the presented song clock. With offline song audio, finalization uses this measured map for picture timestamps and constant-rate sampling. There is no fixed latency compensation. Capture with an invalid backwards song clock fails the export without throwing through the render loop.

The first exact-head Chrome run at `adc212a` completed ten selected MIDI cuts, 203 resident submissions and zero missing images. Its application download is 854×480, 24 fps, 192 decoded frames. Pixel-matched picture changes are approximately −26 to +16 ms against actual export-time source changes, within one 24 fps frame. Decoded audio correlation remains −6.5 ms in five windows. This supersedes the earlier unresolved Chrome picture-offset observation below; repeat/native verification and physical display attribution remain open. The raw VFR diagnostic decoder uses passthrough synchronization so decoded frames match their actual packet timestamps; default FFmpeg frame duplication must not be treated as source presentation evidence.

All 1,242 unit tests pass (16 skipped), production build passes, and the preceding Svelte check is clean. Required resident-aware browser gates, current-head native/soak proof, matched baseline, review/integration, and actual owner listening approval remain open. No receipt has been sent to native workflow v2.

Artifacts: `svelte/.artifacts/musical-playback/export-song-map/` contains the live screen/Program recordings, raw recorder output, finalized download, `export-clock.json`, `export.json`, and decoded picture report. `export-clock-cancel-fixed/` retains the measured pre-picture-fix comparison; `export-clock-probe/` retains the preparation timeout. Unit/build logs are `current-unit.log` and `current-build.log` in the musical-playback artifact root.

## Musical inputs

At `af5395597a78a26107308d4f63f827a209b1a088`, main Perform was exercised through the actual Cuts & Timing controls with all ten Redline clips explicitly preloaded at 540p under the 12 GiB cap. Program was 854×480 with stereo sound. MIDI, mix onsets, vocal onsets, stem onsets, vocal activity, and mix loudness produced respectively 10, 10, 10, 10, 2, and 7 observed cuts in 36.82–44.82 seconds. Every observed cue matched an event from the selected input. No missing resident frames or page errors were recorded. These checks establish provenance and delivery, not listening preference.

MIDI and analysis inputs keep their event timestamps. The rail sets a straight minimum hold; density and strength filter accents. Swing and dotted controls are visible only for beat-grid cutting. The bundled Vocals, Synth, and Bass MIDI stems remain loaded and selected by default. Missing input data is visible and does not silently substitute a beat grid.

Mouse and keyboard launch proof at the same revision showed a flashing queue, then commits at beat 80.029 for requested boundary 80 and beat 84.029 for boundary 84. Manual launch remains next straight bar.

## Resident capacity and independent clocks

Eight hash-verified original benchmark sources at 720p used 8.013 GiB under 12 GiB. Four prepared 96 fps sources plus four originals at 720p used 19.157 GiB after an explicit 24 GiB selection. This does not imply that set fits the default cap. All banks were ready and their decoders disposed before Play. Decoded/uploaded counters stayed unchanged throughout the 32-second playback window and bank changes.

The first ramp runs exposed repeated quarter-speed source samples. `cf7c37a` reuses the existing output-frame sampler for independent ramp clocks. `d718f2c8e6c80f1aa43849e78fb5e54d0b6a066d` paces resident rendering on audible song frame boundaries rather than a second processing-clock deadline. Both faults had failing regression checks before correction. The exact-head rerun observed 41/41 selected MIDI cue matches, zero missing resident images, and zero repeats across 83 consecutive quarter-speed transitions on the 96 fps sources. Four prepared sources had independent COSINE/SMASH cycles; a duplicate source used another slot clock. COSINE rates covered approximately 0.5×–2× and SMASH included 0.25× holds. The speed feedback was visible in main Perform.

Earlier `7e7a834` evidence includes a 120-second resident observation plus seek, natural song wrap and chorus-bank replay: 3,286 resident submissions, zero missing images and 173/173 selected MIDI matches. That evidence is not an exact-head soak of the subsequent input/ramp/cadence changes.

## Audio, received pixels, and export

Neutral-pitch/tempo desktop Perform uses decoded song audio scheduled against the audible output clock. Chrome and native WebView2 probes at `7e7a834` measured 0 ms analyser offset in six steady windows. Altered pitch/tempo retains the existing SoundTouch path; it has not been certified by these measurements.

At `d718f2c`, a main Perform REC pass produced 203 resident submissions with ten selected MIDI cuts and zero missing images. A separate canvas frame receiver recorded actual pixels. The first matching receiver images arrived 33.2–36.5 ms after the corresponding source commits, with GPU submissions 0.6–1.7 ms after commit. Receiver delivery includes browser capture/readback overhead and is not a physical display latency measurement.

The recorded take was exported through the application at 854×480 and 24 fps. Its decoded video contains 192 frames. Audio correlation against the hash-verified source measured −6.5 ms in five windows, within one 24 fps frame. Picture changes were approximately 17–66 ms after the corresponding recorded event times. Picture startup/capture-origin attribution therefore remains open; audio correlation alone does not certify cue-to-picture alignment.

## Required checks still open

### Browser checkpoint at `27ebe85`

The serial main Perform soak at that head covered 120.16 seconds followed by seek, natural song wrap and chorus replay. It recorded 3,372 resident submissions, 173/173 MIDI cue matches, zero missing images and no page errors. Its strict gap check failed: the opening interval was 113.3 ms and a later interval after looping was 123 ms. This is residency/cue evidence, not a clean cadence pass. Artifacts are `resident-soak-current/{trace.json,summary.json,program-live.webm,perform-screen.webm}`. A preceding attempt was invalidated by starting a second Vite instance in the same worktree, which regenerated shared state and reloaded the page; that attempt does not prove an engine freeze.

The current-head source review subsequently found and corrected three issues: inactive Timing ramp banks are released before Perform allocates its budget; live preloading follows the same automatic scene eligibility as recall; and export waits for resident preparation after recalling its take. Workspace release and recalled-take export regressions failed before correction. Full units after correction passed 1,248 tests (16 skipped), Svelte check was clean and the production build passed. Native, cadence and release physical proof still require verification after these corrections. The old Cursor hook now explicitly defers successor launching to the native workflow.

The headed UI, playback, interaction, stutter and beat gates passed at `d0a3d985`. The audio gate passed after `27ebe85` corrected its observer: comparing only the first and last wrapped beat phase incorrectly rejected a moving window spanning roughly three beats. The observer now measures the sampled phase range and retains frozen/invalid-data regression checks. Svelte check passed with zero warnings/errors. These six smoke gates do not replace physical proof or owner listening approval.

The fixture explicitly selects 720p and a 20 GiB QA budget for its twelve sources; the production default remains 12 GiB. Resident snapshots now report the selected owned-frame PTS, dimensions and independent rate, with paused HTML source clocks separately identified. The existing Redline MP3 is used for web analysis. With process-local canonical analysis configuration, the observed analysis was ready at 125.0139 BPM. No credentials or source media were changed.

Logs and reports are under `svelte/.artifacts/musical-playback/resident-browser/`. `gate-results.json` retains the first audio failure; `audio-phase-fixed.log` and the updated `audio-report.json` record the passing rerun. The release physical-proof collectors still assume eight advancing HTML decoders and external-texture uploads; they must be made resident-aware before claiming the full required local suite passes. Do not describe paused HTML clocks as failed resident playback, invent physical observation, or mark those release gates passed from smoke results.

The latest full local invocation passed 1,237 unit tests (16 skipped), the production build, and the headed UI gate. It stopped at the playback gate: the legacy QA fixture loads twelve 720p clips under 12 GiB, so resident capacity correctly blocks Play. The old QA snapshots also inspect paused HTML source clocks. The suite has not passed and its thresholds have not been weakened. A small test-isolation correction preserves externally configured media-root environment variables while testing the default-root case.

Remaining acceptance includes a native-quality matched current-main A/B, exact-head soak and native verification, physical/capture timing attribution, decoded picture alignment, required browser gates and desktop smoke, diff review, and final owner listening approval before a PR. #25, #26, #63, and #57 remain inactive. GPU/browser ownership is released at this checkpoint; task dev/native listeners were stopped.

## Local artifacts

All paths below are under `svelte/.artifacts/musical-playback/` and are ignored media/diagnostic artifacts, not committed source assets:

- `cut-input-*/{trace.json,program-live.webm,perform-screen.webm}`: six input cases.
- `manual-launch/{trace.json,queued-mouse.png,queued-keyboard.png}`: actual operator launch interactions.
- `ramp-audible-rife/{trace.json,program-live.webm,perform-screen.webm,ramp-controls.png}`: exact `d718f2c` independent ramp proof.
- `export-chrome/{trace.json,program-live.webm,decoded-export.webm,export.json,presented-report.json,perform-screen.webm}`: REC, received pixels, and decoded export observations.
- `resident-soak/{trace.json,summary.json,program-live.webm}`: earlier 120-second observation and discontinuities.
- `native-resident/` and `audio-clock-native/`: earlier native GPU and audio-clock evidence.
- `full-local-run.log`: required suite outcome and failing playback boundary.

The earlier failed `getLiveScheduleFrame().transport/pgm` observer and the first export receiver shutdown hang were harness defects. Neither is evidence of an engine freeze. The corrected export receiver stops its track before cancelling its reader.
