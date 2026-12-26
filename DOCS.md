# Discclient Documentation (v0.2.0 Daily-Driver Customization)

Single source of truth for Discclient's architecture, authentication, real-time Gateway, REST API commands, full customization studio, modular plugin system, local profile overrides, local setup, and roadmap.

---

## 1. Architecture Overview & Folder Structure

Discclient is a desktop Discord text client built with **React + TypeScript + Vite** for the UI and **Rust + Tauri v2** for Discord REST calls, the real-time Gateway WebSocket, window management, and secure credential storage.

### Core Principles
- **Zero client telemetry:** No analytics, crash reporters, third-party font CDNs, or background tracking.
- **Credentials stay in Rust:** The frontend never receives or stores the Discord token. Both REST calls (`discord.rs`) and Gateway connections (`gateway.rs`) read the exact same sanitized token from Tauri's managed `SessionState` (backed by `storage.rs`).
- **Flat, modular structure:** Small set of clearly scoped components and Rust modules—no deep abstraction layers or monolithic files.

### Folder Structure

```text
Discclient/
├── index.html                        # Vite HTML shell
├── package.json                      # Frontend scripts and dependencies
├── tsconfig.json                     # TypeScript config (app sources)
├── tsconfig.node.json                # TypeScript config (Vite config)
├── vite.config.ts                    # Vite dev/build config for Tauri (port 1420)
├── src/
│   ├── main.tsx                      # React entry point
│   ├── App.tsx                       # Root state machine (loading / login / authenticated)
│   ├── index.css                     # Matte dark theme, CSS variables & 3-pane layout
│   ├── components/
│   │   ├── LoginScreen.tsx           # Minimal native welcome screen + discreet token drawer
│   │   ├── MainShell.tsx             # 3-pane app hub, Gateway state, settings/overrides hydration, wallpaper, HUD & tabs
│   │   ├── ServerRail.tsx            # Home button, Favorites rail tab, drag-and-drop Server Folders & server menus
│   │   ├── Sidebar.tsx               # Home (Friends, Requests, Nitro, Pinned DMs, DMs) or Server channels + status/gear user bar
│   │   ├── ChatView.tsx              # Rich message renderer, local overrides, edit/delete logger, message context menu
│   │   ├── MediaLightbox.tsx         # Full-viewport image viewer (zoom, pan, gallery, download, optional quick canvas editor)
│   │   ├── MessageComposer.tsx       # Favorites-first GIF picker, stickers, 48px emoji links, @mention & /slash, Silent Typing & Format Mode
│   │   ├── UserProfileModal.tsx      # Rich user profile modal (synced + local theme overrides) & right-click UserContextMenu
│   │   ├── FriendsView.tsx           # Online/All/Pending/Blocked tabs, Add Friend, Create Group DM
│   │   ├── SettingsModal.tsx         # Full-screen Discord-style Settings menu (14 tabs, honest Voice placeholder)
│   │   ├── ThemeEditor.tsx           # Live color tokens, 4 presets, wallpaper/blur/brightness, typography, JSON import/export & live CSS
│   │   ├── LayoutCustomizer.tsx      # Drag-and-drop toolbar & sidebar order, panel flip/width, full declutter visibility toggles
│   │   ├── VisualEditOverlay.tsx     # Live Visual Edit Mode directly on the real client (click-to-style, drag-to-reorder, right-click navigate)
│   │   ├── VoiceRecorderBar.tsx      # Native desktop voice message recorder (live waveform, pause/resume, preview, Ogg/Opus upload)
│   │   ├── BookmarksAndInbox.tsx     # SQLite Bookmarks Drawer (Ctrl+B) & Unified Fast Inbox (Ctrl+I) with inline quick-reply
│   │   ├── ProfileEditor.tsx         # Synced Discord profile editor, Unlimited Client-Side style & CustomizeUserModal
│   │   ├── NitroJokePage.tsx         # "Just Kidding." Nitro easter-egg screen linking to free Theme & Profile Studio
│   │   ├── QuickSwitcher.tsx         # Fuzzy Ctrl+K / Ctrl+T conversation/channel/server launcher
│   │   └── Icons.tsx                 # Custom monochrome geometric SVG icon set (zero UI chrome emojis)
│   ├── plugins/
│   │   └── registry.ts               # Modular 14-plugin registry (Vanilla Mode toggleable) + Clean URLs + Exact Timestamps
│   └── lib/
│       ├── api.ts                    # Typed invoke() wrappers, data types & event listeners
│       └── settings.ts               # ClientSettings schema, theme presets, live CSS var applier & user override resolver
├── src-tauri/
│   ├── Cargo.toml                    # Rust crate manifest & dependencies
│   ├── build.rs                      # Tauri build script
│   ├── tauri.conf.json               # Window geometry, CSP, build, and bundle config
│   ├── capabilities/
│   │   └── default.json              # Tauri v2 main-window capability ACL
│   ├── icons/                        # Application icons for desktop bundles
│   └── src/
│       ├── main.rs                   # Entry point (includes Wayland WebKitGTK DMABUF guard)
│       ├── lib.rs                    # AppState, command registration, login WebView handoff & window transitions
│       ├── auth.rs                   # Token normalization, validation (/users/@me) and avatar URL helpers
│       ├── storage.rs                # OS keyring + AppData session, multi-account & ready_cache persistence
│       ├── cache.rs                  # Embedded SQLite (rusqlite bundled + FTS5 + WAL): messages, offline queue, edit/delete logs, bookmarks, OpenGraph
│       ├── cli.rs                    # Opt-in Developer Terminal CLI + secure 0600 local IPC socket + headless fallback + rate limiter
│       ├── settings.rs               # Atomic 0600 persistence for AppData/settings.json & AppData/overrides.json
│       ├── discord.rs                # Discord REST v9 client (429 Retry-After backoff, OpenGraph, 3-step Ogg/Opus voice upload, GIFs, stickers)
│       └── gateway.rs                # Discord Gateway v9 zlib-stream WebSocket, live op 3 presence updates & RTT ping
├── DOCS.md                           # This file
└── README.md                         # Short repository overview
```

---

## 2. Authentication, `AppState`, `401` Fix & Session Persistence

