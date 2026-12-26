use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size};

const TRAY_ID: &str = "discclient-tray";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WindowState {
    pub width: u32,
    pub height: u32,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DeepLinkTarget {
    Channel {
        guild_id: Option<String>,
        channel_id: String,
        message_id: Option<String>,
    },
    Invite {
        code: String,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct NotificationJumpPayload {
    pub channel_id: Option<String>,
    pub guild_id: Option<String>,
    pub message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TrayActionPayload {
    pub action: String,
    pub value: Option<String>,
}

pub struct DesktopState {
    pub minimize_to_tray: AtomicBool,
    pub close_to_tray: AtomicBool,
    window_state_path: PathBuf,
    last_saved: Mutex<Option<WindowState>>,
    pending_deep_link: Mutex<Option<DeepLinkTarget>>,
}

impl DesktopState {
    pub fn new(app_data_dir: &Path) -> Self {
        let initial_deep_link = std::env::args()
            .skip(1)
            .find_map(|arg| parse_deep_link(&arg));

        Self {
            minimize_to_tray: AtomicBool::new(false),
            close_to_tray: AtomicBool::new(false),
            window_state_path: app_data_dir.join("window_state.json"),
            last_saved: Mutex::new(None),
            pending_deep_link: Mutex::new(initial_deep_link),
        }
    }

    pub fn load_window_state(&self) -> Option<WindowState> {
        load_window_state_from(&self.window_state_path)
    }

    pub fn save_window_state(&self, ws: WindowState) {
        if ws.width < 320 || ws.height < 260 {
            return;
        }
        let mut guard = self.last_saved.lock().unwrap_or_else(|e| e.into_inner());
        if guard.as_ref() == Some(&ws) {
            return;
        }
        *guard = Some(ws.clone());
        let _ = save_window_state_to(&self.window_state_path, &ws);
    }

    pub fn take_pending_deep_link(&self) -> Option<DeepLinkTarget> {
        self.pending_deep_link
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
    }
}

pub fn load_window_state_from(path: &Path) -> Option<WindowState> {
    let raw = fs::read_to_string(path).ok()?;
    let ws: WindowState = serde_json::from_str(&raw).ok()?;
    if ws.width < 320 || ws.height < 260 || ws.width > 12000 || ws.height > 8000 {
        return None;
    }
    Some(ws)
}

pub fn save_window_state_to(path: &Path, ws: &WindowState) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    let raw = serde_json::to_string_pretty(ws).map_err(|e| e.to_string())?;
    fs::write(&tmp, raw).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())?;
    Ok(())
}

/// Parses `discclient://` and `discord://` deep links into structured navigation targets.
pub fn parse_deep_link(uri: &str) -> Option<DeepLinkTarget> {
    let trimmed = uri.trim();
    let rest = trimmed
        .strip_prefix("discclient://")
        .or_else(|| trimmed.strip_prefix("discord://"))?;
    let clean = rest
        .trim_start_matches("-/")
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_matches('/');
    let parts: Vec<&str> = clean.split('/').filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return None;
    }

    match parts[0] {
        "channels" => {
            if parts.len() < 3 {
                return None;
            }
            let guild_id = if parts[1] == "@me" {
                None
            } else {
                Some(parts[1].to_string())
            };
            let channel_id = parts[2].to_string();
            let message_id = parts.get(3).map(|s| (*s).to_string());
            Some(DeepLinkTarget::Channel {
                guild_id,
                channel_id,
                message_id,
            })
        }
        "invite" => {
            let code = parts.get(1)?.trim();
            if code.is_empty() {
                return None;
            }
            Some(DeepLinkTarget::Invite {
                code: code.to_string(),
            })
        }
        _ => None,
    }
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn restore_window_geometry(app: &AppHandle, ws: &WindowState) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_size(Size::Physical(PhysicalSize::new(ws.width, ws.height)));
        if let (Some(x), Some(y)) = (ws.x, ws.y) {
            if x > -4000 && x < 12000 && y > -2000 && y < 8000 {
                let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
            }
        }
        if ws.maximized {
            let _ = win.maximize();
        }
    }
}

