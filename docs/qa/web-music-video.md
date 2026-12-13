# Desktop web editing and playback

Perform, Timing and Arrange keep the original rack interface. The phone interface and the desktop wrapper have separate requirements.

## First playback

A song and multiple videos can be dropped together into an empty session. With no MIDI, a fresh Perform import uses beat-driven cuts at a four-beat interval. Existing sessions retain their editing choices. Song analysis runs through the configured path and the original readiness checks apply. MIDI can still supply musical triggers.

For a section-based sequence open Timing and select **Auto Edit**. Choose a direction and review the draft before applying it. The editor uses the song clock for cuts, speed curves, beat accents and transitions. The scene selector changes a section’s source pool. A locked section or shot survives a reroll. **Edit On** keeps the sequence as the program when the Perform controls are visible. **Live Rack** switches back to the ordinary performance path. Switching the source requires a stopped transport.

**Output FX** in the existing left rail processes the program after shot motion, looks and transitions. Add up to six inserts in order, including repeat instances. Each can target all sources or one slot. The number enables the stage. Open its name to change the preset, source, amount, effect parameter, beat response, mix or order. The chain bypass lets the operator compare the edit dry. A workflow stores the inserts and the edit. Older workflows start with an empty chain.

## Local Redline fixture

The Workflow menu includes **REDLINE · 12 SHOTS / AUTO EDIT** when the local selects are present. The media remains outside Git. The local arrangement uses the published beats and sections, ten continuous trims and two solo selects. The red wardrobe leads through the first hook. The black wardrobe takes over at 69.625729 seconds. The later red-lit exterior still belongs to the black wardrobe. The other workflow choices remain available.

- **Dance · 4 bars** starts at 40.812762 s. It maps seconds 8–12 of the basement take onto sixteen beats using the prepared frames.
- **Cut**, **Intercut** and **Dissolve** audition eight bars around a scene change. Intercut previews the next scene on beat subdivisions, then stays with it at the downbeat. A four-beat outgoing shot uses two complete glimpses. A sub-frame difference between the measured grid and nominal BPM cannot create an extra cut at the start of that shot.
- This fixture requests twelve 96 fps banks at 540p with a 16 GiB budget. The measured resident banks took about 10.82 GiB on the test GPU. Regular imports keep the configured resolution, budget and interpolation settings.

## Playback verification

From `svelte/`, run `bun scripts/verify-frame-lab.mjs` with `FRAME_LAB_ROOT` pointing at a local Frame Lab checkout and `DEV_URL` pointing at the Vite app. The script imports the external FrameScore class read-only. It uses a fresh Chrome context and requires the local prepared media.

The probe seeks to 60 s, allows 500 ms to settle and measures 15.4 seconds per pass, dry, then Facet + Starlight + Rush, then bypassed. For each observed program frame, compare the bound source slot and presentation timestamp with the edit sampled at the song time. Because the edit includes nonlinear speed curves, FrameScore receives signed source-time error against a zero target and one generation per expected source change. Counts include the intercut previews. Missing 24 fps song ticks are counted separately from wrong sources and missed cuts.

Queue completion samples are browser notifications every eighth program frame. Frame gaps are observations on requestAnimationFrame. Neither measures physical display latency or audio-to-photon synchronization. The test does not run the full Frame Lab application. The insert pass reuses one command encoder, cached input bindings, stage uniforms and up to two intermediate textures. The dry renderer skips it.

Performance follow-up should check repeated live changes, hot toggles and lower-memory hardware. Compare program intervals, cut deadlines, source accuracy, queue completions and uploads on the same song window. Preserve the resident readiness gate and avoid enabling additional analysis on the playback thread.

### Local measurement

On this Chrome / Blackwell system the first run exposed a 0.396 ms cut at the four-beat seam. The regression fixture uses those exact beat times. Before the fix three inserts skipped six 24 fps ticks in one pass. After fixing the incomplete glimpse the following single run observed 370 frames, zero skipped ticks, zero wrong slots, zero rejections, zero new video uploads and all 11 planned source changes in each mode.

| Program | Within 41.7 ms | Cut p95 | PTS error p95 | Queue notification p95 |
| --- | ---: | ---: | ---: | ---: |
| Dry | 10/11 | 46.3 ms | 9.91 ms | 4.2 ms |
| Three inserts | 10/11 | 43.4 ms | 9.78 ms | 4.0 ms |
| Bypass | 9/11 | 53.5 ms | 9.87 ms | 4.0 ms |

All twelve banks were ready. This window exercises a subset of sources. One run does not establish sustained performance or a causal speedup. A full rack benchmark must track coverage of every clip separately.

## Worktree audit at branch creation

The web worktree branched from `origin/main` at `02d0fd4b`. The other 15 checkouts and stash `b5062a24` (29 files) were left intact. The table describes the audit snapshot, including unpublished work.

| Existing checkout | Evidence and disposition |
| --- | --- |
| `main` | Clean at `02d0fd4b`. |
| `feat/timing-curve-cycle` | `155cdf65`, 62 commits behind, 12 local changes. Ported ordered curves, per-curve durations, retrigger behavior and regression tests. |
| `t3/issue-24-musical-playback` | At the baseline with 50 local changes. Commit `03cf4335` selectively recovered 38 files covering trigger routing, modulation, Punch, Mirror, CRT and Tape with attribution. |
| `t3/active-clip-bank` | `4ab6848e`, one unique change on an older base. Kept the branch and its changes separate. |
| `t3/timing-export-song-clock` | `61b56a9b` has the same tree as `cda19666` from PR #77. Its resulting change was already on main. |
| `t3/redline-quarter-speed-test` | `2d55954b`, two additional sampler experiments. Preserved the experiments and verified quarter-speed playback in the Timing edit. |
| `t3/perform-exposure-shutter` | `c853eb04`, four unique commits. The shutter experiment remains separate in issue #76. |
| `t3/webgpu-baseline-frame-path-audit` | `bd9e1de3`, open research PR #71 at audit. |
| `t3/webgpu-capability-matrix` | `f48cd529`, open research PR #72 at audit. |
| `t3/webgpu-frame-path-candidates` | `e3a67397`, open research PR #73 at audit. |
| `t3/webgpu-cinematic-wgsl-research` | `19ebd0d2`, open research PR #74 at audit. |
| `t3/on-demand-retro` | `82fb6c1c`, separate workflow change preserved. |
| `t3/webgpu-owner-decision` | `155cdf65`, preserved. |
| Detached reconciliation and nested baseline | `155cdf65` and `cda19666`, preserved as comparison checkouts. |
