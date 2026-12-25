# Discclient

A clean, minimal, fast, zero-telemetry Discord desktop client built with **React**, **TypeScript**, **Rust**, and **Tauri v2**.

> **Status:** `v0.2.0` — Complete customizable daily-driver Discord text client featuring a full Settings menu, Live Visual Edit Mode, unlimited local profile overrides, and a modular 14-plugin registry. Voice/video calls and a server member list are next on the roadmap.

## Highlights

- **Zero Client Telemetry:** No analytics, tracking, or background bloat. Credentials stay strictly inside Rust (`AppData` `0600` + OS keyring mirror) and are never exposed to the WebView frontend.
- **Fast by Default:** `zlib-stream` Gateway compression, local `ReadySnapshot` fast-boot caching, pooled HTTP/2 keep-alive client, hover-intent channel prefetching, in-memory message & profile caching, optimistic message sending, and an optional live **Performance HUD** (FPS, real Gateway RTT ping, cached channels).
- **Live Visual Edit Mode (`Ctrl+Shift+E`):**
  - Edit colors, wallpapers, corner radius, spacing, density, and element visibility directly on top of the live Discclient UI with a draggable floating toolbar.
  - **Left-click** any highlighted zone or button for a context-aware live inspector, **hold & drag** to reorder composer buttons, sidebar sections, or flip the Server Rail left/right (plus drag-resize sidebar width), and **right-click** to navigate through servers, channels, and DMs while editing.
  - Includes **Undo (`Ctrl+Z`)**, **Hidden Elements** quick-restore, and a 1-click **Classic Discord Look** preset.
- **Full Settings Menu (`Ctrl+,`) & Theme / Layout Studio:**
  - **Appearance & Theme Studio:** 4 built-in presets (*Discclient Midnight*, *AMOLED Pure Black*, *Classic Discord Dark*, *Minimal Light*), 9 live color token pickers, custom Wallpaper image/gradient with opacity/blur/brightness sliders, font & Cozy/Compact density controls, Theme JSON import/export, and live hot-reloading Custom CSS.
  - **Layout & Declutter Studio:** Drag-and-drop toolbar & sidebar ordering, panel positioning, width sliders, and individual visibility toggles for composer buttons, layout chrome, and message elements.
  - **Discord Settings Parity:** My Account (masked email/phone, 2FA/verified pills, status switcher), Privacy & Safety, Devices & Sessions (list & revoke), Connections, Notifications (desktop, local chime, DND suppression), Text & Images, Accessibility, customizable Keybinds, and Advanced tools.
- **Two-Layer Profile Customization:**
  - **Synced Discord Profile:** Edit Display Name, Avatar, Banner, Bio, Pronouns, Accent Color, Online Status, and Custom Status directly from Discclient.
  - **Unlimited Client-Side Mode (Zero Nitro Limits):** Apply animated GIF banners, profile gradients, avatar borders, chat name colors, and custom badges locally — for yourself or **any other user** via right-click → **Customize Locally**, with one-click reset to Discord default.
- **Modular 14-Plugin Registry (Vanilla Mode Ready):**
  - Every power feature beyond vanilla Discord (*Silent Typing*, *Clean URLs*, *Local Message Edit & Delete Logger*, *Local Profile Themes*, *Exact Timestamps*, *Jump to Top*, *Lightbox Quick Image Editor*, *Free External 48px Emojis*, *Visual Formatting Mode*, *Browser Tabs*, *Favorites Hub & Pinned DMs*, *Show Hidden Channels*, *Quick ID Copy*, *Performance HUD*) can be toggled individually — or switched off together for pure Vanilla Mode.
- **Native Desktop Messaging Experience:**
  - Single-window Discord login + multi-account switcher.
  - Drag-and-drop server reordering and smart server folders (drop one server onto another to create a folder, drop into existing folders, right-click to mute entire folders or individual servers).
  - **Browser-style Tab System** (`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`, middle-click / `Ctrl+Click`), **Quick Switcher** (`Ctrl+K`), **Favorites** hub, **Pinned DMs/Groups**, **Friends**, **Message Requests**, and `Shift+Esc` **Mark All Read**.
  - **Rich Messaging:** Markdown, syntax-highlighted code blocks, replies, reactions, inline voice message waveform player, clickable Image Lightbox with zoom/pan/quick canvas editor, full PNG/APNG/GIF/Lottie **Stickers**, playable **Clip Embeds** (Medal.tv, TikTok, YouTube, Streamable, Twitch), **Favorites-first GIF picker** with hover-to-favorite, `@mention` & `/` slash command autocomplete, in-channel **Search** (`Ctrl+F`), and full right-click context menus across users, messages, channels, servers, and folders.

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

See [DOCS.md](./DOCS.md) for the complete architecture overview, folder structure, authentication & session storage details, customization & plugin system, Gateway & REST command reference, and roadmap.

## Roadmap
- [x] Settings panel, Theme & Layout Studio, Live Visual Edit Mode & modular plugin system
- [x] Two-layer profile customization & local per-user overrides
- [ ] Member list sidebar
- [ ] Voice & video calls + screen sharing
