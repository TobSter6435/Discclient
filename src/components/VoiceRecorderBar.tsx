import { useEffect, useRef, useState } from "react";
import { IconMic, IconPause, IconPlay, IconTrash } from "./Icons";

interface VoiceRecorderBarProps {
  sending: boolean;
  onCancel: () => void;
  onSendVoice: (
    audioBase64: string,
    durationSecs: number,
    waveform: number[]
  ) => Promise<void>;
}

function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  const candidates = [
    "audio/ogg;codecs=opus",
    "audio/webm;codecs=opus",
    "audio/ogg",
    "audio/webm",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return undefined;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = typeof reader.result === "string" ? reader.result : "";
      const comma = s.indexOf(",");
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    reader.onerror = () => reject(new Error("Could not encode audio recording"));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(secs: number): string {
  const whole = Math.max(0, Math.floor(secs));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VoiceRecorderBar({
  sending,
  onCancel,
  onSendVoice,
}: VoiceRecorderBarProps) {
  const [phase, setPhase] = useState<"recording" | "paused" | "preview">(
    "recording"
  );
  const [elapsed, setElapsed] = useState(0);
  const [bars, setBars] = useState<number[]>(() => Array(28).fill(18));
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const samplesRef = useRef<number[]>([]);
  const blobRef = useRef<Blob | null>(null);
  const rafRef = useRef<number | null>(null);
  const elapsedRef = useRef(0);
  const startedAtRef = useRef<number>(Date.now());
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const sendOnStopRef = useRef(false);

  function cleanupStreams() {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function startMic() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Microphone capture is unavailable in this WebView.");
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const mime = pickRecorderMime();
        const rec = mime
          ? new MediaRecorder(stream, {
              mimeType: mime,
              audioBitsPerSecond: 48_000,
            })
          : new MediaRecorder(stream);

        chunksRef.current = [];
        samplesRef.current = [];
        startedAtRef.current = Date.now();
        elapsedRef.current = 0;

        rec.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        rec.onstop = () => {
          const blob = new Blob(chunksRef.current, {
            type: rec.mimeType || "audio/ogg",
          });
          blobRef.current = blob;
          cleanupStreams();

          if (sendOnStopRef.current) {
            sendOnStopRef.current = false;
            void finalizeSend(blob);
          } else {
            const url = URL.createObjectURL(blob);
            setPreviewUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return url;
            });
            setPhase("preview");
          }
        };

        recorderRef.current = rec;
        rec.start(120);

        // Live waveform metering via Web Audio AnalyserNode
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          let lastSampleAt = 0;

          const tick = () => {
            if (cancelled) return;
            const r = recorderRef.current;
            if (r && r.state === "recording") {
              analyser.getByteTimeDomainData(buf);
              let peak = 0;
              for (let i = 0; i < buf.length; i++) {
                const amp = Math.abs(buf[i] - 128) / 128;
                if (amp > peak) peak = amp;
              }
              const now = performance.now();
              if (now - lastSampleAt >= 85) {
                lastSampleAt = now;
                const val255 = Math.min(255, Math.max(8, Math.round(peak * 380)));
                samplesRef.current.push(val255);
                const pct = Math.max(14, Math.min(100, Math.round((val255 / 255) * 100)));
                setBars((prev) => [...prev.slice(1), pct]);
              }
              const total =
                elapsedRef.current + (Date.now() - startedAtRef.current) / 1000;
              setElapsed(total);
            }
            rafRef.current = window.requestAnimationFrame(tick);
          };
          rafRef.current = window.requestAnimationFrame(tick);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not access microphone."
          );
        }
      }
    }

    void startMic();

    return () => {
      cancelled = true;
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      cleanupStreams();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function finalizeSend(blob: Blob) {
    try {
      const b64 = await blobToBase64(blob);
      const dur = Math.max(0.5, elapsedRef.current || elapsed || 1);
      const wf =
        samplesRef.current.length > 0
          ? samplesRef.current
          : Array.from({ length: 32 }, () => 64);
      await onSendVoice(b64, dur, wf);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function handlePauseResume() {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === "recording") {
      elapsedRef.current += (Date.now() - startedAtRef.current) / 1000;
      rec.pause();
      setPhase("paused");
    } else if (rec.state === "paused") {
      startedAtRef.current = Date.now();
      rec.resume();
      setPhase("recording");
    }
  }

  function handleStopToPreview() {
    const rec = recorderRef.current;
    if (!rec || rec.state === "inactive") return;
    if (rec.state === "recording") {
      elapsedRef.current += (Date.now() - startedAtRef.current) / 1000;
    }
    sendOnStopRef.current = false;
    rec.stop();
  }

  function handleSendClick() {
    if (sending) return;
    if (phase === "preview" && blobRef.current) {
      void finalizeSend(blobRef.current);
      return;
    }
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      if (rec.state === "recording") {
        elapsedRef.current += (Date.now() - startedAtRef.current) / 1000;
      }
      sendOnStopRef.current = true;
      rec.stop();
    }
  }

  function handleTogglePreviewPlay() {
    const el = audioElRef.current;
    if (!el) return;
    if (previewPlaying) el.pause();
    else void el.play().catch(() => {});
  }

  if (error) {
    return (
      <div className="voice-recorder-bar voice-recorder-error">
        <span className="voice-rec-error-text">{error}</span>
        <button
          type="button"
          className="btn-subtle btn-compact"
          onClick={onCancel}
        >
          Close
        </button>
      </div>
    );
  }

  return (
    <div className="voice-recorder-bar" role="region" aria-label="Voice message recorder">
      <button
        type="button"
        className="composer-icon-btn voice-rec-trash"
        onClick={onCancel}
        disabled={sending}
        title="Discard voice message"
        aria-label="Discard voice message"
      >
        <IconTrash size={16} />
      </button>

      {phase !== "preview" ? (
        <>
          <span
            className={
              phase === "recording"
                ? "voice-rec-dot voice-rec-dot-live"
                : "voice-rec-dot"
            }
            aria-hidden="true"
          />
          <span className="voice-rec-timer">{formatTimer(elapsed)}</span>

          <div className="voice-rec-wave" aria-hidden="true">
            {bars.map((pct, i) => (
              <span
                key={i}
                className="voice-rec-bar"
                style={{ height: `${pct}%` }}
              />
            ))}
          </div>

          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={handlePauseResume}
            disabled={sending}
            title={phase === "recording" ? "Pause recording" : "Resume recording"}
          >
            {phase === "recording" ? (
              <IconPause size={13} />
            ) : (
              <IconMic size={13} />
            )}
            <span>{phase === "recording" ? "Pause" : "Resume"}</span>
          </button>

          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={handleStopToPreview}
            disabled={sending}
            title="Stop and preview before sending"
          >
            Preview
          </button>
        </>
      ) : (
        <>
          {previewUrl && (
            <audio
              ref={audioElRef}
              src={previewUrl}
              onPlay={() => setPreviewPlaying(true)}
              onPause={() => setPreviewPlaying(false)}
              onEnded={() => setPreviewPlaying(false)}
            />
          )}
          <button
            type="button"
            className="voice-play-btn"
            onClick={handleTogglePreviewPlay}
            aria-label={previewPlaying ? "Pause preview" : "Play preview"}
          >
            {previewPlaying ? <IconPause size={12} /> : <IconPlay size={12} />}
          </button>
          <span className="voice-rec-timer">{formatTimer(elapsed)}</span>
          <div className="voice-rec-wave" aria-hidden="true">
            {bars.map((pct, i) => (
              <span
                key={i}
                className="voice-rec-bar voice-rec-bar-ready"
                style={{ height: `${pct}%` }}
              />
            ))}
          </div>
        </>
      )}

      <button
        type="button"
        className="composer-send-btn composer-send-ready"
        onClick={handleSendClick}
        disabled={sending}
        title="Send voice message"
        aria-label="Send voice message"
      >
        {sending ? (
          <span className="spinner spinner-dark" aria-hidden="true" />
        ) : (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path
              d="M12 19V5m0 0-5.5 5.5M12 5l5.5 5.5"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </button>
    </div>
  );
}
