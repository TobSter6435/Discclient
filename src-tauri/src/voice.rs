use crate::discord::VoiceStateInfo;
use crate::gateway::GatewayManager;
use aes_gcm::{Aes256Gcm, Nonce as AesNonce};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{SampleFormat, Stream, StreamConfig};
use davey::{DaveSession, MediaType, ProposalsOperationType, DAVE_PROTOCOL_VERSION};
use futures_util::{SinkExt, StreamExt};
use nnnoiseless::DenoiseState;
use opus::{Application, Bitrate, Channels, Decoder, Encoder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::Cursor;
use std::net::{SocketAddr, ToSocketAddrs};
use std::num::NonZeroU16;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use tauri::async_runtime::JoinHandle;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Emitter, Manager};
use tokio::net::UdpSocket;
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio_tungstenite::tungstenite::Message as WsMessage;

const MAIN_WINDOW_LABEL: &str = "main";
const VOICE_STATUS_EVENT: &str = "voice-status";
const VOICE_SPEAKING_EVENT: &str = "voice-speaking";
const MIC_LEVEL_EVENT: &str = "mic-level";

pub const VOICE_SAMPLE_RATE: u32 = 48_000;
pub const OPUS_FRAME_SAMPLES: usize = 960; // 20ms @ 48kHz
pub const RNNOISE_FRAME_SAMPLES: usize = 480; // 10ms @ 48kHz
const MAX_SOUNDBOARD_BYTES: usize = 10 * 1024 * 1024;
const MAX_SOUNDBOARD_SECONDS: usize = 30;

pub const MODE_XCHACHA20_RTPSIZE: &str = "aead_xchacha20_poly1305_rtpsize";
pub const MODE_AES256_GCM_RTPSIZE: &str = "aead_aes256_gcm_rtpsize";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceCipherMode {
    AeadXChaCha20Poly1305RtpSize,
    AeadAes256GcmRtpSize,
}

impl VoiceCipherMode {
    pub fn as_discord_str(&self) -> &'static str {
        match self {
            Self::AeadXChaCha20Poly1305RtpSize => MODE_XCHACHA20_RTPSIZE,
            Self::AeadAes256GcmRtpSize => MODE_AES256_GCM_RTPSIZE,
        }
    }

    pub fn from_discord_str(s: &str) -> Option<Self> {
        match s {
            MODE_XCHACHA20_RTPSIZE => Some(Self::AeadXChaCha20Poly1305RtpSize),
            MODE_AES256_GCM_RTPSIZE => Some(Self::AeadAes256GcmRtpSize),
            _ => None,
        }
    }
}