### Unified `AppState` & Zero-Overhead Auth (`lib.rs`, `auth.rs`, `discord.rs`)
1. **Single Shared `AppState`:** Managed in `lib.rs` with:
   - `session: Arc<RwLock<Option<SessionData>>>` (validated raw token, `DiscordUser`, cookies)
   - `http: reqwest::Client` (single pooled keep-alive client reused across all auth and REST calls—no per-request client construction)
   - `message_cache: Arc<RwLock<HashMap<String, Vec<Message>>>>` (in-memory message cache per channel)
   - `favorite_gifs_cache: Arc<RwLock<Option<Vec<GifResult>>>>` (in-memory favorite GIF cache)
2. **Load Once at Startup:** `restore_session` reads `storage.rs` **once**, validates via `GET https://discord.com/api/v10/users/@me`, populates `AppState`, and starts the Gateway WebSocket immediately in parallel with `MainShell` rendering. Every REST command in `discord.rs` reads directly from `AppState`—never hitting the OS keyring per request.
3. **Zero-Flicker Startup Gate (`App.tsx`):** Renders an instant empty dark frame (`.startup-splash`) while `restore_session` runs—never flashing `LoginScreen` unless storage is missing or `/users/@me` returns an explicit **`401 Unauthorized`**. Network errors, timeouts, `403`, and `5xx` responses preserve the saved session and show a **Retry saved session** action.
4. **Reliable Verified Persistence (`storage.rs`):** Atomically writes sanitized sessions to a `0600` `AppData/session.json` file (temp file + rename + read-back verification) as the primary store and mirrors to the OS keyring when available. On startup, logs `[startup] session file path`, `found/missing`, and `HTTP status from /users/@me`. `logout` clears `AppState`, the Gateway, `session.json`, and the keyring.
5. **Diagnostics & Token Hygiene:** `auth::normalize_token` strips whitespace, quotes, and accidental `Bot `/`Bearer ` prefixes. Startup logs exact session file path, found/missing state, and `/users/@me` HTTP status without ever printing raw tokens.

### Single-Window Embedded Tauri Login Flow (`auth.rs`, `lib.rs`, `LoginScreen.tsx`)
- **Minimal Full-Width Sandwich Login UI (`LoginScreen.tsx`):** Deep midnight-blue top/bottom backdrop, pinned header (`Discclient` logo + name left, `v0.2` right), edge-to-edge full-width dark login band featuring **"Welcome to Discclient."**, *"Sign in with Discord to continue."*, and the primary **"Sign in with Discord"** button, plus a discreet **"Token login"** fallback tucked in the bottom-right corner.
- **Single-Window Discord Login (`start_in_window_discord_login`):**
  1. `"main"` is created in `lib.rs` `setup()` via `WebviewWindowBuilder::from_config` (`"create": false` in `tauri.conf.json`) with a persistent `AppData/webview-data` profile, a matching Safari/WebKit browser `User-Agent` on Linux WebKitGTK (`Version/17.6 Safari/605.1.15`), and a lightweight `initialization_script` that stays completely inert on Discclient's own pages.
  2. Clicking **Sign in with Discord** navigates the **same single window** directly to `https://discord.com/login` (zero second tiling window). While on Discord, a discreet floating **"← Back to Discclient"** pill in the top-left lets the user return to Discclient's sandwich login screen at any time (`https://discclient.local/cancel-login`).
  3. On login redirect to `/channels` or `/app`, the non-invasive script extracts the token (`storageRef` saved before Discord deletes `window.localStorage` → isolated `<iframe>` `localStorage` → `webpackChunkdiscord_app` `getToken()` fallback), shows a dark `"Signing into Discclient…"` transition cover, and hands it to Rust via `https://discclient.local/auth-callback#<source>:<token>` intercepted in `on_navigation`.
  4. Rust validates via `GET /api/v10/users/@me`, saves to `AppData/session.json` (`0600`) + `AppState`, starts the Gateway, maximizes the single window, and navigates straight back to Discclient's app URL where `restore_session` returns the in-memory validated user in **0 ms** into `MainShell`.
- **Linux WebKitGTK Environment (`main.rs`):** Sets Wayland rendering guards (`WEBKIT_DISABLE_DMABUF_RENDERER=1`, `WEBKIT_DISABLE_COMPOSITING_MODE=1`) automatically on Wayland compositors so WebKitGTK renders external HTTPS pages cleanly without blank surfaces. Ensure system TLS certificates and GStreamer base/good/bad/libav plugins are installed on Linux.
- **Single-flight startup check (`App.tsx`):** Uses a module-level `startupRestorePromise` so React `<StrictMode>` never triggers `restore_session` twice in dev mode, rendering `.startup-splash` until that single check completes.

---

## 3. Real-Time Gateway & Server Folders (`gateway.rs`, `ServerRail.tsx`)

- **Endpoint:** `wss://gateway.discord.gg/?v=10&encoding=json` (`Origin: https://discord.com`).
- **Lifecycle:** `Hello` (op 10) + heartbeat loop, `Identify` (op 2), `Resume` (op 6) with exponential backoff, and cached `ReadySnapshot` in `GatewayManager`.
- **Server Folders (`guild_folders`):**
  - Parsed from `READY.user_settings.guild_folders` (JSON) when present, and automatically decoded from `READY.user_settings_proto` (base64 Protobuf `PreloadedUserSettings` field `14` → `GuildFolders.folders` field `1` → `GuildFolder` fields `guild_ids`, `id`, `name`, `color`) on modern Discord accounts.
  - Also listens to `USER_SETTINGS_PROTO_UPDATE` (`type == 1`) to update folders live.
  - In `ServerRail.tsx`, folders render as a compact 2×2 mini-icon grid when collapsed (with optional Discord folder color tint and active edge indicator if a contained server is selected) and expand vertically with a collapse folder header when clicked.
- **Custom Guild Emojis:** Parsed from `READY.guilds[i].emojis` so server emojis populate the Emoji Picker and `:emoji:` autocomplete automatically.

---

## 4. Rich Chat, Discord-Style GIF Picker, Autocomplete & Media Lightbox

