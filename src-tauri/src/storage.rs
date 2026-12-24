use crate::auth::DiscordUser;
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

const KEYRING_SERVICE: &str = "discclient";
const KEYRING_ACCOUNT: &str = "discord_session";
const SESSION_FILENAME: &str = "session.json";
const ACCOUNTS_FILENAME: &str = "accounts.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSession {
    pub token: String,
    #[serde(default)]
    pub cookies: Vec<String>,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub user: Option<DiscordUser>,
    #[serde(default)]
    pub saved_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAccount {
    pub user: DiscordUser,
    pub token: String,
    #[serde(default)]
    pub cookies: Vec<String>,
    #[serde(default)]
    pub saved_at: u64,
}

/// Safe frontend summary of a saved account (never includes raw tokens or cookies).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedAccountSummary {
    pub id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub discriminator: String,
    pub avatar_url: String,
}

fn keyring_entry() -> Result<Entry, keyring::Error> {
    Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
}

pub fn session_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resolve(SESSION_FILENAME, BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve AppData path: {e}"))
}

fn accounts_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resolve(ACCOUNTS_FILENAME, BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve AppData accounts path: {e}"))
}

fn write_private_file(path: &PathBuf, payload: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create AppData directory: {e}"))?;
    }

    // Atomic write via sibling temp file prevents truncated/corrupted files on abrupt exits.
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, payload).map_err(|e| format!("Failed to write temp storage file: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        let _ = fs::set_permissions(&tmp_path, perms);
    }

    fs::rename(&tmp_path, path)
        .map_err(|e| format!("Failed to commit storage file {}: {e}", path.display()))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        let _ = fs::set_permissions(path, perms);
    }

    // Read-back verification ensures the file actually landed intact on disk.
    let verified = fs::read_to_string(path)
        .map_err(|e| format!("Failed to verify saved storage file: {e}"))?;
    if verified != payload {
        return Err("Saved storage file failed read-back verification.".to_string());
    }

    Ok(())
}

fn remove_session_file(path: &PathBuf) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("Failed to remove session file: {err}")),
    }
}

/// Persists the session reliably to a verified 0600 AppData/session.json file AND mirrors
/// it into the OS keyring when available so Linux/NixOS keyring quirks never drop logins.
pub fn save_session(app: &AppHandle, session: &StoredSession) -> Result<(), String> {
    let mut sanitized = session.clone();
    sanitized.token = crate::auth::normalize_token(&sanitized.token);

    if sanitized.token.is_empty() {
        return Err("Refusing to persist empty session token.".to_string());
    }

    let payload = serde_json::to_string(&sanitized)
        .map_err(|e| format!("Failed to serialize session: {e}"))?;

    let path = session_file_path(app)?;
    write_private_file(&path, &payload)?;
    eprintln!(
        "[discclient::storage] session saved & verified at {} (token_len={})",
        path.display(),
        sanitized.token.len()
    );

    if let Ok(entry) = keyring_entry() {
        if entry.set_password(&payload).is_ok() {
            eprintln!("[discclient::storage] session mirrored to OS keyring");
        }
    }

    Ok(())
}

/// Reads the verified AppData/session.json file first, falling back to OS keyring
/// (and re-syncing to AppData if found there) so stale or locked Linux keyrings
/// never override or lose a valid session.
pub fn load_session(app: &AppHandle) -> Result<Option<StoredSession>, String> {
    let path = session_file_path(app)?;
    eprintln!("[startup] session file path: {}", path.display());

    match fs::read_to_string(&path) {
        Ok(raw) => match serde_json::from_str::<StoredSession>(&raw) {
            Ok(mut session) => {
                session.token = crate::auth::normalize_token(&session.token);
                if !session.token.is_empty() {
                    eprintln!(
                        "[startup] session status: found (source=AppData, token_len={})",
                        session.token.len()
                    );
                    return Ok(Some(session));
                }
                eprintln!("[startup] session file had empty token; checking keyring");
            }
            Err(err) => {
                eprintln!("[startup] session file unreadable ({err}); checking keyring");
            }
        },
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => {
            eprintln!(
                "[startup] error reading session file {}: {err}; checking keyring",
                path.display()
            );
        }
    }

    if let Ok(entry) = keyring_entry() {
        if let Ok(raw) = entry.get_password() {
            if let Ok(mut session) = serde_json::from_str::<StoredSession>(&raw) {
                session.token = crate::auth::normalize_token(&session.token);
                if !session.token.is_empty() {
                    eprintln!(
                        "[startup] session status: found (source=keyring, token_len={}); syncing to AppData",
                        session.token.len()
                    );
                    if let Ok(payload) = serde_json::to_string(&session) {
                        let _ = write_private_file(&path, &payload);
                    }
                    return Ok(Some(session));
                }
            }
        }
    }

    eprintln!("[startup] session status: missing");
    Ok(None)
}

