use crate::auth::{client_properties_json, normalize_token, USER_AGENT};
use crate::discord::{
    self, ChannelSummary, DmChannel, GuildFolder, GuildNotificationSettings, GuildSummary, Message,
    MessageUpdate, Relationship, UserSummary, VoiceStateInfo,
};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use flate2::{Decompress, FlushDecompress, Status as FlateStatus};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter};
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio::time::Interval;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message as WsMessage;

const GATEWAY_URL: &str = "wss://gateway.discord.gg/?v=9&encoding=json&compress=zlib-stream";
const ZLIB_SUFFIX: [u8; 4] = [0x00, 0x00, 0xff, 0xff];
const GATEWAY_EVENT_NAME: &str = "gateway-event";
const MAIN_WINDOW_LABEL: &str = "main";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserActivity {
    pub name: String,
    /// 0 = Playing, 1 = Streaming, 2 = Listening, 3 = Watching, 4 = Custom Status, 5 = Competing
    pub kind: u8,
    pub state: Option<String>,
    pub details: Option<String>,
    pub emoji: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadStateEntry {
    pub channel_id: String,
    pub last_message_id: Option<String>,
    pub mention_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadySnapshot {
    pub guilds: Vec<GuildSummary>,
    pub guild_folders: Vec<GuildFolder>,
    pub private_channels: Vec<DmChannel>,
    pub relationships: Vec<Relationship>,
    pub presences: HashMap<String, String>,
    pub activities: HashMap<String, Vec<UserActivity>>,
    pub read_states: Vec<ReadStateEntry>,
    pub muted_guilds: Vec<String>,
    pub guild_settings: HashMap<String, GuildNotificationSettings>,
    pub notes: HashMap<String, String>,
    #[serde(default)]
    pub voice_states: Vec<VoiceStateInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GatewayEvent {
    Status {
        state: String,
        message: Option<String>,
    },
    Ready(ReadySnapshot),
    GuildFoldersUpdate {
        guild_folders: Vec<GuildFolder>,
    },
    MessageCreate {
        message: Message,
    },
    MessageUpdate {
        update: MessageUpdate,
    },
    MessageDelete {
        id: String,
        channel_id: String,
        guild_id: Option<String>,
    },
    ChannelCreate {
        dm: Option<DmChannel>,
        guild_channel: Option<ChannelSummary>,
    },
    ChannelDelete {
        id: String,
        guild_id: Option<String>,
    },
    RelationshipAdd {
        relationship: Relationship,
    },
    RelationshipRemove {
        id: String,
    },
    PresenceUpdate {
        user_id: String,
        status: String,
        activities: Vec<UserActivity>,
    },
    ReactionUpdate {
        channel_id: String,
        message_id: String,
        user_id: String,
        emoji_id: Option<String>,
        emoji_name: String,
        emoji_animated: bool,
        added: bool,
    },
    TypingStart {
        channel_id: String,
        user_id: String,
        timestamp: u64,
    },
    MessageAck {
        channel_id: String,
        message_id: String,
    },
    GuildMutedUpdate {
        guild_id: String,
        muted: bool,
    },
    GuildSettingsUpdate {
        settings: GuildNotificationSettings,
    },
    GuildDelete {
        id: String,
    },
    NoteUpdate {
        user_id: String,
        note: String,
    },
    VoiceStateUpdate {
        voice_state: VoiceStateInfo,
    },
    VoiceServerUpdate {
        token: String,
        guild_id: Option<String>,
        channel_id: Option<String>,
        endpoint: Option<String>,
    },
    CallCreate {
        channel_id: String,
        ringing: Vec<String>,
    },
    CallDelete {
        channel_id: String,
    },
    Ping {
        ms: u64,
    },
}

#[derive(Default)]
pub struct GatewayManager {
    generation: Arc<AtomicU64>,
    task: Mutex<Option<JoinHandle<()>>>,
    snapshot: Arc<Mutex<Option<ReadySnapshot>>>,
    session_id: Arc<Mutex<Option<String>>>,
    outbound_tx: Mutex<Option<UnboundedSender<String>>>,
}

impl GatewayManager {
    pub fn current_session_id(&self) -> Option<String> {
        self.session_id.lock().ok().and_then(|g| g.clone())
    }
    /// Seeds a locally cached `ReadySnapshot` so the UI renders servers & DMs in <30 ms
    /// while the live `zlib-stream` Gateway handshake completes in parallel.
    pub fn seed_cached_snapshot(&self, snap: ReadySnapshot) {
        if let Ok(mut guard) = self.snapshot.lock() {
            if guard.is_none() {
                *guard = Some(snap);
            }
        }
    }

    /// Sends a Gateway op 3 Presence Update over the active WebSocket connection.
    pub fn send_presence(
        &self,
        status: &str,
        custom_text: Option<&str>,
        custom_emoji: Option<&str>,
    ) {
        let mut activities = Vec::new();
        if let Some(text) = custom_text.map(str::trim).filter(|s| !s.is_empty()) {
            let emoji_val = custom_emoji
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|name| serde_json::json!({ "name": name }));
            activities.push(serde_json::json!({
                "name": "Custom Status",
                "type": 4,
                "state": text,
                "emoji": emoji_val,
            }));
        }

        let payload = serde_json::json!({
            "op": 3,
            "d": {
                "since": if status == "idle" { 1 } else { 0 },
                "activities": activities,
                "status": status,
                "afk": status == "idle",
            }
        });

        if let Ok(guard) = self.outbound_tx.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.send(payload.to_string());
            }
        }
    }

    pub fn send_rich_activity(
        &self,
        status: &str,
        activity_type: u8,
        activity_name: &str,
        details: Option<&str>,
    ) {
        let mut activities = Vec::new();
        let trimmed = activity_name.trim();
        if !trimmed.is_empty() {
            let mut act = serde_json::json!({
                "name": trimmed,
                "type": activity_type,
            });
            if let Some(d) = details.map(str::trim).filter(|s| !s.is_empty()) {
                act["details"] = serde_json::json!(d);
            }
            activities.push(act);
        }
        let payload = serde_json::json!({
            "op": 3,
            "d": {
                "since": if status == "idle" { 1 } else { 0 },
                "activities": activities,
                "status": status,
                "afk": status == "idle",
            }
        });
        if let Ok(guard) = self.outbound_tx.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.send(payload.to_string());
            }
        }
    }

    /// Sends Gateway op 4 (`VOICE_STATE_UPDATE`) to join, update, or leave a voice channel or DM call.
    pub fn send_voice_state_update(
        &self,
        guild_id: Option<&str>,
        channel_id: Option<&str>,
        self_mute: bool,
        self_deaf: bool,
        self_video: bool,
    ) {
        let payload = serde_json::json!({
            "op": 4,
            "d": {
                "guild_id": guild_id,
                "channel_id": channel_id,
                "self_mute": self_mute,
                "self_deaf": self_deaf,
                "self_video": self_video,
            }
        });

        if let Ok(guard) = self.outbound_tx.lock() {
            if let Some(tx) = guard.as_ref() {
                let _ = tx.send(payload.to_string());
            }
        }
    }

    pub fn start(&self, app: AppHandle, raw_token: String) -> Option<ReadySnapshot> {
        let token = normalize_token(&raw_token);
        let mut task_guard = self.task.lock().ok()?;
        let existing_snap = self.snapshot.lock().ok().and_then(|s| s.clone());
        if let Some(handle) = task_guard.as_ref() {
            if !handle.inner().is_finished() {
                return existing_snap;
            }
        }

        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let generation = Arc::clone(&self.generation);
        let snapshot = Arc::clone(&self.snapshot);
        let session_id_store = Arc::clone(&self.session_id);
        let (tx, rx) = mpsc::unbounded_channel::<String>();
        if let Ok(mut out_guard) = self.outbound_tx.lock() {
            *out_guard = Some(tx);
        }

        let handle = tauri::async_runtime::spawn(async move {
            run_gateway_loop(app, token, gen, generation, snapshot, session_id_store, rx).await;
        });

        *task_guard = Some(handle);
        existing_snap
    }

    pub fn stop(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut out_guard) = self.outbound_tx.lock() {
            *out_guard = None;
        }
        if let Ok(mut task_guard) = self.task.lock() {
            if let Some(handle) = task_guard.take() {
                handle.abort();
            }
        }
        if let Ok(mut snap) = self.snapshot.lock() {
            *snap = None;
        }
    }
}

