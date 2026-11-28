# Beatsmaxxer Pro — domain context

Browser-native **audio-reactive video FX rack** with a beat-quantized **PGM** (program monitor). One SvelteKit 5 + WebGPU engine; three runtime surfaces (see [Platforms](#three-platforms)).

**Product north star:** Cable Guy–style VST plugins for video — modular effects, instant visual feedback, beat-quantized cuts, effortless perform UX. Realtime and visually cool; zero-flash PGM switches are the top reliability bar.

**Toolchain:** `bun` for JS/TS. **WebGPU/WGSL only** at runtime — no WebGL, Three.js, or alternate renderer fallback. (`fxlab` uses WebGL2 + SwiftShader headless for CI shader sheets only.)

## Glossary

| Term | Meaning |
|------|---------|
| **Rack** | Ten stable slot IDs (`top-0`…`top-4`, `bottom-0`…`bottom-4`); each slot owns its clip and video source |
| **Workspace** | PERFORM (effect rack), TIMING (RAMP/STUTTER decks), or ARRANGE (timeline editor for whichever playback workspace it was opened from) |
| **Deck** | One TIMING slot S0–S9: a clip plus its RAMP or STUTTER settings |
| **Take** | One REC pass over the song or a loop section |
| **Deck snapshot** | The deck settings and clip set captured for a section's take, used to reproduce it during PLAY |
| **RAND** | Selects a random deck at the next configured quantize boundary; a landed hand cut restarts its interval |
| **Module** | Catalog effect (19 WGSL modules) assigned to a slot; hot-swapping a module does not reload the slot's video |
| **PGM** | Program monitor — one canvas (`pgm`) showing the on-air slot through the selected module's shader |
| **Resident playback** | Clip playback from frames already loaded into WebGPU textures. A cut selects among those prepared frames. |
| **Musical trigger** | A selected musical event that can cause an automatic cut, such as a vocal note, instrument note, beat or analyzed onset. Its timing can fall between beats. |
| **Manual pick** | An operator's keypad or mouse selection of a Program source. During playback, it queues for the next bar boundary. |
| **PgmDirector** | Perform/beat-mode PGM scheduling via `AudioEngine.configurePgmSchedule()`. Timing MIDI/audio source bursts are selected by `TimingRuntime` against the audio transport; queued manual cuts and recorded-take playback take priority. |
| **Slot ID** | Stable media owner (`top-0`, etc.); do not confuse with module ID |
| **MobileShell** | Phone UI (`svelte/src/lib/mobile/`) — one stage canvas, not the full rack |
| **AppLoop** | Single rAF driver for `WebGpuEngine` + transport |
| **Essentia** | Offline rhythm analysis (hosted API); Web Audio is live fallback |
| **Interpolation worker** | Optional serial GPU preparation service: NVDEC → CUDA RIFE → NVENC; RustFS stores source/render/provenance. Its GPU process exits after each job, releasing VRAM. No CPU pixel-processing fallback. |
| **Arrangement** | Song-length structure: sections (bars, module banks, 16-step patterns) unrolled to sixteenth-note **cuts** on the timeline |
| **Sequencer (armed)** | While transport plays with ARMED on, beat-quantized PGM cuts driven by the arrangement **cut** list (not manual PGM alone) |
| **Cut** | One sixteenth-note step in the song mapped to a rack **slot index** (0–9), resolved to whichever module occupies that slot when the cut fires |
| **Trigger mark** | A wall-clock record of an effect **trigger** fire on a slot during REC; distinct from a quantized **cut** until explicitly converted or edited onto the grid |
| **Loop region** | A wall-clock span (`startSeconds`–`endSeconds`) for isolated rehearsal; transport seeks back to the start when playback passes the end |

Avoid: calling the rack "channels" interchangeably with "modules" without saying which owns the video. Avoid **sequencer** for the 16-step groove grid alone — say **pattern** (within a section) or **cut list** (whole song).

## Three platforms

One bundle; two switches:

1. **`detectRuntime()`** — `'web'` (browser) or `'tauri'` (desktop Windows app, WebView2)
2. **`isMobileShell`** — full rack vs `MobileShell` (viewport / `?mobile=1`)

| # | Surface | Host | UI | Key policy |
|---|---------|------|-----|------------|
| 1 | Desktop Windows app | Tauri + WebView2 | Full rack | 24 fps previews and Program, `interactive` audio, persistent video texture copy |
| 2 | Web app | Chrome/Edge desktop | Full rack | 24 fps previews and Program, `importExternalTexture` path |
| 3 | Mobile web | Chrome on phone | MobileShell | 1 canvas, `playback` audio, lifecycle/HTTPS critical |

**Not three codebases.** Rust in `desktop/` is shell only (window, `.env`, Essentia HTTP, updater) — not a native GPU compositor.

Canonical map: [`docs/research/webgpu-peers/PLATFORMS.md`](docs/research/webgpu-peers/PLATFORMS.md).

## Runtime ownership

| Concern | Owner |
|---------|--------|
| GPU submission | `WebGpuEngine` |
| Cadence | `AppLoop` |
| Beat-quantized PGM | `PgmDirector` |
| Clips / videos | `MediaRuntime`, `VideoPool` |
| Audio + schedule | `AudioEngine` |
| Shell pick | `+page.svelte` + `mobileEnv.ts` |
| Tauri policy | `desktopPerformance.ts`, `shouldUsePersistentVideoTexture()` |

Full detail: [`svelte/docs/ARCHITECTURE.md`](svelte/docs/ARCHITECTURE.md).

## Active research (WebGPU peers)

Work lives under [`docs/research/webgpu-peers/`](docs/research/webgpu-peers/):

- **Committed:** `README.md` (index + verdict), `STACK-SCORECARD.md`, `PLATFORMS.md`, desktop/mobile lanes, `analyses/`
- **Local only:** `repos/` (gitignored clones) — run `clone-peers.ps1` locally

**Continue here:** [`docs/agents/continuity.md`](docs/agents/continuity.md).

## Branches

- **`main`** — web app, shared engine and the Tauri desktop shell; desktop releases are cut from `main` by pushing a `v*` tag
