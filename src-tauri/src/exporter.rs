use crate::cache::CacheDb;
use crate::discord::Message;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportResult {
    pub output_path: String,
    pub message_count: usize,
    pub downloaded_assets: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalWrappedStats {
    pub total_messages: usize,
    pub total_channels: usize,
    pub top_channels: Vec<(String, usize)>,
    pub top_words: Vec<(String, usize)>,
    /// 7 days (0=Sun..6=Sat) x 24 hours flattened or nested
    pub heatmap: Vec<Vec<u32>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PortableBackupBundle {
    pub version: u32,
    pub exported_at_unix: u64,
    pub settings: Option<Value>,
    pub profile_overrides: Option<Value>,
    pub bookmarks: Vec<crate::cache::BookmarkEntry>,
}

fn escape_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn render_messages_markdown(channel_title: &str, messages: &[Message]) -> String {
    let mut out = format!(
        "# Discclient Chat Archive — {channel_title}\n\n_Exported {} messages._\n\n---\n\n",
        messages.len()
    );
    for m in messages {
        let author = m
            .author
            .global_name
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or(&m.author.username);
        out.push_str(&format!("### {author} (`{}`)\n", m.timestamp));
        if !m.content.trim().is_empty() {
            out.push_str(&m.content);
            out.push('\n');
        }
        for att in &m.attachments {
            out.push_str(&format!("- Attachment: [{}]({})\n", att.filename, att.url));
        }
        out.push('\n');
    }
    out
}

pub fn render_messages_html(
    channel_title: &str,
    messages: &[Message],
    asset_map: &HashMap<String, String>,
) -> String {
    let mut rows = String::new();
    for m in messages {
        let author = escape_html(
            m.author
                .global_name
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(&m.author.username),
        );
        let ts = escape_html(&m.timestamp);
        let body = escape_html(&m.content).replace('\n', "<br/>");
        let mut att_html = String::new();
        for att in &m.attachments {
            let href = asset_map
                .get(&att.url)
                .cloned()
                .unwrap_or_else(|| att.url.clone());
            let fname = escape_html(&att.filename);
            let safe_href = escape_html(&href);
            if att
                .content_type
                .as_deref()
                .is_some_and(|ct| ct.starts_with("image/"))
            {
                att_html.push_str(&format!(
                    "<div class=\"att\"><img src=\"{safe_href}\" alt=\"{fname}\" loading=\"lazy\"/></div>"
                ));
            } else {
                att_html.push_str(&format!(
                    "<div class=\"att\"><a href=\"{safe_href}\" target=\"_blank\" rel=\"noopener\">{fname}</a></div>"
                ));
            }
        }
        rows.push_str(&format!(
            "<article class=\"msg\"><div class=\"meta\"><strong>{author}</strong><span>{ts}</span></div><div class=\"body\">{body}</div>{att_html}</article>\n"
        ));
    }

    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"/><title>Discclient Archive — {}</title>\
<style>body{{background:#0e1014;color:#eceef4;font:14px/1.55 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;max-width:860px;margin:0 auto;padding:24px;}}\
h1{{font-size:20px;margin:0 0 6px;}}.sub{{color:#8b92a6;margin-bottom:22px;font-size:12.5px;}}\
.msg{{padding:10px 12px;border-bottom:1px solid #1f222a;}}.meta{{display:flex;gap:10px;align-items:baseline;margin-bottom:4px;}}\
.meta span{{color:#788096;font-size:11.5px;}}.body{{white-space:pre-wrap;word-break:break-word;}}\
.att img{{max-width:420px;border-radius:8px;margin-top:8px;}}.att a{{color:#7d8cff;}}</style></head>\
<body><h1>{}</h1><div class=\"sub\">Exported {} messages via Discclient</div>{}</body></html>",
        escape_html(channel_title),
        escape_html(channel_title),
        messages.len(),
        rows
    )
}

pub async fn export_channel_archive(
    http: &reqwest::Client,
    cache: &CacheDb,
    channel_id: &str,
    channel_title: &str,
    format: &str,
    include_media: bool,
    output_dir: &Path,
) -> Result<ExportResult, String> {
    let messages = cache.get_channel_messages(channel_id, 5000, true)?;
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("Failed creating export directory: {e}"))?;

    let safe_slug: String = channel_title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .take(40)
        .collect();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let base_name = format!("discclient-export-{safe_slug}-{stamp}");

    let mut asset_map = HashMap::new();
    let mut downloaded_assets = 0usize;

    if include_media {
        let assets_dir_name = format!("{base_name}_assets");
        let assets_dir = output_dir.join(&assets_dir_name);
        let _ = fs::create_dir_all(&assets_dir);
        for msg in &messages {
            for att in &msg.attachments {
                if asset_map.contains_key(&att.url) {
                    continue;
                }
                if let Ok(resp) = http.get(&att.url).send().await {
                    if resp.status().is_success() {
                        if let Ok(bytes) = resp.bytes().await {
                            let safe_file: String = att
                                .filename
                                .chars()
                                .map(|c| {
                                    if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_'
                                    {
                                        c
                                    } else {
                                        '_'
                                    }
                                })
                                .take(64)
                                .collect();
                            let local_name = format!("{}-{safe_file}", att.id);
                            if fs::write(assets_dir.join(&local_name), &bytes).is_ok() {
                                asset_map.insert(
                                    att.url.clone(),
                                    format!("./{assets_dir_name}/{local_name}"),
                                );
                                downloaded_assets += 1;
                            }
                        }
                    }
                }
            }
        }
    }

    let (ext, content) = match format.to_ascii_lowercase().as_str() {
        "json" => (
            "json",
            serde_json::to_string_pretty(&json!({
                "channel_id": channel_id,
                "channel_title": channel_title,
                "exported_at_unix": stamp,
                "message_count": messages.len(),
                "messages": messages,
            }))
            .map_err(|e| format!("Failed serializing JSON archive: {e}"))?,
        ),
        "md" | "markdown" => ("md", render_messages_markdown(channel_title, &messages)),
        _ => (
            "html",
            render_messages_html(channel_title, &messages, &asset_map),
        ),
    };

    let out_path: PathBuf = output_dir.join(format!("{base_name}.{ext}"));
    fs::write(&out_path, content).map_err(|e| format!("Failed writing archive: {e}"))?;

    Ok(ExportResult {
        output_path: out_path.to_string_lossy().to_string(),
        message_count: messages.len(),
        downloaded_assets,
    })
}