fn emit_event(app: &AppHandle, gen: u64, generation: &AtomicU64, event: GatewayEvent) {
    if generation.load(Ordering::SeqCst) == gen {
        let _ = app.emit_to(MAIN_WINDOW_LABEL, GATEWAY_EVENT_NAME, event);
    }
}

fn build_ws_url(base: &str) -> String {
    if base.contains("compress=") {
        base.to_string()
    } else if base.contains('?') {
        format!("{base}&compress=zlib-stream")
    } else {
        format!(
            "{}/?v=9&encoding=json&compress=zlib-stream",
            base.trim_end_matches('/')
        )
    }
}

/// Streaming zlib-stream frame inflater matching Discord's `compress=zlib-stream` protocol.
struct ZlibStreamDecoder {
    inflater: Decompress,
    buffer: Vec<u8>,
}

impl ZlibStreamDecoder {
    fn new() -> Self {
        Self {
            inflater: Decompress::new(true),
            buffer: Vec::with_capacity(64 * 1024),
        }
    }

    fn push_chunk(&mut self, chunk: &[u8]) -> Result<Option<String>, String> {
        self.buffer.extend_from_slice(chunk);
        if self.buffer.len() < 4 || self.buffer[self.buffer.len() - 4..] != ZLIB_SUFFIX {
            return Ok(None);
        }

        let input = std::mem::take(&mut self.buffer);
        let mut out = Vec::with_capacity(input.len() * 4);
        let mut offset = 0usize;

        while offset < input.len() {
            let before_in = self.inflater.total_in();
            let prev_len = out.len();
            out.reserve(32 * 1024);
            let status = self
                .inflater
                .decompress_vec(&input[offset..], &mut out, FlushDecompress::Sync)
                .map_err(|e| format!("zlib decompress error: {e}"))?;
            let consumed = (self.inflater.total_in() - before_in) as usize;
            offset += consumed;
            if consumed == 0 && out.len() == prev_len {
                break;
            }
            if status == FlateStatus::StreamEnd {
                break;
            }
        }

        String::from_utf8(out)
            .map(Some)
            .map_err(|e| format!("invalid UTF-8 in gateway payload: {e}"))
    }
}

// --- Minimal zero-dependency protobuf wire reader for PreloadedUserSettings.guild_folders (field 14) ---

fn read_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut result = 0u64;
    let mut shift = 0u32;
    while *pos < buf.len() && shift < 64 {
        let byte = buf[*pos];
        *pos += 1;
        result |= ((byte & 0x7f) as u64) << shift;
        if byte & 0x80 == 0 {
            return Some(result);
        }
        shift += 7;
    }
    None
}

fn read_len_delimited<'a>(buf: &'a [u8], pos: &mut usize) -> Option<&'a [u8]> {
    let len = read_varint(buf, pos)? as usize;
    if *pos + len > buf.len() {
        return None;
    }
    let slice = &buf[*pos..*pos + len];
    *pos += len;
    Some(slice)
}

fn skip_wire_field(buf: &[u8], pos: &mut usize, wire_type: u64) -> Option<()> {
    match wire_type {
        0 => {
            read_varint(buf, pos)?;
        }
        1 => {
            if *pos + 8 > buf.len() {
                return None;
            }
            *pos += 8;
        }
        2 => {
            read_len_delimited(buf, pos)?;
        }
        5 => {
            if *pos + 4 > buf.len() {
                return None;
            }
            *pos += 4;
        }
        _ => return None,
    }
    Some(())
}

fn decode_wrapper_varint(buf: &[u8]) -> Option<u64> {
    let mut pos = 0;
    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        if field == 1 && wire == 0 {
            return read_varint(buf, &mut pos);
        }
        skip_wire_field(buf, &mut pos, wire)?;
    }
    None
}

fn decode_wrapper_string(buf: &[u8]) -> Option<String> {
    let mut pos = 0;
    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        if field == 1 && wire == 2 {
            let bytes = read_len_delimited(buf, &mut pos)?;
            return std::str::from_utf8(bytes)
                .ok()
                .filter(|s| !s.is_empty())
                .map(str::to_string);
        }
        skip_wire_field(buf, &mut pos, wire)?;
    }
    None
}

