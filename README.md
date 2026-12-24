# Discclient

A clean, minimal, fast, zero-telemetry Discord desktop client built with **React**, **TypeScript**, **Rust**, and **Tauri v2**.

> **Status:** `v0.1.0` — First usable daily-driver text client release. Voice/video calls and a full settings/theme editor are next on the roadmap.

## Highlights

- **Zero Client Telemetry:** No analytics, tracking, or background bloat. Credentials stay strictly inside Rust (`AppData` `0600` + OS keyring mirror) and are never exposed to the WebView frontend.
- **Fast by Default:** `zlib-stream` Gateway compression, local `ReadySnapshot` fast-boot caching, pooled HTTP/2 keep-alive client, hover-intent channel prefetching, in-memory message & profile caching, and optimistic message sending.
- **Native Desktop Experience:**
  - Single-window Discord login + multi-account switcher.
  - Drag-and-drop server reordering and smart server folders (drop one server onto another to create a folder, drop into existing folders, right-click to mute entire folders or individual servers).
  - **Browser-style Tab System** (`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`, middle-click / `Ctrl+Click` to open servers, channels, or DMs in new tabs).
  - **Favorites** hub (servers, group DMs, and DMs), **Pinned DMs/Groups**, **Quick Switcher** (`Ctrl+K`), **Friends**, and **Message Requests**.
  - **Rich Messaging:** Markdown, syntax-highlighted code blocks, replies, reactions, inline voice message waveform player, clickable Image Lightbox with zoom/pan/quick canvas editor, full PNG/APNG/GIF/Lottie **Stickers** (view + searchable picker), playable **Clip Embeds** (Medal.tv, TikTok, YouTube, Streamable, Twitch), **Favorites-first GIF picker** with hover-to-favorite, 48px external emoji link mode, `@mention` & `/` slash command autocomplete, Visual Formatting Mode (`Aa`), **Silent Typing** toggle, in-channel **Search** (`Ctrl+F`), and native desktop notifications.
  - **Rich User Profiles** (banner, badges, Markdown bio, live activity, mutuals, private notes) and full Discord-style right-click context menus.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite
- **Backend / Core:** Rust (`reqwest`, `tokio-tungstenite`, `flate2`, `keyring`)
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

See [DOCS.md](./DOCS.md) for the complete architecture overview, folder structure, authentication & session storage details, Gateway & REST command reference, and roadmap.

## Roadmap
- [ ] Member list sidebar
- [ ] Settings panel & live CSS variable theme customizer
- [ ] Voice & video calls + screen sharing
