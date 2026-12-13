# Studio playback proof · 13 December 2026

The recordings and their audio stay on the review machine. This guide covers four desktop transport and effect recordings, seven workflow and comparison recordings, and the separate Frame Lab and editor measurements. The SHA-256 entries identify the exact files. Repeating the tests produces new files with different checksums.

## Desktop load, play and live changes

Open the local `svelte/.artifacts/music-video/showcase/index.html`. In **Portfolio pitch**, jump to **Key & pitch** at 28.84 s or **Tempo** at 33.65 s. Choose **Live controls** to see the full continuous take without titles. The pitch has edited highlights and graphics. Use the original takes and their event logs to evaluate speed and continuity.

All four desktop recordings show app revision `5398f85b2971669508e3d08c08f607393ebd53fd` in a visible Windows Chrome tab with hardware WebGPU. The additional level recorder and direct audio tap were checked in with the reproduction scripts in `20d03ef5feb060ee24e5f8fa2c0d9d10fc3039ca`. Both have the same `svelte/src` tree, `99502ae9aa8cabc1d3f0d638eaa807e6571baa9d`.

| Original | What to look for | Decoded pictures |
| --- | --- | ---: |
| `first-play.mp4` | One Workflow selection loads the song, MIDI, twelve shots and an edit with 72 cuts. Play starts, Intercut is selected and the view changes to Perform. | 769 |
| `live-glass.mp4` | Glass House over the chorus. The three graphic meters in the pitch use the measured insert amounts. | 231 |
| `transport.mp4` | Auto Edit from the chorus, key and pitch up, faster, restore pitch and key, slower, back to the original tempo. | 482 |
| `perform-transport.mp4` | The same controls while Live Pulse makes dotted quarter-note changes in Perform. | 485 |

**Time to play.** The desktop took **7.389 s** from selecting the local prepared preset to observing the song clock advance after clicking Play (9,544.5 − 2,155.4 ms on the recorder clock). All twelve decks were ready before Play. This run used the default 540p preload setting with a 16 GiB cap. It excludes the original preparation of the 96 fps sources, analysis, cold network transfer and app launch. It is a single run on this machine. The pitch shows that interval at normal speed.

**Transport.** The recording shows a switch from C to C♯, a one-semitone increase with Pitch and several tempo changes. The actual song rates were 1.0, 1.1, 1.0, 0.9 and 1.0 (124.95, 137.44, 124.95, 112.45 and 124.95 BPM). Each take had one Play and an intentional Stop at the end. No pause, seek or backwards song step occurred between them. Neither run missed a regular tick or selected a wrong source. The 24 Hz program clock, incoming source frame timestamps, browser animation callbacks and variable-rate tab recorder are different measurements.

| Mode | Picture changes | Program submissions | Animation samples | Worst selection delay | Longest wall gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| Timing, authored edit | 14 | 420 | 883 | 17.60 ms | 57.6 ms |
| Perform, dotted grid | 22 | 454 | 885 | 20.28 ms | 85.6 ms |

**Sound.** The Timing take also captured stereo directly from the app during the same performance. Before the first change and after the controls returned to neutral, the two windows matched the decoded song at 52.00 ms and 52.75 ms of offset. The difference was **0.75 ms** (correlations 0.968 and 0.988). No 10 ms block in the checked section was silent. The showcase uses the same stereo take with a constant alignment adjustment. The standalone Live controls file keeps the uninterrupted captured picture. The original tab audio is preserved separately. These numbers measure drift between the two windows and exclude the sound device and monitor.

A separate tone test measured the processor itself at 44.1 and 48 kHz. With the previous defaults, onset delay ranged from 121.93 to 135.02 ms. With the live configuration, it was 27.98 to 31.09 ms in the showcase range. The wider range test reached 43.02 ms. Perform starts on the dry path and warms the pitch reader on the playing timeline when it is needed.

