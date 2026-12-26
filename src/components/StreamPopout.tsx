import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  StreamFrameSync,
  closeStreamPopout,
  onStreamFrameSync,
  setPopoutAlwaysOnTop,
} from "../lib/api";
import {
  IconDock,
  IconExpand,
  IconPin,
  IconVolume,
  IconVolumeMuted,
} from "./Icons";

interface StreamPopoutProps {
  streamId: string;
  title: string;
  ownerName: string;
}

type FitMode = "contain" | "cover" | "zoom";

export function StreamPopout({
  streamId,
  title,
  ownerName,
}: StreamPopoutProps) {
  const [frame, setFrame] = useState<StreamFrameSync | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [fitMode, setFitMode] = useState<FitMode>("contain");
  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const idleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    onStreamFrameSync((payload) => {
      if (payload.stream_id === streamId) {
        setFrame(payload);
      }
    })
      .then((fn) => {
        unsub = fn;
      })
      .catch(() => {});

    return () => {
      unsub?.();
    };
  }, [streamId]);

  const bumpIdleTimer = () => {
    setControlsVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 2400);
  };

  useEffect(() => {
    bumpIdleTimer();
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, []);

  const togglePin = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    await setPopoutAlwaysOnTop(streamId, next).catch(() => {});
  };

  const toggleFullscreen = async () => {
    try {
      const win = getCurrentWindow();
      const next = !isFullscreen;
      await win.setFullscreen(next);
      setIsFullscreen(next);
    } catch {
      // Ignore if window manager restricts fullscreen.
    }
  };

  const handleDockBack = async () => {
    await closeStreamPopout(streamId).catch(() => {
      getCurrentWindow().close().catch(() => {});
    });
  };

  return (
    <div
      className={`stream-popout-root ${controlsVisible ? "controls-visible" : "controls-hidden"}`}
      onMouseMove={bumpIdleTimer}
      onMouseEnter={bumpIdleTimer}
      onDoubleClick={() => void toggleFullscreen()}
    >
      {/* Video / Frame Viewport */}
      <div className="stream-popout-stage">
        {frame?.data_url ? (
          <img
            src={frame.data_url}
            alt={title}
            className={`stream-popout-frame fit-${fitMode}`}
            draggable={false}
          />
        ) : (
          <div className="stream-popout-waiting">
            <strong>{ownerName || "Stream"}</strong>
            <span>{title || streamId}</span>
            <small>Waiting for stream frames…</small>
          </div>
        )}
      </div>

      {/* Auto-Hiding Top Header */}
      <header className="stream-popout-topbar">
        <div className="stream-popout-meta">
          <span className="call-live-pill">LIVE</span>
          <strong>{ownerName || "Stream"}</strong>
          <span className="stream-popout-title-sep">·</span>
          <span className="stream-popout-title">{title}</span>
        </div>

        <div className="stream-popout-actions">
          {frame && (
            <span className="call-stats-pill">
              {frame.width}×{frame.height} · {frame.fps} FPS · {frame.codec}
            </span>
          )}
          <button
            type="button"
            className={`popout-ctrl-btn ${alwaysOnTop ? "is-active" : ""}`}
            onClick={() => void togglePin()}
            title={alwaysOnTop ? "Unpin Always-on-Top" : "Pin Always-on-Top"}
          >
            <IconPin size={14} />
          </button>
          <button
            type="button"
            className="popout-ctrl-btn"
            onClick={() => void handleDockBack()}
            title="Dock stream back into main Call Stage"
          >
            <IconDock size={14} /> Dock Back
          </button>
        </div>
      </header>

      {/* Auto-Hiding Bottom Controls */}
      <footer className="stream-popout-bottombar">
        <div className="stream-popout-volume">
          <button
            type="button"
            className="popout-ctrl-btn"
            onClick={() => setMuted((m) => !m)}
            title={muted ? "Unmute Stream" : "Mute Stream"}
          >
            {muted || volume === 0 ? (
              <IconVolumeMuted size={14} />
            ) : (
              <IconVolume size={14} />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={200}
            value={muted ? 0 : volume}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              setMuted(v === 0);
            }}
          />
          <span className="voice-mono">{muted ? 0 : volume}%</span>
        </div>

        <div className="stream-popout-view-controls">
          <div className="popout-fit-group">
            {(["contain", "cover", "zoom"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={fitMode === mode ? "is-active" : ""}
                onClick={() => setFitMode(mode)}
              >
                {mode === "contain"
                  ? "Fit"
                  : mode === "cover"
                    ? "Fill"
                    : "Zoom"}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="popout-ctrl-btn"
            onClick={() => void toggleFullscreen()}
            title="Toggle Fullscreen"
          >
            <IconExpand size={14} />
          </button>
        </div>
      </footer>
    </div>
  );
}
