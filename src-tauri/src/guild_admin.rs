use crate::discord;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminRole {
    pub id: String,
    pub name: String,
    pub color: u32,
    pub hoist: bool,
    pub mentionable: bool,
    pub position: i32,
    pub permissions: String,
    pub managed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildBanEntry {
    pub user_id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub avatar_url: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: String,
    pub action_type: u32,
    pub user_id: Option<String>,
    pub user_name: Option<String>,
    pub target_id: Option<String>,
    pub reason: Option<String>,
    pub changes_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildInviteEntry {
    pub code: String,
    pub channel_id: String,
    pub channel_name: String,
    pub inviter_name: Option<String>,
    pub uses: u32,
    pub max_uses: u32,
    pub max_age: u32,
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RolePositionInput {
    pub id: String,
    pub position: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelPositionInput {
    pub id: String,
    pub position: i32,
    pub parent_id: Option<String>,
}

pub fn build_voice_mod_payload(
    move_to_channel: Option<Option<&str>>,
    mute: Option<bool>,
    deaf: Option<bool>,
) -> Value {
    let mut map = serde_json::Map::new();
    if let Some(ch_opt) = move_to_channel {
        match ch_opt {
            Some(cid) => {
                map.insert("channel_id".to_string(), json!(cid));
            }
            None => {
                map.insert("channel_id".to_string(), Value::Null);
            }
        }
    }
    if let Some(m) = mute {
        map.insert("mute".to_string(), json!(m));
    }
    if let Some(d) = deaf {
        map.insert("deaf".to_string(), json!(d));
    }
    Value::Object(map)
}

pub fn build_timeout_payload(duration_secs: Option<u64>) -> Value {
    match duration_secs {
        Some(secs) if secs > 0 => {
            let until = std::time::SystemTime::now()
                .checked_add(std::time::Duration::from_secs(secs))
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| unix_secs_to_iso8601(d.as_secs()))
                .unwrap_or_else(|| "2099-01-01T00:00:00.000Z".to_string());
            json!({ "communication_disabled_until": until })
        }
        _ => json!({ "communication_disabled_until": Value::Null }),
    }
}

fn unix_secs_to_iso8601(secs: u64) -> String {
    // Civil date conversion (Howard Hinnant's algorithm) — zero chrono dependency!
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let ss = rem % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}.000Z")
}

// --- Server Creation, Join & Deletion ---

pub async fn create_guild(
    client: &reqwest::Client,
    token: &str,
    name: &str,
    icon_data_uri: Option<&str>,
    template: Option<&str>,
) -> Result<Value, String> {
    let trimmed = name.trim();
    if trimmed.len() < 2 {
        return Err("Server name must be at least 2 characters.".to_string());
    }
    let mut payload = json!({ "name": trimmed });
    if let Some(icon) = icon_data_uri.filter(|s| !s.is_empty()) {
        payload["icon"] = json!(icon);
    }
    let starter_channels = match template.unwrap_or("blank") {
        "gaming" => Some(json!([
            { "name": "general", "type": 0 },
            { "name": "clips-and-highlights", "type": 0 },
            { "name": "Lobby", "type": 2 },
            { "name": "Squad Voice", "type": 2 }
        ])),
        "study" => Some(json!([
            { "name": "notes", "type": 0 },
            { "name": "resources", "type": 0 },
            { "name": "Study Room", "type": 2 }
        ])),
        "friends" => Some(json!([
            { "name": "hangout", "type": 0 },
            { "name": "memes", "type": 0 },
            { "name": "Lounge", "type": 2 }
        ])),
        _ => None,
    };
    if let Some(chs) = starter_channels {
        payload["channels"] = chs;
    }
    discord::api_request_json(client, token, Method::POST, "/guilds", Some(payload)).await
}

pub async fn join_invite(
    client: &reqwest::Client,
    token: &str,
    raw_code: &str,
) -> Result<Value, String> {
    let code = raw_code
        .trim()
        .rsplit('/')
        .next()
        .unwrap_or("")
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim();
    if code.is_empty() {
        return Err("Please enter a valid invite link or code.".to_string());
    }
    discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/invites/{code}"),
        Some(json!({})),
    )
    .await
}

pub async fn delete_guild(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}"),
        None,
    )
    .await?;
    Ok(())
}