**Live effects.** Across 224 observations, the peak values for Fluted, Polar and Grating were 0.965, 0.993 and 1.000. Their inputs were bass MIDI, the vocal stem and high-frequency FFT energy respectively. The pitch meters use these measurements from the same song passage.

<details>
<summary>Desktop SHA-256 entries by local folder under showcase</summary>

```text
first-play-1797178793163/
dd67ecd8853b1cb3075317cee027175e391eac0d9243176fd32b58a1631de335  first-play.webm
084a97fab789614db06e45651a287077afad827ae15a427eaf7b4acf5a9fe306  first-play.mp4
a54edded3362931cab4c31e2609c952de55b52239fd05a51ca7f76bf941a9fdb  first-play.json
73467cde3270a901fb36f2d595101695945d67e073c3210f034d082b5e121113  SHA256SUMS
245f3b71965ec54ff7cd33c3828c0c9110386a28de998ebc18da0bfde5a59cf6  positions.json

live-glass-1797179313919/
8c699c6a1b69da997775fe17f5a733d2f0d2266376b26b812bf998752fe4384f  live-glass.webm
9c1fc7bd4596144c2ca261afe72c85b41929446a140d202c8f2b3f1b9522fc5b  live-glass.mp4
226c34adb236c9b833656bb4edb54a5f3d88832f18b9a8cd76d8eb41837d7504  live-glass.json
efd62d10c5614145b1092d83c7f337fb99ef6ba1a5d1a932af17c4275e85df3e  SHA256SUMS
e8f748431564cc6f379dae7c07754a558b0fca56785b93b4df6a893bbd850632  inserts.json

transport-1797178940216/
d75a17282c81883c3474809c8e0b16128cd9d94b1fe5545463e4a727589836f7  transport.webm
45790916e31f044fc5fc5578f74ebbd5eb32d5a4b05d138b00784ecafda4b4c6  transport.mp4
2a47a30be6a92b9d103e50074ef03f6cf13d45eb316649ee8dafb5788b07a3b1  transport.json
f0c85de519ff51c5ffa6cfc2ef7d2083a6c0d8950d38c5d9a9a7dcfa3a9110e9  SHA256SUMS
efe889a4cf1113155fc21ee2e5fa3380d3abe85440a2eaab103f7ad3aad33310  positions.json
fe11b838b7d0d46098029c1c2dca353bf0857cf3eb5689116f8deb34feb26bc0  transport-direct.weba

perform-transport-1797178761674/
0a427ad58d5719488a81ca8dd792bcce61b3de8074b653cfb9ffc085fe8359c6  perform-transport.webm
52bcfbd338a29e77f7fb33847db19ee4b8a416def957aa00c69c7b412aea45f6  perform-transport.mp4
5f1521e4cb271d2c74fcbeff05dab509d63d43283c03d19de652fe5b3e83cdf4  perform-transport.json
14ad2eb3f0686aa75523848669b438e6b4a1d3a7d7eb431c793b34fef38e47ea  SHA256SUMS
c35edf5be63231c16bafa2da6e6ee8c70145b20e9f92ff6704b0909b9defc082  positions.json
```

</details>

### Local viewing copies

The 44.167 s presentation was assembled from the local recordings, an eight-bar export and the direct song signal. The 16∶10 and 16∶9 edits use the same audio track and 1,060 picture frames at 24 fps. The silent loop is a separate sequence of highlights. Only **Live Transport** uses the original variable frame spacing. All five MP4s decoded cleanly with increasing decode and presentation timestamps. On this 59 Hz display, the same Chrome player reported 97 dropped frames in an earlier 30 fps presentation and 8 in a full pass of the 24 fps version. Those are browser playback counts for an edited movie, separate from the live WebGPU results.

<details>
<summary>Viewing copies and bundles · SHA-256</summary>

