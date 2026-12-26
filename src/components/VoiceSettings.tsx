import { useEffect, useRef, useState } from "react";
import {
  AudioDeviceList,
  MicLevelEvent,
  VoiceDiagnostics,
  VoicemodState,
  connectVoicemod,
  disconnectVoicemod,
  getVoiceDiagnostics,
  getVoicemodState,
  listAudioDevices,
  onMicLevel,
  onVoiceStatus,
  onVoicemodStatus,
  startMicTest,
  stopMicTest,
  updateVoiceConfig,
} from "../lib/api";
import type { VoiceVideoPrefs } from "../lib/settings";
import {
  IconHeadphones,
  IconMic,
  IconRefresh,
  IconSignal,
  IconSoundboard,
  IconVideo,
  IconVideoOff,
} from "./Icons";

interface VoiceSettingsProps {
  prefs: VoiceVideoPrefs;
  onUpdate: (patch: Partial<VoiceVideoPrefs>) => void;
}

export function VoiceSettings({ prefs, onUpdate }: VoiceSettingsProps) {
  const [devices, setDevices] = useState<AudioDeviceList | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [diag, setDiag] = useState<VoiceDiagnostics | null>(null);
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState<MicLevelEvent>({
    db: -96,
    rms: 0,
    active: false,
  });
  const [recordingPtt, setRecordingPtt] = useState(false);
  const [camPreviewOn, setCamPreviewOn] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [voicemod, setVoicemod] = useState<VoicemodState | null>(null);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewStreamRef = useRef<MediaStream | null>(null);

  const refreshDevices = () => {
    listAudioDevices()
      .then(setDevices)
      .catch(() => {});
    getVoiceDiagnostics()
      .then(setDiag)
      .catch(() => {});
    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => setCameras(list.filter((d) => d.kind === "videoinput")))
        .catch(() => {});
    }
  };

  useEffect(() => {
    refreshDevices();
    getVoicemodState()
      .then(setVoicemod)
      .catch(() => {});

    let unsubVoice: (() => void) | null = null;
    let unsubMic: (() => void) | null = null;
    let unsubVm: (() => void) | null = null;

    onVoiceStatus(setDiag)
      .then((fn) => {
        unsubVoice = fn;
      })
      .catch(() => {});
    onMicLevel(setMicLevel)
      .then((fn) => {
        unsubMic = fn;
      })
      .catch(() => {});
    onVoicemodStatus(setVoicemod)
      .then((fn) => {
        unsubVm = fn;
      })
      .catch(() => {});

    return () => {
      unsubVoice?.();
      unsubMic?.();
      unsubVm?.();
      stopMicTest().catch(() => {});
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
    };
  }, []);

  // Push live voice configuration changes to the Rust audio engine immediately.
  useEffect(() => {
    updateVoiceConfig({
      input_device: prefs.inputDevice === "default" ? null : prefs.inputDevice,
      output_device: prefs.outputDevice === "default" ? null : prefs.outputDevice,
      input_volume: prefs.inputVolume,
      input_boost_db: prefs.inputBoostDb ?? 0,
      output_volume: prefs.outputVolume,
      input_mode: prefs.inputMode,
      vad_threshold_db: prefs.vadThresholdDb,
      vad_auto_sensitivity: prefs.vadAutoSensitivity,
      ptt_release_ms: prefs.pttReleaseMs,
      noise_suppression: prefs.noiseSuppression,
      echo_cancellation: prefs.echoCancellation,
      auto_gain_control: prefs.autoGainControl,
      attenuation: prefs.attenuation,
      soundboard_volume: prefs.soundboardVolume,
      bitrate_kbps: prefs.bitrateKbps,
    }).catch(() => {});
  }, [
    prefs.inputDevice,
    prefs.outputDevice,
    prefs.inputVolume,
    prefs.inputBoostDb,
    prefs.outputVolume,
    prefs.inputMode,
    prefs.vadThresholdDb,
    prefs.vadAutoSensitivity,
    prefs.pttReleaseMs,
    prefs.noiseSuppression,
    prefs.echoCancellation,
    prefs.autoGainControl,
    prefs.attenuation,
    prefs.soundboardVolume,
    prefs.bitrateKbps,
  ]);

  useEffect(() => {
    if (!recordingPtt) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingPtt(false);
        return;
      }
      onUpdate({ pttKeybind: e.code || e.key });
      setRecordingPtt(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recordingPtt, onUpdate]);

  const toggleMicTest = async () => {
    if (micTesting) {
      await stopMicTest().catch(() => {});
      setMicTesting(false);
      setMicLevel({ db: -96, rms: 0, active: false });
    } else {
      await startMicTest().catch(() => {});
      setMicTesting(true);
    }
  };

  const toggleCameraPreview = async () => {
    setCamError(null);
    if (camPreviewOn) {
      if (previewStreamRef.current) {
        previewStreamRef.current.getTracks().forEach((t) => t.stop());
        previewStreamRef.current = null;
      }
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = null;
      }
      setCamPreviewOn(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Camera preview is unavailable in this WebView.");
      return;
    }

    try {
      const videoConstraint: MediaTrackConstraints =
        prefs.cameraDevice && prefs.cameraDevice !== "default"
          ? { deviceId: { exact: prefs.cameraDevice } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } };
      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraint,
        audio: false,
      });
      previewStreamRef.current = stream;
      setCamPreviewOn(true);
      requestAnimationFrame(() => {
        if (previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          previewVideoRef.current.play().catch(() => {});
        }
      });
      refreshDevices();
    } catch (err) {
      setCamError(
        err instanceof Error ? err.message : "Could not access camera device."
      );
    }
  };

  const handleToggleVoicemod = async (enabled: boolean) => {
    onUpdate({ voicemodEnabled: enabled });
    if (enabled) {
      const st = await connectVoicemod(
        prefs.voicemodPort || 59129,
        prefs.voicemodClientKey || ""
      ).catch(() => null);
      if (st) setVoicemod(st);
    } else {
      const st = await disconnectVoicemod().catch(() => null);
      if (st) setVoicemod(st);
    }
  };

  const dbPercent = Math.max(0, Math.min(100, ((micLevel.db + 80) / 80) * 100));
  const thresholdPercent = Math.max(
    0,
    Math.min(100, ((prefs.vadThresholdDb + 80) / 80) * 100)
  );

  return (
    <div className="settings-section voice-settings-root">
      <div className="voice-settings-header-row">
        <div>
          <h2>Voice &amp; Video</h2>
          <p className="settings-lead">
            Native Rust 48 kHz Opus engine with AEAD RTP encryption, local
            RNNoise suppression, hot-swappable audio devices, and live
            diagnostics.
          </p>
        </div>
        <button
          type="button"
          className="ghost-btn"
          onClick={refreshDevices}
          title="Rescan audio and camera devices"
        >
          <IconRefresh size={14} /> Refresh Devices
        </button>
      </div>

      {/* Audio Devices & Volumes */}
      <div className="settings-card">
        <h3>Audio Devices</h3>
        <div className="voice-two-col">
          <div className="voice-field">
            <label>
              <IconMic size={13} /> Input Device
            </label>
            <select
              className="settings-select"
              value={prefs.inputDevice}
              onChange={(e) => onUpdate({ inputDevice: e.target.value })}
            >
              <option value="default">System Default</option>
              {(devices?.inputs ?? []).map((dev) => (
                <option key={dev.name} value={dev.name}>
                  {dev.name}
                  {dev.is_default ? " (Default)" : ""}
                </option>
              ))}
            </select>
            <div className="voice-slider-row">
              <span>Input Volume</span>
              <span className="voice-mono">
                {Math.round(prefs.inputVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              value={Math.round(prefs.inputVolume * 100)}
              onChange={(e) =>
                onUpdate({ inputVolume: Number(e.target.value) / 100 })
              }
            />
            <div className="voice-slider-row">
              <span>
                Clean Mic Boost
                {(prefs.inputBoostDb ?? 0) > 0 && (
                  <span className="voice-boost-pill">STUDIO</span>
                )}
              </span>
              <span className="voice-mono">
                {(prefs.inputBoostDb ?? 0) > 0
                  ? `+${prefs.inputBoostDb} dB`
                  : "Off"}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={18}
              step={1}
              value={prefs.inputBoostDb ?? 0}
              onChange={(e) =>
                onUpdate({ inputBoostDb: Number(e.target.value) })
              }
            />
            <span className="settings-hint">
              Runs after RNNoise through a soft-knee compressor &amp; peak limiter
              so quiet mics get louder without clipping.
            </span>
          </div>

          <div className="voice-field">
            <label>
              <IconHeadphones size={13} /> Output Device
            </label>
            <select
              className="settings-select"
              value={prefs.outputDevice}
              onChange={(e) => onUpdate({ outputDevice: e.target.value })}
            >
              <option value="default">System Default</option>
              {(devices?.outputs ?? []).map((dev) => (
                <option key={dev.name} value={dev.name}>
                  {dev.name}
                  {dev.is_default ? " (Default)" : ""}
                </option>
              ))}
            </select>
            <div className="voice-slider-row">
              <span>Output Volume</span>
              <span className="voice-mono">
                {Math.round(prefs.outputVolume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={200}
              value={Math.round(prefs.outputVolume * 100)}
              onChange={(e) =>
                onUpdate({ outputVolume: Number(e.target.value) / 100 })
              }
            />
          </div>
        </div>

        {/* Live Mic Test Loopback */}
        <div className="voice-mic-test-box">
          <div className="voice-mic-test-top">
            <div>
              <strong>Mic Test</strong>
              <p className="settings-hint">
                Hear your exact microphone loopback with RNNoise and VAD applied
                live.
              </p>
            </div>
            <button
              type="button"
              className={micTesting ? "danger-btn" : "primary-btn"}
              onClick={() => void toggleMicTest()}
            >
              {micTesting ? "Stop Testing" : "Let's Check"}
            </button>
          </div>
          <div className="voice-db-meter" aria-label="Live microphone level">
            <div
              className={`voice-db-fill ${micLevel.active ? "is-active" : ""}`}
              style={{ width: `${micTesting ? dbPercent : 0}%` }}
            />
            {!prefs.vadAutoSensitivity && prefs.inputMode === "vad" && (
              <div
                className="voice-db-threshold-marker"
                style={{ left: `${thresholdPercent}%` }}
                title={`VAD threshold: ${prefs.vadThresholdDb} dB`}
              />
            )}
          </div>
          <div className="voice-db-footer">
            <span className="voice-mono">
              {micTesting ? `${micLevel.db.toFixed(1)} dB` : "Idle"}
            </span>
            <span>
              {micTesting
                ? micLevel.active
                  ? "Transmitting"
                  : "Gated (silent)"
                : "Click Let's Check to monitor audio"}
            </span>
          </div>
        </div>
      </div>

      {/* Input Mode: Voice Activity vs Push to Talk */}
      <div className="settings-card">
        <h3>Input Mode</h3>
        <div className="voice-mode-grid">
          <button
            type="button"
            className={`voice-mode-card ${prefs.inputMode === "vad" ? "is-selected" : ""}`}
            onClick={() => onUpdate({ inputMode: "vad" })}
          >
            <strong>Voice Activity</strong>
            <span>Automatically transmit when speaking above threshold.</span>
          </button>
          <button
            type="button"
            className={`voice-mode-card ${prefs.inputMode === "ptt" ? "is-selected" : ""}`}
            onClick={() => onUpdate({ inputMode: "ptt" })}
          >
            <strong>Push to Talk</strong>
            <span>Hold a keybind to open your microphone cleanly.</span>
          </button>
        </div>

        {prefs.inputMode === "vad" ? (
          <div className="voice-subpanel">
            <label className="settings-toggle-row">
              <span>
                <strong>Automatically determine input sensitivity</strong>
                <small>Adapts continuously to your room noise floor.</small>
              </span>
              <input
                type="checkbox"
                checked={prefs.vadAutoSensitivity}
                onChange={(e) =>
                  onUpdate({ vadAutoSensitivity: e.target.checked })
                }
              />
            </label>
            {!prefs.vadAutoSensitivity && (
              <div className="voice-field">
                <div className="voice-slider-row">
                  <span>Manual Sensitivity Threshold</span>
                  <span className="voice-mono">{prefs.vadThresholdDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-80}
                  max={-10}
                  step={1}
                  value={prefs.vadThresholdDb}
                  onChange={(e) =>
                    onUpdate({ vadThresholdDb: Number(e.target.value) })
                  }
                />
              </div>
            )}
          </div>
        ) : (
          <div className="voice-subpanel voice-two-col">
            <div className="voice-field">
              <label>Push to Talk Keybind</label>
              <button
                type="button"
                className={`ghost-btn voice-keybind-btn ${recordingPtt ? "is-recording" : ""}`}
                onClick={() => setRecordingPtt((r) => !r)}
              >
                {recordingPtt ? "Press any key…" : prefs.pttKeybind || "Backquote"}
              </button>
            </div>
            <div className="voice-field">
              <div className="voice-slider-row">
                <span>Push to Talk Release Delay</span>
                <span className="voice-mono">{prefs.pttReleaseMs} ms</span>
              </div>
              <input
                type="range"
                min={0}
                max={600}
                step={20}
                value={prefs.pttReleaseMs}
                onChange={(e) =>
                  onUpdate({ pttReleaseMs: Number(e.target.value) })
                }
              />
            </div>
          </div>
        )}
      </div>

      {/* Voice Processing */}
      <div className="settings-card">
        <h3>Voice Processing</h3>
        <div className="voice-two-col">
          <div className="voice-field">
            <label>Noise Suppression (Local Free NC)</label>
            <select
              className="settings-select"
              value={prefs.noiseSuppression}
              onChange={(e) =>
                onUpdate({
                  noiseSuppression: e.target.value as "off" | "rnnoise",
                })
              }
            >
              <option value="rnnoise">RNNoise (Neural Local NC)</option>
              <option value="off">Off (Raw Microphone)</option>
            </select>
          </div>
          <div className="voice-field">
            <label>Opus Audio Bitrate</label>
            <select
              className="settings-select"
              value={prefs.bitrateKbps}
              onChange={(e) =>
                onUpdate({ bitrateKbps: Number(e.target.value) })
              }
            >
              <option value={32}>32 kbps (Low Bandwidth)</option>
              <option value={64}>64 kbps (Standard VoIP)</option>
              <option value={96}>96 kbps (High Quality)</option>
              <option value={128}>128 kbps (Studio)</option>
            </select>
          </div>
        </div>

        <label className="settings-toggle-row">
          <span>
            <strong>Echo Cancellation</strong>
            <small>Prevents speaker bleed from re-entering your mic.</small>
          </span>
          <input
            type="checkbox"
            checked={prefs.echoCancellation}
            onChange={(e) => onUpdate({ echoCancellation: e.target.checked })}
          />
        </label>

        <label className="settings-toggle-row">
          <span>
            <strong>Automatic Gain Control (AGC)</strong>
            <small>Normalizes quiet speech while preventing loud spikes.</small>
          </span>
          <input
            type="checkbox"
            checked={prefs.autoGainControl}
            onChange={(e) => onUpdate({ autoGainControl: e.target.checked })}
          />
        </label>

        <label className="settings-toggle-row">
          <span>
            <strong>Attenuation</strong>
            <small>Lowers background soundboard volume while others speak.</small>
          </span>
          <input
            type="checkbox"
            checked={prefs.attenuation}
            onChange={(e) => onUpdate({ attenuation: e.target.checked })}
          />
        </label>

        <div className="voice-field">
          <div className="voice-slider-row">
            <span>
              <IconSoundboard size={13} /> Soundboard Master Volume
            </span>
            <span className="voice-mono">
              {Math.round(prefs.soundboardVolume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={150}
            value={Math.round(prefs.soundboardVolume * 100)}
            onChange={(e) =>
              onUpdate({ soundboardVolume: Number(e.target.value) / 100 })
            }
          />
        </div>
      </div>

      {/* Video & Screenshare Defaults */}
      <div className="settings-card">
        <h3>Video &amp; Screenshare Defaults</h3>
        <div className="voice-two-col">
          <div className="voice-field">
            <label>
              <IconVideo size={13} /> Camera Device
            </label>
            <select
              className="settings-select"
              value={prefs.cameraDevice}
              onChange={(e) => onUpdate({ cameraDevice: e.target.value })}
            >
              <option value="default">System Default Camera</option>
              {cameras.map((c, idx) => (
                <option key={c.deviceId || idx} value={c.deviceId}>
                  {c.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          </div>
          <div className="voice-field">
            <label>Default Screenshare Quality</label>
            <div className="voice-inline-selects">
              <select
                className="settings-select"
                value={prefs.streamResolution}
                onChange={(e) =>
                  onUpdate({
                    streamResolution: e.target.value as
                      | "720p"
                      | "1080p"
                      | "source",
                  })
                }
              >
                <option value="720p">720p</option>
                <option value="1080p">1080p</option>
                <option value="source">Source</option>
              </select>
              <select
                className="settings-select"
                value={prefs.streamFps}
                onChange={(e) =>
                  onUpdate({
                    streamFps: Number(e.target.value) as 15 | 30 | 60,
                  })
                }
              >
                <option value={15}>15 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
              </select>
            </div>
          </div>
        </div>

        <div className="voice-cam-preview-wrap">
          {camPreviewOn ? (
            <video
              ref={previewVideoRef}
              className="voice-cam-preview-video"
              muted
              playsInline
              autoPlay
            />
          ) : (
            <div className="voice-cam-preview-placeholder">
              <IconVideoOff size={22} />
              <span>Camera preview is off</span>
            </div>
          )}
          <div className="voice-cam-preview-actions">
            <button
              type="button"
              className="ghost-btn"
              onClick={() => void toggleCameraPreview()}
            >
              {camPreviewOn ? "Stop Preview" : "Test Camera"}
            </button>
            {camError && <span className="voice-err-text">{camError}</span>}
          </div>
        </div>

        <label className="settings-toggle-row">
          <span>
            <strong>Share System Audio by Default</strong>
            <small>Request desktop audio when starting a screenshare.</small>
          </span>
          <input
            type="checkbox"
            checked={prefs.shareSystemAudio}
            onChange={(e) => onUpdate({ shareSystemAudio: e.target.checked })}
          />
        </label>

        <label className="settings-toggle-row">
          <span>
            <strong>Hardware Video Acceleration</strong>
            <small>Prefer GPU-accelerated video decoding and canvas rendering.</small>
          </span>
          <input
            type="checkbox"
            checked={prefs.hardwareAcceleration}
            onChange={(e) =>
              onUpdate({ hardwareAcceleration: e.target.checked })
            }
          />
        </label>
      </div>

      {/* Voicemod Local Control API Integration (Opt-In) */}
      <div className="settings-card">
        <div className="voice-settings-header-row">
          <div>
            <h3>Voicemod Control API Bridge</h3>
            <p className="settings-hint">
              Opt-in local WebSocket integration for Voicemod voice changers and
              soundboards. Safely disabled when Voicemod is not installed.
            </p>
          </div>
          <span
            className={`voice-status-pill is-${voicemod?.state ?? "disconnected"}`}
          >
            {voicemod?.state ?? "disconnected"}
          </span>
        </div>

        <label className="settings-toggle-row">
          <span>
            <strong>Enable Voicemod Integration</strong>
            <small>
              Connects locally to ws://127.0.0.1:{prefs.voicemodPort || 59129}/v1
            </small>
          </span>
          <input
            type="checkbox"
            checked={prefs.voicemodEnabled}
            onChange={(e) => void handleToggleVoicemod(e.target.checked)}
          />
        </label>

        {prefs.voicemodEnabled && (
          <div className="voice-subpanel">
            <div className="voice-two-col">
              <div className="voice-field">
                <label>Local Port</label>
                <input
                  type="number"
                  className="settings-input"
                  value={prefs.voicemodPort}
                  min={1024}
                  max={65535}
                  onChange={(e) =>
                    onUpdate({
                      voicemodPort: Number(e.target.value) || 59129,
                    })
                  }
                />
              </div>
              <div className="voice-field">
                <label>Voicemod Client Key</label>
                <input
                  type="password"
                  className="settings-input"
                  placeholder="Paste Voicemod Control API key"
                  value={prefs.voicemodClientKey}
                  onChange={(e) =>
                    onUpdate({ voicemodClientKey: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="voice-vm-actions">
              <button
                type="button"
                className="primary-btn"
                onClick={() =>
                  void connectVoicemod(
                    prefs.voicemodPort || 59129,
                    prefs.voicemodClientKey || ""
                  ).then(setVoicemod)
                }
              >
                Connect Voicemod
              </button>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => void disconnectVoicemod().then(setVoicemod)}
              >
                Disconnect
              </button>
              {voicemod?.error && (
                <span className="voice-err-text">{voicemod.error}</span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Real-Time Audio Diagnostics */}
      <div className="settings-card">
        <h3>
          <IconSignal size={14} /> Audio Diagnostics
        </h3>
        <div className="voice-diag-grid">
          <div className="voice-diag-item">
            <span>Audio Backend</span>
            <strong>{diag?.backend ?? devices?.backend ?? "Detecting…"}</strong>
          </div>
          <div className="voice-diag-item">
            <span>Sample Rate</span>
            <strong>{diag?.sample_rate ?? 48000} Hz</strong>
          </div>
          <div className="voice-diag-item">
            <span>Voice State</span>
            <strong>{diag?.state ?? "disconnected"}</strong>
          </div>
          <div className="voice-diag-item">
            <span>Voice Region</span>
            <strong>{diag?.region ?? "—"}</strong>
          </div>
          <div className="voice-diag-item">
            <span>Voice RTT Ping</span>
            <strong>
              {diag?.ping_ms != null ? `${diag.ping_ms} ms` : "—"}
            </strong>
          </div>
          <div className="voice-diag-item">
            <span>Packet Loss</span>
            <strong>
              {diag ? `${diag.packet_loss_pct.toFixed(1)}%` : "0.0%"}
            </strong>
          </div>
          <div className="voice-diag-item">
            <span>Codec &amp; Bitrate</span>
            <strong>
              {diag?.codec ?? "Opus 48kHz"} · {diag?.bitrate_kbps ?? 64} kbps
            </strong>
          </div>
          <div className="voice-diag-item">
            <span>Transport Cipher</span>
            <strong className="voice-mono">
              {diag?.encryption_mode ?? "aead_xchacha20_poly1305_rtpsize"}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
}