// --- Voice Moderation (Move, Disconnect, Server Mute, Server Deafen) ---

pub async fn modify_guild_member_voice(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
    move_to_channel: Option<Option<&str>>,
    mute: Option<bool>,
    deaf: Option<bool>,
) -> Result<(), String> {
    let payload = build_voice_mod_payload(move_to_channel, mute, deaf);
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/members/{user_id}"),
        Some(payload),
    )
    .await?;
    Ok(())
}

// --- Server Settings Overview ---

#[allow(clippy::too_many_arguments)]
pub async fn update_guild_overview(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    name: Option<&str>,
    description: Option<&str>,
    icon_data_uri: Option<&str>,
    banner_data_uri: Option<&str>,
    afk_channel_id: Option<Option<&str>>,
    afk_timeout: Option<u32>,
    verification_level: Option<u8>,
) -> Result<Value, String> {
    let mut map = serde_json::Map::new();
    if let Some(v) = name.filter(|s| !s.trim().is_empty()) {
        map.insert("name".to_string(), json!(v.trim()));
    }
    if let Some(v) = description {
        map.insert("description".to_string(), json!(v));
    }
    if let Some(v) = icon_data_uri {
        map.insert("icon".to_string(), json!(v));
    }
    if let Some(v) = banner_data_uri {
        map.insert("banner".to_string(), json!(v));
    }
    if let Some(afk) = afk_channel_id {
        map.insert(
            "afk_channel_id".to_string(),
            afk.map(|s| json!(s)).unwrap_or(Value::Null),
        );
    }
    if let Some(t) = afk_timeout {
        map.insert("afk_timeout".to_string(), json!(t));
    }
    if let Some(vl) = verification_level {
        map.insert("verification_level".to_string(), json!(vl));
    }
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}"),
        Some(Value::Object(map)),
    )
    .await
}

// --- Roles CRUD & Drag-and-Drop Hierarchy ---