```text
51990828b864cb2fa77c899b7a4f0353020c75132330f5a7adf170083f8811c7  Beatsmaxxer-Pro-V1SU4.mp4
8ebe8aa449703d1c5b7a0c1f437460ab3f8d1cf9891291d424098d6270960a83  Beatsmaxxer-Pro-1080p.mp4
8d30a02f391a071065b02b3f949175dd5ad9892dbc6b6245c00e2d93696d9047  Beatsmaxxer-Live-Transport.mp4
321c706547d40d106d7ba73a060be3067a1b445ce4c8c8b844b55865be7a4045  Beatsmaxxer-Pro-Loop.mp4
2e0f8711d2b8c5a534bc12e6fc9663b10569addb3e4760cc5e706d4a972e72c4  Beatsmaxxer-Pro-Master.mp4
0811c41d680a210d58ac770ba0fdf16395607a78811270be47ff98fb4176fa43  V1SU4/SHA256SUMS.txt
e1d5ab156d02260fe273fe8a26691aa29fb6365816102022262b1640cb8acd52  Beatsmaxxer-V1SU4.zip
02a7963b297bd61a2ed85bfdc947125674df84c38f7b13ac48c1f5cec6b5af71  Beatsmaxxer-11-workflows.zip
```

</details>

### Reproduce the desktop takes

