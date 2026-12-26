mod accounts;
mod auth;
mod cache;
mod cli;
mod community;
mod desktop;
mod discord;
mod exporter;
mod gateway;
mod guild_admin;
mod media_cache;
mod media_stream;
mod plugins;
mod settings;
mod storage;
mod voice;
mod voicemod;

pub use cli::maybe_run_cli;

use accounts::AccountIsolationInfo;
use auth::{AuthError, DiscordUser};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use cache::{
    BookmarkEntry, CacheDb, CacheStats, ChannelMessageLogs, LocalSearchHit, OpenGraphMeta,
    PendingAction,
};
use community::{ForumPostSummary, ScheduledEventSummary, ScheduledMessageEntry};
use exporter::{ExportResult, LocalWrappedStats};
use desktop::{DeepLinkTarget, DesktopState, WindowState};
use discord::{
    AccountDetails, ApplicationCommand, AuthSessionInfo, ChannelSummary, DmChannel, GifResult,
    GuildFolder, GuildSoundboardSound, Message, SlashCommandOptionInput, StickerPack, UploadFile,
    UserConnection, UserProfile,
};
use gateway::{GatewayManager, ReadySnapshot};
use guild_admin::{
    AdminRole, AuditLogEntry, ChannelPositionInput, GuildBanEntry, GuildInviteEntry,
    RolePositionInput,
};
use media_cache::{CachedMediaResult, MediaCache, MediaCacheStats};
use media_stream::{CaptureSourceInfo, MediaStreamManager, StreamDescriptor, StreamFrameSync};
use plugins::ExternalPluginInfo;
use serde_json::Value;
use settings::{LocalProfileOverride, ProfileOverridesMap};
use voice::{
    AudioDeviceList, CommunitySound, SoundboardClip, VoiceConfig, VoiceDiagnostics, VoiceManager,
};
use voicemod::{VoicemodManager, VoicemodState};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use storage::{SavedAccountSummary, StoredSession};
use tauri::path::BaseDirectory;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Size, State, Url, WebviewWindowBuilder};

const MAIN_WINDOW_LABEL: &str = "main";
const PROFILE_CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Debug, Clone)]
pub struct SessionData {
    pub token: String,
    pub user: DiscordUser,
    pub cookies: Vec<String>,
}

/// Unified shared runtime state: single validated session, single pooled HTTP client,
/// single-window login navigation state, and in-memory caches for messages & favorite GIFs.
pub struct AppState {
    pub session: Arc<RwLock<Option<SessionData>>>,
    pub http: reqwest::Client,
    pub cache: Arc<CacheDb>,
    pub message_cache: Arc<RwLock<HashMap<String, Vec<Message>>>>,
    pub prefetch_in_flight: Arc<Mutex<HashSet<String>>>,
    pub profile_cache: Arc<RwLock<HashMap<String, (Instant, UserProfile)>>>,
    pub favorite_gifs_cache: Arc<RwLock<Option<Vec<GifResult>>>>,
    pub sticker_packs_cache: Arc<RwLock<Option<Vec<StickerPack>>>>,
    pub sticker_lottie_cache: Arc<RwLock<HashMap<String, String>>>,
    pub command_cache: Arc<RwLock<HashMap<String, Vec<ApplicationCommand>>>>,
    pub home_url: Mutex<Option<Url>>,
    pub pending_login_error: Mutex<Option<AuthError>>,
    pub webview_auth_in_flight: AtomicBool,
}

impl AppState {
    fn new(cache: Arc<CacheDb>) -> Self {
        Self {
            session: Arc::new(RwLock::new(None)),
            http: auth::build_shared_http_client(),
            cache,
            message_cache: Arc::new(RwLock::new(HashMap::new())),
            prefetch_in_flight: Arc::new(Mutex::new(HashSet::new())),
            profile_cache: Arc::new(RwLock::new(HashMap::new())),
            favorite_gifs_cache: Arc::new(RwLock::new(None)),
            sticker_packs_cache: Arc::new(RwLock::new(None)),
            sticker_lottie_cache: Arc::new(RwLock::new(HashMap::new())),
            command_cache: Arc::new(RwLock::new(HashMap::new())),
            home_url: Mutex::new(None),
            pending_login_error: Mutex::new(None),
            webview_auth_in_flight: AtomicBool::new(false),
        }
    }

    fn set_session(&self, data: SessionData) {
        if let Ok(mut guard) = self.session.write() {
            *guard = Some(data);
        }
    }

    fn get_session(&self) -> Option<SessionData> {
        self.session.read().ok().and_then(|g| g.clone())
    }

    pub fn get_token(&self) -> Option<String> {
        self.session
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.token.clone()))
    }

    fn record_home_url(&self, url: Url) {
        if let Ok(mut guard) = self.home_url.lock() {
            if guard.is_none() {
                *guard = Some(url);
            }
        }
    }

    fn get_home_url(&self, app: &AppHandle) -> Url {
        if let Ok(guard) = self.home_url.lock() {
            if let Some(url) = guard.as_ref() {
                return url.clone();
            }
        }
        if cfg!(debug_assertions) {
            if let Some(dev_url) = app.config().build.dev_url.as_ref() {
                return dev_url.clone();
            }
        }
        #[cfg(target_os = "windows")]
        let fallback = "http://tauri.localhost/index.html";
        #[cfg(not(target_os = "windows"))]
        let fallback = "tauri://localhost/index.html";
        Url::parse(fallback).expect("valid fallback app URL")
    }

    fn set_pending_login_error(&self, err: AuthError) {
        if let Ok(mut guard) = self.pending_login_error.lock() {
            *guard = Some(err);
        }
    }

    fn take_pending_login_error(&self) -> Option<AuthError> {
        self.pending_login_error.lock().ok().and_then(|mut g| g.take())
    }

    fn clear_caches(&self) {
        if let Ok(mut cache) = self.message_cache.write() {
            cache.clear();
        }
        if let Ok(mut inflight) = self.prefetch_in_flight.lock() {
            inflight.clear();
        }
        if let Ok(mut profiles) = self.profile_cache.write() {
            profiles.clear();
        }
        if let Ok(mut gifs) = self.favorite_gifs_cache.write() {
            *gifs = None;
        }
        if let Ok(mut packs) = self.sticker_packs_cache.write() {
            *packs = None;
        }
        if let Ok(mut cmds) = self.command_cache.write() {
            cmds.clear();
        }
    }

    fn clear_all(&self) {
        if let Ok(mut guard) = self.session.write() {
            *guard = None;
        }
        self.clear_caches();
        let _ = self.take_pending_login_error();
        self.webview_auth_in_flight.store(false, Ordering::SeqCst);
    }
}

fn current_unix_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn require_token(state: &AppState) -> Result<String, String> {
    state.get_token().filter(|t| !t.is_empty()).ok_or_else(|| {
        eprintln!("[discclient::rest] request attempted with empty AppState session");
        "Not signed in. Please sign in again.".to_string()
    })
}

fn expand_main_window(app: &AppHandle) {
    if let Some(main_win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = main_win.set_focus();
        let _ = main_win.set_size(Size::Logical(LogicalSize::new(1240.0, 820.0)));
        let _ = main_win.center();
        let _ = main_win.maximize();
    }
}

fn compact_main_window(app: &AppHandle) {
    if let Some(main_win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = main_win.unmaximize();
        let _ = main_win.set_size(Size::Logical(LogicalSize::new(900.0, 600.0)));
        let _ = main_win.center();
    }
}

fn navigate_main_home(app: &AppHandle) {
    let home = app.state::<AppState>().get_home_url(app);
    if let Some(main_win) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        eprintln!("[discclient::login] returning single window to Discclient UI");
        let _ = main_win.navigate(home);
    }
}

async fn finalize_login(
    app: &AppHandle,
    raw_token: &str,
    mut extra_cookies: Vec<String>,
    start_gateway_now: bool,
) -> Result<DiscordUser, AuthError> {
    let state = app.state::<AppState>();
    let validated = auth::validate_token(&state.http, raw_token).await?;
    eprintln!(
        "[discclient::login] /users/@me verified -> @{} ({})",
        validated.user.username, validated.user.id
    );

    extra_cookies.extend(validated.cookies);

    let session = StoredSession {
        token: validated.token.clone(),
        cookies: extra_cookies.clone(),
        user_id: Some(validated.user.id.clone()),
        user: Some(validated.user.clone()),
        saved_at: Some(current_unix_timestamp()),
    };

    storage::save_session(app, &session).map_err(AuthError::Storage)?;
    let _ = storage::upsert_account(app, &validated.user, &session);

    // Stop any previous account's gateway and flush caches before activating the new session.
    app.state::<GatewayManager>().stop();
    state.clear_caches();
    state.set_session(SessionData {
        token: validated.token.clone(),
        user: validated.user.clone(),
        cookies: extra_cookies,
    });

    if start_gateway_now {
        let _ = app
            .state::<GatewayManager>()
            .start(app.clone(), validated.token);
    }

    eprintln!(
        "[discclient::login] session saved to AppData & AppState ({} cookie entries)",
        session.cookies.len()
    );
    Ok(validated.user)
}

