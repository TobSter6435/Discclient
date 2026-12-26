use crate::auth::{build_avatar_url, normalize_token, super_properties_header};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, AUTHORIZATION, ORIGIN, REFERER};
use reqwest::multipart::{Form, Part};
use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

const API_BASE: &str = "https://discord.com/api/v9";
const DISCORD_ORIGIN: &str = "https://discord.com";
const DISCORD_REFERER: &str = "https://discord.com/channels/@me";
const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
const PERM_ADMINISTRATOR: u64 = 1 << 3;
const PERM_VIEW_CHANNEL: u64 = 1 << 10;

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserSummary {
    pub id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub discriminator: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserBadge {
    pub id: String,
    pub description: String,
    pub icon_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MutualGuild {
    pub id: String,
    pub nick: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountDetails {
    pub id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub discriminator: String,
    pub avatar_url: String,
    pub banner_url: Option<String>,
    pub accent_color: Option<u32>,
    pub bio: Option<String>,
    pub pronouns: Option<String>,
    pub email: Option<String>,
    pub phone: Option<String>,
    pub verified: bool,
    pub mfa_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthSessionInfo {
    pub id_hash: String,
    pub os: String,
    pub platform: String,
    pub location: String,
    pub approx_last_used_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserConnection {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub verified: bool,
    pub visibility: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserProfile {
    pub user: UserSummary,
    pub banner_url: Option<String>,
    pub accent_color: Option<u32>,
    pub bio: Option<String>,
    pub pronouns: Option<String>,
    pub badges: Vec<UserBadge>,
    pub mutual_friends_count: Option<u32>,
    pub mutual_guilds: Vec<MutualGuild>,
    pub premium_since: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomEmoji {
    pub id: String,
    pub name: String,
    pub animated: bool,
    pub guild_id: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PermissionOverwrite {
    pub id: String,
    /// 0 = role, 1 = member
    pub kind: u8,
    pub allow: String,
    pub deny: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildRole {
    pub id: String,
    pub name: String,
    pub color: u32,
    pub position: i64,
    pub mentionable: bool,
    #[serde(default)]
    pub permissions: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildSticker {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub tags: Option<String>,
    /// 1 = PNG, 2 = APNG, 3 = LOTTIE, 4 = GIF
    pub format_type: u8,
    pub guild_id: Option<String>,
    pub pack_id: Option<String>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceStateInfo {
    pub guild_id: Option<String>,
    pub channel_id: Option<String>,
    pub user_id: String,
    pub session_id: String,
    #[serde(default)]
    pub deaf: bool,
    #[serde(default)]
    pub mute: bool,
    #[serde(default)]
    pub self_deaf: bool,
    #[serde(default)]
    pub self_mute: bool,
    #[serde(default)]
    pub self_stream: bool,
    #[serde(default)]
    pub self_video: bool,
    #[serde(default)]
    pub suppress: bool,
    #[serde(default)]
    pub user: Option<UserSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildSoundboardSound {
    pub sound_id: String,
    pub name: String,
    pub volume: f32,
    pub emoji_id: Option<String>,
    pub emoji_name: Option<String>,
    pub guild_id: Option<String>,
    pub available: bool,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StickerPack {
    pub id: String,
    pub name: String,
    pub stickers: Vec<GuildSticker>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildSummary {
    pub id: String,
    pub name: String,
    pub icon_url: Option<String>,
    #[serde(default)]
    pub owner_id: Option<String>,
    #[serde(default)]
    pub my_role_ids: Vec<String>,
    #[serde(default)]
    pub everyone_permissions: Option<String>,
    pub channels: Vec<ChannelSummary>,
    #[serde(default)]
    pub emojis: Vec<CustomEmoji>,
    #[serde(default)]
    pub roles: Vec<GuildRole>,
    #[serde(default)]
    pub stickers: Vec<GuildSticker>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildFolder {
    pub id: Option<String>,
    pub name: Option<String>,
    pub color: Option<u32>,
    pub guild_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelSummary {
    pub id: String,
    pub guild_id: Option<String>,
    pub name: String,
    /// Discord channel type: 0 = guild text, 4 = category, 5 = announcement
    pub kind: u8,
    pub parent_id: Option<String>,
    pub position: i64,
    pub topic: Option<String>,
    #[serde(default = "default_true")]
    pub can_view: bool,
    #[serde(default)]
    pub last_message_id: Option<String>,
    #[serde(default)]
    pub permission_overwrites: Vec<PermissionOverwrite>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmChannel {
    pub id: String,
    /// 1 = DM, 3 = Group DM
    pub kind: u8,
    pub name: Option<String>,
    pub icon_url: Option<String>,
    pub recipients: Vec<UserSummary>,
    pub last_message_id: Option<String>,
    #[serde(default)]
    pub is_message_request: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuildNotificationSettings {
    pub guild_id: String,
    pub muted: bool,
    /// 0 = All Messages, 1 = Only @mentions, 2 = Nothing
    pub message_notifications: u8,
    pub hide_muted_channels: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Relationship {
    pub id: String,
    /// 1 = Friend, 2 = Blocked, 3 = Incoming request, 4 = Outgoing request
    pub kind: u8,
    pub user: UserSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Attachment {
    pub id: String,
    pub filename: String,
    pub url: String,
    pub content_type: Option<String>,
    pub size: u64,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub duration_secs: Option<f64>,
    #[serde(default)]
    pub waveform: Option<String>,
    #[serde(default)]
    pub flags: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmbedAuthor {
    pub name: String,
    pub url: Option<String>,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmbedField {
    pub name: String,
    pub value: String,
    pub inline: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmbedMedia {
    pub url: String,
    pub proxy_url: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmbedFooter {
    pub text: String,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageEmbed {
    pub kind: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    pub color: Option<u32>,
    #[serde(default)]
    pub provider_name: Option<String>,
    pub author: Option<EmbedAuthor>,
    pub thumbnail: Option<EmbedMedia>,
    pub image: Option<EmbedMedia>,
    pub video: Option<EmbedMedia>,
    pub footer: Option<EmbedFooter>,
    #[serde(default)]
    pub fields: Vec<EmbedField>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageReaction {
    pub emoji_id: Option<String>,
    pub emoji_name: String,
    pub emoji_animated: bool,
    pub count: u32,
    pub me: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageSticker {
    pub id: String,
    pub name: String,
    pub format_type: u8,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReferencedMessage {
    pub id: String,
    pub author_name: String,
    pub author_avatar_url: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentEmoji {
    pub id: Option<String>,
    pub name: Option<String>,
    #[serde(default)]
    pub animated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelectOption {
    pub label: String,
    pub value: String,
    pub description: Option<String>,
    #[serde(default)]
    pub default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageComponent {
    /// 2 = Button, 3 = String Select, 5/6/7/8 = User/Role/Mentionable/Channel Select
    pub kind: u8,
    pub custom_id: Option<String>,
    /// Button style: 1=Primary, 2=Secondary, 3=Success, 4=Danger, 5=Link
    pub style: Option<u8>,
    pub label: Option<String>,
    pub url: Option<String>,
    pub placeholder: Option<String>,
    #[serde(default)]
    pub disabled: bool,
    pub emoji: Option<ComponentEmoji>,
    #[serde(default)]
    pub options: Vec<SelectOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageActionRow {
    pub components: Vec<MessageComponent>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    pub id: String,
    pub channel_id: String,
    pub guild_id: Option<String>,
    #[serde(default)]
    pub application_id: Option<String>,
    pub author: UserSummary,
    pub content: String,
    pub timestamp: String,
    pub edited_timestamp: Option<String>,
    #[serde(default)]
    pub flags: u64,
    #[serde(default)]
    pub mention_everyone: bool,
    #[serde(default)]
    pub mentions: Vec<UserSummary>,
    #[serde(default)]
    pub mention_roles: Vec<String>,
    pub attachments: Vec<Attachment>,
    #[serde(default)]
    pub embeds: Vec<MessageEmbed>,
    #[serde(default)]
    pub reactions: Vec<MessageReaction>,
    #[serde(default)]
    pub stickers: Vec<MessageSticker>,
    #[serde(default)]
    pub components: Vec<MessageActionRow>,
    pub referenced_message: Option<ReferencedMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageUpdate {
    pub id: String,
    pub channel_id: String,
    pub content: Option<String>,
    pub edited_timestamp: Option<String>,
    #[serde(default)]
    pub embeds: Option<Vec<MessageEmbed>>,
    #[serde(default)]
    pub components: Option<Vec<MessageActionRow>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UploadFile {
    pub filename: String,
    pub content_type: Option<String>,
    pub data_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GifResult {
    pub id: String,
    pub title: String,
    pub preview_url: String,
    #[serde(default)]
    pub static_preview_url: Option<String>,
    pub send_url: String,
    #[serde(default)]
    pub is_video: bool,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub order: Option<u32>,
    #[serde(default)]
    pub format: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplicationCommandChoice {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplicationCommandOption {
    pub name: String,
    pub description: String,
    pub kind: u8,
    pub required: bool,
    #[serde(default)]
    pub choices: Vec<ApplicationCommandChoice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplicationCommand {
    pub id: String,
    pub application_id: String,
    pub application_name: String,
    #[serde(default)]
    pub application_icon_url: Option<String>,
    pub name: String,
    pub display_name: String,
    #[serde(default)]
    pub subcommand_group: Option<String>,
    #[serde(default)]
    pub subcommand: Option<String>,
    pub description: String,
    pub version: String,
    #[serde(default)]
    pub options: Vec<ApplicationCommandOption>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SlashCommandOptionInput {
    pub name: String,
    pub kind: u8,
    pub value: String,
}

pub fn build_guild_icon_url(guild_id: &str, icon: Option<&str>) -> Option<String> {
    let hash = icon.filter(|v| !v.is_empty())?;
    let ext = if hash.starts_with("a_") { "gif" } else { "png" };
    Some(format!(
        "https://cdn.discordapp.com/icons/{guild_id}/{hash}.{ext}?size=128"
    ))
}

pub fn build_channel_icon_url(channel_id: &str, icon: Option<&str>) -> Option<String> {
    let hash = icon.filter(|v| !v.is_empty())?;
    Some(format!(
        "https://cdn.discordapp.com/channel-icons/{channel_id}/{hash}.png?size=128"
    ))
}

pub fn build_emoji_url(emoji_id: &str, animated: bool) -> String {
    let ext = if animated { "gif" } else { "webp" };
    format!("https://cdn.discordapp.com/emojis/{emoji_id}.{ext}?size=64")
}

pub fn build_sticker_url(sticker_id: &str, format_type: u8) -> String {
    match format_type {
        3 => format!("https://cdn.discordapp.com/stickers/{sticker_id}.json"),
        4 => format!("https://media.discordapp.net/stickers/{sticker_id}.gif?size=160"),
        _ => format!("https://media.discordapp.net/stickers/{sticker_id}.png?size=160"),
    }
}

fn parse_guild_sticker(val: &Value, fallback_guild_id: Option<&str>) -> Option<GuildSticker> {
    if val.get("available").and_then(|v| v.as_bool()) == Some(false) {
        return None;
    }
    let id = val.get("id")?.as_str()?.to_string();
    let name = val.get("name")?.as_str()?.to_string();
    if name.is_empty() {
        return None;
    }
    let format_type = val
        .get("format_type")
        .and_then(|v| v.as_u64())
        .unwrap_or(1) as u8;
    let description = val
        .get("description")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let tags = val
        .get("tags")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let guild_id = val
        .get("guild_id")
        .and_then(|v| v.as_str())
        .or(fallback_guild_id)
        .map(str::to_string);
    let pack_id = val
        .get("pack_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let url = build_sticker_url(&id, format_type);

    Some(GuildSticker {
        id,
        name,
        description,
        tags,
        format_type,
        guild_id,
        pack_id,
        url,
    })
}

pub fn parse_user_summary(val: &Value) -> Option<UserSummary> {
    let id = val.get("id")?.as_str()?.to_string();
    let username = val
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let global_name = val
        .get("global_name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let discriminator = val
        .get("discriminator")
        .and_then(|v| v.as_str())
        .unwrap_or("0")
        .to_string();
    let avatar = val.get("avatar").and_then(|v| v.as_str());
    let avatar_url = build_avatar_url(&id, &discriminator, avatar);

    Some(UserSummary {
        id,
        username,
        global_name,
        discriminator,
        avatar_url,
    })
}

fn parse_perm_bits(val: Option<&Value>) -> u64 {
    val.and_then(|v| {
        v.as_str()
            .and_then(|s| s.parse::<u64>().ok())
            .or_else(|| v.as_u64())
    })
    .unwrap_or(0)
}

fn compute_channel_can_view(
    channel_val: &Value,
    guild_id: &str,
    owner_id: Option<&str>,
    current_user_id: Option<&str>,
    member_role_ids: &[String],
    role_perms: &HashMap<String, u64>,
) -> bool {
    let Some(uid) = current_user_id else {
        return true;
    };
    if owner_id == Some(uid) {
        return true;
    }
    if role_perms.is_empty() {
        return true;
    }

    let mut perms = role_perms.get(guild_id).copied().unwrap_or(0);
    for rid in member_role_ids {
        perms |= role_perms.get(rid).copied().unwrap_or(0);
    }
    if (perms & PERM_ADMINISTRATOR) != 0 {
        return true;
    }

    if let Some(overwrites) = channel_val
        .get("permission_overwrites")
        .and_then(|v| v.as_array())
    {
        let mut everyone_allow = 0u64;
        let mut everyone_deny = 0u64;
        let mut roles_allow = 0u64;
        let mut roles_deny = 0u64;
        let mut member_allow = 0u64;
        let mut member_deny = 0u64;

        for ow in overwrites {
            let Some(ow_id) = ow.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let allow = parse_perm_bits(ow.get("allow"));
            let deny = parse_perm_bits(ow.get("deny"));

            if ow_id == guild_id {
                everyone_allow |= allow;
                everyone_deny |= deny;
            } else if ow_id == uid {
                member_allow |= allow;
                member_deny |= deny;
            } else if member_role_ids.iter().any(|r| r == ow_id) {
                roles_allow |= allow;
                roles_deny |= deny;
            }
        }

        perms = (perms & !everyone_deny) | everyone_allow;
        perms = (perms & !roles_deny) | roles_allow;
        perms = (perms & !member_deny) | member_allow;
    }

    (perms & PERM_VIEW_CHANNEL) != 0
}

pub fn parse_guild_channel(val: &Value, fallback_guild_id: Option<&str>) -> Option<ChannelSummary> {
    parse_guild_channel_with_view(val, fallback_guild_id, true)
}

fn parse_guild_channel_with_view(
    val: &Value,
    fallback_guild_id: Option<&str>,
    can_view: bool,
) -> Option<ChannelSummary> {
    let kind = val.get("type")?.as_u64()? as u8;
    // 0 = Text, 2 = Voice, 4 = Category, 5 = Announcement, 13 = Stage Voice
    if !matches!(kind, 0 | 2 | 4 | 5 | 13) {
        return None;
    }

    let id = val.get("id")?.as_str()?.to_string();
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let guild_id = val
        .get("guild_id")
        .and_then(|v| v.as_str())
        .or(fallback_guild_id)
        .map(str::to_string);
    let parent_id = val
        .get("parent_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let position = val.get("position").and_then(|v| v.as_i64()).unwrap_or(0);
    let topic = val
        .get("topic")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let last_message_id = val
        .get("last_message_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let permission_overwrites = val
        .get("permission_overwrites")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|ow| {
                    Some(PermissionOverwrite {
                        id: ow.get("id")?.as_str()?.to_string(),
                        kind: ow.get("type").and_then(|v| v.as_u64()).unwrap_or(0) as u8,
                        allow: ow
                            .get("allow")
                            .and_then(|v| v.as_str())
                            .unwrap_or("0")
                            .to_string(),
                        deny: ow
                            .get("deny")
                            .and_then(|v| v.as_str())
                            .unwrap_or("0")
                            .to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Some(ChannelSummary {
        id,
        guild_id,
        name,
        kind,
        parent_id,
        position,
        topic,
        can_view,
        last_message_id,
        permission_overwrites,
    })
}

pub fn parse_dm_channel(val: &Value, user_lookup: &HashMap<String, UserSummary>) -> Option<DmChannel> {
    let kind = val.get("type")?.as_u64()? as u8;
    if !matches!(kind, 1 | 3) {
        return None;
    }

    let id = val.get("id")?.as_str()?.to_string();
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let icon_url = build_channel_icon_url(&id, val.get("icon").and_then(|v| v.as_str()));
    let last_message_id = val
        .get("last_message_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let is_message_request = val
        .get("is_message_request")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let mut recipients = Vec::new();
    if let Some(arr) = val.get("recipients").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(user) = parse_user_summary(item) {
                recipients.push(user);
            }
        }
    } else if let Some(ids) = val.get("recipient_ids").and_then(|v| v.as_array()) {
        for id_val in ids {
            if let Some(uid) = id_val.as_str() {
                if let Some(user) = user_lookup.get(uid) {
                    recipients.push(user.clone());
                }
            }
        }
    }

    Some(DmChannel {
        id,
        kind,
        name,
        icon_url,
        recipients,
        last_message_id,
        is_message_request,
    })
}

pub fn parse_relationship(
    val: &Value,
    user_lookup: &HashMap<String, UserSummary>,
) -> Option<Relationship> {
    let id = val.get("id")?.as_str()?.to_string();
    let kind = val.get("type")?.as_u64()? as u8;

    let user = val
        .get("user")
        .and_then(parse_user_summary)
        .or_else(|| {
            val.get("user_id")
                .and_then(|v| v.as_str())
                .and_then(|uid| user_lookup.get(uid).cloned())
        })
        .or_else(|| user_lookup.get(&id).cloned())?;

    Some(Relationship { id, kind, user })
}

fn parse_embed_media(val: &Value) -> Option<EmbedMedia> {
    let url = val
        .get("url")
        .or_else(|| val.get("proxy_url"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())?
        .to_string();
    let proxy_url = val
        .get("proxy_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let width = val.get("width").and_then(|v| v.as_u64()).map(|n| n as u32);
    let height = val.get("height").and_then(|v| v.as_u64()).map(|n| n as u32);
    Some(EmbedMedia {
        url,
        proxy_url,
        width,
        height,
    })
}

pub fn parse_embeds(val: &Value) -> Vec<MessageEmbed> {
    val.as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    let kind = e
                        .get("type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("rich")
                        .to_string();
                    let title = e
                        .get("title")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let description = e
                        .get("description")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let url = e
                        .get("url")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let color = e.get("color").and_then(|v| v.as_u64()).map(|n| n as u32);
                    let provider_name = e
                        .get("provider")
                        .and_then(|p| p.get("name"))
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);

                    let author = e.get("author").and_then(|a| {
                        let name = a.get("name")?.as_str()?.trim();
                        if name.is_empty() {
                            return None;
                        }
                        Some(EmbedAuthor {
                            name: name.to_string(),
                            url: a
                                .get("url")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .map(str::to_string),
                            icon_url: a
                                .get("proxy_icon_url")
                                .or_else(|| a.get("icon_url"))
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .map(str::to_string),
                        })
                    });

                    let thumbnail = e.get("thumbnail").and_then(parse_embed_media);
                    let image = e.get("image").and_then(parse_embed_media);
                    let video = e.get("video").and_then(parse_embed_media);

                    let footer = e.get("footer").and_then(|f| {
                        let text = f.get("text")?.as_str()?.trim();
                        if text.is_empty() {
                            return None;
                        }
                        Some(EmbedFooter {
                            text: text.to_string(),
                            icon_url: f
                                .get("proxy_icon_url")
                                .or_else(|| f.get("icon_url"))
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .map(str::to_string),
                        })
                    });

                    let fields: Vec<EmbedField> = e
                        .get("fields")
                        .and_then(|v| v.as_array())
                        .map(|farr| {
                            farr.iter()
                                .filter_map(|f| {
                                    Some(EmbedField {
                                        name: f.get("name")?.as_str()?.to_string(),
                                        value: f.get("value")?.as_str()?.to_string(),
                                        inline: f
                                            .get("inline")
                                            .and_then(|v| v.as_bool())
                                            .unwrap_or(false),
                                    })
                                })
                                .collect()
                        })
                        .unwrap_or_default();

                    if title.is_none()
                        && description.is_none()
                        && image.is_none()
                        && video.is_none()
                        && thumbnail.is_none()
                        && fields.is_empty()
                    {
                        return None;
                    }

                    Some(MessageEmbed {
                        kind,
                        title,
                        description,
                        url,
                        color,
                        provider_name,
                        author,
                        thumbnail,
                        image,
                        video,
                        footer,
                        fields,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_single_component(val: &Value) -> Option<MessageComponent> {
    let kind = val.get("type")?.as_u64()? as u8;
    if !matches!(kind, 2 | 3 | 5 | 6 | 7 | 8) {
        return None;
    }
    let emoji = val.get("emoji").and_then(|e| {
        if e.is_null() {
            return None;
        }
        Some(ComponentEmoji {
            id: e
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            name: e
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            animated: e.get("animated").and_then(|v| v.as_bool()).unwrap_or(false),
        })
    });
    let options = val
        .get("options")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|o| {
                    Some(SelectOption {
                        label: o.get("label")?.as_str()?.to_string(),
                        value: o.get("value")?.as_str()?.to_string(),
                        description: o
                            .get("description")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(str::to_string),
                        default: o.get("default").and_then(|v| v.as_bool()).unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Some(MessageComponent {
        kind,
        custom_id: val
            .get("custom_id")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        style: val.get("style").and_then(|v| v.as_u64()).map(|n| n as u8),
        label: val
            .get("label")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        url: val
            .get("url")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        placeholder: val
            .get("placeholder")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        disabled: val.get("disabled").and_then(|v| v.as_bool()).unwrap_or(false),
        emoji,
        options,
    })
}

fn collect_component_rows(val: &Value, out: &mut Vec<MessageActionRow>) {
    let Some(arr) = val.as_array() else {
        return;
    };
    for node in arr {
        let kind = node.get("type").and_then(|v| v.as_u64()).unwrap_or(0) as u8;
        if kind == 1 {
            // Standard Action Row
            let items: Vec<MessageComponent> = node
                .get("components")
                .and_then(|v| v.as_array())
                .map(|children| children.iter().filter_map(parse_single_component).collect())
                .unwrap_or_default();
            if !items.is_empty() {
                out.push(MessageActionRow { components: items });
            }
        } else if let Some(acc) = node.get("accessory").and_then(parse_single_component) {
            // Components V2 Section accessory button
            out.push(MessageActionRow {
                components: vec![acc],
            });
        } else if let Some(nested) = node.get("components") {
            // Components V2 Container
            collect_component_rows(nested, out);
        } else if let Some(single) = parse_single_component(node) {
            out.push(MessageActionRow {
                components: vec![single],
            });
        }
    }
}

pub fn parse_components(val: &Value) -> Vec<MessageActionRow> {
    let mut rows = Vec::new();
    collect_component_rows(val, &mut rows);
    rows
}

pub fn parse_message(val: &Value) -> Option<Message> {
    let id = val.get("id")?.as_str()?.to_string();
    let channel_id = val.get("channel_id")?.as_str()?.to_string();
    let guild_id = val
        .get("guild_id")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let application_id = val
        .get("application_id")
        .and_then(|v| v.as_str())
        .or_else(|| {
            val.get("interaction_metadata")
                .and_then(|m| m.get("application_id"))
                .and_then(|v| v.as_str())
        })
        .map(str::to_string);
    let author = val.get("author").and_then(parse_user_summary)?;
    let content = val
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let timestamp = val
        .get("timestamp")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let edited_timestamp = val
        .get("edited_timestamp")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let flags = val.get("flags").and_then(|v| v.as_u64()).unwrap_or(0);
    let mention_everyone = val
        .get("mention_everyone")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mentions = val
        .get("mentions")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(parse_user_summary).collect())
        .unwrap_or_default();
    let mention_roles = val
        .get("mention_roles")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let attachments = val
        .get("attachments")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|att| {
                    Some(Attachment {
                        id: att.get("id")?.as_str()?.to_string(),
                        filename: att
                            .get("filename")
                            .and_then(|v| v.as_str())
                            .unwrap_or("attachment")
                            .to_string(),
                        url: att.get("url")?.as_str()?.to_string(),
                        content_type: att
                            .get("content_type")
                            .and_then(|v| v.as_str())
                            .map(str::to_string),
                        size: att.get("size").and_then(|v| v.as_u64()).unwrap_or(0),
                        width: att.get("width").and_then(|v| v.as_u64()).map(|n| n as u32),
                        height: att.get("height").and_then(|v| v.as_u64()).map(|n| n as u32),
                        duration_secs: att.get("duration_secs").and_then(|v| v.as_f64()),
                        waveform: att
                            .get("waveform")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(str::to_string),
                        flags: att.get("flags").and_then(|v| v.as_u64()).unwrap_or(0),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let embeds = val
        .get("embeds")
        .map(parse_embeds)
        .unwrap_or_default();

    let reactions = val
        .get("reactions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|r| {
                    let emoji = r.get("emoji")?;
                    let emoji_id = emoji
                        .get("id")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let emoji_name = emoji.get("name").and_then(|v| v.as_str())?.to_string();
                    let emoji_animated = emoji
                        .get("animated")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    let count = r.get("count").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
                    let me = r.get("me").and_then(|v| v.as_bool()).unwrap_or(false);
                    Some(MessageReaction {
                        emoji_id,
                        emoji_name,
                        emoji_animated,
                        count,
                        me,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let stickers = val
        .get("sticker_items")
        .or_else(|| val.get("stickers"))
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let sid = s.get("id")?.as_str()?.to_string();
                    let name = s
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Sticker")
                        .to_string();
                    let format_type = s
                        .get("format_type")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(1) as u8;
                    let url = build_sticker_url(&sid, format_type);
                    Some(MessageSticker {
                        id: sid,
                        name,
                        format_type,
                        url,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let referenced_message = val.get("referenced_message").and_then(|ref_val| {
        if ref_val.is_null() {
            return None;
        }
        let ref_id = ref_val.get("id")?.as_str()?.to_string();
        let ref_author = ref_val.get("author").and_then(parse_user_summary)?;
        let author_name = ref_author
            .global_name
            .unwrap_or_else(|| ref_author.username.clone());
        let ref_content = ref_val
            .get("content")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        Some(ReferencedMessage {
            id: ref_id,
            author_name,
            author_avatar_url: ref_author.avatar_url,
            content: ref_content,
        })
    });

    let components = val
        .get("components")
        .map(parse_components)
        .unwrap_or_default();

    Some(Message {
        id,
        channel_id,
        guild_id,
        application_id,
        author,
        content,
        timestamp,
        edited_timestamp,
        flags,
        mention_everyone,
        mentions,
        mention_roles,
        attachments,
        embeds,
        reactions,
        stickers,
        components,
        referenced_message,
    })
}

#[allow(dead_code)]
pub fn parse_guild(val: &Value) -> Option<GuildSummary> {
    parse_guild_with_context(val, None, &[])
}

pub fn parse_guild_with_context(
    val: &Value,
    current_user_id: Option<&str>,
    external_member_roles: &[String],
) -> Option<GuildSummary> {
    let id = val.get("id")?.as_str()?.to_string();
    let props = val.get("properties").unwrap_or(val);
    let name = props
        .get("name")
        .or_else(|| val.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("Server")
        .to_string();
    let icon = props
        .get("icon")
        .or_else(|| val.get("icon"))
        .and_then(|v| v.as_str());
    let icon_url = build_guild_icon_url(&id, icon);
    let owner_id = props
        .get("owner_id")
        .or_else(|| val.get("owner_id"))
        .and_then(|v| v.as_str());

    let mut role_perms: HashMap<String, u64> = HashMap::new();
    let mut roles: Vec<GuildRole> = Vec::new();
    if let Some(arr) = val.get("roles").and_then(|v| v.as_array()) {
        for r in arr {
            let Some(role_id) = r.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let perms = parse_perm_bits(r.get("permissions"));
            role_perms.insert(role_id.to_string(), perms);

            let Some(role_name) = r.get("name").and_then(|v| v.as_str()) else {
                continue;
            };
            if role_name == "@everyone" {
                continue;
            }
            roles.push(GuildRole {
                id: role_id.to_string(),
                name: role_name.to_string(),
                color: r.get("color").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
                position: r.get("position").and_then(|v| v.as_i64()).unwrap_or(0),
                mentionable: r
                    .get("mentionable")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                permissions: perms.to_string(),
            });
        }
    }
    roles.sort_by(|a, b| b.position.cmp(&a.position));

    // Resolve current user's role list from READY.merged_members or inline guild.members.
    let mut member_roles: Vec<String> = external_member_roles.to_vec();
    if member_roles.is_empty() {
        if let (Some(uid), Some(members)) = (
            current_user_id,
            val.get("members").and_then(|v| v.as_array()),
        ) {
            for m in members {
                let mid = m
                    .get("user")
                    .and_then(|u| u.get("id"))
                    .and_then(|v| v.as_str())
                    .or_else(|| m.get("user_id").and_then(|v| v.as_str()));
                if mid == Some(uid) {
                    if let Some(r_arr) = m.get("roles").and_then(|v| v.as_array()) {
                        member_roles = r_arr
                            .iter()
                            .filter_map(|v| v.as_str().map(str::to_string))
                            .collect();
                    }
                    break;
                }
            }
        }
    }

    let mut channels: Vec<ChannelSummary> = val
        .get("channels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let can_view = compute_channel_can_view(
                        c,
                        &id,
                        owner_id,
                        current_user_id,
                        &member_roles,
                        &role_perms,
                    );
                    parse_guild_channel_with_view(c, Some(&id), can_view)
                })
                .collect()
        })
        .unwrap_or_default();
    channels.sort_by_key(|c| c.position);

    let emojis: Vec<CustomEmoji> = val
        .get("emojis")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    if e.get("available").and_then(|v| v.as_bool()) == Some(false) {
                        return None;
                    }
                    let emoji_id = e.get("id")?.as_str()?.to_string();
                    let emoji_name = e.get("name")?.as_str()?.to_string();
                    if emoji_name.is_empty() {
                        return None;
                    }
                    let animated = e.get("animated").and_then(|v| v.as_bool()).unwrap_or(false);
                    let url = build_emoji_url(&emoji_id, animated);
                    Some(CustomEmoji {
                        id: emoji_id,
                        name: emoji_name,
                        animated,
                        guild_id: id.clone(),
                        url,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let stickers: Vec<GuildSticker> = val
        .get("stickers")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| parse_guild_sticker(s, Some(&id)))
                .collect()
        })
        .unwrap_or_default();

    let everyone_permissions = role_perms.get(&id).map(|p| p.to_string());
    Some(GuildSummary {
        id,
        name,
        icon_url,
        owner_id: owner_id.map(str::to_string),
        my_role_ids: member_roles,
        everyone_permissions,
        channels,
        emojis,
        roles,
        stickers,
    })
}

fn discord_request(
    client: &reqwest::Client,
    token: &str,
    method: Method,
    path: &str,
) -> reqwest::RequestBuilder {
    let clean_token = normalize_token(token);
    let url = format!("{API_BASE}{path}");
    client
        .request(method, &url)
        .header(AUTHORIZATION, clean_token)
        .header(ACCEPT, "*/*")
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .header(ORIGIN, DISCORD_ORIGIN)
        .header(REFERER, DISCORD_REFERER)
        .header("X-Discord-Locale", "en-US")
        .header("X-Super-Properties", super_properties_header())
}

fn format_api_error(status: StatusCode, raw_body: &str, body: &Value, path: &str, token: &str) -> String {
    if status == StatusCode::UNAUTHORIZED {
        let clean = normalize_token(token);
        eprintln!(
            "[discclient::rest] 401 Unauthorized on {path} | has_token={} token_len={} dots={} | body={}",
            !clean.is_empty(),
            clean.len(),
            clean.matches('.').count(),
            raw_body
        );
    }

    if let Some(msg) = body.get("message").and_then(|v| v.as_str()) {
        if !msg.is_empty() {
            return match status {
                StatusCode::FORBIDDEN => format!("Permission denied: {msg}"),
                StatusCode::TOO_MANY_REQUESTS => "Rate limited by Discord. Wait a moment.".to_string(),
                _ => msg.to_string(),
            };
        }
    }

    match status {
        StatusCode::UNAUTHORIZED => "401: Unauthorized — session expired. Please sign out and sign in again.".to_string(),
        StatusCode::FORBIDDEN => "You don't have permission for this action.".to_string(),
        StatusCode::NOT_FOUND => "Resource not found on Discord.".to_string(),
        StatusCode::TOO_MANY_REQUESTS => "Rate limited by Discord. Wait a moment.".to_string(),
        _ => format!("Discord request failed (HTTP {}).", status.as_u16()),
    }
}

pub async fn api_request_json(
    client: &reqwest::Client,
    token: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    request_json(client, token, method, path, body).await
}

async fn request_json(
    client: &reqwest::Client,
    token: &str,
    method: Method,
    path: &str,
    body: Option<Value>,
) -> Result<Value, String> {
    const MAX_RATE_LIMIT_RETRIES: u8 = 3;
    let mut attempt: u8 = 0;

    loop {
        let mut req = discord_request(client, token, method.clone(), path);
        if let Some(payload) = body.as_ref() {
            req = req.json(payload);
        }

        let response = req.send().await.map_err(|err| {
            if err.is_timeout() {
                "Request to Discord timed out.".to_string()
            } else {
                "Could not reach Discord. Check your connection.".to_string()
            }
        })?;

        let status = response.status();
        if status == StatusCode::NO_CONTENT {
            return Ok(Value::Null);
        }

        let retry_after_header = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<f64>().ok());

        let raw_body = response.text().await.unwrap_or_default();
        let json = serde_json::from_str::<Value>(&raw_body).unwrap_or(Value::Null);

        if status.is_success() {
            return Ok(json);
        }

        if status == StatusCode::TOO_MANY_REQUESTS && attempt < MAX_RATE_LIMIT_RETRIES {
            let body_retry = json.get("retry_after").and_then(|v| v.as_f64());
            let secs = body_retry
                .or(retry_after_header)
                .unwrap_or(1.5)
                .clamp(0.2, 10.0);
            let wait_ms = (secs * 1000.0) as u64 + 100;
            eprintln!(
                "[discclient::rest] 429 rate-limited on {path}; retrying in {wait_ms}ms (attempt {}/{MAX_RATE_LIMIT_RETRIES})",
                attempt + 1
            );
            tokio::time::sleep(std::time::Duration::from_millis(wait_ms)).await;
            attempt += 1;
            continue;
        }

        return Err(format_api_error(status, &raw_body, &json, path, token));
    }
}

pub async fn fetch_guild_channels(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<Vec<ChannelSummary>, String> {
    let json = request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/channels"),
        None,
    )
    .await?;

    let mut channels: Vec<ChannelSummary> = json
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|c| parse_guild_channel(c, Some(guild_id)))
                .collect()
        })
        .unwrap_or_default();
    channels.sort_by_key(|c| c.position);
    Ok(channels)
}

pub async fn fetch_messages(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    before: Option<&str>,
) -> Result<Vec<Message>, String> {
    let path = match before.filter(|s| !s.is_empty()) {
        Some(before_id) => format!("/channels/{channel_id}/messages?limit=50&before={before_id}"),
        None => format!("/channels/{channel_id}/messages?limit=50"),
    };

    let json = request_json(client, token, Method::GET, &path, None).await?;
    let mut messages: Vec<Message> = json
        .as_array()
        .map(|arr| arr.iter().filter_map(parse_message).collect())
        .unwrap_or_default();
    messages.reverse();
    Ok(messages)
}

pub async fn fetch_messages_around(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    around_id: &str,
) -> Result<Vec<Message>, String> {
    let path = format!("/channels/{channel_id}/messages?limit=50&around={around_id}");
    let json = request_json(client, token, Method::GET, &path, None).await?;
    let mut messages: Vec<Message> = json
        .as_array()
        .map(|arr| arr.iter().filter_map(parse_message).collect())
        .unwrap_or_default();
    messages.reverse();
    Ok(messages)
}

pub async fn send_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    content: &str,
    reply_to_message_id: Option<&str>,
) -> Result<Message, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("Message cannot be empty.".to_string());
    }

    let mut payload = serde_json::json!({ "content": trimmed });
    if let Some(ref_id) = reply_to_message_id.filter(|s| !s.is_empty()) {
        payload["message_reference"] = serde_json::json!({
            "message_id": ref_id,
            "fail_if_not_exists": false,
        });
    }

    let json = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/messages"),
        Some(payload),
    )
    .await?;

    parse_message(&json).ok_or_else(|| "Discord returned an unexpected message payload.".to_string())
}

pub async fn send_message_with_files(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    content: &str,
    reply_to_message_id: Option<&str>,
    files: Vec<UploadFile>,
) -> Result<Message, String> {
    if files.is_empty() {
        return send_message(client, token, channel_id, content, reply_to_message_id).await;
    }
    if files.len() > 10 {
        return Err("You can attach up to 10 files per message.".to_string());
    }

    let mut payload = serde_json::json!({ "content": content.trim() });
    if let Some(ref_id) = reply_to_message_id.filter(|s| !s.is_empty()) {
        payload["message_reference"] = serde_json::json!({
            "message_id": ref_id,
            "fail_if_not_exists": false,
        });
    }

    let mut attachments_meta = Vec::with_capacity(files.len());
    let mut form = Form::new();

    for (idx, file) in files.into_iter().enumerate() {
        let bytes = STANDARD
            .decode(file.data_base64.trim())
            .map_err(|_| format!("Failed to decode attachment '{}'.", file.filename))?;
        if bytes.len() > MAX_UPLOAD_BYTES {
            return Err(format!(
                "'{}' exceeds the 25 MB upload limit.",
                file.filename
            ));
        }

        attachments_meta.push(serde_json::json!({
            "id": idx,
            "filename": file.filename,
        }));

        let mut part = Part::bytes(bytes).file_name(file.filename);
        if let Some(mime) = file.content_type.filter(|s| !s.is_empty()) {
            if let Ok(typed) = part.mime_str(&mime) {
                part = typed;
            } else {
                return Err("Unsupported attachment MIME type.".to_string());
            }
        }
        form = form.part(format!("files[{idx}]"), part);
    }

    payload["attachments"] = Value::Array(attachments_meta);
    let payload_part = Part::text(payload.to_string())
        .mime_str("application/json")
        .map_err(|e| format!("Failed to build multipart payload: {e}"))?;
    form = form.part("payload_json", payload_part);

    let path = format!("/channels/{channel_id}/messages");
    let response = discord_request(client, token, Method::POST, &path)
        .multipart(form)
        .send()
        .await
        .map_err(|_| "Failed to upload attachment to Discord.".to_string())?;

    let status = response.status();
    let raw_body = response.text().await.unwrap_or_default();
    let json = serde_json::from_str::<Value>(&raw_body).unwrap_or(Value::Null);
    if status.is_success() {
        parse_message(&json)
            .ok_or_else(|| "Discord returned an unexpected message payload.".to_string())
    } else {
        Err(format_api_error(status, &raw_body, &json, &path, token))
    }
}

pub async fn edit_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    message_id: &str,
    content: &str,
) -> Result<Message, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("Message cannot be empty.".to_string());
    }

    let json = request_json(
        client,
        token,
        Method::PATCH,
        &format!("/channels/{channel_id}/messages/{message_id}"),
        Some(serde_json::json!({ "content": trimmed })),
    )
    .await?;

    parse_message(&json).ok_or_else(|| "Discord returned an unexpected message payload.".to_string())
}

pub async fn delete_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    message_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::DELETE,
        &format!("/channels/{channel_id}/messages/{message_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn send_friend_request(
    client: &reqwest::Client,
    token: &str,
    raw_username: &str,
) -> Result<(), String> {
    let input = raw_username.trim().trim_start_matches('@');
    if input.is_empty() {
        return Err("Please enter a Discord username.".to_string());
    }

    let payload = if let Some((name, disc)) = input.split_once('#') {
        serde_json::json!({
            "username": name.trim(),
            "discriminator": disc.trim().parse::<u16>().ok(),
        })
    } else {
        serde_json::json!({
            "username": input,
            "discriminator": Value::Null,
        })
    };

    request_json(
        client,
        token,
        Method::POST,
        "/users/@me/relationships",
        Some(payload),
    )
    .await?;
    Ok(())
}

pub async fn accept_friend_request(
    client: &reqwest::Client,
    token: &str,
    user_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::PUT,
        &format!("/users/@me/relationships/{user_id}"),
        Some(serde_json::json!({})),
    )
    .await?;
    Ok(())
}

pub async fn remove_relationship(
    client: &reqwest::Client,
    token: &str,
    user_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::DELETE,
        &format!("/users/@me/relationships/{user_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn create_dm_channel(
    client: &reqwest::Client,
    token: &str,
    recipient_ids: &[String],
) -> Result<DmChannel, String> {
    if recipient_ids.is_empty() {
        return Err("Select at least one friend.".to_string());
    }
    if recipient_ids.len() > 9 {
        return Err("Group DMs support up to 9 other members.".to_string());
    }

    let json = request_json(
        client,
        token,
        Method::POST,
        "/users/@me/channels",
        Some(serde_json::json!({ "recipients": recipient_ids })),
    )
    .await?;

    parse_dm_channel(&json, &HashMap::new())
        .ok_or_else(|| "Discord returned an unexpected DM channel payload.".to_string())
}

// --- Real Discord Favorite GIFs (GET /users/@me/settings-proto/2 -> FrecencyUserSettings) ---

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

fn normalize_media_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("//") {
        format!("https:{trimmed}")
    } else {
        trimmed.to_string()
    }
}

fn decode_favorite_gif_entry(buf: &[u8]) -> Option<(u64, GifResult)> {
    let mut pos = 0;
    let mut key_url = String::new();
    let mut src_url = String::new();
    let mut format: u64 = 1;
    let mut width: Option<u32> = None;
    let mut height: Option<u32> = None;
    let mut order: u64 = 0;

    while pos < buf.len() {
        let tag = read_varint(buf, &mut pos)?;
        let field = tag >> 3;
        let wire = tag & 7;
        match (field, wire) {
            // map<string, FavoriteGIF> key = 1
            (1, 2) => {
                let bytes = read_len_delimited(buf, &mut pos)?;
                key_url = std::str::from_utf8(bytes).ok()?.to_string();
            }
            // map<string, FavoriteGIF> value = 2
            (2, 2) => {
                let sub = read_len_delimited(buf, &mut pos)?;
                let mut sp = 0;
                while sp < sub.len() {
                    let stag = read_varint(sub, &mut sp)?;
                    let sfield = stag >> 3;
                    let swire = stag & 7;
                    match (sfield, swire) {
                        (1, 0) => format = read_varint(sub, &mut sp)?,
                        (2, 2) => {
                            let sbytes = read_len_delimited(sub, &mut sp)?;
                            if let Ok(s) = std::str::from_utf8(sbytes) {
                                src_url = s.to_string();
                            }
                        }
                        (3, 0) => width = Some(read_varint(sub, &mut sp)? as u32),
                        (4, 0) => height = Some(read_varint(sub, &mut sp)? as u32),
                        (5, 0) => order = read_varint(sub, &mut sp)?,
                        _ => skip_wire_field(sub, &mut sp, swire)?,
                    }
                }
            }
            _ => skip_wire_field(buf, &mut pos, wire)?,
        }
    }

    let key_url = normalize_media_url(&key_url);
    let src_url = normalize_media_url(&src_url);

    if key_url.is_empty() && src_url.is_empty() {
        return None;
    }

    let send_url = if key_url.is_empty() {
        src_url.clone()
    } else {
        key_url
    };
    let preview_url = if src_url.is_empty() {
        send_url.clone()
    } else {
        src_url
    };
    let lower = preview_url.to_ascii_lowercase();
    let is_video = format == 2 || lower.ends_with(".mp4") || lower.ends_with(".webm");

    Some((
        order,
        GifResult {
            id: send_url.clone(),
            title: "Favorite GIF".to_string(),
            preview_url,
            static_preview_url: None,
            send_url,
            is_video,
            width,
            height,
            order: Some(order as u32),
            format: Some(format as u8),
        },
    ))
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

fn write_len_delimited(out: &mut Vec<u8>, field: u64, payload: &[u8]) {
    write_varint(out, (field << 3) | 2);
    write_varint(out, payload.len() as u64);
    out.extend_from_slice(payload);
}

fn encode_favorite_gif_entry(key: &str, gif: &GifResult, order: u32) -> Vec<u8> {
    let mut val = Vec::new();
    let format = gif.format.unwrap_or(if gif.is_video { 2 } else { 1 }) as u64;
    write_varint(&mut val, (1 << 3) | 0);
    write_varint(&mut val, format);
    write_len_delimited(&mut val, 2, gif.preview_url.as_bytes());
    if let Some(w) = gif.width {
        write_varint(&mut val, (3 << 3) | 0);
        write_varint(&mut val, w as u64);
    }
    if let Some(h) = gif.height {
        write_varint(&mut val, (4 << 3) | 0);
        write_varint(&mut val, h as u64);
    }
    write_varint(&mut val, (5 << 3) | 0);
    write_varint(&mut val, order as u64);

    let mut entry = Vec::new();
    write_len_delimited(&mut entry, 1, key.as_bytes());
    write_len_delimited(&mut entry, 2, &val);
    entry
}

/// Mutates only field `2` (`FavoriteGIFs`) of a `FrecencyUserSettings` protobuf payload,
/// preserving every other unknown field intact so we never clobber other Discord settings.
pub fn mutate_favorite_gifs_proto(
    encoded: &str,
    gif: &GifResult,
    favorite: bool,
) -> (String, Vec<GifResult>) {
    let raw_bytes = STANDARD.decode(encoded.trim()).unwrap_or_default();
    let mut preserved = Vec::new();
    let mut existing = Vec::new();
    let mut other_fg_fields = Vec::new();

    let mut pos = 0;
    while pos < raw_bytes.len() {
        let field_start = pos;
        let Some(tag) = read_varint(&raw_bytes, &mut pos) else {
            break;
        };
        let field = tag >> 3;
        let wire = tag & 7;
        if field == 2 && wire == 2 {
            let Some(fg_bytes) = read_len_delimited(&raw_bytes, &mut pos) else {
                break;
            };
            let mut sp = 0;
            while sp < fg_bytes.len() {
                let entry_start = sp;
                let Some(stag) = read_varint(fg_bytes, &mut sp) else {
                    break;
                };
                let sfield = stag >> 3;
                let swire = stag & 7;
                if sfield == 1 && swire == 2 {
                    if let Some(entry_bytes) = read_len_delimited(fg_bytes, &mut sp) {
                        if let Some((ord, item)) = decode_favorite_gif_entry(entry_bytes) {
                            existing.push((ord as u32, item));
                        }
                    }
                } else {
                    if skip_wire_field(fg_bytes, &mut sp, swire).is_none() {
                        break;
                    }
                    other_fg_fields.extend_from_slice(&fg_bytes[entry_start..sp]);
                }
            }
        } else {
            if skip_wire_field(&raw_bytes, &mut pos, wire).is_none() {
                break;
            }
            preserved.extend_from_slice(&raw_bytes[field_start..pos]);
        }
    }

    let target_key = gif.send_url.trim();
    existing.retain(|(_, item)| item.send_url != target_key && item.preview_url != gif.preview_url);

    if favorite && !target_key.is_empty() {
        let next_order = existing.iter().map(|(o, _)| *o).max().unwrap_or(0) + 1;
        let mut added = gif.clone();
        added.id = target_key.to_string();
        added.order = Some(next_order);
        existing.push((next_order, added));
    }

    let mut fg_out = other_fg_fields;
    for (ord, item) in &existing {
        let entry_bytes = encode_favorite_gif_entry(&item.send_url, item, *ord);
        write_len_delimited(&mut fg_out, 1, &entry_bytes);
    }

    let mut root_out = preserved;
    write_len_delimited(&mut root_out, 2, &fg_out);

    existing.sort_by(|a, b| b.0.cmp(&a.0));
    let sorted = existing.into_iter().map(|(_, g)| g).collect();
    (STANDARD.encode(&root_out), sorted)
}

pub fn decode_favorite_gifs_proto(encoded: &str) -> Vec<GifResult> {
    let Ok(bytes) = STANDARD.decode(encoded.trim()) else {
        return Vec::new();
    };

    let mut pos = 0;
    let mut entries: Vec<(u64, GifResult)> = Vec::new();
    while pos < bytes.len() {
        let Some(tag) = read_varint(&bytes, &mut pos) else {
            break;
        };
        let field = tag >> 3;
        let wire = tag & 7;
        // FrecencyUserSettings.favorite_gifs = 2
        if field == 2 && wire == 2 {
            let Some(fg_bytes) = read_len_delimited(&bytes, &mut pos) else {
                break;
            };
            let mut sp = 0;
            while sp < fg_bytes.len() {
                let Some(stag) = read_varint(fg_bytes, &mut sp) else {
                    break;
                };
                let sfield = stag >> 3;
                let swire = stag & 7;
                // FavoriteGIFs.gifs = 1 (repeated map entry)
                if sfield == 1 && swire == 2 {
                    if let Some(entry_bytes) = read_len_delimited(fg_bytes, &mut sp) {
                        if let Some(item) = decode_favorite_gif_entry(entry_bytes) {
                            entries.push(item);
                        }
                    }
                } else if skip_wire_field(fg_bytes, &mut sp, swire).is_none() {
                    break;
                }
            }
            break;
        } else if skip_wire_field(&bytes, &mut pos, wire).is_none() {
            break;
        }
    }

    // Higher order = more recently favorited.
    entries.sort_by(|a, b| b.0.cmp(&a.0));
    entries.into_iter().map(|(_, gif)| gif).collect()
}

pub async fn fetch_favorite_gifs(
    client: &reqwest::Client,
    token: &str,
) -> Result<Vec<GifResult>, String> {
    let json = request_json(client, token, Method::GET, "/users/@me/settings-proto/2", None).await?;
    let Some(proto_b64) = json.get("settings").and_then(|v| v.as_str()) else {
        eprintln!("[discclient::gifs] settings-proto/2 returned no `settings` field");
        return Ok(Vec::new());
    };
    let decoded = decode_favorite_gifs_proto(proto_b64);
    let video_count = decoded.iter().filter(|g| g.is_video).count();
    eprintln!(
        "[discclient::gifs] decoded {} favorite GIFs from settings-proto/2 (video={}, image={}, b64_len={})",
        decoded.len(),
        video_count,
        decoded.len() - video_count,
        proto_b64.len()
    );
    Ok(decoded)
}

pub async fn toggle_favorite_gif(
    client: &reqwest::Client,
    token: &str,
    gif: &GifResult,
    favorite: bool,
) -> Result<Vec<GifResult>, String> {
    let json = request_json(client, token, Method::GET, "/users/@me/settings-proto/2", None).await?;
    let proto_b64 = json
        .get("settings")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let (updated_b64, updated_list) = mutate_favorite_gifs_proto(proto_b64, gif, favorite);

    request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/settings-proto/2",
        Some(serde_json::json!({ "settings": updated_b64 })),
    )
    .await?;

    eprintln!(
        "[discclient::gifs] updated favorite GIFs (favorite={}, total={})",
        favorite,
        updated_list.len()
    );
    Ok(updated_list)
}

pub async fn toggle_reaction(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    message_id: &str,
    emoji_name: &str,
    emoji_id: Option<&str>,
    add: bool,
) -> Result<(), String> {
    let raw_emoji = match emoji_id.filter(|s| !s.is_empty()) {
        Some(id) => format!("{emoji_name}:{id}"),
        None => emoji_name.to_string(),
    };
    let encoded = encode_query_component(&raw_emoji);
    let path = format!("/channels/{channel_id}/messages/{message_id}/reactions/{encoded}/@me");
    let method = if add { Method::PUT } else { Method::DELETE };
    request_json(client, token, method, &path, None).await?;
    Ok(())
}

fn parse_leaf_command_options(raw_opts: Option<&Value>) -> Vec<ApplicationCommandOption> {
    raw_opts
        .and_then(|v| v.as_array())
        .map(|oarr| {
            oarr.iter()
                .filter_map(|opt| {
                    let kind = opt.get("type")?.as_u64()? as u8;
                    if kind == 1 || kind == 2 {
                        return None;
                    }
                    let choices = opt
                        .get("choices")
                        .and_then(|v| v.as_array())
                        .map(|carr| {
                            carr.iter()
                                .filter_map(|ch| {
                                    let cname = ch.get("name")?.as_str()?.to_string();
                                    let cval = ch.get("value")?;
                                    let val_str = match cval {
                                        Value::String(s) => s.clone(),
                                        Value::Number(n) => n.to_string(),
                                        Value::Bool(b) => b.to_string(),
                                        _ => return None,
                                    };
                                    Some(ApplicationCommandChoice {
                                        name: cname,
                                        value: val_str,
                                    })
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    Some(ApplicationCommandOption {
                        name: opt.get("name")?.as_str()?.to_string(),
                        description: opt
                            .get("description")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        kind,
                        required: opt
                            .get("required")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false),
                        choices,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

pub(crate) fn parse_application_command_index(json: &Value) -> Vec<ApplicationCommand> {
    let mut app_meta: HashMap<String, (String, Option<String>)> = HashMap::new();
    if let Some(apps) = json.get("applications").and_then(|v| v.as_array()) {
        for app in apps {
            if let (Some(id), Some(name)) = (
                app.get("id").and_then(|v| v.as_str()),
                app.get("name").and_then(|v| v.as_str()),
            ) {
                let icon_url = app
                    .get("icon")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(|hash| {
                        format!(
                            "https://cdn.discordapp.com/app-icons/{id}/{hash}.webp?size=64"
                        )
                    });
                app_meta.insert(id.to_string(), (name.to_string(), icon_url));
            }
        }
    }

    let mut commands = Vec::new();
    let Some(arr) = json.get("application_commands").and_then(|v| v.as_array()) else {
        return commands;
    };

    for cmd in arr {
        // Only include CHAT_INPUT slash commands (type 1 or omitted).
        let cmd_type = cmd.get("type").and_then(|v| v.as_u64()).unwrap_or(1);
        if cmd_type != 1 {
            continue;
        }
        let Some(id) = cmd.get("id").and_then(|v| v.as_str()).map(String::from) else {
            continue;
        };
        let Some(application_id) = cmd
            .get("application_id")
            .and_then(|v| v.as_str())
            .map(String::from)
        else {
            continue;
        };
        let Some(name) = cmd.get("name").and_then(|v| v.as_str()).map(String::from) else {
            continue;
        };
        let description = cmd
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let version = cmd
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or(&id)
            .to_string();
        let (application_name, application_icon_url) = app_meta
            .get(&application_id)
            .cloned()
            .unwrap_or_else(|| ("App".to_string(), None));

        let raw_options = cmd.get("options").and_then(|v| v.as_array());
        let has_subcommands = raw_options.is_some_and(|oarr| {
            oarr.iter()
                .any(|o| matches!(o.get("type").and_then(|v| v.as_u64()), Some(1 | 2)))
        });

        if has_subcommands {
            if let Some(oarr) = raw_options {
                for opt in oarr {
                    let kind = opt.get("type").and_then(|v| v.as_u64()).unwrap_or(0);
                    if kind == 1 {
                        // Direct subcommand: /cmd sub
                        let Some(sub_name) = opt.get("name").and_then(|v| v.as_str()) else {
                            continue;
                        };
                        let sub_desc = opt
                            .get("description")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or(&description)
                            .to_string();
                        commands.push(ApplicationCommand {
                            id: id.clone(),
                            application_id: application_id.clone(),
                            application_name: application_name.clone(),
                            application_icon_url: application_icon_url.clone(),
                            name: name.clone(),
                            display_name: format!("{name} {sub_name}"),
                            subcommand_group: None,
                            subcommand: Some(sub_name.to_string()),
                            description: sub_desc,
                            version: version.clone(),
                            options: parse_leaf_command_options(opt.get("options")),
                        });
                    } else if kind == 2 {
                        // Subcommand group: /cmd group sub
                        let Some(group_name) = opt.get("name").and_then(|v| v.as_str()) else {
                            continue;
                        };
                        if let Some(sub_arr) = opt.get("options").and_then(|v| v.as_array()) {
                            for sub in sub_arr {
                                if sub.get("type").and_then(|v| v.as_u64()) != Some(1) {
                                    continue;
                                }
                                let Some(sub_name) = sub.get("name").and_then(|v| v.as_str()) else {
                                    continue;
                                };
                                let sub_desc = sub
                                    .get("description")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .unwrap_or(&description)
                                    .to_string();
                                commands.push(ApplicationCommand {
                                    id: id.clone(),
                                    application_id: application_id.clone(),
                                    application_name: application_name.clone(),
                                    application_icon_url: application_icon_url.clone(),
                                    name: name.clone(),
                                    display_name: format!("{name} {group_name} {sub_name}"),
                                    subcommand_group: Some(group_name.to_string()),
                                    subcommand: Some(sub_name.to_string()),
                                    description: sub_desc,
                                    version: version.clone(),
                                    options: parse_leaf_command_options(sub.get("options")),
                                });
                            }
                        }
                    }
                }
            }
        } else {
            commands.push(ApplicationCommand {
                id,
                application_id,
                application_name,
                application_icon_url,
                display_name: name.clone(),
                name,
                subcommand_group: None,
                subcommand: None,
                description,
                version,
                options: parse_leaf_command_options(cmd.get("options")),
            });
        }
    }

    commands.sort_by(|a, b| {
        a.application_name
            .to_lowercase()
            .cmp(&b.application_name.to_lowercase())
            .then_with(|| a.display_name.to_lowercase().cmp(&b.display_name.to_lowercase()))
    });

    commands
}

pub async fn fetch_application_commands(
    client: &reqwest::Client,
    token: &str,
    guild_id: Option<&str>,
    channel_id: &str,
) -> Result<Vec<ApplicationCommand>, String> {
    let path = match guild_id.filter(|s| !s.is_empty()) {
        Some(gid) => format!("/guilds/{gid}/application-command-index"),
        None => format!("/channels/{channel_id}/application-command-index"),
    };

    let json = request_json(client, token, Method::GET, &path, None).await?;
    let commands = parse_application_command_index(&json);
    eprintln!(
        "[discclient::commands] fetched {} slash commands from {}",
        commands.len(),
        path
    );
    Ok(commands)
}

#[allow(clippy::too_many_arguments)]
pub async fn invoke_slash_command(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    guild_id: Option<&str>,
    session_id: &str,
    command_id: &str,
    application_id: &str,
    version: &str,
    name: &str,
    subcommand_group: Option<&str>,
    subcommand: Option<&str>,
    options: &[SlashCommandOptionInput],
) -> Result<(), String> {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos().to_string())
        .unwrap_or_else(|_| "1".to_string());

    let encoded_options: Vec<Value> = options
        .iter()
        .filter(|o| !o.value.trim().is_empty())
        .map(|o| {
            let trimmed = o.value.trim();
            let val: Value = match o.kind {
                4 => trimmed
                    .parse::<i64>()
                    .map(Value::from)
                    .unwrap_or_else(|_| Value::from(trimmed)),
                5 => Value::from(trimmed.eq_ignore_ascii_case("true")),
                // User (6), Channel (7), Role (8), Mentionable (9): accept raw ID or <@id>/<#id>/<@&id>
                6..=9 => {
                    let cleaned = trimmed
                        .trim_start_matches("<@!")
                        .trim_start_matches("<@&")
                        .trim_start_matches("<@")
                        .trim_start_matches("<#")
                        .trim_end_matches('>');
                    Value::from(cleaned)
                }
                10 => trimmed
                    .parse::<f64>()
                    .map(Value::from)
                    .unwrap_or_else(|_| Value::from(trimmed)),
                _ => Value::from(trimmed),
            };
            serde_json::json!({
                "type": o.kind,
                "name": o.name,
                "value": val,
            })
        })
        .collect();

    let final_options: Vec<Value> = match (
        subcommand_group.filter(|s| !s.is_empty()),
        subcommand.filter(|s| !s.is_empty()),
    ) {
        (Some(group), Some(sub)) => vec![serde_json::json!({
            "type": 2,
            "name": group,
            "options": [{
                "type": 1,
                "name": sub,
                "options": encoded_options,
            }]
        })],
        (None, Some(sub)) => vec![serde_json::json!({
            "type": 1,
            "name": sub,
            "options": encoded_options,
        })],
        _ => encoded_options,
    };

    let mut payload = serde_json::json!({
        "type": 2,
        "application_id": application_id,
        "channel_id": channel_id,
        "session_id": session_id,
        "nonce": nonce,
        "data": {
            "version": version,
            "id": command_id,
            "name": name,
            "type": 1,
            "options": final_options,
        }
    });

    if let Some(gid) = guild_id.filter(|s| !s.is_empty()) {
        payload["guild_id"] = serde_json::json!(gid);
    }

    request_json(client, token, Method::POST, "/interactions", Some(payload)).await?;
    Ok(())
}

/// Sends a Discord Message Component Interaction (`type: 3`) when clicking a bot button
/// or picking an option in a bot select menu.
#[allow(clippy::too_many_arguments)]
pub async fn click_message_component(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    guild_id: Option<&str>,
    message_id: &str,
    application_id: &str,
    session_id: &str,
    message_flags: u64,
    component_type: u8,
    custom_id: &str,
    values: Option<Vec<String>>,
) -> Result<(), String> {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos().to_string())
        .unwrap_or_else(|_| "1".to_string());

    let mut data = serde_json::json!({
        "component_type": component_type,
        "custom_id": custom_id,
    });
    if let Some(vals) = values {
        data["values"] = serde_json::json!(vals);
    }

    let mut payload = serde_json::json!({
        "type": 3,
        "nonce": nonce,
        "channel_id": channel_id,
        "message_flags": message_flags,
        "message_id": message_id,
        "application_id": application_id,
        "session_id": session_id,
        "data": data,
    });

    if let Some(gid) = guild_id.filter(|s| !s.is_empty()) {
        payload["guild_id"] = serde_json::json!(gid);
    }

    request_json(client, token, Method::POST, "/interactions", Some(payload)).await?;
    Ok(())
}

fn encode_query_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

pub async fn search_gifs(
    client: &reqwest::Client,
    token: &str,
    query: Option<&str>,
    tenor_api_key: Option<&str>,
) -> Result<Vec<GifResult>, String> {
    let q = query.map(str::trim).unwrap_or("");

    if let Some(key) = tenor_api_key.map(str::trim).filter(|k| !k.is_empty()) {
        let url = if q.is_empty() {
            format!(
                "https://tenor.googleapis.com/v2/featured?key={}&limit=24&media_filter=tinygifpreview,tinygif,gif",
                encode_query_component(key)
            )
        } else {
            format!(
                "https://tenor.googleapis.com/v2/search?q={}&key={}&limit=24&media_filter=tinygifpreview,tinygif,gif",
                encode_query_component(q),
                encode_query_component(key)
            )
        };

        let resp = client
            .get(&url)
            .send()
            .await
            .map_err(|_| "Could not reach Tenor GIF service.".to_string())?;
        let status = resp.status();
        let json = resp.json::<Value>().await.unwrap_or(Value::Null);
        if !status.is_success() {
            return Err(format!("Tenor returned HTTP {}.", status.as_u16()));
        }

        let results = json
            .get("results")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| {
                        let id = item.get("id")?.as_str()?.to_string();
                        let formats = item.get("media_formats")?;
                        let preview_url = formats
                            .get("tinygif")
                            .or_else(|| formats.get("gif"))
                            .and_then(|f| f.get("url"))
                            .and_then(|u| u.as_str())?
                            .to_string();
                        let static_preview_url = formats
                            .get("tinygifpreview")
                            .or_else(|| formats.get("gifpreview"))
                            .and_then(|f| f.get("url"))
                            .and_then(|u| u.as_str())
                            .map(str::to_string);
                        let send_url = item
                            .get("itemurl")
                            .or_else(|| item.get("url"))
                            .and_then(|u| u.as_str())
                            .map(str::to_string)
                            .unwrap_or_else(|| preview_url.clone());
                        let title = item
                            .get("content_description")
                            .and_then(|v| v.as_str())
                            .unwrap_or("GIF")
                            .to_string();
                        let dims = formats
                            .get("tinygif")
                            .or_else(|| formats.get("gif"))
                            .and_then(|f| f.get("dims"))
                            .and_then(|d| d.as_array());
                        let width = dims.and_then(|d| d.first()).and_then(|v| v.as_u64()).map(|n| n as u32);
                        let height = dims.and_then(|d| d.get(1)).and_then(|v| v.as_u64()).map(|n| n as u32);
                        Some(GifResult {
                            id,
                            title,
                            preview_url,
                            static_preview_url,
                            send_url,
                            is_video: false,
                            width,
                            height,
                            order: None,
                            format: Some(1),
                        })
                    })
                    .collect()
            })
            .unwrap_or_default();
        return Ok(results);
    }

    let path = if q.is_empty() {
        "/gifs/trending-gifs?media_format=gif&provider=tenor&locale=en-US&limit=24".to_string()
    } else {
        format!(
            "/gifs/search?q={}&media_format=gif&provider=tenor&locale=en-US&limit=24",
            encode_query_component(q)
        )
    };

    let json = request_json(client, token, Method::GET, &path, None).await?;
    let items = json
        .as_array()
        .or_else(|| json.get("gifs").and_then(|v| v.as_array()));

    let results = items
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let id = item.get("id")?.as_str()?.to_string();
                    let preview_url = item
                        .get("gif_src")
                        .or_else(|| item.get("src"))
                        .and_then(|v| v.as_str())?
                        .to_string();
                    let static_preview_url = item
                        .get("preview")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(str::to_string);
                    let send_url = item
                        .get("url")
                        .and_then(|v| v.as_str())
                        .map(str::to_string)
                        .unwrap_or_else(|| preview_url.clone());
                    let title = item
                        .get("title")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .unwrap_or("GIF")
                        .to_string();
                    let lower = preview_url.to_ascii_lowercase();
                    let is_video = lower.ends_with(".mp4") || lower.ends_with(".webm");
                    let width = item.get("width").and_then(|v| v.as_u64()).map(|n| n as u32);
                    let height = item.get("height").and_then(|v| v.as_u64()).map(|n| n as u32);
                    Some(GifResult {
                        id,
                        title,
                        preview_url,
                        static_preview_url,
                        send_url,
                        is_video,
                        width,
                        height,
                        order: None,
                        format: Some(if is_video { 2 } else { 1 }),
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(results)
}

// --- v0.3: Rich User Profiles, Typing, Read ACK, Message Search, Server Mute & Folder Sync ---

fn build_banner_url(user_id: &str, banner: Option<&str>) -> Option<String> {
    let hash = banner.filter(|s| !s.is_empty())?;
    let ext = if hash.starts_with("a_") { "gif" } else { "png" };
    Some(format!(
        "https://cdn.discordapp.com/banners/{user_id}/{hash}.{ext}?size=600"
    ))
}

fn badges_from_public_flags(flags: u64) -> Vec<UserBadge> {
    let defs: &[(u64, &str, &str, &str)] = &[
        (1 << 0, "staff", "Discord Staff", "5e74e9b61934fc1f67c65515d1f7e60d"),
        (1 << 1, "partner", "Partnered Server Owner", "3f9748e53446a137a052f3454e2de41e"),
        (1 << 2, "hypesquad", "HypeSquad Events", "bf01d1073931f921909045f3a39fd264"),
        (1 << 3, "bug_hunter_level_1", "Bug Hunter Level 1", "2717692c7dca7289b35297368a940dd0"),
        (1 << 6, "hypesquad_house_1", "HypeSquad Bravery", "8a88d63823d8a71cd5e390baa45efa02"),
        (1 << 7, "hypesquad_house_2", "HypeSquad Brilliance", "011940fd013da3f7fb926e4a1cd2e618"),
        (1 << 8, "hypesquad_house_3", "HypeSquad Balance", "3aa41de486fa12454c3761e8e223442e"),
        (1 << 9, "early_supporter", "Early Nitro Supporter", "7060786766c9c840eb3019e725d2b358"),
        (1 << 14, "bug_hunter_level_2", "Bug Hunter Level 2", "848f79194d4be5ff5f81505cbd0ce1e6"),
        (1 << 17, "verified_developer", "Early Verified Bot Developer", "6df5892e0f35b051f8b61eace34f4967"),
        (1 << 18, "certified_moderator", "Moderator Programs Alumni", "fee1624003e2fee35cb398e125dc479b"),
        (1 << 22, "active_developer", "Active Developer", "6bdc42827a38498929a4920da12695d9"),
    ];

    defs.iter()
        .filter(|(bit, _, _, _)| (flags & bit) != 0)
        .map(|(_, id, desc, icon)| UserBadge {
            id: (*id).to_string(),
            description: (*desc).to_string(),
            icon_url: format!("https://cdn.discordapp.com/badge-icons/{icon}.png"),
        })
        .collect()
}

pub async fn fetch_user_profile(
    client: &reqwest::Client,
    token: &str,
    user_id: &str,
    guild_id: Option<&str>,
) -> Result<UserProfile, String> {
    let mut path = format!(
        "/users/{user_id}/profile?with_mutual_guilds=true&with_mutual_friends_count=true"
    );
    if let Some(gid) = guild_id.filter(|s| !s.is_empty()) {
        path.push_str(&format!("&guild_id={gid}"));
    }

    match request_json(client, token, Method::GET, &path, None).await {
        Ok(json) => {
            let user_val = json.get("user").unwrap_or(&json);
            let user = parse_user_summary(user_val)
                .ok_or_else(|| "Discord returned an unexpected user profile payload.".to_string())?;
            let profile_obj = json.get("user_profile").unwrap_or(&Value::Null);

            let banner_hash = profile_obj
                .get("banner")
                .or_else(|| user_val.get("banner"))
                .and_then(|v| v.as_str());
            let banner_url = build_banner_url(&user.id, banner_hash);

            let accent_color = profile_obj
                .get("accent_color")
                .or_else(|| user_val.get("accent_color"))
                .and_then(|v| v.as_u64())
                .map(|n| n as u32);

            let bio = profile_obj
                .get("bio")
                .or_else(|| user_val.get("bio"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string);

            let pronouns = profile_obj
                .get("pronouns")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(str::to_string);

            let mut badges: Vec<UserBadge> = json
                .get("badges")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|b| {
                            let id = b.get("id")?.as_str()?.to_string();
                            let description = b
                                .get("description")
                                .and_then(|v| v.as_str())
                                .unwrap_or(&id)
                                .to_string();
                            let icon = b.get("icon").and_then(|v| v.as_str()).unwrap_or("");
                            if icon.is_empty() {
                                return None;
                            }
                            Some(UserBadge {
                                id,
                                description,
                                icon_url: format!(
                                    "https://cdn.discordapp.com/badge-icons/{icon}.png"
                                ),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            if badges.is_empty() {
                let flags = user_val
                    .get("public_flags")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(0);
                badges = badges_from_public_flags(flags);
            }

            let mutual_friends_count = json
                .get("mutual_friends_count")
                .and_then(|v| v.as_u64())
                .map(|n| n as u32);

            let mutual_guilds = json
                .get("mutual_guilds")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|g| {
                            Some(MutualGuild {
                                id: g.get("id")?.as_str()?.to_string(),
                                nick: g
                                    .get("nick")
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .map(str::to_string),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();

            let premium_since = json
                .get("premium_since")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);

            Ok(UserProfile {
                user,
                banner_url,
                accent_color,
                bio,
                pronouns,
                badges,
                mutual_friends_count,
                mutual_guilds,
                premium_since,
            })
        }
        Err(_) => {
            // Fallback to basic GET /users/{id} (e.g., bots or users with no shared server/DM).
            let user_val = request_json(
                client,
                token,
                Method::GET,
                &format!("/users/{user_id}"),
                None,
            )
            .await?;
            let user = parse_user_summary(&user_val)
                .ok_or_else(|| "Discord returned an unexpected user payload.".to_string())?;
            let banner_url = build_banner_url(
                &user.id,
                user_val.get("banner").and_then(|v| v.as_str()),
            );
            let accent_color = user_val
                .get("accent_color")
                .and_then(|v| v.as_u64())
                .map(|n| n as u32);
            let flags = user_val
                .get("public_flags")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            Ok(UserProfile {
                user,
                banner_url,
                accent_color,
                bio: None,
                pronouns: None,
                badges: badges_from_public_flags(flags),
                mutual_friends_count: None,
                mutual_guilds: Vec::new(),
                premium_since: None,
            })
        }
    }
}

pub async fn send_typing(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/typing"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn ack_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    message_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/messages/{message_id}/ack"),
        Some(serde_json::json!({ "token": Value::Null })),
    )
    .await?;
    Ok(())
}

pub async fn search_messages(
    client: &reqwest::Client,
    token: &str,
    guild_id: Option<&str>,
    channel_id: &str,
    query: &str,
) -> Result<Vec<Message>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let encoded_q = encode_query_component(trimmed);
    let path = match guild_id.filter(|s| !s.is_empty()) {
        Some(gid) => {
            format!("/guilds/{gid}/messages/search?content={encoded_q}&channel_id={channel_id}")
        }
        None => format!("/channels/{channel_id}/messages/search?content={encoded_q}"),
    };

    let json = request_json(client, token, Method::GET, &path, None).await?;
    let results = json
        .get("messages")
        .and_then(|v| v.as_array())
        .map(|groups| {
            groups
                .iter()
                .filter_map(|group| {
                    let arr = group.as_array()?;
                    let hit = arr
                        .iter()
                        .find(|m| m.get("hit").and_then(|h| h.as_bool()) == Some(true))
                        .or_else(|| arr.first())?;
                    parse_message(hit)
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(results)
}

pub async fn set_guild_muted(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    muted: bool,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::PATCH,
        &format!("/users/@me/guilds/{guild_id}/settings"),
        Some(serde_json::json!({ "muted": muted })),
    )
    .await?;
    Ok(())
}

pub async fn update_guild_settings(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    muted: Option<bool>,
    mute_seconds: Option<u64>,
    message_notifications: Option<u8>,
    hide_muted_channels: Option<bool>,
) -> Result<(), String> {
    let mut payload = serde_json::Map::new();
    if let Some(m) = muted {
        payload.insert("muted".to_string(), Value::Bool(m));
        if m {
            let mute_cfg = match mute_seconds {
                Some(secs) if secs > 0 => {
                    let end = std::time::SystemTime::now()
                        .checked_add(std::time::Duration::from_secs(secs))
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    serde_json::json!({
                        "selected_time_window": secs,
                        "end_time": end,
                    })
                }
                _ => serde_json::json!({
                    "selected_time_window": -1,
                    "end_time": Value::Null,
                }),
            };
            payload.insert("mute_config".to_string(), mute_cfg);
        } else {
            payload.insert("mute_config".to_string(), Value::Null);
        }
    }
    if let Some(notif) = message_notifications {
        payload.insert("message_notifications".to_string(), Value::from(notif));
    }
    if let Some(hide) = hide_muted_channels {
        payload.insert("hide_muted_channels".to_string(), Value::Bool(hide));
    }

    request_json(
        client,
        token,
        Method::PATCH,
        &format!("/users/@me/guilds/{guild_id}/settings"),
        Some(Value::Object(payload)),
    )
    .await?;
    Ok(())
}

pub async fn set_user_note(
    client: &reqwest::Client,
    token: &str,
    user_id: &str,
    note: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::PUT,
        &format!("/users/@me/notes/{user_id}"),
        Some(serde_json::json!({ "note": note })),
    )
    .await?;
    Ok(())
}

pub async fn close_dm_channel(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::DELETE,
        &format!("/channels/{channel_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn block_user(
    client: &reqwest::Client,
    token: &str,
    user_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::PUT,
        &format!("/users/@me/relationships/{user_id}"),
        Some(serde_json::json!({ "type": 2 })),
    )
    .await?;
    Ok(())
}

pub async fn create_channel_invite(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
) -> Result<String, String> {
    let json = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/invites"),
        Some(serde_json::json!({
            "max_age": 86400,
            "max_uses": 0,
            "temporary": false,
        })),
    )
    .await?;

    let code = json
        .get("code")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Discord did not return an invite code.".to_string())?;
    Ok(format!("https://discord.gg/{code}"))
}

pub async fn update_guild_nickname(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    nick: Option<&str>,
) -> Result<(), String> {
    let val = nick
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| Value::String(s.to_string()))
        .unwrap_or(Value::Null);
    request_json(
        client,
        token,
        Method::PATCH,
        &format!("/guilds/{guild_id}/members/@me"),
        Some(serde_json::json!({ "nick": val })),
    )
    .await?;
    Ok(())
}

pub async fn leave_guild(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::DELETE,
        &format!("/users/@me/guilds/{guild_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn set_dm_muted(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    muted: bool,
) -> Result<(), String> {
    let mut overrides = serde_json::Map::new();
    overrides.insert(
        channel_id.to_string(),
        serde_json::json!({ "muted": muted }),
    );
    request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/guilds/@me/settings",
        Some(serde_json::json!({ "channel_overrides": overrides })),
    )
    .await?;
    Ok(())
}

// --- Stickers: Standard Packs, Lottie JSON Proxy & Sending ---

pub async fn fetch_sticker_packs(
    client: &reqwest::Client,
    token: &str,
) -> Result<Vec<StickerPack>, String> {
    let json = request_json(client, token, Method::GET, "/sticker-packs", None).await?;
    let packs = json
        .get("sticker_packs")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|p| {
                    let id = p.get("id")?.as_str()?.to_string();
                    let name = p
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Sticker Pack")
                        .to_string();
                    let stickers: Vec<GuildSticker> = p
                        .get("stickers")
                        .and_then(|v| v.as_array())
                        .map(|sarr| {
                            sarr.iter()
                                .filter_map(|s| parse_guild_sticker(s, None))
                                .collect()
                        })
                        .unwrap_or_default();
                    if stickers.is_empty() {
                        return None;
                    }
                    Some(StickerPack { id, name, stickers })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(packs)
}

pub async fn fetch_sticker_lottie(
    client: &reqwest::Client,
    sticker_id: &str,
) -> Result<String, String> {
    let safe_id: String = sticker_id
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    if safe_id.is_empty() {
        return Err("Invalid sticker ID.".to_string());
    }
    let url = format!("https://cdn.discordapp.com/stickers/{safe_id}.json");
    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|_| "Failed to fetch Lottie sticker asset.".to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Sticker asset returned HTTP {}.",
            resp.status().as_u16()
        ));
    }
    resp.text()
        .await
        .map_err(|_| "Failed to read Lottie sticker JSON.".to_string())
}

pub async fn send_sticker(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    sticker_id: &str,
    reply_to_message_id: Option<&str>,
) -> Result<Message, String> {
    let mut payload = serde_json::json!({
        "sticker_ids": [sticker_id],
    });
    if let Some(ref_id) = reply_to_message_id.filter(|s| !s.is_empty()) {
        payload["message_reference"] = serde_json::json!({
            "message_id": ref_id,
            "fail_if_not_exists": false,
        });
    }

    let json = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/messages"),
        Some(payload),
    )
    .await?;

    parse_message(&json).ok_or_else(|| "Discord returned an unexpected message payload.".to_string())
}

// --- v0.2.0: Account Details, Profile Sync, Devices, Connections & Privacy ---

pub async fn fetch_account_details(
    client: &reqwest::Client,
    token: &str,
) -> Result<AccountDetails, String> {
    let me = request_json(client, token, Method::GET, "/users/@me", None).await?;
    let id = me
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Unexpected /users/@me payload.".to_string())?
        .to_string();
    let username = me
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let global_name = me
        .get("global_name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let discriminator = me
        .get("discriminator")
        .and_then(|v| v.as_str())
        .unwrap_or("0")
        .to_string();
    let avatar_url = build_avatar_url(
        &id,
        &discriminator,
        me.get("avatar").and_then(|v| v.as_str()),
    );
    let banner_url = build_banner_url(&id, me.get("banner").and_then(|v| v.as_str()));
    let accent_color = me
        .get("accent_color")
        .and_then(|v| v.as_u64())
        .map(|n| n as u32);
    let bio = me
        .get("bio")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let pronouns = me
        .get("pronouns")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let email = me
        .get("email")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let phone = me
        .get("phone")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let verified = me.get("verified").and_then(|v| v.as_bool()).unwrap_or(false);
    let mfa_enabled = me
        .get("mfa_enabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    Ok(AccountDetails {
        id,
        username,
        global_name,
        discriminator,
        avatar_url,
        banner_url,
        accent_color,
        bio,
        pronouns,
        email,
        phone,
        verified,
        mfa_enabled,
    })
}

pub async fn update_own_account(
    client: &reqwest::Client,
    token: &str,
    global_name: Option<String>,
    avatar_data_uri: Option<String>,
    banner_data_uri: Option<String>,
) -> Result<AccountDetails, String> {
    let mut payload = serde_json::Map::new();
    if let Some(gn) = global_name {
        let trimmed = gn.trim();
        payload.insert(
            "global_name".to_string(),
            if trimmed.is_empty() {
                Value::Null
            } else {
                Value::String(trimmed.to_string())
            },
        );
    }
    if let Some(av) = avatar_data_uri {
        payload.insert(
            "avatar".to_string(),
            if av.is_empty() {
                Value::Null
            } else {
                Value::String(av)
            },
        );
    }
    if let Some(bn) = banner_data_uri {
        payload.insert(
            "banner".to_string(),
            if bn.is_empty() {
                Value::Null
            } else {
                Value::String(bn)
            },
        );
    }

    if !payload.is_empty() {
        request_json(
            client,
            token,
            Method::PATCH,
            "/users/@me",
            Some(Value::Object(payload)),
        )
        .await?;
    }
    fetch_account_details(client, token).await
}

pub async fn update_own_profile(
    client: &reqwest::Client,
    token: &str,
    bio: Option<String>,
    pronouns: Option<String>,
    accent_color: Option<u32>,
) -> Result<(), String> {
    let mut payload = serde_json::Map::new();
    if let Some(b) = bio {
        payload.insert("bio".to_string(), Value::String(b));
    }
    if let Some(p) = pronouns {
        payload.insert("pronouns".to_string(), Value::String(p));
    }
    if let Some(c) = accent_color {
        payload.insert("accent_color".to_string(), Value::from(c));
    }
    if payload.is_empty() {
        return Ok(());
    }
    if let Err(err) = request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/profile",
        Some(Value::Object(payload.clone())),
    )
    .await
    {
        request_json(
            client,
            token,
            Method::PATCH,
            "/users/@me",
            Some(Value::Object(payload)),
        )
        .await
        .map_err(|_| err)?;
    }
    Ok(())
}

pub async fn update_own_status_rest(
    client: &reqwest::Client,
    token: &str,
    status: &str,
    custom_text: Option<&str>,
    custom_emoji: Option<&str>,
) -> Result<(), String> {
    let custom_status = match custom_text.map(str::trim).filter(|s| !s.is_empty()) {
        Some(text) => serde_json::json!({
            "text": text,
            "emoji_name": custom_emoji.map(str::trim).filter(|s| !s.is_empty()),
        }),
        None => Value::Null,
    };
    let payload = serde_json::json!({
        "status": status,
        "custom_status": custom_status,
    });
    let _ = request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/settings",
        Some(payload),
    )
    .await;
    Ok(())
}

pub async fn fetch_auth_sessions(
    client: &reqwest::Client,
    token: &str,
) -> Result<Vec<AuthSessionInfo>, String> {
    let json = request_json(client, token, Method::GET, "/auth/sessions", None).await?;
    let list = json
        .get("user_sessions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let id_hash = s.get("id_hash")?.as_str()?.to_string();
                    let ci = s.get("client_info").unwrap_or(&Value::Null);
                    let os = ci
                        .get("os")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown OS")
                        .to_string();
                    let platform = ci
                        .get("platform")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Discord Client")
                        .to_string();
                    let location = ci
                        .get("location")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown location")
                        .to_string();
                    let approx_last_used_time = s
                        .get("approx_last_used_time")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    Some(AuthSessionInfo {
                        id_hash,
                        os,
                        platform,
                        location,
                        approx_last_used_time,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(list)
}

pub async fn revoke_auth_session(
    client: &reqwest::Client,
    token: &str,
    session_id_hash: &str,
) -> Result<(), String> {
    request_json(
        client,
        token,
        Method::POST,
        "/auth/sessions/logout",
        Some(serde_json::json!({
            "session_id_hashes": [session_id_hash]
        })),
    )
    .await?;
    Ok(())
}

pub async fn fetch_user_connections(
    client: &reqwest::Client,
    token: &str,
) -> Result<Vec<UserConnection>, String> {
    let json = request_json(client, token, Method::GET, "/users/@me/connections", None).await?;
    let list = json
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    Some(UserConnection {
                        id: c.get("id")?.as_str()?.to_string(),
                        name: c
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        kind: c
                            .get("type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("account")
                            .to_string(),
                        verified: c.get("verified").and_then(|v| v.as_bool()).unwrap_or(false),
                        visibility: c.get("visibility").and_then(|v| v.as_u64()).unwrap_or(0) as u8,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(list)
}

pub async fn update_privacy_settings(
    client: &reqwest::Client,
    token: &str,
    explicit_content_filter: Option<u8>,
    default_guilds_restricted: Option<bool>,
    friend_source_all: Option<bool>,
    friend_source_mutual_guilds: Option<bool>,
    friend_source_mutual_friends: Option<bool>,
) -> Result<(), String> {
    let mut payload = serde_json::Map::new();
    if let Some(f) = explicit_content_filter {
        payload.insert("explicit_content_filter".to_string(), Value::from(f));
    }
    if let Some(r) = default_guilds_restricted {
        payload.insert("default_guilds_restricted".to_string(), Value::Bool(r));
    }
    if friend_source_all.is_some()
        || friend_source_mutual_guilds.is_some()
        || friend_source_mutual_friends.is_some()
    {
        let mut fs = serde_json::Map::new();
        if let Some(a) = friend_source_all {
            fs.insert("all".to_string(), Value::Bool(a));
        }
        if let Some(mg) = friend_source_mutual_guilds {
            fs.insert("mutual_guilds".to_string(), Value::Bool(mg));
        }
        if let Some(mf) = friend_source_mutual_friends {
            fs.insert("mutual_friends".to_string(), Value::Bool(mf));
        }
        payload.insert("friend_source_flags".to_string(), Value::Object(fs));
    }
    if payload.is_empty() {
        return Ok(());
    }
    request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/settings",
        Some(Value::Object(payload)),
    )
    .await?;
    Ok(())
}

fn encode_guild_folder_msg(folder: &GuildFolder) -> Vec<u8> {
    let mut out = Vec::new();
    let mut packed_ids = Vec::with_capacity(folder.guild_ids.len() * 8);
    for gid in &folder.guild_ids {
        if let Ok(snowflake) = gid.parse::<u64>() {
            packed_ids.extend_from_slice(&snowflake.to_le_bytes());
        }
    }
    if !packed_ids.is_empty() {
        write_len_delimited(&mut out, 1, &packed_ids);
    }

    if let Some(id_str) = folder.id.as_deref() {
        if let Ok(id_num) = id_str.parse::<i64>() {
            let mut wrap = Vec::new();
            write_varint(&mut wrap, (1 << 3) | 0);
            write_varint(&mut wrap, id_num as u64);
            write_len_delimited(&mut out, 2, &wrap);
        }
    }

    if let Some(name) = folder.name.as_deref().filter(|s| !s.is_empty()) {
        let mut wrap = Vec::new();
        write_len_delimited(&mut wrap, 1, name.as_bytes());
        write_len_delimited(&mut out, 3, &wrap);
    }

    if let Some(color) = folder.color {
        let mut wrap = Vec::new();
        write_varint(&mut wrap, (1 << 3) | 0);
        write_varint(&mut wrap, color as u64);
        write_len_delimited(&mut out, 4, &wrap);
    }

    out
}

/// Mutates only field `14` (`GuildFolders.folders`) of `PreloadedUserSettings` protobuf,
/// keeping all other fields intact so we never clobber other Discord settings.
pub fn mutate_preloaded_guild_folders_proto(encoded: &str, folders: &[GuildFolder]) -> String {
    let raw_bytes = STANDARD.decode(encoded.trim()).unwrap_or_default();
    let mut preserved = Vec::new();
    let mut other_gf_fields = Vec::new();

    let mut pos = 0;
    while pos < raw_bytes.len() {
        let field_start = pos;
        let Some(tag) = read_varint(&raw_bytes, &mut pos) else {
            break;
        };
        let field = tag >> 3;
        let wire = tag & 7;
        if field == 14 && wire == 2 {
            let Some(gf_bytes) = read_len_delimited(&raw_bytes, &mut pos) else {
                break;
            };
            let mut sp = 0;
            while sp < gf_bytes.len() {
                let entry_start = sp;
                let Some(stag) = read_varint(gf_bytes, &mut sp) else {
                    break;
                };
                let sfield = stag >> 3;
                let swire = stag & 7;
                if sfield == 1 && swire == 2 {
                    let _ = read_len_delimited(gf_bytes, &mut sp);
                } else {
                    if skip_wire_field(gf_bytes, &mut sp, swire).is_none() {
                        break;
                    }
                    other_gf_fields.extend_from_slice(&gf_bytes[entry_start..sp]);
                }
            }
        } else {
            if skip_wire_field(&raw_bytes, &mut pos, wire).is_none() {
                break;
            }
            preserved.extend_from_slice(&raw_bytes[field_start..pos]);
        }
    }

    let mut gf_out = other_gf_fields;
    for folder in folders {
        if folder.guild_ids.is_empty() {
            continue;
        }
        let fbytes = encode_guild_folder_msg(folder);
        write_len_delimited(&mut gf_out, 1, &fbytes);
    }

    let mut root_out = preserved;
    write_len_delimited(&mut root_out, 14, &gf_out);
    STANDARD.encode(&root_out)
}

pub async fn update_guild_folders_proto(
    client: &reqwest::Client,
    token: &str,
    folders: &[GuildFolder],
) -> Result<(), String> {
    let json = request_json(client, token, Method::GET, "/users/@me/settings-proto/1", None).await?;
    let proto_b64 = json
        .get("settings")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let updated_b64 = mutate_preloaded_guild_folders_proto(proto_b64, folders);
    request_json(
        client,
        token,
        Method::PATCH,
        "/users/@me/settings-proto/1",
        Some(serde_json::json!({ "settings": updated_b64 })),
    )
    .await?;
    Ok(())
}

// ============================================================================
// Rich OpenGraph Metadata Fetcher (SSRF-safe, cached in SQLite)
// ============================================================================

fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn extract_attr(tag: &str, attr_name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr_name}=");
    let pos = lower.find(&needle)?;
    let rest = &tag[pos + needle.len()..];
    let mut chars = rest.chars();
    let quote = chars.next()?;
    if quote == '"' || quote == '\'' {
        let after = &rest[1..];
        let end = after.find(quote)?;
        Some(decode_html_entities(&after[..end]))
    } else {
        let end = rest
            .find(|c: char| c.is_whitespace() || c == '>')
            .unwrap_or(rest.len());
        Some(decode_html_entities(&rest[..end]))
    }
}

pub fn parse_opengraph_html(url: &str, html: &str) -> crate::cache::OpenGraphMeta {
    let mut title: Option<String> = None;
    let mut description: Option<String> = None;
    let mut image: Option<String> = None;
    let mut site_name: Option<String> = None;

    let mut cursor = 0;
    let lower_html = html.to_ascii_lowercase();
    while let Some(rel_start) = lower_html[cursor..].find("<meta") {
        let start = cursor + rel_start;
        let Some(rel_end) = html[start..].find('>') else {
            break;
        };
        let end = start + rel_end + 1;
        let tag = &html[start..end];
        cursor = end;

        let prop = extract_attr(tag, "property")
            .or_else(|| extract_attr(tag, "name"))
            .map(|s| s.to_ascii_lowercase());
        let content = extract_attr(tag, "content").filter(|s| !s.is_empty());

        if let (Some(p), Some(val)) = (prop, content) {
            match p.as_str() {
                "og:title" | "twitter:title" if title.is_none() => title = Some(val),
                "og:description" | "twitter:description" | "description"
                    if description.is_none() =>
                {
                    description = Some(val);
                }
                "og:image" | "twitter:image" if image.is_none() => image = Some(val),
                "og:site_name" if site_name.is_none() => site_name = Some(val),
                _ => {}
            }
        }
    }

    if title.is_none() {
        if let Some(ts) = lower_html.find("<title") {
            if let Some(gt) = html[ts..].find('>') {
                let body_start = ts + gt + 1;
                if let Some(te) = lower_html[body_start..].find("</title>") {
                    let raw_title = decode_html_entities(&html[body_start..body_start + te]);
                    if !raw_title.is_empty() {
                        title = Some(raw_title);
                    }
                }
            }
        }
    }

    crate::cache::OpenGraphMeta {
        url: url.to_string(),
        title,
        description,
        image,
        site_name,
    }
}

fn is_safe_public_http_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    if lower == "localhost"
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower == "127.0.0.1"
        || lower == "::1"
        || lower.starts_with("10.")
        || lower.starts_with("192.168.")
        || lower.starts_with("169.254.")
    {
        return false;
    }
    true
}

pub async fn fetch_opengraph_metadata(
    client: &reqwest::Client,
    url: &str,
) -> Result<crate::cache::OpenGraphMeta, String> {
    if !is_safe_public_http_url(url) {
        return Err("Unsupported or private URL for OpenGraph preview.".to_string());
    }

    let resp = client
        .get(url)
        .timeout(std::time::Duration::from_secs(6))
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .send()
        .await
        .map_err(|e| format!("Failed to fetch OpenGraph page: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("OpenGraph HTTP {}", resp.status().as_u16()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed to read OpenGraph body: {e}"))?;
    let slice = &bytes[..bytes.len().min(131_072)];
    let html = String::from_utf8_lossy(slice);
    Ok(parse_opengraph_html(url, &html))
}

// ============================================================================
// Native Discord Voice Messages (Ogg/Opus Remuxer + 3-Step Upload Protocol)
// ============================================================================

const VOICE_MESSAGE_FLAG: u64 = 1 << 13; // 8192

/// Encodes up to 256 waveform peak samples (`0..=255`) into Discord's base64 waveform string.
pub fn encode_voice_waveform(samples: &[u8]) -> String {
    if samples.is_empty() {
        return STANDARD.encode([0u8; 32]);
    }
    let clamped: Vec<u8> = if samples.len() > 256 {
        (0..256)
            .map(|i| samples[i * samples.len() / 256])
            .collect()
    } else {
        samples.to_vec()
    };
    STANDARD.encode(&clamped)
}

pub fn build_voice_message_payload(
    uploaded_filename: &str,
    duration_secs: f64,
    waveform_b64: &str,
    reply_to_message_id: Option<&str>,
) -> Value {
    let rounded_dur = (duration_secs.clamp(0.1, 1200.0) * 100.0).round() / 100.0;
    let mut payload = serde_json::json!({
        "flags": VOICE_MESSAGE_FLAG,
        "attachments": [{
            "id": "0",
            "filename": "voice-message.ogg",
            "uploaded_filename": uploaded_filename,
            "duration_secs": rounded_dur,
            "waveform": waveform_b64,
        }]
    });
    if let Some(ref_id) = reply_to_message_id.filter(|s| !s.is_empty()) {
        payload["message_reference"] = serde_json::json!({ "message_id": ref_id });
    }
    payload
}

/// Computes Ogg CRC32 (polynomial 0x04C11DB7, MSB-first, zero initial/final XOR).
fn ogg_crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0;
    for &b in data {
        crc ^= (b as u32) << 24;
        for _ in 0..8 {
            if (crc & 0x8000_0000) != 0 {
                crc = (crc << 1) ^ 0x04C1_1DB7;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

fn write_ogg_page(
    out: &mut Vec<u8>,
    header_type: u8,
    granule_pos: u64,
    serial: u32,
    seq: u32,
    packets: &[&[u8]],
) {
    let mut seg_table: Vec<u8> = Vec::new();
    let mut body_len = 0usize;
    for pkt in packets {
        let mut rem = pkt.len();
        while rem >= 255 {
            seg_table.push(255);
            rem -= 255;
        }
        seg_table.push(rem as u8);
        body_len += pkt.len();
    }

    let start = out.len();
    out.reserve(27 + seg_table.len() + body_len);
    out.extend_from_slice(b"OggS");
    out.push(0); // version
    out.push(header_type);
    out.extend_from_slice(&granule_pos.to_le_bytes());
    out.extend_from_slice(&serial.to_le_bytes());
    out.extend_from_slice(&seq.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // CRC placeholder
    out.push(seg_table.len() as u8);
    out.extend_from_slice(&seg_table);
    for pkt in packets {
        out.extend_from_slice(pkt);
    }

    let crc = ogg_crc32(&out[start..]);
    out[start + 22..start + 26].copy_from_slice(&crc.to_le_bytes());
}

/// Wraps raw Opus packets (48 kHz mono, 20 ms / 960 samples per packet) in a valid Ogg/Opus container.
pub fn wrap_opus_packets_in_ogg(packets: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::new();
    let serial: u32 = 0x4453_4343; // "DSCC"

    // Page 0: OpusHead (BOS)
    let mut opus_head = Vec::with_capacity(19);
    opus_head.extend_from_slice(b"OpusHead");
    opus_head.push(1); // version
    opus_head.push(1); // channels = mono
    opus_head.extend_from_slice(&312u16.to_le_bytes()); // pre-skip
    opus_head.extend_from_slice(&48_000u32.to_le_bytes()); // input sample rate
    opus_head.extend_from_slice(&0i16.to_le_bytes()); // output gain
    opus_head.push(0); // channel mapping family
    write_ogg_page(&mut out, 0x02, 0, serial, 0, &[&opus_head]);

    // Page 1: OpusTags
    let vendor = b"discclient";
    let mut opus_tags = Vec::with_capacity(16 + vendor.len());
    opus_tags.extend_from_slice(b"OpusTags");
    opus_tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
    opus_tags.extend_from_slice(vendor);
    opus_tags.extend_from_slice(&0u32.to_le_bytes()); // 0 user comments
    write_ogg_page(&mut out, 0x00, 0, serial, 1, &[&opus_tags]);

    // Audio pages (group up to 10 Opus frames per page for compact overhead)
    let mut granule: u64 = 312;
    let mut seq: u32 = 2;
    let chunks: Vec<&[&[u8]]> = packets.chunks(10).collect();
    for (idx, chunk) in chunks.iter().enumerate() {
        granule += (chunk.len() as u64) * 960;
        let flags = if idx + 1 == chunks.len() { 0x04 } else { 0x00 }; // EOS on last page
        write_ogg_page(&mut out, flags, granule, serial, seq, chunk);
        seq += 1;
    }

    out
}

fn read_ebml_vint(data: &[u8], pos: &mut usize, mask_leading: bool) -> Option<u64> {
    if *pos >= data.len() {
        return None;
    }
    let first = data[*pos];
    if first == 0 {
        return None;
    }
    let width = first.leading_zeros() as usize + 1;
    if width > 8 || *pos + width > data.len() {
        return None;
    }
    let mut val = if mask_leading {
        (first & ((1u8 << (8 - width)) - 1)) as u64
    } else {
        first as u64
    };
    for i in 1..width {
        val = (val << 8) | (data[*pos + i] as u64);
    }
    *pos += width;
    Some(val)
}

/// Extracts raw Opus frames from a WebM/Matroska recording produced by WebView `MediaRecorder`.
fn extract_opus_frames_from_webm(data: &[u8]) -> Vec<&[u8]> {
    let mut frames = Vec::new();
    let mut pos = 0usize;

    while pos < data.len() {
        let Some(elem_id) = read_ebml_vint(data, &mut pos, false) else {
            break;
        };
        let Some(size) = read_ebml_vint(data, &mut pos, true) else {
            break;
        };

        // Container elements we descend into: Segment (0x18538067), Cluster (0x1F43B675), BlockGroup (0xA0)
        if elem_id == 0x1853_8067 || elem_id == 0x1F43_B675 || elem_id == 0xA0 {
            continue;
        }

        // Unknown-size element (all 1s)
        let elem_len = if size == 0x00FF_FFFF_FFFF_FFFF || size == 0x7F {
            data.len().saturating_sub(pos)
        } else {
            (size as usize).min(data.len().saturating_sub(pos))
        };

        // SimpleBlock (0xA3) or Block (0xA1)
        if elem_id == 0xA3 || elem_id == 0xA1 {
            let block = &data[pos..pos + elem_len];
            let mut bp = 0usize;
            if read_ebml_vint(block, &mut bp, true).is_some() && bp + 3 < block.len() {
                // Skip 2-byte signed timecode + 1-byte flags
                bp += 3;
                let payload = &block[bp..];
                if !payload.is_empty() {
                    frames.push(payload);
                }
            }
        }

        pos += elem_len;
    }

    frames
}

/// Ensures recorded audio bytes are valid Ogg/Opus for Discord voice messages.
pub fn ensure_ogg_opus(raw_bytes: &[u8]) -> Result<Vec<u8>, String> {
    if raw_bytes.len() < 16 {
        return Err("Voice recording is empty.".to_string());
    }
    if raw_bytes.starts_with(b"OggS") {
        return Ok(raw_bytes.to_vec());
    }

    // Pure-Rust WebM/Opus -> Ogg/Opus remux (zero external binaries needed!)
    if raw_bytes.starts_with(&[0x1A, 0x45, 0xDF, 0xA3]) {
        let frames = extract_opus_frames_from_webm(raw_bytes);
        if !frames.is_empty() {
            return Ok(wrap_opus_packets_in_ogg(&frames));
        }
    }

    // Fallback: transcode via ffmpeg (WAV/MP4/WebM -> 48kHz mono Ogg/Opus) if installed.
    let mut child = std::process::Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            "pipe:0",
            "-c:a",
            "libopus",
            "-b:a",
            "48k",
            "-ac",
            "1",
            "-ar",
            "48000",
            "-f",
            "ogg",
            "pipe:1",
        ])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|_| {
            "Audio format is not Ogg/Opus and ffmpeg was not found to convert it.".to_string()
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(raw_bytes);
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for ffmpeg: {e}"))?;
    if output.status.success() && output.stdout.starts_with(b"OggS") {
        Ok(output.stdout)
    } else {
        let err = String::from_utf8_lossy(&output.stderr);
        Err(format!("Failed to encode voice message to Ogg/Opus: {err}"))
    }
}

/// Sends a real native Discord voice message via the 3-step attachments upload protocol.
pub async fn send_voice_message(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    audio_base64: &str,
    duration_secs: f64,
    waveform_samples: &[u8],
    reply_to_message_id: Option<&str>,
) -> Result<Message, String> {
    let raw_bytes = STANDARD
        .decode(audio_base64.trim())
        .map_err(|_| "Voice audio payload is not valid base64.".to_string())?;
    if raw_bytes.len() > MAX_UPLOAD_BYTES {
        return Err("Voice recording exceeds the upload size limit.".to_string());
    }

    let ogg_bytes = ensure_ogg_opus(&raw_bytes)?;
    let waveform_b64 = encode_voice_waveform(waveform_samples);

    // Step 1: Request signed GCS upload slot from Discord
    let slot_json = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/attachments"),
        Some(serde_json::json!({
            "files": [{
                "filename": "voice-message.ogg",
                "file_size": ogg_bytes.len(),
                "id": "0"
            }]
        })),
    )
    .await?;

    let attachment_slot = slot_json
        .get("attachments")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| "Discord did not return an upload slot for voice message.".to_string())?;

    let upload_url = attachment_slot
        .get("upload_url")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing upload_url from Discord attachment slot.".to_string())?;
    let uploaded_filename = attachment_slot
        .get("upload_filename")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing upload_filename from Discord attachment slot.".to_string())?;

    // Step 2: PUT raw Ogg/Opus bytes to signed upload URL
    let put_resp = client
        .put(upload_url)
        .header("Content-Type", "audio/ogg")
        .body(ogg_bytes)
        .send()
        .await
        .map_err(|e| format!("Failed uploading voice audio to Discord CDN: {e}"))?;

    if !put_resp.status().is_success() {
        return Err(format!(
            "Discord CDN rejected voice upload (HTTP {}).",
            put_resp.status().as_u16()
        ));
    }

    // Step 3: Commit voice message with flags = 8192 (IS_VOICE_MESSAGE)
    let payload = build_voice_message_payload(
        uploaded_filename,
        duration_secs,
        &waveform_b64,
        reply_to_message_id,
    );
    let msg_json = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/messages"),
        Some(payload),
    )
    .await?;

    parse_message(&msg_json)
        .ok_or_else(|| "Voice message sent, but Discord returned an unexpected response.".to_string())
}

// --- Voice States, DM Calls & Discord Server Soundboard ---

pub fn parse_voice_state(val: &Value, fallback_guild_id: Option<&str>) -> Option<VoiceStateInfo> {
    let user_id = val.get("user_id")?.as_str()?.to_string();
    let session_id = val
        .get("session_id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let guild_id = val
        .get("guild_id")
        .and_then(|v| v.as_str())
        .or(fallback_guild_id)
        .map(str::to_string);
    let channel_id = val
        .get("channel_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let user = val
        .get("member")
        .and_then(|m| m.get("user"))
        .and_then(parse_user_summary);

    Some(VoiceStateInfo {
        guild_id,
        channel_id,
        user_id,
        session_id,
        deaf: val.get("deaf").and_then(|v| v.as_bool()).unwrap_or(false),
        mute: val.get("mute").and_then(|v| v.as_bool()).unwrap_or(false),
        self_deaf: val
            .get("self_deaf")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        self_mute: val
            .get("self_mute")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        self_stream: val
            .get("self_stream")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        self_video: val
            .get("self_video")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        suppress: val
            .get("suppress")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        user,
    })
}

fn parse_soundboard_sound(val: &Value, fallback_guild_id: Option<&str>) -> Option<GuildSoundboardSound> {
    let sound_id = val.get("sound_id")?.as_str()?.to_string();
    let name = val
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Sound")
        .to_string();
    let volume = val.get("volume").and_then(|v| v.as_f64()).unwrap_or(1.0) as f32;
    let emoji_id = val
        .get("emoji_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let emoji_name = val
        .get("emoji_name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let guild_id = val
        .get("guild_id")
        .and_then(|v| v.as_str())
        .or(fallback_guild_id)
        .map(str::to_string);
    let available = val
        .get("available")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let url = format!("https://cdn.discordapp.com/soundboard-sounds/{sound_id}");

    Some(GuildSoundboardSound {
        sound_id,
        name,
        volume,
        emoji_id,
        emoji_name,
        guild_id,
        available,
        url,
    })
}

pub async fn fetch_guild_soundboard_sounds(
    client: &reqwest::Client,
    token: &str,
    guild_id: Option<&str>,
) -> Result<Vec<GuildSoundboardSound>, String> {
    let mut sounds = Vec::new();
    if let Some(gid) = guild_id.filter(|s| !s.is_empty()) {
        if let Ok(val) = request_json(
            client,
            token,
            Method::GET,
            &format!("/guilds/{gid}/soundboard-sounds"),
            None,
        )
        .await
        {
            if let Some(arr) = val
                .get("items")
                .and_then(|v| v.as_array())
                .or_else(|| val.as_array())
            {
                for item in arr {
                    if let Some(s) = parse_soundboard_sound(item, Some(gid)) {
                        sounds.push(s);
                    }
                }
            }
        }
    }

    if let Ok(val) = request_json(
        client,
        token,
        Method::GET,
        "/soundboard-default-sounds",
        None,
    )
    .await
    {
        if let Some(arr) = val.as_array() {
            for item in arr {
                if let Some(s) = parse_soundboard_sound(item, None) {
                    if !sounds.iter().any(|existing| existing.sound_id == s.sound_id) {
                        sounds.push(s);
                    }
                }
            }
        }
    }

    Ok(sounds)
}

pub async fn send_guild_soundboard_sound(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    sound_id: &str,
    source_guild_id: Option<&str>,
) -> Result<(), String> {
    let mut body = serde_json::json!({
        "sound_id": sound_id,
    });
    if let Some(gid) = source_guild_id.filter(|s| !s.is_empty()) {
        body["source_guild_id"] = Value::String(gid.to_string());
    }
    let _ = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/send-soundboard-sound"),
        Some(body),
    )
    .await?;
    Ok(())
}

pub async fn ring_dm_call(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    recipients: Option<Vec<String>>,
) -> Result<(), String> {
    let body = serde_json::json!({
        "recipients": recipients,
    });
    let _ = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/call/ring"),
        Some(body),
    )
    .await?;
    Ok(())
}

pub async fn stop_ringing_dm_call(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
) -> Result<(), String> {
    let _ = request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/call/stop-ringing"),
        Some(serde_json::json!({ "recipients": Value::Null })),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        decode_favorite_gifs_proto, mutate_favorite_gifs_proto,
        mutate_preloaded_guild_folders_proto, parse_dm_channel, parse_guild,
        parse_guild_with_context, parse_message, parse_relationship, GifResult, GuildFolder,
    };
    use crate::auth::normalize_token;
    use crate::gateway::decode_guild_folders_proto;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use serde_json::json;
    use std::collections::HashMap;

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
    fn decodes_frecency_favorite_gifs_proto_sorted_by_order() {
        let mut gif1 = Vec::new();
        write_varint(&mut gif1, (1 << 3) | 0);
        write_varint(&mut gif1, 1); // IMAGE
        gif1.extend(wrap_ld(2, b"https://media.tenor.com/a.gif"));
        write_varint(&mut gif1, (5 << 3) | 0);
        write_varint(&mut gif1, 10); // order 10

        let mut entry1 = Vec::new();
        entry1.extend(wrap_ld(1, b"https://tenor.com/view/a"));
        entry1.extend(wrap_ld(2, &gif1));

        let mut gif2 = Vec::new();
        write_varint(&mut gif2, (1 << 3) | 0);
        write_varint(&mut gif2, 2); // VIDEO
        gif2.extend(wrap_ld(2, b"https://media.tenor.com/b.mp4"));
        write_varint(&mut gif2, (5 << 3) | 0);
        write_varint(&mut gif2, 25); // order 25 (newer)

        let mut entry2 = Vec::new();
        entry2.extend(wrap_ld(1, b"https://tenor.com/view/b"));
        entry2.extend(wrap_ld(2, &gif2));

        let mut fav_gifs = Vec::new();
        fav_gifs.extend(wrap_ld(1, &entry1));
        fav_gifs.extend(wrap_ld(1, &entry2));
        let root = wrap_ld(2, &fav_gifs);

        let decoded = decode_favorite_gifs_proto(&STANDARD.encode(&root));
        assert_eq!(decoded.len(), 2);
        assert_eq!(decoded[0].send_url, "https://tenor.com/view/b");
        assert!(decoded[0].is_video);
        assert_eq!(decoded[1].send_url, "https://tenor.com/view/a");
        assert!(!decoded[1].is_video);

        // Mutating favorite GIFs adds/removes cleanly while preserving order.
        let new_gif = GifResult {
            id: "https://tenor.com/view/c".to_string(),
            title: "C".to_string(),
            preview_url: "https://media.tenor.com/c.gif".to_string(),
            static_preview_url: None,
            send_url: "https://tenor.com/view/c".to_string(),
            is_video: false,
            width: Some(320),
            height: Some(240),
            order: None,
            format: Some(1),
        };
        let (added_b64, after_add) =
            mutate_favorite_gifs_proto(&STANDARD.encode(&root), &new_gif, true);
        assert_eq!(after_add.len(), 3);
        assert_eq!(after_add[0].send_url, "https://tenor.com/view/c");
        assert_eq!(after_add[0].width, Some(320));

        let (_, after_remove) = mutate_favorite_gifs_proto(&added_b64, &new_gif, false);
        assert_eq!(after_remove.len(), 2);
    }

    #[test]
    fn parses_rich_message_embeds_reactions_and_voice_attachment() {
        let msg = parse_message(&json!({
            "id": "10",
            "channel_id": "20",
            "author": { "id": "1", "username": "alice", "discriminator": "0" },
            "content": "hello",
            "timestamp": "2026-01-01T00:00:00Z",
            "flags": 8192,
            "attachments": [{
                "id": "a1",
                "filename": "voice-message.ogg",
                "url": "https://cdn.discordapp.com/voice.ogg",
                "content_type": "audio/ogg",
                "size": 12345,
                "duration_secs": 4.2,
                "waveform": "AAAA"
            }],
            "embeds": [{
                "type": "gifv",
                "url": "https://tenor.com/view/cat",
                "video": { "url": "https://media.tenor.com/cat.mp4", "width": 400, "height": 300 }
            }],
            "reactions": [{
                "count": 3,
                "me": true,
                "emoji": { "id": null, "name": "🔥" }
            }]
        }))
        .unwrap();

        assert_eq!(msg.flags, 8192);
        assert_eq!(msg.attachments[0].duration_secs, Some(4.2));
        assert_eq!(msg.attachments[0].waveform.as_deref(), Some("AAAA"));
        assert_eq!(msg.embeds.len(), 1);
        assert_eq!(msg.embeds[0].kind, "gifv");
        assert_eq!(msg.reactions.len(), 1);
        assert_eq!(msg.reactions[0].count, 3);
    }

    #[test]
    fn parses_bot_message_action_rows_buttons_and_selects() {
        let msg = parse_message(&json!({
            "id": "5001",
            "channel_id": "2",
            "application_id": "999000",
            "author": { "id": "999000", "username": "HelperBot", "discriminator": "0001", "avatar": null },
            "content": "Choose an option:",
            "timestamp": "2026-01-01T00:00:00Z",
            "components": [
                {
                    "type": 1,
                    "components": [
                        { "type": 2, "style": 1, "label": "Confirm", "custom_id": "btn_ok" },
                        { "type": 2, "style": 5, "label": "Docs", "url": "https://example.com" }
                    ]
                },
                {
                    "type": 1,
                    "components": [
                        {
                            "type": 3,
                            "custom_id": "sel_role",
                            "placeholder": "Pick role",
                            "options": [
                                { "label": "Gamer", "value": "gamer", "description": "Play games" }
                            ]
                        }
                    ]
                }
            ]
        }))
        .unwrap();

        assert_eq!(msg.application_id.as_deref(), Some("999000"));
        assert_eq!(msg.components.len(), 2);
        assert_eq!(msg.components[0].components.len(), 2);
        assert_eq!(msg.components[0].components[0].label.as_deref(), Some("Confirm"));
        assert_eq!(msg.components[0].components[1].style, Some(5));
        assert_eq!(msg.components[1].components[0].kind, 3);
        assert_eq!(msg.components[1].components[0].options[0].value, "gamer");
    }

    #[test]
    fn sanitizes_quotes_and_auth_prefixes() {
        assert_eq!(normalize_token("\"\"abc.def.ghi\"\""), "abc.def.ghi");
        assert_eq!(normalize_token("Bearer abc.def.ghi"), "abc.def.ghi");
        assert_eq!(normalize_token("Bot abc.def.ghi"), "abc.def.ghi");
    }

    #[test]
    fn resolves_ready_private_channel_and_relationship_from_user_lookup() {
        let mut users = HashMap::new();
        let alice = super::parse_user_summary(&json!({
            "id": "100",
            "username": "alice",
            "global_name": "Alice",
            "discriminator": "0",
            "avatar": null
        }))
        .unwrap();
        users.insert("100".to_string(), alice);

        let dm = parse_dm_channel(
            &json!({
                "id": "555",
                "type": 1,
                "recipient_ids": ["100"],
                "last_message_id": "999"
            }),
            &users,
        )
        .unwrap();
        assert_eq!(dm.recipients.len(), 1);
        assert_eq!(dm.recipients[0].username, "alice");

        let rel = parse_relationship(
            &json!({
                "id": "100",
                "type": 1,
                "user_id": "100"
            }),
            &users,
        )
        .unwrap();
        assert_eq!(rel.kind, 1);
        assert_eq!(rel.user.username, "alice");
    }

    #[test]
    fn parses_guild_with_nested_properties_and_emojis() {
        let guild = parse_guild(&json!({
            "id": "42",
            "properties": { "name": "Dev Hub", "icon": "abc" },
            "channels": [
                { "id": "2", "type": 0, "name": "general", "position": 1 },
                { "id": "1", "type": 4, "name": "Text", "position": 0 },
                { "id": "3", "type": 2, "name": "Voice", "position": 2 }
            ],
            "emojis": [
                { "id": "900", "name": "shipit", "animated": false },
                { "id": "901", "name": "party", "animated": true }
            ]
        }))
        .unwrap();

        assert_eq!(guild.name, "Dev Hub");
        assert_eq!(guild.channels.len(), 3);
        assert!(guild.channels.iter().any(|c| c.kind == 2 && c.name == "Voice"));
        assert_eq!(guild.emojis.len(), 2);
        assert_eq!(guild.emojis[0].name, "shipit");
        assert!(guild.emojis[1].animated);
    }

    #[test]
    fn computes_hidden_channel_permissions() {
        let guild_json = json!({
            "id": "100",
            "properties": { "name": "Test", "owner_id": "999" },
            "roles": [
                { "id": "100", "name": "@everyone", "permissions": "1024", "position": 0 },
                { "id": "200", "name": "Mod", "permissions": "0", "position": 1 }
            ],
            "channels": [
                { "id": "1", "type": 0, "name": "public", "position": 0, "permission_overwrites": [] },
                {
                    "id": "2",
                    "type": 0,
                    "name": "mod-only",
                    "position": 1,
                    "permission_overwrites": [
                        { "id": "100", "type": 0, "allow": "0", "deny": "1024" },
                        { "id": "200", "type": 0, "allow": "1024", "deny": "0" }
                    ]
                }
            ]
        });

        // Regular member sees public, not mod-only.
        let as_member = parse_guild_with_context(&guild_json, Some("500"), &[]).unwrap();
        assert!(as_member.channels[0].can_view);
        assert!(!as_member.channels[1].can_view);

        // Mod sees both.
        let as_mod =
            parse_guild_with_context(&guild_json, Some("500"), &["200".to_string()]).unwrap();
        assert!(as_mod.channels[0].can_view);
        assert!(as_mod.channels[1].can_view);

        // Owner always sees both.
        let as_owner = parse_guild_with_context(&guild_json, Some("999"), &[]).unwrap();
        assert!(as_owner.channels[1].can_view);
    }

    #[test]
    fn mutates_preloaded_guild_folders_preserving_other_fields() {
        // Fake existing PreloadedUserSettings with field 1 (varint) = 42
        let mut initial = Vec::new();
        write_varint(&mut initial, (1 << 3) | 0);
        write_varint(&mut initial, 42);
        let initial_b64 = STANDARD.encode(&initial);

        let folders = vec![
            GuildFolder {
                id: Some("777".to_string()),
                name: Some("Gaming".to_string()),
                color: Some(0x5865F2),
                guild_ids: vec!["1001".to_string(), "1002".to_string()],
            },
            GuildFolder {
                id: None,
                name: None,
                color: None,
                guild_ids: vec!["2001".to_string()],
            },
        ];

        let updated_b64 = mutate_preloaded_guild_folders_proto(&initial_b64, &folders);
        let raw = STANDARD.decode(&updated_b64).unwrap();
        // Field 1 varint (0x08, 0x2a) must still be preserved at the front.
        assert_eq!(&raw[0..2], &[0x08, 42]);

        let decoded = decode_guild_folders_proto(&updated_b64);
        assert_eq!(decoded.len(), 2);
        assert_eq!(decoded[0].name.as_deref(), Some("Gaming"));
        assert_eq!(decoded[0].color, Some(0x5865F2));
        assert_eq!(decoded[0].guild_ids, vec!["1001", "1002"]);
        assert_eq!(decoded[1].guild_ids, vec!["2001"]);
    }

    #[test]
    fn encodes_voice_waveform_and_builds_flag_8192_payload() {
        let samples: Vec<u8> = (0..300).map(|i| (i % 256) as u8).collect();
        let b64 = super::encode_voice_waveform(&samples);
        let decoded = STANDARD.decode(&b64).unwrap();
        assert_eq!(decoded.len(), 256);

        let payload = super::build_voice_message_payload(
            "attachments/1/voice-message.ogg",
            4.326,
            &b64,
            Some("999"),
        );
        assert_eq!(payload["flags"], 8192);
        assert_eq!(
            payload["attachments"][0]["uploaded_filename"],
            "attachments/1/voice-message.ogg"
        );
        assert_eq!(payload["attachments"][0]["duration_secs"], 4.33);
        assert_eq!(payload["attachments"][0]["waveform"], b64);
        assert_eq!(payload["message_reference"]["message_id"], "999");
    }

    #[test]
    fn wraps_opus_packets_into_valid_ogg_stream() {
        let p1 = [0xf8u8, 0xff, 0xfe, 0x01, 0x02];
        let p2 = [0xf8u8, 0xff, 0xfe, 0x03, 0x04];
        let ogg = super::wrap_opus_packets_in_ogg(&[&p1, &p2]);
        assert!(ogg.starts_with(b"OggS"));
        assert!(ogg.windows(8).any(|w| w == b"OpusHead"));
        assert!(ogg.windows(8).any(|w| w == b"OpusTags"));
        // Round-trip through ensure_ogg_opus returns identically.
        assert_eq!(super::ensure_ogg_opus(&ogg).unwrap(), ogg);
    }

    #[test]
    fn parses_opengraph_meta_tags_safely() {
        let html = r#"<html><head>
            <meta property="og:title" content="Discclient &amp; Rust" />
            <meta property="og:description" content="Ultra-fast client &quot;v0.2&quot;" />
            <meta property="og:image" content="https://example.com/preview.png" />
            <meta property="og:site_name" content="GitHub" />
        </head></html>"#;
        let og = super::parse_opengraph_html("https://github.com/example/repo", html);
        assert_eq!(og.title.as_deref(), Some("Discclient & Rust"));
        assert_eq!(og.description.as_deref(), Some("Ultra-fast client \"v0.2\""));
        assert_eq!(og.image.as_deref(), Some("https://example.com/preview.png"));
        assert_eq!(og.site_name.as_deref(), Some("GitHub"));
        assert!(!super::is_safe_public_http_url("http://127.0.0.1:8080/secret"));
        assert!(super::is_safe_public_http_url("https://medal.tv/games/valorant/clips/abc"));
    }

    #[test]
    fn parses_application_command_index_including_subcommands_groups_and_choices() {
        let raw = serde_json::json!({
            "applications": [
                { "id": "500", "name": "Carl-bot", "icon": "abc123" }
            ],
            "application_commands": [
                {
                    "id": "1",
                    "type": 1,
                    "application_id": "500",
                    "version": "10",
                    "name": "ping",
                    "description": "Check latency"
                },
                {
                    "id": "2",
                    "type": 1,
                    "application_id": "500",
                    "version": "20",
                    "name": "config",
                    "description": "Server configuration",
                    "options": [
                        {
                            "type": 1,
                            "name": "view",
                            "description": "View current config"
                        },
                        {
                            "type": 2,
                            "name": "welcome",
                            "description": "Welcome settings",
                            "options": [
                                {
                                    "type": 1,
                                    "name": "set",
                                    "description": "Set welcome mode",
                                    "options": [
                                        {
                                            "type": 3,
                                            "name": "mode",
                                            "description": "Mode",
                                            "required": true,
                                            "choices": [
                                                { "name": "Embed", "value": "embed" },
                                                { "name": "Text", "value": "text" }
                                            ]
                                        }
                                    ]
                                }
                            ]
                        }
                    ]
                }
            ]
        });

        let cmds = super::parse_application_command_index(&raw);
        assert_eq!(cmds.len(), 3);
        assert_eq!(cmds[0].display_name, "config view");
        assert_eq!(cmds[0].name, "config");
        assert_eq!(cmds[0].subcommand.as_deref(), Some("view"));
        assert_eq!(cmds[0].subcommand_group, None);
        assert!(cmds[0]
            .application_icon_url
            .as_deref()
            .unwrap()
            .contains("/app-icons/500/abc123.webp"));

        assert_eq!(cmds[1].display_name, "config welcome set");
        assert_eq!(cmds[1].subcommand_group.as_deref(), Some("welcome"));
        assert_eq!(cmds[1].subcommand.as_deref(), Some("set"));
        assert_eq!(cmds[1].options.len(), 1);
        assert_eq!(cmds[1].options[0].choices.len(), 2);
        assert_eq!(cmds[1].options[0].choices[0].value, "embed");

        assert_eq!(cmds[2].display_name, "ping");
        assert_eq!(cmds[2].subcommand, None);
    }
}
