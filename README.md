# Discclient

A clean, minimal, ultra-fast, zero-telemetry Discord desktop client built with **React**, **TypeScript**, **Rust**, and **Tauri v2**.

> **Status:** `v0.5.1` — Complete, self-sufficient power-user Discord replacement: Native Rust Voice Engine (**DAVE v1 E2EE** + **RNNoise** + Studio Clean Mic Boost + zero-crackle 48 kHz/PipeWire pipeline + live VC participant visibility & server badges), Voicemod Tuna Soundboard, Native Wayland Screenshare + Multi-Popouts + **OneNote-style Whiteboard**, Full **Permissions & Server Admin Suite** (Roles, Channels, Overwrites, Voice Moderation, Bans, Audit Log, Invites), **Drop-In JS Plugin SDK**, **Polls / Forums / Events / Scheduler / Translator**, **LRU Media Disk Cache**, **System Tray & Deep Links**, **Chat Exporter (HTML/MD/JSON)**, **Offline Wrapped Stats**, and **Global Command Palette (`Ctrl+Shift+P`)**.

## Highlights

- **Zero Client Telemetry:** No analytics, tracking, or background bloat. Credentials stay strictly inside Rust (`AppData` `0600` + OS keyring mirror) and are never exposed to the WebView frontend.
- **0ms-Latency Engine, LRU Media Disk Cache & Performance Polish:**
  - Embedded `rusqlite` (`bundled` + `WAL` + `FTS5`) database (`AppData/cache.db`) with **50 ms hover prefetch**, virtualized 60 fps timelines, instant local **FTS5** search, and zero-lag localized composer input.
  - **Rust LRU Media Disk Cache (`media_cache.rs`):** Caches Discord CDN assets on disk (`AppData/media_cache/`) with a configurable **250 MB – 5 GB** limit slider and live disk usage display.
  - **Smart Performance:** Adjacent Lightbox image preloading, `React.lazy` code-split overlays, idle tab RAM trimming, CSS `contain`/`content-visibility`, and toggleable **Auto Low-Power Mode** when unfocused.
- **Native OS & Desktop Integration (`desktop.rs`):**
  - Native Tauri v2 **System Tray** with unread/voice tooltip badge and quick menu (Show/Hide, Status switcher, Toggle Mute/Deafen, Quit), toggleable **Minimize / Close to Tray**, **Click-to-Jump OS Notifications**, atomic `AppData/window_state.json` window geometry persistence, `discclient://` & `discord://` deep links, configurable voice hotkeys (`Ctrl+Shift+M` / `Ctrl+Shift+D`), and native composer spellcheck toggle.
- **Native Rust Voice Engine + DAVE v1 E2EE & Soundboard (`voice.rs`, `voicemod.rs`):**
  - Discord Voice Gateway **v8** (`Op 11`/`Op 12` immediate SSRC mapping) + modern AEAD RTP (`aead_xchacha20_poly1305_rtpsize` / `aead_aes256_gcm_rtpsize` with RTP padding support) + **Discord DAVE v1 E2EE (OpenMLS via `davey`)**.
  - Live VC participant visibility via Gateway `READY_SUPPLEMENTAL` + top-right speaker badge on server icons in the server rail.
  - Zero-crackle `cpal` + Opus native **48 kHz** audio pipeline with phase-continuous resampling fallback, 40 ms jitter pre-fill & smooth underrun fade-out, human-readable Linux PipeWire/PulseAudio device discovery & per-device routing (`pactl`), **RNNoise (`nnnoiseless`)**, **Studio Clean Mic Boost (`0 dB` to `+18 dB`)**, **0%–400% Clean Per-User Volume Boost**, **Live Mic Test**, **Voicemod Tuna** (500,000+ community sounds, zero API keys), local `.mp3`/`.wav`/`.ogg` soundboard, and optional Voicemod Desktop bridge.
- **Screenshare, Multi-Popout Windows & OneNote-Style Whiteboard (`media_stream.rs`, `CallStage.tsx`, `WhiteboardSurface.tsx`):**
  - Native Linux Wayland capture (`grim`/`slurp` + `niri`) + independent **Multi-Popout Stream Windows** (`Always-on-Top`, Fit/Fill/Zoom, Fullscreen, Dock Back) and non-blocking call navigation.
  - Built-in **OneNote-style Whiteboard** (crisp white paper default + `Blank`/`Grid`/`Ruled`/`Dots` + Dark toggle, multi-page tabs, infinite pan & zoom, Pen, Highlighter, Stroke Eraser, Select/Move, Shapes/Arrows, Text Boxes, Sticky Notes, Laser Pointer, 60-step Undo/Redo, Copy/Save PNG, and live Pop Out relay).