Use the local catalog and foreground candidate server described under [Reproduce a new set](#reproduce-a-new-set-in-visible-chrome). Run each driver separately in `svelte` with `DEV_URL` set to the candidate. All Chrome runs use visible windows. The first four commands print the new local take directories.

```powershell
bun scripts/record-first-play.mjs
bun scripts/record-live-glass.mjs
bun scripts/record-live-transport.mjs
bun scripts/record-live-transport.mjs --perform
bun scripts/verify-pitch-worklet.mjs
```

For a fresh take, run the first verification command below once to make playback copies. For an existing take with a manifest, start with the second command. Substitute the take's own directory for `<run>`. Run the direct audio check on the Timing take with its `transport-direct.weba` file. Use the listed SHA-256 digests for the additional local evidence such as `positions.json`.

```powershell
$take = '.artifacts/music-video/showcase/transport-<run>'
bun scripts/verify-studio-recordings.mjs $take --prepare
bun scripts/verify-studio-recordings.mjs $take
bun scripts/verify-transport-audio.mjs $take
```

To check exports independently, set `$env:CHECK_EXPORTS = '1'`, run `bun scripts/verify-auto-edit.mjs`, then `bun scripts/verify-studio-exports.mjs`. The four downloads each had 369 distinct presentation times on the 24 fps grid from 0 to 15.333 s. All four had different pictures, byte-identical AAC and the same −24.125 ms song offset in three windows.

## Workflow recordings and listening comparison

The following seven workflow recordings predate the live pitch adjustment. The recording receipts identify each tested revision.

Open the local review folder's `index.html` or play the H.264/AAC files directly. The chapter buttons seek to the controls used during capture. All times below are elapsed recording time, rounded to the nearest second.

| Recording | Review points | Captured frames |
| --- | --- | ---: |
| `auto-edit.mp4` | 00:03 choose Workflow → 12 Shots / Auto Edit, 00:10 all decks ready, 00:17 preview, 00:18 resume, 00:21 Intercut, 00:30 wardrobe change, 00:34 Arrange | 922 |
| `output-fx.mp4` | 00:03 Perform, 00:06 Glass House, 00:10 Punch, 00:12 compare, 00:17 Signal Press, 00:21 Live Stage, 00:25 route Pixel Stretch to synth MIDI, 00:29 return to Timing with the same cut list | 811 |
| `live-pulse.mp4` | 00:03 Cuts & Timing, 00:06 Time Remapping, 00:11 straight, 00:15 swing, 00:19 dotted, 00:23 tempo up, 00:27 restore tempo, 00:30 Sentinel MIDI routing | 609 |
| `arrangement.mp4` | 00:00 split and merge, 00:04 record, 00:11 move and delete marks, cancel and confirm a conflict, 00:17 assign chorus, 00:24 arm loop, 00:33 replay in Perform | 728 |
| `banks.mp4` | 00:01 assign Intro, 00:04 Verse, 00:06 Empty, 00:08 loop Intro, 00:34 release loop, 00:57 Verse entry, 01:00 empty bank, 01:02 manual cut, 01:05 unavailable replacement | 1,793 |
| `main.mp4` | Two dry listens from 36.82 seconds of the song. Repeat at 00:09. | 469 |
| `candidate.mp4` | The same starting point, framing, media, MIDI parts, tempo and linear rack order. Repeat at 00:09. | 507 |

Chrome 158.0.8127.109 used the visible hardware WebGPU path on Windows. The recorder checked its own tab handle, focus and visibility. Each receipt lists the commit, source hashes, action times, song positions, selected source and original SHA-256. All working trees reported clean at capture. Main used the baseline code with the candidate's external driver. The five 12-shot workflows share the same prepared media. The two dry passes use the original ten-source Complete Perform Demo for compatibility with main.

| Scope | Git object |
| --- | --- |
| Main under test | `02d0fd4b7fef36e52d79720bb2a88f8d37f18c64` |
| Candidate, Auto Edit, Live Pulse, Arrange and dry driver | `b174da92da5418d4f91f75863aab90ee101207ba` |
| Bank capture driver | `163de57dfb031663ec9c73a24f37a130d159398d` |
| FX capture driver | `1847799fb8099a307e39c57d35fedbd5e12031e3` |
| Identical `svelte/src` tree in the three candidate revisions | `737ba164a3e8fbe7378d9e4a9b7e0bc8d9c16f0b` |

The bank and FX revisions change only the proof scripts. The first FX recording ended with 0.92 s of idle, audio-only tail and failed the duration gate. Its replacement ends shortly after Stop. The same duration gate passed for all seven raw WebMs and their MP4 copies. Every copy preserved the frame count and picture timestamp span. All 5,839 captured frames decoded with 48 kHz stereo tracks. A four-sample-per-second check found no blank tab images. Chrome tab recording has variable frame spacing, especially when static controls stop changing. Use the separate playback measurements below for timing.

### Matched main and candidate runs

The matched test spans 36.82–44.82 seconds, with the bank change at 40.82. The original ten 720p banks needed 12.085 GiB on main. The driver raised main's 12 GiB ceiling to 16 GiB in memory for this comparison. The candidate used its shipped 16 GiB setting and 12.119 GiB of bank storage. Both used an 854 × 480 Program canvas, 24 fps, the same 124.948 BPM source and the measured grid. Both started on S0. Bass, synth and vocal MIDI parts drove the cuts, with rack and section effect mixes at zero.

| Per run | Main 1 / 2 | Candidate 1 / 2 |
| --- | --- | --- |
| MIDI changes | 32 / 32 | 10 / 10 |
| Minimum spacing including the bank boundary | 0.227 / 0.227 beats | 1.019 / 1.019 beats |
| Median spacing | 0.271 / 0.272 beats | 1.498 / 1.498 beats |
| First chorus draw, song seconds | 40.831 / 40.840 | 40.830 / 40.832 |
| Worst original cue to submitted Program draw | 31.62 / 37.03 ms | 16.16 / 14.65 ms |
| Regular 24 Hz ticks present | 192 / 192 | 192 / 192 |
| Repeated source timestamps on consecutive regular ticks | 9 / 7 | 0 / 1 |
| Queue submissions | 2,830 / 2,818 | 200 / 201 |

Separately, `verify-dry-recordings.mjs` decodes the Program rectangle of every captured frame in both passes, reduces it to a 24 × 14 luminance pattern and searches all ten original clips. The slot decision uses only image content. With the initial picture excluded, each main pass showed 33 changes and each candidate pass showed 11, including the bank change. The lowest normalized match in either candidate pass exceeded 0.96. The first recorded chorus pictures occur at MP4 times 4.376 and 13.187 s on main, and 4.333 and 12.869 s on the candidate. The second play starts at different file times. These are positions within each recording, so subtracting one MP4 timestamp from another would give a misleading latency comparison.

The candidate picked the same original MIDI cues after seeking. In order, the times were 36.962, 37.681, 38.274, 39.118, 39.837, 41.524, 42.592, 43.436, 43.925 and 44.634 seconds. Zero-based manifest indices at those cues were 1, 2, 3, 4, 0, 6, 7, 8, 9 and 5. The independent bank entry falls between the fifth and sixth cue. The linear order is fixed, while the actual cue count and resulting shots differ. Main varied on replay. Repeats in this comparison are unclassified. All four runs had the expected submitted source and atlas timestamps, no active-play uploads and no missing video ticks. All 16 analyser windows matched the decoded song at 0 ms offset. These bounds end at browser submission. They do not measure monitor scanout or speaker latency. The owner still decides which cadence feels better.

At `163de57d`, the separate 182.88 s dry ARMED pass used all 12 prepared shots. The 381-beat grid starts at zero. All 79 authored positions appeared, including the opening shot, across 13 sections and two banks. There were 4,436 Program draws, 4,437 image samples, zero blank samples, zero probe errors and zero new external video uploads. Playback, seeks, loop wraps, REC occupancy at the wrap, recorded trigger edits and cancellation before replacement were exercised through the editor. The bank test used slots 0–2 for Intro and 2–4 for Verse. All twelve resident clip objects and ramp settings survived the change. Empty and unavailable groups held the current picture and accepted a manual cut.

### Twelve-deck benchmark

At `20d03ef5`, fresh paired runs used all twelve 720p sources and Music Pulse at 40%. Beat Grid, linear order, one beat and zero skip requested every eligible change. The rack used 17,643,110,400 bytes of the 20 GiB allowance on this desktop. All four runs were made without the screen recorder. Frame Lab ran first and the actual editor ran second. Each row covers the duration shown in **each** app.

| Groove | Seconds | Cuts | Ticks in each app | Worst cut, Lab / editor | Musical hits | Worst FX response |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| straight | 30 | 62 | 720 | 18.72 / 17.99 ms | 266 | 19.13 ms |
| swing | 30 | 62 | 720 | 17.75 / 18.83 ms | 266 | 19.45 ms |
| dotted | 30 | 41 | 720 | 19.59 / 17.58 ms | 266 | 20.38 ms |
| dotted | 120 | 166 | 2880 | 18.74 / 20.36 ms | 1201 | 19.66 ms |

Across 331 scheduled changes and 1,999 measured attacks, the editor had no missed or late selections, silent effects, missing regular ticks, stale texture copies or unexplained repeats. Ripple followed the drum stem, Light Sweep followed the vocal stem and Pixel Stretch used the synth MIDI part. Two intervals between draws exceeded two ticks. The largest was 84.2 ms. Draw gaps are measured separately from the presence of song-clock ticks. Results apply to this desktop.

### Six musical cut inputs

In a visible Chrome window with hardware WebGPU, load **12 Shots / Live Pulse**. In **Cuts & Timing**, select each input in the table. Start from slot zero and play the opening twelve seconds each time. Keep the default Live Pulse effects enabled. The **Finish FX** rule can hold an active shot past an eligible event. The event count for the whole song and the actual number of changes in this window answer different questions.

From `svelte` with `DEV_URL` set as below, run `bun scripts/verify-perform-inputs.mjs`. The script opens a fresh Chrome profile and uses the editor controls. It reads the original source events and the schedule passed to the audio engine, then compares each observed change with its cue and first Program draw. Reports and control screenshots stay in `.artifacts/music-video/qa/`. A focus loss fails the test.

| Input | Song events | Eligible cues | 12 s changes | Closest pair in beats | Worst cue to draw |
| --- | ---: | ---: | ---: | ---: | ---: |
| MIDI notes | 1,433 | 245 | 5 | 1.51 | 16.29 ms |
| Mix onsets | 942 | 241 | 6 | 1.50 | 16.12 ms |
| Vocal onsets | 630 | 225 | 5 | 1.27 | 17.51 ms |
| Stem onsets | 1,839 | 242 | 5 | 1.25 | 9.66 ms |
| Vocal phrase starts | 40 | 37 | 4 | 2.24 | 15.04 ms |
| RMS peaks | 372 | 204 | 5 | 1.10 | 10.38 ms |

Both passes matched all 30 observed changes with their source events. The initial run covered 2,022 Program draws with a worst cue-to-draw interval of 18.01 ms. The table shows the repeat with the checked-in driver, covering 2,003 draws. All 1,194 scheduled cues retained original event times. Every sampled Program draw used the selected resident frame. Bank decode and upload counts held steady. These checks measure the application through the draw call. The listener judges which accents suit the track.

### Desktop capacity

The prepared workflow defaults to 540p at 96 fps. The 12 banks used about 9.22 GiB before driver and display allocations. Full 720p used 16.43 GiB in the paired test. A 20 GiB allowance for the banks leaves room for this set on the test desktop. It does not describe the graphics memory needed by every project. Use the preload selector and ready counter before playback. Rebuilding at a lower size can make room for the whole set. See [preparation and memory](web-music-video.md#two-local-redline-workflows) and the [platform probe](../research/webgpu-capabilities/README.md). The 12-deck result applies to this Windows RTX 5090 and Chrome. The probe tests features on other surfaces without establishing their sustained playback capacity.

### Linux sequencer smoke test

The GitHub Actions job runs the committed cloud fixtures in a Chrome window under Xvfb. The first run checks ARM autoload with autoplay enabled. The next two runs wait for the resident clips, song and rhythm, then open Arrange and start playback. The cut test requires sequencer motion and an actual Program change. The loop test checks the return position and recording while armed. Trigger placement and recording have separate runs.

The Linux software renderer has a larger time allowance for cold Vulkan compilation. This job checks function only. The playback timings and screen recordings above come from foreground Chrome with hardware WebGPU. No software-rendered result qualifies as desktop latency evidence.

## What the issue review covers

| Issue | Result on the review branch | Remaining decision |
| --- | --- | --- |
| #24 | A matched dry comparison, source and queue timing, MIDI and audio inputs, speed readouts, independent ramps and the sustained twelve-deck run. | Listen to the two dry passes at the chorus. Musical preference and broader hardware qualification remain open. |
| #25 | Grid, seek, ARMED playback, loop, REC, trigger placement, commit and collision handling exercised in the editor. The full song and the short edits have separate checks. | Review downstream of the cadence decision. |
| #26 | Section eligibility, shared slots, held frames on empty groups, manual picks and ramp retention. | Review the behavior with the selected cadence. |
| #63 and #57 | T3 studies #71–74 incorporated at `7f72b2b8`. The Timing export repair from #75 is already in the baseline. | Check the merged revision on the intended platforms, reconcile the tracker and preserve recovery points. |
| #76 | The research shutter stays in its existing prototype. | Separate design review before adoption. |

This draft covers the web app on desktop. Mobile retains its own controls. The Windows smoke test builds unsigned debug installers with a command-local override for updater artifacts. Release signing and update settings are unchanged. The recordings show the browser version. None of these results constitutes approval to release or publish footage.

## Verify the eleven recordings

The local review folder is `svelte/.artifacts/music-video/recordings/studio-13dec`. Its player can check selected files locally. For independent verification, compare the SHA-256 of the entire `SHA256SUMS` file to this value, then verify the 33 listed files and decode the recordings again. Run from `svelte` in PowerShell with Bun, FFmpeg and FFprobe on PATH.

```powershell
$proof = '.artifacts/music-video/recordings/studio-13dec'
$expected = 'f4eece564e5d64cf2104d1a5f53a8b4fa3f652d176990f4dfd605dd49f79252f'
if ((Get-FileHash (Join-Path $proof 'SHA256SUMS') -Algorithm SHA256).Hash -ne $expected) {
  throw 'Unexpected recording manifest'
}
bun scripts/verify-studio-recordings.mjs $proof
if ($LASTEXITCODE -ne 0) { throw 'Recording verification failed' }
bun scripts/verify-dry-recordings.mjs $proof
if ($LASTEXITCODE -ne 0) { throw 'Recorded picture verification failed' }
```

The combined manifest covers 33 files. The twelve entries for the four desktop takes appear above. The remaining 21 are listed below. The older seven-recording set in `recordings/proof-b174da92` uses its own manifest with SHA-256 `956ae2916a3e9baf8838dbf3e216dae4b8e536dbc4f41ef98abd324c16314adf`. The combined folder also contains the direct stereo take, three position logs and the insert levels. To avoid filename collisions, the first-play and Perform position logs are named `first-play-positions.json` and `perform-positions.json`. They have the same bytes as the originals in the desktop list.

The verifier checks the raw capture against the receipt, rejects a dirty checkout at capture and checks the playback copy against the original and manifest. The JSON receipt contains the action log. The extra `decoded.json` contains derived measurements. The player itself is a local convenience. The checksum set covers the recordings and receipts.

<details>
<summary>Original workflow set · 21 SHA-256 entries</summary>

```text
342b66783215302961652ae2b9693cad9bcf82bbe630a08a530e5dad747cda5f  arrangement.webm
f350cb5fb961257807517c994427eff4bbd785582211682b93666c79fb439071  arrangement.mp4
1a9564f1dfb082e2a2163389d59f0b027db89e4ef66181b64d6b150c93154f85  arrangement.json
09a159f5418edd1301d82c88a8307c2178dd5192410418f3366d4d34fc936e78  auto-edit.webm
e43a7147bef1ac0bb449c10ece44dc5936304e26b41fb1d37795131a3bf8fdcc  auto-edit.mp4
a5e7ea0872aaa18f1e2bd6c79716a27c0d615c14be593510108db9318e87065a  auto-edit.json
8f86fc44ff1d39a5e15ae1bbd077a4dc98b36c7e352a4e47f59417dfc9dcbd33  banks.webm
f7233e421dd13116ac7c2210134bdcfc6f24286a63b248962bf07dc2dfeae214  banks.mp4
8a27596b93927f2a722225aa4112a604e600652c77a527a94bbe8ac58da3ae37  banks.json
df482e80e137e3f24d981f2c5a9972a32a4f9b5e5f2f0d1404bd562ace8c3ba3  candidate.webm
c327d674619e73f1dcd348c97b242722ca7814693c3312a359f7bc8de30255c3  candidate.mp4
56adc252df8b34322323992ffeacc740c7577f973f977c81616fa37f91205eb5  candidate.json
8c0a399f15dd1013b13b25ee7a8f0fe1c94304ce8b7d8c59342fa7371bc158f0  live-pulse.webm
40c53a068a80551e64f85a4a1ff6966218e05cae2802aa73c42a490a6dd5d10d  live-pulse.mp4
89a557a8739946bf1848c4d2a452fff107ad5caa6303b5cc874a001c71a427c8  live-pulse.json
8d50c24b208ed0c58f5824e78064fef615519bf07582fac4e1f8ffdeaa860a2c  main.webm
8d2308cf7dd034ddc12986896f6c309ca354590c939b753559eaf790e060911d  main.mp4
560e3f8e016369815fd22d3ee4188ae1533b957b05a4eeb4fc23c81430ee441d  main.json
237a64893e923b174908476d5339f4d7a74d3ea19d0ab6bd61f17301cff7b047  output-fx.webm
9da09f6dd2b073ef28c35889098f2afc05ab6fdfe46be22d644b005ba9807c03  output-fx.mp4
2aab9f5e85f0a911903b45dc777714f9420490b14b9c34b5b32747daf83ca44f  output-fx.json
```

</details>

## Reproduce a new set in visible Chrome

The desktop web test needs Chrome with hardware WebGPU, enough GPU memory for the selected preload size, Bun, FFmpeg and FFprobe. Use a clean checkout of this branch. The workflows require the authorized local media. The repository supplies the input checksums and drivers. It does not contain the song, MIDI, prepared clips, captured tab audio or screen recordings.

1. Under the candidate's `svelte/.artifacts/demo-media`, provide the local demo catalog with its manifest, song, analysis, MIDI and ten original sources. Put the matching twelve prepared 1280 × 720, 96 fps files under `svelte/.artifacts/music-video/prepared`. The filenames and digests are in [selects.json](../../svelte/src/lib/studio/selects.json). The recorder checks input digests and aborts on a mismatch.
2. From the candidate repo root, run `bun install --frozen-lockfile`. In `svelte`, launch `bun run dev --host 127.0.0.1 --port 5187 --strictPort`. For the dry comparison, use a separate clean copy of the pinned main revision, with its own dependencies. Set `DEMO_MEDIA_ROOT` to the absolute path of the same demo catalog directory in its shell and run the same Vite command in that copy's `svelte` on port 54187. Verify `git rev-parse HEAD` in both copies. The baseline revision variable below records the identity of the separate app. The measured run used a Git archive of that exact commit.
3. From the candidate's `svelte` directory, run these commands in a third PowerShell window. Keep each opened window in front. The drivers use one visible profile at a time. Chrome selects only the named app tab and captures its audio. Losing focus or capturing another surface fails the recording.

```powershell
$env:DEV_URL = 'http://127.0.0.1:5187/'
$env:MAIN_URL = 'http://127.0.0.1:54187/'
$env:MAIN_REVISION = '02d0fd4b7fef36e52d79720bb2a88f8d37f18c64'
bun scripts/record-studio-workflows.mjs dry auto-edit output-fx live-pulse
if ($LASTEXITCODE -ne 0) { throw 'Studio recording failed' }
$env:RECORD_STUDIO = '1'
bun scripts/verify-arrangement-session.mjs
if ($LASTEXITCODE -ne 0) { throw 'Arrange recording failed' }
bun scripts/verify-section-groups.mjs
if ($LASTEXITCODE -ne 0) { throw 'Bank recording failed' }
Remove-Item Env:RECORD_STUDIO
```

4. Use the printed folders under `.artifacts/music-video/`. The first command writes to `recordings/<run>`. The other two write under `qa/arrangement-<run>` and `qa/banks-<run>`. To rebuild the seven-recording workflow set, copy only the seven WebMs and their seven matching JSON receipts into a **new**, empty folder under `recordings/`. To build the eleven-recording set, include the four desktop WebMs and their four JSON receipts before preparing the folder. Keep the additional position logs, insert measurements and direct audio with the individual takes for the transport verification above. Use the actual run folder in place of `fresh` below. Preparing a set writes the MP4s, `SHA256SUMS` and `decoded.json` once. Checking the set a second time is read-only.

```powershell
$proof = '.artifacts/music-video/recordings/fresh'
bun scripts/verify-studio-recordings.mjs $proof --prepare
if ($LASTEXITCODE -ne 0) { throw 'Decode or conversion failed' }
bun scripts/verify-studio-recordings.mjs $proof
if ($LASTEXITCODE -ne 0) { throw 'Digest or stream verification failed' }
```

5. For the separate full song, set `FULL_SONG=1` without `RECORD_STUDIO` and run `bun scripts/verify-arrangement-session.mjs`. Review `report.json` in the new Arrange folder. For the cue log and audio offsets see `qa/dry-cadence/<run>/summary.json` and the corresponding per-pass traces. The full-song check exports the take, sets section mixes to zero in a local test copy, reloads it and plays from the beginning. The normal workflow files stay intact.
6. Run [the paired Frame Lab procedure](web-music-video.md#reproducing-the-checks) separately. Keep screen capture off for the timing measurements. Frame Lab is a separate checkout with its twelve-deck driver. Studio controls and loop export checks also run directly in this project.

The recordings, sources, screenshots, playback traces and review player remain local. Only this text, digests and the repro scripts belong in the public review.