- **Favorites-First GIF Picker & Hover-to-Favorite (`MessageComposer.tsx`, `ChatView.tsx`, `MainShell.tsx`, `discord.rs`):**
  - **Opens Directly in Favorites:** Pre-warmed in `MainShell` once connected so clicking **GIF** opens your real Discord favorites immediately (sorted newest-first, with local filtering and a one-click **Search GIFs** button to search new/trending GIFs).
  - **Real Discord Favorites & Star Toggle:** Decodes `GET /api/v9/users/@me/settings-proto/2` (`FrecencyUserSettings` field `2` → `FavoriteGIFs` map with `format`, `src`, `width`, `height`, `order`, normalizing protocol-relative `//...` URLs and unblocking HTTPS media domains in `tauri.conf.json`). Hovering any GIF inside chat messages or inside the picker exposes a `☆`/`★` star toggle that updates `PATCH /users/@me/settings-proto/2` via `mutate_favorite_gifs_proto` while preserving all other protobuf fields intact.
  - **Viewport-Aware Fast Previews:** Uses `IntersectionObserver` per tile so only visible tiles mount media (`<video preload="metadata">` paused on frame 0 `#t=0.01`, playing strictly on hover; `loading="lazy" decoding="async"` for images), preventing UI freezes even with 135+ favorites.
- **Rich Message Rendering (`ChatView.tsx`, `discord.rs`, `gateway.rs`):**
  - **GIFs & Videos:** `gifv` / `video` embeds, `.mp4`/`.webm`/`.mov` attachments, and standalone `.gif`/`.gifv` links render as viewport-aware inline muted looping players (`IntersectionObserver`), hiding redundant bare unfurled URLs.
  - **Mentions & Pings:** Styled pill chips for `@user`, `@role` (using real guild role color), `#channel`, `@everyone`, and `@here`, plus a warm left-accent highlight on messages pinging the current user.
  - **Embeds, Stickers, Reactions & Code:** Rich embed cards (color bar, author, title, Markdown description, inline/block fields, thumbnail/image, footer), interactive reaction chips synced live via `MESSAGE_REACTION_ADD`/`REMOVE` + `toggle_reaction`, stickers, file attachment download cards, masked links, headings, and syntax-highlighted fenced code blocks with one-click Copy.
  - **Voice Messages:** Detects Discord voice attachments (`flags & 8192` or `waveform` + `duration_secs`) and renders an inline player with decoded base64 waveform bars, play/pause, clickable scrubber, and duration readout.
- **`@mention` & `/` Slash Command Autocomplete (`MessageComposer.tsx`, `discord.rs`):**
  - Typing `@` filters channel/DM members, server roles (with color dots), and `@everyone`/`@here` (`↑`/`↓` + `Tab`/`Enter` inserts `<@id>` / `<@&role_id>`).
  - Typing `/` lazily fetches and caches guild/DM application commands (`GET /guilds/{id}/application-command-index`), groups them by bot/app alongside Discclient shortcuts (`/shrug`, `/tableflip`, `/clear`, etc.), and opens an inline runner bar that executes `POST /interactions` (`invoke_slash_command`).
  - **Emoji Picker 48px Image-Link Mode (`MessageComposer.tsx`, `ChatView.tsx`):** Groups custom emojis into **This Server** and **Other Servers** with a **Link 48px / Native** toggle (persisted in `localStorage`). Same-server static emojis always send native `<:name:id>` markup; when **Link 48px** is active, external-server and animated emojis insert a clean masked 48px Discord CDN image link (`[\u200b](https://cdn.discordapp.com/emojis/<id>.webp|gif?size=48&quality=lossless)`), rendered cleanly at 44px inline in `ChatView` without duplicate embeds.
  - Preserves **Visual Formatting Mode (`Aa`)**, live preview, right-click context menu, per-channel drafts, and multipart file uploads.
- **Full-Viewport Image Lightbox & Lazy Quick Editor (`MediaLightbox.tsx`, `lib.rs`):**
  - Clicking any chat or embed image opens the lightbox with smooth wheel/`+`/`-`/double-click zoom, click-drag pan, `←`/`→` multi-image gallery navigation, **Download** (via `download_media_file` into `Downloads`), **Open original**, and `Esc`/backdrop close.
  - Optional lazy-loaded **Edit** canvas mode supports **Rotate 90°**, **Crop**, **Draw/Annotate** (color swatches, brush size, Undo), **Reset**, **Copy**, and **Save Copy**.

---

## 5. v0.3 Daily-Driver Features

