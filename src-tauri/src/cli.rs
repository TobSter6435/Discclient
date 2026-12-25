use crate::auth;
use crate::cache::{default_cache_db_path, CacheDb};
use crate::discord::{self, UploadFile};
use crate::storage::StoredSession;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const APP_IDENTIFIER: &str = "org.discclient.desktop";
const CLI_MIN_SEND_INTERVAL_MS: u64 = 700;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum CliCommand {
    Send {
        target: String,
        message: String,
        file_path: Option<String>,
        json_output: bool,
    },
    Status {
        status: String,
        custom_text: Option<String>,
        json_output: bool,
    },
    Channels {
        query: Option<String>,
        json_output: bool,
    },
    Help,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliResponse {
    pub ok: bool,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

/// Soft rate limiter guarding CLI send operations against accidental script spam (~1.4 msg/sec).
pub struct CliRateLimiter {
    min_interval: Duration,
    last_send: Mutex<Option<Instant>>,
}

impl CliRateLimiter {
    pub fn new(min_interval_ms: u64) -> Self {
        Self {
            min_interval: Duration::from_millis(min_interval_ms),
            last_send: Mutex::new(None),
        }
    }

    pub fn check_and_record(&self) -> Result<(), Duration> {
        let mut guard = self.last_send.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if let Some(prev) = *guard {
            let elapsed = now.saturating_duration_since(prev);
            if elapsed < self.min_interval {
                return Err(self.min_interval - elapsed);
            }
        }
        *guard = Some(now);
        Ok(())
    }
}

/// Checks disk-backed headless CLI rate limit so rapid repeated subprocess invocations stay safe.
fn check_headless_rate_limit(app_data_dir: &Path) -> Result<(), String> {
    let path = app_data_dir.join(".cli_rate_limit");
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(prev_ms) = raw.trim().parse::<u64>() {
            let diff = now_ms.saturating_sub(prev_ms);
            if diff < CLI_MIN_SEND_INTERVAL_MS {
                return Err(format!(
                    "CLI rate limit: please wait {}ms between sends.",
                    CLI_MIN_SEND_INTERVAL_MS - diff
                ));
            }
        }
    }
    let _ = fs::write(&path, now_ms.to_string());
    Ok(())
}

/// Resolves Tauri's standard AppData directory for `org.discclient.desktop` in headless mode.
pub fn resolve_app_data_dir() -> Result<PathBuf, String> {
    #[cfg(target_os = "linux")]
    {
        if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return Ok(PathBuf::from(xdg).join(APP_IDENTIFIER));
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return Ok(PathBuf::from(home)
                .join(".local")
                .join("share")
                .join(APP_IDENTIFIER));
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return Ok(PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(appdata) = std::env::var_os("APPDATA").filter(|v| !v.is_empty()) {
            return Ok(PathBuf::from(appdata).join(APP_IDENTIFIER));
        }
    }

    Err("Could not determine Discclient AppData directory.".to_string())
}

#[cfg(unix)]
pub fn ipc_socket_path() -> PathBuf {
    if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR").filter(|v| !v.is_empty()) {
        return PathBuf::from(runtime).join("discclient.ipc.sock");
    }
    let uid = std::env::var("UID").unwrap_or_else(|_| "user".to_string());
    std::env::temp_dir().join(format!("discclient-{uid}.ipc.sock"))
}

/// Opt-in gate: returns `true` ONLY if `advanced.developerCliEnabled == true` in `settings.json`.
pub fn is_cli_enabled_in_settings(settings: Option<&Value>) -> bool {
    settings
        .and_then(|v| v.get("advanced"))
        .and_then(|a| a.get("developerCliEnabled"))
        .and_then(|b| b.as_bool())
        .unwrap_or(false)
}

fn load_settings_file(app_data_dir: &Path) -> Option<Value> {
    let raw = fs::read_to_string(app_data_dir.join("settings.json")).ok()?;
    serde_json::from_str::<Value>(&raw).ok()
}

/// Parses CLI subcommands. Returns `Ok(None)` when invoked with no CLI subcommand (normal GUI boot).
pub fn parse_cli_args<I, S>(args: I) -> Result<Option<CliCommand>, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let raw: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
    if raw.len() <= 1 {
        return Ok(None);
    }

    let sub = raw[1].as_str();
    match sub {
        "-h" | "--help" | "help" => Ok(Some(CliCommand::Help)),
        "send" => {
            let mut target: Option<String> = None;
            let mut msg_parts: Vec<String> = Vec::new();
            let mut file_path: Option<String> = None;
            let mut json_output = false;

            let mut i = 2;
            while i < raw.len() {
                match raw[i].as_str() {
                    "--file" | "-f" => {
                        let next = raw
                            .get(i + 1)
                            .ok_or_else(|| "Missing path after --file".to_string())?;
                        file_path = Some(next.clone());
                        i += 2;
                    }
                    "--json" => {
                        json_output = true;
                        i += 1;
                    }
                    token => {
                        if target.is_none() {
                            target = Some(token.to_string());
                        } else {
                            msg_parts.push(token.to_string());
                        }
                        i += 1;
                    }
                }
            }

            let target = target.ok_or_else(|| {
                "Usage: discclient send <target> <message|-> [--file <path>] [--json]".to_string()
            })?;
            let message = msg_parts.join(" ");
            if message.is_empty() && file_path.is_none() {
                return Err(
                    "Provide a message (or '-' for stdin) or --file <path>.".to_string(),
                );
            }
            Ok(Some(CliCommand::Send {
                target,
                message,
                file_path,
                json_output,
            }))
        }
        "status" => {
            let mut status: Option<String> = None;
            let mut custom_parts: Vec<String> = Vec::new();
            let mut json_output = false;
            for tok in &raw[2..] {
                if tok == "--json" {
                    json_output = true;
                } else if status.is_none() {
                    status = Some(tok.to_lowercase());
                } else {
                    custom_parts.push(tok.clone());
                }
            }
            let status = status.ok_or_else(|| {
                "Usage: discclient status <online|idle|dnd|invisible> [custom_text]".to_string()
            })?;
            if !matches!(status.as_str(), "online" | "idle" | "dnd" | "invisible") {
                return Err(format!(
                    "Invalid status '{status}'. Expected: online, idle, dnd, or invisible."
                ));
            }
            let custom_text = if custom_parts.is_empty() {
                None
            } else {
                Some(custom_parts.join(" "))
            };
            Ok(Some(CliCommand::Status {
                status,
                custom_text,
                json_output,
            }))
        }
        "channels" => {
            let mut query_parts: Vec<String> = Vec::new();
            let mut json_output = false;
            for tok in &raw[2..] {
                if tok == "--json" {
                    json_output = true;
                } else {
                    query_parts.push(tok.clone());
                }
            }
            let query = if query_parts.is_empty() {
                None
            } else {
                Some(query_parts.join(" "))
            };
            Ok(Some(CliCommand::Channels { query, json_output }))
        }
        // Ignore platform/GUI flags like `--` or unknown launch args so OS launchers still open GUI.
        other if other.starts_with('-') => Ok(None),
        other => Err(format!(
            "Unknown CLI subcommand '{other}'. Run `discclient --help` for usage."
        )),
    }
}

