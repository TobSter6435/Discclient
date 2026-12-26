use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const MAIN_WINDOW_LABEL: &str = "main";
const POPOUT_CLOSED_EVENT: &str = "stream-popout-closed";
const STREAM_FRAME_EVENT: &str = "stream-frame-sync";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamDescriptor {
    pub stream_id: String,
    pub owner_user_id: String,
    pub owner_name: String,
    pub title: String,
    /// "camera" | "screen"
    pub kind: String,
    pub resolution: String,
    pub fps: u32,
    pub bitrate_kbps: u32,
    pub codec: String,
    pub has_audio: bool,
    #[serde(default)]
    pub popped_out: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamFrameSync {
    pub stream_id: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub bitrate_kbps: u32,
    pub codec: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureSourceInfo {
    pub id: String,
    pub name: String,
    /// "screen" | "window"
    pub kind: String,
    pub backend: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamPopoutClosedEvent {
    pub stream_id: String,
}

/// Sanitizes an arbitrary stream ID into a valid Tauri v2 window label: `stream-popout-<safe>`.
pub fn popout_window_label(stream_id: &str) -> String {
    let safe: String = stream_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .take(48)
        .collect();
    if safe.is_empty() {
        "stream-popout-default".to_string()
    } else {
        format!("stream-popout-{safe}")
    }
}

fn encode_query_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{:02X}", other)),
        }
    }
    out
}

pub fn build_popout_url(
    base_url: &Url,
    stream_id: &str,
    title: &str,
    owner_name: &str,
) -> Result<Url, String> {
    let mut url = base_url.clone();
    let query = format!(
        "popout_stream={}&title={}&owner={}",
        encode_query_component(stream_id),
        encode_query_component(title),
        encode_query_component(owner_name),
    );
    url.set_query(Some(&query));
    Ok(url)
}

/// Parses JPEG SOF0/SOF2 markers to extract `(width, height)` with zero extra dependencies.
pub fn parse_jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return None;
    }
    let mut i = 2usize;
    while i + 9 < bytes.len() {
        if bytes[i] != 0xFF {
            i += 1;
            continue;
        }
        let marker = bytes[i + 1];
        i += 2;
        if marker == 0xD8 || marker == 0xD9 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            continue;
        }
        if i + 2 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 || i + seg_len > bytes.len() {
            break;
        }
        if matches!(marker, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) && seg_len >= 7 {
            let h = u16::from_be_bytes([bytes[i + 3], bytes[i + 4]]) as u32;
            let w = u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
            if w > 0 && h > 0 {
                return Some((w, h));
            }
        }
        i += seg_len;
    }
    None
}