- **Rich User Profiles (`UserProfileModal.tsx`, `discord.rs`):** Clicking any user's avatar/name (in chat, DMs, Friends, or your own user bar) fetches `GET /api/v9/users/{id}/profile?with_mutual_guilds=true&with_mutual_friends_count=true` (falling back to `GET /users/{id}` + `public_flags` badge decoding) and renders banner/accent color, avatar + presence dot, pronouns, badges, Markdown bio, account creation date (decoded from the Discord snowflake), live activities/custom status from Gateway presences, mutual friends/servers, and quick actions.
- **User Right-Click Context Menu (`UserProfileModal.tsx`):** Right-clicking any user opens a clamped native-style menu with **Profile**, **Message**, **Mention**, **Add/Remove Friend**, **Copy Username**, **Copy User ID**, and **Copy Avatar URL**.
- **Typing Indicator & Silent Typing Toggle (`MessageComposer.tsx`, `ChatView.tsx`, `gateway.rs`):** Displays live `TYPING_START` status (`"Alice is typing…"`) above the composer. A toggle button next to the composer controls lets you turn **Silent Typing ON** (persisted in `localStorage`) so Discclient sends zero `POST /channels/{id}/typing` requests while you type.
- **Loading Skeletons:** Shimmer skeletons render in `ServerRail`, `Sidebar`, `FriendsView`, and `ChatView` while `READY` / channel history loads so the UI never looks broken or empty.
- **Read State Sync (`ACK`) & Delivery Status:** Syncs your own `read_state` (`READY.read_state` + `MESSAGE_ACK` + `POST /channels/{id}/messages/{id}/ack`) for cross-device unread/mention badges, plus displays a delivery check (`✓`) on your confirmed messages. *(Note: Discord does not expose whether other users have read your messages on its servers.)*
- **Multi-Account Switcher (`storage.rs`, `lib.rs`, `Sidebar.tsx`):** Saves accounts in `0600` `AppData/accounts.json` (never exposing tokens to the frontend). Clicking the bottom-left user bar opens the Account Switcher popover to switch instantly, add another account via single-window Discord login or token, or forget a saved account.
- **Server Management & Drag-and-Drop Folders (`ServerRail.tsx`, `discord.rs`):** Drag any server smoothly to reorder (`before`/`after` drop bar), drop a server onto another server to get prompted to create a new Server Folder (with name & color), or drop it straight onto an existing folder (collapsed or expanded) to add it immediately. Right-clicking any server opens the full Discord-style menu (**Mark As Read**, **Invite to Server**, **Open in New Tab**, **Mute Server** timed submenu, **Notification Settings**, **Hide Muted Channels**, **Show All Channels**, **Edit Server Profile**, **Move to…**, **Add/Remove Favorites**, **Leave Server**, **Copy Server Info**) — synced via `PATCH /users/@me/settings-proto/1` and `PATCH /users/@me/guilds/{id}/settings`.
- **Pinned DMs/Groups, Dedicated Favorites Tab & Home Navigation (`Sidebar.tsx`, `MainShell.tsx`):** Pin any 1-on-1 DM or Group DM to the top of the sidebar (`PINNED` section), star Servers, Groups, and DMs into a dedicated **★ Favorites** rail tab and hub view, and use the Discord-style Home top navigation (**Find or start a conversation** / `Ctrl+K` Quick Switcher, **Friends**, and **Message Requests**).
- **Full User & DM Context Menu (`UserProfileModal.tsx`, `discord.rs`):** Right-clicking any user or DM provides **Mark As Read**, **Pin/Unpin**, **Open in New Tab**, **Profile**, **Start Call** (v0.4 notice), **Add Note** (`PUT /users/@me/notes/{id}`), **Add Friend Nickname**, **Close DM / Leave Group**, **Invite to Server**, **Add/Remove Friend**, **Ignore**, **Block**, **Mute**, **Add/Remove Favorites**, **Copy User ID**, and **Copy Channel ID**.
- **Browser-Style Tab System (`MainShell.tsx`):** Multi-tab bar across the top of the workspace supporting drag-to-reorder, middle-click or `Ctrl+Click` to open any server/channel/DM in a new tab, **`+`** / `Ctrl+T` new tab Quick Switcher, `Ctrl+W` close tab, `Ctrl+Tab` cycling, and per-tab unread/mention badges.
- **Stickers (Rendering + Sending) & Playable Clip Embeds (`ChatView.tsx`, `MessageComposer.tsx`, `discord.rs`, `tauri.conf.json`):**
  - Renders PNG, APNG, GIF (with automatic CDN fallback), and official Discord **Lottie JSON** stickers (`format_type == 3`, fetched via cached Rust proxy `get_sticker_lottie` and rendered with `lottie-web`).
  - Dedicated searchable **Sticker Picker** in the composer covering **This Server**, **Other Servers**, and official **Discord Sticker Packs** (`GET /sticker-packs`), sending natively via `send_sticker` (`sticker_ids`) with clean image-link fallback for external non-Nitro server stickers.
  - Playable click-to-play **Clip Embed Cards** for **Medal.tv**, **TikTok**, **YouTube / Shorts**, **Streamable**, **Twitch**, and direct video streams — renders a crisp poster thumbnail with provider badge & Play button first, then mounts either native `<video controls autoPlay>` or a sandboxed inline `<iframe>` (`frame-src 'self' https:`) with an "Open original" shortcut.
- **Fast-Boot, `zlib-stream` Compression & Instant Switching (`gateway.rs`, `storage.rs`, `lib.rs`, `Sidebar.tsx`, `ChatView.tsx`):**
  - Connects to `wss://gateway.discord.gg/?v=9&encoding=json&compress=zlib-stream` using `flate2` streaming decompression (shrinking `READY` payloads by ~80–85%).
  - Persists per-account `AppData/ready_cache_<user_id>.json` (`0600`) and cached `DiscordUser` in `session.json` so startup renders your servers, folders, DMs, and friends in ~20 ms while `zlib-stream` Gateway and `/users/@me` validation run in parallel (emitting `session-expired` only on explicit `401`).
  - Hovering any DM or channel for 95 ms silently prefetches messages via `prefetch_channel_messages` (deduped in Rust), top 2 pinned/recent DMs pre-warm after `READY`, recently synced channels skip redundant fetches while Gateway is connected, and `get_user_profile` caches profiles in memory for 5 minutes.
  - Message search hits outside loaded history jump seamlessly via `get_messages_around` (`GET /channels/{id}/messages?around={id}`), and a bottom-right floating toast + tactile press animations confirm every click immediately.
- **Show Hidden Channels (`discord.rs`, `gateway.rs`, `Sidebar.tsx`, `ChatView.tsx`):** Computes `VIEW_CHANNEL` (`1 << 10`) permissions per channel from `owner_id`, `READY.merged_members` roles, `ADMINISTRATOR` (`1 << 3`), and channel `permission_overwrites`. Restricted channels appear with a `🔒` icon and a server-header toggle; clicking one shows its name, topic (if available), and a clean restricted placeholder without making `403` message requests.
- **Pings, Unreads & Native Desktop Notifications (`MainShell.tsx`, `lib.rs`):** Renders unread pills and red mention badges on servers, folders, channels, and DMs, and dispatches native OS notifications (`notify-send` on Linux, `osascript` on macOS, PowerShell toast on Windows) on incoming DMs or pings in unmuted channels when unfocused or on another channel.
- **Message Search & Jump Controls (`ChatView.tsx`, `discord.rs`):** Header **Search** (`Ctrl+F`) queries Discord's `/messages/search` API with instant local history fallback and jump-to-message highlighting, paired with **Top** and a floating **Jump to Present** pill when scrolled up.

---

## 5.5. Daily-Driver Customization Studio, Profile Layers & Modular Plugins

