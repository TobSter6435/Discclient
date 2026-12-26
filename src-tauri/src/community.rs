use crate::discord;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForumPostSummary {
    pub id: String,
    pub parent_id: String,
    pub name: String,
    pub owner_id: Option<String>,
    pub message_count: u32,
    pub member_count: u32,
    pub last_message_id: Option<String>,
    pub created_at: Option<String>,
    pub applied_tags: Vec<String>,
    pub archived: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduledEventSummary {
    pub id: String,
    pub guild_id: String,
    pub name: String,
    pub description: Option<String>,
    pub scheduled_start_time: String,
    pub scheduled_end_time: Option<String>,
    pub location: Option<String>,
    pub image_url: Option<String>,
    pub user_count: u32,
    pub status: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduledMessageEntry {
    pub id: i64,
    pub channel_id: String,
    pub channel_label: String,
    pub content: String,
    pub send_at_unix: i64,
}

pub fn build_poll_payload(
    question: &str,
    answers: &[String],
    duration_hours: u32,
    allow_multiselect: bool,
) -> Value {
    let answer_objs: Vec<Value> = answers
        .iter()
        .map(|a| a.trim())
        .filter(|a| !a.is_empty())
        .take(10)
        .map(|text| {
            json!({
                "poll_media": { "text": text }
            })
        })
        .collect();

    json!({
        "poll": {
            "question": { "text": question.trim() },
            "answers": answer_objs,
            "duration": duration_hours.clamp(1, 168),
            "allow_multiselect": allow_multiselect,
            "layout_type": 1
        }
    })
}

pub async fn create_poll(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    question: &str,
    answers: &[String],
    duration_hours: u32,
    allow_multiselect: bool,
) -> Result<Value, String> {
    if question.trim().is_empty() || answers.iter().filter(|a| !a.trim().is_empty()).count() < 2 {
        return Err("A poll requires a question and at least 2 answers.".to_string());
    }
    let payload = build_poll_payload(question, answers, duration_hours, allow_multiselect);
    discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{channel_id}/messages"),
        Some(payload),
    )
    .await
}

pub async fn vote_poll_answer(
    client: &reqwest::Client,
    token: &str,
    channel_id: &str,
    message_id: &str,
    answer_id: u32,
    add: bool,
) -> Result<(), String> {
    let method = if add { Method::PUT } else { Method::DELETE };
    discord::api_request_json(
        client,
        token,
        method,
        &format!("/channels/{channel_id}/polls/{message_id}/answers/{answer_id}"),
        None,
    )
    .await?;
    Ok(())
}

pub async fn get_forum_posts(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    forum_channel_id: &str,
) -> Result<Vec<ForumPostSummary>, String> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Ok(active) = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/threads/active"),
        None,
    )
    .await
    {
        if let Some(threads) = active.get("threads").and_then(|v| v.as_array()) {
            for t in threads {
                if let Some(post) = parse_forum_post(t, forum_channel_id, false) {
                    if seen.insert(post.id.clone()) {
                        out.push(post);
                    }
                }
            }
        }
    }

    if let Ok(archived) = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/channels/{forum_channel_id}/threads/archived/public?limit=50"),
        None,
    )
    .await
    {
        if let Some(threads) = archived.get("threads").and_then(|v| v.as_array()) {
            for t in threads {
                if let Some(post) = parse_forum_post(t, forum_channel_id, true) {
                    if seen.insert(post.id.clone()) {
                        out.push(post);
                    }
                }
            }
        }
    }

    Ok(out)
}