pub fn clear_session(app: &AppHandle) -> Result<(), String> {
    let path = session_file_path(app)?;
    remove_session_file(&path)?;
    eprintln!("[discclient::storage] removed session file {}", path.display());

    if let Ok(entry) = keyring_entry() {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(err) => {
                eprintln!("[discclient::storage] keyring delete notice: {err}");
            }
        }
    }

    Ok(())
}

// --- Multi-account persistence (AppData/accounts.json, 0600) ---

fn read_accounts(app: &AppHandle) -> Vec<SavedAccount> {
    let Ok(path) = accounts_file_path(app) else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<SavedAccount>>(&raw).unwrap_or_default()
}

fn write_accounts(app: &AppHandle, accounts: &[SavedAccount]) -> Result<(), String> {
    let path = accounts_file_path(app)?;
    let payload = serde_json::to_string(accounts)
        .map_err(|e| format!("Failed to serialize saved accounts: {e}"))?;
    write_private_file(&path, &payload)
}

pub fn upsert_account(
    app: &AppHandle,
    user: &DiscordUser,
    session: &StoredSession,
) -> Result<(), String> {
    let token = crate::auth::normalize_token(&session.token);
    if token.is_empty() {
        return Ok(());
    }
    let mut accounts = read_accounts(app);
    accounts.retain(|a| a.user.id != user.id);
    accounts.insert(
        0,
        SavedAccount {
            user: user.clone(),
            token,
            cookies: session.cookies.clone(),
            saved_at: session.saved_at.unwrap_or(0),
        },
    );
    write_accounts(app, &accounts)
}

pub fn list_accounts(app: &AppHandle) -> Vec<SavedAccountSummary> {
    read_accounts(app)
        .into_iter()
        .map(|a| SavedAccountSummary {
            id: a.user.id,
            username: a.user.username,
            global_name: a.user.global_name,
            discriminator: a.user.discriminator,
            avatar_url: a.user.avatar_url,
        })
        .collect()
}

pub fn load_account_session(app: &AppHandle, user_id: &str) -> Option<StoredSession> {
    read_accounts(app)
        .into_iter()
        .find(|a| a.user.id == user_id)
        .map(|a| StoredSession {
            token: crate::auth::normalize_token(&a.token),
            cookies: a.cookies,
            user_id: Some(a.user.id.clone()),
            user: Some(a.user),
            saved_at: Some(a.saved_at),
        })
        .filter(|s| !s.token.is_empty())
}

pub fn remove_account(app: &AppHandle, user_id: &str) -> Result<(), String> {
    let mut accounts = read_accounts(app);
    let before = accounts.len();
    accounts.retain(|a| a.user.id != user_id);
    if accounts.len() != before {
        write_accounts(app, &accounts)?;
    }
    Ok(())
}

// --- Instant-boot local ReadySnapshot cache (AppData/ready_cache_<user_id>.json) ---

fn ready_cache_path(app: &AppHandle, user_id: &str) -> Result<PathBuf, String> {
    let safe_id: String = user_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let filename = if safe_id.is_empty() {
        "ready_cache.json".to_string()
    } else {
        format!("ready_cache_{safe_id}.json")
    };
    app.path()
        .resolve(filename, BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve ready cache path: {e}"))
}

pub fn save_ready_cache(
    app: &AppHandle,
    user_id: &str,
    snapshot: &crate::gateway::ReadySnapshot,
) -> Result<(), String> {
    let path = ready_cache_path(app, user_id)?;
    let payload = serde_json::to_string(snapshot)
        .map_err(|e| format!("Failed to serialize ready cache: {e}"))?;
    write_private_file(&path, &payload)
}

pub fn load_ready_cache(app: &AppHandle, user_id: &str) -> Option<crate::gateway::ReadySnapshot> {
    let path = ready_cache_path(app, user_id).ok()?;
    let raw = fs::read_to_string(&path).ok()?;
    serde_json::from_str::<crate::gateway::ReadySnapshot>(&raw).ok()
}