- **Two-Layer Profile Customization (`ProfileEditor.tsx`, `UserProfileModal.tsx`, `settings.rs`, `discord.rs`, `gateway.rs`):**
  - **Layer A — Synced Discord Profile:** Edits Display Name (`global_name`), Avatar, Banner, Bio, Pronouns, Accent Color (`PATCH /users/@me` + `PATCH /users/@me/profile`), Online Status (`online`/`idle`/`dnd`/`invisible`), and Custom Status (synced live over Gateway op 3 Presence Update + `PATCH /users/@me/settings`), clearly labeled *"Synced to Discord"*.
  - **Layer B — Unlimited Client-Side Style (Zero Nitro Limits):** Custom animated/GIF banner, profile theme gradient (primary + accent), avatar border/glow, chat name color, custom local badge, and bio style persisted atomically in `AppData/overrides.json` (`0600`).
  - **Layer C — Customize Any Other User Locally:** Right-clicking any user or opening their profile exposes **Customize Locally (Client-Side)** (`CustomizeUserModal`) to override their display alias, avatar, banner, name color, avatar border, profile gradient, badge, and local note — applied live across DMs, channels, mentions, Quick Switcher, and profiles with one-click **Reset to Discord Default**.
- **Full-Screen Settings Menu (`SettingsModal.tsx`, `ThemeEditor.tsx`, `LayoutCustomizer.tsx`, `settings.rs`):**
  - Accessible via the bottom-left Gear icon or `Ctrl+,` (`Esc` to close), persisted atomically to `AppData/settings.json` (`0600`).
  - **Appearance & Theme Studio:** 4 built-in presets (*Discclient Midnight*, *AMOLED Pure Black*, *Classic Discord Dark*, *Minimal Light*), 9 live color token pickers/hex inputs, custom Wallpaper URL/upload/gradient with Opacity/Blur/Brightness sliders, Font Family/Scale/Message Spacing/Border Radius/Cozy-vs-Compact density, Theme JSON Import/Export, and live hot-reloading Custom CSS.
  - **Layout & Declutter Studio:** Server List Left/Right flip, Sidebar width slider, Drag-and-Drop Composer Toolbar & Home Sidebar Section reorderers, and individual visibility toggles for Composer buttons, Layout chrome (including the Nitro tab), and Message elements.
  - **Live Visual Edit Mode (`VisualEditOverlay.tsx`):** Launched from Settings → Appearance/Layout (**Open Live Visual Editor**), the tab bar pencil icon, or `Ctrl+Shift+E`. Places a draggable floating toolbar directly over the real live client with **Undo (`Ctrl+Z`)**, **Hidden Elements** quick-restore, **Classic Discord Look** (1-click official Discord theme + layout preset), **Reset**, and **Done & Save**:
    - **Hover** draws a crisp highlight frame & label badge over any tagged zone/item (`data-edit-zone` / `data-edit-item`).
    - **Left-Click** intercepts normal UI actions and opens a context-aware floating **Inspector Popover** right next to the element (color pickers, wallpaper opacity/blur, corner radius, spacing/density, hide/show, and per-element reset).
    - **Hold & Drag** reorders composer buttons, rearranges sidebar sections, flips the Server Rail between left/right edges with live drop zones, and drag-resizes sidebar width via a live edge handle.
    - **Right-Click** navigates normally through servers, folders, channels, DMs, and tabs so you can preview your theme anywhere without leaving Edit Mode. First `Esc` closes the inspector; second `Esc` saves & exits.
  - **Discord Settings Parity:** My Account (masked email/phone reveal, 2FA/Verified badges, quick status switcher, Copy ID), Privacy & Safety, Devices & Sessions (`GET /auth/sessions` + revoke), Connections (`GET /users/@me/connections`), Notifications (desktop, local subtle chime, badge style, DND suppression), Text & Images (24h time, hover spoilers, link previews), Accessibility (reduced motion, saturation slider, high-contrast borders), customizable Keybinds, Advanced (Developer Mode, Clear Local Cache, Performance HUD), and an honest **Voice & Video** placeholder with zero fake controls.
- **Modular 14-Plugin Registry (`src/plugins/registry.ts`):**
  - Houses every Discclient power feature beyond vanilla Discord: *Silent Typing*, *Clean URLs*, *Local Message Edit & Delete Logger*, *Local Profile Themes*, *Exact Timestamps*, *Jump to Top Button*, *Lightbox Quick Image Editor*, *Free External Emojis (48px Link Mode)*, *Visual Formatting Mode (Aa)*, *Browser-Style Tab System*, *Favorites Hub & Pinned DMs*, *Show Hidden Channels*, *Quick ID Copy*, and *Performance HUD* (live FPS + real Gateway Heartbeat ACK RTT + cached channel count).
  - Includes one-click **Vanilla Mode (All Off)** to strip Discclient down to a pure vanilla Discord client.
- **"Nitro" Easter-Egg Tab (`NitroJokePage.tsx`):** Sits cleanly in the Home sidebar (hideable in Layout & Declutter) and opens **"Just Kidding."**, pointing users directly to the free Theme & Profile Studio.
- **Client Essentials:** Extracted fuzzy `QuickSwitcher` (`Ctrl+K`/`Ctrl+T`), right-click Context Menus on messages, channels, users, DMs, servers, and folders, `Shift+Esc` Mark All Read, and inline bottom-left Status Picker.

---

## 5.6. Core Chatting Finalization (0ms SQLite Engine, Voice Messages, Split-View & CLI)

- **0ms-Latency SQLite Engine (`cache.rs`, `ChatView.tsx`, `Sidebar.tsx`):**
  - Embedded WAL-mode SQLite database (`AppData/cache.db`, `0600`) powered by `rusqlite` (`bundled` + FTS5) caches guilds, channels, users, messages, edit revisions, bookmarks, offline queue items, and OpenGraph previews.
  - Hovering any channel/DM for 50 ms pre-warms its cached messages into memory; clicking renders in <2 ms while reconciling fresh messages silently in the background.
  - Long timelines (`>160` messages) virtualize cleanly to stay locked at 60 fps while preserving per-channel scroll offset, unsent drafts, and active reply target.
  - Instant `messages_fts` full-text search runs immediately alongside Discord's remote search, and Settings → Advanced displays live SQLite cache size and row counts.