fn parse_forum_post(val: &Value, expected_parent: &str, archived: bool) -> Option<ForumPostSummary> {
    let parent_id = val.get("parent_id")?.as_str()?;
    if parent_id != expected_parent {
        return None;
    }
    let id = val.get("id")?.as_str()?.to_string();
    let name = val.get("name")?.as_str()?.to_string();
    Some(ForumPostSummary {
        id,
        parent_id: parent_id.to_string(),
        name,
        owner_id: val
            .get("owner_id")
            .and_then(|v| v.as_str())
            .map(String::from),
        message_count: val
            .get("message_count")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32,
        member_count: val
            .get("member_count")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32,
        last_message_id: val
            .get("last_message_id")
            .and_then(|v| v.as_str())
            .map(String::from),
        created_at: val
            .get("thread_metadata")
            .and_then(|m| m.get("create_timestamp"))
            .and_then(|v| v.as_str())
            .map(String::from),
        applied_tags: val
            .get("applied_tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default(),
        archived,
    })
}

pub async fn create_forum_post(
    client: &reqwest::Client,
    token: &str,
    forum_channel_id: &str,
    title: &str,
    content: &str,
    applied_tags: &[String],
) -> Result<Value, String> {
    if title.trim().is_empty() || content.trim().is_empty() {
        return Err("Forum post requires both a title and initial message.".to_string());
    }
    let payload = json!({
        "name": title.trim(),
        "applied_tags": applied_tags,
        "message": { "content": content.trim() }
    });
    discord::api_request_json(
        client,
        token,
        Method::POST,
        &format!("/channels/{forum_channel_id}/threads"),
        Some(payload),
    )
    .await
}

pub async fn get_guild_scheduled_events(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
) -> Result<Vec<ScheduledEventSummary>, String> {
    let val = discord::api_request_json(
        client,
        token,
        Method::GET,
        &format!("/guilds/{guild_id}/scheduled-events?with_user_count=true"),
        None,
    )
    .await?;
    let events = val
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|e| {
                    let id = e.get("id")?.as_str()?.to_string();
                    let name = e.get("name")?.as_str()?.to_string();
                    let image_url = e
                        .get("image")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(|hash| {
                            format!(
                                "https://cdn.discordapp.com/guild-events/{id}/{hash}.png?size=512"
                            )
                        });
                    Some(ScheduledEventSummary {
                        id,
                        guild_id: guild_id.to_string(),
                        name,
                        description: e
                            .get("description")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(String::from),
                        scheduled_start_time: e
                            .get("scheduled_start_time")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        scheduled_end_time: e
                            .get("scheduled_end_time")
                            .and_then(|v| v.as_str())
                            .map(String::from),
                        location: e
                            .get("entity_metadata")
                            .and_then(|m| m.get("location"))
                            .and_then(|v| v.as_str())
                            .map(String::from),
                        image_url,
                        user_count: e
                            .get("user_count")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0) as u32,
                        status: e.get("status").and_then(|v| v.as_u64()).unwrap_or(1) as u8,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(events)
}

pub async fn toggle_event_rsvp(
    client: &reqwest::Client,
    token: &str,
    guild_id: &str,
    event_id: &str,
    interested: bool,
) -> Result<(), String> {
    let method = if interested {
        Method::PUT
    } else {
        Method::DELETE
    };
    discord::api_request_json(
        client,
        token,
        method,
        &format!("/guilds/{guild_id}/scheduled-events/{event_id}/users/@me"),
        None,
    )
    .await?;
    Ok(())
}

/// Translates message text via HTTPS (MyMemory public endpoint or custom LibreTranslate URL).
pub async fn translate_message_text(
    client: &reqwest::Client,
    text: &str,
    target_lang: &str,
) -> Result<String, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("Nothing to translate.".to_string());
    }
    let lang = target_lang.trim().to_ascii_lowercase();
    let target = if lang.is_empty() { "en" } else { lang.as_str() };
    let resp = client
        .get("https://api.mymemory.translated.net/get")
        .query(&[("q", trimmed), ("langpair", &format!("autodetect|{target}"))])
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| format!("Translation request failed: {e}"))?;
    let val: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid translation response: {e}"))?;
    let translated = val
        .get("responseData")
        .and_then(|d| d.get("translatedText"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Translation service returned an empty result.".to_string())?;
    Ok(translated.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_valid_discord_poll_payload() {
        let payload = build_poll_payload(
            "Best language?",
            &["Rust".to_string(), "TypeScript".to_string(), "".to_string()],
            24,
            true,
        );
        assert_eq!(payload["poll"]["question"]["text"], "Best language?");
        assert_eq!(payload["poll"]["answers"].as_array().unwrap().len(), 2);
        assert_eq!(payload["poll"]["duration"], 24);
        assert_eq!(payload["poll"]["allow_multiselect"], true);
    }
}