/// Selects the strongest modern AEAD RTP-size cipher supported by Discord Voice Gateway v8.
/// Explicitly avoids deprecated `xsalsa20_poly1305*` modes.
pub fn select_encryption_mode(offered: &[String]) -> Option<VoiceCipherMode> {
    if offered.iter().any(|m| m == MODE_XCHACHA20_RTPSIZE) {
        return Some(VoiceCipherMode::AeadXChaCha20Poly1305RtpSize);
    }
    if offered.iter().any(|m| m == MODE_AES256_GCM_RTPSIZE) {
        return Some(VoiceCipherMode::AeadAes256GcmRtpSize);
    }
    None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceInfo {
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceList {
    pub backend: String,
    pub sample_rate: u32,
    pub inputs: Vec<AudioDeviceInfo>,
    pub outputs: Vec<AudioDeviceInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserAudioSettings {
    /// 0.0..=4.0 (0% to 400% with studio dynamic limiter above 100%)
    pub volume: f32,
    pub muted: bool,
}

impl Default for UserAudioSettings {
    fn default() -> Self {
        Self {
            volume: 1.0,
            muted: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct VoiceConfig {
    pub input_device: Option<String>,
    pub output_device: Option<String>,
    /// 0.0..=2.0
    pub input_volume: f32,
    /// Clean studio mic boost in dB (0.0..=18.0 dB), applied after RNNoise via soft-knee limiter.
    pub input_boost_db: f32,
    /// 0.0..=2.0
    pub output_volume: f32,
    /// "vad" | "ptt"
    pub input_mode: String,
    /// dBFS threshold in [-80.0, -5.0]
    pub vad_threshold_db: f32,
    pub vad_auto_sensitivity: bool,
    pub ptt_release_ms: u32,
    /// "off" | "rnnoise"
    pub noise_suppression: String,
    pub echo_cancellation: bool,
    pub auto_gain_control: bool,
    pub attenuation: bool,
    /// 0.0..=1.5
    pub soundboard_volume: f32,
    pub bitrate_kbps: u32,
}

impl Default for VoiceConfig {
    fn default() -> Self {
        Self {
            input_device: None,
            output_device: None,
            input_volume: 1.0,
            input_boost_db: 0.0,
            output_volume: 1.0,
            input_mode: "vad".to_string(),
            vad_threshold_db: -48.0,
            vad_auto_sensitivity: true,
            ptt_release_ms: 160,
            noise_suppression: "rnnoise".to_string(),
            echo_cancellation: true,
            auto_gain_control: true,
            attenuation: false,
            soundboard_volume: 0.85,
            bitrate_kbps: 64,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceDiagnostics {
    pub state: String,
    pub guild_id: Option<String>,
    pub channel_id: Option<String>,
    pub channel_name: Option<String>,
    pub self_mute: bool,
    pub self_deaf: bool,
    pub self_video: bool,
    pub self_stream: bool,
    pub backend: String,
    pub sample_rate: u32,
    pub input_device: String,
    pub output_device: String,
    pub region: Option<String>,
    pub ping_ms: Option<u64>,
    pub packet_loss_pct: f32,
    pub codec: String,
    pub bitrate_kbps: u32,
    pub encryption_mode: Option<String>,
    pub noise_suppression: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VoiceSpeakingEvent {
    pub user_id: String,
    pub ssrc: u32,
    pub speaking: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MicLevelEvent {
    pub db: f32,
    pub rms: f32,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SoundboardClip {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub category: String,
    pub file_name: String,
    pub duration_ms: u32,
    #[serde(default = "default_clip_volume")]
    pub volume: f32,
    pub hotkey: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommunitySound {
    pub id: String,
    pub title: String,
    pub category: String,
    pub author: String,
    pub thumbnail_url: Option<String>,
    pub audio_url: String,
    pub source: String,
}

fn default_clip_volume() -> f32 {
    1.0
}

#[derive(Debug, Clone, Copy)]
pub enum VoiceChime {
    Join,
    Leave,
    Mute,
    Unmute,
    Deafen,
    Undeafen,
    PttOn,
}

// --- AEAD RTP Packet Crypto & IP Discovery ---

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecryptedRtpPacket {
    pub ssrc: u32,
    pub seq: u16,
    pub timestamp: u32,
    pub payload: Vec<u8>,
}

/// Encrypts an Opus frame into a Discord Voice v8 AEAD RTP-size packet:
/// `RTP_HEADER(12) || AEAD_CIPHERTEXT_AND_TAG || NONCE_COUNTER_BE(4)`.
pub fn encrypt_rtp_packet(
    mode: VoiceCipherMode,
    secret_key: &[u8; 32],
    seq: u16,
    timestamp: u32,
    ssrc: u32,
    nonce_counter: u32,
    opus_payload: &[u8],
) -> Result<Vec<u8>, String> {
    let mut header = [0u8; 12];
    header[0] = 0x80; // V=2, P=0, X=0, CC=0
    header[1] = 0x78; // PT=120 (Opus)
    header[2..4].copy_from_slice(&seq.to_be_bytes());
    header[4..8].copy_from_slice(&timestamp.to_be_bytes());
    header[8..12].copy_from_slice(&ssrc.to_be_bytes());

    let counter_bytes = nonce_counter.to_be_bytes();
    let payload = Payload {
        msg: opus_payload,
        aad: &header,
    };

    let ciphertext = match mode {
        VoiceCipherMode::AeadXChaCha20Poly1305RtpSize => {
            let mut nonce = [0u8; 24];
            nonce[..4].copy_from_slice(&counter_bytes);
            let cipher = XChaCha20Poly1305::new(secret_key.into());
            cipher
                .encrypt(XNonce::from_slice(&nonce), payload)
                .map_err(|_| "XChaCha20-Poly1305 encrypt failed".to_string())?
        }
        VoiceCipherMode::AeadAes256GcmRtpSize => {
            let mut nonce = [0u8; 12];
            nonce[..4].copy_from_slice(&counter_bytes);
            let cipher = Aes256Gcm::new(secret_key.into());
            cipher
                .encrypt(AesNonce::from_slice(&nonce), payload)
                .map_err(|_| "AES-256-GCM encrypt failed".to_string())?
        }
    };

    let mut out = Vec::with_capacity(12 + ciphertext.len() + 4);
    out.extend_from_slice(&header);
    out.extend_from_slice(&ciphertext);
    out.extend_from_slice(&counter_bytes);
    Ok(out)
}

/// Decrypts an incoming Discord Voice v8 AEAD RTP-size packet.
/// Per Discord's `rtpsize` spec, the fixed RTP header, CSRC list, and 4-byte extension preamble
/// (if X bit is set) are authenticated as AAD; the encrypted extension body (if any) is stripped
/// after decryption to return the raw Opus frame.
pub fn decrypt_rtp_packet(
    mode: VoiceCipherMode,
    secret_key: &[u8; 32],
    packet: &[u8],
) -> Result<DecryptedRtpPacket, String> {
    if packet.len() < 12 + 16 + 4 {
        return Err("RTP packet too short".to_string());
    }
    // Ignore RTCP control packets (PT 200..=204)
    let pt = packet[1] & 0x7f;
    if (72..=76).contains(&pt) {
        return Err("RTCP packet ignored".to_string());
    }

    let cc = (packet[0] & 0x0f) as usize;
    let has_ext = (packet[0] & 0x10) != 0;
    let has_padding = (packet[0] & 0x20) != 0;
    let seq = u16::from_be_bytes([packet[2], packet[3]]);
    let timestamp = u32::from_be_bytes([packet[4], packet[5], packet[6], packet[7]]);
    let ssrc = u32::from_be_bytes([packet[8], packet[9], packet[10], packet[11]]);

    let mut aad_end = 12 + cc * 4;
    let mut ext_words = 0usize;
    if has_ext {
        if packet.len() < aad_end + 4 + 16 + 4 {
            return Err("RTP extension truncated".to_string());
        }
        ext_words = u16::from_be_bytes([packet[aad_end + 2], packet[aad_end + 3]]) as usize;
        aad_end += 4;
    }

    if packet.len() < aad_end + 16 + 4 {
        return Err("RTP ciphertext truncated".to_string());
    }

    let aad = &packet[..aad_end];
    let ciphertext = &packet[aad_end..packet.len() - 4];
    let counter_bytes = &packet[packet.len() - 4..];

    let payload = Payload {
        msg: ciphertext,
        aad,
    };

    let plaintext = match mode {
        VoiceCipherMode::AeadXChaCha20Poly1305RtpSize => {
            let mut nonce = [0u8; 24];
            nonce[..4].copy_from_slice(counter_bytes);
            let cipher = XChaCha20Poly1305::new(secret_key.into());
            cipher
                .decrypt(XNonce::from_slice(&nonce), payload)
                .map_err(|_| "XChaCha20-Poly1305 decrypt/auth failed".to_string())?
        }
        VoiceCipherMode::AeadAes256GcmRtpSize => {
            let mut nonce = [0u8; 12];
            nonce[..4].copy_from_slice(counter_bytes);
            let cipher = Aes256Gcm::new(secret_key.into());
            cipher
                .decrypt(AesNonce::from_slice(&nonce), payload)
                .map_err(|_| "AES-256-GCM decrypt/auth failed".to_string())?
        }
    };

    let ext_body_len = ext_words * 4;
    if plaintext.len() < ext_body_len {
        return Err("RTP decrypted extension body invalid".to_string());
    }
    let mut end_idx = plaintext.len();
    if has_padding && end_idx > ext_body_len {
        let pad_len = plaintext[end_idx - 1] as usize;
        if pad_len > 0 && end_idx - ext_body_len >= pad_len {
            end_idx -= pad_len;
        }
    }
    let opus_payload = plaintext[ext_body_len..end_idx].to_vec();

    Ok(DecryptedRtpPacket {
        ssrc,
        seq,
        timestamp,
        payload: opus_payload,
    })
}

/// Encodes a 74-byte Discord Voice UDP IP Discovery request packet.
pub fn encode_ip_discovery_request(ssrc: u32) -> [u8; 74] {
    let mut pkt = [0u8; 74];
    pkt[0..2].copy_from_slice(&1u16.to_be_bytes()); // Type = 0x0001 Request
    pkt[2..4].copy_from_slice(&70u16.to_be_bytes()); // Length = 70
    pkt[4..8].copy_from_slice(&ssrc.to_be_bytes());
    pkt
}

/// Decodes a 74-byte Discord Voice UDP IP Discovery response into `(ip, port)`.
pub fn decode_ip_discovery_response(pkt: &[u8]) -> Result<(String, u16), String> {
    if pkt.len() < 74 {
        return Err("IP discovery response too short".to_string());
    }
    let msg_type = u16::from_be_bytes([pkt[0], pkt[1]]);
    if msg_type != 2 {
        return Err(format!("Unexpected IP discovery type: {msg_type}"));
    }
    let ip_slice = &pkt[8..72];
    let nul_pos = ip_slice.iter().position(|&b| b == 0).unwrap_or(ip_slice.len());
    let ip = std::str::from_utf8(&ip_slice[..nul_pos])
        .map_err(|_| "Invalid UTF-8 in IP discovery response".to_string())?
        .to_string();
    let port = u16::from_be_bytes([pkt[72], pkt[73]]);
    if ip.is_empty() || port == 0 {
        return Err("Empty address/port in IP discovery response".to_string());
    }
    Ok((ip, port))
}

// --- DSP Helpers: RNNoise, VAD dB, Resampling, Soft-Clip Mixer, Chime Synthesis ---

pub fn rms_to_db(samples: &[f32]) -> (f32, f32) {
    if samples.is_empty() {
        return (-96.0, 0.0);
    }
    let sum_sq: f32 = samples.iter().map(|s| s * s).sum();
    let rms = (sum_sq / samples.len() as f32).sqrt();
    let db = if rms <= 1e-5 {
        -96.0
    } else {
        (20.0 * rms.log10()).clamp(-96.0, 0.0)
    };
    (db, rms)
}

/// Soft-clips mixed PCM safely into `[-1.0, 1.0]` without harsh digital distortion.
#[inline]
pub fn soft_clip(sample: f32) -> f32 {
    if sample.abs() <= 0.85 {
        sample
    } else {
        sample.tanh()
    }
}

/// Per-channel state for our studio-grade dynamic boost (smooth compressor + soft-knee limiter).
#[derive(Debug, Clone, Default)]
pub struct DynamicBoostState {
    pub envelope: f32,
}

/// Applies clean volume boost (up to 400% / +18 dB) without destroying audio quality:
/// - Smooth fast-attack (~1.4 ms) / gentle-release (~85 ms) peak envelope follower.
/// - Transparent below -6 dBFS (0.50), smooth 4:1 compression above -6 dBFS, and a
///   soft-knee ceiling at 0.94 so quiet voices get punchy & loud while peaks never clip harshly.
pub fn apply_clean_voice_boost(
    samples: &mut [f32],
    linear_gain: f32,
    state: &mut DynamicBoostState,
) {
    let gain = linear_gain.clamp(0.0, 8.5);
    if (gain - 1.0).abs() < 0.001 {
        return;
    }
    if gain < 1.0 {
        for s in samples.iter_mut() {
            *s *= gain;
        }
        return;
    }

    const ATTACK: f32 = 0.015;
    const RELEASE: f32 = 0.00025;
    const THRESHOLD: f32 = 0.50;
    const CEILING: f32 = 0.94;

    for s in samples.iter_mut() {
        let boosted = *s * gain;
        let abs_v = boosted.abs();
        if abs_v > state.envelope {
            state.envelope += (abs_v - state.envelope) * ATTACK;
        } else {
            state.envelope += (abs_v - state.envelope) * RELEASE;
        }

        let target_gain = if state.envelope <= THRESHOLD {
            1.0
        } else {
            // Smooth 4:1 compression above threshold, smoothly capped under CEILING.
            let compressed_peak = THRESHOLD + (state.envelope - THRESHOLD) * 0.25;
            let capped_peak = compressed_peak.min(CEILING);
            (capped_peak / state.envelope).clamp(0.05, 1.0)
        };

        let shaped = boosted * target_gain;
        *s = if shaped.abs() <= CEILING {
            shaped
        } else {
            shaped.signum() * (CEILING + (shaped.abs() - CEILING).tanh() * (1.0 - CEILING))
        };
    }
}

pub fn db_to_linear(db: f32) -> f32 {
    10f32.powf(db.clamp(0.0, 18.0) / 20.0)
}

/// Runs RNNoise (`nnnoiseless`) on a 960-sample (20ms @ 48kHz) frame in two 480-sample halves.
pub fn process_rnnoise_960(denoiser: &mut DenoiseState, frame: &mut [f32; OPUS_FRAME_SAMPLES]) -> f32 {
    let mut input_scaled = [0.0f32; RNNOISE_FRAME_SAMPLES];
    let mut output_scaled = [0.0f32; RNNOISE_FRAME_SAMPLES];
    let mut vad_max = 0.0f32;

    for chunk_idx in 0..2 {
        let start = chunk_idx * RNNOISE_FRAME_SAMPLES;
        for i in 0..RNNOISE_FRAME_SAMPLES {
            input_scaled[i] = (frame[start + i] * 32768.0).clamp(-32768.0, 32767.0);
        }
        let vad = denoiser.process_frame(&mut output_scaled, &input_scaled);
        if vad > vad_max {
            vad_max = vad;
        }
        for i in 0..RNNOISE_FRAME_SAMPLES {
            frame[start + i] = (output_scaled[i] / 32768.0).clamp(-1.0, 1.0);
        }
    }
    vad_max
}

/// Phase-continuous linear resampler carrying fractional phase & previous sample
/// across audio callback boundaries so non-48kHz devices never crackle at block edges.
pub struct ContinuousResampler {
    src_rate: u32,
    dst_rate: u32,
    phase: f64,
    prev_sample: f32,
    has_prev: bool,
}

impl ContinuousResampler {
    pub fn new(src_rate: u32, dst_rate: u32) -> Self {
        Self {
            src_rate: src_rate.max(1),
            dst_rate: dst_rate.max(1),
            phase: 0.0,
            prev_sample: 0.0,
            has_prev: false,
        }
    }

    pub fn process(&mut self, input: &[f32]) -> Vec<f32> {
        if input.is_empty() {
            return Vec::new();
        }
        if self.src_rate == self.dst_rate {
            self.prev_sample = *input.last().unwrap_or(&0.0);
            self.has_prev = true;
            return input.to_vec();
        }

        let step = self.src_rate as f64 / self.dst_rate as f64;
        let est_len = ((input.len() as f64) / step).ceil() as usize + 2;
        let mut out = Vec::with_capacity(est_len);

        let n = input.len() as f64;
        while self.phase < n {
            let idx = self.phase.floor() as isize;
            let frac = (self.phase - (idx as f64)) as f32;
            let a = if idx < 0 {
                if self.has_prev {
                    self.prev_sample
                } else {
                    input[0]
                }
            } else {
                input[idx as usize]
            };
            let b_idx = idx + 1;
            let b = if b_idx < 0 {
                a
            } else if (b_idx as usize) < input.len() {
                input[b_idx as usize]
            } else {
                input[input.len() - 1]
            };
            out.push(a + (b - a) * frac);
            self.phase += step;
        }

        self.phase -= n;
        self.prev_sample = input[input.len() - 1];
        self.has_prev = true;
        out
    }
}

/// Linearly resamples mono `f32` audio from `src_rate` to `dst_rate`.
pub fn resample_mono_linear(input: &[f32], src_rate: u32, dst_rate: u32) -> Vec<f32> {
    if input.is_empty() || src_rate == 0 || dst_rate == 0 {
        return Vec::new();
    }
    if src_rate == dst_rate {
        return input.to_vec();
    }
    let ratio = src_rate as f64 / dst_rate as f64;
    let out_len = ((input.len() as f64) / ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src_pos = i as f64 * ratio;
        let idx = src_pos.floor() as usize;
        let frac = (src_pos - idx as f64) as f32;
        let s0 = input[idx.min(input.len() - 1)];
        let s1 = input[(idx + 1).min(input.len() - 1)];
        out.push(s0 + (s1 - s0) * frac);
    }
    out
}

/// Mixes multiple per-user buffers with independent `0.0..=2.0` volume & mute flags,
/// plus optional soundboard PCM, applying soft-clip protection.
#[allow(dead_code)]
pub fn mix_audio_frames(
    user_frames: &[(&[f32], UserAudioSettings)],
    soundboard_slice: &[f32],
    soundboard_volume: f32,
    master_volume: f32,
    out: &mut [f32],
) {
    out.fill(0.0);
    for (samples, settings) in user_frames {
        if settings.muted || settings.volume <= 0.001 {
            continue;
        }
        let gain = settings.volume.clamp(0.0, 2.0);
        for (dst, &src) in out.iter_mut().zip(samples.iter()) {
            *dst += src * gain;
        }
    }
    if !soundboard_slice.is_empty() && soundboard_volume > 0.001 {
        let sb_gain = soundboard_volume.clamp(0.0, 1.5);
        for (dst, &src) in out.iter_mut().zip(soundboard_slice.iter()) {
            *dst += src * sb_gain;
        }
    }
    let master = master_volume.clamp(0.0, 2.0);
    for dst in out.iter_mut() {
        *dst = soft_clip(*dst * master);
    }
}

/// Synthesizes crisp, short Discord-style UI tones (48kHz mono) with zero external audio assets.
pub fn synthesize_chime(chime: VoiceChime) -> Vec<f32> {
    let notes: &[(f32, f32)] = match chime {
        VoiceChime::Join => &[(523.25, 0.075), (659.25, 0.095)],
        VoiceChime::Leave => &[(587.33, 0.075), (440.00, 0.105)],
        VoiceChime::Mute => &[(392.00, 0.065)],
        VoiceChime::Unmute => &[(587.33, 0.065)],
        VoiceChime::Deafen => &[(349.23, 0.06), (293.66, 0.085)],
        VoiceChime::Undeafen => &[(392.00, 0.06), (523.25, 0.085)],
        VoiceChime::PttOn => &[(740.00, 0.032)],
    };

    let mut out = Vec::new();
    for &(freq, secs) in notes {
        let count = (VOICE_SAMPLE_RATE as f32 * secs) as usize;
        for i in 0..count {
            let t = i as f32 / VOICE_SAMPLE_RATE as f32;
            let env = if i < 240 {
                i as f32 / 240.0
            } else if i + 600 > count {
                (count - i) as f32 / 600.0
            } else {
                1.0
            };
            let s = (2.0 * std::f32::consts::PI * freq * t).sin() * env * 0.18;
            out.push(s);
        }
    }
    out
}

/// Decodes `.mp3`, `.wav`, or `.ogg` bytes into 48kHz mono `f32` PCM using `symphonia`.
pub fn decode_audio_bytes_to_48k_mono(bytes: Vec<u8>, ext: Option<&str>) -> Result<(Vec<f32>, u32), String> {
    if bytes.is_empty() {
        return Err("Audio file is empty.".to_string());
    }
    if bytes.len() > MAX_SOUNDBOARD_BYTES {
        return Err("Audio clip exceeds the 10 MB limit.".to_string());
    }

    let mss = MediaSourceStream::new(Box::new(Cursor::new(bytes)), Default::default());
    let mut hint = Hint::new();
    if let Some(e) = ext.map(|s| s.trim_start_matches('.')) {
        if !e.is_empty() {
            hint.with_extension(e);
        }
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("Unsupported or unreadable audio format: {e}"))?;

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| "No audio track found in file.".to_string())?;
    let track_id = track.id;
    let src_rate = track.codec_params.sample_rate.unwrap_or(VOICE_SAMPLE_RATE);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Audio codec initialization failed: {e}"))?;

    let max_src_samples = src_rate as usize * MAX_SOUNDBOARD_SECONDS;
    let mut mono_src = Vec::new();

    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track_id {
            continue;
        }
        let Ok(decoded) = decoder.decode(&packet) else {
            continue;
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        sbuf.copy_interleaved_ref(decoded);
        let interleaved = sbuf.samples();
        for frame in interleaved.chunks(channels) {
            let sum: f32 = frame.iter().copied().sum();
            mono_src.push(sum / channels as f32);
            if mono_src.len() >= max_src_samples {
                break;
            }
        }
        if mono_src.len() >= max_src_samples {
            break;
        }
    }

    if mono_src.is_empty() {
        return Err("Decoded audio file contained no samples.".to_string());
    }

    let pcm_48k = resample_mono_linear(&mono_src, src_rate, VOICE_SAMPLE_RATE);
    let duration_ms = ((pcm_48k.len() as f64 / VOICE_SAMPLE_RATE as f64) * 1000.0).round() as u32;
    Ok((pcm_48k, duration_ms))
}

// --- Active Playback Queues Shared Across Audio Threads ---

struct ActiveSoundboardPlay {
    samples: Arc<Vec<f32>>,
    cursor: usize,
    volume: f32,
}

#[derive(Default)]
struct SharedAudioMixer {
    /// Per-SSRC decoded 48kHz mono PCM queue from remote participants.
    remote_queues: HashMap<u32, VecDeque<f32>>,
    /// Per-SSRC jitter-buffer primed flag (waits for 40ms pre-fill before playback starts).
    remote_primed: HashSet<u32>,
    /// Per-SSRC last output sample for smooth fade-out on brief underruns (eliminates clicks).
    remote_last_sample: HashMap<u32, f32>,
    /// Per-SSRC dynamic compressor/limiter state for clean 100%..=400% user boosts.
    remote_boost_states: HashMap<u32, DynamicBoostState>,
    /// SSRC -> user_id mapping populated by Voice Gateway Op 5/12.
    ssrc_to_user: HashMap<u32, String>,
    /// Per-user 0%..=400% volume & local mute settings.
    user_settings: HashMap<String, UserAudioSettings>,
    /// Active soundboard clips playing to LOCAL speakers.
    local_soundboard: Vec<ActiveSoundboardPlay>,
    /// Active soundboard clips mixed into OUTGOING voice stream.
    outbound_soundboard: Vec<ActiveSoundboardPlay>,
    /// Synthesized UI chimes (join/leave/mute/deafen).
    chimes: VecDeque<f32>,
    /// Mic test loopback queue (48kHz mono).
    mic_test_queue: VecDeque<f32>,
}

/// Minimum 40ms (2 Opus frames) jitter pre-fill before starting playback for a speaker.
const JITTER_PREFILL_SAMPLES: usize = OPUS_FRAME_SAMPLES * 2;

impl SharedAudioMixer {
    fn push_remote_pcm(&mut self, ssrc: u32, pcm: &[f32]) {
        let q = self.remote_queues.entry(ssrc).or_default();
        // Keep jitter buffer bounded (~180ms max) for low latency + glitch-free playback.
        const MAX_JITTER_SAMPLES: usize = (VOICE_SAMPLE_RATE as usize * 18) / 100;
        if q.len() + pcm.len() > MAX_JITTER_SAMPLES {
            let drain = (q.len() + pcm.len()).saturating_sub(MAX_JITTER_SAMPLES);
            let actual = drain.min(q.len());
            q.drain(..actual);
        }
        q.extend(pcm.iter().copied());
        if q.len() >= JITTER_PREFILL_SAMPLES {
            self.remote_primed.insert(ssrc);
        }
    }

    fn pull_outbound_soundboard(&mut self, out: &mut [f32], sb_master_vol: f32) -> bool {
        out.fill(0.0);
        if self.outbound_soundboard.is_empty() {
            return false;
        }
        let mut any = false;
        let master = sb_master_vol.clamp(0.0, 1.5);
        for clip in &mut self.outbound_soundboard {
            let gain = clip.volume.clamp(0.0, 1.5) * master;
            let avail = clip.samples.len().saturating_sub(clip.cursor);
            let take = avail.min(out.len());
            for i in 0..take {
                out[i] += clip.samples[clip.cursor + i] * gain;
            }
            clip.cursor += take;
            if take > 0 {
                any = true;
            }
        }
        self.outbound_soundboard.retain(|c| c.cursor < c.samples.len());
        any
    }

    fn pull_local_mix(
        &mut self,
        out_samples: usize,
        self_deaf: bool,
        master_output_vol: f32,
        sb_master_vol: f32,
    ) -> Vec<f32> {
        let mut mixed = vec![0.0f32; out_samples];
        let master = master_output_vol.clamp(0.0, 2.0);

        if !self_deaf {
            for (&ssrc, queue) in &mut self.remote_queues {
                if !self.remote_primed.contains(&ssrc) {
                    continue;
                }
                if queue.is_empty() {
                    // Smooth 64-sample fade-out from last sample to 0.0 to prevent underrun clicks.
                    let last = self.remote_last_sample.get(&ssrc).copied().unwrap_or(0.0);
                    if last.abs() > 1e-4 {
                        let ramp_len = out_samples.min(64);
                        for (i, slot) in mixed.iter_mut().take(ramp_len).enumerate() {
                            let t = 1.0 - ((i + 1) as f32 / ramp_len as f32);
                            *slot += last * t * master;
                        }
                        self.remote_last_sample.insert(ssrc, 0.0);
                    }
                    self.remote_primed.remove(&ssrc);
                    continue;
                }
                let settings = self
                    .ssrc_to_user
                    .get(&ssrc)
                    .and_then(|uid| self.user_settings.get(uid))
                    .cloned()
                    .unwrap_or_default();
                let take = queue.len().min(out_samples);
                if settings.muted || settings.volume <= 0.001 {
                    queue.drain(..take);
                    self.remote_last_sample.insert(ssrc, 0.0);
                } else {
                    let user_gain = settings.volume.clamp(0.0, 4.0);
                    let mut user_buf = Vec::with_capacity(take);
                    for _ in 0..take {
                        if let Some(s) = queue.pop_front() {
                            user_buf.push(s);
                        }
                    }
                    let boost_state = self.remote_boost_states.entry(ssrc).or_default();
                    apply_clean_voice_boost(&mut user_buf, user_gain, boost_state);
                    let tail = user_buf.last().copied().unwrap_or(0.0);
                    self.remote_last_sample.insert(ssrc, tail);
                    for (slot, s) in mixed.iter_mut().zip(user_buf.into_iter()) {
                        *slot += s * master;
                    }
                    if take < out_samples && tail.abs() > 1e-4 {
                        let rem = (out_samples - take).min(48);
                        for i in 0..rem {
                            let t = 1.0 - ((i + 1) as f32 / rem as f32);
                            mixed[take + i] += tail * t * master;
                        }
                        self.remote_last_sample.insert(ssrc, 0.0);
                        self.remote_primed.remove(&ssrc);
                    }
                }
            }
        } else {
            // Drain incoming jitter queues while deafened so audio never plays back stale on undeafen.
            for queue in self.remote_queues.values_mut() {
                let take = queue.len().min(out_samples);
                queue.drain(..take);
            }
        }

        // Mix local soundboard preview
        if !self.local_soundboard.is_empty() {
            let sb_master = sb_master_vol.clamp(0.0, 1.5) * master;
            for clip in &mut self.local_soundboard {
                let gain = clip.volume.clamp(0.0, 1.5) * sb_master;
                let avail = clip.samples.len().saturating_sub(clip.cursor);
                let take = avail.min(out_samples);
                for i in 0..take {
                    mixed[i] += clip.samples[clip.cursor + i] * gain;
                }
                clip.cursor += take;
            }
            self.local_soundboard.retain(|c| c.cursor < c.samples.len());
        }

        // Mix mic test loopback
        if !self.mic_test_queue.is_empty() {
            let take = self.mic_test_queue.len().min(out_samples);
            for slot in mixed.iter_mut().take(take) {
                if let Some(s) = self.mic_test_queue.pop_front() {
                    *slot += s * master;
                }
            }
        }

        // Mix UI chimes
        if !self.chimes.is_empty() {
            let take = self.chimes.len().min(out_samples);
            for slot in mixed.iter_mut().take(take) {
                if let Some(s) = self.chimes.pop_front() {
                    *slot += s;
                }
            }
        }

        for s in &mut mixed {
            *s = soft_clip(*s);
        }
        mixed
    }
}

// --- Native CPAL Audio Engine Worker Thread (Hot-Swappable Devices) ---

enum AudioEngineCmd {
    StartCall {
        opus_tx: UnboundedSender<(Vec<u8>, bool)>,
    },
    StopCall,
    StartMicTest {
        app: AppHandle,
    },
    StopMicTest,
    ReloadDevices,
}

#[cfg(target_os = "linux")]
static PULSE_INPUT_MAP: std::sync::OnceLock<Mutex<HashMap<String, String>>> =
    std::sync::OnceLock::new();
#[cfg(target_os = "linux")]
static PULSE_OUTPUT_MAP: std::sync::OnceLock<Mutex<HashMap<String, String>>> =
    std::sync::OnceLock::new();

/// Parses `pactl list sources` / `pactl list sinks` output into `(Description, InternalName)` pairs.
pub fn parse_pactl_devices(raw: &str, skip_monitors: bool) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut cur_name: Option<String> = None;
    let mut cur_desc: Option<String> = None;

    let flush = |out: &mut Vec<(String, String)>,
                 name: &mut Option<String>,
                 desc: &mut Option<String>| {
        if let Some(n) = name.take() {
            if skip_monitors && n.ends_with(".monitor") {
                *desc = None;
                return;
            }
            let d = desc
                .take()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| n.clone());
            out.push((d, n));
        } else {
            *desc = None;
        }
    };

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("Sink #") || trimmed.starts_with("Source #") {
            flush(&mut out, &mut cur_name, &mut cur_desc);
        } else if let Some(v) = trimmed.strip_prefix("Name:") {
            cur_name = Some(v.trim().to_string());
        } else if let Some(v) = trimmed.strip_prefix("Description:") {
            cur_desc = Some(v.trim().to_string());
        }
    }
    flush(&mut out, &mut cur_name, &mut cur_desc);
    out
}

#[cfg(target_os = "linux")]
fn query_linux_pulse_devices(is_input: bool) -> Vec<(String, String, bool)> {
    let list_arg = if is_input { "sources" } else { "sinks" };
    let def_arg = if is_input {
        "get-default-source"
    } else {
        "get-default-sink"
    };
    let Ok(out) = std::process::Command::new("pactl")
        .args(["list", list_arg])
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    let default_node = std::process::Command::new("pactl")
        .arg(def_arg)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    let raw = String::from_utf8_lossy(&out.stdout);
    let parsed = parse_pactl_devices(&raw, is_input);
    let map_lock = if is_input {
        PULSE_INPUT_MAP.get_or_init(|| Mutex::new(HashMap::new()))
    } else {
        PULSE_OUTPUT_MAP.get_or_init(|| Mutex::new(HashMap::new()))
    };
    if let Ok(mut guard) = map_lock.lock() {
        guard.clear();
        for (desc, internal) in &parsed {
            guard.insert(desc.clone(), internal.clone());
        }
    }
    parsed
        .into_iter()
        .map(|(desc, internal)| {
            let is_def = !default_node.is_empty() && internal == default_node;
            (desc, internal, is_def)
        })
        .collect()
}

fn pick_preferred_output_config(device: &cpal::Device) -> Option<cpal::SupportedStreamConfig> {
    if let Ok(configs) = device.supported_output_configs() {
        let mut best_48k_f32 = None;
        let mut best_48k_i16 = None;
        for range in configs {
            if range.min_sample_rate().0 <= VOICE_SAMPLE_RATE
                && range.max_sample_rate().0 >= VOICE_SAMPLE_RATE
            {
                let cfg = range.with_sample_rate(cpal::SampleRate(VOICE_SAMPLE_RATE));
                match cfg.sample_format() {
                    SampleFormat::F32 if best_48k_f32.is_none() => best_48k_f32 = Some(cfg),
                    SampleFormat::I16 if best_48k_i16.is_none() => best_48k_i16 = Some(cfg),
                    _ => {}
                }
            }
        }
        if let Some(c) = best_48k_f32.or(best_48k_i16) {
            return Some(c);
        }
    }
    device.default_output_config().ok()
}

fn pick_preferred_input_config(device: &cpal::Device) -> Option<cpal::SupportedStreamConfig> {
    if let Ok(configs) = device.supported_input_configs() {
        let mut best_48k_f32 = None;
        let mut best_48k_i16 = None;
        for range in configs {
            if range.min_sample_rate().0 <= VOICE_SAMPLE_RATE
                && range.max_sample_rate().0 >= VOICE_SAMPLE_RATE
            {
                let cfg = range.with_sample_rate(cpal::SampleRate(VOICE_SAMPLE_RATE));
                match cfg.sample_format() {
                    SampleFormat::F32 if best_48k_f32.is_none() => best_48k_f32 = Some(cfg),
                    SampleFormat::I16 if best_48k_i16.is_none() => best_48k_i16 = Some(cfg),
                    _ => {}
                }
            }
        }
        if let Some(c) = best_48k_f32.or(best_48k_i16) {
            return Some(c);
        }
    }
    device.default_input_config().ok()
}

fn find_input_device(host: &cpal::Host, name: Option<&str>) -> Option<cpal::Device> {
    #[cfg(target_os = "linux")]
    {
        if let Some(target) = name.filter(|s| !s.is_empty() && *s != "default") {
            let pulse_node = PULSE_INPUT_MAP
                .get()
                .and_then(|m| m.lock().ok())
                .and_then(|g| g.get(target).cloned());
            if let Some(node) = pulse_node {
                std::env::set_var("PULSE_SOURCE", &node);
                if let Ok(devs) = host.input_devices() {
                    for d in devs {
                        if matches!(d.name().ok().as_deref(), Some("pipewire" | "pulse" | "default"))
                        {
                            return Some(d);
                        }
                    }
                }
                return host.default_input_device();
            }
        } else {
            std::env::remove_var("PULSE_SOURCE");
        }
    }

    if let Some(target) = name.filter(|s| !s.is_empty() && *s != "default") {
        if let Ok(devs) = host.input_devices() {
            for d in devs {
                if d.name().ok().as_deref() == Some(target) {
                    return Some(d);
                }
            }
        }
    }
    host.default_input_device()
}

fn find_output_device(host: &cpal::Host, name: Option<&str>) -> Option<cpal::Device> {
    #[cfg(target_os = "linux")]
    {
        if let Some(target) = name.filter(|s| !s.is_empty() && *s != "default") {
            let pulse_node = PULSE_OUTPUT_MAP
                .get()
                .and_then(|m| m.lock().ok())
                .and_then(|g| g.get(target).cloned());
            if let Some(node) = pulse_node {
                std::env::set_var("PULSE_SINK", &node);
                if let Ok(devs) = host.output_devices() {
                    for d in devs {
                        if matches!(d.name().ok().as_deref(), Some("pipewire" | "pulse" | "default"))
                        {
                            return Some(d);
                        }
                    }
                }
                return host.default_output_device();
            }
        } else {
            std::env::remove_var("PULSE_SINK");
        }
    }

    if let Some(target) = name.filter(|s| !s.is_empty() && *s != "default") {
        if let Ok(devs) = host.output_devices() {
            for d in devs {
                if d.name().ok().as_deref() == Some(target) {
                    return Some(d);
                }
            }
        }
    }
    host.default_output_device()
}

fn build_output_stream(
    host: &cpal::Host,
    config: &Arc<RwLock<VoiceConfig>>,
    mixer: &Arc<Mutex<SharedAudioMixer>>,
    self_deaf: &Arc<AtomicBool>,
) -> Option<Stream> {
    let preferred = config.read().ok().and_then(|c| c.output_device.clone());
    let device = find_output_device(host, preferred.as_deref())?;
    let supported = pick_preferred_output_config(&device)?;
    let out_rate = supported.sample_rate().0;
    let out_channels = supported.channels() as usize;
    let sample_format = supported.sample_format();
    let stream_cfg: StreamConfig = supported.into();

    let cfg_clone = Arc::clone(config);
    let mixer_clone = Arc::clone(mixer);
    let deaf_clone = Arc::clone(self_deaf);
    let mut resampler = ContinuousResampler::new(VOICE_SAMPLE_RATE, out_rate);
    let mut out_fifo: VecDeque<f32> = VecDeque::with_capacity(4096);

    let mut render_mono_48k = move |frames: usize| -> Vec<f32> {
        let (out_vol, sb_vol) = cfg_clone
            .read()
            .map(|c| (c.output_volume, c.soundboard_volume))
            .unwrap_or((1.0, 0.85));
        let deaf = deaf_clone.load(Ordering::Relaxed);

        if out_rate == VOICE_SAMPLE_RATE {
            return mixer_clone
                .lock()
                .map(|mut m| m.pull_local_mix(frames, deaf, out_vol, sb_vol))
                .unwrap_or_else(|_| vec![0.0; frames]);
        }

        while out_fifo.len() < frames {
            let pull_48k = (((frames - out_fifo.len()) as f64 * VOICE_SAMPLE_RATE as f64)
                / out_rate as f64)
                .ceil()
                .max(64.0) as usize;
            let mono_48k = mixer_clone
                .lock()
                .map(|mut m| m.pull_local_mix(pull_48k, deaf, out_vol, sb_vol))
                .unwrap_or_else(|_| vec![0.0; pull_48k]);
            out_fifo.extend(resampler.process(&mono_48k));
        }
        let mut out = Vec::with_capacity(frames);
        for _ in 0..frames {
            out.push(out_fifo.pop_front().unwrap_or(0.0));
        }
        out
    };

    let err_fn = |err| eprintln!("[discclient::audio] output stream error: {err}");
    let stream = match sample_format {
        SampleFormat::F32 => device
            .build_output_stream(
                &stream_cfg,
                move |data: &mut [f32], _| {
                    let frames = data.len() / out_channels.max(1);
                    let mono = render_mono_48k(frames);
                    for (idx, chunk) in data.chunks_mut(out_channels).enumerate() {
                        let s = mono.get(idx).copied().unwrap_or(0.0);
                        for ch in chunk.iter_mut() {
                            *ch = s;
                        }
                    }
                },
                err_fn,
                None,
            )
            .ok()?,
        SampleFormat::I16 => device
            .build_output_stream(
                &stream_cfg,
                move |data: &mut [i16], _| {
                    let frames = data.len() / out_channels.max(1);
                    let mono = render_mono_48k(frames);
                    for (idx, chunk) in data.chunks_mut(out_channels).enumerate() {
                        let s = (mono.get(idx).copied().unwrap_or(0.0) * i16::MAX as f32) as i16;
                        for ch in chunk.iter_mut() {
                            *ch = s;
                        }
                    }
                },
                err_fn,
                None,
            )
            .ok()?,
        SampleFormat::U16 => device
            .build_output_stream(
                &stream_cfg,
                move |data: &mut [u16], _| {
                    let frames = data.len() / out_channels.max(1);
                    let mono = render_mono_48k(frames);
                    for (idx, chunk) in data.chunks_mut(out_channels).enumerate() {
                        let s = ((mono.get(idx).copied().unwrap_or(0.0) * 0.5 + 0.5)
                            * u16::MAX as f32) as u16;
                        for ch in chunk.iter_mut() {
                            *ch = s;
                        }
                    }
                },
                err_fn,
                None,
            )
            .ok()?,
        _ => return None,
    };

    let _ = stream.play();
    Some(stream)
}

#[allow(clippy::too_many_arguments)]
fn build_input_stream(
    host: &cpal::Host,
    config: &Arc<RwLock<VoiceConfig>>,
    mixer: &Arc<Mutex<SharedAudioMixer>>,
    self_mute: &Arc<AtomicBool>,
    ptt_pressed: &Arc<AtomicBool>,
    opus_tx: Option<UnboundedSender<(Vec<u8>, bool)>>,
    mic_test_app: Option<AppHandle>,
) -> Option<Stream> {
    let preferred = config.read().ok().and_then(|c| c.input_device.clone());
    let device = find_input_device(host, preferred.as_deref())?;
    let supported = pick_preferred_input_config(&device)?;
    let in_rate = supported.sample_rate().0;
    let in_channels = supported.channels() as usize;
    let sample_format = supported.sample_format();
    let stream_cfg: StreamConfig = supported.into();

    let cfg_clone = Arc::clone(config);
    let mixer_clone = Arc::clone(mixer);
    let mute_clone = Arc::clone(self_mute);
    let ptt_clone = Arc::clone(ptt_pressed);

    let initial_bitrate = config
        .read()
        .map(|c| c.bitrate_kbps.clamp(16, 128) * 1000)
        .unwrap_or(64_000);

    let mut encoder = Encoder::new(VOICE_SAMPLE_RATE, Channels::Mono, Application::Voip).ok()?;
    let _ = encoder.set_bitrate(Bitrate::Bits(initial_bitrate as i32));
    let mut denoiser = DenoiseState::new();
    let mut mic_boost_state = DynamicBoostState::default();
    let mut in_resampler = ContinuousResampler::new(in_rate, VOICE_SAMPLE_RATE);
    let mut accum_48k: Vec<f32> = Vec::with_capacity(OPUS_FRAME_SAMPLES * 4);
    let mut opus_out = vec![0u8; 4000];
    let mut agc_gain: f32 = 1.0;
    let mut auto_noise_floor_db: f32 = -62.0;
    let mut ptt_hold_until: Option<Instant> = None;
    let mut last_level_emit = Instant::now() - Duration::from_millis(200);

    let mut process_mono_chunk = move |mono_in: &[f32]| {
        let resampled = in_resampler.process(mono_in);
        accum_48k.extend_from_slice(&resampled);

        while accum_48k.len() >= OPUS_FRAME_SAMPLES {
            let mut frame = [0.0f32; OPUS_FRAME_SAMPLES];
            frame.copy_from_slice(&accum_48k[..OPUS_FRAME_SAMPLES]);
            accum_48k.drain(..OPUS_FRAME_SAMPLES);

            let cfg = cfg_clone.read().map(|c| c.clone()).unwrap_or_default();

            // Run RNNoise BEFORE boost so background room hiss is stripped before makeup gain!
            let mut rnnoise_vad = 1.0f32;
            if cfg.noise_suppression == "rnnoise" {
                rnnoise_vad = process_rnnoise_960(&mut denoiser, &mut frame);
            }

            // Apply input volume + clean studio mic boost (0..+18 dB) through soft-knee limiter.
            let total_mic_gain = cfg.input_volume.clamp(0.0, 2.0) * db_to_linear(cfg.input_boost_db);
            apply_clean_voice_boost(&mut frame, total_mic_gain, &mut mic_boost_state);

            // Simple gentle AGC when enabled
            if cfg.auto_gain_control {
                let (_, rms_now) = rms_to_db(&frame);
                if rms_now > 0.008 {
                    let target_gain = (0.14 / rms_now).clamp(0.5, 2.4);
                    agc_gain = agc_gain * 0.94 + target_gain * 0.06;
                    for s in &mut frame {
                        *s = soft_clip(*s * agc_gain);
                    }
                }
            }

            let (db, rms) = rms_to_db(&frame);

            // Update adaptive noise floor for auto-sensitivity VAD
            if db < auto_noise_floor_db {
                auto_noise_floor_db = auto_noise_floor_db * 0.95 + db * 0.05;
            } else {
                auto_noise_floor_db = (auto_noise_floor_db + 0.02).min(-35.0);
            }

            let is_muted = mute_clone.load(Ordering::Relaxed);
            let voice_active = if is_muted && mic_test_app.is_none() {
                false
            } else if cfg.input_mode == "ptt" && mic_test_app.is_none() {
                if ptt_clone.load(Ordering::Relaxed) {
                    ptt_hold_until =
                        Some(Instant::now() + Duration::from_millis(cfg.ptt_release_ms as u64));
                    true
                } else {
                    ptt_hold_until.is_some_and(|until| Instant::now() < until)
                }
            } else {
                let threshold = if cfg.vad_auto_sensitivity {
                    (auto_noise_floor_db + 11.0).clamp(-64.0, -28.0)
                } else {
                    cfg.vad_threshold_db.clamp(-80.0, -5.0)
                };
                db >= threshold && (cfg.noise_suppression != "rnnoise" || rnnoise_vad >= 0.22 || db >= threshold + 6.0)
            };

            if !voice_active {
                frame.fill(0.0);
            }

            // Pull local soundboard samples into outgoing voice stream
            let mut sb_buf = [0.0f32; OPUS_FRAME_SAMPLES];
            let has_sb = mixer_clone
                .lock()
                .map(|mut m| m.pull_outbound_soundboard(&mut sb_buf, cfg.soundboard_volume))
                .unwrap_or(false);

            if has_sb {
                for i in 0..OPUS_FRAME_SAMPLES {
                    frame[i] = soft_clip(frame[i] + sb_buf[i]);
                }
            }

            let should_transmit = voice_active || has_sb;

            // Emit live mic-level meter for Voice Settings / Mic Test
            if let Some(ref app) = mic_test_app {
                if last_level_emit.elapsed() >= Duration::from_millis(45) {
                    last_level_emit = Instant::now();
                    let _ = app.emit_to(
                        MAIN_WINDOW_LABEL,
                        MIC_LEVEL_EVENT,
                        MicLevelEvent {
                            db,
                            rms,
                            active: voice_active,
                        },
                    );
                }
                if voice_active {
                    if let Ok(mut m) = mixer_clone.lock() {
                        const MAX_LOOPBACK: usize = VOICE_SAMPLE_RATE as usize / 6;
                        if m.mic_test_queue.len() > MAX_LOOPBACK {
                            m.mic_test_queue.clear();
                        }
                        m.mic_test_queue.extend(frame.iter().copied());
                    }
                }
            }

            // Encode & hand off to UDP RTP sender when in an active call
            if let Some(ref tx) = opus_tx {
                if should_transmit {
                    if let Ok(len) = encoder.encode_float(&frame, &mut opus_out) {
                        let _ = tx.send((opus_out[..len].to_vec(), true));
                    }
                } else {
                    let _ = tx.send((Vec::new(), false));
                }
            }
        }
    };

    let err_fn = |err| eprintln!("[discclient::audio] input stream error: {err}");
    let stream = match sample_format {
        SampleFormat::F32 => device
            .build_input_stream(
                &stream_cfg,
                move |data: &[f32], _| {
                    let mut mono = Vec::with_capacity(data.len() / in_channels.max(1));
                    for frame in data.chunks(in_channels.max(1)) {
                        let sum: f32 = frame.iter().copied().sum();
                        mono.push(sum / frame.len() as f32);
                    }
                    process_mono_chunk(&mono);
                },
                err_fn,
                None,
            )
            .ok()?,
        SampleFormat::I16 => device
            .build_input_stream(
                &stream_cfg,
                move |data: &[i16], _| {
                    let mut mono = Vec::with_capacity(data.len() / in_channels.max(1));
                    for frame in data.chunks(in_channels.max(1)) {
                        let sum: f32 = frame.iter().map(|&s| s as f32 / i16::MAX as f32).sum();
                        mono.push(sum / frame.len() as f32);
                    }
                    process_mono_chunk(&mono);
                },
                err_fn,
                None,
            )
            .ok()?,
        SampleFormat::U16 => device
            .build_input_stream(
                &stream_cfg,
                move |data: &[u16], _| {
                    let mut mono = Vec::with_capacity(data.len() / in_channels.max(1));
                    for frame in data.chunks(in_channels.max(1)) {
                        let sum: f32 = frame
                            .iter()
                            .map(|&s| (s as f32 / u16::MAX as f32) * 2.0 - 1.0)
                            .sum();
                        mono.push(sum / frame.len() as f32);
                    }
                    process_mono_chunk(&mono);
                },
                err_fn,
                None,
            )
            .ok()?,
        _ => return None,
    };

    let _ = stream.play();
    Some(stream)
}

fn spawn_audio_engine_thread(
    config: Arc<RwLock<VoiceConfig>>,
    mixer: Arc<Mutex<SharedAudioMixer>>,
    self_mute: Arc<AtomicBool>,
    self_deaf: Arc<AtomicBool>,
    ptt_pressed: Arc<AtomicBool>,
) -> std::sync::mpsc::Sender<AudioEngineCmd> {
    let (tx, rx) = std::sync::mpsc::channel::<AudioEngineCmd>();
    std::thread::Builder::new()
        .name("discclient-audio".to_string())
        .spawn(move || {
            let host = cpal::default_host();
            let mut input_stream: Option<Stream> = None;
            let mut output_stream: Option<Stream> = None;
            let mut active_opus_tx: Option<UnboundedSender<(Vec<u8>, bool)>> = None;
            let mut active_mic_test: Option<AppHandle> = None;

            let rebuild = |in_s: &mut Option<Stream>,
                           out_s: &mut Option<Stream>,
                           opus_tx: &Option<UnboundedSender<(Vec<u8>, bool)>>,
                           mic_app: &Option<AppHandle>| {
                *in_s = None;
                *out_s = None;
                let need_audio = opus_tx.is_some() || mic_app.is_some();
                if need_audio {
                    *out_s = build_output_stream(&host, &config, &mixer, &self_deaf);
                    *in_s = build_input_stream(
                        &host,
                        &config,
                        &mixer,
                        &self_mute,
                        &ptt_pressed,
                        opus_tx.clone(),
                        mic_app.clone(),
                    );
                }
            };

            while let Ok(cmd) = rx.recv() {
                match cmd {
                    AudioEngineCmd::StartCall { opus_tx } => {
                        active_opus_tx = Some(opus_tx);
                        rebuild(&mut input_stream, &mut output_stream, &active_opus_tx, &active_mic_test);
                    }
                    AudioEngineCmd::StopCall => {
                        active_opus_tx = None;
                        rebuild(&mut input_stream, &mut output_stream, &active_opus_tx, &active_mic_test);
                    }
                    AudioEngineCmd::StartMicTest { app } => {
                        active_mic_test = Some(app);
                        rebuild(&mut input_stream, &mut output_stream, &active_opus_tx, &active_mic_test);
                    }
                    AudioEngineCmd::StopMicTest => {
                        active_mic_test = None;
                        if let Ok(mut m) = mixer.lock() {
                            m.mic_test_queue.clear();
                        }
                        rebuild(&mut input_stream, &mut output_stream, &active_opus_tx, &active_mic_test);
                    }
                    AudioEngineCmd::ReloadDevices => {
                        rebuild(&mut input_stream, &mut output_stream, &active_opus_tx, &active_mic_test);
                    }
                }
            }
        })
        .expect("spawn discclient audio engine thread");
    tx
}

// --- Voice Manager (Tauri Managed State) ---

#[derive(Default)]
struct VoiceSessionMeta {
    state: String,
    guild_id: Option<String>,
    channel_id: Option<String>,
    channel_name: Option<String>,
    user_id: Option<String>,
    session_id: Option<String>,
    voice_token: Option<String>,
    endpoint: Option<String>,
    launched_key: Option<(String, String, String)>,
    region: Option<String>,
    ping_ms: Option<u64>,
    packet_loss_pct: f32,
    encryption_mode: Option<String>,
    self_video: bool,
    self_stream: bool,
    error: Option<String>,
}

pub struct VoiceManager {
    generation: Arc<AtomicU64>,
    config: Arc<RwLock<VoiceConfig>>,
    mixer: Arc<Mutex<SharedAudioMixer>>,
    meta: Arc<RwLock<VoiceSessionMeta>>,
    self_mute: Arc<AtomicBool>,
    self_deaf: Arc<AtomicBool>,
    ptt_pressed: Arc<AtomicBool>,
    audio_cmd_tx: Mutex<std::sync::mpsc::Sender<AudioEngineCmd>>,
    voice_task: Mutex<Option<JoinHandle<()>>>,
    decoded_soundboard_cache: RwLock<HashMap<String, Arc<Vec<f32>>>>,
}

impl Default for VoiceManager {
    fn default() -> Self {
        Self::new()
    }
}

impl VoiceManager {
    pub fn new() -> Self {
        let config = Arc::new(RwLock::new(VoiceConfig::default()));
        let mixer = Arc::new(Mutex::new(SharedAudioMixer::default()));
        let self_mute = Arc::new(AtomicBool::new(false));
        let self_deaf = Arc::new(AtomicBool::new(false));
        let ptt_pressed = Arc::new(AtomicBool::new(false));

        let audio_cmd_tx = spawn_audio_engine_thread(
            Arc::clone(&config),
            Arc::clone(&mixer),
            Arc::clone(&self_mute),
            Arc::clone(&self_deaf),
            Arc::clone(&ptt_pressed),
        );

        let mut initial_meta = VoiceSessionMeta::default();
        initial_meta.state = "disconnected".to_string();

        Self {
            generation: Arc::new(AtomicU64::new(0)),
            config,
            mixer,
            meta: Arc::new(RwLock::new(initial_meta)),
            self_mute,
            self_deaf,
            ptt_pressed,
            audio_cmd_tx: Mutex::new(audio_cmd_tx),
            voice_task: Mutex::new(None),
            decoded_soundboard_cache: RwLock::new(HashMap::new()),
        }
    }

    pub fn list_audio_devices(&self) -> AudioDeviceList {
        let host = cpal::default_host();
        let mut backend = format!("{:?}", host.id());

        // On Linux (PipeWire / PulseAudio), prefer real human-readable device descriptions
        // from `pactl` so USB headsets, Bluetooth devices, and real mics are named accurately.
        #[cfg(target_os = "linux")]
        {
            let pulse_in = query_linux_pulse_devices(true);
            let pulse_out = query_linux_pulse_devices(false);
            if !pulse_in.is_empty() || !pulse_out.is_empty() {
                backend = "PipeWire / PulseAudio".to_string();
                return AudioDeviceList {
                    backend,
                    sample_rate: VOICE_SAMPLE_RATE,
                    inputs: pulse_in
                        .into_iter()
                        .map(|(name, _, is_default)| AudioDeviceInfo { name, is_default })
                        .collect(),
                    outputs: pulse_out
                        .into_iter()
                        .map(|(name, _, is_default)| AudioDeviceInfo { name, is_default })
                        .collect(),
                };
            }
        }

        let default_in = host
            .default_input_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();
        let default_out = host
            .default_output_device()
            .and_then(|d| d.name().ok())
            .unwrap_or_default();

        let is_noisy_alsa_alias = |name: &str| -> bool {
            #[cfg(target_os = "linux")]
            {
                let low = name.to_ascii_lowercase();
                const SKIP_PREFIXES: &[&str] = &[
                    "dmix",
                    "dsnoop",
                    "surround",
                    "iec958",
                    "hdmi",
                    "front",
                    "rear",
                    "center_lfe",
                    "side",
                    "modem",
                    "phoneline",
                    "null",
                    "lavrate",
                    "samplerate",
                    "speexrate",
                    "speex",
                    "upmix",
                    "vdownmix",
                    "usbstream",
                    "oss",
                ];
                SKIP_PREFIXES
                    .iter()
                    .any(|p| low == *p || low.starts_with(&format!("{p}:")))
            }
            #[cfg(not(target_os = "linux"))]
            {
                let _ = name;
                false
            }
        };

        let mut inputs = Vec::new();
        let mut raw_inputs = Vec::new();
        if let Ok(devs) = host.input_devices() {
            for d in devs {
                if let Ok(name) = d.name() {
                    let is_default = !default_in.is_empty() && name == default_in;
                    let info = AudioDeviceInfo {
                        name: name.clone(),
                        is_default,
                    };
                    if is_default || !is_noisy_alsa_alias(&name) {
                        inputs.push(info.clone());
                    }
                    raw_inputs.push(info);
                }
            }
        }
        if inputs.is_empty() {
            inputs = raw_inputs;
        }

        let mut outputs = Vec::new();
        let mut raw_outputs = Vec::new();
        if let Ok(devs) = host.output_devices() {
            for d in devs {
                if let Ok(name) = d.name() {
                    let is_default = !default_out.is_empty() && name == default_out;
                    let info = AudioDeviceInfo {
                        name: name.clone(),
                        is_default,
                    };
                    if is_default || !is_noisy_alsa_alias(&name) {
                        outputs.push(info.clone());
                    }
                    raw_outputs.push(info);
                }
            }
        }
        if outputs.is_empty() {
            outputs = raw_outputs;
        }

        AudioDeviceList {
            backend,
            sample_rate: VOICE_SAMPLE_RATE,
            inputs,
            outputs,
        }
    }

    pub fn diagnostics(&self) -> VoiceDiagnostics {
        let host = cpal::default_host();
        let backend = format!("{:?}", host.id());
        let cfg = self.config.read().map(|c| c.clone()).unwrap_or_default();
        let meta = self.meta.read().map(|m| (
            m.state.clone(),
            m.guild_id.clone(),
            m.channel_id.clone(),
            m.channel_name.clone(),
            m.self_video,
            m.self_stream,
            m.region.clone(),
            m.ping_ms,
            m.packet_loss_pct,
            m.encryption_mode.clone(),
            m.error.clone(),
        )).unwrap_or_else(|_| (
            "disconnected".to_string(),
            None, None, None, false, false, None, None, 0.0, None, None
        ));

        let input_device = cfg
            .input_device
            .filter(|s| !s.is_empty() && s != "default")
            .or_else(|| host.default_input_device().and_then(|d| d.name().ok()))
            .unwrap_or_else(|| "System Default".to_string());
        let output_device = cfg
            .output_device
            .filter(|s| !s.is_empty() && s != "default")
            .or_else(|| host.default_output_device().and_then(|d| d.name().ok()))
            .unwrap_or_else(|| "System Default".to_string());

        VoiceDiagnostics {
            state: meta.0,
            guild_id: meta.1,
            channel_id: meta.2,
            channel_name: meta.3,
            self_mute: self.self_mute.load(Ordering::Relaxed),
            self_deaf: self.self_deaf.load(Ordering::Relaxed),
            self_video: meta.4,
            self_stream: meta.5,
            backend,
            sample_rate: VOICE_SAMPLE_RATE,
            input_device,
            output_device,
            region: meta.6,
            ping_ms: meta.7,
            packet_loss_pct: meta.8,
            codec: "Opus 48kHz".to_string(),
            bitrate_kbps: cfg.bitrate_kbps,
            encryption_mode: meta.9,
            noise_suppression: cfg.noise_suppression,
            error: meta.10,
        }
    }

    fn emit_status(&self, app: &AppHandle) {
        let diag = self.diagnostics();
        let _ = app.emit_to(MAIN_WINDOW_LABEL, VOICE_STATUS_EVENT, diag);
    }

    pub fn play_chime(&self, chime: VoiceChime) {
        let pcm = synthesize_chime(chime);
        if let Ok(mut m) = self.mixer.lock() {
            m.chimes.extend(pcm);
        }
    }

    pub fn update_config(&self, app: &AppHandle, new_cfg: VoiceConfig) {
        let devices_changed = self
            .config
            .read()
            .map(|old| {
                old.input_device != new_cfg.input_device
                    || old.output_device != new_cfg.output_device
            })
            .unwrap_or(true);
        if let Ok(mut guard) = self.config.write() {
            *guard = new_cfg;
        }
        if devices_changed {
            if let Ok(tx) = self.audio_cmd_tx.lock() {
                let _ = tx.send(AudioEngineCmd::ReloadDevices);
            }
        }
        self.emit_status(app);
    }

    pub fn set_user_audio(&self, user_id: String, volume: f32, muted: bool) {
        if let Ok(mut m) = self.mixer.lock() {
            m.user_settings.insert(
                user_id,
                UserAudioSettings {
                    volume: volume.clamp(0.0, 4.0),
                    muted,
                },
            );
        }
    }

    pub fn set_ptt_active(&self, active: bool) {
        let prev = self.ptt_pressed.swap(active, Ordering::Relaxed);
        if active && !prev {
            self.play_chime(VoiceChime::PttOn);
        }
    }

    pub fn start_mic_test(&self, app: AppHandle) {
        if let Ok(tx) = self.audio_cmd_tx.lock() {
            let _ = tx.send(AudioEngineCmd::StartMicTest { app });
        }
    }

    pub fn stop_mic_test(&self) {
        if let Ok(tx) = self.audio_cmd_tx.lock() {
            let _ = tx.send(AudioEngineCmd::StopMicTest);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn join_channel(
        &self,
        app: &AppHandle,
        gw: &GatewayManager,
        user_id: String,
        guild_id: Option<String>,
        channel_id: String,
        channel_name: String,
        self_mute: bool,
        self_deaf: bool,
    ) {
        self.abort_voice_transport();
        self.self_mute.store(self_mute, Ordering::Relaxed);
        self.self_deaf.store(self_deaf, Ordering::Relaxed);

        if let Ok(mut meta) = self.meta.write() {
            meta.state = "connecting".to_string();
            meta.guild_id = guild_id.clone();
            meta.channel_id = Some(channel_id.clone());
            meta.channel_name = Some(channel_name);
            meta.user_id = Some(user_id);
            meta.session_id = None;
            meta.voice_token = None;
            meta.endpoint = None;
            meta.launched_key = None;
            meta.region = None;
            meta.ping_ms = None;
            meta.packet_loss_pct = 0.0;
            meta.encryption_mode = None;
            meta.self_video = false;
            meta.self_stream = false;
            meta.error = None;
        }

        gw.send_voice_state_update(
            guild_id.as_deref(),
            Some(channel_id.as_str()),
            self_mute,
            self_deaf,
            false,
        );
        self.play_chime(VoiceChime::Join);
        self.emit_status(app);
        eprintln!(
            "[discclient::voice] joining channel={} (guild={:?})",
            channel_id, guild_id
        );
    }

    pub fn leave_channel(&self, app: &AppHandle, gw: &GatewayManager) {
        let prev_guild = self.meta.read().ok().and_then(|m| m.guild_id.clone());
        let was_connected = self
            .meta
            .read()
            .map(|m| m.state != "disconnected")
            .unwrap_or(false);

        self.abort_voice_transport();
        if let Ok(tx) = self.audio_cmd_tx.lock() {
            let _ = tx.send(AudioEngineCmd::StopCall);
        }
        if let Ok(mut m) = self.mixer.lock() {
            m.remote_queues.clear();
            m.ssrc_to_user.clear();
            m.outbound_soundboard.clear();
        }
        if let Ok(mut meta) = self.meta.write() {
            meta.state = "disconnected".to_string();
            meta.guild_id = None;
            meta.channel_id = None;
            meta.channel_name = None;
            meta.session_id = None;
            meta.voice_token = None;
            meta.endpoint = None;
            meta.launched_key = None;
            meta.region = None;
            meta.ping_ms = None;
            meta.packet_loss_pct = 0.0;
            meta.encryption_mode = None;
            meta.self_video = false;
            meta.self_stream = false;
            meta.error = None;
        }

        gw.send_voice_state_update(prev_guild.as_deref(), None, false, false, false);
        if was_connected {
            self.play_chime(VoiceChime::Leave);
        }
        self.emit_status(app);
        eprintln!("[discclient::voice] disconnected from voice");
    }

    pub fn update_self_flags(
        &self,
        app: &AppHandle,
        gw: &GatewayManager,
        self_mute: Option<bool>,
        self_deaf: Option<bool>,
        self_video: Option<bool>,
        self_stream: Option<bool>,
    ) {
        if let Some(m) = self_mute {
            let prev = self.self_mute.swap(m, Ordering::Relaxed);
            if m != prev {
                self.play_chime(if m { VoiceChime::Mute } else { VoiceChime::Unmute });
            }
        }
        if let Some(d) = self_deaf {
            let prev = self.self_deaf.swap(d, Ordering::Relaxed);
            if d != prev {
                self.play_chime(if d {
                    VoiceChime::Deafen
                } else {
                    VoiceChime::Undeafen
                });
            }
            if d {
                self.self_mute.store(true, Ordering::Relaxed);
            }
        }

        let (guild_id, channel_id, video_flag) = {
            if let Ok(mut meta) = self.meta.write() {
                if let Some(v) = self_video {
                    meta.self_video = v;
                }
                if let Some(s) = self_stream {
                    meta.self_stream = s;
                }
                (meta.guild_id.clone(), meta.channel_id.clone(), meta.self_video)
            } else {
                (None, None, false)
            }
        };

        if let Some(cid) = channel_id {
            gw.send_voice_state_update(
                guild_id.as_deref(),
                Some(cid.as_str()),
                self.self_mute.load(Ordering::Relaxed),
                self.self_deaf.load(Ordering::Relaxed),
                video_flag,
            );
        }
        self.emit_status(app);
    }

    /// Called by Main Gateway when `VOICE_STATE_UPDATE` arrives.
    pub fn on_voice_state_update(&self, app: AppHandle, vs: &VoiceStateInfo) {
        let should_launch = {
            let Ok(mut meta) = self.meta.write() else {
                return;
            };
            let is_self = meta.user_id.as_deref() == Some(vs.user_id.as_str());
            if !is_self {
                return;
            }
            if vs.channel_id.is_none() && meta.state != "disconnected" {
                meta.state = "disconnected".to_string();
                meta.channel_id = None;
                meta.guild_id = None;
                drop(meta);
                self.abort_voice_transport();
                if let Ok(tx) = self.audio_cmd_tx.lock() {
                    let _ = tx.send(AudioEngineCmd::StopCall);
                }
                self.emit_status(&app);
                return;
            }
            if !vs.session_id.is_empty() {
                meta.session_id = Some(vs.session_id.clone());
            }
            match (&meta.session_id, &meta.voice_token, &meta.endpoint) {
                (Some(sid), Some(tok), Some(ep)) => {
                    let key = (sid.clone(), tok.clone(), ep.clone());
                    if meta.launched_key.as_ref() != Some(&key) {
                        meta.launched_key = Some(key);
                        true
                    } else {
                        false
                    }
                }
                _ => false,
            }
        };

        if should_launch {
            self.start_voice_gateway_handshake(app);
        }
    }

    /// Called by Main Gateway when `VOICE_SERVER_UPDATE` arrives.
    pub fn on_voice_server_update(
        &self,
        app: AppHandle,
        guild_id: Option<String>,
        channel_id: Option<String>,
        token: String,
        endpoint: Option<String>,
    ) {
        let should_launch = {
            let Ok(mut meta) = self.meta.write() else {
                return;
            };
            let matches = (guild_id.is_some() && meta.guild_id == guild_id)
                || (channel_id.is_some() && meta.channel_id == channel_id);
            if !matches {
                return;
            }
            meta.voice_token = Some(token);
            if let Some(ep) = endpoint {
                meta.region = ep.split('.').next().map(str::to_string);
                meta.endpoint = Some(ep);
            }
            match (&meta.session_id, &meta.voice_token, &meta.endpoint) {
                (Some(sid), Some(tok), Some(ep)) => {
                    let key = (sid.clone(), tok.clone(), ep.clone());
                    if meta.launched_key.as_ref() != Some(&key) {
                        meta.launched_key = Some(key);
                        true
                    } else {
                        false
                    }
                }
                _ => false,
            }
        };

        if should_launch {
            self.start_voice_gateway_handshake(app);
        }
    }

    fn abort_voice_transport(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut guard) = self.voice_task.lock() {
            if let Some(handle) = guard.take() {
                handle.abort();
            }
        }
    }

    fn start_voice_gateway_handshake(&self, app: AppHandle) {
        let params = {
            let Ok(meta) = self.meta.read() else {
                return;
            };
            let server_id = meta.guild_id.clone().or_else(|| meta.channel_id.clone());
            match (
                server_id,
                meta.channel_id.clone(),
                meta.user_id.clone(),
                meta.session_id.clone(),
                meta.voice_token.clone(),
                meta.endpoint.clone(),
            ) {
                (Some(srv), Some(cid), Some(uid), Some(sid), Some(tok), Some(ep)) => {
                    (srv, cid, uid, sid, tok, ep)
                }
                _ => return,
            }
        };

        self.abort_voice_transport();
        let gen = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        let generation = Arc::clone(&self.generation);
        let meta = Arc::clone(&self.meta);
        let mixer = Arc::clone(&self.mixer);

        let (opus_tx, opus_rx) = mpsc::unbounded_channel::<(Vec<u8>, bool)>();
        if let Ok(tx) = self.audio_cmd_tx.lock() {
            let _ = tx.send(AudioEngineCmd::StartCall { opus_tx });
        }

        let handle = tauri::async_runtime::spawn(async move {
            run_voice_gateway_v8(
                app,
                gen,
                generation,
                meta,
                mixer,
                params.0,
                params.1,
                params.2,
                params.3,
                params.4,
                params.5,
                opus_rx,
            )
            .await;
        });

        if let Ok(mut guard) = self.voice_task.lock() {
            *guard = Some(handle);
        }
    }

    // --- Native Local Soundboard Management ---

    fn soundboard_dir(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app
            .path()
            .resolve("soundboard", BaseDirectory::AppData)
            .map_err(|e| format!("Failed resolving soundboard directory: {e}"))?;
        let clips_dir = dir.join("clips");
        fs::create_dir_all(&clips_dir)
            .map_err(|e| format!("Failed creating soundboard directory: {e}"))?;
        Ok(dir)
    }

    fn load_soundboard_index(app: &AppHandle) -> Vec<SoundboardClip> {
        let Ok(dir) = Self::soundboard_dir(app) else {
            return Vec::new();
        };
        let path = dir.join("index.json");
        let Ok(raw) = fs::read_to_string(path) else {
            return Vec::new();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    fn save_soundboard_index(app: &AppHandle, clips: &[SoundboardClip]) -> Result<(), String> {
        let dir = Self::soundboard_dir(app)?;
        let path = dir.join("index.json");
        let json = serde_json::to_string_pretty(clips)
            .map_err(|e| format!("Failed serializing soundboard index: {e}"))?;
        fs::write(path, json).map_err(|e| format!("Failed saving soundboard index: {e}"))
    }

    pub fn list_soundboard_clips(&self, app: &AppHandle) -> Vec<SoundboardClip> {
        Self::load_soundboard_index(app)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn import_soundboard_clip(
        &self,
        app: &AppHandle,
        name: String,
        category: String,
        icon: String,
        original_file_name: String,
        bytes_b64: String,
        hotkey: Option<String>,
    ) -> Result<SoundboardClip, String> {
        let raw_bytes = STANDARD
            .decode(bytes_b64.trim())
            .map_err(|e| format!("Invalid base64 audio data: {e}"))?;
        let ext = original_file_name
            .rsplit('.')
            .next()
            .unwrap_or("wav")
            .to_lowercase();
        let (pcm_48k, duration_ms) = decode_audio_bytes_to_48k_mono(raw_bytes.clone(), Some(&ext))?;

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let id = format!("sb_{ts}");
        let safe_ext = match ext.as_str() {
            "mp3" | "wav" | "ogg" | "flac" => ext.as_str(),
            _ => "audio",
        };
        let file_name = format!("{id}.{safe_ext}");

        let dir = Self::soundboard_dir(app)?;
        fs::write(dir.join("clips").join(&file_name), &raw_bytes)
            .map_err(|e| format!("Failed writing soundboard clip: {e}"))?;

        let clip = SoundboardClip {
            id: id.clone(),
            name: if name.trim().is_empty() {
                original_file_name
            } else {
                name.trim().to_string()
            },
            icon: if icon.trim().is_empty() {
                "sound".to_string()
            } else {
                icon.trim().to_string()
            },
            category: if category.trim().is_empty() {
                "General".to_string()
            } else {
                category.trim().to_string()
            },
            file_name,
            duration_ms,
            volume: 1.0,
            hotkey: hotkey.filter(|s| !s.trim().is_empty()),
        };

        let mut clips = Self::load_soundboard_index(app);
        clips.push(clip.clone());
        Self::save_soundboard_index(app, &clips)?;

        if let Ok(mut cache) = self.decoded_soundboard_cache.write() {
            cache.insert(id, Arc::new(pcm_48k));
        }

        Ok(clip)
    }

    pub fn delete_soundboard_clip(&self, app: &AppHandle, clip_id: &str) -> Result<Vec<SoundboardClip>, String> {
        let mut clips = Self::load_soundboard_index(app);
        if let Some(idx) = clips.iter().position(|c| c.id == clip_id) {
            let removed = clips.remove(idx);
            if let Ok(dir) = Self::soundboard_dir(app) {
                let _ = fs::remove_file(dir.join("clips").join(removed.file_name));
            }
            Self::save_soundboard_index(app, &clips)?;
            if let Ok(mut cache) = self.decoded_soundboard_cache.write() {
                cache.remove(clip_id);
            }
        }
        Ok(clips)
    }

    pub fn play_soundboard_clip(
        &self,
        app: &AppHandle,
        clip_id: &str,
        local_only: bool,
    ) -> Result<(), String> {
        let clips = Self::load_soundboard_index(app);
        let clip = clips
            .into_iter()
            .find(|c| c.id == clip_id)
            .ok_or_else(|| "Soundboard clip not found.".to_string())?;

        let samples = {
            if let Some(cached) = self
                .decoded_soundboard_cache
                .read()
                .ok()
                .and_then(|c| c.get(clip_id).cloned())
            {
                cached
            } else {
                let dir = Self::soundboard_dir(app)?;
                let bytes = fs::read(dir.join("clips").join(&clip.file_name))
                    .map_err(|e| format!("Failed reading soundboard audio file: {e}"))?;
                let ext = clip.file_name.rsplit('.').next();
                let (pcm, _) = decode_audio_bytes_to_48k_mono(bytes, ext)?;
                let arc = Arc::new(pcm);
                if let Ok(mut cache) = self.decoded_soundboard_cache.write() {
                    cache.insert(clip.id.clone(), Arc::clone(&arc));
                }
                arc
            }
        };

        let in_call = self
            .meta
            .read()
            .map(|m| m.state == "connected")
            .unwrap_or(false);

        if let Ok(mut m) = self.mixer.lock() {
            m.local_soundboard.push(ActiveSoundboardPlay {
                samples: Arc::clone(&samples),
                cursor: 0,
                volume: clip.volume,
            });
            if !local_only && in_call {
                m.outbound_soundboard.push(ActiveSoundboardPlay {
                    samples,
                    cursor: 0,
                    volume: clip.volume,
                });
            }
        }
        Ok(())
    }

    pub fn stop_all_soundboard_clips(&self) {
        if let Ok(mut m) = self.mixer.lock() {
            m.local_soundboard.clear();
            m.outbound_soundboard.clear();
        }
    }

    /// Plays a Voicemod Tuna / community sound directly into the outgoing Rust Opus voice stream
    /// + local preview (with RAM PCM caching for 0 ms replays), optionally saving it to Local Soundboard.
    pub async fn play_community_sound(
        &self,
        app: &AppHandle,
        http: &reqwest::Client,
        sound: CommunitySound,
        save_to_local: bool,
        local_only: bool,
    ) -> Result<Option<SoundboardClip>, String> {
        if !is_allowed_community_audio_url(&sound.audio_url) {
            return Err("Blocked untrusted soundboard audio URL.".to_string());
        }

        let cache_key = format!("community:{}", sound.id);
        let mut downloaded_bytes: Option<Vec<u8>> = None;

        let samples = {
            if let Some(cached) = self
                .decoded_soundboard_cache
                .read()
                .ok()
                .and_then(|c| c.get(&cache_key).cloned())
            {
                cached
            } else {
                let resp = http
                    .get(&sound.audio_url)
                    .send()
                    .await
                    .map_err(|e| format!("Failed downloading sound: {e}"))?;
                if !resp.status().is_success() {
                    return Err(format!(
                        "Sound host returned HTTP {}",
                        resp.status().as_u16()
                    ));
                }
                let bytes = resp
                    .bytes()
                    .await
                    .map_err(|e| format!("Failed reading sound audio bytes: {e}"))?
                    .to_vec();
                let ext = if sound.audio_url.to_ascii_lowercase().contains(".ogg") {
                    "ogg"
                } else if sound.audio_url.to_ascii_lowercase().contains(".wav") {
                    "wav"
                } else {
                    "mp3"
                };
                let (pcm, _) = decode_audio_bytes_to_48k_mono(bytes.clone(), Some(ext))?;
                downloaded_bytes = Some(bytes);
                let arc = Arc::new(pcm);
                if let Ok(mut cache) = self.decoded_soundboard_cache.write() {
                    if cache.len() > 80 {
                        cache.clear();
                    }
                    cache.insert(cache_key.clone(), Arc::clone(&arc));
                }
                arc
            }
        };

        let saved_clip = if save_to_local {
            let raw = match downloaded_bytes {
                Some(b) => b,
                None => http
                    .get(&sound.audio_url)
                    .send()
                    .await
                    .map_err(|e| format!("Failed downloading sound to save: {e}"))?
                    .bytes()
                    .await
                    .map_err(|e| format!("Failed reading sound bytes: {e}"))?
                    .to_vec(),
            };
            let ext = if sound.audio_url.to_ascii_lowercase().contains(".ogg") {
                "ogg"
            } else {
                "mp3"
            };
            let clip = self.import_soundboard_clip(
                app,
                sound.title.clone(),
                if sound.category.is_empty() {
                    "Voicemod".to_string()
                } else {
                    sound.category.clone()
                },
                "sound".to_string(),
                format!("{}.{ext}", sound.id),
                STANDARD.encode(&raw),
                None,
            )?;
            Some(clip)
        } else {
            None
        };

        let in_call = self
            .meta
            .read()
            .map(|m| m.state == "connected")
            .unwrap_or(false);

        if let Ok(mut m) = self.mixer.lock() {
            m.local_soundboard.push(ActiveSoundboardPlay {
                samples: Arc::clone(&samples),
                cursor: 0,
                volume: 1.0,
            });
            if !local_only && in_call {
                m.outbound_soundboard.push(ActiveSoundboardPlay {
                    samples,
                    cursor: 0,
                    volume: 1.0,
                });
            }
        }

        Ok(saved_clip)
    }
}

/// Strict HTTPS host allowlist for zero-key Voicemod Tuna & MyInstants community sound downloads.
pub fn is_allowed_community_audio_url(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let h = host.to_ascii_lowercase();
    h == "voicemod.net"
        || h.ends_with(".voicemod.net")
        || h == "myinstants.com"
        || h.ends_with(".myinstants.com")
}

pub fn parse_voicemod_tuna_response(val: &Value) -> Vec<CommunitySound> {
    let Some(items) = val.get("items").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|item| {
            let id = item.get("id")?.as_str()?.to_string();
            let title = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Sound")
                .trim()
                .to_string();
            let audio_url = item
                .get("path")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    item.get("oggPath")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                })?
                .to_string();
            if !is_allowed_community_audio_url(&audio_url) {
                return None;
            }
            let category = item
                .get("category")
                .and_then(|v| v.as_str())
                .unwrap_or("memes")
                .to_string();
            let author = item
                .get("owner")
                .and_then(|o| o.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("Voicemod Community")
                .to_string();
            let thumbnail_url = item
                .get("thumbnailS")
                .or_else(|| item.get("imagePath"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(str::to_string);
            Some(CommunitySound {
                id,
                title,
                category,
                author,
                thumbnail_url,
                audio_url,
                source: "Voicemod Tuna".to_string(),
            })
        })
        .collect()
}

/// Searches Voicemod Tuna's public 500k+ sound library with zero API keys required.
pub async fn search_voicemod_tuna(
    http: &reqwest::Client,
    query: &str,
    category: Option<&str>,
    page: u32,
) -> Result<Vec<CommunitySound>, String> {
    let mut url = reqwest::Url::parse("https://tuna-api.voicemod.net/v1/sounds/search")
        .map_err(|e| format!("Invalid Tuna URL: {e}"))?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("size", "24");
        pairs.append_pair("page", &page.max(1).to_string());
        let trimmed = query.trim();
        if !trimmed.is_empty() {
            pairs.append_pair("search", trimmed);
        }
        if let Some(cat) = category.map(str::trim).filter(|c| !c.is_empty() && *c != "all") {
            pairs.append_pair("category", cat);
        }
    }

    let resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Could not reach Voicemod Tuna: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Voicemod Tuna returned HTTP {}",
            resp.status().as_u16()
        ));
    }
    let json: Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid Voicemod Tuna response: {e}"))?;
    Ok(parse_voicemod_tuna_response(&json))
}

// --- Discord Voice Gateway v8 + DAVE E2EE + Encrypted UDP Transport Loop ---

pub fn parse_dave_binary_frame(bin: &[u8]) -> Option<(u16, u8, &[u8])> {
    if bin.len() < 3 {
        return None;
    }
    let seq = u16::from_be_bytes([bin[0], bin[1]]);
    let op = bin[2];
    Some((seq, op, &bin[3..]))
}

pub fn encode_dave_key_package(key_package: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(1 + key_package.len());
    out.push(26u8);
    out.extend_from_slice(key_package);
    out
}

pub fn encode_dave_commit_welcome(commit: &[u8], welcome: Option<&[u8]>) -> Vec<u8> {
    let extra = welcome.map(|w| w.len()).unwrap_or(0);
    let mut out = Vec::with_capacity(1 + commit.len() + extra);
    out.push(28u8);
    out.extend_from_slice(commit);
    if let Some(w) = welcome {
        out.extend_from_slice(w);
    }
    out
}

#[allow(clippy::too_many_arguments)]
async fn run_voice_gateway_v8(
    app: AppHandle,
    gen: u64,
    generation: Arc<AtomicU64>,
    meta: Arc<RwLock<VoiceSessionMeta>>,
    mixer: Arc<Mutex<SharedAudioMixer>>,
    server_id: String,
    channel_id: String,
    user_id: String,
    session_id: String,
    voice_token: String,
    endpoint: String,
    mut opus_rx: UnboundedReceiver<(Vec<u8>, bool)>,
) {
    let clean_ep = endpoint
        .trim_start_matches("wss://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let ws_url = if clean_ep.contains('?') {
        format!("wss://{clean_ep}&v=8")
    } else {
        format!("wss://{clean_ep}/?v=8")
    };
    let user_id_u64 = user_id.parse::<u64>().unwrap_or(0);
    let channel_id_u64 = channel_id.parse::<u64>().unwrap_or(0);
    let mut seq_ack: i64 = -1;
    let mut is_resume = false;
    let mut backoff_secs = 1u64;

    while generation.load(Ordering::SeqCst) == gen {
        eprintln!("[discclient::voice] connecting to Voice Gateway v8: {ws_url}");
        let ws_stream = match tokio_tungstenite::connect_async(&ws_url).await {
            Ok((s, _)) => s,
            Err(err) => {
                eprintln!("[discclient::voice] WS connect failed: {err}");
                if let Ok(mut m) = meta.write() {
                    m.state = "reconnecting".to_string();
                    m.error = Some(format!("Voice connection error: {err}"));
                }
                emit_voice_diag(&app);
                tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                backoff_secs = (backoff_secs * 2).min(10);
                continue;
            }
        };

        let (mut ws_write, mut ws_read) = ws_stream.split();
        let mut heartbeat: Option<tokio::time::Interval> = None;
        let mut last_hb_sent: Option<Instant> = None;
        let mut hb_nonce: u64 = 1;

        let mut local_ssrc: u32 = 0;
        let mut selected_mode: Option<VoiceCipherMode> = None;
        let mut udp_socket: Option<Arc<UdpSocket>> = None;
        let mut udp_dest: Option<SocketAddr> = None;
        let mut secret_key: Option<[u8; 32]> = None;

        // Shared DAVE E2EE session state (OpenMLS via `davey`)
        let dave_session: Arc<Mutex<Option<DaveSession>>> = Arc::new(Mutex::new(None));
        let mut dave_protocol_version: u16 = 0;

        // RTP TX state
        let mut rtp_seq: u16 = 0;
        let mut rtp_ts: u32 = 0;
        let mut rtp_nonce_counter: u32 = 1;
        let mut currently_speaking = false;
        let mut silence_frames_remaining: u8 = 0;

        // UDP RX background task handle
        let mut rx_task: Option<JoinHandle<()>> = None;
        let packets_received = Arc::new(AtomicU32::new(0));
        let packets_lost = Arc::new(AtomicU32::new(0));

        // Send Identify (op 0) with max_dave_protocol_version or Resume (op 7)
        let init_msg = if is_resume && seq_ack >= 0 {
            serde_json::json!({
                "op": 7,
                "d": {
                    "server_id": server_id,
                    "session_id": session_id,
                    "token": voice_token,
                    "seq_ack": seq_ack,
                }
            })
        } else {
            serde_json::json!({
                "op": 0,
                "d": {
                    "server_id": server_id,
                    "user_id": user_id,
                    "session_id": session_id,
                    "token": voice_token,
                    "max_dave_protocol_version": DAVE_PROTOCOL_VERSION,
                    "video": true,
                    "streams": [{
                        "type": "video",
                        "rid": "100",
                        "quality": 100
                    }]
                }
            })
        };

        if ws_write
            .send(WsMessage::Text(init_msg.to_string().into()))
            .await
            .is_err()
        {
            break;
        }

        let mut fatal_close = false;

        while generation.load(Ordering::SeqCst) == gen {
            tokio::select! {
                ws_msg = ws_read.next() => {
                    let Some(Ok(frame)) = ws_msg else {
                        break;
                    };
                    match frame {
                        // Binary Voice Gateway v8 frames carry DAVE MLS payloads (Op 25, 27, 29, 30)
                        WsMessage::Binary(bin) => {
                            let Some((seq, op, body)) = parse_dave_binary_frame(&bin) else {
                                continue;
                            };
                            seq_ack = seq as i64;
                            match op {
                                // Op 25: DAVE MLS External Sender
                                25 => {
                                    if let Ok(mut guard) = dave_session.lock() {
                                        if let Some(ref mut dave) = *guard {
                                            if let Err(err) = dave.set_external_sender(body) {
                                                eprintln!("[discclient::voice::dave] set_external_sender error: {err:?}");
                                            }
                                        }
                                    }
                                }
                                // Op 27: DAVE MLS Proposals
                                27 => {
                                    if body.len() < 2 {
                                        continue;
                                    }
                                    let op_type = if body[0] == 1 {
                                        ProposalsOperationType::REVOKE
                                    } else {
                                        ProposalsOperationType::APPEND
                                    };
                                    let commit_payload = {
                                        let mut guard = match dave_session.lock() {
                                            Ok(g) => g,
                                            Err(_) => continue,
                                        };
                                        match guard.as_mut() {
                                            Some(dave) => match dave.process_proposals(op_type, &body[1..], None) {
                                                Ok(Some(cw)) => Some(encode_dave_commit_welcome(&cw.commit, cw.welcome.as_deref())),
                                                Ok(None) => None,
                                                Err(err) => {
                                                    eprintln!("[discclient::voice::dave] process_proposals error: {err:?}");
                                                    None
                                                }
                                            },
                                            None => None,
                                        }
                                    };
                                    if let Some(payload) = commit_payload {
                                        let _ = ws_write.send(WsMessage::Binary(payload.into())).await;
                                    }
                                }
                                // Op 29: DAVE MLS Announce Commit Transition
                                29 => {
                                    if body.len() < 3 {
                                        continue;
                                    }
                                    let transition_id = u16::from_be_bytes([body[0], body[1]]);
                                    let commit_bytes = &body[2..];
                                    enum CommitAction {
                                        Ready(u16),
                                        Invalid(u16, Option<Vec<u8>>),
                                        None,
                                    }
                                    let action = {
                                        let mut guard = match dave_session.lock() {
                                            Ok(g) => g,
                                            Err(_) => continue,
                                        };
                                        match guard.as_mut() {
                                            Some(dave) => match dave.process_commit(commit_bytes) {
                                                Ok(true) => {
                                                    let _ = dave.prepare_transition(transition_id, dave_protocol_version);
                                                    if transition_id != 0 {
                                                        CommitAction::Ready(transition_id)
                                                    } else {
                                                        CommitAction::None
                                                    }
                                                }
                                                Ok(false) => CommitAction::None,
                                                Err(err) => {
                                                    eprintln!("[discclient::voice::dave] process_commit error: {err:?}");
                                                    let kp = NonZeroU16::new(dave_protocol_version)
                                                        .and_then(|v| {
                                                            let _ = dave.reinit(v, user_id_u64, channel_id_u64, None);
                                                            dave.create_key_package().ok()
                                                        });
                                                    CommitAction::Invalid(transition_id, kp)
                                                }
                                            },
                                            None => CommitAction::None,
                                        }
                                    };
                                    match action {
                                        CommitAction::Ready(tid) => {
                                            let ready = serde_json::json!({ "op": 23, "d": { "transition_id": tid } });
                                            let _ = ws_write.send(WsMessage::Text(ready.to_string().into())).await;
                                        }
                                        CommitAction::Invalid(tid, kp) => {
                                            let inv = serde_json::json!({ "op": 31, "d": { "transition_id": tid } });
                                            let _ = ws_write.send(WsMessage::Text(inv.to_string().into())).await;
                                            if let Some(pkg) = kp {
                                                let _ = ws_write.send(WsMessage::Binary(encode_dave_key_package(&pkg).into())).await;
                                            }
                                        }
                                        CommitAction::None => {}
                                    }
                                }
                                // Op 30: DAVE MLS Welcome
                                30 => {
                                    if body.len() < 3 {
                                        continue;
                                    }
                                    let transition_id = u16::from_be_bytes([body[0], body[1]]);
                                    let welcome_bytes = &body[2..];
                                    enum WelcomeAction {
                                        Ready(u16),
                                        Invalid(u16, Option<Vec<u8>>),
                                        None,
                                    }
                                    let action = {
                                        let mut guard = match dave_session.lock() {
                                            Ok(g) => g,
                                            Err(_) => continue,
                                        };
                                        match guard.as_mut() {
                                            Some(dave) => match dave.process_welcome(welcome_bytes, None) {
                                                Ok(()) => {
                                                    let _ = dave.prepare_transition(transition_id, dave_protocol_version);
                                                    if transition_id == 0 {
                                                        let _ = dave.execute_transition(0);
                                                        WelcomeAction::None
                                                    } else {
                                                        WelcomeAction::Ready(transition_id)
                                                    }
                                                }
                                                Err(err) => {
                                                    eprintln!("[discclient::voice::dave] process_welcome error: {err:?}");
                                                    let kp = NonZeroU16::new(dave_protocol_version)
                                                        .and_then(|v| {
                                                            let _ = dave.reinit(v, user_id_u64, channel_id_u64, None);
                                                            dave.create_key_package().ok()
                                                        });
                                                    WelcomeAction::Invalid(transition_id, kp)
                                                }
                                            },
                                            None => WelcomeAction::None,
                                        }
                                    };
                                    match action {
                                        WelcomeAction::Ready(tid) => {
                                            let ready = serde_json::json!({ "op": 23, "d": { "transition_id": tid } });
                                            let _ = ws_write.send(WsMessage::Text(ready.to_string().into())).await;
                                        }
                                        WelcomeAction::Invalid(tid, kp) => {
                                            let inv = serde_json::json!({ "op": 31, "d": { "transition_id": tid } });
                                            let _ = ws_write.send(WsMessage::Text(inv.to_string().into())).await;
                                            if let Some(pkg) = kp {
                                                let _ = ws_write.send(WsMessage::Binary(encode_dave_key_package(&pkg).into())).await;
                                            }
                                        }
                                        WelcomeAction::None => {}
                                    }
                                }
                                _ => {}
                            }
                            continue;
                        }
                        WsMessage::Close(cf) => {
                            let code = cf.as_ref().map(|c| u16::from(c.code));
                            let reason = cf.as_ref().map(|c| c.reason.to_string()).unwrap_or_default();
                            eprintln!("[discclient::voice] Voice WS closed: code={code:?} reason={reason}");
                            if matches!(code, Some(4004 | 4006 | 4009 | 4014)) {
                                is_resume = false;
                            }
                            if matches!(code, Some(4004 | 4014 | 4017)) {
                                fatal_close = true;
                                if let Ok(mut m) = meta.write() {
                                    m.state = "error".to_string();
                                    m.error = Some(format!(
                                        "Voice closed (code {}){}",
                                        code.unwrap_or(0),
                                        if reason.is_empty() { String::new() } else { format!(": {reason}") }
                                    ));
                                }
                                emit_voice_diag(&app);
                            }
                            break;
                        }
                        WsMessage::Text(text) => {
                            let Ok(val) = serde_json::from_str::<Value>(&text) else {
                                continue;
                            };
                            if let Some(seq) = val.get("seq").and_then(|v| v.as_i64()) {
                                seq_ack = seq;
                            }
                            let op = val.get("op").and_then(|v| v.as_u64()).unwrap_or(999);
                            let d = val.get("d").unwrap_or(&Value::Null);

                            match op {
                                // Op 8: Hello
                                8 => {
                                    let hb_ms = d
                                        .get("heartbeat_interval")
                                        .and_then(|v| v.as_f64())
                                        .unwrap_or(13750.0)
                                        .max(2000.0) as u64;
                                    let mut interval = tokio::time::interval(Duration::from_millis(hb_ms));
                                    interval.reset();
                                    heartbeat = Some(interval);
                                }
                                // Op 6: Heartbeat ACK -> update real RTT ping & packet loss %
                                6 => {
                                    if let Some(sent_at) = last_hb_sent.take() {
                                        let ms = sent_at.elapsed().as_millis() as u64;
                                        let rx_cnt = packets_received.load(Ordering::Relaxed);
                                        let lost_cnt = packets_lost.load(Ordering::Relaxed);
                                        let total = rx_cnt + lost_cnt;
                                        let loss_pct = if total > 0 {
                                            (lost_cnt as f32 / total as f32) * 100.0
                                        } else {
                                            0.0
                                        };
                                        if let Ok(mut m) = meta.write() {
                                            m.ping_ms = Some(ms);
                                            m.packet_loss_pct = (loss_pct * 10.0).round() / 10.0;
                                        }
                                        emit_voice_diag(&app);
                                    }
                                }
                                // Op 2: Ready -> perform UDP IP Discovery & negotiate modern AEAD mode
                                2 => {
                                    local_ssrc = d.get("ssrc").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                                    let ip = d.get("ip").and_then(|v| v.as_str()).unwrap_or("");
                                    let port = d.get("port").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
                                    let modes: Vec<String> = d
                                        .get("modes")
                                        .and_then(|v| v.as_array())
                                        .map(|arr| {
                                            arr.iter()
                                                .filter_map(|v| v.as_str().map(str::to_string))
                                                .collect()
                                        })
                                        .unwrap_or_default();

                                    let Some(mode) = select_encryption_mode(&modes) else {
                                        eprintln!(
                                            "[discclient::voice] server offered no modern AEAD mode: {modes:?}"
                                        );
                                        if let Ok(mut m) = meta.write() {
                                            m.state = "error".to_string();
                                            m.error = Some(
                                                "Voice server did not offer AEAD RTP encryption."
                                                    .to_string(),
                                            );
                                        }
                                        emit_voice_diag(&app);
                                        return;
                                    };
                                    selected_mode = Some(mode);

                                    let dest_str = format!("{ip}:{port}");
                                    let Ok(mut addrs) = dest_str.to_socket_addrs() else {
                                        eprintln!("[discclient::voice] failed resolving UDP endpoint {dest_str}");
                                        break;
                                    };
                                    let Some(dest_addr) = addrs.next() else {
                                        break;
                                    };

                                    let bind_addr = if dest_addr.is_ipv6() {
                                        "[::]:0"
                                    } else {
                                        "0.0.0.0:0"
                                    };
                                    let Ok(sock) = UdpSocket::bind(bind_addr).await else {
                                        eprintln!("[discclient::voice] failed binding local UDP socket");
                                        break;
                                    };
                                    let sock = Arc::new(sock);

                                    // UDP IP Discovery
                                    let req = encode_ip_discovery_request(local_ssrc);
                                    if sock.send_to(&req, dest_addr).await.is_err() {
                                        break;
                                    }
                                    let mut disc_buf = [0u8; 128];
                                    let disc_res = tokio::time::timeout(
                                        Duration::from_secs(4),
                                        sock.recv_from(&mut disc_buf),
                                    )
                                    .await;
                                    let (ext_ip, ext_port) = match disc_res {
                                        Ok(Ok((n, _))) => match decode_ip_discovery_response(&disc_buf[..n]) {
                                            Ok(pair) => pair,
                                            Err(e) => {
                                                eprintln!("[discclient::voice] IP discovery decode error: {e}");
                                                break;
                                            }
                                        },
                                        _ => {
                                            eprintln!("[discclient::voice] UDP IP discovery timed out");
                                            break;
                                        }
                                    };

                                    udp_socket = Some(sock);
                                    udp_dest = Some(dest_addr);

                                    eprintln!(
                                        "[discclient::voice] UDP discovered {}:{} | mode={}",
                                        ext_ip,
                                        ext_port,
                                        mode.as_discord_str()
                                    );

                                    let select_proto = serde_json::json!({
                                        "op": 1,
                                        "d": {
                                            "protocol": "udp",
                                            "data": {
                                                "address": ext_ip,
                                                "port": ext_port,
                                                "mode": mode.as_discord_str(),
                                            }
                                        }
                                    });
                                    if ws_write
                                        .send(WsMessage::Text(select_proto.to_string().into()))
                                        .await
                                        .is_err()
                                    {
                                        break;
                                    }
                                }
                                // Op 4: Session Description -> secret_key + dave_protocol_version
                                4 => {
                                    let mode_str = d
                                        .get("mode")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or(MODE_XCHACHA20_RTPSIZE);
                                    if let Some(parsed) = VoiceCipherMode::from_discord_str(mode_str) {
                                        selected_mode = Some(parsed);
                                    }
                                    dave_protocol_version = d
                                        .get("dave_protocol_version")
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(0) as u16;

                                    // Initialize DAVE E2EE session & send Op 26 MLS Key Package when active
                                    let initial_kp = if let Some(ver) = NonZeroU16::new(dave_protocol_version) {
                                        match DaveSession::new(ver, user_id_u64, channel_id_u64, None) {
                                            Ok(mut session) => {
                                                let kp = session.create_key_package().ok();
                                                if let Ok(mut guard) = dave_session.lock() {
                                                    *guard = Some(session);
                                                }
                                                eprintln!("[discclient::voice::dave] initialized DAVE v{dave_protocol_version} session");
                                                kp
                                            }
                                            Err(err) => {
                                                eprintln!("[discclient::voice::dave] init failed: {err:?}");
                                                None
                                            }
                                        }
                                    } else {
                                        if let Ok(mut guard) = dave_session.lock() {
                                            *guard = None;
                                        }
                                        None
                                    };
                                    if let Some(pkg) = initial_kp {
                                        let _ = ws_write
                                            .send(WsMessage::Binary(encode_dave_key_package(&pkg).into()))
                                            .await;
                                    }

                                    let key_bytes: Vec<u8> = d
                                        .get("secret_key")
                                        .and_then(|v| v.as_array())
                                        .map(|arr| {
                                            arr.iter()
                                                .filter_map(|n| n.as_u64().map(|b| b as u8))
                                                .collect()
                                        })
                                        .unwrap_or_default();

                                    if key_bytes.len() == 32 {
                                        let mut key_arr = [0u8; 32];
                                        key_arr.copy_from_slice(&key_bytes);
                                        secret_key = Some(key_arr);
                                        backoff_secs = 1;
                                        is_resume = true;

                                        if let Ok(mut m) = meta.write() {
                                            m.state = "connected".to_string();
                                            let base_mode = selected_mode
                                                .map(|md| md.as_discord_str())
                                                .unwrap_or(MODE_XCHACHA20_RTPSIZE);
                                            m.encryption_mode = Some(if dave_protocol_version > 0 {
                                                format!("{base_mode} + DAVE v{dave_protocol_version} E2EE")
                                            } else {
                                                base_mode.to_string()
                                            });
                                            m.error = None;
                                        }
                                        emit_voice_diag(&app);

                                        // Spawn UDP receive + AEAD decrypt + DAVE E2EE decrypt + Opus decode task
                                        if let (Some(sock), Some(mode)) = (udp_socket.clone(), selected_mode) {
                                            if let Some(prev) = rx_task.take() {
                                                prev.abort();
                                            }
                                            let gen_rx = Arc::clone(&generation);
                                            let mixer_rx = Arc::clone(&mixer);
                                            let dave_rx = Arc::clone(&dave_session);
                                            let rx_cnt = Arc::clone(&packets_received);
                                            let lost_cnt = Arc::clone(&packets_lost);
                                            rx_task = Some(tauri::async_runtime::spawn(async move {
                                                let mut buf = [0u8; 4096];
                                                let mut decoders: HashMap<u32, Decoder> = HashMap::new();
                                                let mut last_seqs: HashMap<u32, u16> = HashMap::new();
                                                let mut pcm_out = vec![0.0f32; OPUS_FRAME_SAMPLES * 2];

                                                while gen_rx.load(Ordering::SeqCst) == gen {
                                                    let Ok((n, _)) = sock.recv_from(&mut buf).await else {
                                                        break;
                                                    };
                                                    let Ok(pkt) = decrypt_rtp_packet(mode, &key_arr, &buf[..n]) else {
                                                        continue;
                                                    };
                                                    rx_cnt.fetch_add(1, Ordering::Relaxed);
                                                    if let Some(prev_seq) = last_seqs.insert(pkt.ssrc, pkt.seq) {
                                                        let diff = pkt.seq.wrapping_sub(prev_seq);
                                                        if diff > 1 && diff < 64 {
                                                            lost_cnt.fetch_add((diff - 1) as u32, Ordering::Relaxed);
                                                        }
                                                    }
                                                    if pkt.payload.is_empty() {
                                                        continue;
                                                    }

                                                    // Apply DAVE E2EE decryption if active for this sender
                                                    let sender_uid = mixer_rx
                                                        .lock()
                                                        .ok()
                                                        .and_then(|m| m.ssrc_to_user.get(&pkt.ssrc).cloned())
                                                        .and_then(|s| s.parse::<u64>().ok());

                                                    let opus_frame: Vec<u8> = if let Some(uid) = sender_uid {
                                                        let mut maybe_plain = None;
                                                        let mut passthrough = true;
                                                        if let Ok(mut guard) = dave_rx.lock() {
                                                            if let Some(ref mut dave) = *guard {
                                                                if dave.is_ready() && !dave.can_passthrough(uid) {
                                                                    passthrough = false;
                                                                    match dave.decrypt(uid, MediaType::AUDIO, &pkt.payload) {
                                                                        Ok(plain) => maybe_plain = Some(plain),
                                                                        Err(err) => {
                                                                            if rx_cnt.load(Ordering::Relaxed) <= 8 {
                                                                                eprintln!("[discclient::voice::dave] decrypt error for uid={uid}: {err:?}");
                                                                            }
                                                                        }
                                                                    }
                                                                }
                                                            }
                                                        }
                                                        if let Some(p) = maybe_plain {
                                                            p
                                                        } else if passthrough {
                                                            pkt.payload
                                                        } else {
                                                            continue;
                                                        }
                                                    } else {
                                                        let dave_active = dave_rx
                                                            .lock()
                                                            .ok()
                                                            .and_then(|g| g.as_ref().map(|d| d.is_ready()))
                                                            .unwrap_or(false);
                                                        if dave_active {
                                                            continue;
                                                        }
                                                        pkt.payload
                                                    };

                                                    let dec = decoders.entry(pkt.ssrc).or_insert_with(|| {
                                                        Decoder::new(VOICE_SAMPLE_RATE, Channels::Mono)
                                                            .expect("opus decoder")
                                                    });
                                                    if let Ok(samples) = dec.decode_float(&opus_frame, &mut pcm_out, false) {
                                                        if samples > 0 {
                                                            if let Ok(mut m) = mixer_rx.lock() {
                                                                m.push_remote_pcm(pkt.ssrc, &pcm_out[..samples]);
                                                            }
                                                        }
                                                    }
                                                }
                                            }));
                                        }
                                        eprintln!("[discclient::voice] voice session encrypted & live (dave_v={dave_protocol_version})!");
                                    }
                                }
                                // Op 21: DAVE Prepare Transition
                                21 => {
                                    let transition_id = d.get("transition_id").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
                                    let proto_ver = d.get("protocol_version").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
                                    dave_protocol_version = proto_ver;
                                    if let Ok(mut guard) = dave_session.lock() {
                                        if let Some(ref mut dave) = *guard {
                                            let _ = dave.prepare_transition(transition_id, proto_ver);
                                        }
                                    }
                                    if transition_id != 0 {
                                        let ready = serde_json::json!({ "op": 23, "d": { "transition_id": transition_id } });
                                        let _ = ws_write.send(WsMessage::Text(ready.to_string().into())).await;
                                    }
                                }
                                // Op 22: DAVE Execute Transition
                                22 => {
                                    let transition_id = d.get("transition_id").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
                                    if let Ok(mut guard) = dave_session.lock() {
                                        if let Some(ref mut dave) = *guard {
                                            let _ = dave.execute_transition(transition_id);
                                        }
                                    }
                                }
                                // Op 24: DAVE Prepare Epoch
                                24 => {
                                    let epoch = d.get("epoch").and_then(|v| v.as_u64()).unwrap_or(0);
                                    let proto_ver = d.get("protocol_version").and_then(|v| v.as_u64()).unwrap_or(1) as u16;
                                    dave_protocol_version = proto_ver;
                                    if epoch == 1 {
                                        let kp = NonZeroU16::new(proto_ver).and_then(|ver| {
                                            let mut guard = dave_session.lock().ok()?;
                                            if let Some(ref mut dave) = *guard {
                                                let _ = dave.reinit(ver, user_id_u64, channel_id_u64, None);
                                                dave.create_key_package().ok()
                                            } else {
                                                let mut fresh = DaveSession::new(ver, user_id_u64, channel_id_u64, None).ok()?;
                                                let pkg = fresh.create_key_package().ok();
                                                *guard = Some(fresh);
                                                pkg
                                            }
                                        });
                                        if let Some(pkg) = kp {
                                            let _ = ws_write
                                                .send(WsMessage::Binary(encode_dave_key_package(&pkg).into()))
                                                .await;
                                        }
                                    }
                                }
                                // Op 11: Clients Connect (existing users already in this voice channel)
                                11 => {
                                    if let Some(uids) = d.get("user_ids").and_then(|v| v.as_array()) {
                                        eprintln!(
                                            "[discclient::voice] Op 11 CLIENTS_CONNECT: {} user(s) in channel",
                                            uids.len()
                                        );
                                    }
                                }
                                // Op 12: Client Connect (maps remote user_id <-> audio_ssrc immediately!)
                                12 => {
                                    let audio_ssrc = d
                                        .get("audio_ssrc")
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(0) as u32;
                                    if let Some(uid) = d.get("user_id").and_then(|v| v.as_str()) {
                                        if audio_ssrc != 0 {
                                            if let Ok(mut m) = mixer.lock() {
                                                m.ssrc_to_user.insert(audio_ssrc, uid.to_string());
                                            }
                                            eprintln!(
                                                "[discclient::voice] Op 12 mapped audio_ssrc={audio_ssrc} -> uid={uid}"
                                            );
                                        }
                                    }
                                }
                                // Op 5: Speaking (SSRC -> user_id mapping & live speaking ring)
                                5 => {
                                    let ssrc = d.get("ssrc").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                                    let speaking_bits = d.get("speaking").and_then(|v| v.as_u64()).unwrap_or(0);
                                    if let Some(uid) = d.get("user_id").and_then(|v| v.as_str()) {
                                        if let Ok(mut m) = mixer.lock() {
                                            m.ssrc_to_user.insert(ssrc, uid.to_string());
                                        }
                                        let _ = app.emit_to(
                                            MAIN_WINDOW_LABEL,
                                            VOICE_SPEAKING_EVENT,
                                            VoiceSpeakingEvent {
                                                user_id: uid.to_string(),
                                                ssrc,
                                                speaking: speaking_bits > 0,
                                            },
                                        );
                                    }
                                }
                                // Op 13: Client Disconnect
                                13 => {
                                    if let Some(uid) = d.get("user_id").and_then(|v| v.as_str()) {
                                        let _ = app.emit_to(
                                            MAIN_WINDOW_LABEL,
                                            VOICE_SPEAKING_EVENT,
                                            VoiceSpeakingEvent {
                                                user_id: uid.to_string(),
                                                ssrc: 0,
                                                speaking: false,
                                            },
                                        );
                                    }
                                }
                                // Op 9: Resumed
                                9 => {
                                    backoff_secs = 1;
                                    if let Ok(mut m) = meta.write() {
                                        m.state = "connected".to_string();
                                        m.error = None;
                                    }
                                    emit_voice_diag(&app);
                                }
                                _ => {}
                            }
                        }
                        _ => continue,
                    }
                }

                // Heartbeat tick (Op 3)
                _ = async {
                    if let Some(ref mut hb) = heartbeat {
                        hb.tick().await;
                    } else {
                        std::future::pending::<()>().await;
                    }
                } => {
                    hb_nonce = hb_nonce.wrapping_add(1);
                    last_hb_sent = Some(Instant::now());
                    let hb = serde_json::json!({
                        "op": 3,
                        "d": {
                            "t": hb_nonce,
                            "seq_ack": seq_ack,
                        }
                    });
                    if ws_write.send(WsMessage::Text(hb.to_string().into())).await.is_err() {
                        break;
                    }
                }

                // Outgoing Opus frames from CPAL capture thread
                maybe_opus = opus_rx.recv() => {
                    let Some((opus_bytes, active)) = maybe_opus else {
                        break;
                    };
                    if let (Some(sock), Some(dest), Some(key), Some(mode)) =
                        (udp_socket.as_ref(), udp_dest, secret_key.as_ref(), selected_mode)
                    {
                        if active && !opus_bytes.is_empty() {
                            if !currently_speaking {
                                currently_speaking = true;
                                silence_frames_remaining = 5;
                                let spk = serde_json::json!({
                                    "op": 5,
                                    "d": { "speaking": 1, "delay": 0, "ssrc": local_ssrc }
                                });
                                let _ = ws_write.send(WsMessage::Text(spk.to_string().into())).await;
                                let _ = app.emit_to(
                                    MAIN_WINDOW_LABEL,
                                    VOICE_SPEAKING_EVENT,
                                    VoiceSpeakingEvent {
                                        user_id: user_id.clone(),
                                        ssrc: local_ssrc,
                                        speaking: true,
                                    },
                                );
                            }
                            let outbound_payload: Vec<u8> = {
                                if let Ok(mut guard) = dave_session.lock() {
                                    if let Some(ref mut dave) = *guard {
                                        if dave.can_encrypt() {
                                            dave.encrypt_opus(&opus_bytes)
                                                .map(|cow| cow.into_owned())
                                                .unwrap_or_else(|_| opus_bytes.clone())
                                        } else {
                                            opus_bytes.clone()
                                        }
                                    } else {
                                        opus_bytes.clone()
                                    }
                                } else {
                                    opus_bytes.clone()
                                }
                            };
                            if let Ok(pkt) = encrypt_rtp_packet(
                                mode,
                                key,
                                rtp_seq,
                                rtp_ts,
                                local_ssrc,
                                rtp_nonce_counter,
                                &outbound_payload,
                            ) {
                                let _ = sock.send_to(&pkt, dest).await;
                                rtp_seq = rtp_seq.wrapping_add(1);
                                rtp_ts = rtp_ts.wrapping_add(OPUS_FRAME_SAMPLES as u32);
                                rtp_nonce_counter = rtp_nonce_counter.wrapping_add(1);
                            }
                        } else if currently_speaking {
                            if silence_frames_remaining > 0 {
                                // Send 5 standard Opus DTX silence frames [0xF8, 0xFF, 0xFE] (unencrypted per DAVE spec)
                                silence_frames_remaining -= 1;
                                const OPUS_SILENCE: [u8; 3] = [0xF8, 0xFF, 0xFE];
                                if let Ok(pkt) = encrypt_rtp_packet(
                                    mode,
                                    key,
                                    rtp_seq,
                                    rtp_ts,
                                    local_ssrc,
                                    rtp_nonce_counter,
                                    &OPUS_SILENCE,
                                ) {
                                    let _ = sock.send_to(&pkt, dest).await;
                                    rtp_seq = rtp_seq.wrapping_add(1);
                                    rtp_ts = rtp_ts.wrapping_add(OPUS_FRAME_SAMPLES as u32);
                                    rtp_nonce_counter = rtp_nonce_counter.wrapping_add(1);
                                }
                            } else {
                                currently_speaking = false;
                                let spk = serde_json::json!({
                                    "op": 5,
                                    "d": { "speaking": 0, "delay": 0, "ssrc": local_ssrc }
                                });
                                let _ = ws_write.send(WsMessage::Text(spk.to_string().into())).await;
                                let _ = app.emit_to(
                                    MAIN_WINDOW_LABEL,
                                    VOICE_SPEAKING_EVENT,
                                    VoiceSpeakingEvent {
                                        user_id: user_id.clone(),
                                        ssrc: local_ssrc,
                                        speaking: false,
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }

        if let Some(prev) = rx_task.take() {
            prev.abort();
        }
        if fatal_close || generation.load(Ordering::SeqCst) != gen {
            break;
        }
        tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
        backoff_secs = (backoff_secs * 2).min(10);
    }
}

fn emit_voice_diag(app: &AppHandle) {
    let vm = app.state::<VoiceManager>();
    vm.emit_status(app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_modern_aead_mode_and_rejects_xsalsa20() {
        let offered_both = vec![
            "xsalsa20_poly1305".to_string(),
            MODE_AES256_GCM_RTPSIZE.to_string(),
            MODE_XCHACHA20_RTPSIZE.to_string(),
        ];
        assert_eq!(
            select_encryption_mode(&offered_both),
            Some(VoiceCipherMode::AeadXChaCha20Poly1305RtpSize)
        );

        let offered_aes_only = vec![
            "xsalsa20_poly1305_lite".to_string(),
            MODE_AES256_GCM_RTPSIZE.to_string(),
        ];
        assert_eq!(
            select_encryption_mode(&offered_aes_only),
            Some(VoiceCipherMode::AeadAes256GcmRtpSize)
        );

        let deprecated_only = vec![
            "xsalsa20_poly1305".to_string(),
            "xsalsa20_poly1305_suffix".to_string(),
        ];
        assert_eq!(select_encryption_mode(&deprecated_only), None);
    }

    #[test]
    fn aead_rtp_xchacha20_and_aes256_roundtrip_and_tamper_rejection() {
        let key = [0x42u8; 32];
        let opus = vec![0xF8, 0xFF, 0xFE, 0x11, 0x22, 0x33, 0x44];

        for mode in [
            VoiceCipherMode::AeadXChaCha20Poly1305RtpSize,
            VoiceCipherMode::AeadAes256GcmRtpSize,
        ] {
            let encrypted =
                encrypt_rtp_packet(mode, &key, 1234, 96000, 0xDEADBEEF, 77, &opus).unwrap();
            let decrypted = decrypt_rtp_packet(mode, &key, &encrypted).unwrap();
            assert_eq!(decrypted.seq, 1234);
            assert_eq!(decrypted.timestamp, 96000);
            assert_eq!(decrypted.ssrc, 0xDEADBEEF);
            assert_eq!(decrypted.payload, opus);

            // Tampering with RTP header (AAD) must fail authentication.
            let mut tampered = encrypted.clone();
            tampered[3] ^= 0x01;
            assert!(decrypt_rtp_packet(mode, &key, &tampered).is_err());

            // Tampering with ciphertext must fail authentication.
            let mut tampered_ct = encrypted.clone();
            tampered_ct[14] ^= 0xFF;
            assert!(decrypt_rtp_packet(mode, &key, &tampered_ct).is_err());
        }
    }

    #[test]
    fn encodes_and_decodes_udp_ip_discovery_packets() {
        let req = encode_ip_discovery_request(0x11223344);
        assert_eq!(req.len(), 74);
        assert_eq!(&req[0..4], &[0x00, 0x01, 0x00, 70]);
        assert_eq!(&req[4..8], &[0x11, 0x22, 0x33, 0x44]);

        let mut resp = [0u8; 74];
        resp[0..2].copy_from_slice(&2u16.to_be_bytes());
        resp[2..4].copy_from_slice(&70u16.to_be_bytes());
        resp[4..8].copy_from_slice(&0x11223344u32.to_be_bytes());
        let ip = b"203.0.113.42";
        resp[8..8 + ip.len()].copy_from_slice(ip);
        resp[72..74].copy_from_slice(&51420u16.to_be_bytes());

        let (parsed_ip, parsed_port) = decode_ip_discovery_response(&resp).unwrap();
        assert_eq!(parsed_ip, "203.0.113.42");
        assert_eq!(parsed_port, 51420);
    }

    #[test]
    fn rnnoise_vad_and_mixer_preserve_signal_and_prevent_clipping() {
        let mut denoiser = DenoiseState::new();
        let mut frame = [0.0f32; OPUS_FRAME_SAMPLES];
        for (i, s) in frame.iter_mut().enumerate() {
            *s = (2.0 * std::f32::consts::PI * 440.0 * (i as f32 / VOICE_SAMPLE_RATE as f32)).sin()
                * 0.25;
        }
        let (db_before, rms_before) = rms_to_db(&frame);
        assert!(db_before > -20.0 && rms_before > 0.1);

        let _vad = process_rnnoise_960(&mut denoiser, &mut frame);
        assert!(frame.iter().all(|s| s.is_finite() && s.abs() <= 1.0));

        // Mixer with 200% user + muted user + loud soundboard must soft-clip safely inside [-1, 1]
        let u1 = vec![0.8f32; 64];
        let u2 = vec![0.9f32; 64];
        let sb = vec![0.7f32; 64];
        let mut mixed = vec![0.0f32; 64];
        mix_audio_frames(
            &[
                (
                    &u1,
                    UserAudioSettings {
                        volume: 2.0,
                        muted: false,
                    },
                ),
                (
                    &u2,
                    UserAudioSettings {
                        volume: 2.0,
                        muted: true,
                    },
                ),
            ],
            &sb,
            1.2,
            1.0,
            &mut mixed,
        );
        assert!(mixed.iter().all(|&s| s > 0.9 && s <= 1.0));
    }

    #[test]
    fn synthesizes_chimes_and_resamples_cleanly() {
        let chime = synthesize_chime(VoiceChime::Join);
        assert!(chime.len() > 4000);
        let resampled = resample_mono_linear(&chime, 48_000, 44_100);
        assert!((resampled.len() as i64 - ((chime.len() as f64 * 44100.0 / 48000.0) as i64)).abs() <= 2);

        // Phase-continuous resampler produces smooth output across small chunk boundaries.
        let mut cr = ContinuousResampler::new(48_000, 44_100);
        let mut chunked = Vec::new();
        for chunk in chime.chunks(256) {
            chunked.extend(cr.process(chunk));
        }
        assert!((chunked.len() as i64 - resampled.len() as i64).abs() <= 4);

        // PipeWire / PulseAudio pactl parser extracts friendly descriptions & skips .monitor sources.
        let sample = "Source #1\n\tName: alsa_output.pci.analog-stereo.monitor\n\tDescription: Monitor of Built-in Audio\nSource #2\n\tName: alsa_input.usb-HyperX\n\tDescription: HyperX Cloud II Wireless\n";
        let devs = parse_pactl_devices(sample, true);
        assert_eq!(devs.len(), 1);
        assert_eq!(devs[0].0, "HyperX Cloud II Wireless");
        assert_eq!(devs[0].1, "alsa_input.usb-HyperX");
    }

    #[test]
    fn encodes_and_parses_dave_binary_frames_and_initializes_session() {
        let kp_frame = encode_dave_key_package(&[1, 2, 3, 4]);
        assert_eq!(kp_frame, vec![26, 1, 2, 3, 4]);

        let cw_frame = encode_dave_commit_welcome(&[10, 11], Some(&[20, 21]));
        assert_eq!(cw_frame, vec![28, 10, 11, 20, 21]);

        let raw = vec![0x00, 0x2A, 25, 0xAA, 0xBB];
        let (seq, op, body) = parse_dave_binary_frame(&raw).unwrap();
        assert_eq!(seq, 42);
        assert_eq!(op, 25);
        assert_eq!(body, &[0xAA, 0xBB]);

        let mut session = DaveSession::new(
            NonZeroU16::new(DAVE_PROTOCOL_VERSION).unwrap(),
            123456789,
            987654321,
            None,
        )
        .unwrap();
        let kp = session.create_key_package().unwrap();
        assert!(!kp.is_empty());
    }

    #[test]
    fn clean_voice_boost_amplifies_quiet_speech_and_limits_loud_peaks() {
        let mut st = DynamicBoostState::default();
        // Quiet speech at 0.04 amplitude boosted by +18 dB (~7.94x) -> cleanly amplified ~0.31
        let mut quiet = vec![0.04f32; 480];
        apply_clean_voice_boost(&mut quiet, db_to_linear(18.0), &mut st);
        assert!(quiet[400] > 0.25 && quiet[400] < 0.45);

        // Sudden loud peak at 0.75 boosted by 4x -> smoothly limited below 0.99 without NaN/hard clip
        let mut loud = vec![0.75f32; 960];
        apply_clean_voice_boost(&mut loud, 4.0, &mut st);
        assert!(loud.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
        assert!(loud[959] <= 0.96);
    }

    #[test]
    fn parses_voicemod_tuna_sounds_and_validates_audio_hosts() {
        assert!(is_allowed_community_audio_url(
            "https://us-tuna-sounds-files.voicemod.net/abc.mp3"
        ));
        assert!(is_allowed_community_audio_url(
            "https://www.myinstants.com/media/sounds/vine-boom.mp3"
        ));
        assert!(!is_allowed_community_audio_url("http://127.0.0.1/secret.mp3"));

        let payload = serde_json::json!({
            "items": [
                {
                    "id": "s1",
                    "title": "Vine Boom",
                    "category": "memes",
                    "owner": { "name": "Creator" },
                    "thumbnailS": "https://us-tuna-sounds-images.voicemod.net/s1.jpg",
                    "path": "https://us-tuna-sounds-files.voicemod.net/s1.mp3"
                },
                {
                    "id": "evil",
                    "title": "Blocked",
                    "path": "https://evil.example.com/x.mp3"
                }
            ]
        });
        let sounds = parse_voicemod_tuna_response(&payload);
        assert_eq!(sounds.len(), 1);
        assert_eq!(sounds[0].title, "Vine Boom");
        assert_eq!(sounds[0].source, "Voicemod Tuna");
    }
}