- **Full Permissions Engine, Server Creation, Admin & Voice Moderation Suite (`permissions.ts`, `guild_admin.rs`, `CreateServerModal.tsx`, `ServerSettingsModal.tsx`):**
  - Accurate BigInt guild & channel permissions engine gating all admin & moderation UI automatically.
  - `+` **Create / Join Server** modal (starter templates + invite join) and full **Server Settings**: Overview + owner-only **Delete Server**, **Roles** CRUD + Permission Matrix + **Drag-and-Drop Hierarchy**, **Channels & Categories** CRUD + **Allow/Inherit/Deny Overwrites**, **Bans Manager**, **Audit Log Viewer**, and **Invites & Custom Emoji/Sticker Manager**.
  - **Voice & Member Moderation:** Drag-and-drop voice user moving (`MOVE_MEMBERS`), right-click Move / Disconnect / Server Mute / Server Deafen (+ red server-muted/deafened icons), drag-and-drop channel sorting, and Kick / Ban / Timeout / Nickname actions.
- **Multi-Account Switcher & Real Drop-In Plugin SDK (`accounts.rs`, `plugins.rs`, `sdk.ts`):**
  - Instant multi-account switching with per-account cache isolation (`0600`).
  - Dynamic `AppData/plugins/*.js` loader with static **Capability Badges**, error-bounded `window.DiscclientAPI` SDK, **Open Plugins Folder**, **Reload All Plugins**, and 1-click `hello-world.js` starter generator.
- **Rich Chat, Bot Interactions & Community Parity (`community.rs`, `ForumView.tsx`, `CommunityModals.tsx`):**
  - Interactive **Bot Message Components** (Buttons + Select Menus) and pre-warmed server **`/` Slash Commands** (subcommands, subcommand groups, bot icons, option choices).
  - **Discord Polls**, full **Forum Channels**, **Scheduled Server Events** (+ RSVP), inline `#channel` / `:emoji:` / `@mention` autocomplete, `Shift+Click` **Multi-Message Bulk Selection** (Copy Transcript / Bulk Delete), SQLite **Local Scheduled Messages**, inline **Message Translator**, custom Gateway **Rich Presence**, **Native Desktop Voice Messages** (with 1-click `.ogg` download), **Split-View Chats**, **Bookmarks (`Ctrl+B`)**, **Unified Fast Inbox (`Ctrl+I`)**, **Persistent Message Logger** (crimson deleted messages with 1-click inline `×` dismiss), and **Live Visual Edit Mode (`Ctrl+Shift+E`)**.
- **Data Sovereignty & Power Tools (`exporter.rs`, `PowerToolsModals.tsx`, `cli.rs`):**
  - **Chat & DM Exporter:** Standalone styled **HTML**, **Markdown**, or **JSON** archives with optional `assets/` media bundling.
  - **Local "Discclient Stats / Wrapped":** 100% offline 7×24 activity heatmap, top channels, and top words from `cache.db`.
  - **1-Click Portable Backup & Restore**, **Global Command Palette (`Ctrl+Shift+P`)**, **Keyboard Shortcut Cheat Sheet (`Ctrl+/`)**, **Copy Redacted Debug Report** (strips tokens & emails), and opt-in `0600` IPC **Developer Terminal CLI**.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite
- **Backend / Core:** Rust (`cpal`, `opus`, `nnnoiseless`, `davey`, `symphonia`, `rusqlite` bundled + FTS5, `reqwest`, `tokio-tungstenite`, `flate2`, `keyring`)
- **Desktop Framework:** Tauri v2 (`tray-icon`)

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

*(On NixOS, a ready-to-use `shell.nix` is included: run `nix-shell --run "npm run tauri dev"`.)*

### Build & Test
```bash
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
```

## Documentation

See [DOCS.md](./DOCS.md) for the complete architecture overview, folder structure, authentication & session storage details, voice/DAVE E2EE & media cache/stream architecture, permissions/admin suite, plugin SDK, exporter, SQLite cache & CLI reference, and Tauri commands.