#[tauri::command]
async fn restore_session(
    app: AppHandle,
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
) -> Result<Option<DiscordUser>, AuthError> {
    // Instant 0 ms handoff right after returning from in-window Discord login.
    if let Some(active) = state.get_session() {
        let _ = gw.start(app.clone(), active.token);
        expand_main_window(&app);
        return Ok(Some(active.user));
    }

    if let Some(login_err) = state.take_pending_login_error() {
        return Err(login_err);
    }

    let stored = storage::load_session(&app).map_err(AuthError::Storage)?;
    let Some(existing) = stored else {
        return Ok(None);
    };

    // Fast-boot path: when we have a cached DiscordUser from a previous session, hydrate
    // AppState + cached ReadySnapshot immediately (<20 ms) and start Gateway + /users/@me
    // verification in parallel so startup never stalls behind a network waterfall.
    if let Some(cached_user) = existing.user.clone() {
        let token_clone = existing.token.clone();
        let cookies_clone = existing.cookies.clone();
        state.set_session(SessionData {
            token: token_clone.clone(),
            user: cached_user.clone(),
            cookies: cookies_clone.clone(),
        });

        if let Some(cached_ready) = storage::load_ready_cache(&app, &cached_user.id) {
            eprintln!(
                "[startup] fast-boot hydrated cached ReadySnapshot ({} guilds, {} DMs)",
                cached_ready.guilds.len(),
                cached_ready.private_channels.len()
            );
            gw.seed_cached_snapshot(cached_ready);
        }

        let _ = gw.start(app.clone(), token_clone.clone());
        expand_main_window(&app);

        let app_bg = app.clone();
        tauri::async_runtime::spawn(async move {
            let st = app_bg.state::<AppState>();
            match auth::validate_token(&st.http, &token_clone).await {
                Ok(validated) => {
                    let cookies = if validated.cookies.is_empty() {
                        cookies_clone
                    } else {
                        validated.cookies
                    };
                    let updated = StoredSession {
                        token: validated.token.clone(),
                        cookies: cookies.clone(),
                        user_id: Some(validated.user.id.clone()),
                        user: Some(validated.user.clone()),
                        saved_at: Some(current_unix_timestamp()),
                    };
                    st.set_session(SessionData {
                        token: validated.token.clone(),
                        user: validated.user.clone(),
                        cookies,
                    });
                    let _ = storage::save_session(&app_bg, &updated);
                    let _ = storage::upsert_account(&app_bg, &validated.user, &updated);
                }
                Err(AuthError::InvalidToken(_)) | Err(AuthError::EmptyToken(_)) => {
                    eprintln!("[startup] background /users/@me returned 401; invalidating session");
                    app_bg.state::<GatewayManager>().stop();
                    st.clear_all();
                    let _ = storage::clear_session(&app_bg);
                    compact_main_window(&app_bg);
                    let _ = app_bg.emit_to(MAIN_WINDOW_LABEL, "session-expired", ());
                }
                Err(err) => {
                    eprintln!("[startup] background validation transient error (keeping session): {err:?}");
                }
            }
        });

        return Ok(Some(cached_user));
    }

    match auth::validate_token(&state.http, &existing.token).await {
        Ok(validated) => {
            let cookies = if validated.cookies.is_empty() {
                existing.cookies
            } else {
                validated.cookies
            };

            let updated = StoredSession {
                token: validated.token.clone(),
                cookies: cookies.clone(),
                user_id: Some(validated.user.id.clone()),
                user: Some(validated.user.clone()),
                saved_at: Some(current_unix_timestamp()),
            };
            state.set_session(SessionData {
                token: validated.token.clone(),
                user: validated.user.clone(),
                cookies,
            });
            let _ = storage::save_session(&app, &updated);
            let _ = storage::upsert_account(&app, &validated.user, &updated);

            let _ = gw.start(app.clone(), validated.token);
            expand_main_window(&app);
            eprintln!(
                "[startup] session valid -> @{} (AppState ready, Gateway started)",
                validated.user.username
            );
            Ok(Some(validated.user))
        }
        // Only wipe the saved session when Discord explicitly rejects it with 401 Unauthorized.
        Err(AuthError::InvalidToken(_)) | Err(AuthError::EmptyToken(_)) => {
            eprintln!("[startup] Discord returned 401 Unauthorized; wiping saved session");
            state.clear_all();
            let _ = storage::clear_session(&app);
            Ok(None)
        }
        // Preserve saved session on network errors, timeouts, 403s, or 5xx responses.
        Err(err) => {
            eprintln!(
                "[startup] transient error validating session (keeping saved session intact): {err:?}"
            );
            Err(err)
        }
    }
}

/// Navigates the single `"main"` window directly to `https://discord.com/login`.
/// Once login completes, the window automatically returns to Discclient's `MainShell`.
#[tauri::command]
fn start_in_window_discord_login(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), AuthError> {
    let login_url = auth::DISCORD_LOGIN_URL
        .parse()
        .map_err(|e| AuthError::Network(format!("Invalid Discord login URL: {e}")))?;

    let main_win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AuthError::Network("Main window is unavailable.".to_string()))?;

    state.webview_auth_in_flight.store(false, Ordering::SeqCst);
    let _ = state.take_pending_login_error();

    eprintln!(
        "[discclient::login] navigating single window to {}",
        auth::DISCORD_LOGIN_URL
    );
    main_win
        .navigate(login_url)
        .map_err(|e| AuthError::Network(format!("Failed to load Discord login: {e}")))?;
    Ok(())
}

#[tauri::command]
async fn login_with_token(app: AppHandle, token: String) -> Result<DiscordUser, AuthError> {
    let user = finalize_login(&app, &token, Vec::new(), true).await?;
    expand_main_window(&app);
    Ok(user)
}

#[tauri::command]
fn logout(
    app: AppHandle,
    gw: State<'_, GatewayManager>,
    voice: State<'_, VoiceManager>,
    media: State<'_, MediaStreamManager>,
    state: State<'_, AppState>,
) -> Result<(), AuthError> {
    media.stop_all_native_captures(&app);
    voice.leave_channel(&app, &gw);
    gw.stop();
    state.clear_all();
    storage::clear_session(&app).map_err(AuthError::Storage)?;
    compact_main_window(&app);
    Ok(())
}

// --- Multi-Account Switcher ---

#[tauri::command]
fn list_saved_accounts(app: AppHandle) -> Vec<SavedAccountSummary> {
    storage::list_accounts(&app)
}

#[tauri::command]
async fn switch_account(app: AppHandle, user_id: String) -> Result<DiscordUser, AuthError> {
    let saved = storage::load_account_session(&app, &user_id).ok_or_else(|| {
        AuthError::InvalidToken("Saved account was not found. Please sign in again.".to_string())
    })?;
    let user = finalize_login(&app, &saved.token, saved.cookies, true).await?;
    expand_main_window(&app);
    eprintln!("[discclient::accounts] switched account -> @{}", user.username);
    Ok(user)
}

#[tauri::command]
fn start_add_account_login(app: AppHandle, state: State<'_, AppState>) -> Result<(), AuthError> {
    let login_url = format!("{}?discclient_add_account=1", auth::DISCORD_LOGIN_URL)
        .parse()
        .map_err(|e| AuthError::Network(format!("Invalid Discord login URL: {e}")))?;

    let main_win = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| AuthError::Network("Main window is unavailable.".to_string()))?;

    state.webview_auth_in_flight.store(false, Ordering::SeqCst);
    let _ = state.take_pending_login_error();

    eprintln!("[discclient::accounts] navigating single window to add a Discord account");
    main_win
        .navigate(login_url)
        .map_err(|e| AuthError::Network(format!("Failed to load Discord login: {e}")))?;
    Ok(())
}

#[tauri::command]
fn remove_saved_account(app: AppHandle, user_id: String) -> Result<Vec<SavedAccountSummary>, String> {
    storage::remove_account(&app, &user_id)?;
    Ok(storage::list_accounts(&app))
}

// --- v0.3: Profiles, Typing, Read ACK, Search, Server Management & Desktop Notifications ---

#[tauri::command]
async fn get_user_profile(
    state: State<'_, AppState>,
    user_id: String,
    guild_id: Option<String>,
) -> Result<UserProfile, String> {
    let cache_key = format!("{}:{}", user_id, guild_id.as_deref().unwrap_or(""));
    if let Ok(guard) = state.profile_cache.read() {
        if let Some((ts, cached)) = guard.get(&cache_key) {
            if ts.elapsed() < PROFILE_CACHE_TTL {
                return Ok(cached.clone());
            }
        }
    }

    let token = require_token(&state)?;
    let profile =
        discord::fetch_user_profile(&state.http, &token, &user_id, guild_id.as_deref()).await?;

    if let Ok(mut guard) = state.profile_cache.write() {
        if guard.len() > 160 {
            guard.clear();
        }
        guard.insert(cache_key, (Instant::now(), profile.clone()));
    }
    Ok(profile)
}

