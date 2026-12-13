# Beatsmaxxer Pro — Desktop (Tauri)

Windows-first desktop shell for Beatsmaxxer Pro. It is the same Svelte app the
web target ships, running in a Tauri window instead of a browser tab: identical
controls, rack model, and HTMLVideo → WebGPU playback path.

The shell adds things the browser cannot do — reading `.env` from disk,
calling Essentia Studio directly from Rust (bypassing CORS), and
checking, downloading, and installing signed desktop updates.

## Fresh machine setup (Windows)

`.env` is gitignored — copy secrets manually to each machine.

```bash
git clone https://github.com/gordo-v1su4/beatsmaxxer-pro.git
cd beatsmaxxer-pro
cp .env.example .env
bun install
bun run build
bun run dev:desktop
```

Release build: `bun run build:desktop` — output lands in
`desktop/src-tauri/target/release/bundle/`.

## Windows updates and releases

Every push to `main` publishes signed Windows installers and an in-app updater
release. CI assigns a version higher than both the repository version and the
latest published version, updating the build's manifests without a manual source
version bump. Builds include the current shared web UI and need no analysis
enable flag. Manual workflow runs build artifacts without publishing. Version
tags can still publish a specific version.

Version 0.2.0 is the first updater-enabled build. A 0.1.0 installation must be
upgraded once with the published `x64-setup.exe`; later releases can be applied
from the update control in the desktop top bar. The control checks on startup,
shows the available version, reports download progress, installs it, and
relaunches the app. It is not rendered in the browser build.

Updater artifacts are signed independently of Windows Authenticode signing.
The updater signature protects release integrity, but an unsigned installer may
still show a Windows SmartScreen reputation warning.

Release automation lives in
[`release.yml`](../.github/workflows/release.yml). A `v*` tag builds the Windows
NSIS and MSI installers, their updater signatures, and `latest.json` as a
published GitHub release. The updater endpoint follows the latest published release.

The signing material is intentionally outside this repository:

