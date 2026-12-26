use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalPluginInfo {
    pub id: String,
    pub filename: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub capabilities: Vec<String>,
    pub source: String,
}

pub fn plugins_dir(app_data_dir: &Path) -> PathBuf {
    let dir = app_data_dir.join("plugins");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Inspects a drop-in `.js` plugin file for header metadata (`// @name`, `// @version`, etc.)
/// and statically detects which `DiscclientAPI` hooks it registers (for capability badges).
pub fn parse_plugin_metadata(filename: &str, source: &str) -> ExternalPluginInfo {
    let id = filename.trim_end_matches(".js").to_string();
    let mut name = id.clone();
    let mut version = "1.0.0".to_string();
    let mut description = "External drop-in JavaScript plugin.".to_string();
    let mut author = "Community".to_string();

    for line in source.lines().take(32) {
        let trimmed = line.trim().trim_start_matches("//").trim_start_matches('*').trim();
        if let Some(v) = trimmed.strip_prefix("@name") {
            let v = v.trim();
            if !v.is_empty() {
                name = v.to_string();
            }
        } else if let Some(v) = trimmed.strip_prefix("@version") {
            let v = v.trim();
            if !v.is_empty() {
                version = v.to_string();
            }
        } else if let Some(v) = trimmed.strip_prefix("@description") {
            let v = v.trim();
            if !v.is_empty() {
                description = v.to_string();
            }
        } else if let Some(v) = trimmed.strip_prefix("@author") {
            let v = v.trim();
            if !v.is_empty() {
                author = v.to_string();
            }
        }
    }

    let known_hooks = [
        ("onMessageReceive", "Read Incoming Messages"),
        ("onMessageSend", "Intercept Outgoing Messages"),
        ("registerSlashCommand", "Slash Commands"),
        ("registerComposerButton", "Composer UI"),
        ("registerContextMenuItem", "Context Menu"),
        ("registerSettingsPanel", "Settings Panel"),
    ];
    let mut capabilities = Vec::new();
    for (needle, badge) in known_hooks {
        if source.contains(needle) {
            capabilities.push(badge.to_string());
        }
    }

    ExternalPluginInfo {
        id,
        filename: filename.to_string(),
        name,
        version,
        description,
        author,
        capabilities,
        source: source.to_string(),
    }
}

pub fn list_external_plugins(app_data_dir: &Path) -> Vec<ExternalPluginInfo> {
    let dir = plugins_dir(app_data_dir);
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(&dir) else {
        return out;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(fname) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !fname.ends_with(".js") {
            continue;
        }
        if let Ok(source) = fs::read_to_string(&path) {
            out.push(parse_plugin_metadata(fname, &source));
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

pub fn create_example_plugin(app_data_dir: &Path) -> Result<String, String> {
    let dir = plugins_dir(app_data_dir);
    let path = dir.join("hello-world.js");
    let template = r#"// @name Hello World Starter
// @version 1.0.0
// @author Discclient SDK
// @description Example drop-in plugin showing slash commands, message hooks, and composer buttons.

(function (api) {
  // 1. Register a custom /hello slash command
  api.registerSlashCommand({
    name: "hello",
    description: "Insert a friendly greeting from the Hello World plugin",
    run: (args) => {
      const target = args.trim() || "everyone";
      api.showToast(`Hello World plugin greeted ${target}!`);
      return `Hello, ${target}! (from Discclient Plugin SDK)`;
    },
  });

  // 2. Register a custom composer action button
  api.registerComposerButton({
    id: "hello-wave",
    label: "Hi",
    title: "Insert greeting (Hello World Plugin)",
    onClick: () => {
      api.showToast("Clicked Hello World composer button!");
    },
  });

  // 3. Observe incoming messages (non-blocking)
  api.onMessageReceive((msg) => {
    if (msg.content && msg.content.toLowerCase().includes("discclient")) {
      console.info("[hello-world plugin] Mentioned Discclient:", msg.id);
    }
  });
})(window.DiscclientAPI);
"#;
    fs::write(&path, template).map_err(|e| format!("Failed creating hello-world.js: {e}"))?;
    Ok(path.to_string_lossy().to_string())
}

pub fn open_plugins_folder(app_data_dir: &Path) -> Result<String, String> {
    let dir = plugins_dir(app_data_dir);
    let dir_str = dir.to_string_lossy().to_string();
    #[cfg(target_os = "linux")]
    {
        let _ = Command::new("xdg-open").arg(&dir).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = Command::new("open").arg(&dir).spawn();
    }
    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("explorer").arg(&dir).spawn();
    }
    Ok(dir_str)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_plugin_header_and_capability_badges() {
        let src = r#"
// @name Auto Formatter
// @version 2.1.0
// @author Alice
// @description Formats outgoing messages cleanly.
window.DiscclientAPI.onMessageSend((c) => c);
window.DiscclientAPI.registerSlashCommand({ name: "fmt", description: "Fmt", run: () => "" });
"#;
        let meta = parse_plugin_metadata("auto-fmt.js", src);
        assert_eq!(meta.name, "Auto Formatter");
        assert_eq!(meta.version, "2.1.0");
        assert_eq!(meta.author, "Alice");
        assert!(meta
            .capabilities
            .contains(&"Intercept Outgoing Messages".to_string()));
        assert!(meta.capabilities.contains(&"Slash Commands".to_string()));
    }
}
