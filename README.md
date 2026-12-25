# Discclient

A clean, minimal, ultra-fast, zero-telemetry Discord desktop client built with **React**, **TypeScript**, **Rust**, and **Tauri v2**.

> **Status:** `v0.3.0` — Flagship text-chatting release powered by an embedded SQLite (`WAL` + `FTS5`) 0ms cache engine, native desktop voice messages, Split-View chats, offline action queueing, persistent message logs, local bookmarks, fast inbox, Live Visual Edit Mode, and an opt-in Developer Terminal CLI. Voice/video calls and a server member list are next on the roadmap.

## Highlights

- **Zero Client Telemetry:** No analytics, tracking, or background bloat. Credentials stay strictly inside Rust (`AppData` `0600` + OS keyring mirror) and are never exposed to the WebView frontend.
- **0ms-Latency Engine (SQLite + FTS5 + Virtualization):**
  - Embedded `rusqlite` (`bundled` + `WAL` + `FTS5`) database (`AppData/cache.db`) caches guilds, channels, users, messages, edit revisions, bookmarks, offline queue items, and OpenGraph previews.
  - **50 ms hover prefetch** warms channel messages into memory before click; clicking renders cached history in <2 ms while reconciling fresh messages silently in the background.
  - **Virtualized timelines** keep long channels locked at 60 fps while preserving per-channel drafts, active reply targets, and scroll position, paired with instant local **FTS5** full-text search and live cache diagnostics in Settings → Advanced.
- **Native Desktop Voice Messages (Record, Send & 1-Click Download):**
  - Record real Discord voice messages straight from your PC microphone with a live animated waveform, timer, Pause/Resume, Preview playback, Discard, and Send.
  - Pure-Rust **WebM/Opus → Ogg/Opus** remuxer (plus `ffmpeg` fallback) and Discord's native 3-step voice upload protocol (`flags: 8192`, exact `duration_secs`, and base64 `waveform`).
  - Every inline voice player includes a **1-Click Download** button (`voice-<author>-<timestamp>.ogg`).
- **Signature Features Over Official Discord:**
  - **Split-View (Side-by-Side Chats):** `Shift+Click` any channel/DM (or click the Split header icon) to monitor two chats simultaneously with a draggable divider.
  - **Smart Auto-Compression (No Nitro Wall):** Automatically (or via 1-click toggle) downscales oversized `>10 MB` images locally to WebP/JPEG under Discord's limit before upload, plus drag-and-drop & `Ctrl+V` uploads with **Spoiler** toggles.
  - **Local Message Bookmarks (`Ctrl+B`):** SQLite-backed bookmarks with optional tags & notes, instant search, and jump-to-message.
  - **Unified Fast Inbox (`Ctrl+I`):** Shows unread DMs and mentions in one clean drawer with **inline Quick-Reply** without leaving your current chat.
  - **Toggleable Offline Action Queue & Gateway Resilience:** Automatic `429 Retry-After` backoff, Gateway `RESUME` (op 6), inline `Queued (Offline)` badges with Retry/Cancel controls, and strict FIFO auto-flush on reconnect.
  - **Persistent SQLite Message Logger:** Survives app restarts with `(deleted)` tinting, interactive `(edited · history N)` revision accordions with timestamps, and a one-click **Clear Message Logs** button.
  - **Local Keyword Highlights & Noise Filters:** Custom keyword tinting and auto-collapsed noise patterns with *"Show hidden message"* toggles.
- **Opt-In Developer Terminal CLI (`cli.rs`):**
  - Disabled by default (`Settings → Advanced → Developer CLI`). Supports `discclient send <target> "<msg>|-" [--file <path>]`, `discclient status <online|idle|dnd|invisible> [text]`, and `discclient channels [query] [--json]`.
  - Routes through a strict `0600` local Unix Domain Socket when the GUI is open, falls back to headless execution when closed, enforces a built-in soft rate limiter, and never opens an unauthenticated HTTP port.
- **Live Visual Edit Mode (`Ctrl+Shift+E`) & Full Settings Menu (`Ctrl+,`):**
  - Edit colors, wallpapers, corner radius, spacing, density, and element visibility directly on top of the live client — **left-click** to style, **hold & drag** to reorder/resize/flip the Server Rail, **right-click** to navigate while editing, with **Undo (`Ctrl+Z`)**, **Hidden Elements** restore, and a 1-click **Classic Discord Look** preset.
  - Full **Theme Studio** (4 presets, 9 live colors, wallpaper opacity/blur/brightness, Cozy/Compact density, Theme JSON import/export, live Custom CSS), **Layout & Declutter Studio**, **Two-Layer Profile Customization** (Synced Discord Profile + Unlimited local banners/themes/badges for yourself and **any other user**), and a **Modular 17-Plugin Registry** with one-click **Vanilla Mode**.
- **Rich Native Messaging Experience:**
  - Single-window Discord login + multi-account switcher, drag-and-drop server folders, **Browser-style Tab System** (`Ctrl+T`/`Ctrl+W`/`Ctrl+Tab`), **Quick Switcher** (`Ctrl+K`), **Favorites** hub, **Pinned DMs**, **Friends**, **Message Requests**, and `Shift+Esc` **Mark All Read**.
  - Click-to-play **Clip Facades** (Medal.tv, YouTube, TikTok, Twitch, Streamable), SQLite-cached **OpenGraph** link preview cards, PNG/APNG/GIF/Lottie **Stickers**, **Favorites-first GIF picker**, Image Lightbox with zoom/pan/quick canvas editor, `↑` edit last message, **Double-Click Quick Reply/Edit**, and language-badged code blocks with one-click Copy.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite
- **Backend / Core:** Rust (`rusqlite` bundled + FTS5, `reqwest`, `tokio-tungstenite`, `flate2`, `keyring`)
- **Desktop Framework:** Tauri v2

## Quick Start

### Prerequisites
- **Node.js 20+** and **npm**
- **Rust** stable toolchain (`rustup default stable`)
- Platform Tauri v2 system libraries (on Linux: WebKitGTK 4.1, GTK 3, GLib, libsoup 3, and GStreamer base/good/bad/libav plugins)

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

See [DOCS.md](./DOCS.md) for the complete architecture overview, folder structure, authentication & session storage details, SQLite cache & CLI architecture, customization & plugin system, Gateway & REST command reference, and roadmap.

## Roadmap
- [x] Settings panel, Theme & Layout Studio, Live Visual Edit Mode & modular plugin system
- [x] Two-layer profile customization & local per-user overrides
- [x] 0ms SQLite/FTS5 cache, offline queue, persistent logger, Split-View, bookmarks, fast inbox, desktop voice messages & opt-in CLI
- [ ] Member list sidebar
- [ ] Voice & video calls + screen sharing