#[tauri::command]
async fn prefetch_channel_messages(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<(), String> {
    // Already cached in memory — zero round-trip needed.
    if let Ok(cache) = state.message_cache.read() {
        if cache.contains_key(&channel_id) {
            return Ok(());
        }
    }
    // Warm in-memory cache immediately from SQLite (<1ms) so clicking renders at 0ms.
    if let Ok(disk_msgs) = state.cache.get_channel_messages(&channel_id, 50, false) {
        if !disk_msgs.is_empty() {
            if let Ok(mut cache) = state.message_cache.write() {
                cache.insert(channel_id.clone(), disk_msgs);
            }
        }
    }
    // Dedupe concurrent hover prefetches.
    {
        let Ok(mut inflight) = state.prefetch_in_flight.lock() else {
            return Ok(());
        };
        if !inflight.insert(channel_id.clone()) {
            return Ok(());
        }
    }

    let token = match require_token(&state) {
        Ok(t) => t,
        Err(_) => {
            if let Ok(mut inflight) = state.prefetch_in_flight.lock() {
                inflight.remove(&channel_id);
            }
            return Ok(());
        }
    };

    let result = discord::fetch_messages(&state.http, &token, &channel_id, None).await;
    if let Ok(mut inflight) = state.prefetch_in_flight.lock() {
        inflight.remove(&channel_id);
    }
    if let Ok(messages) = result {
        let _ = state.cache.upsert_messages(&messages);
        if let Ok(mut cache) = state.message_cache.write() {
            cache.insert(channel_id, messages);
        }
    }
    Ok(())
}

#[tauri::command]
async fn get_messages_around(
    state: State<'_, AppState>,
    channel_id: String,
    around_id: String,
) -> Result<Vec<Message>, String> {
    let token = require_token(&state)?;
    discord::fetch_messages_around(&state.http, &token, &channel_id, &around_id).await
}

#[tauri::command]
async fn send_typing(state: State<'_, AppState>, channel_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::send_typing(&state.http, &token, &channel_id).await
}

#[tauri::command]
async fn ack_message(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::ack_message(&state.http, &token, &channel_id, &message_id).await
}

#[tauri::command]
async fn search_messages(
    state: State<'_, AppState>,
    guild_id: Option<String>,
    channel_id: String,
    query: String,
) -> Result<Vec<Message>, String> {
    let token = require_token(&state)?;
    discord::search_messages(
        &state.http,
        &token,
        guild_id.as_deref(),
        &channel_id,
        &query,
    )
    .await
}

#[tauri::command]
async fn set_guild_muted(
    state: State<'_, AppState>,
    guild_id: String,
    muted: bool,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::set_guild_muted(&state.http, &token, &guild_id, muted).await
}

#[tauri::command]
async fn update_guild_settings(
    state: State<'_, AppState>,
    guild_id: String,
    muted: Option<bool>,
    mute_seconds: Option<u64>,
    message_notifications: Option<u8>,
    hide_muted_channels: Option<bool>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::update_guild_settings(
        &state.http,
        &token,
        &guild_id,
        muted,
        mute_seconds,
        message_notifications,
        hide_muted_channels,
    )
    .await
}

#[tauri::command]
async fn set_user_note(
    state: State<'_, AppState>,
    user_id: String,
    note: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::set_user_note(&state.http, &token, &user_id, &note).await
}

#[tauri::command]
async fn close_dm_channel(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::close_dm_channel(&state.http, &token, &channel_id).await
}

#[tauri::command]
async fn block_user(state: State<'_, AppState>, user_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::block_user(&state.http, &token, &user_id).await
}

#[tauri::command]
async fn create_channel_invite(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<String, String> {
    let token = require_token(&state)?;
    discord::create_channel_invite(&state.http, &token, &channel_id).await
}

#[tauri::command]
async fn update_guild_nickname(
    state: State<'_, AppState>,
    guild_id: String,
    nick: Option<String>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::update_guild_nickname(&state.http, &token, &guild_id, nick.as_deref()).await
}

#[tauri::command]
async fn leave_guild(state: State<'_, AppState>, guild_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::leave_guild(&state.http, &token, &guild_id).await
}

#[tauri::command]
async fn set_dm_muted(
    state: State<'_, AppState>,
    channel_id: String,
    muted: bool,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::set_dm_muted(&state.http, &token, &channel_id, muted).await
}

#[tauri::command]
async fn save_guild_folders(
    state: State<'_, AppState>,
    folders: Vec<GuildFolder>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::update_guild_folders_proto(&state.http, &token, &folders).await
}

#[tauri::command]
fn send_desktop_notification(
    app: AppHandle,
    title: String,
    body: String,
    channel_id: Option<String>,
    guild_id: Option<String>,
    message_id: Option<String>,
) {
    desktop::send_notification_with_jump(app, title, body, channel_id, guild_id, message_id);
}

#[tauri::command]
fn set_tray_behavior(
    desktop_state: State<'_, DesktopState>,
    minimize_to_tray: bool,
    close_to_tray: bool,
) {
    desktop_state
        .minimize_to_tray
        .store(minimize_to_tray, Ordering::Relaxed);
    desktop_state
        .close_to_tray
        .store(close_to_tray, Ordering::Relaxed);
}

#[tauri::command]
fn update_tray_status(
    app: AppHandle,
    unread_mentions: u32,
    in_call: bool,
    muted: bool,
) {
    desktop::update_tray_tooltip(&app, unread_mentions, in_call, muted);
}

#[tauri::command]
fn take_pending_deep_link(desktop_state: State<'_, DesktopState>) -> Option<DeepLinkTarget> {
    desktop_state.take_pending_deep_link()
}

#[tauri::command]
fn open_deep_link(app: AppHandle, uri: String) -> Option<DeepLinkTarget> {
    let parsed = desktop::parse_deep_link(&uri);
    if let Some(ref target) = parsed {
        desktop::focus_main_window(&app);
        let _ = app.emit("deep-link", target.clone());
    }
    parsed
}

// --- Gateway & Discord REST commands (all read from shared AppState) ---

#[tauri::command]
fn start_gateway(
    app: AppHandle,
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
) -> Result<Option<ReadySnapshot>, String> {
    let token = require_token(&state)?;
    Ok(gw.start(app, token))
}

#[tauri::command]
fn stop_gateway(gw: State<'_, GatewayManager>) {
    gw.stop();
}

#[tauri::command]
async fn get_guild_channels(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<ChannelSummary>, String> {
    let token = require_token(&state)?;
    let channels = discord::fetch_guild_channels(&state.http, &token, &guild_id).await?;
    let _ = state.cache.upsert_guild_channels(&guild_id, &channels);
    Ok(channels)
}

#[tauri::command]
async fn get_messages(
    state: State<'_, AppState>,
    channel_id: String,
    before: Option<String>,
) -> Result<Vec<Message>, String> {
    let token = require_token(&state)?;
    let messages =
        discord::fetch_messages(&state.http, &token, &channel_id, before.as_deref()).await?;

    let _ = state.cache.upsert_messages(&messages);
    if before.is_none() {
        if let Ok(mut cache) = state.message_cache.write() {
            cache.insert(channel_id, messages.clone());
        }
    }
    Ok(messages)
}

#[tauri::command]
fn get_cached_messages(
    state: State<'_, AppState>,
    channel_id: String,
    include_deleted: Option<bool>,
) -> Option<Vec<Message>> {
    let inc_del = include_deleted.unwrap_or(false);
    // When Message Logger is active, prefer SQLite so locally-preserved deleted messages are included.
    if !inc_del {
        if let Ok(guard) = state.message_cache.read() {
            if let Some(mem) = guard.get(&channel_id) {
                if !mem.is_empty() {
                    return Some(mem.clone());
                }
            }
        }
    }
    if let Ok(disk) = state.cache.get_channel_messages(&channel_id, 50, inc_del) {
        if !disk.is_empty() {
            if let Ok(mut guard) = state.message_cache.write() {
                guard.insert(channel_id, disk.clone());
            }
            return Some(disk);
        }
    }
    if inc_del {
        if let Ok(guard) = state.message_cache.read() {
            if let Some(mem) = guard.get(&channel_id) {
                if !mem.is_empty() {
                    return Some(mem.clone());
                }
            }
        }
    }
    None
}

#[tauri::command]
async fn send_message(
    state: State<'_, AppState>,
    channel_id: String,
    content: String,
    reply_to_message_id: Option<String>,
) -> Result<Message, String> {
    let token = require_token(&state)?;
    let msg = discord::send_message(
        &state.http,
        &token,
        &channel_id,
        &content,
        reply_to_message_id.as_deref(),
    )
    .await?;

    let _ = state.cache.upsert_messages(std::slice::from_ref(&msg));
    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            if !list.iter().any(|m| m.id == msg.id) {
                list.push(msg.clone());
            }
        }
    }
    Ok(msg)
}

#[tauri::command]
async fn send_message_with_files(
    state: State<'_, AppState>,
    channel_id: String,
    content: String,
    reply_to_message_id: Option<String>,
    files: Vec<UploadFile>,
) -> Result<Message, String> {
    let token = require_token(&state)?;
    let msg = discord::send_message_with_files(
        &state.http,
        &token,
        &channel_id,
        &content,
        reply_to_message_id.as_deref(),
        files,
    )
    .await?;

    let _ = state.cache.upsert_messages(std::slice::from_ref(&msg));
    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            if !list.iter().any(|m| m.id == msg.id) {
                list.push(msg.clone());
            }
        }
    }
    Ok(msg)
}

#[tauri::command]
async fn edit_message(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    content: String,
) -> Result<Message, String> {
    let token = require_token(&state)?;
    let msg =
        discord::edit_message(&state.http, &token, &channel_id, &message_id, &content).await?;

    let _ = state.cache.upsert_messages(std::slice::from_ref(&msg));
    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            if let Some(existing) = list.iter_mut().find(|m| m.id == msg.id) {
                *existing = msg.clone();
            }
        }
    }
    Ok(msg)
}

#[tauri::command]
async fn delete_message(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::delete_message(&state.http, &token, &channel_id, &message_id).await?;

    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            list.retain(|m| m.id != message_id);
        }
    }
    Ok(())
}

#[tauri::command]
async fn send_friend_request(state: State<'_, AppState>, username: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::send_friend_request(&state.http, &token, &username).await
}

#[tauri::command]
async fn accept_friend_request(state: State<'_, AppState>, user_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::accept_friend_request(&state.http, &token, &user_id).await
}

#[tauri::command]
async fn remove_relationship(state: State<'_, AppState>, user_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::remove_relationship(&state.http, &token, &user_id).await
}

#[tauri::command]
async fn open_dm(state: State<'_, AppState>, recipient_id: String) -> Result<DmChannel, String> {
    let token = require_token(&state)?;
    discord::create_dm_channel(&state.http, &token, &[recipient_id]).await
}

#[tauri::command]
async fn create_group_dm(
    state: State<'_, AppState>,
    recipient_ids: Vec<String>,
) -> Result<DmChannel, String> {
    let token = require_token(&state)?;
    discord::create_dm_channel(&state.http, &token, &recipient_ids).await
}

#[tauri::command]
async fn get_favorite_gifs(
    state: State<'_, AppState>,
    force_refresh: Option<bool>,
) -> Result<Vec<GifResult>, String> {
    if !force_refresh.unwrap_or(false) {
        if let Ok(guard) = state.favorite_gifs_cache.read() {
            if let Some(cached) = guard.as_ref() {
                return Ok(cached.clone());
            }
        }
    }

    let token = require_token(&state)?;
    let gifs = discord::fetch_favorite_gifs(&state.http, &token).await?;
    if let Ok(mut guard) = state.favorite_gifs_cache.write() {
        *guard = Some(gifs.clone());
    }
    Ok(gifs)
}

#[tauri::command]
async fn search_gifs(
    state: State<'_, AppState>,
    query: Option<String>,
    api_key: Option<String>,
) -> Result<Vec<GifResult>, String> {
    let token = require_token(&state)?;
    discord::search_gifs(&state.http, &token, query.as_deref(), api_key.as_deref()).await
}

#[tauri::command]
async fn toggle_favorite_gif(
    state: State<'_, AppState>,
    gif: GifResult,
    favorite: bool,
) -> Result<Vec<GifResult>, String> {
    let token = require_token(&state)?;
    let updated = discord::toggle_favorite_gif(&state.http, &token, &gif, favorite).await?;
    if let Ok(mut guard) = state.favorite_gifs_cache.write() {
        *guard = Some(updated.clone());
    }
    Ok(updated)
}

#[tauri::command]
async fn get_sticker_packs(state: State<'_, AppState>) -> Result<Vec<StickerPack>, String> {
    if let Ok(guard) = state.sticker_packs_cache.read() {
        if let Some(cached) = guard.as_ref() {
            return Ok(cached.clone());
        }
    }
    let token = require_token(&state)?;
    let packs = discord::fetch_sticker_packs(&state.http, &token).await?;
    if let Ok(mut guard) = state.sticker_packs_cache.write() {
        *guard = Some(packs.clone());
    }
    Ok(packs)
}

#[tauri::command]
async fn get_sticker_lottie(
    state: State<'_, AppState>,
    sticker_id: String,
) -> Result<String, String> {
    if let Ok(guard) = state.sticker_lottie_cache.read() {
        if let Some(cached) = guard.get(&sticker_id) {
            return Ok(cached.clone());
        }
    }
    let json = discord::fetch_sticker_lottie(&state.http, &sticker_id).await?;
    if let Ok(mut guard) = state.sticker_lottie_cache.write() {
        if guard.len() > 200 {
            guard.clear();
        }
        guard.insert(sticker_id, json.clone());
    }
    Ok(json)
}

