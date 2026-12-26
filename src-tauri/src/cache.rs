use crate::discord::{ChannelSummary, DmChannel, GuildSummary, Message};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const CACHE_DB_FILENAME: &str = "cache.db";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditRevision {
    pub content: String,
    pub edited_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChannelMessageLogs {
    pub deleted_ids: Vec<String>,
    pub edit_history: HashMap<String, Vec<EditRevision>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingAction {
    pub id: i64,
    /// "send_message" | "edit_message" | "delete_message" | "toggle_reaction"
    pub action_type: String,
    pub channel_id: String,
    pub payload_json: String,
    pub temp_id: Option<String>,
    pub created_at: i64,
    pub status: String,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookmarkEntry {
    pub message_id: String,
    pub channel_id: String,
    pub guild_id: Option<String>,
    pub channel_name: String,
    pub author_name: String,
    pub author_avatar: String,
    pub content: String,
    pub timestamp: String,
    pub note: String,
    pub tag: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenGraphMeta {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    pub site_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedChannelInfo {
    pub id: String,
    pub guild_id: Option<String>,
    pub guild_name: Option<String>,
    pub name: String,
    pub kind: i64,
    pub dm_username: Option<String>,
    pub dm_global_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CacheStats {
    pub db_size_bytes: u64,
    pub message_count: i64,
    pub channel_count: i64,
    pub guild_count: i64,
    pub bookmark_count: i64,
    pub pending_action_count: i64,
    pub deleted_log_count: i64,
    pub edit_log_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalSearchHit {
    pub message: Message,
    pub channel_name: Option<String>,
}

pub struct CacheDb {
    path: PathBuf,
    conn: Mutex<Connection>,
}

fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn snowflake_to_i64(id: &str) -> i64 {
    id.parse::<u64>().map(|v| v as i64).unwrap_or(0)
}

/// Resolves the standard `AppData/cache.db` path without needing a running Tauri AppHandle
/// (used by headless CLI mode as well as GUI startup).
pub fn default_cache_db_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(CACHE_DB_FILENAME)
}

impl CacheDb {
    pub fn open(path: PathBuf) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create cache directory: {e}"))?;
        }

        let conn =
            Connection::open(&path).map_err(|e| format!("Failed to open SQLite cache: {e}"))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }

        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| format!("Failed to enable WAL mode: {e}"))?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|e| format!("Failed to set synchronous=NORMAL: {e}"))?;
        conn.pragma_update(None, "temp_store", "MEMORY")
            .map_err(|e| format!("Failed to set temp_store: {e}"))?;
        conn.pragma_update(None, "busy_timeout", 5000)
            .map_err(|e| format!("Failed to set busy_timeout: {e}"))?;

        Self::init_schema(&conn)?;

        Ok(Self {
            path,
            conn: Mutex::new(conn),
        })
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory()
            .map_err(|e| format!("Failed to open in-memory SQLite: {e}"))?;
        Self::init_schema(&conn)?;
        Ok(Self {
            path: PathBuf::from(":memory:"),
            conn: Mutex::new(conn),
        })
    }

    fn init_schema(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS guilds (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                icon_url TEXT,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS channels (
                id TEXT PRIMARY KEY,
                guild_id TEXT,
                name TEXT NOT NULL,
                kind INTEGER NOT NULL,
                dm_username TEXT,
                dm_global_name TEXT,
                last_message_id TEXT,
                updated_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_channels_guild ON channels(guild_id);
            CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name);

            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                global_name TEXT,
                discriminator TEXT NOT NULL,
                avatar_url TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS messages (
                id TEXT PRIMARY KEY,
                id_num INTEGER NOT NULL,
                channel_id TEXT NOT NULL,
                guild_id TEXT,
                author_id TEXT NOT NULL,
                author_name TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                json TEXT NOT NULL,
                deleted_locally INTEGER NOT NULL DEFAULT 0,
                deleted_at INTEGER
            );
            CREATE INDEX IF NOT EXISTS idx_messages_channel_order
                ON messages(channel_id, id_num DESC);

            CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
                message_id UNINDEXED,
                channel_id UNINDEXED,
                author_name,
                content
            );

            CREATE TABLE IF NOT EXISTS message_edit_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                message_id TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                previous_content TEXT NOT NULL,
                edited_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_edit_history_msg
                ON message_edit_history(message_id, id ASC);
            CREATE INDEX IF NOT EXISTS idx_edit_history_channel
                ON message_edit_history(channel_id);

            CREATE TABLE IF NOT EXISTS pending_actions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action_type TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                temp_id TEXT,
                created_at INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'queued',
                last_error TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_pending_actions_status
                ON pending_actions(status, id ASC);

            CREATE TABLE IF NOT EXISTS bookmarks (
                message_id TEXT PRIMARY KEY,
                channel_id TEXT NOT NULL,
                guild_id TEXT,
                channel_name TEXT NOT NULL,
                author_name TEXT NOT NULL,
                author_avatar TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                note TEXT NOT NULL DEFAULT '',
                tag TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_bookmarks_created
                ON bookmarks(created_at DESC);

            CREATE TABLE IF NOT EXISTS opengraph_cache (
                url TEXT PRIMARY KEY,
                title TEXT,
                description TEXT,
                image TEXT,
                site_name TEXT,
                fetched_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS scheduled_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                channel_id TEXT NOT NULL,
                channel_label TEXT NOT NULL,
                content TEXT NOT NULL,
                send_at_unix INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_scheduled_due
                ON scheduled_messages(send_at_unix ASC);
            "#,
        )
        .map_err(|e| format!("Failed to initialize SQLite schema: {e}"))?;
        Ok(())
    }

    /// Persists guilds, channels, DMs, and known users from a READY snapshot or channel fetch.
    pub fn upsert_snapshot_metadata(
        &self,
        guilds: &[GuildSummary],
        dms: &[DmChannel],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start transaction: {e}"))?;
        let ts = now_unix_secs();

        {
            let mut g_stmt = tx
                .prepare_cached(
                    "INSERT INTO guilds (id, name, icon_url, updated_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        icon_url = excluded.icon_url,
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Prepare guilds failed: {e}"))?;

            let mut c_stmt = tx
                .prepare_cached(
                    "INSERT INTO channels (id, guild_id, name, kind, dm_username, dm_global_name, last_message_id, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT(id) DO UPDATE SET
                        guild_id = excluded.guild_id,
                        name = excluded.name,
                        kind = excluded.kind,
                        dm_username = excluded.dm_username,
                        dm_global_name = excluded.dm_global_name,
                        last_message_id = COALESCE(excluded.last_message_id, channels.last_message_id),
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Prepare channels failed: {e}"))?;

            let mut u_stmt = tx
                .prepare_cached(
                    "INSERT INTO users (id, username, global_name, discriminator, avatar_url, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(id) DO UPDATE SET
                        username = excluded.username,
                        global_name = excluded.global_name,
                        discriminator = excluded.discriminator,
                        avatar_url = excluded.avatar_url,
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Prepare users failed: {e}"))?;

            for g in guilds {
                let _ = g_stmt.execute(params![g.id, g.name, g.icon_url, ts]);
                for ch in &g.channels {
                    let _ = c_stmt.execute(params![
                        ch.id,
                        g.id,
                        ch.name,
                        ch.kind as i64,
                        Option::<String>::None,
                        Option::<String>::None,
                        ch.last_message_id,
                        ts
                    ]);
                }
            }

            for dm in dms {
                let dm_name = dm.name.clone().unwrap_or_else(|| {
                    dm.recipients
                        .iter()
                        .map(|u| u.global_name.as_deref().unwrap_or(&u.username))
                        .collect::<Vec<_>>()
                        .join(", ")
                });
                let first_user = dm.recipients.first();
                let _ = c_stmt.execute(params![
                    dm.id,
                    Option::<String>::None,
                    dm_name,
                    dm.kind as i64,
                    first_user.map(|u| u.username.as_str()),
                    first_user.and_then(|u| u.global_name.as_deref()),
                    dm.last_message_id,
                    ts
                ]);
                for r in &dm.recipients {
                    let _ = u_stmt.execute(params![
                        r.id,
                        r.username,
                        r.global_name,
                        r.discriminator,
                        r.avatar_url,
                        ts
                    ]);
                }
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed to commit metadata transaction: {e}"))?;
        Ok(())
    }

    pub fn upsert_guild_channels(
        &self,
        guild_id: &str,
        channels: &[ChannelSummary],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start channel tx: {e}"))?;
        let ts = now_unix_secs();
        {
            let mut stmt = tx
                .prepare_cached(
                    "INSERT INTO channels (id, guild_id, name, kind, dm_username, dm_global_name, last_message_id, updated_at)
                     VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6)
                     ON CONFLICT(id) DO UPDATE SET
                        guild_id = excluded.guild_id,
                        name = excluded.name,
                        kind = excluded.kind,
                        last_message_id = COALESCE(excluded.last_message_id, channels.last_message_id),
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Prepare channel upsert failed: {e}"))?;
            for ch in channels {
                let _ = stmt.execute(params![
                    ch.id,
                    guild_id,
                    ch.name,
                    ch.kind as i64,
                    ch.last_message_id,
                    ts
                ]);
            }
        }
        tx.commit()
            .map_err(|e| format!("Commit channel tx failed: {e}"))
    }

    /// Upserts messages into SQLite + FTS5 index, preserving `deleted_locally` flags.
    pub fn upsert_messages(&self, messages: &[Message]) -> Result<(), String> {
        if messages.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to start messages tx: {e}"))?;
        let ts = now_unix_secs();

        {
            let mut msg_stmt = tx
                .prepare_cached(
                    "INSERT INTO messages (id, id_num, channel_id, guild_id, author_id, author_name, content, timestamp, json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT(id) DO UPDATE SET
                        content = excluded.content,
                        json = excluded.json,
                        author_name = excluded.author_name",
                )
                .map_err(|e| format!("Prepare messages failed: {e}"))?;

            let mut fts_del = tx
                .prepare_cached("DELETE FROM messages_fts WHERE message_id = ?1")
                .map_err(|e| format!("Prepare fts delete failed: {e}"))?;

            let mut fts_ins = tx
                .prepare_cached(
                    "INSERT INTO messages_fts (message_id, channel_id, author_name, content)
                     VALUES (?1, ?2, ?3, ?4)",
                )
                .map_err(|e| format!("Prepare fts insert failed: {e}"))?;

            let mut user_stmt = tx
                .prepare_cached(
                    "INSERT INTO users (id, username, global_name, discriminator, avatar_url, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(id) DO UPDATE SET
                        username = excluded.username,
                        global_name = excluded.global_name,
                        avatar_url = excluded.avatar_url,
                        updated_at = excluded.updated_at",
                )
                .map_err(|e| format!("Prepare user upsert failed: {e}"))?;

            for m in messages {
                let author_name = m
                    .author
                    .global_name
                    .as_deref()
                    .unwrap_or(&m.author.username);
                let json = serde_json::to_string(m)
                    .map_err(|e| format!("Serialize message failed: {e}"))?;
                let id_num = snowflake_to_i64(&m.id);

                let _ = msg_stmt.execute(params![
                    m.id,
                    id_num,
                    m.channel_id,
                    m.guild_id,
                    m.author.id,
                    author_name,
                    m.content,
                    m.timestamp,
                    json
                ]);

                let _ = fts_del.execute(params![m.id]);
                if !m.content.trim().is_empty() {
                    let _ = fts_ins.execute(params![m.id, m.channel_id, author_name, m.content]);
                }

                let _ = user_stmt.execute(params![
                    m.author.id,
                    m.author.username,
                    m.author.global_name,
                    m.author.discriminator,
                    m.author.avatar_url,
                    ts
                ]);
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit messages tx failed: {e}"))
    }

    /// Loads the latest cached messages for a channel in chronological order (oldest -> newest).
    pub fn get_channel_messages(
        &self,
        channel_id: &str,
        limit: usize,
        include_deleted: bool,
    ) -> Result<Vec<Message>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let sql = if include_deleted {
            "SELECT json FROM messages WHERE channel_id = ?1 ORDER BY id_num DESC LIMIT ?2"
        } else {
            "SELECT json FROM messages WHERE channel_id = ?1 AND deleted_locally = 0 ORDER BY id_num DESC LIMIT ?2"
        };
        let mut stmt = conn
            .prepare_cached(sql)
            .map_err(|e| format!("Prepare get_channel_messages failed: {e}"))?;
        let rows = stmt
            .query_map(params![channel_id, limit as i64], |row| {
                row.get::<_, String>(0)
            })
            .map_err(|e| format!("Query channel messages failed: {e}"))?;

        let mut list = Vec::new();
        for raw in rows.flatten() {
            if let Ok(msg) = serde_json::from_str::<Message>(&raw) {
                list.push(msg);
            }
        }
        list.reverse();
        Ok(list)
    }

    /// Records a message edit revision in SQLite (used by the persistent Message Logger plugin).
    pub fn record_message_edit(
        &self,
        message_id: &str,
        channel_id: &str,
        previous_content: &str,
        new_content: Option<&str>,
        edited_timestamp: Option<&str>,
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start edit log tx failed: {e}"))?;
        let ts = now_unix_secs();

        if !previous_content.trim().is_empty() {
            let _ = tx.execute(
                "INSERT INTO message_edit_history (message_id, channel_id, previous_content, edited_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![message_id, channel_id, previous_content, ts],
            );
        }

        if let Some(updated_text) = new_content {
            if let Some(raw_json) = tx
                .query_row(
                    "SELECT json FROM messages WHERE id = ?1",
                    params![message_id],
                    |row| row.get::<_, String>(0),
                )
                .optional()
                .map_err(|e| format!("Read message for edit failed: {e}"))?
            {
                if let Ok(mut msg) = serde_json::from_str::<Message>(&raw_json) {
                    msg.content = updated_text.to_string();
                    if let Some(et) = edited_timestamp {
                        msg.edited_timestamp = Some(et.to_string());
                    }
                    if let Ok(new_json) = serde_json::to_string(&msg) {
                        let _ = tx.execute(
                            "UPDATE messages SET content = ?1, json = ?2 WHERE id = ?3",
                            params![updated_text, new_json, message_id],
                        );
                        let author_name = msg
                            .author
                            .global_name
                            .as_deref()
                            .unwrap_or(&msg.author.username);
                        let _ = tx.execute(
                            "DELETE FROM messages_fts WHERE message_id = ?1",
                            params![message_id],
                        );
                        let _ = tx.execute(
                            "INSERT INTO messages_fts (message_id, channel_id, author_name, content)
                             VALUES (?1, ?2, ?3, ?4)",
                            params![message_id, channel_id, author_name, updated_text],
                        );
                    }
                }
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit edit log tx failed: {e}"))
    }

    /// Marks a message as deleted locally (if logger enabled) or physically deletes it from cache.
    pub fn mark_message_deleted(
        &self,
        message_id: &str,
        keep_for_logger: bool,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        if keep_for_logger {
            let ts = now_unix_secs();
            conn.execute(
                "UPDATE messages SET deleted_locally = 1, deleted_at = ?1 WHERE id = ?2",
                params![ts, message_id],
            )
            .map_err(|e| format!("Failed to mark message deleted: {e}"))?;
        } else {
            let _ = conn.execute("DELETE FROM messages WHERE id = ?1", params![message_id]);
            let _ = conn.execute(
                "DELETE FROM messages_fts WHERE message_id = ?1",
                params![message_id],
            );
        }
        Ok(())
    }

    /// Loads persisted deleted message IDs and edit revision history for a channel.
    pub fn get_channel_message_logs(&self, channel_id: &str) -> Result<ChannelMessageLogs, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let mut logs = ChannelMessageLogs::default();

        {
            let mut stmt = conn
                .prepare_cached(
                    "SELECT id FROM messages WHERE channel_id = ?1 AND deleted_locally = 1",
                )
                .map_err(|e| format!("Query deleted logs failed: {e}"))?;
            let rows = stmt
                .query_map(params![channel_id], |row| row.get::<_, String>(0))
                .map_err(|e| format!("Map deleted logs failed: {e}"))?;
            for id in rows.flatten() {
                logs.deleted_ids.push(id);
            }
        }

        {
            let mut stmt = conn
                .prepare_cached(
                    "SELECT message_id, previous_content, edited_at
                     FROM message_edit_history
                     WHERE channel_id = ?1
                     ORDER BY id ASC",
                )
                .map_err(|e| format!("Query edit logs failed: {e}"))?;
            let rows = stmt
                .query_map(params![channel_id], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                })
                .map_err(|e| format!("Map edit logs failed: {e}"))?;
            for (msg_id, content, edited_at) in rows.flatten() {
                logs.edit_history
                    .entry(msg_id)
                    .or_default()
                    .push(EditRevision { content, edited_at });
            }
        }

        Ok(logs)
    }

    /// Purges all stored edit revisions and removes deleted-locally logged messages.
    pub fn clear_message_logs(&self) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start clear_message_logs tx failed: {e}"))?;
        let _ = tx.execute("DELETE FROM message_edit_history", []);
        let _ = tx.execute(
            "DELETE FROM messages_fts WHERE message_id IN (SELECT id FROM messages WHERE deleted_locally = 1)",
            [],
        );
        let _ = tx.execute("DELETE FROM messages WHERE deleted_locally = 1", []);
        tx.commit()
            .map_err(|e| format!("Commit clear_message_logs failed: {e}"))
    }

    /// Near-instant FTS5 full-text search across cached messages (optionally scoped to a channel).
    pub fn search_messages_fts(
        &self,
        query: &str,
        channel_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<LocalSearchHit>, String> {
        let cleaned: String = query
            .split_whitespace()
            .map(|tok| {
                let safe: String = tok
                    .chars()
                    .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
                    .collect();
                if safe.is_empty() {
                    String::new()
                } else {
                    format!("\"{safe}\"*")
                }
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" ");

        if cleaned.is_empty() {
            return Ok(Vec::new());
        }

        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let mut hits = Vec::new();

        if let Some(cid) = channel_id {
            let mut stmt = conn
                .prepare_cached(
                    "SELECT m.json, c.name
                     FROM messages_fts f
                     JOIN messages m ON m.id = f.message_id
                     LEFT JOIN channels c ON c.id = m.channel_id
                     WHERE messages_fts MATCH ?1 AND m.channel_id = ?2
                     ORDER BY m.id_num DESC
                     LIMIT ?3",
                )
                .map_err(|e| format!("Prepare FTS channel query failed: {e}"))?;
            let rows = stmt
                .query_map(params![cleaned, cid, limit as i64], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                })
                .map_err(|e| format!("FTS channel query failed: {e}"))?;
            for (raw, ch_name) in rows.flatten() {
                if let Ok(message) = serde_json::from_str::<Message>(&raw) {
                    hits.push(LocalSearchHit {
                        message,
                        channel_name: ch_name,
                    });
                }
            }
        } else {
            let mut stmt = conn
                .prepare_cached(
                    "SELECT m.json, c.name
                     FROM messages_fts f
                     JOIN messages m ON m.id = f.message_id
                     LEFT JOIN channels c ON c.id = m.channel_id
                     WHERE messages_fts MATCH ?1
                     ORDER BY m.id_num DESC
                     LIMIT ?2",
                )
                .map_err(|e| format!("Prepare FTS global query failed: {e}"))?;
            let rows = stmt
                .query_map(params![cleaned, limit as i64], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
                })
                .map_err(|e| format!("FTS global query failed: {e}"))?;
            for (raw, ch_name) in rows.flatten() {
                if let Ok(message) = serde_json::from_str::<Message>(&raw) {
                    hits.push(LocalSearchHit {
                        message,
                        channel_name: ch_name,
                    });
                }
            }
        }

        Ok(hits)
    }

    // --- Offline Action Queue ---

    pub fn enqueue_action(
        &self,
        action_type: &str,
        channel_id: &str,
        payload_json: &str,
        temp_id: Option<&str>,
    ) -> Result<PendingAction, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let created_at = now_unix_secs();
        conn.execute(
            "INSERT INTO pending_actions (action_type, channel_id, payload_json, temp_id, created_at, status)
             VALUES (?1, ?2, ?3, ?4, ?5, 'queued')",
            params![action_type, channel_id, payload_json, temp_id, created_at],
        )
        .map_err(|e| format!("Failed to enqueue offline action: {e}"))?;
        let id = conn.last_insert_rowid();
        Ok(PendingAction {
            id,
            action_type: action_type.to_string(),
            channel_id: channel_id.to_string(),
            payload_json: payload_json.to_string(),
            temp_id: temp_id.map(str::to_string),
            created_at,
            status: "queued".to_string(),
            last_error: None,
        })
    }

    pub fn list_pending_actions(&self) -> Result<Vec<PendingAction>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let mut stmt = conn
            .prepare_cached(
                "SELECT id, action_type, channel_id, payload_json, temp_id, created_at, status, last_error
                 FROM pending_actions
                 ORDER BY id ASC",
            )
            .map_err(|e| format!("Prepare list_pending_actions failed: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(PendingAction {
                    id: row.get(0)?,
                    action_type: row.get(1)?,
                    channel_id: row.get(2)?,
                    payload_json: row.get(3)?,
                    temp_id: row.get(4)?,
                    created_at: row.get(5)?,
                    status: row.get(6)?,
                    last_error: row.get(7)?,
                })
            })
            .map_err(|e| format!("Query pending actions failed: {e}"))?;
        Ok(rows.flatten().collect())
    }

    pub fn remove_pending_action(&self, action_id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.execute("DELETE FROM pending_actions WHERE id = ?1", params![action_id])
            .map_err(|e| format!("Delete pending action failed: {e}"))?;
        Ok(())
    }

    pub fn mark_pending_action_failed(&self, action_id: i64, error: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.execute(
            "UPDATE pending_actions SET status = 'failed', last_error = ?1 WHERE id = ?2",
            params![error, action_id],
        )
        .map_err(|e| format!("Update pending action failed: {e}"))?;
        Ok(())
    }

    // --- Local Message Bookmarks ---

    pub fn upsert_bookmark(&self, entry: &BookmarkEntry) -> Result<BookmarkEntry, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let created_at = if entry.created_at > 0 {
            entry.created_at
        } else {
            now_unix_secs()
        };
        conn.execute(
            "INSERT INTO bookmarks (message_id, channel_id, guild_id, channel_name, author_name, author_avatar, content, timestamp, note, tag, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(message_id) DO UPDATE SET
                note = excluded.note,
                tag = excluded.tag,
                content = excluded.content",
            params![
                entry.message_id,
                entry.channel_id,
                entry.guild_id,
                entry.channel_name,
                entry.author_name,
                entry.author_avatar,
                entry.content,
                entry.timestamp,
                entry.note,
                entry.tag,
                created_at
            ],
        )
        .map_err(|e| format!("Failed to save bookmark: {e}"))?;

        let mut saved = entry.clone();
        saved.created_at = created_at;
        Ok(saved)
    }

    pub fn remove_bookmark(&self, message_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.execute(
            "DELETE FROM bookmarks WHERE message_id = ?1",
            params![message_id],
        )
        .map_err(|e| format!("Failed to remove bookmark: {e}"))?;
        Ok(())
    }

    pub fn list_bookmarks(&self, query: Option<&str>) -> Result<Vec<BookmarkEntry>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let trimmed = query.unwrap_or("").trim().to_lowercase();
        let mut stmt = conn
            .prepare_cached(
                "SELECT message_id, channel_id, guild_id, channel_name, author_name, author_avatar, content, timestamp, note, tag, created_at
                 FROM bookmarks
                 ORDER BY created_at DESC",
            )
            .map_err(|e| format!("Prepare list_bookmarks failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(BookmarkEntry {
                    message_id: row.get(0)?,
                    channel_id: row.get(1)?,
                    guild_id: row.get(2)?,
                    channel_name: row.get(3)?,
                    author_name: row.get(4)?,
                    author_avatar: row.get(5)?,
                    content: row.get(6)?,
                    timestamp: row.get(7)?,
                    note: row.get(8)?,
                    tag: row.get(9)?,
                    created_at: row.get(10)?,
                })
            })
            .map_err(|e| format!("Query bookmarks failed: {e}"))?;

        let mut out = Vec::new();
        for b in rows.flatten() {
            if trimmed.is_empty()
                || b.content.to_lowercase().contains(&trimmed)
                || b.author_name.to_lowercase().contains(&trimmed)
                || b.channel_name.to_lowercase().contains(&trimmed)
                || b.note.to_lowercase().contains(&trimmed)
                || b.tag.to_lowercase().contains(&trimmed)
            {
                out.push(b);
            }
        }
        Ok(out)
    }

    // --- OpenGraph Cache ---

    pub fn get_opengraph(&self, url: &str) -> Result<Option<OpenGraphMeta>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.query_row(
            "SELECT url, title, description, image, site_name FROM opengraph_cache WHERE url = ?1",
            params![url],
            |row| {
                Ok(OpenGraphMeta {
                    url: row.get(0)?,
                    title: row.get(1)?,
                    description: row.get(2)?,
                    image: row.get(3)?,
                    site_name: row.get(4)?,
                })
            },
        )
        .optional()
        .map_err(|e| format!("Read opengraph cache failed: {e}"))
    }

    pub fn put_opengraph(&self, meta: &OpenGraphMeta) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let ts = now_unix_secs();
        conn.execute(
            "INSERT INTO opengraph_cache (url, title, description, image, site_name, fetched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(url) DO UPDATE SET
                title = excluded.title,
                description = excluded.description,
                image = excluded.image,
                site_name = excluded.site_name,
                fetched_at = excluded.fetched_at",
            params![
                meta.url,
                meta.title,
                meta.description,
                meta.image,
                meta.site_name,
                ts
            ],
        )
        .map_err(|e| format!("Write opengraph cache failed: {e}"))?;
        Ok(())
    }

    // --- CLI Channel Resolution & Listing ---

    pub fn list_cached_channels(
        &self,
        query: Option<&str>,
    ) -> Result<Vec<CachedChannelInfo>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let q = query.unwrap_or("").trim().to_lowercase();
        let mut stmt = conn
            .prepare_cached(
                "SELECT c.id, c.guild_id, g.name, c.name, c.kind, c.dm_username, c.dm_global_name
                 FROM channels c
                 LEFT JOIN guilds g ON g.id = c.guild_id
                 WHERE c.kind != 4
                 ORDER BY c.guild_id IS NOT NULL, g.name ASC, c.name ASC",
            )
            .map_err(|e| format!("Prepare list_cached_channels failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(CachedChannelInfo {
                    id: row.get(0)?,
                    guild_id: row.get(1)?,
                    guild_name: row.get(2)?,
                    name: row.get(3)?,
                    kind: row.get(4)?,
                    dm_username: row.get(5)?,
                    dm_global_name: row.get(6)?,
                })
            })
            .map_err(|e| format!("Query cached channels failed: {e}"))?;

        let mut out = Vec::new();
        for ch in rows.flatten() {
            if q.is_empty()
                || ch.name.to_lowercase().contains(&q)
                || ch
                    .guild_name
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&q)
                || ch
                    .dm_username
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&q)
                || ch
                    .dm_global_name
                    .as_deref()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&q)
                || ch.id == q
            {
                out.push(ch);
            }
        }
        Ok(out)
    }

    /// Resolves a CLI target: raw snowflake ID, `@username` (DM), or `#channel-name` (guild text channel).
    pub fn resolve_cli_target(&self, target: &str) -> Result<CachedChannelInfo, String> {
        let trimmed = target.trim();
        if trimmed.is_empty() {
            return Err("Target cannot be empty.".to_string());
        }

        // 1. Raw snowflake channel ID
        if trimmed.len() >= 16 && trimmed.chars().all(|c| c.is_ascii_digit()) {
            let channels = self.list_cached_channels(Some(trimmed))?;
            if let Some(found) = channels.into_iter().find(|c| c.id == trimmed) {
                return Ok(found);
            }
            return Ok(CachedChannelInfo {
                id: trimmed.to_string(),
                guild_id: None,
                guild_name: None,
                name: trimmed.to_string(),
                kind: 0,
                dm_username: None,
                dm_global_name: None,
            });
        }

        // 2. @username DM lookup
        if let Some(handle) = trimmed.strip_prefix('@') {
            let lower = handle.trim().to_lowercase();
            let channels = self.list_cached_channels(None)?;
            let dms: Vec<_> = channels.into_iter().filter(|c| c.guild_id.is_none()).collect();
            if let Some(exact) = dms.iter().find(|c| {
                c.dm_username
                    .as_deref()
                    .is_some_and(|u| u.eq_ignore_ascii_case(&lower))
                    || c.dm_global_name
                        .as_deref()
                        .is_some_and(|g| g.eq_ignore_ascii_case(&lower))
                    || c.name.eq_ignore_ascii_case(&lower)
            }) {
                return Ok(exact.clone());
            }
            if let Some(partial) = dms.into_iter().find(|c| {
                c.dm_username
                    .as_deref()
                    .is_some_and(|u| u.to_lowercase().contains(&lower))
                    || c.name.to_lowercase().contains(&lower)
            }) {
                return Ok(partial);
            }
            return Err(format!(
                "No cached DM found for '@{handle}'. Open Discclient once or pass a raw channel ID."
            ));
        }

        // 3. #channel-name lookup (also supports server/channel)
        let chan_query = trimmed.strip_prefix('#').unwrap_or(trimmed).to_lowercase();
        let channels = self.list_cached_channels(None)?;
        if let Some((guild_part, ch_part)) = chan_query.split_once('/') {
            if let Some(found) = channels.iter().find(|c| {
                c.name.eq_ignore_ascii_case(ch_part)
                    && c.guild_name
                        .as_deref()
                        .is_some_and(|g| g.to_lowercase().contains(guild_part))
            }) {
                return Ok(found.clone());
            }
        }
        if let Some(exact) = channels
            .iter()
            .find(|c| c.guild_id.is_some() && c.name.eq_ignore_ascii_case(&chan_query))
        {
            return Ok(exact.clone());
        }
        if let Some(partial) = channels
            .into_iter()
            .find(|c| c.guild_id.is_some() && c.name.to_lowercase().contains(&chan_query))
        {
            return Ok(partial);
        }

        Err(format!(
            "Could not resolve channel '{target}' in local cache. Run `discclient channels` to see cached IDs."
        ))
    }

    // --- Stats & Cleanup ---

    pub fn get_stats(&self) -> Result<CacheStats, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let count = |sql: &str| -> i64 {
            conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0)
        };
        let db_size_bytes = fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        Ok(CacheStats {
            db_size_bytes,
            message_count: count("SELECT COUNT(*) FROM messages"),
            channel_count: count("SELECT COUNT(*) FROM channels"),
            guild_count: count("SELECT COUNT(*) FROM guilds"),
            bookmark_count: count("SELECT COUNT(*) FROM bookmarks"),
            pending_action_count: count("SELECT COUNT(*) FROM pending_actions"),
            deleted_log_count: count("SELECT COUNT(*) FROM messages WHERE deleted_locally = 1"),
            edit_log_count: count("SELECT COUNT(*) FROM message_edit_history"),
        })
    }

    pub fn clear_cached_content(&self) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start clear cache tx failed: {e}"))?;
        let _ = tx.execute("DELETE FROM messages_fts", []);
        let _ = tx.execute("DELETE FROM messages", []);
        let _ = tx.execute("DELETE FROM opengraph_cache", []);
        tx.commit()
            .map_err(|e| format!("Commit clear cache tx failed: {e}"))
    }

    pub fn schedule_message(
        &self,
        channel_id: &str,
        channel_label: &str,
        content: &str,
        send_at_unix: i64,
    ) -> Result<crate::community::ScheduledMessageEntry, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.execute(
            "INSERT INTO scheduled_messages (channel_id, channel_label, content, send_at_unix)
             VALUES (?1, ?2, ?3, ?4)",
            params![channel_id, channel_label, content, send_at_unix],
        )
        .map_err(|e| format!("Failed scheduling message: {e}"))?;
        let id = conn.last_insert_rowid();
        Ok(crate::community::ScheduledMessageEntry {
            id,
            channel_id: channel_id.to_string(),
            channel_label: channel_label.to_string(),
            content: content.to_string(),
            send_at_unix,
        })
    }

    pub fn list_scheduled_messages(
        &self,
    ) -> Result<Vec<crate::community::ScheduledMessageEntry>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let mut stmt = conn
            .prepare(
                "SELECT id, channel_id, channel_label, content, send_at_unix
                 FROM scheduled_messages ORDER BY send_at_unix ASC",
            )
            .map_err(|e| format!("Prepare list_scheduled_messages failed: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(crate::community::ScheduledMessageEntry {
                    id: row.get(0)?,
                    channel_id: row.get(1)?,
                    channel_label: row.get(2)?,
                    content: row.get(3)?,
                    send_at_unix: row.get(4)?,
                })
            })
            .map_err(|e| format!("Query list_scheduled_messages failed: {e}"))?;
        let mut out = Vec::new();
        for r in rows.flatten() {
            out.push(r);
        }
        Ok(out)
    }

    pub fn delete_scheduled_message(&self, id: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        conn.execute("DELETE FROM scheduled_messages WHERE id = ?1", params![id])
            .map_err(|e| format!("Failed deleting scheduled message: {e}"))?;
        Ok(())
    }

    pub fn drain_due_scheduled_messages(
        &self,
        now_unix: i64,
    ) -> Result<Vec<crate::community::ScheduledMessageEntry>, String> {
        let mut conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let tx = conn
            .transaction()
            .map_err(|e| format!("Start drain_due tx failed: {e}"))?;
        let mut due = Vec::new();
        {
            let mut stmt = tx
                .prepare(
                    "SELECT id, channel_id, channel_label, content, send_at_unix
                     FROM scheduled_messages WHERE send_at_unix <= ?1 ORDER BY send_at_unix ASC",
                )
                .map_err(|e| format!("Prepare drain_due failed: {e}"))?;
            let rows = stmt
                .query_map(params![now_unix], |row| {
                    Ok(crate::community::ScheduledMessageEntry {
                        id: row.get(0)?,
                        channel_id: row.get(1)?,
                        channel_label: row.get(2)?,
                        content: row.get(3)?,
                        send_at_unix: row.get(4)?,
                    })
                })
                .map_err(|e| format!("Query drain_due failed: {e}"))?;
            for r in rows.flatten() {
                due.push(r);
            }
        }
        for item in &due {
            let _ = tx.execute(
                "DELETE FROM scheduled_messages WHERE id = ?1",
                params![item.id],
            );
        }
        tx.commit()
            .map_err(|e| format!("Commit drain_due tx failed: {e}"))?;
        Ok(due)
    }

    pub fn sample_messages_for_analytics(
        &self,
        limit: usize,
    ) -> Result<Vec<(String, String, String)>, String> {
        let conn = self.conn.lock().map_err(|_| "Cache DB mutex poisoned")?;
        let mut stmt = conn
            .prepare(
                "SELECT COALESCE(c.name, m.channel_id), m.content, m.timestamp
                 FROM messages m
                 LEFT JOIN channels c ON c.id = m.channel_id
                 WHERE m.deleted_locally = 0
                 ORDER BY m.id_num DESC
                 LIMIT ?1",
            )
            .map_err(|e| format!("Prepare analytics query failed: {e}"))?;
        let rows = stmt
            .query_map(params![limit as i64], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| format!("Query analytics failed: {e}"))?;
        let mut out = Vec::new();
        for r in rows.flatten() {
            out.push(r);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::discord::UserSummary;

    fn sample_msg(id: &str, channel_id: &str, author: &str, content: &str) -> Message {
        Message {
            id: id.to_string(),
            channel_id: channel_id.to_string(),
            guild_id: Some("9000".to_string()),
            application_id: None,
            author: UserSummary {
                id: "100".to_string(),
                username: author.to_string(),
                global_name: Some(author.to_string()),
                discriminator: "0".to_string(),
                avatar_url: "https://cdn.discordapp.com/embed/avatars/0.png".to_string(),
            },
            content: content.to_string(),
            timestamp: "2026-12-25T12:00:00.000Z".to_string(),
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
        }
    }

    #[test]
    fn upserts_dedups_and_orders_messages_by_snowflake() {
        let db = CacheDb::open_in_memory().unwrap();
        let m1 = sample_msg("100000000000000001", "55", "alice", "first");
        let m2 = sample_msg("100000000000000002", "55", "bob", "second");
        let m2_dup = sample_msg("100000000000000002", "55", "bob", "second updated");

        db.upsert_messages(&[m2, m1]).unwrap();
        db.upsert_messages(&[m2_dup]).unwrap();

        let loaded = db.get_channel_messages("55", 50, true).unwrap();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].id, "100000000000000001");
        assert_eq!(loaded[1].content, "second updated");
    }

    #[test]
    fn searches_messages_via_fts5() {
        let db = CacheDb::open_in_memory().unwrap();
        db.upsert_messages(&[
            sample_msg("1001", "c1", "alice", "Rust SQLite FTS5 indexing rocks"),
            sample_msg("1002", "c2", "bob", "Unrelated lunch chat"),
        ])
        .unwrap();

        let global = db.search_messages_fts("sqlite index", None, 20).unwrap();
        assert_eq!(global.len(), 1);
        assert_eq!(global[0].message.id, "1001");

        let scoped_empty = db.search_messages_fts("sqlite", Some("c2"), 20).unwrap();
        assert!(scoped_empty.is_empty());
    }

    #[test]
    fn offline_queue_preserves_strict_fifo_order() {
        let db = CacheDb::open_in_memory().unwrap();
        let a1 = db
            .enqueue_action("send_message", "c1", r#"{"content":"one"}"#, Some("tmp-1"))
            .unwrap();
        let a2 = db
            .enqueue_action("send_message", "c1", r#"{"content":"two"}"#, Some("tmp-2"))
            .unwrap();
        assert!(a2.id > a1.id);

        db.mark_pending_action_failed(a1.id, "network down").unwrap();
        let list = db.list_pending_actions().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, a1.id);
        assert_eq!(list[0].status, "failed");
        assert_eq!(list[1].id, a2.id);

        db.remove_pending_action(a1.id).unwrap();
        assert_eq!(db.list_pending_actions().unwrap().len(), 1);
    }

    #[test]
    fn persists_message_edit_and_delete_logs_and_clears() {
        let db = CacheDb::open_in_memory().unwrap();
        db.upsert_messages(&[sample_msg("5001", "c9", "alice", "original")])
            .unwrap();

        db.record_message_edit(
            "5001",
            "c9",
            "original",
            Some("edited text"),
            Some("2026-12-25T12:01:00Z"),
        )
        .unwrap();
        db.mark_message_deleted("5001", true).unwrap();

        let logs = db.get_channel_message_logs("c9").unwrap();
        assert_eq!(logs.deleted_ids, vec!["5001".to_string()]);
        assert_eq!(logs.edit_history["5001"].len(), 1);
        assert_eq!(logs.edit_history["5001"][0].content, "original");

        db.clear_message_logs().unwrap();
        let after = db.get_channel_message_logs("c9").unwrap();
        assert!(after.deleted_ids.is_empty());
        assert!(after.edit_history.is_empty());
    }

    #[test]
    fn bookmarks_crud_and_filtering() {
        let db = CacheDb::open_in_memory().unwrap();
        let entry = BookmarkEntry {
            message_id: "777".to_string(),
            channel_id: "c1".to_string(),
            guild_id: Some("g1".to_string()),
            channel_name: "#dev".to_string(),
            author_name: "Alice".to_string(),
            author_avatar: "https://cdn.discordapp.com/embed/avatars/0.png".to_string(),
            content: "Important deployment command".to_string(),
            timestamp: "2026-12-25T12:00:00Z".to_string(),
            note: "Prod release".to_string(),
            tag: "ops".to_string(),
            created_at: 0,
        };
        db.upsert_bookmark(&entry).unwrap();

        assert_eq!(db.list_bookmarks(Some("ops")).unwrap().len(), 1);
        assert_eq!(db.list_bookmarks(Some("nonexistent")).unwrap().len(), 0);

        db.remove_bookmark("777").unwrap();
        assert!(db.list_bookmarks(None).unwrap().is_empty());
    }

    #[test]
    fn resolves_cli_targets_across_id_dm_and_channel() {
        let db = CacheDb::open_in_memory().unwrap();
        let guilds = vec![GuildSummary {
            id: "111".to_string(),
            name: "Dev Server".to_string(),
            icon_url: None,
            owner_id: None,
            my_role_ids: Vec::new(),
            everyone_permissions: None,
            channels: vec![ChannelSummary {
                id: "222222222222222222".to_string(),
                guild_id: Some("111".to_string()),
                name: "dev-logs".to_string(),
                kind: 0,
                parent_id: None,
                position: 0,
                topic: None,
                can_view: true,
                last_message_id: None,
                permission_overwrites: Vec::new(),
            }],
            emojis: Vec::new(),
            roles: Vec::new(),
            stickers: Vec::new(),
        }];
        let dms = vec![DmChannel {
            id: "333333333333333333".to_string(),
            kind: 1,
            name: None,
            icon_url: None,
            recipients: vec![UserSummary {
                id: "444".to_string(),
                username: "tobster".to_string(),
                global_name: Some("TobSter".to_string()),
                discriminator: "0".to_string(),
                avatar_url: "https://cdn.discordapp.com/embed/avatars/0.png".to_string(),
            }],
            last_message_id: None,
            is_message_request: false,
        }];
        db.upsert_snapshot_metadata(&guilds, &dms).unwrap();

        assert_eq!(
            db.resolve_cli_target("#dev-logs").unwrap().id,
            "222222222222222222"
        );
        assert_eq!(
            db.resolve_cli_target("@tobster").unwrap().id,
            "333333333333333333"
        );
        assert_eq!(
            db.resolve_cli_target("999999999999999999").unwrap().id,
            "999999999999999999"
        );
    }

    #[test]
    fn persists_and_drains_due_scheduled_messages() {
        let db = CacheDb::open_in_memory().unwrap();
        let a = db
            .schedule_message("100", "#general", "Due now", 1_000)
            .unwrap();
        let b = db
            .schedule_message("100", "#general", "Later", 2_000)
            .unwrap();
        assert_eq!(db.list_scheduled_messages().unwrap().len(), 2);

        let due = db.drain_due_scheduled_messages(1_500).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].id, a.id);
        assert_eq!(due[0].content, "Due now");

        let remaining = db.list_scheduled_messages().unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, b.id);
    }
}
