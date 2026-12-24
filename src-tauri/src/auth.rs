use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, AUTHORIZATION, ORIGIN, REFERER, SET_COOKIE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const DISCORD_ME_URL: &str = "https://discord.com/api/v9/users/@me";
pub const DISCORD_LOGIN_URL: &str = "https://discord.com/login";
pub const WEBVIEW_CALLBACK_HOST: &str = "discclient.local";
const DISCORD_ORIGIN: &str = "https://discord.com";
const DISCORD_REFERER: &str = "https://discord.com/channels/@me";

/// Unified browser User-Agent shared identically across the login WebView, REST client,
/// Gateway WebSocket, and `X-Super-Properties` so Discord never sees a mid-session client switch.
#[cfg(target_os = "linux")]
pub const USER_AGENT: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";
#[cfg(target_os = "macos")]
pub const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";
#[cfg(target_os = "windows")]
pub const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);

pub fn client_properties_json() -> serde_json::Value {
    #[cfg(target_os = "linux")]
    let (os, browser, browser_version) = ("Linux", "Safari", "17.6");
    #[cfg(target_os = "macos")]
    let (os, browser, browser_version) = ("Mac OS X", "Safari", "17.6");
    #[cfg(target_os = "windows")]
    let (os, browser, browser_version) = ("Windows", "Chrome", "131.0.0.0");

    serde_json::json!({
        "os": os,
        "browser": browser,
        "device": "",
        "system_locale": "en-US",
        "browser_user_agent": USER_AGENT,
        "browser_version": browser_version,
        "os_version": "",
        "referrer": "",
        "referring_domain": "",
        "referrer_current": "",
        "referring_domain_current": "",
        "release_channel": "stable",
        "client_build_number": 351200,
        "client_event_source": null
    })
}

pub fn super_properties_header() -> String {
    STANDARD.encode(client_properties_json().to_string().as_bytes())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscordUser {
    pub id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub discriminator: String,
    pub avatar: Option<String>,
    pub avatar_url: String,
}

#[derive(Debug, Clone)]
pub struct ValidatedSession {
    pub token: String,
    pub user: DiscordUser,
    pub cookies: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum AuthError {
    EmptyToken(String),
    InvalidToken(String),
    Network(String),
    Storage(String),
}

#[derive(Debug, Deserialize)]
struct DiscordMeResponse {
    id: String,
    username: String,
    global_name: Option<String>,
    #[serde(default = "default_discriminator")]
    discriminator: String,
    avatar: Option<String>,
}

fn default_discriminator() -> String {
    "0".to_string()
}

pub fn build_shared_http_client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .cookie_store(true)
        .timeout(REQUEST_TIMEOUT)
        .pool_max_idle_per_host(10)
        .tcp_keepalive(Duration::from_secs(60))
        .build()
        .expect("failed to initialize shared HTTP client")
}

/// Strips surrounding whitespace, quotes, and accidental `Bearer `/`Bot ` prefixes.
pub fn normalize_token(raw: &str) -> String {
    let mut s = raw.trim();
    loop {
        let stripped = if s.len() >= 2
            && ((s.starts_with('"') && s.ends_with('"'))
                || (s.starts_with('\'') && s.ends_with('\'')))
        {
            s[1..s.len() - 1].trim()
        } else {
            break;
        };
        s = stripped;
    }

    for prefix in ["Bearer ", "bearer ", "Bot ", "bot "] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim();
            break;
        }
    }

    s.to_string()
}

