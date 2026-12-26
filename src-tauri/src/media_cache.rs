use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

const MIN_LIMIT_MB: u64 = 250;
const MAX_LIMIT_MB: u64 = 5120;
const MAX_SINGLE_FILE_BYTES: usize = 25 * 1024 * 1024; // 25 MB safety cap per cached asset

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaCacheStats {
    pub file_count: usize,
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub cache_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedMediaResult {
    pub local_path: String,
    pub data_url: String,
    pub size_bytes: u64,
    pub cache_hit: bool,
}

#[derive(Debug, Clone)]
struct CacheEntry {
    path: PathBuf,
    size_bytes: u64,
    last_used_ms: u64,
    content_type: String,
}

pub struct MediaCache {
    dir: PathBuf,
    max_bytes: AtomicU64,
    entries: Mutex<HashMap<String, CacheEntry>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Deterministic 128-bit FNV-1a hex key for a URL (no external hash crate needed).
pub fn url_cache_key(url: &str) -> String {
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    for &b in url.as_bytes() {
        h1 ^= b as u64;
        h1 = h1.wrapping_mul(0x100000001b3);
        h2 = h2.wrapping_mul(0x100000001b3);
        h2 ^= b as u64;
    }
    format!("{h1:016x}{h2:016x}")
}

fn ext_and_mime_for_url(url: &str, header_ct: Option<&str>) -> (&'static str, &'static str) {
    if let Some(ct) = header_ct {
        let lower = ct.to_ascii_lowercase();
        if lower.contains("image/webp") {
            return ("webp", "image/webp");
        }
        if lower.contains("image/png") {
            return ("png", "image/png");
        }
        if lower.contains("image/gif") {
            return ("gif", "image/gif");
        }
        if lower.contains("image/jpeg") || lower.contains("image/jpg") {
            return ("jpg", "image/jpeg");
        }
        if lower.contains("image/avif") {
            return ("avif", "image/avif");
        }
    }
    let clean = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if clean.ends_with(".webp") {
        ("webp", "image/webp")
    } else if clean.ends_with(".gif") {
        ("gif", "image/gif")
    } else if clean.ends_with(".jpg") || clean.ends_with(".jpeg") {
        ("jpg", "image/jpeg")
    } else if clean.ends_with(".avif") {
        ("avif", "image/avif")
    } else {
        ("png", "image/png")
    }
}

fn mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "webp" => "image/webp",
        "gif" => "image/gif",
        "jpg" | "jpeg" => "image/jpeg",
        "avif" => "image/avif",
        _ => "image/png",
    }
}

/// Restricts disk-cached fetches to Discord CDNs and known safe image/GIF hosts.
pub fn is_allowed_media_url(url: &str) -> bool {
    let trimmed = url.trim();
    let Some(rest) = trimmed.strip_prefix("https://") else {
        return false;
    };
    let host = rest
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        host.as_str(),
        "cdn.discordapp.com"
            | "media.discordapp.net"
            | "images-ext-1.discordapp.net"
            | "images-ext-2.discordapp.net"
            | "media.tenor.com"
            | "c.tenor.com"
            | "media1.tenor.com"
    ) || host.ends_with(".discordapp.com")
        || host.ends_with(".discordapp.net")
        || host.ends_with(".tenor.com")
}

impl MediaCache {
    pub fn new(app_data_dir: &Path, default_limit_mb: u64) -> Self {
        let dir = app_data_dir.join("media_cache");
        let _ = fs::create_dir_all(&dir);

        let clamped_mb = default_limit_mb.clamp(MIN_LIMIT_MB, MAX_LIMIT_MB);
        let mut map = HashMap::new();
        if let Ok(read_dir) = fs::read_dir(&dir) {
            for entry in read_dir.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                let modified_ms = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or_else(now_ms);
                map.insert(
                    stem.to_string(),
                    CacheEntry {
                        content_type: mime_from_path(&path).to_string(),
                        path,
                        size_bytes: meta.len(),
                        last_used_ms: modified_ms,
                    },
                );
            }
        }