- **Toggleable Offline Action Queue & Gateway Resilience (`cache.rs`, `discord.rs`, `MainShell.tsx`):**
  - Automatic `429 Retry-After` backoff inside `discord::request_json` + Gateway `RESUME` (op 6) with `session_id` & `seq`.
  - When offline and the **Offline Action Queue** plugin is ON, outgoing messages queue in SQLite (`pending_actions`), render inline with a `Queued (Offline)` badge + **Retry / Cancel** buttons, and flush automatically in strict FIFO order on reconnect.
- **Persistent SQLite Message Logger (`cache.rs`, `ChatView.tsx`, `SettingsModal.tsx`):**
  - Deleted messages render in crisp crimson with a `DELETED` pill and a quick inline `×` dismiss button (which removes it from view and clears its SQLite delete log); edit revision history (`(edited · history N)` interactive inline accordion with timestamps) persists across restarts, with a one-click **Clear Message Logs** button in Settings → Plugins.
- **Interactive Bot Message Components (`discord.rs`, `gateway.rs`, `ChatView.tsx`):**
  - Parses Action Rows (`components`, including Components V2 nested containers/section accessories) from REST and Gateway (`MESSAGE_CREATE` / `MESSAGE_UPDATE`), renders Primary/Secondary/Success/Danger/Link buttons (with custom/unicode emoji & disabled states) and select menus, and dispatches `POST /interactions` (`type: 3`) with the live Gateway `session_id`.
- **Upgraded Rich Links, OpenGraph & Power-User Chatting (`ChatView.tsx`, `MessageComposer.tsx`, `discord.rs`):**
  - Click-to-play facades for Medal.tv, YouTube, TikTok, Twitch, Streamable, and direct videos; SSRF-safe Rust OpenGraph fallback cards cached in SQLite when Discord provides no embed.
  - Drag-and-drop & `Ctrl+V` file uploads with **Spoiler** toggle and automatic/1-click canvas **Auto-Compression** to WebP/JPEG under Discord's 10 MB non-Nitro wall.
  - `↑` in an empty composer edits your last sent message; toggleable **Double-Click Quick Reply / Edit**; **Local Keyword Highlights & Noise Filters**; and crisp language-badged code blocks with checkmark Copy feedback.
- **Signature Features (`MainShell.tsx`, `BookmarksAndInbox.tsx`):**
  - **Split-View:** Open a second chat side-by-side (`Shift+Click` any channel/DM or click the Split header icon) with a draggable divider.
  - **Local Bookmarks (`Ctrl+B`):** SQLite-backed message bookmarks with tags, notes, instant search, and jump-to-message.
  - **Unified Fast Inbox (`Ctrl+I`):** Shows unread DMs and mentions across servers with inline Quick-Reply without leaving your active channel.
- **Native Desktop Voice Messages (`VoiceRecorderBar.tsx`, `discord.rs`, `ChatView.tsx`):**
  - Record straight from your PC mic with a live animated waveform, timer, Pause/Resume, Preview playback, Trash, and Send.
  - Pure-Rust WebM/Opus → Ogg/Opus remuxer (plus `ffmpeg` fallback) + real 3-step Discord attachment upload (`POST /channels/{id}/attachments` → `PUT upload_url` → `POST /messages` with `flags: 8192`, `duration_secs`, and base64 `waveform`).
  - **1-Click Voice Download** button on every inline voice player saves `voice-<author>-<timestamp>.ogg` cleanly.
- **Opt-In Developer Terminal CLI (`cli.rs`, `main.rs`, `SettingsModal.tsx`):**
  - Disabled by default (`Settings → Advanced → Developer CLI`). Supports `discclient send <target> "<msg>|-" [--file <path>]`, `discclient status <state> [text]`, and `discclient channels [query] [--json]`.
  - Routes through a `0600` local Unix Domain Socket (`XDG_RUNTIME_DIR/discclient.ipc.sock`) when the GUI is open and falls back to headless execution when closed, with a built-in soft rate limiter (~1.4 sends/sec) and zero exposed HTTP ports.

---

## 6. Tauri Commands Reference

