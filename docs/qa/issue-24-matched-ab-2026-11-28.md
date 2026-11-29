# Matched Perform comparison checkpoint

This is evidence progress, not #24 acceptance or closure. Owner listening approval and the remaining technical gates are open.

Current main `cda19666621f2a283e449580ad54e48b6619c6bf` and candidate `badbeea083ba8251a13d7ce88da006e57c1a8196` were captured serially in installed headed Chrome on the NVIDIA GPU. Each uses the same bundled Redline media, 36.82–44.82 second window, initial clip, linear order, straight one-beat interval, 1920×1180 CSS viewport and DPR 2. Both Program backing canvases are 1280×720. Candidate selects Vocals, Synth and Bass MIDI; current main has its original beat-grid selection behavior.

Effect mix is zero across the rack and recalled snapshots. Rack modules remain enabled: bypassing every module removes every automatic source from PgmDirector's eligible set. The first bypassed baseline probe was rejected and preserved separately. No product code was changed for the comparison.

Artifacts under `svelte/.artifacts/musical-playback/`:

- `matched-ab.mjs` captures live Program with its own audio, source selections, render diagnostics, separate MediaStreamTrackProcessor received pixels, and analyser samples. It repeats the window after a seek in the same page.
- `matched-ab-main-repeat/pass-{1,2}.{json,webm}`: two baseline passes, 17 automatic selections each. The only captured console error is the missing favicon request. The baseline has a brief double change at the chorus bank boundary; one submitted intermediate source was not identified in the received frames before the next change.
- `matched-ab-candidate-repeat/pass-{1,2}.{json,webm}`: two candidate passes, 10 selected MIDI cuts each, plus scheduled bank change. All ten 720p banks are ready before Play, using 12,976,128,000 bytes under the explicit 20 GiB comparison profile. Default 12 GiB behavior remains unchanged.
- `matched-ab-{main,candidate}-repeat/review-720p24.mp4`: review transcodes, verified H.264 1280×720 at 24/1 fps with AAC audio. Their own recorded sound is retained, with no substituted common soundtrack or manual timing shift. Original WebMs remain available.
- `inspect-matched-ab.mjs` and each `inspection.json`: independent source-template pixel inspection and recorded-audio correlation. Candidate first pass has zero black received frames, no missing render submissions, and every source change identified within its interval. Receiver observations include capture/readback overhead and do not measure physical display latency.

Recorded audio correlation against a nominal 36.82 second file origin is about −510 ms for baseline and −38 ms for candidate. This comparison includes each recorder's startup origin; it is not a new engine latency measurement. Earlier song-clock and native decoded-export evidence remains separately documented.

An initial candidate attempt emitted a Mediabunny VideoSample cleanup warning during preparation; its files are retained in `matched-ab-candidate/`. The fresh candidate run and its seek replay captured no errors. Resource cleanup attribution remains open; the warning is not silently discarded or treated as resolved by the successful repeat.

The listening files were presented to the owner with an explicit cadence-approval request. No response has been inferred. No PR, push, merge, closure or workflow completion signal has occurred. The specialized workflow remains bound to this owner and waiting at #24. Browser/dev capture processes were stopped after these runs. The shared T3 preview could not provide WebGPU (`No WebGPU device found`), so hardware evidence uses installed headed Chrome.

Next technical work: resident-aware serial visual collector, strict cadence attribution, final ramp/native/soak/desktop checks, then current-head Standards/Spec review and integration after genuine owner listening approval. Shader auditions remain deferred.