pub fn help_text() -> &'static str {
    r#"Discclient Terminal CLI (Opt-In: Settings -> Advanced -> Developer CLI)

USAGE:
  discclient send <target> "<message>" [--file <path>] [--json]
  echo "build ok" | discclient send #dev-logs -
  discclient status <online|idle|dnd|invisible> [custom_text] [--json]
  discclient channels [search_query] [--json]

TARGETS:
  <channel_id>        Raw Discord channel ID (e.g. 123456789012345678)
  #channel-name       Guild text channel resolved from local SQLite cache
  server/channel      Disambiguate channel by server name
  @username           Direct Message resolved from local SQLite cache
"#
}

fn read_attachment_file(path: &str) -> Result<UploadFile, String> {
    let bytes =
        fs::read(path).map_err(|e| format!("Failed to read attachment '{path}': {e}"))?;
    let filename = Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("attachment.bin")
        .to_string();
    Ok(UploadFile {
        filename,
        content_type: None,
        data_base64: STANDARD.encode(bytes),
    })
}

/// Executes a CLI command using a given token + cache DB (shared by both live IPC & headless mode).
pub async fn execute_cli_command(
    http: &reqwest::Client,
    token: &str,
    cache: &CacheDb,
    cmd: CliCommand,
) -> CliResponse {
    match cmd {
        CliCommand::Help => CliResponse {
            ok: true,
            message: help_text().to_string(),
            data: None,
        },
        CliCommand::Channels { query, .. } => match cache.list_cached_channels(query.as_deref()) {
            Ok(list) => {
                let formatted = if list.is_empty() {
                    "No cached channels found. Open Discclient once to populate the cache."
                        .to_string()
                } else {
                    list.iter()
                        .take(60)
                        .map(|c| {
                            if let Some(g) = c.guild_name.as_deref() {
                                format!("{}\t#{}\t[{}]", c.id, c.name, g)
                            } else {
                                format!("{}\t@{}\t[DM]", c.id, c.name)
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("\n")
                };
                CliResponse {
                    ok: true,
                    message: formatted,
                    data: serde_json::to_value(&list).ok(),
                }
            }
            Err(err) => CliResponse {
                ok: false,
                message: err,
                data: None,
            },
        },
        CliCommand::Status {
            status,
            custom_text,
            ..
        } => {
            match discord::update_own_status_rest(http, token, &status, custom_text.as_deref(), None)
                .await
            {
                Ok(()) => CliResponse {
                    ok: true,
                    message: match custom_text {
                        Some(t) => format!("Status updated to {status} ({t})"),
                        None => format!("Status updated to {status}"),
                    },
                    data: Some(serde_json::json!({ "status": status })),
                },
                Err(err) => CliResponse {
                    ok: false,
                    message: err,
                    data: None,
                },
            }
        }
        CliCommand::Send {
            target,
            message,
            file_path,
            ..
        } => {
            let resolved = match cache.resolve_cli_target(&target) {
                Ok(ch) => ch,
                Err(err) => {
                    return CliResponse {
                        ok: false,
                        message: err,
                        data: None,
                    };
                }
            };

            let send_res = if let Some(fp) = file_path.as_deref() {
                match read_attachment_file(fp) {
                    Ok(upload) => {
                        discord::send_message_with_files(
                            http,
                            token,
                            &resolved.id,
                            &message,
                            None,
                            vec![upload],
                        )
                        .await
                    }
                    Err(e) => Err(e),
                }
            } else {
                discord::send_message(http, token, &resolved.id, &message, None).await
            };

            match send_res {
                Ok(sent) => {
                    let _ = cache.upsert_messages(std::slice::from_ref(&sent));
                    CliResponse {
                        ok: true,
                        message: format!(
                            "Sent message {} to {} ({})",
                            sent.id, resolved.name, resolved.id
                        ),
                        data: serde_json::to_value(&sent).ok(),
                    }
                }
                Err(err) => CliResponse {
                    ok: false,
                    message: err,
                    data: None,
                },
            }
        }
    }
}

/// Attempts to route a CLI command to a running GUI instance over the 0600 local Unix IPC socket.
#[cfg(unix)]
async fn try_send_over_ipc(cmd: &CliCommand) -> Option<CliResponse> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::UnixStream;

    let sock_path = ipc_socket_path();
    let mut stream = UnixStream::connect(&sock_path).await.ok()?;
    let mut payload = serde_json::to_string(cmd).ok()?;
    payload.push('\n');
    stream.write_all(payload.as_bytes()).await.ok()?;
    stream.flush().await.ok()?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).await.ok()?;
    serde_json::from_str::<CliResponse>(line.trim()).ok()
}

#[cfg(not(unix))]
async fn try_send_over_ipc(_cmd: &CliCommand) -> Option<CliResponse> {
    None
}

/// Spawns the local 0600 Unix Domain Socket IPC listener inside the running GUI process.
#[cfg(unix)]
pub fn spawn_ipc_server(app: tauri::AppHandle) {
    use crate::gateway::GatewayManager;
    use crate::AppState;
    use std::os::unix::fs::PermissionsExt;
    use tauri::Manager;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::UnixListener;

    tauri::async_runtime::spawn(async move {
        let sock_path = ipc_socket_path();
        if sock_path.exists() {
            let _ = fs::remove_file(&sock_path);
        }

        let listener = match UnixListener::bind(&sock_path) {
            Ok(l) => l,
            Err(err) => {
                eprintln!("[discclient::cli] failed to bind local IPC socket: {err}");
                return;
            }
        };
        let _ = fs::set_permissions(&sock_path, fs::Permissions::from_mode(0o600));
        let limiter = std::sync::Arc::new(CliRateLimiter::new(CLI_MIN_SEND_INTERVAL_MS));

        loop {
            let Ok((stream, _)) = listener.accept().await else {
                break;
            };
            let app_handle = app.clone();
            let limiter_ref = limiter.clone();
            tauri::async_runtime::spawn(async move {
                let (read_half, mut write_half) = stream.into_split();
                let mut reader = BufReader::new(read_half);
                let mut line = String::new();
                if reader.read_line(&mut line).await.is_err() {
                    return;
                }

                let response = match serde_json::from_str::<CliCommand>(line.trim()) {
                    Ok(cmd) => {
                        let settings_val = crate::settings::load_settings_json(&app_handle)
                            .ok()
                            .flatten();
                        if !is_cli_enabled_in_settings(settings_val.as_ref()) {
                            CliResponse {
                                ok: false,
                                message: "Developer CLI is disabled. Enable it in Settings -> Advanced -> Developer CLI.".to_string(),
                                data: None,
                            }
                        } else if matches!(cmd, CliCommand::Send { .. })
                            && limiter_ref.check_and_record().is_err()
                        {
                            CliResponse {
                                ok: false,
                                message: "CLI rate limit exceeded. Wait a moment between sends."
                                    .to_string(),
                                data: None,
                            }
                        } else {
                            let state = app_handle.state::<AppState>();
                            match state.get_token() {
                                Some(token) => {
                                    // Also update live Gateway presence if Status command
                                    if let CliCommand::Status {
                                        ref status,
                                        ref custom_text,
                                        ..
                                    } = cmd
                                    {
                                        let gw = app_handle.state::<GatewayManager>();
                                        gw.send_presence(status, custom_text.as_deref(), None);
                                    }
                                    execute_cli_command(&state.http, &token, &state.cache, cmd).await
                                }
                                None => CliResponse {
                                    ok: false,
                                    message: "Discclient is not signed in.".to_string(),
                                    data: None,
                                },
                            }
                        }
                    }
                    Err(e) => CliResponse {
                        ok: false,
                        message: format!("Invalid IPC command: {e}"),
                        data: None,
                    },
                };

                if let Ok(mut out) = serde_json::to_string(&response) {
                    out.push('\n');
                    let _ = write_half.write_all(out.as_bytes()).await;
                    let _ = write_half.flush().await;
                }
            });
        }
    });
}

#[cfg(not(unix))]
pub fn spawn_ipc_server(_app: tauri::AppHandle) {}

/// Entrypoint called by `main.rs` before booting Tauri GUI.
/// Returns `Some(exit_code)` if a CLI subcommand was handled, or `None` to boot the normal GUI.
pub fn maybe_run_cli() -> Option<i32> {
    let parsed = match parse_cli_args(std::env::args()) {
        Ok(Some(cmd)) => cmd,
        Ok(None) => return None,
        Err(err) => {
            eprintln!("Error: {err}");
            return Some(2);
        }
    };

    if matches!(parsed, CliCommand::Help) {
        println!("{}", help_text());
        return Some(0);
    }

    let app_data_dir = match resolve_app_data_dir() {
        Ok(d) => d,
        Err(e) => {
            eprintln!("Error: {e}");
            return Some(1);
        }
    };

    // Enforce opt-in setting (OFF by default).
    let settings_val = load_settings_file(&app_data_dir);
    if !is_cli_enabled_in_settings(settings_val.as_ref()) {
        eprintln!(
            "Developer CLI is disabled. Enable it in Discclient -> Settings -> Advanced -> Developer CLI / Terminal Commands."
        );
        return Some(2);
    }

    // Resolve stdin piping when message == "-"
    let final_cmd = match parsed {
        CliCommand::Send {
            target,
            message,
            file_path,
            json_output,
        } if message.trim() == "-" => {
            let mut buf = String::new();
            if let Err(e) = io::stdin().read_to_string(&mut buf) {
                eprintln!("Failed to read stdin: {e}");
                return Some(1);
            }
            CliCommand::Send {
                target,
                message: buf.trim_end().to_string(),
                file_path,
                json_output,
            }
        }
        other => other,
    };

    let wants_json = matches!(
        final_cmd,
        CliCommand::Send {
            json_output: true,
            ..
        } | CliCommand::Status {
            json_output: true,
            ..
        } | CliCommand::Channels {
            json_output: true,
            ..
        }
    );

    let rt = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Failed to start async runtime: {e}");
            return Some(1);
        }
    };

    let response = rt.block_on(async move {
        // 1. Prefer live GUI over 0600 local IPC socket when running.
        if let Some(ipc_resp) = try_send_over_ipc(&final_cmd).await {
            return ipc_resp;
        }

        // 2. Headless execution fallback.
        if matches!(final_cmd, CliCommand::Send { .. }) {
            if let Err(err) = check_headless_rate_limit(&app_data_dir) {
                return CliResponse {
                    ok: false,
                    message: err,
                    data: None,
                };
            }
        }

        let session_raw = match fs::read_to_string(app_data_dir.join("session.json")) {
            Ok(s) => s,
            Err(_) => {
                return CliResponse {
                    ok: false,
                    message: "No saved Discclient session found. Sign in using the desktop app first."
                        .to_string(),
                    data: None,
                };
            }
        };
        let session: StoredSession = match serde_json::from_str(&session_raw) {
            Ok(s) => s,
            Err(_) => {
                return CliResponse {
                    ok: false,
                    message: "Saved session file is invalid.".to_string(),
                    data: None,
                };
            }
        };
        let cache = match CacheDb::open(default_cache_db_path(&app_data_dir)) {
            Ok(c) => c,
            Err(e) => {
                return CliResponse {
                    ok: false,
                    message: e,
                    data: None,
                };
            }
        };
        let http = auth::build_shared_http_client();
        execute_cli_command(&http, &session.token, &cache, final_cmd).await
    });

    if wants_json {
        println!(
            "{}",
            serde_json::to_string_pretty(&response).unwrap_or_else(|_| "{}".to_string())
        );
    } else if response.ok {
        println!("{}", response.message);
    } else {
        eprintln!("Error: {}", response.message);
    }

    Some(if response.ok { 0 } else { 1 })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_cli_subcommands_cleanly() {
        assert_eq!(parse_cli_args(["discclient"]).unwrap(), None);
        assert_eq!(
            parse_cli_args(["discclient", "--help"]).unwrap(),
            Some(CliCommand::Help)
        );
        assert_eq!(
            parse_cli_args([
                "discclient",
                "send",
                "#dev-logs",
                "deploy",
                "done",
                "--file",
                "out.log",
                "--json"
            ])
            .unwrap(),
            Some(CliCommand::Send {
                target: "#dev-logs".to_string(),
                message: "deploy done".to_string(),
                file_path: Some("out.log".to_string()),
                json_output: true,
            })
        );
        assert_eq!(
            parse_cli_args(["discclient", "status", "dnd", "focusing", "hard"]).unwrap(),
            Some(CliCommand::Status {
                status: "dnd".to_string(),
                custom_text: Some("focusing hard".to_string()),
                json_output: false,
            })
        );
        assert_eq!(
            parse_cli_args(["discclient", "channels", "dev", "--json"]).unwrap(),
            Some(CliCommand::Channels {
                query: Some("dev".to_string()),
                json_output: true,
            })
        );
        assert!(parse_cli_args(["discclient", "status", "bogus"]).is_err());
        assert!(parse_cli_args(["discclient", "unknown"]).is_err());
    }

    #[test]
    fn enforces_opt_in_setting_off_by_default() {
        assert!(!is_cli_enabled_in_settings(None));
        assert!(!is_cli_enabled_in_settings(Some(&json!({}))));
        assert!(!is_cli_enabled_in_settings(Some(&json!({
            "advanced": { "developerMode": true }
        }))));
        assert!(!is_cli_enabled_in_settings(Some(&json!({
            "advanced": { "developerCliEnabled": false }
        }))));
        assert!(is_cli_enabled_in_settings(Some(&json!({
            "advanced": { "developerCliEnabled": true }
        }))));
    }

    #[test]
    fn rate_limiter_blocks_immediate_burst() {
        let limiter = CliRateLimiter::new(500);
        assert!(limiter.check_and_record().is_ok());
        assert!(limiter.check_and_record().is_err());
    }
}