        Self {
            dir,
            max_bytes: AtomicU64::new(clamped_mb * 1024 * 1024),
            entries: Mutex::new(map),
        }
    }

    pub fn stats(&self) -> MediaCacheStats {
        let guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let total_bytes: u64 = guard.values().map(|e| e.size_bytes).sum();
        MediaCacheStats {
            file_count: guard.len(),
            total_bytes,
            max_bytes: self.max_bytes.load(Ordering::Relaxed),
            cache_dir: self.dir.to_string_lossy().to_string(),
        }
    }

    pub fn set_limit_mb(&self, limit_mb: u64) -> MediaCacheStats {
        let clamped = limit_mb.clamp(MIN_LIMIT_MB, MAX_LIMIT_MB);
        self.max_bytes
            .store(clamped * 1024 * 1024, Ordering::Relaxed);
        self.evict_if_needed();
        self.stats()
    }

    pub fn clear(&self) -> Result<MediaCacheStats, String> {
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        for entry in guard.values() {
            let _ = fs::remove_file(&entry.path);
        }
        guard.clear();
        drop(guard);
        Ok(self.stats())
    }

    pub fn put_bytes(&self, url: &str, bytes: &[u8], content_type: Option<&str>) -> Result<PathBuf, String> {
        if bytes.len() > MAX_SINGLE_FILE_BYTES {
            return Err("Media asset exceeds 25 MB cache limit.".to_string());
        }
        let _ = fs::create_dir_all(&self.dir);
        let key = url_cache_key(url);
        let (ext, mime) = ext_and_mime_for_url(url, content_type);
        let path = self.dir.join(format!("{key}.{ext}"));
        let tmp = self.dir.join(format!("{key}.{ext}.tmp"));
        fs::write(&tmp, bytes).map_err(|e| format!("Failed writing media cache file: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("Failed committing media cache file: {e}"))?;

        {
            let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
            guard.insert(
                key,
                CacheEntry {
                    path: path.clone(),
                    size_bytes: bytes.len() as u64,
                    last_used_ms: now_ms(),
                    content_type: mime.to_string(),
                },
            );
        }
        self.evict_if_needed();
        Ok(path)
    }

    pub fn get_bytes(&self, url: &str) -> Option<(PathBuf, Vec<u8>, String)> {
        let key = url_cache_key(url);
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let entry = guard.get_mut(&key)?;
        match fs::read(&entry.path) {
            Ok(bytes) => {
                entry.last_used_ms = now_ms();
                Some((entry.path.clone(), bytes, entry.content_type.clone()))
            }
            Err(_) => {
                guard.remove(&key);
                None
            }
        }
    }

    pub async fn fetch_or_get(
        &self,
        http: &reqwest::Client,
        url: &str,
    ) -> Result<CachedMediaResult, String> {
        if !is_allowed_media_url(url) {
            return Err("URL host is not eligible for local media disk cache.".to_string());
        }

        if let Some((path, bytes, mime)) = self.get_bytes(url) {
            let b64 = STANDARD.encode(&bytes);
            return Ok(CachedMediaResult {
                local_path: path.to_string_lossy().to_string(),
                data_url: format!("data:{mime};base64,{b64}"),
                size_bytes: bytes.len() as u64,
                cache_hit: true,
            });
        }

        let resp = http
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Failed to download media: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Media CDN returned HTTP {}", resp.status().as_u16()));
        }
        let header_ct = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(String::from);
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading media bytes: {e}"))?;
        let (_, mime) = ext_and_mime_for_url(url, header_ct.as_deref());
        let path = self.put_bytes(url, &bytes, header_ct.as_deref())?;
        let b64 = STANDARD.encode(&bytes);
        Ok(CachedMediaResult {
            local_path: path.to_string_lossy().to_string(),
            data_url: format!("data:{mime};base64,{b64}"),
            size_bytes: bytes.len() as u64,
            cache_hit: false,
        })
    }

    fn evict_if_needed(&self) {
        let limit = self.max_bytes.load(Ordering::Relaxed);
        let mut guard = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let mut total: u64 = guard.values().map(|e| e.size_bytes).sum();
        if total <= limit {
            return;
        }
        let target = (limit * 9) / 10;
        let mut ordered: Vec<(String, u64, u64, PathBuf)> = guard
            .iter()
            .map(|(k, v)| (k.clone(), v.last_used_ms, v.size_bytes, v.path.clone()))
            .collect();
        ordered.sort_by_key(|item| item.1);

        for (key, _, size, path) in ordered {
            if total <= target {
                break;
            }
            let _ = fs::remove_file(&path);
            guard.remove(&key);
            total = total.saturating_sub(size);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("discclient-mc-{name}-{}", now_ms()));
        let _ = fs::create_dir_all(&p);
        p
    }

    #[test]
    fn puts_gets_updates_lru_and_evicts_over_limit() {
        let dir = temp_dir("lru");
        let cache = MediaCache::new(&dir, MIN_LIMIT_MB);
        // Override limit to 100 bytes directly for deterministic eviction testing.
        cache.max_bytes.store(100, Ordering::Relaxed);

        let u1 = "https://cdn.discordapp.com/avatars/1/a.png";
        let u2 = "https://cdn.discordapp.com/avatars/2/b.png";
        let u3 = "https://cdn.discordapp.com/avatars/3/c.png";

        cache.put_bytes(u1, &[1u8; 45], Some("image/png")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        cache.put_bytes(u2, &[2u8; 45], Some("image/png")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Touch u1 so u2 becomes the least-recently-used item!
        assert!(cache.get_bytes(u1).is_some());
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Inserting u3 (45 bytes) pushes total to 135 > 100 -> u2 must be evicted.
        cache.put_bytes(u3, &[3u8; 45], Some("image/png")).unwrap();

        assert!(cache.get_bytes(u2).is_none());
        assert!(cache.get_bytes(u1).is_some());
        assert!(cache.get_bytes(u3).is_some());
        assert!(cache.stats().total_bytes <= 100);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_allowed_media_hosts_and_clears_cache() {
        assert!(is_allowed_media_url(
            "https://cdn.discordapp.com/icons/123/abc.webp?size=128"
        ));
        assert!(is_allowed_media_url(
            "https://media.tenor.com/abc/test.gif"
        ));
        assert!(!is_allowed_media_url("http://127.0.0.1/secret.png"));
        assert!(!is_allowed_media_url("https://evil.example.com/a.png"));

        let dir = temp_dir("clear");
        let cache = MediaCache::new(&dir, 512);
        cache
            .put_bytes(
                "https://cdn.discordapp.com/emojis/1.webp",
                b"webp-bytes",
                Some("image/webp"),
            )
            .unwrap();
        assert_eq!(cache.stats().file_count, 1);
        let cleared = cache.clear().unwrap();
        assert_eq!(cleared.file_count, 0);
        assert_eq!(cleared.total_bytes, 0);
        let _ = fs::remove_dir_all(&dir);
    }
}