fn decode_guild_folder_msg(buf: &[u8]) -> Option<GuildFolder> {
    let mut pos = 0;
    let mut guild_ids = Vec::new();
    let mut id = None;
    let mut name = None;
    let mut color = None;

    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            // repeated fixed64 guild_ids = 1 (packed wire=2 or unpacked wire=1)
            (1, 2) => {
                let bytes = read_len_delimited(buf, &mut pos)?;
                for chunk in bytes.chunks_exact(8) {
                    let snowflake = u64::from_le_bytes(chunk.try_into().ok()?);
                    guild_ids.push(snowflake.to_string());
                }
            }
            (1, 1) => {
                if pos + 8 > buf.len() {
                    return None;
                }
                let snowflake = u64::from_le_bytes(buf[pos..pos + 8].try_into().ok()?);
                pos += 8;
                guild_ids.push(snowflake.to_string());
            }
            // google.protobuf.Int64Value id = 2
            (2, 2) => {
                let sub = read_len_delimited(buf, &mut pos)?;
                id = decode_wrapper_varint(sub).map(|v| (v as i64).to_string());
            }
            // google.protobuf.StringValue name = 3
            (3, 2) => {
                let sub = read_len_delimited(buf, &mut pos)?;
                name = decode_wrapper_string(sub);
            }
            // google.protobuf.UInt64Value color = 4
            (4, 2) => {
                let sub = read_len_delimited(buf, &mut pos)?;
                color = decode_wrapper_varint(sub).map(|v| v as u32);
            }
            _ => skip_wire_field(buf, &mut pos, wire)?,
        }
    }

    if guild_ids.is_empty() {
        return None;
    }

    Some(GuildFolder {
        id,
        name,
        color,
        guild_ids,
    })
}

pub fn decode_guild_folders_proto(encoded: &str) -> Vec<GuildFolder> {
    let Ok(bytes) = STANDARD.decode(encoded.trim()) else {
        return Vec::new();
    };

    let mut pos = 0;
    let mut folders = Vec::new();
    while pos < bytes.len() {
        let Some(tag) = read_varint(&bytes, &mut pos) else {
            break;
        };
        let field = tag >> 3;
        let wire = tag & 7;
        // PreloadedUserSettings.guild_folders = 14
        if field == 14 && wire == 2 {
            let Some(gf_bytes) = read_len_delimited(&bytes, &mut pos) else {
                break;
            };
            let mut sub_pos = 0;
            while sub_pos < gf_bytes.len() {
                let Some(sub_tag) = read_varint(gf_bytes, &mut sub_pos) else {
                    break;
                };
                let sub_field = sub_tag >> 3;
                let sub_wire = sub_tag & 7;
                // GuildFolders.folders = 1
                if sub_field == 1 && sub_wire == 2 {
                    if let Some(folder_bytes) = read_len_delimited(gf_bytes, &mut sub_pos) {
                        if let Some(folder) = decode_guild_folder_msg(folder_bytes) {
                            folders.push(folder);
                        }
                    }
                } else if skip_wire_field(gf_bytes, &mut sub_pos, sub_wire).is_none() {
                    break;
                }
            }
            break;
        } else if skip_wire_field(&bytes, &mut pos, wire).is_none() {
            break;
        }
    }

    folders
}