#[tauri::command]
async fn send_sticker(
    state: State<'_, AppState>,
    channel_id: String,
    sticker_id: String,
    reply_to_message_id: Option<String>,
) -> Result<Message, String> {
    let token = require_token(&state)?;
    let msg = discord::send_sticker(
        &state.http,
        &token,
        &channel_id,
        &sticker_id,
        reply_to_message_id.as_deref(),
    )
    .await?;

    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            if !list.iter().any(|m| m.id == msg.id) {
                list.push(msg.clone());
            }
        }
    }
    Ok(msg)
}

#[tauri::command]
async fn toggle_reaction(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    emoji_name: String,
    emoji_id: Option<String>,
    add: bool,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::toggle_reaction(
        &state.http,
        &token,
        &channel_id,
        &message_id,
        &emoji_name,
        emoji_id.as_deref(),
        add,
    )
    .await
}

#[tauri::command]
async fn get_application_commands(
    state: State<'_, AppState>,
    guild_id: Option<String>,
    channel_id: String,
) -> Result<Vec<ApplicationCommand>, String> {
    let cache_key = guild_id
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|g| format!("guild:{g}"))
        .unwrap_or_else(|| format!("dm:{channel_id}"));

    if let Ok(guard) = state.command_cache.read() {
        if let Some(cached) = guard.get(&cache_key) {
            return Ok(cached.clone());
        }
    }

    let token = require_token(&state)?;
    let cmds =
        discord::fetch_application_commands(&state.http, &token, guild_id.as_deref(), &channel_id)
            .await?;

    if let Ok(mut guard) = state.command_cache.write() {
        if !cmds.is_empty() {
            guard.insert(cache_key, cmds.clone());
        }
    }
    Ok(cmds)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn invoke_slash_command(
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
    channel_id: String,
    guild_id: Option<String>,
    command_id: String,
    application_id: String,
    version: String,
    name: String,
    subcommand_group: Option<String>,
    subcommand: Option<String>,
    options: Vec<SlashCommandOptionInput>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    let session_id = gw
        .current_session_id()
        .unwrap_or_else(|| "discclient-session".to_string());
    discord::invoke_slash_command(
        &state.http,
        &token,
        &channel_id,
        guild_id.as_deref(),
        &session_id,
        &command_id,
        &application_id,
        &version,
        &name,
        subcommand_group.as_deref(),
        subcommand.as_deref(),
        &options,
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn click_message_component(
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
    channel_id: String,
    guild_id: Option<String>,
    message_id: String,
    application_id: String,
    message_flags: Option<u64>,
    component_type: u8,
    custom_id: String,
    values: Option<Vec<String>>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    let session_id = gw
        .current_session_id()
        .unwrap_or_else(|| "discclient-session".to_string());
    discord::click_message_component(
        &state.http,
        &token,
        &channel_id,
        guild_id.as_deref(),
        &message_id,
        &application_id,
        &session_id,
        message_flags.unwrap_or(0),
        component_type,
        &custom_id,
        values,
    )
    .await
}

fn sanitize_filename(name: &str) -> String {
    let trimmed = name.trim();
    let base = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("download")
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>();
    let cleaned = base.trim_matches('.');
    if cleaned.is_empty() {
        "discclient-media.png".to_string()
    } else {
        cleaned.to_string()
    }
}

#[tauri::command]
async fn download_media_file(
    app: AppHandle,
    state: State<'_, AppState>,
    url: Option<String>,
    data_base64: Option<String>,
    filename: String,
) -> Result<String, String> {
    let bytes = if let Some(b64) = data_base64.filter(|s| !s.is_empty()) {
        let stripped = b64.split_once(',').map(|(_, rest)| rest).unwrap_or(&b64);
        STANDARD
            .decode(stripped.trim())
            .map_err(|e| format!("Failed to decode edited image: {e}"))?
    } else if let Some(remote_url) = url.filter(|s| !s.is_empty()) {
        let resp = state
            .http
            .get(&remote_url)
            .send()
            .await
            .map_err(|e| format!("Failed to download media: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Download failed (HTTP {}).", resp.status().as_u16()));
        }
        resp.bytes()
            .await
            .map_err(|e| format!("Failed to read media bytes: {e}"))?
            .to_vec()
    } else {
        return Err("No media source provided to download.".to_string());
    };

    let downloads_dir = app
        .path()
        .resolve("", BaseDirectory::Download)
        .or_else(|_| app.path().resolve("downloads", BaseDirectory::AppData))
        .map_err(|e| format!("Could not resolve Downloads directory: {e}"))?;
    fs::create_dir_all(&downloads_dir)
        .map_err(|e| format!("Failed to create Downloads directory: {e}"))?;

    let safe_name = sanitize_filename(&filename);
    let (stem, ext) = match safe_name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (safe_name.clone(), String::new()),
    };

    let mut target = downloads_dir.join(&safe_name);
    let mut counter = 1u32;
    while target.exists() && counter < 999 {
        target = downloads_dir.join(format!("{stem} ({counter}){ext}"));
        counter += 1;
    }

    fs::write(&target, &bytes).map_err(|e| format!("Failed to save file: {e}"))?;
    Ok(target.display().to_string())
}

// --- v0.2.0: Settings, Local Overrides, Account Profile Sync, Devices & Connections ---

#[tauri::command]
fn load_client_settings(app: AppHandle) -> Result<Option<Value>, String> {
    settings::load_settings_json(&app)
}

#[tauri::command]
fn save_client_settings(app: AppHandle, settings: Value) -> Result<(), String> {
    settings::save_settings_json(&app, &settings)
}

#[tauri::command]
fn clear_local_caches(state: State<'_, AppState>) {
    state.clear_caches();
    let _ = state.cache.clear_cached_content();
}

#[tauri::command]
fn load_profile_overrides(app: AppHandle) -> Result<ProfileOverridesMap, String> {
    settings::load_profile_overrides(&app)
}

#[tauri::command]
fn save_profile_override(
    app: AppHandle,
    user_id: String,
    override_data: LocalProfileOverride,
) -> Result<ProfileOverridesMap, String> {
    settings::save_profile_override(&app, &user_id, override_data)
}

#[tauri::command]
fn reset_profile_override(app: AppHandle, user_id: String) -> Result<ProfileOverridesMap, String> {
    settings::reset_profile_override(&app, &user_id)
}

#[tauri::command]
async fn get_account_details(state: State<'_, AppState>) -> Result<AccountDetails, String> {
    let token = require_token(&state)?;
    discord::fetch_account_details(&state.http, &token).await
}

#[tauri::command]
async fn update_own_account(
    app: AppHandle,
    state: State<'_, AppState>,
    global_name: Option<String>,
    avatar_data_uri: Option<String>,
    banner_data_uri: Option<String>,
) -> Result<AccountDetails, String> {
    let token = require_token(&state)?;
    let details = discord::update_own_account(
        &state.http,
        &token,
        global_name,
        avatar_data_uri,
        banner_data_uri,
    )
    .await?;

    // Sync updated display name/avatar into AppState & persisted session immediately.
    if let Some(mut sess) = state.get_session() {
        sess.user.global_name = details.global_name.clone();
        sess.user.avatar_url = details.avatar_url.clone();
        state.set_session(sess.clone());
        let stored = StoredSession {
            token: sess.token.clone(),
            cookies: sess.cookies.clone(),
            user_id: Some(sess.user.id.clone()),
            user: Some(sess.user.clone()),
            saved_at: Some(current_unix_timestamp()),
        };
        let _ = storage::save_session(&app, &stored);
        let _ = storage::upsert_account(&app, &sess.user, &stored);
    }

    if let Ok(mut guard) = state.profile_cache.write() {
        guard.clear();
    }
    Ok(details)
}

#[tauri::command]
async fn update_own_profile(
    state: State<'_, AppState>,
    bio: Option<String>,
    pronouns: Option<String>,
    accent_color: Option<u32>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::update_own_profile(&state.http, &token, bio, pronouns, accent_color).await?;
    if let Ok(mut guard) = state.profile_cache.write() {
        guard.clear();
    }
    Ok(())
}

#[tauri::command]
async fn update_own_status(
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
    status: String,
    custom_text: Option<String>,
    custom_emoji: Option<String>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    gw.send_presence(&status, custom_text.as_deref(), custom_emoji.as_deref());
    discord::update_own_status_rest(
        &state.http,
        &token,
        &status,
        custom_text.as_deref(),
        custom_emoji.as_deref(),
    )
    .await
}

#[tauri::command]
async fn get_auth_sessions(state: State<'_, AppState>) -> Result<Vec<AuthSessionInfo>, String> {
    let token = require_token(&state)?;
    discord::fetch_auth_sessions(&state.http, &token).await
}

#[tauri::command]
async fn revoke_auth_session(
    state: State<'_, AppState>,
    session_id_hash: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::revoke_auth_session(&state.http, &token, &session_id_hash).await
}