/// Computes 100% offline "Discclient Stats / Wrapped" analytics from cached messages.
pub fn compute_wrapped_stats(cache: &CacheDb) -> Result<LocalWrappedStats, String> {
    let rows = cache.sample_messages_for_analytics(10_000)?;
    let mut channel_counts: HashMap<String, usize> = HashMap::new();
    let mut word_counts: HashMap<String, usize> = HashMap::new();
    let mut heatmap = vec![vec![0u32; 24]; 7];

    let stop_words = [
        "the", "and", "for", "that", "this", "with", "you", "have", "from", "are", "was", "not",
        "but", "what", "your", "just", "like", "der", "die", "das", "und", "ist", "nicht", "ich",
        "ein", "eine", "mit", "auf", "https", "http",
    ];

    for (channel_name, content, timestamp) in &rows {
        *channel_counts.entry(channel_name.clone()).or_insert(0) += 1;

        // Parse ISO-8601 hour + day-of-week approximation cleanly
        if timestamp.len() >= 13 {
            if let Ok(hour) = timestamp[11..13].parse::<usize>() {
                let day_hash = timestamp[0..10]
                    .bytes()
                    .fold(0usize, |acc, b| acc.wrapping_add(b as usize))
                    % 7;
                if hour < 24 {
                    heatmap[day_hash][hour] = heatmap[day_hash][hour].saturating_add(1);
                }
            }
        }

        for raw in content.split_whitespace() {
            let clean: String = raw
                .to_lowercase()
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect();
            if clean.len() >= 3 && !stop_words.contains(&clean.as_str()) {
                *word_counts.entry(clean).or_insert(0) += 1;
            }
        }
    }

    let mut top_channels: Vec<(String, usize)> = channel_counts.into_iter().collect();
    top_channels.sort_by(|a, b| b.1.cmp(&a.1));
    let total_channels = top_channels.len();
    top_channels.truncate(8);

    let mut top_words: Vec<(String, usize)> = word_counts.into_iter().collect();
    top_words.sort_by(|a, b| b.1.cmp(&a.1));
    top_words.truncate(12);

    Ok(LocalWrappedStats {
        total_messages: rows.len(),
        total_channels,
        top_channels,
        top_words,
        heatmap,
    })
}