fn parse_guild_folders_json(d: &Value) -> Vec<GuildFolder> {
    let Some(arr) = d
        .get("user_settings")
        .and_then(|us| us.get("guild_folders"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    arr.iter()
        .filter_map(|item| {
            let guild_ids: Vec<String> = item
                .get("guild_ids")
                .and_then(|v| v.as_array())
                .map(|ids| {
                    ids.iter()
                        .filter_map(|v| {
                            v.as_str()
                                .map(str::to_string)
                                .or_else(|| v.as_u64().map(|n| n.to_string()))
                        })
                        .collect()
                })
                .unwrap_or_default();
            if guild_ids.is_empty() {
                return None;
            }

            let id = item.get("id").and_then(|v| {
                v.as_str()
                    .map(str::to_string)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            });
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            let color = item
                .get("color")
                .and_then(|v| v.as_u64())
                .map(|v| v as u32);

            Some(GuildFolder {
                id,
                name,
                color,
                guild_ids,
            })
        })
        .collect()
}

fn parse_activities(val: Option<&Value>) -> Vec<UserActivity> {
    val.and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|a| {
                    let kind = a.get("type").and_then(|v| v.as_u64()).unwrap_or(0) as u8;
                    let name = a
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let state = a
                        .get("state")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let details = a
                        .get("details")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let emoji = a
                        .get("emoji")
                        .and_then(|e| e.get("name"))
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);

                    if name.is_empty() && state.is_none() && details.is_none() {
                        return None;
                    }
                    Some(UserActivity {
                        name,
                        kind,
                        state,
                        details,
                        emoji,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_ready_snapshot(d: &Value) -> (ReadySnapshot, HashMap<String, UserSummary>) {
    let mut user_lookup: HashMap<String, UserSummary> = HashMap::new();
    if let Some(users) = d.get("users").and_then(|v| v.as_array()) {
        for item in users {
            if let Some(user) = discord::parse_user_summary(item) {
                user_lookup.insert(user.id.clone(), user);
            }
        }
    }

    let current_user_id = d
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(|v| v.as_str());

    // READY.merged_members aligns by index with READY.guilds and carries the current user's roles.
    let merged_members = d.get("merged_members").and_then(|v| v.as_array());

    let guilds: Vec<GuildSummary> = d
        .get("guilds")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .enumerate()
                .filter_map(|(idx, g)| {
                    let roles: Vec<String> = merged_members
                        .and_then(|mm| mm.get(idx))
                        .and_then(|v| v.as_array())
                        .and_then(|guild_members| {
                            guild_members
                                .iter()
                                .find(|m| {
                                    current_user_id.is_some_and(|uid| {
                                        m.get("user_id").and_then(|v| v.as_str()) == Some(uid)
                                    })
                                })
                                .or_else(|| guild_members.first())
                        })
                        .and_then(|m| m.get("roles"))
                        .and_then(|v| v.as_array())
                        .map(|r| {
                            r.iter()
                                .filter_map(|v| v.as_str().map(str::to_string))
                                .collect()
                        })
                        .unwrap_or_default();
                    discord::parse_guild_with_context(g, current_user_id, &roles)
                })
                .collect()
        })
        .unwrap_or_default();

    let mut guild_folders = parse_guild_folders_json(d);
    if guild_folders.is_empty() {
        if let Some(proto_b64) = d.get("user_settings_proto").and_then(|v| v.as_str()) {
            guild_folders = decode_guild_folders_proto(proto_b64);
        }
    }

    let mut private_channels: Vec<DmChannel> = d
        .get("private_channels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| discord::parse_dm_channel(c, &user_lookup))
                .collect()
        })
        .unwrap_or_default();

    private_channels.sort_by(|a, b| {
        let a_id = a
            .last_message_id
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let b_id = b
            .last_message_id
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        b_id.cmp(&a_id)
    });

    let relationships: Vec<Relationship> = d
        .get("relationships")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|r| discord::parse_relationship(r, &user_lookup))
                .collect()
        })
        .unwrap_or_default();

    let mut presences: HashMap<String, String> = HashMap::new();
    let mut activities: HashMap<String, Vec<UserActivity>> = HashMap::new();

    if let Some(list) = d.get("presences").and_then(|v| v.as_array()) {
        for p in list {
            if let (Some(uid), Some(status)) = (
                p.get("user")
                    .and_then(|u| u.get("id"))
                    .and_then(|v| v.as_str())
                    .or_else(|| p.get("user_id").and_then(|v| v.as_str())),
                p.get("status").and_then(|v| v.as_str()),
            ) {
                presences.insert(uid.to_string(), status.to_string());
                let acts = parse_activities(p.get("activities"));
                if !acts.is_empty() {
                    activities.insert(uid.to_string(), acts);
                }
            }
        }
    }
    if let Some(friends) = d
        .get("merged_presences")
        .and_then(|mp| mp.get("friends"))
        .and_then(|v| v.as_array())
    {
        for p in friends {
            if let (Some(uid), Some(status)) = (
                p.get("user_id").and_then(|v| v.as_str()),
                p.get("status").and_then(|v| v.as_str()),
            ) {
                presences.insert(uid.to_string(), status.to_string());
                let acts = parse_activities(p.get("activities"));
                if !acts.is_empty() {
                    activities.insert(uid.to_string(), acts);
                }
            }
        }
    }

    let read_state_arr = d
        .get("read_state")
        .and_then(|rs| rs.get("entries").and_then(|v| v.as_array()).or_else(|| rs.as_array()));
    let read_states: Vec<ReadStateEntry> = read_state_arr
        .map(|arr| {
            arr.iter()
                .filter_map(|entry| {
                    let channel_id = entry.get("id")?.as_str()?.to_string();
                    let last_message_id = entry
                        .get("last_message_id")
                        .and_then(|v| {
                            v.as_str()
                                .map(str::to_string)
                                .or_else(|| v.as_u64().map(|n| n.to_string()))
                        })
                        .filter(|s| !s.is_empty() && s != "0");
                    let mention_count = entry
                        .get("mention_count")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0) as u32;
                    Some(ReadStateEntry {
                        channel_id,
                        last_message_id,
                        mention_count,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let guild_settings_arr = d
        .get("user_guild_settings")
        .and_then(|ugs| ugs.get("entries").and_then(|v| v.as_array()).or_else(|| ugs.as_array()));
    let mut muted_guilds: Vec<String> = Vec::new();
    let mut guild_settings: HashMap<String, GuildNotificationSettings> = HashMap::new();
    if let Some(arr) = guild_settings_arr {
        for entry in arr {
            let Some(gid) = entry
                .get("guild_id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let muted = entry.get("muted").and_then(|v| v.as_bool()).unwrap_or(false);
            let message_notifications = entry
                .get("message_notifications")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u8;
            let hide_muted_channels = entry
                .get("hide_muted_channels")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if muted {
                muted_guilds.push(gid.to_string());
            }
            guild_settings.insert(
                gid.to_string(),
                GuildNotificationSettings {
                    guild_id: gid.to_string(),
                    muted,
                    message_notifications,
                    hide_muted_channels,
                },
            );
        }
    }

    let mut notes: HashMap<String, String> = HashMap::new();
    if let Some(obj) = d.get("notes").and_then(|v| v.as_object()) {
        for (uid, val) in obj {
            if let Some(text) = val.as_str() {
                if !text.is_empty() {
                    notes.insert(uid.clone(), text.to_string());
                }
            }
        }
    }

    let mut voice_states: Vec<VoiceStateInfo> = Vec::new();
    if let Some(arr) = d.get("guilds").and_then(|v| v.as_array()) {
        for g in arr {
            let gid = g.get("id").and_then(|v| v.as_str());
            if let Some(vs_arr) = g.get("voice_states").and_then(|v| v.as_array()) {
                for vs in vs_arr {
                    if let Some(mut info) = discord::parse_voice_state(vs, gid) {
                        if info.user.is_none() {
                            info.user = user_lookup.get(&info.user_id).cloned();
                        }
                        if info.channel_id.is_some() {
                            voice_states.push(info);
                        }
                    }
                }
            }
        }
    }

    (
        ReadySnapshot {
            guilds,
            guild_folders,
            private_channels,
            relationships,
            presences,
            activities,
            read_states,
            muted_guilds,
            guild_settings,
            notes,
            voice_states,
        },
        user_lookup,
    )
}

async fn run_gateway_loop(
    app: AppHandle,
    token: String,
    gen: u64,
    generation: Arc<AtomicU64>,
    snapshot_store: Arc<Mutex<Option<ReadySnapshot>>>,
    session_id_store: Arc<Mutex<Option<String>>>,
    mut outbound_rx: UnboundedReceiver<String>,
) {
    let mut session_id: Option<String> = None;
    let mut resume_url: Option<String> = None;
    let mut last_seq: Option<u64> = None;
    let mut user_cache: HashMap<String, UserSummary> = HashMap::new();
    let mut backoff_secs: u64 = 1;

    while generation.load(Ordering::SeqCst) == gen {
        let state_label = if session_id.is_some() {
            "reconnecting"
        } else {
            "connecting"
        };
        emit_event(
            &app,
            gen,
            &generation,
            GatewayEvent::Status {
                state: state_label.to_string(),
                message: None,
            },
        );

        let target_url = resume_url
            .as_deref()
            .map(build_ws_url)
            .unwrap_or_else(|| GATEWAY_URL.to_string());

        let mut request = match target_url.into_client_request() {
            Ok(req) => req,
            Err(err) => {
                eprintln!("[discclient::gateway] invalid gateway URL: {err}");
                emit_event(
                    &app,
                    gen,
                    &generation,
                    GatewayEvent::Status {
                        state: "error".to_string(),
                        message: Some("Invalid Discord Gateway URL.".to_string()),
                    },
                );
                return;
            }
        };
        request
            .headers_mut()
            .insert("Origin", HeaderValue::from_static("https://discord.com"));
        request
            .headers_mut()
            .insert("User-Agent", HeaderValue::from_static(USER_AGENT));

        let ws_stream = match tokio_tungstenite::connect_async(request).await {
            Ok((stream, _)) => {
                eprintln!("[discclient::gateway] connected to Discord Gateway");
                stream
            }
            Err(err) => {
                eprintln!(
                    "[discclient::gateway] connect failed: {err}; retrying in {backoff_secs}s"
                );
                emit_event(
                    &app,
                    gen,
                    &generation,
                    GatewayEvent::Status {
                        state: "reconnecting".to_string(),
                        message: Some("Reconnecting to Discord…".to_string()),
                    },
                );
                tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                backoff_secs = (backoff_secs * 2).min(15);
                continue;
            }
        };

        let (mut write, mut read) = ws_stream.split();
        let mut heartbeat: Option<Interval> = None;
        let mut last_hb_sent: Option<Instant> = None;
        let mut should_stop = false;
        let mut zlib_decoder = ZlibStreamDecoder::new();

        while generation.load(Ordering::SeqCst) == gen {
            let incoming = tokio::select! {
                msg = read.next() => msg,
                outbound = outbound_rx.recv() => {
                    if let Some(payload) = outbound {
                        if write.send(WsMessage::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    continue;
                }
                _ = async {
                    if let Some(ref mut hb) = heartbeat {
                        hb.tick().await;
                    } else {
                        std::future::pending::<()>().await;
                    }
                } => {
                    let hb_msg = serde_json::json!({ "op": 1, "d": last_seq }).to_string();
                    last_hb_sent = Some(Instant::now());
                    if write.send(WsMessage::Text(hb_msg.into())).await.is_err() {
                        break;
                    }
                    continue;
                }
            };

            let Some(frame) = incoming else {
                break;
            };

            let frame = match frame {
                Ok(f) => f,
                Err(err) => {
                    eprintln!("[discclient::gateway] stream error: {err}");
                    break;
                }
            };

            let decoded_text: Option<String> = match frame {
                WsMessage::Text(text) => Some(text.to_string()),
                WsMessage::Binary(bin) => match zlib_decoder.push_chunk(&bin) {
                    Ok(opt) => opt,
                    Err(err) => {
                        eprintln!("[discclient::gateway] {err}; reconnecting");
                        break;
                    }
                },
                WsMessage::Ping(data) => {
                    let _ = write.send(WsMessage::Pong(data)).await;
                    None
                }
                WsMessage::Close(close_frame) => {
                    let code = close_frame.as_ref().map(|c| u16::from(c.code));
                    eprintln!("[discclient::gateway] closed with code {code:?}");
                    if matches!(code, Some(4003 | 4007 | 4009)) {
                        session_id = None;
                        resume_url = None;
                        last_seq = None;
                    }
                    if matches!(code, Some(4004 | 4010..=4014)) {
                        emit_event(
                            &app,
                            gen,
                            &generation,
                            GatewayEvent::Status {
                                state: "error".to_string(),
                                message: Some(
                                    "Gateway authentication failed. Try signing out and back in."
                                        .to_string(),
                                ),
                            },
                        );
                        should_stop = true;
                    }
                    break;
                }
                _ => None,
            };

            let Some(text) = decoded_text else {
                continue;
            };

            {
                {
                    let Ok(payload) = serde_json::from_str::<Value>(&text) else {
                        continue;
                    };

                    if let Some(seq) = payload.get("s").and_then(|v| v.as_u64()) {
                        last_seq = Some(seq);
                    }

                    let op = payload.get("op").and_then(|v| v.as_u64()).unwrap_or(999);
                    let d = payload.get("d").unwrap_or(&Value::Null);

                    match op {
                        10 => {
                            let hb_ms = d
                                .get("heartbeat_interval")
                                .and_then(|v| v.as_u64())
                                .unwrap_or(41_250)
                                .max(5_000);
                            let mut interval = tokio::time::interval(Duration::from_millis(hb_ms));
                            interval.reset();
                            heartbeat = Some(interval);

                            let auth_payload = match (&session_id, last_seq) {
                                (Some(sid), Some(seq)) => serde_json::json!({
                                    "op": 6,
                                    "d": {
                                        "token": token,
                                        "session_id": sid,
                                        "seq": seq,
                                    }
                                }),
                                _ => serde_json::json!({
                                    "op": 2,
                                    "d": {
                                        "token": token,
                                        "capabilities": 30717,
                                        "properties": client_properties_json(),
                                        "presence": {
                                            "status": "unknown",
                                            "since": 0,
                                            "activities": [],
                                            "afk": false,
                                        },
                                        "compress": false,
                                        "client_state": {
                                            "guild_versions": {}
                                        },
                                    }
                                }),
                            };

                            if write
                                .send(WsMessage::Text(auth_payload.to_string().into()))
                                .await
                                .is_err()
                            {
                                break;
                            }
                        }
                        1 => {
                            let hb_msg = serde_json::json!({ "op": 1, "d": last_seq }).to_string();
                            if write.send(WsMessage::Text(hb_msg.into())).await.is_err() {
                                break;
                            }
                        }
                        7 => {
                            eprintln!("[discclient::gateway] server requested reconnect");
                            let _ = write.close().await;
                            break;
                        }
                        9 => {
                            let resumable = d.as_bool().unwrap_or(false);
                            eprintln!(
                                "[discclient::gateway] invalid session (resumable={resumable})"
                            );
                            if !resumable {
                                session_id = None;
                                resume_url = None;
                                last_seq = None;
                            }
                            let _ = write.close().await;
                            tokio::time::sleep(Duration::from_secs(2)).await;
                            break;
                        }
                        11 => {
                            if let Some(sent_at) = last_hb_sent.take() {
                                let ms = sent_at.elapsed().as_millis() as u64;
                                emit_event(&app, gen, &generation, GatewayEvent::Ping { ms });
                            }
                        }
                        0 => {
                            let event_name =
                                payload.get("t").and_then(|v| v.as_str()).unwrap_or("");
                            match event_name {
                                "READY" => {
                                    backoff_secs = 1;
                                    session_id = d
                                        .get("session_id")
                                        .and_then(|v| v.as_str())
                                        .map(str::to_string);
                                    if let Ok(mut guard) = session_id_store.lock() {
                                        *guard = session_id.clone();
                                    }
                                    resume_url = d
                                        .get("resume_gateway_url")
                                        .and_then(|v| v.as_str())
                                        .map(str::to_string);

                                    let (snap, users) = parse_ready_snapshot(d);
                                    user_cache = users;
                                    eprintln!(
                                        "[discclient::gateway] READY (zlib-stream): {} guilds, {} folders, {} DMs, {} relationships",
                                        snap.guilds.len(),
                                        snap.guild_folders.len(),
                                        snap.private_channels.len(),
                                        snap.relationships.len()
                                    );
                                    if let Ok(mut guard) = snapshot_store.lock() {
                                        *guard = Some(snap.clone());
                                    }
                                    if let Some(uid) = d
                                        .get("user")
                                        .and_then(|u| u.get("id"))
                                        .and_then(|v| v.as_str())
                                    {
                                        let app_clone = app.clone();
                                        let uid_owned = uid.to_string();
                                        let snap_clone = snap.clone();
                                        std::thread::spawn(move || {
                                            use tauri::Manager;
                                            let _ = crate::storage::save_ready_cache(
                                                &app_clone,
                                                &uid_owned,
                                                &snap_clone,
                                            );
                                            let st = app_clone.state::<crate::AppState>();
                                            let _ = st.cache.upsert_snapshot_metadata(
                                                &snap_clone.guilds,
                                                &snap_clone.private_channels,
                                            );
                                        });
                                    }
                                    emit_event(&app, gen, &generation, GatewayEvent::Ready(snap));
                                    emit_event(
                                        &app,
                                        gen,
                                        &generation,
                                        GatewayEvent::Status {
                                            state: "connected".to_string(),
                                            message: None,
                                        },
                                    );
                                }
                                "USER_SETTINGS_PROTO_UPDATE" => {
                                    let proto_type = d
                                        .get("settings")
                                        .and_then(|s| s.get("type"))
                                        .and_then(|v| v.as_u64());
                                    if proto_type == Some(1) {
                                        if let Some(proto_b64) = d
                                            .get("settings")
                                            .and_then(|s| s.get("proto"))
                                            .and_then(|v| v.as_str())
                                        {
                                            let folders = decode_guild_folders_proto(proto_b64);
                                            if !folders.is_empty() {
                                                emit_event(
                                                    &app,
                                                    gen,
                                                    &generation,
                                                    GatewayEvent::GuildFoldersUpdate {
                                                        guild_folders: folders,
                                                    },
                                                );
                                            }
                                        }
                                    }
                                }
                                "RESUMED" => {
                                    backoff_secs = 1;
                                    emit_event(
                                        &app,
                                        gen,
                                        &generation,
                                        GatewayEvent::Status {
                                            state: "connected".to_string(),
                                            message: None,
                                        },
                                    );
                                }
                                "MESSAGE_CREATE" => {
                                    if let Some(message) = discord::parse_message(d) {
                                        {
                                            use tauri::Manager;
                                            let st = app.state::<crate::AppState>();
                                            let _ = st
                                                .cache
                                                .upsert_messages(std::slice::from_ref(&message));
                                        }
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::MessageCreate { message },
                                        );
                                    }
                                }
                                "MESSAGE_UPDATE" => {
                                    if let (Some(id), Some(channel_id)) = (
                                        d.get("id").and_then(|v| v.as_str()),
                                        d.get("channel_id").and_then(|v| v.as_str()),
                                    ) {
                                        let embeds = d.get("embeds").map(discord::parse_embeds);
                                        let components =
                                            d.get("components").map(discord::parse_components);
                                        let update = MessageUpdate {
                                            id: id.to_string(),
                                            channel_id: channel_id.to_string(),
                                            content: d
                                                .get("content")
                                                .and_then(|v| v.as_str())
                                                .map(str::to_string),
                                            edited_timestamp: d
                                                .get("edited_timestamp")
                                                .and_then(|v| v.as_str())
                                                .map(str::to_string),
                                            embeds,
                                            components,
                                        };
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::MessageUpdate { update },
                                        );
                                    }
                                }
                                "MESSAGE_DELETE" => {
                                    if let (Some(id), Some(channel_id)) = (
                                        d.get("id").and_then(|v| v.as_str()),
                                        d.get("channel_id").and_then(|v| v.as_str()),
                                    ) {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::MessageDelete {
                                                id: id.to_string(),
                                                channel_id: channel_id.to_string(),
                                                guild_id: d
                                                    .get("guild_id")
                                                    .and_then(|v| v.as_str())
                                                    .map(str::to_string),
                                            },
                                        );
                                    }
                                }
                                "CHANNEL_CREATE" => {
                                    let dm = discord::parse_dm_channel(d, &user_cache);
                                    let guild_channel = if dm.is_none() {
                                        discord::parse_guild_channel(d, None)
                                    } else {
                                        None
                                    };
                                    if dm.is_some() || guild_channel.is_some() {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::ChannelCreate { dm, guild_channel },
                                        );
                                    }
                                }
                                "CHANNEL_DELETE" => {
                                    if let Some(id) = d.get("id").and_then(|v| v.as_str()) {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::ChannelDelete {
                                                id: id.to_string(),
                                                guild_id: d
                                                    .get("guild_id")
                                                    .and_then(|v| v.as_str())
                                                    .map(str::to_string),
                                            },
                                        );
                                    }
                                }
                                "RELATIONSHIP_ADD" => {
                                    if let Some(relationship) =
                                        discord::parse_relationship(d, &user_cache)
                                    {
                                        user_cache.insert(
                                            relationship.user.id.clone(),
                                            relationship.user.clone(),
                                        );
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::RelationshipAdd { relationship },
                                        );
                                    }
                                }
                                "RELATIONSHIP_REMOVE" => {
                                    if let Some(id) = d.get("id").and_then(|v| v.as_str()) {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::RelationshipRemove { id: id.to_string() },
                                        );
                                    }
                                }
                                "MESSAGE_REACTION_ADD" | "MESSAGE_REACTION_REMOVE" => {
                                    let added = event_name == "MESSAGE_REACTION_ADD";
                                    if let (Some(channel_id), Some(message_id), Some(user_id), Some(emoji)) = (
                                        d.get("channel_id").and_then(|v| v.as_str()),
                                        d.get("message_id").and_then(|v| v.as_str()),
                                        d.get("user_id").and_then(|v| v.as_str()),
                                        d.get("emoji"),
                                    ) {
                                        let emoji_name = emoji
                                            .get("name")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .to_string();
                                        if !emoji_name.is_empty() {
                                            let emoji_id = emoji
                                                .get("id")
                                                .and_then(|v| v.as_str())
                                                .filter(|s| !s.is_empty())
                                                .map(str::to_string);
                                            let emoji_animated = emoji
                                                .get("animated")
                                                .and_then(|v| v.as_bool())
                                                .unwrap_or(false);
                                            emit_event(
                                                &app,
                                                gen,
                                                &generation,
                                                GatewayEvent::ReactionUpdate {
                                                    channel_id: channel_id.to_string(),
                                                    message_id: message_id.to_string(),
                                                    user_id: user_id.to_string(),
                                                    emoji_id,
                                                    emoji_name,
                                                    emoji_animated,
                                                    added,
                                                },
                                            );
                                        }
                                    }
                                }
                                "PRESENCE_UPDATE" => {
                                    if let (Some(user_id), Some(status)) = (
                                        d.get("user")
                                            .and_then(|u| u.get("id"))
                                            .and_then(|v| v.as_str()),
                                        d.get("status").and_then(|v| v.as_str()),
                                    ) {
                                        let activities = parse_activities(d.get("activities"));
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::PresenceUpdate {
                                                user_id: user_id.to_string(),
                                                status: status.to_string(),
                                                activities,
                                            },
                                        );
                                    }
                                }
                                "TYPING_START" => {
                                    if let (Some(channel_id), Some(user_id)) = (
                                        d.get("channel_id").and_then(|v| v.as_str()),
                                        d.get("user_id").and_then(|v| v.as_str()),
                                    ) {
                                        let timestamp = d
                                            .get("timestamp")
                                            .and_then(|v| v.as_u64())
                                            .unwrap_or(0);
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::TypingStart {
                                                channel_id: channel_id.to_string(),
                                                user_id: user_id.to_string(),
                                                timestamp,
                                            },
                                        );
                                    }
                                }
                                "MESSAGE_ACK" => {
                                    if let (Some(channel_id), Some(message_id)) = (
                                        d.get("channel_id").and_then(|v| v.as_str()),
                                        d.get("message_id").and_then(|v| v.as_str()),
                                    ) {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::MessageAck {
                                                channel_id: channel_id.to_string(),
                                                message_id: message_id.to_string(),
                                            },
                                        );
                                    }
                                }
                                "USER_GUILD_SETTINGS_UPDATE" => {
                                    if let Some(guild_id) =
                                        d.get("guild_id").and_then(|v| v.as_str())
                                    {
                                        let muted = d
                                            .get("muted")
                                            .and_then(|v| v.as_bool())
                                            .unwrap_or(false);
                                        let message_notifications = d
                                            .get("message_notifications")
                                            .and_then(|v| v.as_u64())
                                            .unwrap_or(0) as u8;
                                        let hide_muted_channels = d
                                            .get("hide_muted_channels")
                                            .and_then(|v| v.as_bool())
                                            .unwrap_or(false);
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::GuildMutedUpdate {
                                                guild_id: guild_id.to_string(),
                                                muted,
                                            },
                                        );
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::GuildSettingsUpdate {
                                                settings: GuildNotificationSettings {
                                                    guild_id: guild_id.to_string(),
                                                    muted,
                                                    message_notifications,
                                                    hide_muted_channels,
                                                },
                                            },
                                        );
                                    }
                                }
                                "GUILD_DELETE" => {
                                    if let Some(id) = d.get("id").and_then(|v| v.as_str()) {
                                        if d.get("unavailable").and_then(|v| v.as_bool())
                                            != Some(true)
                                        {
                                            emit_event(
                                                &app,
                                                gen,
                                                &generation,
                                                GatewayEvent::GuildDelete {
                                                    id: id.to_string(),
                                                },
                                            );
                                        }
                                    }
                                }
                                "USER_NOTE_UPDATE" => {
                                    if let Some(uid) = d.get("id").and_then(|v| v.as_str()) {
                                        let note = d
                                            .get("note")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .to_string();
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::NoteUpdate {
                                                user_id: uid.to_string(),
                                                note,
                                            },
                                        );
                                    }
                                }
                                "READY_SUPPLEMENTAL" => {
                                    // Discord Gateway v9/v10 user clients deliver active guild voice_states
                                    // in READY_SUPPLEMENTAL rather than READY!
                                    let mut added_vs: Vec<VoiceStateInfo> = Vec::new();
                                    if let Some(guilds_arr) =
                                        d.get("guilds").and_then(|v| v.as_array())
                                    {
                                        for g in guilds_arr {
                                            let gid = g.get("id").and_then(|v| v.as_str());
                                            if let Some(vs_arr) =
                                                g.get("voice_states").and_then(|v| v.as_array())
                                            {
                                                for vs in vs_arr {
                                                    if let Some(mut info) =
                                                        discord::parse_voice_state(vs, gid)
                                                    {
                                                        if let Some(ref u) = info.user {
                                                            user_cache
                                                                .insert(u.id.clone(), u.clone());
                                                        } else {
                                                            info.user = user_cache
                                                                .get(&info.user_id)
                                                                .cloned();
                                                        }
                                                        if info.channel_id.is_some() {
                                                            added_vs.push(info);
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    eprintln!(
                                        "[discclient::gateway] READY_SUPPLEMENTAL: {} active voice states",
                                        added_vs.len()
                                    );
                                    if !added_vs.is_empty() {
                                        if let Ok(mut snap_guard) = snapshot_store.lock() {
                                            if let Some(ref mut snap) = *snap_guard {
                                                for vs in &added_vs {
                                                    snap.voice_states
                                                        .retain(|x| x.user_id != vs.user_id);
                                                    snap.voice_states.push(vs.clone());
                                                }
                                            }
                                        }
                                        for vs in added_vs {
                                            emit_event(
                                                &app,
                                                gen,
                                                &generation,
                                                GatewayEvent::VoiceStateUpdate { voice_state: vs },
                                            );
                                        }
                                    }
                                }
                                "VOICE_STATE_UPDATE" => {
                                    if let Some(mut vs) = discord::parse_voice_state(d, None) {
                                        if let Some(ref u) = vs.user {
                                            user_cache.insert(u.id.clone(), u.clone());
                                        } else {
                                            vs.user = user_cache.get(&vs.user_id).cloned();
                                        }
                                        {
                                            use tauri::Manager;
                                            let vm = app.state::<crate::voice::VoiceManager>();
                                            vm.on_voice_state_update(app.clone(), &vs);
                                        }
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::VoiceStateUpdate { voice_state: vs },
                                        );
                                    }
                                }
                                "VOICE_SERVER_UPDATE" => {
                                    if let Some(token) = d.get("token").and_then(|v| v.as_str()) {
                                        let guild_id = d
                                            .get("guild_id")
                                            .and_then(|v| v.as_str())
                                            .map(str::to_string);
                                        let channel_id = d
                                            .get("channel_id")
                                            .and_then(|v| v.as_str())
                                            .map(str::to_string);
                                        let endpoint = d
                                            .get("endpoint")
                                            .and_then(|v| v.as_str())
                                            .filter(|s| !s.is_empty())
                                            .map(str::to_string);
                                        {
                                            use tauri::Manager;
                                            let vm = app.state::<crate::voice::VoiceManager>();
                                            vm.on_voice_server_update(
                                                app.clone(),
                                                guild_id.clone(),
                                                channel_id.clone(),
                                                token.to_string(),
                                                endpoint.clone(),
                                            );
                                        }
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::VoiceServerUpdate {
                                                token: token.to_string(),
                                                guild_id,
                                                channel_id,
                                                endpoint,
                                            },
                                        );
                                    }
                                }
                                "CALL_CREATE" | "CALL_UPDATE" => {
                                    if let Some(channel_id) =
                                        d.get("channel_id").and_then(|v| v.as_str())
                                    {
                                        let ringing: Vec<String> = d
                                            .get("ringing")
                                            .and_then(|v| v.as_array())
                                            .map(|arr| {
                                                arr.iter()
                                                    .filter_map(|v| v.as_str().map(str::to_string))
                                                    .collect()
                                            })
                                            .unwrap_or_default();
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::CallCreate {
                                                channel_id: channel_id.to_string(),
                                                ringing,
                                            },
                                        );
                                    }
                                }
                                "CALL_DELETE" => {
                                    if let Some(channel_id) =
                                        d.get("channel_id").and_then(|v| v.as_str())
                                    {
                                        emit_event(
                                            &app,
                                            gen,
                                            &generation,
                                            GatewayEvent::CallDelete {
                                                channel_id: channel_id.to_string(),
                                            },
                                        );
                                    }
                                }
                                _ => {}
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        if should_stop || generation.load(Ordering::SeqCst) != gen {
            break;
        }

        tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
        backoff_secs = (backoff_secs * 2).min(15);
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_guild_folders_proto, ZlibStreamDecoder};
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use flate2::{Compress, Compression, FlushCompress};

    #[test]
    fn decompresses_zlib_stream_frames() {
        let mut comp = Compress::new(Compression::default(), true);
        let mut dec = ZlibStreamDecoder::new();

        for msg in [
            r#"{"op":10,"d":{"heartbeat_interval":41250}}"#,
            r#"{"op":0,"t":"READY","d":{"guilds":[]}}"#,
        ] {
            let mut compressed = Vec::with_capacity(msg.len() + 32);
            comp.compress_vec(msg.as_bytes(), &mut compressed, FlushCompress::Sync)
                .unwrap();
            // Feed in two partial chunks to test multi-frame buffering before suffix.
            let mid = compressed.len() / 2;
            assert_eq!(dec.push_chunk(&compressed[..mid]).unwrap(), None);
            let out = dec.push_chunk(&compressed[mid..]).unwrap().unwrap();
            assert_eq!(out, msg);
        }
    }

    fn write_varint(out: &mut Vec<u8>, mut val: u64) {
        loop {
            let mut byte = (val & 0x7f) as u8;
            val >>= 7;
            if val != 0 {
                byte |= 0x80;
            }
            out.push(byte);
            if val == 0 {
                break;
            }
        }
    }

    fn wrap_ld(field: u64, payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        write_varint(&mut out, (field << 3) | 2);
        write_varint(&mut out, payload.len() as u64);
        out.extend_from_slice(payload);
        out
    }

    #[test]
    fn decodes_preloaded_user_settings_guild_folders_proto() {
        // Build GuildFolder { guild_ids: [1001, 1002], id: 77, name: "Work", color: 0x5865F2 }
        let mut packed_ids = Vec::new();
        packed_ids.extend_from_slice(&1001u64.to_le_bytes());
        packed_ids.extend_from_slice(&1002u64.to_le_bytes());

        let mut id_wrapper = Vec::new();
        write_varint(&mut id_wrapper, (1 << 3) | 0);
        write_varint(&mut id_wrapper, 77);

        let name_wrapper = wrap_ld(1, b"Work");

        let mut color_wrapper = Vec::new();
        write_varint(&mut color_wrapper, (1 << 3) | 0);
        write_varint(&mut color_wrapper, 0x5865F2);

        let mut folder_msg = Vec::new();
        folder_msg.extend(wrap_ld(1, &packed_ids));
        folder_msg.extend(wrap_ld(2, &id_wrapper));
        folder_msg.extend(wrap_ld(3, &name_wrapper));
        folder_msg.extend(wrap_ld(4, &color_wrapper));

        let guild_folders_msg = wrap_ld(1, &folder_msg);
        let root_msg = wrap_ld(14, &guild_folders_msg);

        let decoded = decode_guild_folders_proto(&STANDARD.encode(&root_msg));
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].id.as_deref(), Some("77"));
        assert_eq!(decoded[0].name.as_deref(), Some("Work"));
        assert_eq!(decoded[0].color, Some(0x5865F2));
        assert_eq!(decoded[0].guild_ids, vec!["1001", "1002"]);
    }
}
