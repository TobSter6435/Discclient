# Discclient

A clean, minimal, ultra-fast, zero-telemetry Discord desktop client built with **React**, **TypeScript**, **Rust**, and **Tauri v2**.

> **Status:** `v0.4.0` — Full native Rust Voice Engine (Voice Gateway v8 + **DAVE v1 E2EE** + **RNNoise** + Studio Clean Mic Boost), zero-API-key **Voicemod Tuna** & local Soundboard, Native Wayland Screensharing + Multi-Popout Windows, built-in **OneNote-style Interactive Whiteboard**, interactive Bot Message Components & Server Slash Commands, backed by an embedded SQLite (`WAL` + `FTS5`) 0ms cache engine.

## Highlights

- **Zero Client Telemetry:** No analytics, tracking, or background bloat. Credentials stay strictly inside Rust (`AppData` `0600` + OS keyring mirror) and are never exposed to the WebView frontend.
- **Native Rust Voice Engine + DAVE v1 E2EE (`voice.rs`):**
  - Connects to Discord Voice Gateway **v8** with modern AEAD RTP transport (`aead_xchacha20_poly1305_rtpsize` / `aead_aes256_gcm_rtpsize`) and **Discord DAVE v1 End-to-End Encryption (OpenMLS via `davey`)**.
  - Ultra-low-latency `cpal` + Opus 48 kHz audio pipeline with hot-swappable devices, built-in **RNNoise (`nnnoiseless`)** local noise suppression, adaptive VAD / Push-to-Talk, **Live Mic Test** loopback, **Studio Clean Mic Boost (`0 dB` to `+18 dB`)**, and **0%–400% Clean Per-User Volume Boost** (fast-attack compressor + soft-knee peak limiter running *after* RNNoise so quiet mics get loud without clipping).
  - Non-blocking call navigation: freely browse servers, channels, DMs, tabs, and `Ctrl+K` while staying in call, with a pinned **Voice Connection Bar** and floating bottom-right **Mini Call Pill**.
- **Built-In Soundboard & Voicemod Tuna (`soundboard` + `voicemod.rs`):**
  - Search and play **500,000+ community sounds** straight from Voicemod Tuna with zero API keys or logins, with 1-click save to your local soundboard (`AppData/soundboard/`).
  - Import custom `.mp3`/`.wav`/`.ogg` clips decoded in pure Rust (`symphonia`) and mixed directly into the outgoing Opus stream, plus an optional local Voicemod Desktop WebSocket bridge.
- **Screenshare, Multi-Popout Windows & OneNote-Style Whiteboard (`media_stream.rs`, `CallStage.tsx`, `WhiteboardSurface.tsx`):**
  - Single-step compact Screenshare popover (`720p`/`1080p`/`Source`, `15`/`30`/`60` FPS) with native Linux Wayland capture (`grim`/`slurp` + `niri`) and independent **Multi-Popout Stream Windows** (`Always-on-Top`, Fit/Fill/Zoom, Fullscreen, Dock Back).
  - Built-in **Interactive Whiteboard** with crisp white paper by default (`Blank`, `Grid`, `Ruled`, `Dots`, plus Dark Board toggle), multi-page notebook tabs, infinite pan & zoom, **Pen**, **Highlighter**, **Stroke Eraser**, **Select & Move**, **Line/Arrow/Rectangle/Ellipse** shapes, **Text Boxes**, pastel **Sticky Notes**, **Laser Pointer**, 60-step Undo/Redo, Copy to Clipboard, Save PNG, and live Pop Out sync.
- **Bot Interactions & Server Slash Commands:**
  - Full interactive **Bot Message Components** (Primary, Secondary, Success, Danger, and Link buttons with custom/unicode emojis, plus Select Menus) dispatched via `POST /interactions` with the live Gateway `session_id`.
  - Instant server-specific **`/` Slash Command** autocomplete with background pre-warming, bot icons, expanded **subcommands & subcommand groups**, and choice/boolean option dropdowns.
- **0ms-Latency Engine (SQLite + FTS5 + Virtualization):**
  - Embedded `rusqlite` (`bundled` + `WAL` + `FTS5`) database (`AppData/cache.db`) with **50 ms hover prefetch**, virtualized 60 fps timelines, instant local **FTS5** search, and zero-lag localized composer input.
- **Signature Daily-Driver Features:**
  - **Native Desktop Voice Messages:** Record with live waveform, Pause/Resume, Preview, pure-Rust WebM→Ogg/Opus remuxing, and 1-click `.ogg` download.
  - **Split-View Chats** (`Shift+Click`), **Local Bookmarks (`Ctrl+B`)**, **Unified Fast Inbox (`Ctrl+I`)**, **Smart Auto-Compression** (`<10 MB` non-Nitro upload), **Offline Action Queue**, **Persistent SQLite Message Logger** (crimson deleted messages with 1-click inline `×` dismiss + edit history accordions), and an opt-in `0600` IPC **Developer Terminal CLI**.
  - **Live Visual Edit Mode (`Ctrl+Shift+E`) & Full Settings (`Ctrl+,`):** Click-to-style and drag-to-reorder directly on top of the live client, **Theme Studio**, **Two-Layer Profile Customization** (Synced Discord Profile + unlimited local overrides for yourself and any other user), and a **Modular Plugin Registry** with one-click **Vanilla Mode**.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite
- **Backend / Core:** Rust (`cpal`, `opus`, `nnnoiseless`, `davey`, `symphonia`, `rusqlite` bundled + FTS5, `reqwest`, `tokio-tungstenite`, `flate2`, `keyring`)
- **Desktop Framework:** Tauri v2

## Quick Start

### Prerequisites
- **Node.js 20+** and **npm**
- **Rust** stable toolchain (`rustup default stable`)
- Platform Tauri v2 & audio system libraries (on Linux: WebKitGTK 4.1, GTK 3, GLib, libsoup 3, ALSA/PipeWire, `libopus`, GStreamer plugins; optional `grim` + `slurp` for native Wayland screenshare)

### Run Locally
```bash
npm install
npm run tauri dev
```

### Build & Test
```bash
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
```

## Documentation

See [DOCS.md](./DOCS.md) for the complete architecture overview, folder structure, authentication & session storage details, voice/DAVE E2EE & media stream architecture, SQLite cache & CLI reference, customization & plugin system, and Tauri commands.

## Roadmap
- [x] Settings panel, Theme & Layout Studio, Live Visual Edit Mode & modular plugin system
- [x] Two-layer profile customization & local per-user overrides
- [x] 0ms SQLite/FTS5 cache, offline queue, persistent logger, Split-View, bookmarks, fast inbox, desktop voice messages & opt-in CLI
- [x] Native Rust Voice Engine (DAVE v1 E2EE, RNNoise, Studio Mic Boost), Voicemod Tuna Soundboard, Screenshare + Multi-Popouts & OneNote-style Whiteboard
- [x] Interactive Bot Message Components & Server Slash Commands (with subcommands & choices)
- [ ] Member list sidebar
- [ ] Direct WebRTC remote video track decoding for multi-participant Go Live streams