#[tauri::command]
async fn get_user_connections(state: State<'_, AppState>) -> Result<Vec<UserConnection>, String> {
    let token = require_token(&state)?;
    discord::fetch_user_connections(&state.http, &token).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn update_privacy_settings(
    state: State<'_, AppState>,
    explicit_content_filter: Option<u8>,
    default_guilds_restricted: Option<bool>,
    friend_source_all: Option<bool>,
    friend_source_mutual_guilds: Option<bool>,
    friend_source_mutual_friends: Option<bool>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::update_privacy_settings(
        &state.http,
        &token,
        explicit_content_filter,
        default_guilds_restricted,
        friend_source_all,
        friend_source_mutual_guilds,
        friend_source_mutual_friends,
    )
    .await
}

// --- v0.3.0: SQLite Cache, FTS5 Search, Offline Queue, Persistent Logger, Bookmarks, OpenGraph & Voice Messages ---

#[tauri::command]
fn search_local_messages(
    state: State<'_, AppState>,
    query: String,
    channel_id: Option<String>,
    limit: Option<usize>,
) -> Result<Vec<LocalSearchHit>, String> {
    state
        .cache
        .search_messages_fts(&query, channel_id.as_deref(), limit.unwrap_or(40))
}

#[tauri::command]
fn get_cache_stats(state: State<'_, AppState>) -> Result<CacheStats, String> {
    state.cache.get_stats()
}

#[tauri::command]
fn record_message_edit_log(
    state: State<'_, AppState>,
    message_id: String,
    channel_id: String,
    previous_content: String,
    new_content: Option<String>,
    edited_timestamp: Option<String>,
) -> Result<(), String> {
    state.cache.record_message_edit(
        &message_id,
        &channel_id,
        &previous_content,
        new_content.as_deref(),
        edited_timestamp.as_deref(),
    )
}

#[tauri::command]
fn record_message_delete_log(
    state: State<'_, AppState>,
    message_id: String,
    keep_for_logger: bool,
) -> Result<(), String> {
    state
        .cache
        .mark_message_deleted(&message_id, keep_for_logger)
}

#[tauri::command]
fn get_channel_message_logs(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<ChannelMessageLogs, String> {
    state.cache.get_channel_message_logs(&channel_id)
}

#[tauri::command]
fn clear_message_logs(state: State<'_, AppState>) -> Result<(), String> {
    state.cache.clear_message_logs()
}

#[tauri::command]
fn enqueue_offline_action(
    state: State<'_, AppState>,
    action_type: String,
    channel_id: String,
    payload_json: String,
    temp_id: Option<String>,
) -> Result<PendingAction, String> {
    state.cache.enqueue_action(
        &action_type,
        &channel_id,
        &payload_json,
        temp_id.as_deref(),
    )
}

#[tauri::command]
fn list_offline_actions(state: State<'_, AppState>) -> Result<Vec<PendingAction>, String> {
    state.cache.list_pending_actions()
}

#[tauri::command]
fn remove_offline_action(state: State<'_, AppState>, action_id: i64) -> Result<(), String> {
    state.cache.remove_pending_action(action_id)
}

#[derive(Debug, Clone, serde::Serialize)]
struct FlushedActionResult {
    action_id: i64,
    action_type: String,
    channel_id: String,
    temp_id: Option<String>,
    ok: bool,
    message: Option<Message>,
    error: Option<String>,
}

#[tauri::command]
async fn flush_offline_actions(
    state: State<'_, AppState>,
    action_id: Option<i64>,
) -> Result<Vec<FlushedActionResult>, String> {
    let token = require_token(&state)?;
    let all = state.cache.list_pending_actions()?;
    let queue: Vec<PendingAction> = match action_id {
        Some(id) => all.into_iter().filter(|a| a.id == id).collect(),
        None => all,
    };

    let mut results = Vec::new();
    for action in queue {
        let payload: Value =
            serde_json::from_str(&action.payload_json).unwrap_or(Value::Null);
        let outcome: Result<Option<Message>, String> = match action.action_type.as_str() {
            "send_message" => {
                let content = payload
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let reply = payload
                    .get("replyToMessageId")
                    .and_then(|v| v.as_str());
                discord::send_message(&state.http, &token, &action.channel_id, content, reply)
                    .await
                    .map(|m| {
                        let _ = state.cache.upsert_messages(std::slice::from_ref(&m));
                        Some(m)
                    })
            }
            "edit_message" => {
                let msg_id = payload
                    .get("messageId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let content = payload
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                discord::edit_message(&state.http, &token, &action.channel_id, msg_id, content)
                    .await
                    .map(|m| {
                        let _ = state.cache.upsert_messages(std::slice::from_ref(&m));
                        Some(m)
                    })
            }
            "delete_message" => {
                let msg_id = payload
                    .get("messageId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                discord::delete_message(&state.http, &token, &action.channel_id, msg_id)
                    .await
                    .map(|()| None)
            }
            "toggle_reaction" => {
                let msg_id = payload
                    .get("messageId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let emoji_name = payload
                    .get("emojiName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let emoji_id = payload.get("emojiId").and_then(|v| v.as_str());
                let add = payload.get("add").and_then(|v| v.as_bool()).unwrap_or(true);
                discord::toggle_reaction(
                    &state.http,
                    &token,
                    &action.channel_id,
                    msg_id,
                    emoji_name,
                    emoji_id,
                    add,
                )
                .await
                .map(|()| None)
            }
            other => Err(format!("Unsupported offline action: {other}")),
        };

        match outcome {
            Ok(msg) => {
                let _ = state.cache.remove_pending_action(action.id);
                results.push(FlushedActionResult {
                    action_id: action.id,
                    action_type: action.action_type,
                    channel_id: action.channel_id,
                    temp_id: action.temp_id,
                    ok: true,
                    message: msg,
                    error: None,
                });
            }
            Err(err) => {
                let _ = state.cache.mark_pending_action_failed(action.id, &err);
                results.push(FlushedActionResult {
                    action_id: action.id,
                    action_type: action.action_type,
                    channel_id: action.channel_id,
                    temp_id: action.temp_id,
                    ok: false,
                    message: None,
                    error: Some(err),
                });
            }
        }
    }

    Ok(results)
}

#[tauri::command]
fn upsert_bookmark(
    state: State<'_, AppState>,
    entry: BookmarkEntry,
) -> Result<BookmarkEntry, String> {
    state.cache.upsert_bookmark(&entry)
}

#[tauri::command]
fn remove_bookmark(state: State<'_, AppState>, message_id: String) -> Result<(), String> {
    state.cache.remove_bookmark(&message_id)
}

#[tauri::command]
fn list_bookmarks(
    state: State<'_, AppState>,
    query: Option<String>,
) -> Result<Vec<BookmarkEntry>, String> {
    state.cache.list_bookmarks(query.as_deref())
}

#[tauri::command]
async fn fetch_opengraph_preview(
    state: State<'_, AppState>,
    url: String,
) -> Result<OpenGraphMeta, String> {
    if let Ok(Some(cached)) = state.cache.get_opengraph(&url) {
        return Ok(cached);
    }
    let meta = discord::fetch_opengraph_metadata(&state.http, &url).await?;
    let _ = state.cache.put_opengraph(&meta);
    Ok(meta)
}

#[tauri::command]
async fn send_voice_message(
    state: State<'_, AppState>,
    channel_id: String,
    audio_base64: String,
    duration_secs: f64,
    waveform: Vec<u8>,
    reply_to_message_id: Option<String>,
) -> Result<Message, String> {
    let token = require_token(&state)?;
    let msg = discord::send_voice_message(
        &state.http,
        &token,
        &channel_id,
        &audio_base64,
        duration_secs,
        &waveform,
        reply_to_message_id.as_deref(),
    )
    .await?;

    let _ = state.cache.upsert_messages(std::slice::from_ref(&msg));
    if let Ok(mut cache) = state.message_cache.write() {
        if let Some(list) = cache.get_mut(&channel_id) {
            if !list.iter().any(|m| m.id == msg.id) {
                list.push(msg.clone());
            }
        }
    }
    Ok(msg)
}

// --- v0.4: Native Voice Engine, Soundboard, Multi-Popout Media Streams & Voicemod ---

#[tauri::command]
fn list_audio_devices(voice: State<'_, VoiceManager>) -> AudioDeviceList {
    voice.list_audio_devices()
}

#[tauri::command]
fn get_voice_diagnostics(voice: State<'_, VoiceManager>) -> VoiceDiagnostics {
    voice.diagnostics()
}

#[tauri::command]
fn update_voice_config(
    app: AppHandle,
    voice: State<'_, VoiceManager>,
    config: VoiceConfig,
) {
    voice.update_config(&app, config);
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn join_voice_channel(
    app: AppHandle,
    state: State<'_, AppState>,
    gw: State<'_, GatewayManager>,
    voice: State<'_, VoiceManager>,
    guild_id: Option<String>,
    channel_id: String,
    channel_name: String,
    self_mute: bool,
    self_deaf: bool,
) -> Result<VoiceDiagnostics, String> {
    let session = state
        .get_session()
        .ok_or_else(|| "Not signed in. Please sign in again.".to_string())?;
    voice.join_channel(
        &app,
        &gw,
        session.user.id,
        guild_id,
        channel_id,
        channel_name,
        self_mute,
        self_deaf,
    );
    Ok(voice.diagnostics())
}

#[tauri::command]
fn leave_voice_channel(
    app: AppHandle,
    gw: State<'_, GatewayManager>,
    voice: State<'_, VoiceManager>,
    media: State<'_, MediaStreamManager>,
) -> VoiceDiagnostics {
    media.stop_all_native_captures(&app);
    voice.leave_channel(&app, &gw);
    voice.diagnostics()
}

#[tauri::command]
fn set_voice_self_flags(
    app: AppHandle,
    gw: State<'_, GatewayManager>,
    voice: State<'_, VoiceManager>,
    self_mute: Option<bool>,
    self_deaf: Option<bool>,
    self_video: Option<bool>,
    self_stream: Option<bool>,
) -> VoiceDiagnostics {
    voice.update_self_flags(&app, &gw, self_mute, self_deaf, self_video, self_stream);
    voice.diagnostics()
}

#[tauri::command]
fn set_voice_user_audio(
    voice: State<'_, VoiceManager>,
    user_id: String,
    volume: f32,
    muted: bool,
) {
    voice.set_user_audio(user_id, volume, muted);
}

#[tauri::command]
fn set_voice_ptt_active(voice: State<'_, VoiceManager>, active: bool) {
    voice.set_ptt_active(active);
}

#[tauri::command]
fn start_mic_test(app: AppHandle, voice: State<'_, VoiceManager>) {
    voice.start_mic_test(app);
}

#[tauri::command]
fn stop_mic_test(voice: State<'_, VoiceManager>) {
    voice.stop_mic_test();
}

#[tauri::command]
async fn ring_dm_call(
    state: State<'_, AppState>,
    channel_id: String,
    recipients: Option<Vec<String>>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::ring_dm_call(&state.http, &token, &channel_id, recipients).await
}

#[tauri::command]
async fn stop_ringing_dm_call(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::stop_ringing_dm_call(&state.http, &token, &channel_id).await
}

#[tauri::command]
fn list_soundboard_clips(app: AppHandle, voice: State<'_, VoiceManager>) -> Vec<SoundboardClip> {
    voice.list_soundboard_clips(&app)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn import_soundboard_clip(
    app: AppHandle,
    voice: State<'_, VoiceManager>,
    name: String,
    category: String,
    icon: String,
    file_name: String,
    bytes_b64: String,
    hotkey: Option<String>,
) -> Result<SoundboardClip, String> {
    voice.import_soundboard_clip(&app, name, category, icon, file_name, bytes_b64, hotkey)
}

#[tauri::command]
fn delete_soundboard_clip(
    app: AppHandle,
    voice: State<'_, VoiceManager>,
    clip_id: String,
) -> Result<Vec<SoundboardClip>, String> {
    voice.delete_soundboard_clip(&app, &clip_id)
}

#[tauri::command]
fn play_soundboard_clip(
    app: AppHandle,
    voice: State<'_, VoiceManager>,
    clip_id: String,
    local_only: bool,
) -> Result<(), String> {
    voice.play_soundboard_clip(&app, &clip_id, local_only)
}

#[tauri::command]
fn stop_all_soundboard_clips(voice: State<'_, VoiceManager>) {
    voice.stop_all_soundboard_clips();
}

#[tauri::command]
async fn search_community_sounds(
    state: State<'_, AppState>,
    query: String,
    category: Option<String>,
    page: Option<u32>,
) -> Result<Vec<CommunitySound>, String> {
    voice::search_voicemod_tuna(&state.http, &query, category.as_deref(), page.unwrap_or(1)).await
}

#[tauri::command]
async fn play_community_sound(
    app: AppHandle,
    state: State<'_, AppState>,
    voice: State<'_, VoiceManager>,
    sound: CommunitySound,
    save_to_local: bool,
    local_only: bool,
) -> Result<Option<SoundboardClip>, String> {
    voice
        .play_community_sound(&app, &state.http, sound, save_to_local, local_only)
        .await
}

#[tauri::command]
async fn get_guild_soundboard_sounds(
    state: State<'_, AppState>,
    guild_id: Option<String>,
) -> Result<Vec<GuildSoundboardSound>, String> {
    let token = require_token(&state)?;
    discord::fetch_guild_soundboard_sounds(&state.http, &token, guild_id.as_deref()).await
}

#[tauri::command]
async fn trigger_guild_soundboard_sound(
    state: State<'_, AppState>,
    channel_id: String,
    sound_id: String,
    source_guild_id: Option<String>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    discord::send_guild_soundboard_sound(
        &state.http,
        &token,
        &channel_id,
        &sound_id,
        source_guild_id.as_deref(),
    )
    .await
}

#[tauri::command]
fn register_media_stream(
    media: State<'_, MediaStreamManager>,
    descriptor: StreamDescriptor,
) -> StreamDescriptor {
    media.register_stream(descriptor)
}

#[tauri::command]
fn remove_media_stream(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
) {
    media.remove_stream(&app, &stream_id);
}

#[tauri::command]
fn list_media_streams(media: State<'_, MediaStreamManager>) -> Vec<StreamDescriptor> {
    media.list_streams()
}

#[tauri::command]
fn open_stream_popout(
    app: AppHandle,
    state: State<'_, AppState>,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
    title: String,
    owner_name: String,
) -> Result<String, String> {
    let home = state.get_home_url(&app);
    media.open_stream_popout(&app, &home, stream_id, title, owner_name)
}

#[tauri::command]
fn close_stream_popout(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
) -> Result<(), String> {
    media.close_stream_popout(&app, &stream_id)
}

#[tauri::command]
fn set_popout_always_on_top(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
    always_on_top: bool,
) -> Result<(), String> {
    media.set_popout_always_on_top(&app, &stream_id, always_on_top)
}

#[tauri::command]
fn relay_stream_frame(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    frame: StreamFrameSync,
) {
    media.relay_stream_frame(&app, frame);
}

#[tauri::command]
fn list_capture_sources(media: State<'_, MediaStreamManager>) -> Vec<CaptureSourceInfo> {
    media.list_capture_sources()
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn start_native_screen_capture(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
    owner_user_id: String,
    owner_name: String,
    source_id: String,
    resolution: String,
    fps: u32,
) -> Result<StreamDescriptor, String> {
    media.start_native_screen_capture(
        app,
        stream_id,
        owner_user_id,
        owner_name,
        source_id,
        resolution,
        fps,
    )
}

#[tauri::command]
fn stop_native_screen_capture(
    app: AppHandle,
    media: State<'_, MediaStreamManager>,
    stream_id: String,
) {
    media.stop_native_screen_capture(&app, &stream_id);
}

#[tauri::command]
fn connect_voicemod(
    app: AppHandle,
    voicemod: State<'_, VoicemodManager>,
    port: u16,
    client_key: String,
) -> VoicemodState {
    voicemod.connect(app, port, client_key);
    voicemod.get_state()
}

#[tauri::command]
fn disconnect_voicemod(
    app: AppHandle,
    voicemod: State<'_, VoicemodManager>,
) -> VoicemodState {
    voicemod.disconnect(&app);
    voicemod.get_state()
}

#[tauri::command]
fn get_voicemod_state(voicemod: State<'_, VoicemodManager>) -> VoicemodState {
    voicemod.get_state()
}

#[tauri::command]
fn voicemod_select_voice(
    voicemod: State<'_, VoicemodManager>,
    voice_id: String,
) -> Result<(), String> {
    voicemod.select_voice(&voice_id)
}

#[tauri::command]
fn voicemod_play_sound(
    voicemod: State<'_, VoicemodManager>,
    sound_id: String,
) -> Result<(), String> {
    voicemod.play_sound(&sound_id)
}

#[tauri::command]
fn voicemod_stop_all_sounds(voicemod: State<'_, VoicemodManager>) -> Result<(), String> {
    voicemod.stop_all_sounds()
}

#[tauri::command]
fn voicemod_toggle_feature(
    voicemod: State<'_, VoicemodManager>,
    feature: String,
) -> Result<(), String> {
    voicemod.toggle_feature(&feature)
}

#[tauri::command]
fn voicemod_refresh_catalog(voicemod: State<'_, VoicemodManager>) -> Result<(), String> {
    voicemod.refresh_catalog()
}

#[tauri::command]
fn get_media_cache_stats(media_cache: State<'_, MediaCache>) -> MediaCacheStats {
    media_cache.stats()
}

#[tauri::command]
fn set_media_cache_limit(
    media_cache: State<'_, MediaCache>,
    limit_mb: u64,
) -> MediaCacheStats {
    media_cache.set_limit_mb(limit_mb)
}

#[tauri::command]
fn clear_media_cache(media_cache: State<'_, MediaCache>) -> Result<MediaCacheStats, String> {
    media_cache.clear()
}

#[tauri::command]
async fn fetch_cached_media(
    state: State<'_, AppState>,
    media_cache: State<'_, MediaCache>,
    url: String,
) -> Result<CachedMediaResult, String> {
    media_cache.fetch_or_get(&state.http, &url).await
}

// --- Phase 3: Server Creation, Admin & Voice Moderation Commands ---

#[tauri::command]
async fn create_guild(
    state: State<'_, AppState>,
    name: String,
    icon_data_uri: Option<String>,
    template: Option<String>,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    guild_admin::create_guild(
        &state.http,
        &token,
        &name,
        icon_data_uri.as_deref(),
        template.as_deref(),
    )
    .await
}

#[tauri::command]
async fn join_invite(state: State<'_, AppState>, code: String) -> Result<Value, String> {
    let token = require_token(&state)?;
    guild_admin::join_invite(&state.http, &token, &code).await
}

#[tauri::command]
async fn delete_guild(state: State<'_, AppState>, guild_id: String) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_guild(&state.http, &token, &guild_id).await
}

#[tauri::command]
async fn modify_guild_member_voice(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
    move_to_channel: Option<Option<String>>,
    mute: Option<bool>,
    deaf: Option<bool>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    let ch_ref = move_to_channel.as_ref().map(|inner| inner.as_deref());
    guild_admin::modify_guild_member_voice(&state.http, &token, &guild_id, &user_id, ch_ref, mute, deaf)
        .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn update_guild_overview(
    state: State<'_, AppState>,
    guild_id: String,
    name: Option<String>,
    description: Option<String>,
    icon_data_uri: Option<String>,
    banner_data_uri: Option<String>,
    afk_channel_id: Option<Option<String>>,
    afk_timeout: Option<u32>,
    verification_level: Option<u8>,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    let afk_ref = afk_channel_id.as_ref().map(|inner| inner.as_deref());
    guild_admin::update_guild_overview(
        &state.http,
        &token,
        &guild_id,
        name.as_deref(),
        description.as_deref(),
        icon_data_uri.as_deref(),
        banner_data_uri.as_deref(),
        afk_ref,
        afk_timeout,
        verification_level,
    )
    .await
}

#[tauri::command]
async fn get_guild_roles_admin(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<AdminRole>, String> {
    let token = require_token(&state)?;
    guild_admin::get_guild_roles(&state.http, &token, &guild_id).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn create_guild_role(
    state: State<'_, AppState>,
    guild_id: String,
    name: String,
    color: u32,
    hoist: bool,
    mentionable: bool,
    permissions: String,
) -> Result<AdminRole, String> {
    let token = require_token(&state)?;
    guild_admin::create_guild_role(
        &state.http,
        &token,
        &guild_id,
        &name,
        color,
        hoist,
        mentionable,
        &permissions,
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn update_guild_role(
    state: State<'_, AppState>,
    guild_id: String,
    role_id: String,
    name: String,
    color: u32,
    hoist: bool,
    mentionable: bool,
    permissions: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::update_guild_role(
        &state.http,
        &token,
        &guild_id,
        &role_id,
        &name,
        color,
        hoist,
        mentionable,
        &permissions,
    )
    .await
}

#[tauri::command]
async fn delete_guild_role(
    state: State<'_, AppState>,
    guild_id: String,
    role_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_guild_role(&state.http, &token, &guild_id, &role_id).await
}

#[tauri::command]
async fn reorder_guild_roles(
    state: State<'_, AppState>,
    guild_id: String,
    positions: Vec<RolePositionInput>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::reorder_guild_roles(&state.http, &token, &guild_id, &positions).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn create_guild_channel(
    state: State<'_, AppState>,
    guild_id: String,
    name: String,
    kind: u8,
    parent_id: Option<String>,
    topic: Option<String>,
    nsfw: bool,
    rate_limit_per_user: Option<u32>,
    bitrate: Option<u32>,
    user_limit: Option<u32>,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    guild_admin::create_guild_channel(
        &state.http,
        &token,
        &guild_id,
        &name,
        kind,
        parent_id.as_deref(),
        topic.as_deref(),
        nsfw,
        rate_limit_per_user,
        bitrate,
        user_limit,
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn update_guild_channel(
    state: State<'_, AppState>,
    channel_id: String,
    name: Option<String>,
    topic: Option<String>,
    nsfw: Option<bool>,
    rate_limit_per_user: Option<u32>,
    bitrate: Option<u32>,
    user_limit: Option<u32>,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    guild_admin::update_guild_channel(
        &state.http,
        &token,
        &channel_id,
        name.as_deref(),
        topic.as_deref(),
        nsfw,
        rate_limit_per_user,
        bitrate,
        user_limit,
    )
    .await
}

#[tauri::command]
async fn delete_guild_channel(
    state: State<'_, AppState>,
    channel_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_guild_channel(&state.http, &token, &channel_id).await
}

#[tauri::command]
async fn set_channel_overwrite(
    state: State<'_, AppState>,
    channel_id: String,
    target_id: String,
    target_type: u8,
    allow: String,
    deny: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::set_channel_overwrite(
        &state.http,
        &token,
        &channel_id,
        &target_id,
        target_type,
        &allow,
        &deny,
    )
    .await
}

#[tauri::command]
async fn delete_channel_overwrite(
    state: State<'_, AppState>,
    channel_id: String,
    target_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_channel_overwrite(&state.http, &token, &channel_id, &target_id).await
}

#[tauri::command]
async fn reorder_guild_channels(
    state: State<'_, AppState>,
    guild_id: String,
    items: Vec<ChannelPositionInput>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::reorder_guild_channels(&state.http, &token, &guild_id, &items).await
}

#[tauri::command]
async fn kick_guild_member(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::kick_guild_member(&state.http, &token, &guild_id, &user_id).await
}

#[tauri::command]
async fn ban_guild_member(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
    delete_message_seconds: u32,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::ban_guild_member(
        &state.http,
        &token,
        &guild_id,
        &user_id,
        delete_message_seconds,
    )
    .await
}

#[tauri::command]
async fn timeout_guild_member(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
    duration_secs: Option<u64>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::timeout_guild_member(&state.http, &token, &guild_id, &user_id, duration_secs)
        .await
}

#[tauri::command]
async fn set_member_roles(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
    role_ids: Vec<String>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::set_member_roles(&state.http, &token, &guild_id, &user_id, &role_ids).await
}

#[tauri::command]
async fn set_member_nickname(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
    nick: Option<String>,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::set_member_nickname(&state.http, &token, &guild_id, &user_id, nick.as_deref())
        .await
}

#[tauri::command]
async fn get_guild_bans(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<GuildBanEntry>, String> {
    let token = require_token(&state)?;
    guild_admin::get_guild_bans(&state.http, &token, &guild_id).await
}

#[tauri::command]
async fn unban_guild_member(
    state: State<'_, AppState>,
    guild_id: String,
    user_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::unban_guild_member(&state.http, &token, &guild_id, &user_id).await
}

#[tauri::command]
async fn get_guild_audit_logs(
    state: State<'_, AppState>,
    guild_id: String,
    action_type: Option<u32>,
    user_id: Option<String>,
) -> Result<Vec<AuditLogEntry>, String> {
    let token = require_token(&state)?;
    guild_admin::get_guild_audit_logs(
        &state.http,
        &token,
        &guild_id,
        action_type,
        user_id.as_deref(),
    )
    .await
}

#[tauri::command]
async fn get_guild_invites(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<GuildInviteEntry>, String> {
    let token = require_token(&state)?;
    guild_admin::get_guild_invites(&state.http, &token, &guild_id).await
}

#[tauri::command]
async fn create_custom_invite(
    state: State<'_, AppState>,
    channel_id: String,
    max_age: u32,
    max_uses: u32,
) -> Result<String, String> {
    let token = require_token(&state)?;
    guild_admin::create_custom_invite(&state.http, &token, &channel_id, max_age, max_uses).await
}

#[tauri::command]
async fn revoke_invite(state: State<'_, AppState>, code: String) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::revoke_invite(&state.http, &token, &code).await
}

#[tauri::command]
async fn create_guild_emoji(
    state: State<'_, AppState>,
    guild_id: String,
    name: String,
    image_data_uri: String,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    guild_admin::create_guild_emoji(&state.http, &token, &guild_id, &name, &image_data_uri).await
}

#[tauri::command]
async fn rename_guild_emoji(
    state: State<'_, AppState>,
    guild_id: String,
    emoji_id: String,
    name: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::rename_guild_emoji(&state.http, &token, &guild_id, &emoji_id, &name).await
}

#[tauri::command]
async fn delete_guild_emoji(
    state: State<'_, AppState>,
    guild_id: String,
    emoji_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_guild_emoji(&state.http, &token, &guild_id, &emoji_id).await
}

#[tauri::command]
async fn delete_guild_sticker(
    state: State<'_, AppState>,
    guild_id: String,
    sticker_id: String,
) -> Result<(), String> {
    let token = require_token(&state)?;
    guild_admin::delete_guild_sticker(&state.http, &token, &guild_id, &sticker_id).await
}

// --- Phase 4: Per-Account Isolation & Drop-In Plugin Loader ---

#[tauri::command]
fn get_account_isolation_info(
    app: AppHandle,
    user_id: String,
) -> Result<AccountIsolationInfo, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    Ok(accounts::isolation_info(&app_dir, &user_id))
}

#[tauri::command]
fn list_external_plugins(app: AppHandle) -> Result<Vec<ExternalPluginInfo>, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    Ok(plugins::list_external_plugins(&app_dir))
}

#[tauri::command]
fn open_plugins_folder(app: AppHandle) -> Result<String, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    plugins::open_plugins_folder(&app_dir)
}

#[tauri::command]
fn create_example_plugin(app: AppHandle) -> Result<String, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    plugins::create_example_plugin(&app_dir)
}

// --- Phase 5: Polls, Forums, Scheduled Events, Local Scheduler, Translator & Rich Presence ---

#[tauri::command]
async fn create_poll(
    state: State<'_, AppState>,
    channel_id: String,
    question: String,
    answers: Vec<String>,
    duration_hours: u32,
    allow_multiselect: bool,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    community::create_poll(
        &state.http,
        &token,
        &channel_id,
        &question,
        &answers,
        duration_hours,
        allow_multiselect,
    )
    .await
}

#[tauri::command]
async fn vote_poll_answer(
    state: State<'_, AppState>,
    channel_id: String,
    message_id: String,
    answer_id: u32,
    add: bool,
) -> Result<(), String> {
    let token = require_token(&state)?;
    community::vote_poll_answer(&state.http, &token, &channel_id, &message_id, answer_id, add)
        .await
}

#[tauri::command]
async fn get_forum_posts(
    state: State<'_, AppState>,
    guild_id: String,
    forum_channel_id: String,
) -> Result<Vec<ForumPostSummary>, String> {
    let token = require_token(&state)?;
    community::get_forum_posts(&state.http, &token, &guild_id, &forum_channel_id).await
}

#[tauri::command]
async fn create_forum_post(
    state: State<'_, AppState>,
    forum_channel_id: String,
    title: String,
    content: String,
    applied_tags: Vec<String>,
) -> Result<Value, String> {
    let token = require_token(&state)?;
    community::create_forum_post(
        &state.http,
        &token,
        &forum_channel_id,
        &title,
        &content,
        &applied_tags,
    )
    .await
}

#[tauri::command]
async fn get_guild_scheduled_events(
    state: State<'_, AppState>,
    guild_id: String,
) -> Result<Vec<ScheduledEventSummary>, String> {
    let token = require_token(&state)?;
    community::get_guild_scheduled_events(&state.http, &token, &guild_id).await
}

#[tauri::command]
async fn toggle_event_rsvp(
    state: State<'_, AppState>,
    guild_id: String,
    event_id: String,
    interested: bool,
) -> Result<(), String> {
    let token = require_token(&state)?;
    community::toggle_event_rsvp(&state.http, &token, &guild_id, &event_id, interested).await
}

#[tauri::command]
async fn translate_message_text(
    state: State<'_, AppState>,
    text: String,
    target_lang: String,
) -> Result<String, String> {
    community::translate_message_text(&state.http, &text, &target_lang).await
}

#[tauri::command]
fn schedule_local_message(
    state: State<'_, AppState>,
    channel_id: String,
    channel_label: String,
    content: String,
    send_at_unix: i64,
) -> Result<ScheduledMessageEntry, String> {
    state
        .cache
        .schedule_message(&channel_id, &channel_label, &content, send_at_unix)
}

#[tauri::command]
fn list_scheduled_messages(
    state: State<'_, AppState>,
) -> Result<Vec<ScheduledMessageEntry>, String> {
    state.cache.list_scheduled_messages()
}

#[tauri::command]
fn delete_scheduled_message(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.cache.delete_scheduled_message(id)
}

#[tauri::command]
fn drain_due_scheduled_messages(
    state: State<'_, AppState>,
) -> Result<Vec<ScheduledMessageEntry>, String> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    state.cache.drain_due_scheduled_messages(now)
}

#[tauri::command]
fn set_custom_activity(
    gw: State<'_, GatewayManager>,
    status: String,
    activity_type: u8,
    activity_name: String,
    details: Option<String>,
) {
    gw.send_rich_activity(&status, activity_type, &activity_name, details.as_deref());
}

// --- Phase 6: Chat Exporter, Local Wrapped Stats, Portable Backup & Redacted Diagnostics ---

#[tauri::command]
async fn export_channel_archive(
    app: AppHandle,
    state: State<'_, AppState>,
    channel_id: String,
    channel_title: String,
    format: String,
    include_media: bool,
) -> Result<ExportResult, String> {
    let dl_dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().resolve("exports", BaseDirectory::AppData))
        .map_err(|e| format!("Failed resolving export folder: {e}"))?;
    exporter::export_channel_archive(
        &state.http,
        &state.cache,
        &channel_id,
        &channel_title,
        &format,
        include_media,
        &dl_dir,
    )
    .await
}

#[tauri::command]
fn get_local_wrapped_stats(state: State<'_, AppState>) -> Result<LocalWrappedStats, String> {
    exporter::compute_wrapped_stats(&state.cache)
}

#[tauri::command]
fn export_portable_backup(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    exporter::export_portable_backup(&app_dir, &state.cache)
}

#[tauri::command]
fn import_portable_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<usize, String> {
    let app_dir = app
        .path()
        .resolve("", BaseDirectory::AppData)
        .map_err(|e| format!("Failed resolving AppData: {e}"))?;
    exporter::import_portable_backup(&app_dir, &state.cache, &raw_json)
}

#[tauri::command]
fn get_redacted_debug_report(
    state: State<'_, AppState>,
    media_cache: State<'_, MediaCache>,
    voice: State<'_, VoiceManager>,
) -> Result<String, String> {
    let db_stats = state.cache.get_stats()?;
    let mc_stats = media_cache.stats();
    let v_diag = voice.diagnostics();
    let raw = format!(
        "Discclient Diagnostics Report\n\
OS: {} ({})\n\
SQLite Cache: {} msgs, {} channels, {} guilds, {} bookmarks ({:.1} KB)\n\
Media Disk Cache: {} files ({:.2} MB / {:.0} MB max)\n\
Voice State: {} (ping={:?}ms, mode={:?}, codec={})\n",
        std::env::consts::OS,
        std::env::consts::ARCH,
        db_stats.message_count,
        db_stats.channel_count,
        db_stats.guild_count,
        db_stats.bookmark_count,
        db_stats.db_size_bytes as f64 / 1024.0,
        mc_stats.file_count,
        mc_stats.total_bytes as f64 / (1024.0 * 1024.0),
        mc_stats.max_bytes as f64 / (1024.0 * 1024.0),
        v_diag.state,
        v_diag.ping_ms,
        v_diag.encryption_mode,
        v_diag.codec,
    );
    Ok(exporter::redact_debug_report(&raw))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(GatewayManager::default())
        .manage(VoiceManager::new())
        .manage(MediaStreamManager::default())
        .manage(VoicemodManager::default())
        .setup(|app| {
            let cache_path = app
                .path()
                .resolve("cache.db", BaseDirectory::AppData)
                .expect("failed to resolve cache.db path");
            let app_data_dir = cache_path
                .parent()
                .map(|p| p.to_path_buf())
                .unwrap_or_else(|| std::path::PathBuf::from("."));
            let cache_db = Arc::new(
                CacheDb::open(cache_path).expect("failed to initialize SQLite cache.db"),
            );
            app.manage(AppState::new(cache_db));
            app.manage(MediaCache::new(&app_data_dir, 512));
            let desktop_state = DesktopState::new(&app_data_dir);
            let saved_win_state = desktop_state.load_window_state();
            app.manage(desktop_state);
            if let Err(err) = desktop::setup_system_tray(app.handle()) {
                eprintln!("[discclient::tray] system tray unavailable: {err}");
            }
            cli::spawn_ipc_server(app.handle().clone());

            let main_config = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .expect("main window config missing in tauri.conf.json");

            let extraction_script = auth::build_login_extraction_script();
            let app_for_load = app.handle().clone();
            let app_for_nav = app.handle().clone();

            let mut builder = WebviewWindowBuilder::from_config(app.handle(), &main_config)?
                .initialization_script(&extraction_script);

            // Persist WebView cookies/storage across restarts like a standard desktop browser.
            if let Ok(data_dir) = app.path().resolve("webview-data", BaseDirectory::AppData) {
                builder = builder.data_directory(data_dir);
            }

            // Use the exact unified browser User-Agent so login WebView, REST, and Gateway match 100%.
            #[cfg(target_os = "linux")]
            {
                builder = builder.user_agent(auth::USER_AGENT);
            }

            let main_win = builder
                .on_page_load(move |_webview, payload| {
                    let url = payload.url();
                    let host = url.host_str().unwrap_or("");
                    if !host.ends_with("discord.com") && host != auth::WEBVIEW_CALLBACK_HOST {
                        app_for_load.state::<AppState>().record_home_url(url.clone());
                        return;
                    }
                    let phase = match payload.event() {
                        PageLoadEvent::Started => "started",
                        PageLoadEvent::Finished => "finished",
                    };
                    eprintln!(
                        "[discclient::login] page load {phase} -> {}://{}{}",
                        url.scheme(),
                        host,
                        url.path()
                    );
                })
                .on_navigation(move |url| {
                    if url.host_str() == Some(auth::WEBVIEW_CALLBACK_HOST) {
                        if url.path() == "/cancel-login" {
                            eprintln!("[discclient::login] user clicked Back to Discclient");
                            let handle = app_for_nav.clone();
                            tauri::async_runtime::spawn(async move {
                                navigate_main_home(&handle);
                            });
                            return false;
                        }

                        if let Some(fragment) = url.fragment().filter(|s| !s.is_empty()) {
                            if let Some((source, token)) = auth::parse_callback_fragment(fragment) {
                                let state = app_for_nav.state::<AppState>();
                                if !state.webview_auth_in_flight.swap(true, Ordering::SeqCst) {
                                    eprintln!(
                                        "[discclient::login] token extracted via {source} (len={})",
                                        token.len()
                                    );
                                    let handle = app_for_nav.clone();
                                    tauri::async_runtime::spawn(async move {
                                        // Delay Gateway start until after discord.com unloads so two Gateway
                                        // sessions don't overlap during the handoff; restore_session starts it.
                                        match finalize_login(&handle, &token, Vec::new(), false)
                                            .await
                                        {
                                            Ok(user) => {
                                                eprintln!(
                                                    "[discclient::login] single-window login succeeded -> @{}",
                                                    user.username
                                                );
                                                expand_main_window(&handle);
                                                navigate_main_home(&handle);
                                            }
                                            Err(err) => {
                                                eprintln!(
                                                    "[discclient::login] validation/save failed: {err:?}"
                                                );
                                                let st = handle.state::<AppState>();
                                                st.set_pending_login_error(err);
                                                st.webview_auth_in_flight
                                                    .store(false, Ordering::SeqCst);
                                                navigate_main_home(&handle);
                                            }
                                        }
                                    });
                                }
                            }
                        }
                        return false;
                    }

                    if url.host_str().is_some_and(|h| h.ends_with("discord.com")) {
                        eprintln!(
                            "[discclient::login] URL changed -> {}://{}{}",
                            url.scheme(),
                            url.host_str().unwrap_or(""),
                            url.path()
                        );
                    }
                    true
                })
                .build()?;

            // Restore persisted window geometry & hook close/minimize-to-tray + state saving.
            if let Some(ws) = saved_win_state {
                desktop::restore_window_geometry(app.handle(), &ws);
            }
            let win_handle = main_win.clone();
            let app_for_win = app.handle().clone();
            main_win.on_window_event(move |event| {
                let dstate = app_for_win.state::<DesktopState>();
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        if let (Ok(sz), Ok(maximized)) =
                            (win_handle.inner_size(), win_handle.is_maximized())
                        {
                            let pos = win_handle.outer_position().ok();
                            dstate.save_window_state(WindowState {
                                width: sz.width,
                                height: sz.height,
                                x: pos.map(|p| p.x),
                                y: pos.map(|p| p.y),
                                maximized,
                            });
                        }
                        if dstate.close_to_tray.load(Ordering::Relaxed) {
                            api.prevent_close();
                            let _ = win_handle.hide();
                        }
                    }
                    tauri::WindowEvent::Resized(sz) => {
                        if dstate.minimize_to_tray.load(Ordering::Relaxed)
                            && win_handle.is_minimized().unwrap_or(false)
                        {
                            let _ = win_handle.hide();
                            return;
                        }
                        if sz.width >= 320 && sz.height >= 260 {
                            let maximized = win_handle.is_maximized().unwrap_or(false);
                            let pos = win_handle.outer_position().ok();
                            dstate.save_window_state(WindowState {
                                width: sz.width,
                                height: sz.height,
                                x: pos.map(|p| p.x),
                                y: pos.map(|p| p.y),
                                maximized,
                            });
                        }
                    }
                    _ => {}
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            restore_session,
            start_in_window_discord_login,
            login_with_token,
            logout,
            list_saved_accounts,
            switch_account,
            start_add_account_login,
            remove_saved_account,
            start_gateway,
            stop_gateway,
            get_guild_channels,
            get_messages,
            get_cached_messages,
            prefetch_channel_messages,
            get_messages_around,
            send_message,
            send_message_with_files,
            edit_message,
            delete_message,
            send_friend_request,
            accept_friend_request,
            remove_relationship,
            open_dm,
            create_group_dm,
            get_favorite_gifs,
            search_gifs,
            toggle_favorite_gif,
            get_sticker_packs,
            get_sticker_lottie,
            send_sticker,
            toggle_reaction,
            get_application_commands,
            invoke_slash_command,
            click_message_component,
            download_media_file,
            get_user_profile,
            send_typing,
            ack_message,
            search_messages,
            set_guild_muted,
            update_guild_settings,
            save_guild_folders,
            set_user_note,
            close_dm_channel,
            block_user,
            create_channel_invite,
            update_guild_nickname,
            leave_guild,
            set_dm_muted,
            send_desktop_notification,
            set_tray_behavior,
            update_tray_status,
            take_pending_deep_link,
            open_deep_link,
            load_client_settings,
            save_client_settings,
            clear_local_caches,
            load_profile_overrides,
            save_profile_override,
            reset_profile_override,
            get_account_details,
            update_own_account,
            update_own_profile,
            update_own_status,
            get_auth_sessions,
            revoke_auth_session,
            get_user_connections,
            update_privacy_settings,
            search_local_messages,
            get_cache_stats,
            record_message_edit_log,
            record_message_delete_log,
            get_channel_message_logs,
            clear_message_logs,
            enqueue_offline_action,
            list_offline_actions,
            remove_offline_action,
            flush_offline_actions,
            upsert_bookmark,
            remove_bookmark,
            list_bookmarks,
            fetch_opengraph_preview,
            send_voice_message,
            list_audio_devices,
            get_voice_diagnostics,
            update_voice_config,
            join_voice_channel,
            leave_voice_channel,
            set_voice_self_flags,
            set_voice_user_audio,
            set_voice_ptt_active,
            start_mic_test,
            stop_mic_test,
            ring_dm_call,
            stop_ringing_dm_call,
            list_soundboard_clips,
            import_soundboard_clip,
            delete_soundboard_clip,
            play_soundboard_clip,
            stop_all_soundboard_clips,
            search_community_sounds,
            play_community_sound,
            get_guild_soundboard_sounds,
            trigger_guild_soundboard_sound,
            register_media_stream,
            remove_media_stream,
            list_media_streams,
            open_stream_popout,
            close_stream_popout,
            set_popout_always_on_top,
            relay_stream_frame,
            list_capture_sources,
            start_native_screen_capture,
            stop_native_screen_capture,
            connect_voicemod,
            disconnect_voicemod,
            get_voicemod_state,
            get_media_cache_stats,
            set_media_cache_limit,
            clear_media_cache,
            fetch_cached_media,
            create_guild,
            join_invite,
            delete_guild,
            modify_guild_member_voice,
            update_guild_overview,
            get_guild_roles_admin,
            create_guild_role,
            update_guild_role,
            delete_guild_role,
            reorder_guild_roles,
            create_guild_channel,
            update_guild_channel,
            delete_guild_channel,
            set_channel_overwrite,
            delete_channel_overwrite,
            reorder_guild_channels,
            kick_guild_member,
            ban_guild_member,
            timeout_guild_member,
            set_member_roles,
            set_member_nickname,
            get_guild_bans,
            unban_guild_member,
            get_guild_audit_logs,
            get_guild_invites,
            create_custom_invite,
            revoke_invite,
            create_guild_emoji,
            rename_guild_emoji,
            delete_guild_emoji,
            delete_guild_sticker,
            get_account_isolation_info,
            list_external_plugins,
            open_plugins_folder,
            create_example_plugin,
            create_poll,
            vote_poll_answer,
            get_forum_posts,
            create_forum_post,
            get_guild_scheduled_events,
            toggle_event_rsvp,
            translate_message_text,
            schedule_local_message,
            list_scheduled_messages,
            delete_scheduled_message,
            drain_due_scheduled_messages,
            set_custom_activity,
            export_channel_archive,
            get_local_wrapped_stats,
            export_portable_backup,
            import_portable_backup,
            get_redacted_debug_report,
            voicemod_select_voice,
            voicemod_play_sound,
            voicemod_stop_all_sounds,
            voicemod_toggle_feature,
            voicemod_refresh_catalog,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Discclient");
}