pub async fn get_guild_roles(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<Vec<AdminRole>, String> {
    let val = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/roles"),
        None,
    )
    .await?;
    let mut roles: Vec<AdminRole> = val
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    Some(AdminRole {
                        id: r.get("id")?.as_str()?.to_string(),
                        name: r.get("name")?.as_str()?.to_string(),
                        color: r.get("color").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        hoist: r.get("hoist").and_then(|v| v.as_bool()).unwrap_or(false),
                        mentionable: r
                            .get("mentionable")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                        position: r.get("position").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
                        permissions: r
                            .get("permissions")
                            .and_then(|v| v.as_str())
                            .unwrap_or("0")
                            .to_string(),
                        managed: r.get("managed").and_then(|v| v.as_bool()).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    roles.sort_by(|a, b| b.position.cmp(&a.position));
    Ok(roles)
}

pub async fn create_guild_role(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    name: &str,
    color: u32,
    hoist: bool,
    mentionable: bool,
    permissions: &str,
) -> Result<AdminRole, String> {
    let payload = json!({
        "name": name.trim(),
        "color": color,
        "hoist": hoist,
        "mentionable": mentionable,
        "permissions": permissions,
    });
    let r = discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/guilds/{guild_id}/roles"),
        Some(payload),
    )
    .await?;
    Ok(AdminRole {
        id: r.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string(),
        name: r
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or(name)
            .to_string(),
        color: r.get("color").and_then(|v| v.as_u64()).unwrap_or(color as u64) as u32,
        hoist: r.get("hoist").and_then(|v| v.as_bool()).unwrap_or(hoist),
        mentionable: r
            .get("mentionable")
            .and_then(|v| v.as_bool())
            .unwrap_or(mentionable),
        position: r.get("position").and_then(|v| v.as_i64()).unwrap_or(1) as i32,
        permissions: r
            .get("permissions")
            .and_then(|v| v.as_str())
            .unwrap_or(permissions)
            .to_string(),
        managed: false,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn update_guild_role(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    role_id: &str,
    name: &str,
    color: u32,
    hoist: bool,
    mentionable: bool,
    permissions: &str,
) -> Result<(), String> {
    let payload = json!({
        "name": name.trim(),
        "color": color,
        "hoist": hoist,
        "mentionable": mentionable,
        "permissions": permissions,
    });
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/roles/{role_id}"),
        Some(payload),
    )
    .await?;
    Ok(())
}

pub async fn delete_guild_role(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    role_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}/roles/{role_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn reorder_guild_roles(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    positions: &[RolePositionInput],
) -> Result<(), String> {
    let payload: Vec<Value> = positions
        .iter()
        .map(|p| json!({ "id": p.id, "position": p.position }))
        .collect();
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/roles"),
        Some(Value::Array(payload)),
    )
    .await?;
    Ok(())
}

// --- Channels & Categories CRUD, Overwrites & Reordering ---

#[allow(clippy::too_many_arguments)]
pub async fn create_guild_channel(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    name: &str,
    kind: u8,
    parent_id: Option<&str>,
    topic: Option<&str>,
    nsfw: bool,
    rate_limit_per_user: Option<u32>,
    bitrate: Option<u32>,
    user_limit: Option<u32>,
) -> Result<Value, String> {
    let mut map = serde_json::Map::new();
    map.insert("name".to_string(), json!(name.trim()));
    map.insert("type".to_string(), json!(kind));
    if let Some(pid) = parent_id.filter(|s| !s.is_empty()) {
        map.insert("parent_id".to_string(), json!(pid));
    }
    if let Some(t) = topic.filter(|s| !s.trim().is_empty()) {
        map.insert("topic".to_string(), json!(t.trim()));
    }
    if nsfw {
        map.insert("nsfw".to_string(), json!(true));
    }
    if let Some(rl) = rate_limit_per_user {
        map.insert("rate_limit_per_user".to_string(), json!(rl));
    }
    if let Some(br) = bitrate {
        map.insert("bitrate".to_string(), json!(br));
    }
    if let Some(ul) = user_limit {
        map.insert("user_limit".to_string(), json!(ul));
    }
    discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/guilds/{guild_id}/channels"),
        Some(Value::Object(map)),
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_guild_channel(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    name: Option<&str>,
    topic: Option<&str>,
    nsfw: Option<bool>,
    rate_limit_per_user: Option<u32>,
    bitrate: Option<u32>,
    user_limit: Option<u32>,
) -> Result<Value, String> {
    let mut map = serde_json::Map::new();
    if let Some(n) = name.filter(|s| !s.trim().is_empty()) {
        map.insert("name".to_string(), json!(n.trim()));
    }
    if let Some(t) = topic {
        map.insert("topic".to_string(), json!(t));
    }
    if let Some(v) = nsfw {
        map.insert("nsfw".to_string(), json!(v));
    }
    if let Some(rl) = rate_limit_per_user {
        map.insert("rate_limit_per_user".to_string(), json!(rl));
    }
    if let Some(br) = bitrate {
        map.insert("bitrate".to_string(), json!(br));
    }
    if let Some(ul) = user_limit {
        map.insert("user_limit".to_string(), json!(ul));
    }
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/channels/{channel_id}"),
        Some(Value::Object(map)),
    )
    .await
}

pub async fn delete_guild_channel(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/channels/{channel_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn set_channel_overwrite(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    target_id: &str,
    target_type: u8,
    allow: &str,
    deny: &str,
) -> Result<(), String> {
    let payload = json!({
        "type": target_type,
        "allow": allow,
        "deny": deny,
    });
    discord::api_request_json(
        client,
        token,
        Method::PUT,
        &format!("/channels/{channel_id}/permissions/{target_id}"),
        Some(payload),
    )
    .await?;
    Ok(())
}

pub async fn delete_channel_overwrite(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    target_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/channels/{channel_id}/permissions/{target_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn reorder_guild_channels(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    items: &[ChannelPositionInput],
) -> Result<(), String> {
    let payload: Vec<Value> = items
        .iter()
        .map(|c| {
            let mut m = serde_json::Map::new();
            m.insert("id".to_string(), json!(c.id));
            m.insert("position".to_string(), json!(c.position));
            if let Some(ref p) = c.parent_id {
                m.insert("parent_id".to_string(), json!(p));
            }
            Value::Object(m)
        })
        .collect();
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/channels"),
        Some(Value::Array(payload)),
    )
    .await?;
    Ok(())
}

// --- Member Moderation (Kick, Ban, Timeout, Roles, Nickname) ---

pub async fn kick_guild_member(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}/members/{user_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn ban_guild_member(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
    delete_message_seconds: u32,
) -> Result<(), String> {
    let payload = json!({
        "delete_message_seconds": delete_message_seconds.min(604_800),
    });
    discord::api_request_json(
        client,
        token,
        Method::PUT,
        &format!("/guilds/{guild_id}/bans/{user_id}"),
        Some(payload),
    )
    .await?;
    Ok(())
}

pub async fn timeout_guild_member(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
    duration_secs: Option<u64>,
) -> Result<(), String> {
    let payload = build_timeout_payload(duration_secs);
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/members/{user_id}"),
        Some(payload),
    )
    .await?;
    Ok(())
}

pub async fn set_member_roles(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
    role_ids: &[String],
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/members/{user_id}"),
        Some(json!({ "roles": role_ids })),
    )
    .await?;
    Ok(())
}

pub async fn set_member_nickname(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
    nick: Option<&str>,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/members/{user_id}"),
        Some(json!({ "nick": nick.filter(|s| !s.trim().is_empty()) })),
    )
    .await?;
    Ok(())
}

// --- Bans, Audit Log, Invites & Emoji/Sticker Management ---

pub async fn get_guild_bans(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<Vec<GuildBanEntry>, String> {
    let val = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/bans?limit=200"),
        None,
    )
    .await?;
    let out = val
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|b| {
                    let u = b.get("user")?;
                    let uid = u.get("id")?.as_str()?.to_string();
                    let uname = u.get("username")?.as_str()?.to_string();
                    let disc = u
                        .get("discriminator")
                        .and_then(|v| v.as_str())
                        .unwrap_or("0");
                    let avatar = u.get("avatar").and_then(|v| v.as_str());
                    Some(GuildBanEntry {
                        avatar_url: crate::auth::build_avatar_url(&uid, disc, avatar),
                        user_id: uid,
                        username: uname,
                        global_name: u
                            .get("global_name")
                            .and_then(|v| v.as_str())
                            .map(String::from),
                        reason: b.get("reason").and_then(|v| v.as_str()).map(String::from),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(out)
}

pub async fn unban_guild_member(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    user_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}/bans/{user_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn get_guild_audit_logs(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    action_type: Option<u32>,
    user_id: Option<&str>,
) -> Result<Vec<AuditLogEntry>, String> {
    let mut query = vec!["limit=50".to_string()];
    if let Some(at) = action_type {
        query.push(format!("action_type={at}"));
    }
    if let Some(uid) = user_id.filter(|s| !s.trim().is_empty()) {
        query.push(format!("user_id={}", uid.trim()));
    }
    let val = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/audit-logs?{}", query.join("&")),
        None,
    )
    .await?;

    let mut user_names = std::collections::HashMap::new();
    if let Some(users) = val.get("users").and_then(|v| v.as_array()) {
        for u in users {
            if let (Some(id), Some(name)) = (
                u.get("id").and_then(|v| v.as_str()),
                u.get("username").and_then(|v| v.as_str()),
            ) {
                user_names.insert(id.to_string(), name.to_string());
            }
        }
    }

    let entries = val
        .get("audit_log_entries")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    let id = e.get("id")?.as_str()?.to_string();
                    let action_type = e.get("action_type")?.as_u64()? as u32;
                    let uid = e.get("user_id").and_then(|v| v.as_str()).map(String::from);
                    let uname = uid.as_ref().and_then(|k| user_names.get(k)).cloned();
                    let target_id = e
                        .get("target_id")
                        .and_then(|v| v.as_str())
                        .map(String::from);
                    let reason = e.get("reason").and_then(|v| v.as_str()).map(String::from);
                    let changes_summary = e
                        .get("changes")
                        .and_then(|v| v.as_array())
                        .map(|chs| {
                            chs.iter()
                                .filter_map(|c| c.get("key").and_then(|k| k.as_str()))
                                .take(4)
                                .collect::<Vec<_>>()
                                .join(", ")
                        })
                        .unwrap_or_default();
                    Some(AuditLogEntry {
                        id,
                        action_type,
                        user_id: uid,
                        user_name: uname,
                        target_id,
                        reason,
                        changes_summary,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(entries)
}

pub async fn get_guild_invites(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<Vec<GuildInviteEntry>, String> {
    let val = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/invites"),
        None,
    )
    .await?;
    let invites = val
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|inv| {
                    Some(GuildInviteEntry {
                        code: inv.get("code")?.as_str()?.to_string(),
                        channel_id: inv
                            .get("channel")
                            .and_then(|c| c.get("id"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        channel_name: inv
                            .get("channel")
                            .and_then(|c| c.get("name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("channel")
                            .to_string(),
                        inviter_name: inv
                            .get("inviter")
                            .and_then(|u| u.get("username"))
                            .and_then(|v| v.as_str())
                            .map(String::from),
                        uses: inv.get("uses").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        max_uses: inv.get("max_uses").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        max_age: inv.get("max_age").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                        expires_at: inv
                            .get("expires_at")
                            .and_then(|v| v.as_str())
                            .map(String::from),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(invites)
}

pub async fn create_custom_invite(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    max_age: u32,
    max_uses: u32,
) -> Result<String, String> {
    let val = discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/invites"),
        Some(json!({ "max_age": max_age, "max_uses": max_uses })),
    )
    .await?;
    let code = val
        .get("code")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Discord did not return an invite code.".to_string())?;
    Ok(format!("https://discord.gg/{code}"))
}

pub async fn revoke_invite(
    client: &reqwest::Client,
    token: &str,
    code: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/invites/{code}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn create_guild_emoji(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    name: &str,
    image_data_uri: &str,
) -> Result<Value, String> {
    discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/guilds/{guild_id}/emojis"),
        Some(json!({ "name": name.trim(), "image": image_data_uri })),
    )
    .await
}

pub async fn rename_guild_emoji(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    emoji_id: &str,
    name: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/emojis/{emoji_id}"),
        Some(json!({ "name": name.trim() })),
    )
    .await?;
    Ok(())
}

pub async fn delete_guild_emoji(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    emoji_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}/emojis/{emoji_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn delete_guild_sticker(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    sticker_id: &str,
) -> Result<(), String> {
    discord::api_request_json(
        client,
        token,
        Method::DELETE,
        &format!("/guilds/{guild_id}/stickers/{sticker_id}"),
        None,
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_voice_moderation_and_timeout_payloads_accurately() {
        // Disconnect must explicitly serialize `"channel_id": null`
        let disconnect = build_voice_mod_payload(Some(None), None, None);
        assert_eq!(disconnect.get("channel_id"), Some(&Value::Null));
        assert!(disconnect.get("mute").is_none());

        // Move + server mute + server deafen
        let move_and_mute = build_voice_mod_payload(Some(Some("998877")), Some(true), Some(false));
        assert_eq!(move_and_mute["channel_id"], "998877");
        assert_eq!(move_and_mute["mute"], true);
        assert_eq!(move_and_mute["deaf"], false);

        // Timeout payload produces valid ISO-8601 UTC timestamp, and None clears it
        let to = build_timeout_payload(Some(300));
        let ts = to["communication_disabled_until"].as_str().unwrap();
        assert!(ts.ends_with(".000Z") && ts.contains('T'));
        let clear = build_timeout_payload(None);
        assert_eq!(clear["communication_disabled_until"], Value::Null);
    }
}
