# Desktop web editing and playback

For the final desktop recordings, checksums, dry comparison and tracker status, see the [Studio playback proof](studio-proof.md).

The web app keeps the original Perform rack, Timing and Arrange views. Mobile and the native wrapper are separate.

## First play

A fresh session accepts a song and several videos together. With no MIDI, Perform starts from the beat grid and changes clips every four beats. Existing workflows keep their choices. Song analysis uses the configured path first. A local worker can extract low, mid and high frequency attacks and estimate a steady grid when there is no prepared rhythm. Sparse material and changing tempo can fall back to live tracking. For a song with tempo changes, a measured beat map is preferable.

- **Timing** builds and adjusts a shot sequence. Auto Edit offers seven directions. A section chooses its scene pool. Reroll preserves locked shots and sections. Focus Edit gives the sequence more room by reducing the rack to thumbnails.
- **Perform** can monitor the edited picture with **Edit On** or cut between independent decks with **Live Rack**. Stop before switching the playback source. The green transition module is still a live effect.
- **Arrange** displays the same musical position and edit, with source pads for twelve shots. Its waveform and the Timing waveform share the peak data. Click the ruler or waveform to seek, use the section headers to jump, and zoom around the playhead or pointer.
- **Output FX** runs after the shot, transition and motion. The left rail takes up to six ordered inserts. Live Stage, Flash Frame and Tour Print each add three editable inserts. Choose Auto for musical defaults or map an insert to an individual band, stem, MIDI part or beat. Only Auto substitutes a fallback when a part is missing. Bypass compares the chain against the dry output.

## Changing key, pitch and tempo during playback

With a song playing, use **Key** for the song key, **Pitch** for a semitone offset and **Tempo** for the playback rate. A key change and a pitch offset can be combined. The timeline stays in song time. Speeding up brings the next authored cut or live grid step closer in wall time. Slowing down spaces the same musical positions farther apart. No new analysis or clip preparation is needed.