pub fn decode_percent_encoded(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn build_avatar_url(id: &str, discriminator: &str, avatar: Option<&str>) -> String {
    if let Some(hash) = avatar.filter(|value| !value.is_empty() && *value != "0") {
        let ext = if hash.starts_with("a_") { "gif" } else { "png" };
        return format!("https://cdn.discordapp.com/avatars/{id}/{hash}.{ext}?size=128");
    }

    let index = if discriminator == "0" {
        let snowflake = id.parse::<u64>().unwrap_or(0);
        (snowflake >> 22) % 6
    } else {
        discriminator.parse::<u64>().unwrap_or(0) % 5
    };

    format!("https://cdn.discordapp.com/embed/avatars/{index}.png")
}

/// Validates a user token against Discord's `/users/@me` endpoint.
/// Only returns `AuthError::InvalidToken` on an explicit HTTP `401 Unauthorized` so
/// transient network/edge errors never wipe a valid saved session.
pub async fn validate_token(
    client: &reqwest::Client,
    raw_token: &str,
) -> Result<ValidatedSession, AuthError> {
    let token = normalize_token(raw_token);
    if token.is_empty() {
        return Err(AuthError::EmptyToken(
            "Please paste your Discord token.".to_string(),
        ));
    }

    let response = client
        .get(DISCORD_ME_URL)
        .header(AUTHORIZATION, &token)
        .header(ACCEPT, "*/*")
        .header(ACCEPT_LANGUAGE, "en-US,en;q=0.9")
        .header(ORIGIN, DISCORD_ORIGIN)
        .header(REFERER, DISCORD_REFERER)
        .header("X-Discord-Locale", "en-US")
        .header("X-Super-Properties", super_properties_header())
        .send()
        .await
        .map_err(|err| {
            eprintln!("[startup] GET /users/@me network error: {err:?}");
            if err.is_timeout() {
                AuthError::Network("Connection to Discord timed out. Please try again.".to_string())
            } else {
                AuthError::Network(
                    "Could not reach Discord. Check your internet connection and try again."
                        .to_string(),
                )
            }
        })?;

    let status = response.status();
    let dots = token.matches('.').count();
    eprintln!(
        "[startup] HTTP status from /users/@me: {} (token_len={}, dots={})",
        status.as_u16(),
        token.len(),
        dots
    );
    let cookies: Vec<String> = response
        .headers()
        .get_all(SET_COOKIE)
        .iter()
        .filter_map(|val| val.to_str().ok().map(str::to_string))
        .collect();

    match status {
        StatusCode::OK => {
            let me = response.json::<DiscordMeResponse>().await.map_err(|err| {
                eprintln!("[startup] failed to decode /users/@me JSON: {err:?}");
                AuthError::Network("Received an unexpected response from Discord.".to_string())
            })?;

            let avatar_url = build_avatar_url(&me.id, &me.discriminator, me.avatar.as_deref());
            let user = DiscordUser {
                id: me.id,
                username: me.username,
                global_name: me.global_name,
                discriminator: me.discriminator,
                avatar: me.avatar,
                avatar_url,
            };

            Ok(ValidatedSession {
                token,
                user,
                cookies,
            })
        }
        StatusCode::UNAUTHORIZED => {
            let body_text = response.text().await.unwrap_or_default();
            eprintln!(
                "[startup] /users/@me returned 401 Unauthorized: {}",
                body_text
            );
            Err(AuthError::InvalidToken(
                "Invalid or expired Discord token.".to_string(),
            ))
        }
        StatusCode::FORBIDDEN => {
            let body_text = response.text().await.unwrap_or_default();
            eprintln!("[startup] /users/@me returned 403 Forbidden: {body_text}");
            Err(AuthError::Network(
                "Discord blocked this request (HTTP 403). If you are using a VPN or proxy, try disabling it temporarily and retrying.".to_string(),
            ))
        }
        StatusCode::TOO_MANY_REQUESTS => Err(AuthError::Network(
            "Rate limited by Discord. Please wait a moment and try again.".to_string(),
        )),
        _ => {
            let body_text = response.text().await.unwrap_or_default();
            eprintln!(
                "[startup] /users/@me non-401 error (HTTP {}): {}",
                status.as_u16(),
                body_text
            );
            Err(AuthError::Network(format!(
                "Discord returned an unexpected status (HTTP {}).",
                status.as_u16()
            )))
        }
    }
}

/// Lightweight, non-invasive script attached to the single `"main"` window.
///
/// Completely inert on Discclient's own pages (`hostname !== 'discord.com'`).
/// When `"main"` navigates to `https://discord.com/login`:
/// - Adds a discreet `"← Back to Discclient"` button in the top-left corner so the user can
///   return to Discclient's sandwich login screen at any time.
/// - Captures a reference to `window.localStorage` before Discord deletes it, and once Discord
///   redirects to `/channels` or `/app` extracts the token (saved storageRef -> isolated iframe
///   localStorage -> webpack `getToken()` fallback) and hands it cleanly back to Rust via
///   `https://discclient.local/auth-callback#<source>:<token>`.
pub fn build_login_extraction_script() -> String {
    format!(
        r#"(function() {{
  if (window.location.hostname !== 'discord.com') return;
  if (window.__discclientSingleWindowHook) return;
  window.__discclientSingleWindowHook = true;

  var storageRef = null;
  try {{ storageRef = window.localStorage; }} catch (_) {{}}

  if (window.location.search.indexOf('discclient_add_account=1') !== -1) {{
    try {{
      if (storageRef) storageRef.removeItem('token');
    }} catch (_) {{}}
    try {{
      window.history.replaceState(null, '', '/login');
    }} catch (_) {{}}
  }}

  var sent = false;
  var ticks = 0;

  function mountBackButton() {{
    try {{
      if (!document.body || document.getElementById('discclient-back-pill')) return;
      var btn = document.createElement('button');
      btn.id = 'discclient-back-pill';
      btn.type = 'button';
      btn.textContent = '← Back to Discclient';
      btn.style.cssText = [
        'position:fixed',
        'top:14px',
        'left:14px',
        'z-index:2147483647',
        'padding:7px 12px',
        'border-radius:6px',
        'border:1px solid rgba(130,152,228,0.3)',
        'background:rgba(11,16,32,0.88)',
        'color:#e6ebff',
        'font:500 12.5px -apple-system,BlinkMacSystemFont,Inter,Segoe UI,sans-serif',
        'cursor:pointer',
        'backdrop-filter:blur(6px)',
        'box-shadow:0 6px 20px rgba(0,0,0,0.45)'
      ].join(';');
      btn.addEventListener('click', function() {{
        window.location.href = 'https://{WEBVIEW_CALLBACK_HOST}/cancel-login';
      }});
      document.body.appendChild(btn);
    }} catch (_) {{}}
  }}

  function showTransitionCover() {{
    try {{
      if (!document.body || document.getElementById('discclient-handoff-cover')) return;
      var cover = document.createElement('div');
      cover.id = 'discclient-handoff-cover';
      cover.textContent = 'Signing into Discclient…';
      cover.style.cssText = [
        'position:fixed',
        'inset:0',
        'z-index:2147483647',
        'background:#080f24',
        'color:#e8ecf8',
        'display:flex',
        'align-items:center',
        'justify-content:center',
        'font:500 15px -apple-system,BlinkMacSystemFont,Inter,Segoe UI,sans-serif'
      ].join(';');
      document.body.appendChild(cover);
    }} catch (_) {{}}
  }}

  function sendToken(raw, source) {{
    if (sent || typeof raw !== 'string') return false;
    var cleaned = raw.trim().replace(/^["']+|["']+$/g, '').trim();
    if (cleaned.length < 30) return false;
    sent = true;
    window.clearInterval(timer);
    showTransitionCover();
    window.location.href = 'https://{WEBVIEW_CALLBACK_HOST}/auth-callback#' + encodeURIComponent(source + ':' + cleaned);
    return true;
  }}

  function readToken() {{
    try {{
      var direct = storageRef ? storageRef.getItem('token') : null;
      if (direct && sendToken(direct, 'localStorage')) return true;
    }} catch (_) {{}}

    try {{
      if (document.body) {{
        var frame = document.createElement('iframe');
        frame.style.display = 'none';
        document.body.appendChild(frame);
        var tok = frame.contentWindow && frame.contentWindow.localStorage
          ? frame.contentWindow.localStorage.getItem('token')
          : null;
        frame.remove();
        if (tok && sendToken(tok, 'iframeStorage')) return true;
      }}
    }} catch (_) {{}}

    if (ticks >= 4 && ticks % 3 === 0) {{
      try {{
        if (Array.isArray(window.webpackChunkdiscord_app)) {{
          var req = null;
          window.webpackChunkdiscord_app.push([[Symbol('dc')], {{}}, function(r) {{ req = r; }}]);
          window.webpackChunkdiscord_app.pop();
          if (req && req.c) {{
            var keys = Object.keys(req.c);
            for (var i = 0; i < keys.length; i++) {{
              var exp = req.c[keys[i]] && req.c[keys[i]].exports;
              if (!exp) continue;
              var list = [exp, exp.default, exp.Z, exp.ZP];
              for (var j = 0; j < list.length; j++) {{
                if (list[j] && typeof list[j].getToken === 'function') {{
                  var wt = list[j].getToken();
                  if (wt && sendToken(wt, 'webpack')) return true;
                }}
              }}
            }}
          }}
        }}
      }} catch (_) {{}}
    }}

    return false;
  }}

  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', mountBackButton);
  }} else {{
    mountBackButton();
  }}

  var timer = window.setInterval(function() {{
    if (sent) return;
    mountBackButton();
    var p = (window.location && window.location.pathname) || '';
    if (!p.startsWith('/channels') && !p.startsWith('/app')) return;
    ticks++;
    readToken();
  }}, 400);
}})();"#
    )
}

