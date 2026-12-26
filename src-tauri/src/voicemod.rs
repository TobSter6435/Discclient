use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio_tungstenite::tungstenite::Message as WsMessage;

const MAIN_WINDOW_LABEL: &str = "main";
const VOICEMOD_STATUS_EVENT: &str = "voicemod-status";
pub const DEFAULT_VOICEMOD_PORT: u16 = 59129;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoicemodVoice {
    pub id: String,
    pub friendly_name: String,
    pub favorited: bool,
    pub is_custom: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoicemodSound {
    pub id: String,
    pub name: String,
    pub soundboard_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoicemodState {
    /// "disconnected" | "connecting" | "connected" | "unavailable"
    pub state: String,
    pub port: u16,
    pub active_voice_id: Option<String>,
    pub voice_changer_enabled: bool,
    pub hear_myself_enabled: bool,
    pub background_effects_enabled: bool,
    pub voices: Vec<VoicemodVoice>,
    pub sounds: Vec<VoicemodSound>,
    pub error: Option<String>,
}

impl Default for VoicemodState {
    fn default() -> Self {
        Self {
            state: "disconnected".to_string(),
            port: DEFAULT_VOICEMOD_PORT,
            active_voice_id: None,
            voice_changer_enabled: false,
            hear_myself_enabled: false,
            background_effects_enabled: false,
            voices: Vec::new(),
            sounds: Vec::new(),
            error: None,
        }
    }
}

/// Builds standard Voicemod Control API v1 JSON request envelopes.
pub fn build_voicemod_action(action: &str, req_id: u64, payload: Value) -> Value {
    json!({
        "action": action,
        "id": format!("discclient-{req_id}"),
        "payload": payload,
    })
}

pub fn parse_voicemod_voices(action_obj: &Value) -> Vec<VoicemodVoice> {
    action_obj
        .get("voices")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let id = item.get("id")?.as_str()?.to_string();
                    let friendly_name = item
                        .get("friendlyName")
                        .and_then(|v| v.as_str())
                        .unwrap_or(&id)
                        .to_string();
                    Some(VoicemodVoice {
                        id,
                        friendly_name,
                        favorited: item
                            .get("favorited")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                        is_custom: item
                            .get("isCustom")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub fn parse_voicemod_soundboards(action_obj: &Value) -> Vec<VoicemodSound> {
    let mut out = Vec::new();
    let Some(boards) = action_obj.get("soundboards").and_then(|v| v.as_array()) else {
        return out;
    };
    for board in boards {
        let board_name = board
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Soundboard")
            .to_string();
        if let Some(sounds) = board.get("sounds").and_then(|v| v.as_array()) {
            for s in sounds {
                let Some(id) = s
                    .get("id")
                    .or_else(|| s.get("fileName"))
                    .and_then(|v| v.as_str())
                else {
                    continue;
                };
                let name = s
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Sound")
                    .to_string();
                out.push(VoicemodSound {
                    id: id.to_string(),
                    name,
                    soundboard_name: board_name.clone(),
                });
            }
        }
    }
    out
}

pub struct VoicemodManager {
    generation: Arc<AtomicU64>,
    req_seq: Arc<AtomicU64>,
    state: Arc<RwLock<VoicemodState>>,
    outbound_tx: Mutex<Option<UnboundedSender<String>>>,
    task: Mutex<Option<JoinHandle<()>>>,
}

impl Default for VoicemodManager {
    fn default() -> Self {
        Self {
            generation: Arc::new(AtomicU64::new(0)),
            req_seq: Arc::new(AtomicU64::new(1)),
            state: Arc::new(RwLock::new(VoicemodState::default())),
            outbound_tx: Mutex::new(None),
            task: Mutex::new(None),
        }
    }
}

impl VoicemodManager {
    pub fn get_state(&self) -> VoicemodState {
        self.state.read().map(|s| s.clone()).unwrap_or_default()
    }

    fn emit_state(&self, app: &AppHandle) {
        let snap = self.get_state();
        let _ = app.emit_to(MAIN_WINDOW_LABEL, VOICEMOD_STATUS_EVENT, snap);
    }

    pub fn connect(&self, app: AppHandle, port: u16, client_key: String) {
        self.disconnect(&app);

        let effective_port = if port == 0 { DEFAULT_VOICEMOD_PORT } else { port };
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let generation = Arc::clone(&self.generation);
        let state = Arc::clone(&self.state);
        let req_seq = Arc::clone(&self.req_seq);

        if let Ok(mut s) = state.write() {
            s.state = "connecting".to_string();
            s.port = effective_port;
            s.error = None;
        }
        self.emit_state(&app);

        let (tx, rx) = mpsc::unbounded_channel::<String>();
        if let Ok(mut guard) = self.outbound_tx.lock() {
            *guard = Some(tx);
        }

        let handle = tauri::async_runtime::spawn(async move {
            run_voicemod_client(
                app,
                gen,
                generation,
                state,
                req_seq,
                effective_port,
                client_key,
                rx,
            )
            .await;
        });

        if let Ok(mut guard) = self.task.lock() {
            *guard = Some(handle);
        }
    }

    pub fn disconnect(&self, app: &AppHandle) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.outbound_tx.lock() {
            *guard = None;
        }
        if let Ok(mut guard) = self.task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
        if let Ok(mut s) = self.state.write() {
            s.state = "disconnected".to_string();
            s.error = None;
        }
        self.emit_state(app);
    }

    fn send_action(&self, action: &str, payload: Value) -> Result<(), String> {
        let id = self.req_seq.fetch_add(1, Ordering::Relaxed);
        let msg = build_voicemod_action(action, id, payload).to_string();
        let guard = self
            .outbound_tx
            .lock()
            .map_err(|_| "Voicemod transport lock error".to_string())?;
        let tx = guard
            .as_ref()
            .ok_or_else(|| "Voicemod is not connected.".to_string())?;
        tx.send(msg)
            .map_err(|_| "Voicemod connection closed.".to_string())
    }

    pub fn select_voice(&self, voice_id: &str) -> Result<(), String> {
        self.send_action("loadVoice", json!({ "voiceID": voice_id }))
    }

    pub fn play_sound(&self, sound_id: &str) -> Result<(), String> {
        self.send_action("playMeme", json!({ "FileName": sound_id, "IsKeyDown": true }))
    }

    pub fn stop_all_sounds(&self) -> Result<(), String> {
        self.send_action("stopAllMemeSounds", json!({}))
    }

    pub fn toggle_feature(&self, feature: &str) -> Result<(), String> {
        match feature {
            "hear_myself" => self.send_action("toggleHearMyVoice", json!({})),
            "voice_changer" => self.send_action("toggleVoiceChanger", json!({})),
            "background_effects" => self.send_action("toggleBackground", json!({})),
            other => Err(format!("Unknown Voicemod feature: {other}")),
        }
    }

    pub fn refresh_catalog(&self) -> Result<(), String> {
        self.send_action("getVoices", json!({}))?;
        self.send_action("getAllSoundboard", json!({}))?;
        self.send_action("getHearMyselfStatus", json!({}))?;
        self.send_action("getVoiceChangerStatus", json!({}))?;
        self.send_action("getBackgroundEffectStatus", json!({}))
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_voicemod_client(
    app: AppHandle,
    gen: u64,
    generation: Arc<AtomicU64>,
    state: Arc<RwLock<VoicemodState>>,
    req_seq: Arc<AtomicU64>,
    port: u16,
    client_key: String,
    mut outbound_rx: UnboundedReceiver<String>,
) {
    let url = format!("ws://127.0.0.1:{port}/v1");
    let connect_res =
        tokio::time::timeout(Duration::from_secs(3), tokio_tungstenite::connect_async(&url)).await;

    let ws_stream = match connect_res {
        Ok(Ok((s, _))) => s,
        _ => {
            if generation.load(Ordering::SeqCst) == gen {
                if let Ok(mut s) = state.write() {
                    s.state = "unavailable".to_string();
                    s.error = Some(format!(
                        "Voicemod Control API not detected on localhost:{port}. Make sure Voicemod is running."
                    ));
                }
                if let Ok(snap) = state.read() {
                    let _ = app.emit_to(MAIN_WINDOW_LABEL, VOICEMOD_STATUS_EVENT, snap.clone());
                }
            }
            return;
        }
    };

    let (mut write, mut read) = ws_stream.split();

    // Register client with Voicemod Control API
    let reg_id = req_seq.fetch_add(1, Ordering::Relaxed);
    let reg = build_voicemod_action("registerClient", reg_id, json!({ "clientKey": client_key }));
    if write.send(WsMessage::Text(reg.to_string().into())).await.is_err() {
        return;
    }

    while generation.load(Ordering::SeqCst) == gen {
        tokio::select! {
            incoming = read.next() => {
                let Some(Ok(frame)) = incoming else {
                    break;
                };
                let WsMessage::Text(text) = frame else {
                    continue;
                };
                let Ok(val) = serde_json::from_str::<Value>(&text) else {
                    continue;
                };
                let action_type = val
                    .get("actionType")
                    .or_else(|| val.get("action"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let action_obj = val.get("actionObject").unwrap_or(&Value::Null);

                let mut changed = false;
                match action_type {
                    "registerClient" => {
                        let status_code = action_obj
                            .get("status")
                            .and_then(|s| s.get("code"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("200");
                        if status_code == "200" {
                            if let Ok(mut s) = state.write() {
                                s.state = "connected".to_string();
                                s.error = None;
                            }
                            for act in [
                                "getVoices",
                                "getAllSoundboard",
                                "getHearMyselfStatus",
                                "getVoiceChangerStatus",
                                "getBackgroundEffectStatus",
                                "getCurrentVoice",
                            ] {
                                let rid = req_seq.fetch_add(1, Ordering::Relaxed);
                                let msg = build_voicemod_action(act, rid, json!({})).to_string();
                                let _ = write.send(WsMessage::Text(msg.into())).await;
                            }
                        } else if let Ok(mut s) = state.write() {
                            s.state = "unavailable".to_string();
                            s.error = Some(
                                action_obj
                                    .get("status")
                                    .and_then(|st| st.get("description"))
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("Voicemod rejected client key.")
                                    .to_string(),
                            );
                        }
                        changed = true;
                    }
                    "getVoices" => {
                        let voices = parse_voicemod_voices(action_obj);
                        if let Ok(mut s) = state.write() {
                            s.voices = voices;
                        }
                        changed = true;
                    }
                    "getAllSoundboard" => {
                        let sounds = parse_voicemod_soundboards(action_obj);
                        if let Ok(mut s) = state.write() {
                            s.sounds = sounds;
                        }
                        changed = true;
                    }
                    "getCurrentVoice" | "voiceLoadedEvent" => {
                        if let Some(vid) = action_obj.get("voiceID").and_then(|v| v.as_str()) {
                            if let Ok(mut s) = state.write() {
                                s.active_voice_id = Some(vid.to_string());
                            }
                            changed = true;
                        }
                    }
                    "getHearMyselfStatus" | "toggleHearMyVoice" | "hearMySelfOnEvent" | "hearMySelfOffEvent" => {
                        let val_bool = action_obj
                            .get("value")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(action_type == "hearMySelfOnEvent");
                        if let Ok(mut s) = state.write() {
                            s.hear_myself_enabled = val_bool;
                        }
                        changed = true;
                    }
                    "getVoiceChangerStatus" | "toggleVoiceChanger" | "voiceChangerEnabledEvent" | "voiceChangerDisabledEvent" => {
                        let val_bool = action_obj
                            .get("value")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(action_type == "voiceChangerEnabledEvent");
                        if let Ok(mut s) = state.write() {
                            s.voice_changer_enabled = val_bool;
                        }
                        changed = true;
                    }
                    "getBackgroundEffectStatus" | "toggleBackground" | "backgroundEffectsEnabledEvent" | "backgroundEffectsDisabledEvent" => {
                        let val_bool = action_obj
                            .get("value")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(action_type == "backgroundEffectsEnabledEvent");
                        if let Ok(mut s) = state.write() {
                            s.background_effects_enabled = val_bool;
                        }
                        changed = true;
                    }
                    _ => {}
                }

                if changed {
                    if let Ok(snap) = state.read() {
                        let _ = app.emit_to(MAIN_WINDOW_LABEL, VOICEMOD_STATUS_EVENT, snap.clone());
                    }
                }
            }
            outbound = outbound_rx.recv() => {
                let Some(msg) = outbound else {
                    break;
                };
                if write.send(WsMessage::Text(msg.into())).await.is_err() {
                    break;
                }
            }
        }
    }

    if generation.load(Ordering::SeqCst) == gen {
        if let Ok(mut s) = state.write() {
            s.state = "disconnected".to_string();
        }
        if let Ok(snap) = state.read() {
            let _ = app.emit_to(MAIN_WINDOW_LABEL, VOICEMOD_STATUS_EVENT, snap.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_voicemod_control_api_actions() {
        let reg = build_voicemod_action("registerClient", 1, json!({ "clientKey": "abc123" }));
        assert_eq!(reg["action"], "registerClient");
        assert_eq!(reg["id"], "discclient-1");
        assert_eq!(reg["payload"]["clientKey"], "abc123");

        let play = build_voicemod_action("playMeme", 2, json!({ "FileName": "airhorn.wav", "IsKeyDown": true }));
        assert_eq!(play["action"], "playMeme");
        assert_eq!(play["payload"]["FileName"], "airhorn.wav");
    }

    #[test]
    fn parses_voicemod_voices_and_soundboards() {
        let voices_json = json!({
            "voices": [
                { "id": "clean", "friendlyName": "Clean", "favorited": true, "isCustom": false },
                { "id": "robot", "friendlyName": "Robot", "favorited": false, "isCustom": true }
            ]
        });
        let voices = parse_voicemod_voices(&voices_json);
        assert_eq!(voices.len(), 2);
        assert_eq!(voices[0].friendly_name, "Clean");
        assert!(voices[0].favorited);
        assert!(voices[1].is_custom);

        let sb_json = json!({
            "soundboards": [{
                "name": "Memes",
                "sounds": [
                    { "id": "snd-1", "name": "Vine Boom" },
                    { "fileName": "snd-2.wav", "name": "Airhorn" }
                ]
            }]
        });
        let sounds = parse_voicemod_soundboards(&sb_json);
        assert_eq!(sounds.len(), 2);
        assert_eq!(sounds[0].soundboard_name, "Memes");
        assert_eq!(sounds[1].id, "snd-2.wav");
    }
}