fn command_exists(bin: &str) -> bool {
    Command::new("which")
        .arg(bin)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[derive(Default)]
pub struct MediaStreamManager {
    streams: Arc<RwLock<HashMap<String, StreamDescriptor>>>,
    native_capture_stops: Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>,
}

impl MediaStreamManager {
    pub fn register_stream(&self, mut desc: StreamDescriptor) -> StreamDescriptor {
        if let Ok(mut guard) = self.streams.write() {
            if let Some(existing) = guard.get(&desc.stream_id) {
                desc.popped_out = existing.popped_out;
            }
            guard.insert(desc.stream_id.clone(), desc.clone());
        }
        desc
    }

    pub fn remove_stream(&self, app: &AppHandle, stream_id: &str) {
        self.stop_native_capture_flag(stream_id);
        if let Ok(mut guard) = self.streams.write() {
            guard.remove(stream_id);
        }
        let label = popout_window_label(stream_id);
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.close();
        }
    }

    fn stop_native_capture_flag(&self, stream_id: &str) {
        if let Ok(mut guard) = self.native_capture_stops.lock() {
            if let Some(flag) = guard.remove(stream_id) {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }

    pub fn stop_all_native_captures(&self, app: &AppHandle) {
        let ids: Vec<String> = self
            .native_capture_stops
            .lock()
            .map(|mut g| {
                let keys: Vec<String> = g.keys().cloned().collect();
                for flag in g.values() {
                    flag.store(true, Ordering::SeqCst);
                }
                g.clear();
                keys
            })
            .unwrap_or_default();
        for id in ids {
            if let Ok(mut guard) = self.streams.write() {
                guard.remove(&id);
            }
            let label = popout_window_label(&id);
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.close();
            }
        }
    }

    pub fn list_streams(&self) -> Vec<StreamDescriptor> {
        self.streams
            .read()
            .map(|g| g.values().cloned().collect())
            .unwrap_or_default()
    }

    pub fn mark_popped_out(&self, stream_id: &str, popped: bool) {
        if let Ok(mut guard) = self.streams.write() {
            if let Some(s) = guard.get_mut(stream_id) {
                s.popped_out = popped;
            }
        }
    }

    pub fn open_stream_popout(
        &self,
        app: &AppHandle,
        home_url: &Url,
        stream_id: String,
        title: String,
        owner_name: String,
    ) -> Result<String, String> {
        let label = popout_window_label(&stream_id);
        if let Some(existing) = app.get_webview_window(&label) {
            let _ = existing.unminimize();
            let _ = existing.set_focus();
            self.mark_popped_out(&stream_id, true);
            return Ok(label);
        }

        let popout_url = build_popout_url(home_url, &stream_id, &title, &owner_name)?;
        let win_title = if owner_name.trim().is_empty() {
            format!("Discclient — {title}")
        } else {
            format!("{owner_name} — {title} | Discclient")
        };

        let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(popout_url))
            .title(&win_title)
            .inner_size(960.0, 540.0)
            .min_inner_size(420.0, 260.0)
            .resizable(true)
            .center()
            .build()
            .map_err(|e| format!("Failed opening stream popout window: {e}"))?;

        self.mark_popped_out(&stream_id, true);

        let streams_arc = Arc::clone(&self.streams);
        let app_clone = app.clone();
        let sid_clone = stream_id.clone();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                if let Ok(mut guard) = streams_arc.write() {
                    if let Some(s) = guard.get_mut(&sid_clone) {
                        s.popped_out = false;
                    }
                }
                let _ = app_clone.emit_to(
                    MAIN_WINDOW_LABEL,
                    POPOUT_CLOSED_EVENT,
                    StreamPopoutClosedEvent {
                        stream_id: sid_clone.clone(),
                    },
                );
            }
        });

        eprintln!("[discclient::media] opened popout window '{label}' for stream '{stream_id}'");
        Ok(label)
    }

    pub fn close_stream_popout(&self, app: &AppHandle, stream_id: &str) -> Result<(), String> {
        let label = popout_window_label(stream_id);
        self.mark_popped_out(stream_id, false);
        if let Some(win) = app.get_webview_window(&label) {
            win.close()
                .map_err(|e| format!("Failed closing popout window: {e}"))?;
        } else {
            let _ = app.emit_to(
                MAIN_WINDOW_LABEL,
                POPOUT_CLOSED_EVENT,
                StreamPopoutClosedEvent {
                    stream_id: stream_id.to_string(),
                },
            );
        }
        Ok(())
    }

    pub fn set_popout_always_on_top(
        &self,
        app: &AppHandle,
        stream_id: &str,
        always_on_top: bool,
    ) -> Result<(), String> {
        let label = popout_window_label(stream_id);
        let win = app
            .get_webview_window(&label)
            .ok_or_else(|| "Popout window is no longer open.".to_string())?;
        win.set_always_on_top(always_on_top)
            .map_err(|e| format!("Failed toggling always-on-top: {e}"))
    }

    pub fn relay_stream_frame(&self, app: &AppHandle, frame: StreamFrameSync) {
        let label = popout_window_label(&frame.stream_id);
        if app.get_webview_window(&label).is_some() {
            let _ = app.emit_to(&label, STREAM_FRAME_EVENT, frame);
        }
    }

    /// Starts a native Rust screen capture loop (Wayland `grim`/`slurp` on Linux) that streams
    /// live frames directly to the main `CallStage` preview and any open popout window.
    #[allow(clippy::too_many_arguments)]
    pub fn start_native_screen_capture(
        &self,
        app: AppHandle,
        stream_id: String,
        owner_user_id: String,
        owner_name: String,
        source_id: String,
        resolution: String,
        fps: u32,
    ) -> Result<StreamDescriptor, String> {
        if !command_exists("grim") {
            return Err(
                "Native Linux screen capture requires `grim` (and optionally `slurp`)."
                    .to_string(),
            );
        }

        // Guarantee single active capture per stream_id (never stack duplicate loops).
        self.stop_native_capture_flag(&stream_id);

        let mut region_geometry: Option<String> = None;
        let mut output_name: Option<String> = None;
        let title: String;

        if source_id == "region" {
            if !command_exists("slurp") {
                return Err("`slurp` is required to select a custom window or region.".to_string());
            }
            let out = Command::new("slurp")
                .output()
                .map_err(|e| format!("Failed launching region picker (slurp): {e}"))?;
            if !out.status.success() {
                return Err("Screen selection cancelled.".to_string());
            }
            let geom = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if geom.is_empty() {
                return Err("Screen selection cancelled.".to_string());
            }
            region_geometry = Some(geom);
            title = "Selected Region".to_string();
        } else if let Some(out_name) = source_id.strip_prefix("output:") {
            output_name = Some(out_name.to_string());
            title = format!("Display {out_name}");
        } else {
            title = "Entire Screen".to_string();
        }

        let scale_arg = match resolution.as_str() {
            "720p" => "0.55",
            "1080p" => "0.75",
            _ => "1.0",
        };
        let target_fps = fps.clamp(5, 30);
        let desc = self.register_stream(StreamDescriptor {
            stream_id: stream_id.clone(),
            owner_user_id,
            owner_name,
            title: title.clone(),
            kind: "screen".to_string(),
            resolution: resolution.clone(),
            fps: target_fps,
            bitrate_kbps: if resolution == "720p" { 2400 } else { 4200 },
            codec: "Wayland Native".to_string(),
            has_audio: false,
            popped_out: false,
        });

        let stop_flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.native_capture_stops.lock() {
            guard.insert(stream_id.clone(), Arc::clone(&stop_flag));
        }

        let sid = stream_id.clone();
        let popout_label = popout_window_label(&stream_id);
        let scale_str = scale_arg.to_string();
        let bitrate_kbps = desc.bitrate_kbps;
        let codec = desc.codec.clone();

        eprintln!(
            "[discclient::media] starting native Wayland capture stream={sid} source={source_id} res={resolution} scale={scale_str} target_fps={target_fps}"
        );

        std::thread::Builder::new()
            .name(format!("discclient-capture-{sid}"))
            .spawn(move || {
                let min_interval = Duration::from_millis((1000 / target_fps.max(1)) as u64);
                let mut consecutive_errors = 0u32;
                let mut frames_in_window = 0u32;
                let mut fps_window_start = Instant::now();
                let mut measured_fps = target_fps;

                while !stop_flag.load(Ordering::Relaxed) {
                    let tick_start = Instant::now();
                    let mut cmd = Command::new("grim");
                    cmd.args(["-t", "jpeg", "-q", "72", "-s", &scale_str]);
                    if let Some(ref geom) = region_geometry {
                        cmd.args(["-g", geom]);
                    } else if let Some(ref out_n) = output_name {
                        cmd.args(["-o", out_n]);
                    }
                    cmd.arg("-");

                    match cmd.output() {
                        Ok(output) if output.status.success() && !output.stdout.is_empty() => {
                            consecutive_errors = 0;
                            frames_in_window += 1;
                            let win_elapsed = fps_window_start.elapsed();
                            if win_elapsed >= Duration::from_secs(1) {
                                measured_fps = ((frames_in_window as f64 / win_elapsed.as_secs_f64())
                                    .round() as u32)
                                    .max(1);
                                frames_in_window = 0;
                                fps_window_start = Instant::now();
                            }

                            let (w, h) = parse_jpeg_dimensions(&output.stdout).unwrap_or((1280, 720));
                            let b64 = STANDARD.encode(&output.stdout);
                            let frame = StreamFrameSync {
                                stream_id: sid.clone(),
                                data_url: format!("data:image/jpeg;base64,{b64}"),
                                width: w,
                                height: h,
                                fps: measured_fps,
                                bitrate_kbps,
                                codec: codec.clone(),
                            };

                            if stop_flag.load(Ordering::Relaxed) {
                                break;
                            }
                            let _ = app.emit_to(MAIN_WINDOW_LABEL, STREAM_FRAME_EVENT, frame.clone());
                            if app.get_webview_window(&popout_label).is_some() {
                                let _ = app.emit_to(&popout_label, STREAM_FRAME_EVENT, frame);
                            }
                        }
                        Ok(output) => {
                            consecutive_errors += 1;
                            if consecutive_errors == 1 || consecutive_errors % 10 == 0 {
                                let stderr = String::from_utf8_lossy(&output.stderr);
                                eprintln!(
                                    "[discclient::media] grim frame error ({consecutive_errors}): {}",
                                    stderr.trim()
                                );
                            }
                            if consecutive_errors >= 15 {
                                break;
                            }
                        }
                        Err(err) => {
                            eprintln!("[discclient::media] grim spawn failed: {err}");
                            break;
                        }
                    }

                    let elapsed = tick_start.elapsed();
                    if elapsed < min_interval {
                        std::thread::sleep(min_interval - elapsed);
                    }
                }
                eprintln!("[discclient::media] native capture loop exited for stream={sid}");
            })
            .map_err(|e| format!("Failed spawning capture thread: {e}"))?;

        Ok(desc)
    }

    pub fn stop_native_screen_capture(&self, app: &AppHandle, stream_id: &str) {
        self.remove_stream(app, stream_id);
        eprintln!("[discclient::media] stopped native capture stream={stream_id}");
    }

    /// Lists real desktop capture sources (real Wayland monitors via `niri` + `grim`/`slurp` on Linux,
    /// or native desktop pickers on Windows/macOS).
    pub fn list_capture_sources(&self) -> Vec<CaptureSourceInfo> {
        #[cfg(target_os = "linux")]
        {
            if command_exists("grim") {
                let mut sources = Vec::new();
                if let Ok(out) = Command::new("niri").args(["msg", "-j", "outputs"]).output() {
                    if out.status.success() {
                        if let Ok(val) = serde_json::from_slice::<Value>(&out.stdout) {
                            if let Some(map) = val.as_object() {
                                for (name, info) in map {
                                    let dims = info
                                        .get("current_mode")
                                        .and_then(|v| v.as_u64())
                                        .and_then(|idx| {
                                            info.get("modes")
                                                .and_then(|m| m.as_array())
                                                .and_then(|arr| arr.get(idx as usize))
                                        })
                                        .and_then(|m| {
                                            let w = m.get("width")?.as_u64()?;
                                            let h = m.get("height")?.as_u64()?;
                                            Some(format!("{w}×{h}"))
                                        });
                                    let label = match dims {
                                        Some(d) => format!("Display {name} ({d})"),
                                        None => format!("Display {name}"),
                                    };
                                    sources.push(CaptureSourceInfo {
                                        id: format!("output:{name}"),
                                        name: label,
                                        kind: "screen".to_string(),
                                        backend: "wayland-grim".to_string(),
                                    });
                                }
                            }
                        }
                    }
                }
                if sources.is_empty() {
                    sources.push(CaptureSourceInfo {
                        id: "entire-screen".to_string(),
                        name: "Entire Screen".to_string(),
                        kind: "screen".to_string(),
                        backend: "wayland-grim".to_string(),
                    });
                }
                if command_exists("slurp") {
                    sources.push(CaptureSourceInfo {
                        id: "region".to_string(),
                        name: "Select Window / Region".to_string(),
                        kind: "window".to_string(),
                        backend: "wayland-grim".to_string(),
                    });
                }
                return sources;
            }
        }

        #[cfg(target_os = "linux")]
        let backend = if std::env::var("WAYLAND_DISPLAY").is_ok() {
            "wayland-portal"
        } else {
            "x11-pipewire"
        };
        #[cfg(target_os = "windows")]
        let backend = "dxgi-desktop";
        #[cfg(target_os = "macos")]
        let backend = "screencapturekit";
        #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
        let backend = "desktop";

        vec![
            CaptureSourceInfo {
                id: "entire-screen".to_string(),
                name: "Entire Screen / Monitor".to_string(),
                kind: "screen".to_string(),
                backend: backend.to_string(),
            },
            CaptureSourceInfo {
                id: "specific-window".to_string(),
                name: "Specific Application Window".to_string(),
                kind: "window".to_string(),
                backend: backend.to_string(),
            },
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_popout_window_labels_safely() {
        assert_eq!(
            popout_window_label("user:123/screen#1"),
            "stream-popout-user-123-screen-1"
        );
        assert_eq!(popout_window_label(""), "stream-popout-default");
    }

    #[test]
    fn builds_encoded_popout_url() {
        let base = Url::parse("http://localhost:1420/index.html").unwrap();
        let url = build_popout_url(&base, "screen_42", "Valorant 1080p", "Alex Dev").unwrap();
        let q = url.query().unwrap();
        assert!(q.contains("popout_stream=screen_42"));
        assert!(q.contains("title=Valorant%201080p"));
        assert!(q.contains("owner=Alex%20Dev"));
    }

    #[test]
    fn tracks_stream_registry_and_popout_dock_state() {
        let mgr = MediaStreamManager::default();
        let desc = StreamDescriptor {
            stream_id: "local-screen".to_string(),
            owner_user_id: "100".to_string(),
            owner_name: "TobSter".to_string(),
            title: "Screen 1".to_string(),
            kind: "screen".to_string(),
            resolution: "1080p".to_string(),
            fps: 60,
            bitrate_kbps: 4500,
            codec: "VP9".to_string(),
            has_audio: true,
            popped_out: false,
        };
        mgr.register_stream(desc);
        assert_eq!(mgr.list_streams().len(), 1);
        mgr.mark_popped_out("local-screen", true);
        assert!(mgr.list_streams()[0].popped_out);
        mgr.mark_popped_out("local-screen", false);
        assert!(!mgr.list_streams()[0].popped_out);
    }

    #[test]
    fn parses_jpeg_sof0_dimensions() {
        // Minimal SOI + SOF0 segment with height=1080 (0x0438), width=1920 (0x0780)
        let jpeg = vec![
            0xFF, 0xD8, 0xFF, 0xC0, 0x00, 0x0B, 0x08, 0x04, 0x38, 0x07, 0x80, 0x01, 0x01, 0x11,
            0x00,
        ];
        assert_eq!(parse_jpeg_dimensions(&jpeg), Some((1920, 1080)));
    }
}