pub fn setup_system_tray(app: &AppHandle) -> Result<(), String> {
    let show_item = MenuItemBuilder::with_id("tray_show", "Show / Hide Discclient")
        .build(app)
        .map_err(|e| e.to_string())?;
    let status_online = MenuItemBuilder::with_id("status_online", "Online")
        .build(app)
        .map_err(|e| e.to_string())?;
    let status_idle = MenuItemBuilder::with_id("status_idle", "Idle")
        .build(app)
        .map_err(|e| e.to_string())?;
    let status_dnd = MenuItemBuilder::with_id("status_dnd", "Do Not Disturb")
        .build(app)
        .map_err(|e| e.to_string())?;
    let status_invisible = MenuItemBuilder::with_id("status_invisible", "Invisible")
        .build(app)
        .map_err(|e| e.to_string())?;
    let status_menu = SubmenuBuilder::with_id(app, "tray_status", "Set Status")
        .items(&[&status_online, &status_idle, &status_dnd, &status_invisible])
        .build()
        .map_err(|e| e.to_string())?;

    let mute_item = MenuItemBuilder::with_id("tray_mute", "Toggle Mute")
        .build(app)
        .map_err(|e| e.to_string())?;
    let deafen_item = MenuItemBuilder::with_id("tray_deafen", "Toggle Deafen")
        .build(app)
        .map_err(|e| e.to_string())?;
    let quit_item = MenuItemBuilder::with_id("tray_quit", "Quit Discclient")
        .build(app)
        .map_err(|e| e.to_string())?;

    let menu = MenuBuilder::new(app)
        .item(&show_item)
        .separator()
        .item(&status_menu)
        .separator()
        .item(&mute_item)
        .item(&deafen_item)
        .separator()
        .item(&quit_item)
        .build()
        .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Discclient")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show" => {
                if let Some(win) = app.get_webview_window("main") {
                    if win.is_visible().unwrap_or(true) && !win.is_minimized().unwrap_or(false) {
                        let _ = win.hide();
                    } else {
                        focus_main_window(app);
                    }
                }
            }
            "status_online" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "status".to_string(),
                        value: Some("online".to_string()),
                    },
                );
            }
            "status_idle" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "status".to_string(),
                        value: Some("idle".to_string()),
                    },
                );
            }
            "status_dnd" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "status".to_string(),
                        value: Some("dnd".to_string()),
                    },
                );
            }
            "status_invisible" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "status".to_string(),
                        value: Some("invisible".to_string()),
                    },
                );
            }
            "tray_mute" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "toggle_mute".to_string(),
                        value: None,
                    },
                );
            }
            "tray_deafen" => {
                let _ = app.emit(
                    "tray-action",
                    TrayActionPayload {
                        action: "toggle_deafen".to_string(),
                        value: None,
                    },
                );
            }
            "tray_quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn update_tray_tooltip(app: &AppHandle, unread_mentions: u32, in_call: bool, muted: bool) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let mut parts = vec!["Discclient".to_string()];
        if unread_mentions > 0 {
            parts.push(format!("{unread_mentions} unread"));
        }
        if in_call {
            parts.push(if muted {
                "In Voice (Muted)".to_string()
            } else {
                "In Voice".to_string()
            });
        }
        let _ = tray.set_tooltip(Some(parts.join(" · ")));
    }
}

pub fn send_notification_with_jump(
    app: AppHandle,
    title: String,
    body: String,
    channel_id: Option<String>,
    guild_id: Option<String>,
    message_id: Option<String>,
) {
    let safe_title: String = title.chars().take(120).collect();
    let safe_body: String = body.chars().take(280).collect();

    std::thread::spawn(move || {
        #[cfg(target_os = "linux")]
        {
            // Support click-to-jump via notify-send --action when available, with graceful fallback.
            let action_res = Command::new("notify-send")
                .arg("--app-name=Discclient")
                .arg("--action=open=Open")
                .arg("--")
                .arg(&safe_title)
                .arg(&safe_body)
                .output();

            match action_res {
                Ok(out) if out.status.success() => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    if stdout.trim() == "open" {
                        focus_main_window(&app);
                        if channel_id.is_some() {
                            let _ = app.emit(
                                "notification-jump",
                                NotificationJumpPayload {
                                    channel_id,
                                    guild_id,
                                    message_id,
                                },
                            );
                        }
                    }
                }
                _ => {
                    let _ = Command::new("notify-send")
                        .arg("--app-name=Discclient")
                        .arg("--")
                        .arg(&safe_title)
                        .arg(&safe_body)
                        .status();
                }
            }
        }
        #[cfg(target_os = "macos")]
        {
            let _ = (&app, &channel_id, &guild_id, &message_id);
            let esc = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
            let script = format!(
                "display notification \"{}\" with title \"{}\"",
                esc(&safe_body),
                esc(&safe_title)
            );
            let _ = Command::new("osascript").arg("-e").arg(&script).status();
        }
        #[cfg(target_os = "windows")]
        {
            let _ = (&app, &channel_id, &guild_id, &message_id);
            let esc = |s: &str| s.replace('\'', "''");
            let ps = format!(
                "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
                 $t = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
                 $t.GetElementsByTagName('text').Item(0).AppendChild($t.CreateTextNode('{}')) > $null; \
                 $t.GetElementsByTagName('text').Item(1).AppendChild($t.CreateTextNode('{}')) > $null; \
                 [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Discclient').Show([Windows.UI.Notifications.ToastNotification]::new($t))",
                esc(&safe_title),
                esc(&safe_body)
            );
            let _ = Command::new("powershell")
                .args(["-NoProfile", "-Command", &ps])
                .status();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_discclient_and_discord_deep_links() {
        assert_eq!(
            parse_deep_link("discclient://channels/12345/67890/99999"),
            Some(DeepLinkTarget::Channel {
                guild_id: Some("12345".to_string()),
                channel_id: "67890".to_string(),
                message_id: Some("99999".to_string()),
            })
        );
        assert_eq!(
            parse_deep_link("discord://-/channels/@me/55555"),
            Some(DeepLinkTarget::Channel {
                guild_id: None,
                channel_id: "55555".to_string(),
                message_id: None,
            })
        );
        assert_eq!(
            parse_deep_link("discclient://invite/rust-lang"),
            Some(DeepLinkTarget::Invite {
                code: "rust-lang".to_string(),
            })
        );
        assert_eq!(parse_deep_link("https://discord.com/channels/1/2"), None);
    }

    #[test]
    fn round_trips_window_state_atomically() {
        let path = std::env::temp_dir().join("discclient-win-state-test.json");
        let ws = WindowState {
            width: 1440,
            height: 900,
            x: Some(120),
            y: Some(80),
            maximized: true,
        };
        save_window_state_to(&path, &ws).unwrap();
        let loaded = load_window_state_from(&path).unwrap();
        assert_eq!(loaded, ws);
        let _ = fs::remove_file(&path);
    }
}