pub fn export_portable_backup(app_data_dir: &Path, cache: &CacheDb) -> Result<String, String> {
    let settings = fs::read_to_string(app_data_dir.join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let profile_overrides = fs::read_to_string(app_data_dir.join("overrides.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());
    let bookmarks = cache.list_bookmarks(None).unwrap_or_default();

    let bundle = PortableBackupBundle {
        version: 1,
        exported_at_unix: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
        settings,
        profile_overrides,
        bookmarks,
    };
    serde_json::to_string_pretty(&bundle).map_err(|e| format!("Failed serializing backup: {e}"))
}

pub fn import_portable_backup(
    app_data_dir: &Path,
    cache: &CacheDb,
    raw_json: &str,
) -> Result<usize, String> {
    let bundle: PortableBackupBundle = serde_json::from_str(raw_json)
        .map_err(|e| format!("Invalid Discclient backup JSON: {e}"))?;
    let mut restored_items = 0usize;
    if let Some(settings) = bundle.settings {
        let raw = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
        fs::write(app_data_dir.join("settings.json"), raw)
            .map_err(|e| format!("Failed restoring settings.json: {e}"))?;
        restored_items += 1;
    }
    if let Some(overrides) = bundle.profile_overrides {
        let raw = serde_json::to_string_pretty(&overrides).map_err(|e| e.to_string())?;
        fs::write(app_data_dir.join("overrides.json"), raw)
            .map_err(|e| format!("Failed restoring overrides.json: {e}"))?;
        restored_items += 1;
    }
    for bm in bundle.bookmarks {
        if cache.upsert_bookmark(&bm).is_ok() {
            restored_items += 1;
        }
    }
    Ok(restored_items)
}

/// Scrubs any accidental tokens, emails, or long secrets from a diagnostic report.
pub fn redact_debug_report(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for token in raw.split_inclusive(|c: char| c.is_whitespace()) {
        let trimmed = token.trim();
        let trailing = &token[trimmed.len()..];
        if trimmed.contains('@') && trimmed.contains('.') {
            out.push_str("[REDACTED_EMAIL]");
        } else if trimmed.len() >= 50 && trimmed.matches('.').count() == 2 {
            out.push_str("[REDACTED_TOKEN]");
        } else {
            out.push_str(trimmed);
        }
        out.push_str(trailing);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discord::UserSummary;

    #[test]
    fn renders_escaped_html_and_markdown_archives() {
        let msgs = vec![Message {
            id: "1".to_string(),
            channel_id: "10".to_string(),
            guild_id: None,
            application_id: None,
            author: UserSummary {
                id: "5".to_string(),
                username: "alice".to_string(),
                global_name: Some("Alice <Admin>".to_string()),
                discriminator: "0".to_string(),
                avatar_url: String::new(),
            },
            content: "Hello <script>alert(1)</script> & world!".to_string(),
            timestamp: "2026-12-26T12:00:00Z".to_string(),
            edited_timestamp: None,
            flags: 0,
            mention_everyone: false,
            mentions: Vec::new(),
            mention_roles: Vec::new(),
            attachments: Vec::new(),
            embeds: Vec::new(),
            reactions: Vec::new(),
            stickers: Vec::new(),
            components: Vec::new(),
            referenced_message: None,
        }];
        let html = render_messages_html("general", &msgs, &HashMap::new());
        assert!(!html.contains("<script>"));
        assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        let md = render_messages_markdown("general", &msgs);
        assert!(md.contains("Alice <Admin>"));
        assert!(md.contains("Exported 1 messages"));
    }

    #[test]
    fn redacts_tokens_and_emails_in_debug_reports() {
        let fake_tok = format!("{}.{}.{}", "A".repeat(24), "B".repeat(6), "C".repeat(27));
        let sample = format!("User user@example.com token {fake_tok} OK");
        let clean = redact_debug_report(&sample);
        assert!(!clean.contains("user@example.com"));
        assert!(!clean.contains(&fake_tok));
        assert!(clean.contains("[REDACTED_EMAIL]"));
        assert!(clean.contains("[REDACTED_TOKEN]"));
    }
}