- private key: `%USERPROFILE%\.tauri\beatsmaxxer-pro.key`
- password backup: `%USERPROFILE%\.tauri\beatsmaxxer-pro.key.password`
- Actions secrets: `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

Back up both local files securely. Losing either prevents future versions from
updating installations that trust the current public key.

## Prerequisites

- Windows 10/11
- Visual Studio Build Tools with the **Desktop development with C++** workload
  (supplies the MSVC linker)
- WebView2 runtime — preinstalled on Windows 11
- Rust **1.88+** (`rust-toolchain.toml` at repo root)
- Bun (for the Svelte frontend build)

NSIS is downloaded automatically on the first `tauri build`, so the first
release build is slower than later ones.

### Runtime secrets (desktop dev)

Create a repo-root **`.env`** from [`.env.example`](../.env.example) — `dev-desktop.sh` loads it automatically.

> **`.env.example` has empty placeholders only.** Put real values in **`.env`** or **`.env.local`** at the repo root (git-ignored). The app never reads `.env.example`.

Set before `bun run dev:desktop` (or in `.env`):

| Variable | Required | Notes |
|----------|----------|-------|
| `ESSENTIA_API_BASE_URL` | For ANALYZE | Set in repo-root `.env` / `.env.local` (git-ignored); base URL for your hosted analysis API |
| `ESSENTIA_API_KEY` | For ANALYZE | Server-side key; Rust Studio submit/poll commands use it |
| `BMX_API_BASE_URL` | For Speedramp preparation | Canonical HTTPS origin of the hosted application, without a path; never the worker URL |

`ESSENTIA_ANALYSIS_ENABLED` is for the **web** Vite proxy only. Desktop Tauri reads `ESSENTIA_API_*` directly in Rust.

Installed builds read these variables from
`%APPDATA%\dev.beatsmaxxer.pro.desktop\.env`. Restart after changes. Desktop
uses the same full-song Studio result contract as the web: beat grid, onsets,
energy and song sections. Desktop sends original WAV or MP3 audio directly,
up to 256 MiB, through binary IPC and Rust. It does not truncate or re-encode
the song. The web upload path currently accepts MP3 up to 12,000,000 bytes.

**`.env` location:** repo root (`beatsmaxxer-pro/.env`), not `svelte/.env`. Restart after edits.

**Verify at startup:** `bun run dev:desktop` should print `[desktop] Essentia env loaded (https://…)`. The Tauri terminal also logs `[desktop] Essentia: configured (…)` when Rust sees both vars.

**Verify in the app:** open the WebView inspector (`F12`) → Console:

```js
await window.__TAURI__.core.invoke('essentia_configured')
// → true
```

If `true` but ANALYZE still fails, hover the **RHY** pill in the top bar — the tooltip shows the Rust error (network, 401, timeout, etc.).

## Commands

From repo root:

```bash
bun run build          # build svelte frontend first
bun run dev:desktop    # Tauri dev — Vite on :5175 + native shell
```

**Ports:** web dev uses **5174** (`bun run dev`); desktop Tauri dev uses **5175** so both can run side-by-side.

From `desktop/`:

```bash
bun install
bunx tauri dev
bunx tauri build
```

## Architecture

```text
svelte/build/          the built web app — controls, layout, rack, shaders, playback
desktop/src-tauri/     Tauri shell: window setup, .env loading, Essentia proxy
```

`tauri.conf.json` points `frontendDist` at `../../svelte/build`, so the desktop
app is always whatever the web build produced. There is no desktop-only
rendering path to keep in sync.

### IPC commands

| Command | Purpose |
|---------|---------|
| `essentia_configured` | Report whether both Essentia env vars are set |
| `submit_studio_analysis` | Upload the original full WAV or MP3 to Studio from Rust (no CORS) |
| `poll_studio_analysis` | Poll the submitted Studio job and return the shared result contract |
| `hosted_api_request` | Allowlisted gate/media requests through the configured application origin; session remains in Rust |
| `hosted_demo_request` | Read-only, bounded binary downloads of the public demo manifest and content-addressed media |
| `sentinel_send` | Send one OSC frame to the local Sentinel receiver on UDP port 9017 |

### Sentinel MIDI connection

Open **Sentinel** in the top bar to preview up to six MIDI parts and assign them to lighting groups. The web app previews the routing locally. In the desktop app, choose **Connect OSC** to send transport and MIDI hits over loopback. Check reception in the matching Sentinel scene. Closing the menu leaves the sender running. Choose **Disconnect** to stop sending while the song keeps playing. Routing and response settings are saved locally, and sending starts off each time the app opens.

### Installed desktop media service

Set `BMX_API_BASE_URL` in `%APPDATA%\dev.beatsmaxxer.pro.desktop\.env`
(Tauri's application configuration directory), then restart the app. Debug builds
also read repo-root `.env.local` and `.env`, in that order. Process environment
values take precedence. Release builds do not read the build machine's repo path.
No server address or credential is compiled into the installer.

The top WORKFLOW menu downloads the complete published demo from that same
application service, including its song, ten real clips, analysis/MIDI and
arrangement. These public files need no code; the client verifies their hashes
and sizes before replacing the current workflow. Prepared render downloads still
come from RustFS and pass the existing provenance/content checks.

Importing new media uses the existing access-code dialog. Enter the same code as
the hosted application. The native bridge retains the HttpOnly session in memory
for this app run; restart requires unlocking again. It supplies the configured
application Origin, keeps server authentication/origin checks intact, refuses
redirects, and allows only gate status/unlock, chunk upload, job lookup/create,
and failed-job retry. Gateway/worker credentials stay on the server.

Only low-frame-rate Speedramp sources use the remote preparation service. Original
video loading, Stutter, HTMLVideo/WebGPU playback and export stay local. Downloaded
renders retain the existing content-hash, provenance and measured >=96 FPS checks.

## Web vs desktop

| Target | Distribution | Playback |
|--------|--------------|----------|
| Web / Vercel | visit the URL | HTMLVideo → WebGPU |
| Desktop | download an installer per OS | HTMLVideo → WebGPU (same code) |

Tauri does not cross-compile: a Windows installer must be built on Windows, a
macOS one on a Mac. The release workflow
([`.github/workflows/release.yml`](../.github/workflows/release.yml)) builds
Windows on a GitHub runner when a `v*` tag is pushed.

macOS is not a current target. An earlier VideoToolbox/Metal native compositor
was removed in favour of shipping the web path everywhere; if a Mac build is
ever wanted, it should reuse this same webview path rather than reviving that.