| Command | Arguments | Return |
| :--- | :--- | :--- |
| `restore_session` | *(none)* | `DiscordUser \| null` |
| `start_in_window_discord_login` | *(none)* | `void` (navigates single window to Discord login) |
| `login_with_token` | `{ token }` | `DiscordUser` |
| `logout` | *(none)* | `void` |
| `list_saved_accounts` / `switch_account` / `start_add_account_login` / `remove_saved_account` | `{ userId? }` | `SavedAccountSummary[]` / `DiscordUser` / `void` |
| `start_gateway` / `stop_gateway` | *(none)* | `ReadySnapshot \| null` / `void` |
| `get_guild_channels` | `{ guildId }` | `ChannelSummary[]` |
| `get_messages` / `get_cached_messages` / `prefetch_channel_messages` / `get_messages_around` | `{ channelId, [before / aroundId] }` | `Message[]` / `void` |
| `send_message` | `{ channelId, content, replyToMessageId }` | `Message` |
| `send_message_with_files` | `{ channelId, content, replyToMessageId, files }` | `Message` |
| `edit_message` / `delete_message` | `{ channelId, messageId, [content] }` | `Message` / `void` |
| `send_friend_request` / `accept_friend_request` / `remove_relationship` | `{ username }` / `{ userId }` | `void` |
| `open_dm` / `create_group_dm` | `{ recipientId }` / `{ recipientIds }` | `DmChannel` |
| `get_favorite_gifs` / `search_gifs` / `toggle_favorite_gif` | `{ forceRefresh }` / `{ query, apiKey }` / `{ gif, favorite }` | `GifResult[]` |
| `get_sticker_packs` / `get_sticker_lottie` / `send_sticker` | `{ stickerId? }` / `{ channelId, stickerId, replyToMessageId? }` | `StickerPack[]` / `string` / `Message` |
| `toggle_reaction` | `{ channelId, messageId, emojiName, emojiId, add }` | `void` |
| `get_application_commands` | `{ guildId, channelId }` | `ApplicationCommand[]` |
| `invoke_slash_command` | `{ channelId, guildId, commandId, applicationId, version, name, options }` | `void` |
| `click_message_component` | `{ channelId, guildId?, messageId, applicationId, customId, componentType, values?, messageFlags? }` | `void` |
| `download_media_file` | `{ url?, dataBase64?, filename }` | `string` (saved file path) |
| `get_user_profile` | `{ userId, guildId? }` | `UserProfile` |
| `send_typing` / `ack_message` | `{ channelId, [messageId] }` | `void` |
| `search_messages` | `{ guildId?, channelId, query }` | `Message[]` |
| `set_guild_muted` / `update_guild_settings` / `save_guild_folders` | `{ guildId, ... }` / `{ folders }` | `void` |
| `set_user_note` / `close_dm_channel` / `block_user` / `set_dm_muted` | `{ userId / channelId, ... }` | `void` |
| `create_channel_invite` / `update_guild_nickname` / `leave_guild` | `{ channelId / guildId, ... }` | `string` / `void` |
| `send_desktop_notification` | `{ title, body }` | `void` |
| `load_client_settings` / `save_client_settings` / `clear_local_caches` | `{ settings? }` | `JSON \| null` / `void` |
| `load_profile_overrides` / `save_profile_override` / `reset_profile_override` | `{ userId?, overrideData? }` | `ProfileOverridesMap` |
| `get_account_details` / `update_own_account` / `update_own_profile` / `update_own_status` | `{ ... }` | `AccountDetails` / `void` |
| `get_auth_sessions` / `revoke_auth_session` / `get_user_connections` / `update_privacy_settings` | `{ ... }` | `AuthSessionInfo[]` / `UserConnection[]` / `void` |
| `search_local_messages` / `get_cache_stats` | `{ query, channelId?, limit? }` | `LocalSearchHit[]` / `CacheStats` |
| `record_message_edit_log` / `record_message_delete_log` / `get_channel_message_logs` / `clear_message_logs` | `{ ... }` | `ChannelMessageLogs` / `void` |
| `enqueue_offline_action` / `list_offline_actions` / `remove_offline_action` / `flush_offline_actions` | `{ ... }` | `PendingAction[]` / `FlushedActionResult[]` |
| `upsert_bookmark` / `remove_bookmark` / `list_bookmarks` | `{ entry / messageId / query? }` | `BookmarkEntry[]` / `void` |
| `fetch_opengraph_preview` | `{ url }` | `OpenGraphMeta` |
| `send_voice_message` | `{ channelId, audioBase64, durationSecs, waveform, replyToMessageId? }` | `Message` |
| `list_audio_devices` / `get_voice_diagnostics` / `update_voice_config` | `{ config? }` | `AudioDeviceList` / `VoiceDiagnostics` / `void` |
| `join_voice_channel` / `leave_voice_channel` / `set_voice_self_flags` | `{ guildId?, channelId, ... }` | `VoiceDiagnostics` |
| `set_voice_user_audio` / `set_voice_ptt_active` / `start_mic_test` / `stop_mic_test` | `{ userId, volume, muted }` / `{ active }` | `void` |
| `ring_dm_call` / `stop_ringing_dm_call` | `{ channelId, recipients? }` | `void` |
| `list_soundboard_clips` / `import_soundboard_clip` / `delete_soundboard_clip` | `{ ... }` | `SoundboardClip[]` / `SoundboardClip` |
| `play_soundboard_clip` / `stop_all_soundboard_clips` / `search_community_sounds` / `play_community_sound` | `{ clipId / query / sound, ... }` | `void` / `CommunitySound[]` / `SoundboardClip \| null` |
| `get_guild_soundboard_sounds` / `trigger_guild_soundboard_sound` | `{ guildId? }` / `{ channelId, soundId, sourceGuildId? }` | `GuildSoundboardSound[]` / `void` |
| `register_media_stream` / `remove_media_stream` / `list_media_streams` | `{ descriptor / streamId }` | `StreamDescriptor` / `void` / `StreamDescriptor[]` |
| `open_stream_popout` / `close_stream_popout` / `set_popout_always_on_top` / `relay_stream_frame` / `list_capture_sources` / `start_native_screen_capture` / `stop_native_screen_capture` | `{ streamId, ... }` | `string` / `void` / `CaptureSourceInfo[]` / `StreamDescriptor` |
| `connect_voicemod` / `disconnect_voicemod` / `get_voicemod_state` | `{ port, clientKey }` | `VoicemodState` |
| `voicemod_select_voice` / `voicemod_play_sound` / `voicemod_stop_all_sounds` / `voicemod_toggle_feature` / `voicemod_refresh_catalog` | `{ voiceId / soundId / feature }` | `void` |

---

## 7. v0.4.0 Voice, Video, Multi-Popout Screenshare, Soundboard & Voicemod Architecture

- **Native Rust Voice Engine (`src-tauri/src/voice.rs`):**
  - Connects to Discord Voice Gateway **v8** (`wss://<endpoint>/?v=8`), completes 74-byte UDP IP Discovery, negotiates modern AEAD RTP transport encryption (`aead_xchacha20_poly1305_rtpsize` with `aead_aes256_gcm_rtpsize` fallback; deprecated `xsalsa20_poly1305*` modes are rejected), and runs **Discord DAVE v1 End-to-End Encryption (OpenMLS via `davey`)** across Voice Gateway Opcodes 21–31 (binary MLS External Sender, Key Package, Proposals, Commit/Welcome, and epoch transitions).
  - Runs a dedicated, hot-swappable `cpal` audio I/O thread (48 kHz mono 20 ms / 960-sample frames) with built-in **RNNoise (`nnnoiseless`)** local noise suppression, studio-grade **Clean Mic Boost (`0 dB` to `+18 dB`)** + per-user **0%–400% Clean Volume Boost** (smooth fast-attack compressor + soft-knee peak limiter running *after* RNNoise so quiet voices get loud and crisp without clipping), adaptive VAD / Push-to-Talk with configurable release delay, AGC, live speaking rings, **Live Mic Test** loopback, synthesized chimes, and real-time diagnostics.
  - **Built-In Zero-API-Key Voicemod Tuna & Local Soundboard:** Search and play 500,000+ community sounds directly from Voicemod Tuna (`tuna-api.voicemod.net`) with zero API keys or accounts (with 1-click save to `AppData/soundboard/`), or import custom `.mp3`/`.wav`/`.ogg` clips decoded in pure Rust (`symphonia`) and mixed straight into the outgoing Opus voice stream + local preview.
