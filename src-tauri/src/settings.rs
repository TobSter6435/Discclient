use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager};

const SETTINGS_FILENAME: &str = "settings.json";
const OVERRIDES_FILENAME: &str = "overrides.json";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalProfileOverride {
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub banner_url: Option<String>,
    #[serde(default)]
    pub theme_primary: Option<String>,
    #[serde(default)]
    pub theme_accent: Option<String>,
    #[serde(default)]
    pub name_color: Option<String>,
    #[serde(default)]
    pub avatar_border_color: Option<String>,
    #[serde(default)]
    pub custom_badge: Option<String>,
    #[serde(default)]
    pub bio_style: Option<String>,
    #[serde(default)]
    pub local_note: Option<String>,
}

pub type ProfileOverridesMap = HashMap<String, LocalProfileOverride>;

fn write_atomic_private(path: &PathBuf, payload: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create AppData directory: {e}"))?;
    }

    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, payload).map_err(|e| format!("Failed to write temp file: {e}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }

    fs::rename(&tmp_path, path)
        .map_err(|e| format!("Failed to commit {}: {e}", path.display()))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resolve(SETTINGS_FILENAME, BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve settings path: {e}"))
}

fn overrides_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resolve(OVERRIDES_FILENAME, BaseDirectory::AppData)
        .map_err(|e| format!("Failed to resolve overrides path: {e}"))
}

/// Loads raw JSON settings from `AppData/settings.json` so frontend defaults merge forward cleanly.
pub fn load_settings_json(app: &AppHandle) -> Result<Option<Value>, String> {
    let path = settings_path(app)?;
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str::<Value>(&raw)
            .map(Some)
            .map_err(|e| format!("Settings file corrupted: {e}")),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Failed to read settings: {err}")),
    }
}

pub fn save_settings_json(app: &AppHandle, settings: &Value) -> Result<(), String> {
    let path = settings_path(app)?;
    let payload = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    write_atomic_private(&path, &payload)
}

pub fn load_profile_overrides(app: &AppHandle) -> Result<ProfileOverridesMap, String> {
    let path = overrides_path(app)?;
    match fs::read_to_string(&path) {
        Ok(raw) => Ok(serde_json::from_str::<ProfileOverridesMap>(&raw).unwrap_or_default()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(HashMap::new()),
        Err(err) => Err(format!("Failed to read profile overrides: {err}")),
    }
}

pub fn save_profile_override(
    app: &AppHandle,
    user_id: &str,
    entry: LocalProfileOverride,
) -> Result<ProfileOverridesMap, String> {
    let mut map = load_profile_overrides(app)?;
    map.insert(user_id.to_string(), entry);
    let path = overrides_path(app)?;
    let payload = serde_json::to_string_pretty(&map)
        .map_err(|e| format!("Failed to serialize overrides: {e}"))?;
    write_atomic_private(&path, &payload)?;
    Ok(map)
}

pub fn reset_profile_override(
    app: &AppHandle,
    user_id: &str,
) -> Result<ProfileOverridesMap, String> {
    let mut map = load_profile_overrides(app)?;
    map.remove(user_id);
    let path = overrides_path(app)?;
    let payload = serde_json::to_string_pretty(&map)
        .map_err(|e| format!("Failed to serialize overrides: {e}"))?;
    write_atomic_private(&path, &payload)?;
    Ok(map)
}

#[cfg(test)]
mod tests {
    use super::{write_atomic_private, LocalProfileOverride, ProfileOverridesMap};
    use std::collections::HashMap;

    #[test]
    fn round_trips_profile_overrides_atomically() {
        let dir = std::env::temp_dir().join(format!(
            "discclient_settings_test_{}",
            std::process::id()
        ));
        let file = dir.join("overrides.json");

        let mut map: ProfileOverridesMap = HashMap::new();
        map.insert(
            "12345".to_string(),
            LocalProfileOverride {
                display_name: Some("Alias".to_string()),
                banner_url: Some("https://example.com/banner.gif".to_string()),
                theme_primary: Some("#1c1f33".to_string()),
                theme_accent: Some("#5865f2".to_string()),
                name_color: Some("#7ee787".to_string()),
                custom_badge: Some("VIP".to_string()),
                ..Default::default()
            },
        );

        let json = serde_json::to_string_pretty(&map).unwrap();
        write_atomic_private(&file, &json).unwrap();
        let read_back: ProfileOverridesMap =
            serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(read_back["12345"].display_name.as_deref(), Some("Alias"));
        assert_eq!(read_back["12345"].custom_badge.as_deref(), Some("VIP"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
