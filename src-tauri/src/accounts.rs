#![allow(dead_code)]
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AccountRecord {
    pub user_id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub avatar_url: String,
    pub token: String,
    pub last_used_unix: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountIsolationInfo {
    pub user_id: String,
    pub cache_db_path: String,
    pub ready_cache_path: String,
}

/// Sanitizes a Discord user ID so it can never escape `AppData` via path traversal.
pub fn sanitize_account_id(user_id: &str) -> String {
    let cleaned: String = user_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(40)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

/// Returns the isolated per-account SQLite cache path (`AppData/accounts_data/<uid>/cache.db`).
pub fn account_cache_db_path(app_data_dir: &Path, user_id: &str) -> PathBuf {
    let safe = sanitize_account_id(user_id);
    app_data_dir.join("accounts_data").join(safe).join("cache.db")
}

/// Returns the isolated per-account ReadySnapshot path (`AppData/ready_cache_<uid>.json`).
pub fn account_ready_cache_path(app_data_dir: &Path, user_id: &str) -> PathBuf {
    let safe = sanitize_account_id(user_id);
    app_data_dir.join(format!("ready_cache_{safe}.json"))
}

pub fn isolation_info(app_data_dir: &Path, user_id: &str) -> AccountIsolationInfo {
    AccountIsolationInfo {
        user_id: sanitize_account_id(user_id),
        cache_db_path: account_cache_db_path(app_data_dir, user_id)
            .to_string_lossy()
            .to_string(),
        ready_cache_path: account_ready_cache_path(app_data_dir, user_id)
            .to_string_lossy()
            .to_string(),
    }
}

/// Atomically persists multi-account records with strict `0600` Unix permissions.
pub fn write_accounts_atomic(path: &Path, records: &[AccountRecord]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating accounts dir: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(records)
        .map_err(|e| format!("Failed serializing accounts: {e}"))?;
    fs::write(&tmp, json).map_err(|e| format!("Failed writing accounts temp file: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("Failed committing accounts file: {e}"))?;
    Ok(())
}

pub fn read_accounts(path: &Path) -> Vec<AccountRecord> {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<AccountRecord>>(&raw).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn isolates_account_cache_paths_and_sanitizes_ids() {
        let base = PathBuf::from("/tmp/discclient-test");
        let p1 = account_cache_db_path(&base, "1099308908776009869");
        let p2 = account_cache_db_path(&base, "../../etc/passwd");
        assert!(p1
            .to_string_lossy()
            .ends_with("accounts_data/1099308908776009869/cache.db"));
        assert!(!p2.to_string_lossy().contains(".."));
        assert!(p2.to_string_lossy().ends_with("accounts_data/etcpasswd/cache.db"));
    }

    #[test]
    fn persists_and_reads_multi_account_records_atomically() {
        let path = std::env::temp_dir().join("discclient-accounts-test.json");
        let records = vec![
            AccountRecord {
                user_id: "101".to_string(),
                username: "alice".to_string(),
                global_name: Some("Alice".to_string()),
                avatar_url: "https://cdn.discordapp.com/embed/avatars/0.png".to_string(),
                token: "tok-a".to_string(),
                last_used_unix: 1000,
            },
            AccountRecord {
                user_id: "202".to_string(),
                username: "bob".to_string(),
                global_name: Some("Bob".to_string()),
                avatar_url: "https://cdn.discordapp.com/embed/avatars/1.png".to_string(),
                token: "tok-b".to_string(),
                last_used_unix: 2000,
            },
        ];
        write_accounts_atomic(&path, &records).unwrap();
        let loaded = read_accounts(&path);
        assert_eq!(loaded, records);
        let _ = fs::remove_file(&path);
    }
}