pub fn parse_callback_fragment(fragment: &str) -> Option<(String, String)> {
    let decoded = decode_percent_encoded(fragment);
    let (source, raw_token) = match decoded.split_once(':') {
        Some((src, tok)) => (src.to_string(), tok),
        None => ("webview".to_string(), decoded.as_str()),
    };
    let cleaned = normalize_token(raw_token);
    if cleaned.is_empty() {
        return None;
    }
    Some((source, cleaned))
}

#[cfg(test)]
mod tests {
    use super::{build_avatar_url, decode_percent_encoded, normalize_token, parse_callback_fragment};

    #[test]
    fn normalizes_whitespace_quotes_and_prefixes() {
        assert_eq!(normalize_token("  \"abc.def.ghi\"  "), "abc.def.ghi");
        assert_eq!(normalize_token("'abc.def.ghi'"), "abc.def.ghi");
        assert_eq!(normalize_token("Bearer abc.def.ghi"), "abc.def.ghi");
        assert_eq!(normalize_token("Bot abc.def.ghi"), "abc.def.ghi");
        assert_eq!(normalize_token("   "), "");
    }

    #[test]
    fn builds_custom_and_default_avatar_urls() {
        assert_eq!(
            build_avatar_url("123456", "0", Some("hash123")),
            "https://cdn.discordapp.com/avatars/123456/hash123.png?size=128"
        );
        assert_eq!(
            build_avatar_url("123456", "0", Some("a_anim")),
            "https://cdn.discordapp.com/avatars/123456/a_anim.gif?size=128"
        );
        assert_eq!(
            build_avatar_url("0", "0", None),
            "https://cdn.discordapp.com/embed/avatars/0.png"
        );
        assert_eq!(
            build_avatar_url("123456", "1234", None),
            "https://cdn.discordapp.com/embed/avatars/4.png"
        );
    }

    #[test]
    fn decodes_and_parses_callback_fragment() {
        assert_eq!(decode_percent_encoded("a%3Ab%2Ec"), "a:b.c");
        let (source, token) =
            parse_callback_fragment("iframeStorage%3A%22tok.en.123%22").unwrap();
        assert_eq!(source, "iframeStorage");
        assert_eq!(token, "tok.en.123");
    }
}