- **Video, Camera & Multi-Window Popout Streams (`src-tauri/src/media_stream.rs`, `CallStage.tsx`, `StreamPopout.tsx`, `MainShell.tsx`):**
  - Active camera & screenshare `MediaStream` lifecycles and popout frame relays live in `MainShell.tsx`, so clicking any server, channel, DM, browser tab, or `Ctrl+K` while in a call switches immediately to that chat without dropping voice, video, screenshares, or popout windows. An unobtrusive bottom-right **Mini Call Pill** and the pinned sidebar **Voice Connection Bar** let you jump back into `CallStage` in 1 click.
  - Clicking **Screenshare** opens one compact inline popover above the button (`720p`/`1080p`/`Source`, `15`/`30`/`60` FPS, Share System Audio, monitor/window/region selection, plus a built-in **Drawing Board (Whiteboard)** interactive canvas with Pen, Highlighter, Eraser, color swatches, brush size, dark/light background toggle, Undo, Clear, and live Pop Out relay).
  - Clicking **Pop Out Window** spawns an independent Tauri `WebviewWindow` (`stream-popout-<stream_id>`) routed directly via `?popout_stream=<id>` in `App.tsx` (zero duplicate app shell/Gateway boot), featuring auto-hiding controls, volume/mute, Always-on-Top pin, Fit/Fill/Zoom, Fullscreen, stats pill, and seamless **Dock Back** on close.
- **Real Voice & Video Settings (`src/components/VoiceSettings.tsx`):**
  - Replaces the old placeholder tab in `SettingsModal.tsx`, persisting all audio/video/VAD/PTT/RNNoise/Voicemod preferences atomically in `AppData/settings.json`.
- **Opt-In Voicemod Control API Bridge (`src-tauri/src/voicemod.rs`, `SoundboardDrawer.tsx`):**
  - Optional local WebSocket client (`ws://127.0.0.1:<port>/v1`) for switching Voicemod voices, triggering Voicemod soundboards, and toggling *Voice Changer*, *Hear Myself*, and *Background Effects*; degrades quietly when Voicemod is not installed or running.

---

## 8. v0.5.0 Complete Power-User Replacement Suite (Phases 1–6)

- **Phase 1 — 0ms Media Disk Cache & Performance (`media_cache.rs`, `MediaLightbox.tsx`, `MainShell.tsx`):**
  - Rust LRU media disk cache (`AppData/media_cache/`) with configurable 250 MB – 5 GB limit slider, Clear button, and host allowlist.
  - Adjacent Lightbox image preloading, `React.lazy` code-split heavy overlays, idle tab RAM trimming, CSS `contain`/`content-visibility`, and toggleable Auto Low-Power Mode when unfocused.
- **Phase 2 — Native OS & Desktop Integration (`desktop.rs`):**
  - Native Tauri v2 System Tray icon with unread/voice tooltip badge and quick menu (Show/Hide, Status switcher, Toggle Mute/Deafen, Quit), toggleable Minimize/Close-to-Tray, click-to-jump OS notifications, atomic `AppData/window_state.json` geometry persistence, `discclient://` / `discord://` deep link parser, configurable voice hotkeys (`Ctrl+Shift+M` / `Ctrl+Shift+D`), and composer spellcheck toggle.
- **Phase 3 — Permissions Engine, Server Creation, Admin & Voice Moderation (`src/utils/permissions.ts`, `guild_admin.rs`, `CreateServerModal.tsx`, `ServerSettingsModal.tsx`):**
  - BigInt effective guild & channel permissions engine (`computeGuildPermissions`, `computeChannelPermissions`).
  - `+` Add/Join Server modal (templates + invite join), full Server Settings modal (Overview + owner-only Delete Server, Roles CRUD + Permission Matrix + Drag-and-Drop Hierarchy, Channels/Categories CRUD + Allow/Inherit/Deny Overwrites, Bans Manager, Audit Log Viewer, Invites & Emoji/Sticker Manager).
  - Drag-and-drop voice user moving (`MOVE_MEMBERS`), right-click voice admin menu (Move, Disconnect, Server Mute/Deafen + red server-mod indicators), drag-and-drop channel sorting, and permission-gated member moderation (Kick, Ban, Timeout, Nickname).
- **Phase 4 — Multi-Account Isolation & Drop-In Plugin SDK (`accounts.rs`, `plugins.rs`, `src/plugins/sdk.ts`):**
  - Per-account isolated cache paths + `0600` multi-account storage, dynamic `AppData/plugins/*.js` loader with static capability badges, error-bounded `window.DiscclientAPI` SDK, "Open Plugins Folder", "Reload All Plugins", and 1-click `hello-world.js` starter generator.
- **Phase 5 — Rich Chat & Community Parity (`community.rs`, `ForumView.tsx`, `CommunityModals.tsx`):**
  - Interactive Discord Polls, full Forum Channels view & New Post composer, Scheduled Server Events + RSVP, inline `#channel` autocomplete, multi-message bulk selection (`Shift+Click` → Copy Transcript / Delete Own), SQLite local Scheduled Messages with 5s auto-dispatcher, inline Message Translator, and custom Gateway Rich Presence activity setter.
- **Phase 6 — Data Sovereignty & Power Tools (`exporter.rs`, `PowerToolsModals.tsx`):**
  - Standalone HTML / Markdown / JSON Chat & DM Exporter with optional `assets/` media bundling, 100% offline "Discclient Stats / Wrapped" dashboard (7×24 activity heatmap, top channels, top words), 1-click portable Settings/Theme/Bookmarks Backup & Restore, Keyboard Shortcut Cheat Sheet (`Ctrl+/`), Global Command Palette (`Ctrl+Shift+P`), and Redacted Diagnostics Report (scrubbing all tokens & emails).

---

## 9. Running, Building & Testing Locally

```bash
# Install dependencies and run in development mode:
npm install
npm run tauri dev

# Verification & production build:
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri build
```

---

## 9. Next Steps

- Member list sidebar for servers.
- Direct WebRTC remote video track decoding for multi-participant remote Go Live streams.