For an A/B check, start **12 Shots / Auto Edit** in Timing, cue the chorus and press Play once. Raise Key, raise Pitch, increase Tempo, then restore the pitch and key and try the slower tempo. The picture, waveform and playhead should keep moving. Repeat with **12 Shots / Live Pulse** in Perform to see the dotted grid respond. The [desktop takes](studio-proof.md#desktop-load-play-and-live-changes) show both runs with the same controls.

## Editing and adding effects

**Timing** controls which shot is on air, the cut point, motion and the transition. **Perform** opens the rack. With **Edit On + FX**, the same song edit still drives the picture. Output FX is shared across both views. **Live Rack** switches to manual and automatic live cuts while stopped. Switching back recalls the edit. When you return to Live Rack, the last live slot comes back if the same clip is still there and enabled. Saving the workflow while the edit is visible also keeps that live selection. In the edit, a PGM pad auditions a source. Select the same pad again or choose **Return to Edit** to follow the current song position. Arrange keeps the program source and song clock.

The selected button takes the effect’s matte color. The light keyboard focus ring follows Tab. In the manual Timing view, **RAND** and the **Order** menu update the same schedule. Turning RAND off holds the current source. An explicitly chosen Timing order can be undone and redone. The ramp bank shows all 16 shapes and marks the one that matches the current curve. Moving a point clears the mark. Undo restores the curve and its matching mark.

**Chain Preset** loads three editable stages and keeps the previous rack available for A/B. Changes made to either side are kept when swapping. **Add Effect** appends a single filter or another three-stage recipe, up to six stages. **Bypass** leaves the edit and all settings in place. Saving a workflow saves the active chain. Restoring a workflow starts a new comparison.

| Chain | First stage | Second stage | Third stage |
| --- | --- | --- | --- |
| Glass House | Fluted Glass on bass MIDI | Polar Glass on vocal attacks | Diffraction on high frequencies |
| Liquid Chrome | Rush on bass MIDI | Titanium on the midrange | Ripple on drums |
| Signal Press | Offset Press on drums | Fiber Relay on synth MIDI | Starlight on high frequencies |

Each new filter has four presets. The source readout and meter show the current route and strength. **Hit** follows a transient with a tempo-scaled release. **Punch** emphasizes strong notes with a shorter tail. **Flow** extends the release and follows sustained energy on FFT lanes. A manually chosen MIDI or stem lane goes quiet between its notes. **Response** at zero holds the look static. **Mix** controls how much of the processed picture reaches the next stage. Low, mid and high band energy, note variation and envelopes use absolute song time so seeking and exporting repeat the same movement.

**Sentinel** opens from the transport. The browser shows loaded MIDI parts, activity and assignments. Auto-map restores suggested inputs. Custom assignments persist while switching views. OSC requires the desktop app and an explicit connection. A packet count measures sending only.

## Optional local isolation

Choose a source and area on an expanded output effect. **Full frame** is the default. **Person only** and **Background only** use opposite sides of the same person matte. **Depth near** and **Depth far** use a second, independently prepared map. A pass runs on one clip or all applicable clips. This includes scheduled section banks and the captured clips in replay mode. The same file in multiple slots needs only one map of each type. It can prepare the original or a 4× source. The video stays on the device. First use downloads a verified copy of the selected model, about 13 MB for MODNet or 50 MB for Depth Anything V2 Small, plus the browser inference runtime. See the [model notices](../../svelte/static/licenses/video-analysis/NOTICE.md).

- Preparation runs only while stopped. Pressing Play or Cancel terminates the worker and keeps completed clips. A missing map skips that one insert. All other inserts and ordinary playback continue.
- The worker decodes native presentation timestamps, samples up to 24 times per second and writes one 8-bit value per texel. A 96 fps source still supplies the video frames. Map time starts at the first displayed frame, including when the video’s original timestamps begin above or below zero. The renderer interpolates only the map samples at the selected source time, including during ramps and backward seeks. This never blends two video shots.
- The IndexedDB key includes the clip content hash, model checksum, input dimensions, sampling rate, map type and processing revision. Reloading a workflow can reuse them offline if browser storage is available. A changed clip needs its own pass. The cached model and result are local to the browser origin. Neither is embedded in the workflow.
- For person mattes the worker runs MODNet in channels-first layout at 1280 × 736 and averages 4 × 4 blocks into a 320 × 184 mask. This avoids the broken masks seen with automatic channels-last conversion on the test GPU. For depth, the worker normalizes the 252 × 140 inverse-depth samples over the clip. A second shader pipeline is prepared only for these mapped inserts. Full-frame stages never bind a map.
- The limit is two minutes per source and 384 MiB of resident map textures across the bank. A bank change keeps every map that the upcoming and returning sections can use. Removing the last live or scheduled use of a clip frees its map textures. Group shots may include several people. Dark, distant subjects and fast edges are more error-prone. The depth split is relative to each clip. During a two-source Luma or Whip wipe, isolation is skipped because the mixed picture has no single source map. Full-frame effects still apply.

## Two local Redline workflows

Both use the same song, measured beats, sections, vocal/synth/bass MIDI and twelve continuous 1280×720 sources at 96 fps. The app checks each file against the manifest. Drum onsets are specific to the song hash. The original media and local QA reports stay outside Git.

| Workflow choice | Starting picture and timing |
| --- | --- |
| **12 Shots / Auto Edit** | An editable music video. The red wardrobe leads. The black wardrobe takes over at 69.625729 seconds. Scene selection follows the wardrobe, including when the light changes color. |
| **12 Shots / Live Pulse** | A live rotation through all twelve slots starting at S0. Dotted 1 BT, linear order, 0% Skip, Music Pulse at 40%, and the Live Stage output rack. The scene edit remains available with Edit On. |

**Scene changes** offer a hard cut, Intercut or Jump cut. Intercut previews the incoming scene with short cuts and commits on the downbeat. Jump cut uses a stepped change within the outgoing angle. The eight-bar loop auditions the same boundary for each choice. Legacy dissolve settings load as hard cuts. The optional luma and whip transitions have a spatial edge.

**Cuts & Timing** has a timing preset menu for any loaded song and clips. Live Pulse reproduces the demo's dotted grid with 40% ramps. Swing uses 25% Skip and 30% ramps. Straight 2 BT and 4 BT use 25% and 15% ramps. These choices set linear order and enable Music Pulse. They preserve loaded media, the scene edit, saved individual curves and output inserts. For the same effects as the demo, choose Live Stage in Output FX. Select Live Rack to use the automatic live rotation. Edit On restores the edited sequence.

**Cut input** sets the trigger. Beat grid with Follow grid uses a minimum interval of one quarter note. Straight steps fall on whole beats. Swing alternates 1⅓ and ⅔ beats. Dotted steps are 1½ beats apart. Skip holds the current source on an evenly spaced percentage of steps. Manual picks take priority at the next bar. At 0% Skip all eligible steps change clips. Finish FX allows the current action to complete before cutting. MIDI and audio trigger sources keep their own density and strength controls. In Perform, automatic picture changes from those sources are at least one measured song beat apart. For recorded parts, competing notes are ranked by strength, phrase entrance and how many parts agree. The chosen attack keeps its original time. The live FFT input takes a new crossing after that minimum hold. Inserts can still respond during the hold. This limit leaves the swing rhythm, manual actions and authored cuts intact.

**Time Remapping** sets source time independently of cuts. Music Pulse assigns MIDI lanes in rack order and falls back through stem, frequency, mix and beat events. Each deck gets a deterministic selection of eligible hits and keeps advancing off air. A ramp lasts two beats, from ½× through 2× back to ½×. Normal speed resumes between ramps. Clip Curves restores individual hand-set curves. The Dotted Pulse direction in Timing uses the same motion integral and also respects scene boundaries and shot locks.

**Memory** is a preload choice. The two local workflows use 540p banks by default with a 16 GiB cap. The resident banks used 9,903,513,600 bytes in the test. For full 720p testing the app used a 20 GiB cap and 17,598,873,600 bytes. The capacity refers to the clip banks, excluding canvases, driver allocations and other desktop apps. Reduce preload size on a smaller GPU. A cold change in preload size rebuilds the banks. No decoding or new external video uploads were required in the measured Perform runs.

## Reproducing the checks

Run the two local web apps on the GPU desktop and keep the Chrome test window in the foreground. The Frame Lab checkout needs the rack changes and the matching song grid. Its headed driver takes the absolute path to the Beatsmaxxer `svelte` folder and the local benchmark URL. The Beatsmaxxer checkout needs the prepared clips under `svelte/.artifacts/music-video/prepared/` and a configured demo catalog.

Set `DEV_URL` to the local Beatsmaxxer URL, `FRAME_LAB_ROOT` to the local Frame Lab checkout and `FRAME_LAB_URL` to its benchmark page, including `/benchmark`. From the project root run `bun run verify:frame-lab` to open both apps in sequence. The default exercises all three grooves for 30 seconds each in both apps. `RACK_SECONDS=120` selects the two-minute dotted run. Keep both windows visible while each app plays. The combined result, reference trace names, detailed observations and editor screenshots are archived under `svelte/.artifacts/music-video/qa/paired/<timestamp>/`. Open `report.html` in that folder to inspect each cut and the expected and actual deck. A run fails if either app fails, the saved references are stale, the source hashes differ or any scheduled change is missed.

The individual drivers are useful for diagnosis.

1. In Frame Lab, set `RACK_GROOVES=1` and run `bun scripts/verify-rack.mjs <absolute-svelte-folder> <local-benchmark-url>`. This records 30 seconds for each groove. Use `RACK_CASE=12-remap-beat-dotted` and `RACK_SECONDS=120` for the long run.
2. In Beatsmaxxer’s `svelte` folder, set `DEV_URL` to the Vite URL, `FRAME_LAB_ROOT` to the local Frame Lab checkout and `FRAME_LAB_COMPARE=1`. Run `bun scripts/verify-perform-grooves.mjs`. For the long run set `TEST_GROOVE=DOT` and `RACK_SECONDS=120`. The driver uses the visible Workflow menu. With `MANUAL_SETUP=1` it builds the setup using the regular Perform controls. Clear these overrides for other checks.
3. Run `bun scripts/verify-live-pulse.mjs` for Skip, bar-quantized manual picks, save/load and the round trip through Timing. Run `bun scripts/verify-frame-lab.mjs` for the edited seam. Run `bun scripts/verify-auto-edit.mjs` for editing, undo, the library and the Arrange monitor. Set `CHECK_EXPORTS=1` to include actual browser exports.
4. For local analysis without a hosted service use `bun scripts/verify-local-grid.mjs` and `bun scripts/verify-standalone-song.mjs` with a local-only Vite instance. The latter uses the song and clip pickers. It verifies music-driven shader uniforms, playback and an automatically built edit without loading a prepared analysis bundle.
5. Run `bun scripts/verify-studio-controls.mjs` in the same Vite environment as the Redline demo to check RAND, control sizes and opacity, ramp presets, edit undo, Sentinel routes, the paused Arrange monitor and video frame reuse in visible Chrome.

The paired driver accepts `OUTPUT_CHAIN=glass`, `alloy` or `wire` as well as the original recipes. Setting `CHECK_AREAS=1` prepares both map types using the visible editor controls before the performance test. It downloads the optional models into a fresh browser context. The driver checks the actual program uniforms against source timestamps and the song's spectral data. With a local production preview as `DEV_URL`, `bun scripts/verify-clip-maps.mjs` checks the cold and cached paths. Set `CHECK_STUDIES=1` with `bun scripts/verify-auto-edit.mjs` for three 720p loop exports that share one edit.

### What is measured

Frame Lab and the editor run separately. Frame Lab uses its pulse workload and records a schedule for each deck. The editor runs its full rack, preview canvases and real output shaders. The comparison reads the Frame Lab files after playback, checks the audio and all clip hashes, then scores each selected source timestamp and speed. Every output and drawn preview is also checked against the atlas texture and origin passed to the WebGPU queue. The hit check uses the measured stem and MIDI times and samples the first submitted effect level at or after each hit. It counts lateness, silence and hits overtaken by the next one separately. No benchmark file or scoring library is needed during normal app playback.

A 24 fps tick has 41.67 ms. A cut or an enabled output effect receiving a musical hit may require another program draw inside the same tick. The score counts those draws separately and still checks every regular tick. Cut latency is measured through browser queue submission using the song clock. Queue completion callbacks sample GPU work every eighth program frame. Physical scanout, input-to-photon delay and speaker synchronization require external instrumentation. Windows refresh cadence varied between runs. Keep timing, throughput and frame accuracy separate.

### Local measurements on 2026-12-13

Foreground Chrome 158 with NVIDIA Blackwell hardware. Three 30-second runs per application used the same 12 sources, 1 BT, 0% Skip and the same seeded 40% MIDI ramps. Each app delivered 2,160 regular ticks and all 165 changes within one output frame. The three starting selections are excluded from the switch count.

| Groove | Changes | Frame Lab draws | Editor draws | Editor cut p95 | Editor worst | Editor source error p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Straight | 62 | 756 | 860 | 17.93 ms | 19.31 ms | 9.88 ms |
| Swing | 62 | 757 | 865 | 17.98 ms | 19.70 ms | 9.86 ms |
| Dotted | 41 | 744 | 864 | 16.26 ms | 17.86 ms | 9.86 ms |

The editor submitted 2,589 command buffers for 2,589 output draws. Frame Lab’s scorer accepted all 31,068 deck selections. All 25,920 preview draws and 2,589 program draws had the correct source frame. All 798 musical hits reached the corresponding insert, with a maximum of 20.21 ms. No frames were uploaded during these passages. The largest source error stayed within one 96 fps frame.

### Glass House verification

Two additional pairs of foreground Chrome runs compared the same 12 full 720p sources and Music Pulse setup. First the three inserts used the full frame. The second pair applied Fluted Glass only to far depth and Polar Glass only to the background, with full-frame Diffraction. Each row covers 30 seconds per app. Timing ends at WebGPU queue submission.

| Groove | Cuts | Full frame p95 / worst | With isolation p95 / worst | Map positions checked |
| --- | ---: | ---: | ---: | ---: |
| Straight | 62 | 17.97 / 18.81 ms | 17.73 / 18.89 ms | 1,170 |
| Swing | 62 | 17.86 / 18.53 ms | 17.92 / 19.42 ms | 1,205 |
| Dotted | 41 | 17.08 / 18.17 ms | 16.86 / 17.77 ms | 1,156 |

Each editor run set had 2,160 regular ticks, 165 changes, 855 musical attacks, 25,920 preview checks and zero new external video uploads. There were no dropped ticks, incorrect source frames, silent or late attacks, or band uniform mismatches. The isolated runs also checked the actual mask index against the selected 96 fps source PTS, the effect region and depth flag. All 3,531 matched. The 2,678 and 2,674 total program submissions include extra draws on attacks and cuts. These runs show the observed range on one machine. They do not establish a fixed cost or guarantee the same result on another GPU.

On this desktop a fresh 12-clip preparation took 20.89 seconds for depth and 46.04 seconds for people. This included initialization and download in a clean Chrome context. The bank represents 48.04 seconds of footage and 1,153 samples per pass. The two atlases together use about 118 MiB. A separate reload recovered all 12 depth maps in 0.24 seconds and all 12 mattes in 0.52 seconds with no inference download. Pressing Play during preparation interrupted the worker and preserved the finished clip.

The detailed scores distinguish regular 24 fps ticks from redraws on musical events. Frame Lab exposes its per-deck cache misses. The editor checks whether a resident frame was present at each draw and compares copied program timestamps with the scheduled frame. It does not expose a direct cache counter. In the two Glass House comparisons above, 64,224 resident checks found zero missing selections. All 16 repeated program timestamps matched the planned source frame. No adjacent regular ticks repeated, and no browser callback gap exceeded 100 ms. Each straight run had one gap between the initial picture and the next picture of 84.0 or 84.8 ms. Callbacks continued every 14–20 ms while the audible song clock stayed at zero, followed by the first scheduled 24 fps advance. These gaps are counted separately in the updated report.

With both passes active and all 12 clips loaded, the editor played at 1×, then 1.1× and back to 1×. The measured song-clock rates were 1.0030×, 1.1004× and 1.0022×. The engine returned from 137.442661 BPM to its original 124.947874 BPM, preserving fractional tempo even though the display rounds to 137 and 125. All 499 inspected program frames showed the expected source. The browser's audio analyser recorded an active signal throughout. A full reload in this window restored the 12 depth maps in 0.53 seconds and the 12 person mattes in 0.31 seconds.

### Final rack and control checks

All three chains played the same 12-source schedule. Each row combines straight, swung and dotted runs of 30 seconds each, with changes on every eligible 1 BT step and Music Pulse set to 40%. Glass House used both prepared passes. Each chain ran against fresh Frame Lab captures on matching media. Liquid Chrome was repeated after the stopped-monitor fix. Times end at browser queue submission.

| Chain | Editor ticks | Changes | Musical triggers | Program draws | Worst cut | Worst trigger |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Glass House with isolation | 2,160 | 165 | 855 | 2,681 | 19.04 ms | 19.83 ms |
| Liquid Chrome | 2,160 | 165 | 966 | 2,673 | 19.58 ms | 19.75 ms |
| Signal Press | 2,160 | 165 | 1,044 | 2,670 | 18.86 ms | 19.88 ms |

There were no missed ticks, wrong sources, late cuts, lost triggers or new video uploads during these passages. Glass House matched 3,543 mask positions. Each of its eight repeated program timestamps was scheduled. None occurred between consecutive regular ticks. The 2 gaps above 83.33 ms occurred between the picture at song time zero and the first advance. These measured 83.8 ms with Glass House and 86.6 ms with Liquid Chrome. Across all three chains, 96,288 resident checks found the expected frames. Playback was available 6.22 seconds after source import for Glass House and 5.38 seconds for Liquid Chrome. Opting in added 21.22 seconds of preparation for depth and 49.20 seconds for people across the twelve clips in a fresh browser.

In a clean Chrome context on the production preview, person isolation and depth took 4.22 and 3.41 seconds on the test clip. Reloading the project restored them in 0.12 and 0.02 seconds respectively. No video upload or repeated inference download was observed.

The desktop control check examined Timing, Perform, Arrange, expanded modulation, Auto Edit and Sentinel. It made 1,959 control checks across those states, including repeats. It checked the shared font, one-pixel limit and at most 50% opacity on visible control borders. RAND was centered to within a screen pixel in both views. All 16 ramp keys worked at each of 1,140, 1,440 and 1,920 pixels. Undo restored the curve and its selected key. Sentinel retained a changed MIDI part across views. Auto-map restored the defaults and Escape returned focus to the Sentinel button.

Switching from Perform to Arrange with the transport stopped used to show a black monitor when there were no new frames to submit. The monitor now copies the finished picture once, without advancing effects or the song. The test inspects the actual screenshot, excluding the program label. A separate scheduler test covers activation, resize and idle submission counts.

### Returning to Live Rack

The first stopped round trip used to rebuild the prepared frames. With the 12 Redline sources on this desktop it took 4.23 seconds into Live Rack and 3.92 seconds back. Three visible checks after the change measured 211–232 ms into Live Rack and 72–79 ms back. These include the Chrome click, UI change and ready check. They are separate from the cut timings above.

The new owner takes the finished textures only when the source, device, preload height and memory limit agree. The previous owner releases everything else. Across a round trip, the browser check followed all 12 actual bank objects. The decode and upload counts stayed the same and the 9.22 GiB moved between the two owners. A separate test covers an already prepared scene scheduled outside the current 12 slots.

The saved live clip survived a visit to the edit and a replay. The driver also saved a second workflow while Timing owned the monitor, changed the live program and then reloaded that file. Timing showed the edit and Live Rack returned to the stored clip. Tests cover missing, replaced, bypassed and reset sources.

A fresh 720p run with both maps enabled and the Glass House chain passed in both programs after the change. Frame Lab and Perform each captured 720 ticks per groove. Perform submitted 2,678 program draws, checked 32,136 deck frames and matched all 3,528 map positions. All 165 planned cuts and 855 musical hits landed within a 24 fps frame. The slowest cut reached submission in 19.06 ms and the slowest hit in 19.69 ms. No additional video uploads occurred during playback. Six repeat draws matched the planned holds. There were no repeats between regular ticks.

The first program image held for 86.1 ms in the straight run. Chrome continued to deliver animation callbacks during the hold. The first three callbacks reported song time zero, followed by the first picture change at 54.37 ms of song time. No regular tick was skipped. This cold run enabled Play after 5.46 seconds at the initial preview resolution. With 720p selected, cold depth preparation took 19.80 seconds and person preparation took 47.33 seconds across all twelve clips.

### First play and shader compilation

Earlier straight runs each missed one tick in the first second. On the first paired run the editor delivered 719 of 720 despite every cut and every musical hit landing on time. The browser callback gap was 57.8 ms at song time 0.592 s. The score keeps that as a failure.

The first vocal hit on this track was at 0.508844 s. A Chrome trace showed 48.4 ms in a WebGPU command-buffer flush on the GPU thread at the first active insert. It remained at the same point when the first cut moved to two beats and when the preload changed to 540p. Bypassing Output FX removed the long flush.

The editor now prepares the shared insert pipeline asynchronously during the normal module warmup. Images and uniform buffers remain lazy. The same trace at 540p and 720p showed no WebGPU task over 5.5 ms during startup playback. Maximum frame callback gaps were 25 ms and 30 ms respectively. The app driver also checks that the pipeline exists before the first Play. On the next paired run, the longest callback gap in the first straight passage was 21.9 ms. Its sampled queue completion p95 was 29.0 ms. Keep the first playback in the sample. A repeat alone can conceal compilation cost.

### Two-minute dotted run

Before the shader warmup change, the independent Frame Lab run delivered 2,980 draws and 166 changes. Its worst cut took 18.97 ms. On the same 120 seconds, Perform delivered all 2,880 ticks and 166 changes across the twelve 720p decks. Cut p95 was 17.90 ms, with 19.94 ms worst. There were 42,984 deck observations, 34,560 preview draws and 3,582 program draws. No stale copies, unexpected slots, incorrect speeds, extra uploads or missing ticks were recorded. Source error peaked at 10.4166 ms against a 10.4167 ms source frame. Browser work p95 was 1.1 ms. The sampled queue completion callback p95 was 8.4 ms.

The original playback without hit-driven redraws passed the cut and source checks yet 94 of its musical responses took over 41.67 ms. One vocal hit was overtaken. Replaying with a program draw on routed musical attacks produced the following results. The two original saved traces were scored against the same 1,201 hit times. Bypassed inserts, zero amounts and unselected sources do not request extra draws. The additional program work does not redraw the twelve previews.

| Music source | Insert | Hits | Over a frame | Silent or overtaken | p95 | Worst |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Drum stem | Ripple | 421 | 0 | 0 | 17.70 ms | 19.43 ms |
| Vocal stem | Light Sweep | 411 | 0 | 0 | 17.65 ms | 19.35 ms |
| Synth MIDI | Pixel Stretch | 369 | 0 | 0 | 17.73 ms | 19.89 ms |

Local evidence lives in `svelte/.artifacts/music-video/qa/`. To compare earlier and current responses from that folder use `bun ../../../scripts/score-output-attacks.mjs before-attacks/perform-DOT-120.json pre-warm-120/perform-DOT-120.json 120` and repeat with `pre-warm-120/perform-DOT-120.json` as both inputs.

The final two-minute repeat in a separate cold browser delivered 2,977 draws in Frame Lab and 3,560 in Beatsmaxxer. All 2,880 ticks and 166 changes were present in the editor. The worst cut reached the queue in 19.61 ms. All 1,201 musical responses reached their inserts in at most 20.34 ms. The comparison checked 42,720 source selections, including inactive decks. The final p95 for browser work was 1.3 ms. The sampled GPU completion callback p95 was 28.4 ms. The longest animation callback gap was 24.6 ms. No extra upload or stale frame was observed.

### Import without stems

In a fresh browser session the Song and Clips pickers imported the local 182.88-second recording and four 96 fps sources. The local analysis and play path took 1.95 s including selection of Live Stage. The worker estimated 124.94 BPM and 381 beats against a 125 BPM recording. Low, mid and high bands drove the three inserts. Applying Swing and then Live Pulse retained those routes and the song, and the replay showed all four clips from the resident banks. Auto Edit then created 56 cuts across twelve sections. No analysis upload was observed.

### Timing and export

The eight-bar audition spans the first red-to-black change at 69.625729 s. A live seek and play from 60 s exercised the same boundary with four rack settings. The Frame Lab scorer checked the first program selection after each planned change against the scene edit and verified the selected source frame. A separate check followed actual texture copy commands for each side of the edit and any history source.

| Rack | Draws | Checked views | On time | Selection p95 | Source error p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dry | 392 | 411 | 11 / 11 | 19.66 ms | 9.87 ms |
| Live Stage | 447 | 469 | 11 / 11 | 18.62 ms | 9.79 ms |
| Six inserts | 480 | 504 | 11 / 11 | 11.04 ms | 10.02 ms |
| Chain bypass | 387 | 406 | 11 / 11 | 19.75 ms | 9.98 ms |

Across the four 540p runs there were 1,706 GPU submissions for 1,706 program draws, down from two submissions per draw. Every checked view matched. No regular ticks were missing and no new external uploads occurred. The Timing figures measure selection at the song position. The Perform figures above include command encoding through submission. They cannot be compared directly.

After changing how the workspaces share prepared frames, the same test produced 393, 447, 481 and 390 draws respectively. All 44 cuts were on time. All 1,790 checked views matched, with no missed tick or new video upload. The longest animation callback gap was 23.8 ms.

The saved browser exports for Intercut dry, Intercut with musical inserts, and Jump cut each contain 369 frames of 1280×720 H.264 video at 24 fps. Their AAC bitstreams have identical SHA-256 hashes. The test media and browser exports are local artifacts.

Five more exports share the same eight-bar Intercut loop. The dry version, Glass House, Glass House with prepared isolation, Liquid Chrome and Signal Press all have 369 frames at 24 fps, exactly 15.375 seconds of 1280×720 H.264. With the same gain, all five have identical AAC payloads, including the isolated take exported after the tempo round trip.

### When tuning latency

- Check the first playback in a new window as well as a replay. Verify the input, preload and device match. A single first-use miss can hide behind a good p95.
- Keep the lowest preload that resolves the output on the target display. Compare resident bytes against actual headroom. A large cache trades memory for fewer stalls during fast changes.
- Keep output effects in the existing encoder. Check GPU completion and callback gaps with six inserts. Compare the actual image with the chain bypassed.
- Keep feature extraction and source preparation outside playback. Compare prepared and whole-frame inserts in foreground Chrome, including the first enabled frame and the bypass control.
- Measure speaker-to-display delay with external instrumentation before adding a global offset. The browser scores here measure command submission.

## Worktree audit at branch creation

**Integration update, 13 December 2026.** Commit `7f72b2b8` brings the scripts, measurements and findings from PRs #71–74 into this branch. The Windows study links back to the original evidence at its immutable commit. The new review adds no source video, screenshots, recordings or raw traces to Git. Section eligibility and active-bank indicators were checked against #26 in the current UI. The older branches and unpublished workspace changes remain available for recovery.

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
