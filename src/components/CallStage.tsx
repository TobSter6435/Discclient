import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioDeviceInfo,
  CaptureSourceInfo,
  DiscordUser,
  StreamFrameSync,
  VoiceDiagnostics,
  VoiceStateInfo,
  closeStreamPopout,
  displayNameOf,
  listAudioDevices,
  listCaptureSources,
  onStreamFrameSync,
  setVoiceUserAudio,
} from "../lib/api";
import { WhiteboardSurface } from "./WhiteboardSurface";
import type { UserVolumePref, VoiceVideoPrefs } from "../lib/settings";
import {
  IconClose,
  IconDeafen,
  IconDock,
  IconHeadphones,
  IconMic,
  IconMicOff,
  IconPhoneOff,
  IconPopout,
  IconScreenShare,
  IconSignal,
  IconSoundboard,
  IconVideo,
  IconVideoOff,
  IconVolume,
  IconVolumeMuted,
} from "./Icons";

export interface LocalMediaTile {
  streamId: string;
  ownerUserId: string;
  ownerName: string;
  title: string;
  kind: "camera" | "screen";
  stream: MediaStream | null;
  nativeCapture?: boolean;
  whiteboard?: boolean;
  resolution: string;
  fps: number;
  bitrateKbps: number;
  codec: string;
  hasAudio: boolean;
}

export interface ScreenshareStartOptions {
  sourceId: string;
  backend: string;
  resolution: "720p" | "1080p" | "source";
  fps: 15 | 30 | 60;
  shareAudio: boolean;
}

interface CallStageProps {
  currentUser: DiscordUser;
  channelName: string;
  voiceDiag: VoiceDiagnostics;
  participants: VoiceStateInfo[];
  speakingUsers: Record<string, boolean>;
  localTiles: LocalMediaTile[];
  mediaError: string | null;
  poppedOutStreamIds: Record<string, boolean>;
  voicePrefs: VoiceVideoPrefs;
  onClearMediaError: () => void;
  onUpdateVoicePrefs: (patch: Partial<VoiceVideoPrefs>) => void;
  onUpdateUserVolume: (userId: string, pref: UserVolumePref) => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onToggleCamera: () => void;
  onStartScreenshare: (opts: ScreenshareStartOptions) => void;
  onStopLocalTile: (streamId: string) => void;
  onPopoutStream: (tile: {
    streamId: string;
    title: string;
    ownerName: string;
  }) => void;
  onToggleSoundboard: () => void;
  onDisconnect: () => void;
  onCloseStageView: () => void;
}

interface PreviewMetrics {
  width: number;
  height: number;
  liveFps: number;
  status: "loading" | "playing" | "stalled" | "error";
  errorMsg: string | null;
}

const WHITEBOARD_SOURCE: CaptureSourceInfo = {
  id: "whiteboard",
  name: "Drawing Board (Whiteboard)",
  kind: "window",
  backend: "whiteboard",
};

function NativeFramePreview({
  streamId,
  onMetrics,
}: {
  streamId: string;
  onMetrics?: (m: PreviewMetrics) => void;
}) {
  const [frame, setFrame] = useState<StreamFrameSync | null>(null);

  useEffect(() => {
    let unsub: (() => void) | null = null;
    onStreamFrameSync((payload) => {
      if (payload.stream_id !== streamId) return;
      setFrame(payload);
      onMetrics?.({
        width: payload.width,
        height: payload.height,
        liveFps: payload.fps,
        status: "playing",
        errorMsg: null,
      });
    })
      .then((fn) => {
        unsub = fn;
      })
      .catch(() => {});
    return () => {
      unsub?.();
    };
  }, [streamId]);

  return (
    <div className="call-preview-surface">
      {frame?.data_url ? (
        <img
          src={frame.data_url}
          alt="Live Screenshare"
          className="call-stage-video"
          draggable={false}
        />
      ) : (
        <div className="call-preview-status-overlay">
          <span>Starting live screen capture…</span>
        </div>
      )}
    </div>
  );
}

function VideoStreamPreview({
  stream,
  muted,
  streamId,
  onMetrics,
}: {
  stream: MediaStream;
  muted: boolean;
  streamId: string;
  onMetrics?: (m: PreviewMetrics) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [metrics, setMetrics] = useState<PreviewMetrics>({
    width: 0,
    height: 0,
    liveFps: 0,
    status: "loading",
    errorMsg: null,
  });

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    let cancelled = false;
    let rafId = 0;
    let frameCount = 0;
    let lastFpsSample = performance.now();
    let lastReportedFps = 0;

    const track = stream.getVideoTracks()[0];
    console.info(
      `[discclient::media] binding preview stream=${streamId} track="${track?.label ?? "unknown"}" readyState=${track?.readyState ?? "none"}`
    );

    el.srcObject = stream;
    el.muted = muted;
    el.playsInline = true;
    el.autoplay = true;

    const tryPlay = () => {
      if (cancelled) return;
      el.play()
        .then(() => {
          if (cancelled) return;
          const w = el.videoWidth || track?.getSettings().width || 0;
          const h = el.videoHeight || track?.getSettings().height || 0;
          console.info(
            `[discclient::media] preview playing stream=${streamId} dims=${w}x${h} readyState=${el.readyState}`
          );
          const next: PreviewMetrics = {
            width: w,
            height: h,
            liveFps: lastReportedFps,
            status: w > 0 ? "playing" : "loading",
            errorMsg: null,
          };
          setMetrics(next);
          onMetrics?.(next);
        })
        .catch((err) => {
          if (cancelled) return;
          const msg =
            err instanceof Error ? err.message : "Video playback failed.";
          console.error(
            `[discclient::media] preview play() error stream=${streamId}:`,
            err
          );
          const next: PreviewMetrics = {
            width: 0,
            height: 0,
            liveFps: 0,
            status: "error",
            errorMsg: msg,
          };
          setMetrics(next);
          onMetrics?.(next);
        });
    };

    const onLoadedMeta = () => tryPlay();
    const onCanPlay = () => tryPlay();
    const onVideoError = () => {
      const code = el.error?.code;
      const msg = el.error?.message || `Media decode error (code ${code ?? "?"})`;
      console.error(`[discclient::media] <video> error stream=${streamId}: ${msg}`);
      const next: PreviewMetrics = {
        width: 0,
        height: 0,
        liveFps: 0,
        status: "error",
        errorMsg: msg,
      };
      setMetrics(next);
      onMetrics?.(next);
    };

    el.addEventListener("loadedmetadata", onLoadedMeta);
    el.addEventListener("canplay", onCanPlay);
    el.addEventListener("error", onVideoError);
    tryPlay();

    // Paint decoded frames smoothly onto a synchronized <canvas> so previews render
    // reliably even on WebKitGTK Linux with compositing disabled.
    const paintLoop = () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      if (canvas && el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0) {
        if (canvas.width !== el.videoWidth || canvas.height !== el.videoHeight) {
          canvas.width = el.videoWidth;
          canvas.height = el.videoHeight;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
          frameCount += 1;
        }
        const now = performance.now();
        if (now - lastFpsSample >= 1000) {
          lastReportedFps = Math.round((frameCount * 1000) / (now - lastFpsSample));
          frameCount = 0;
          lastFpsSample = now;
          const next: PreviewMetrics = {
            width: el.videoWidth,
            height: el.videoHeight,
            liveFps: lastReportedFps,
            status: "playing",
            errorMsg: null,
          };
          setMetrics(next);
          onMetrics?.(next);
        } else if (metrics.status !== "playing") {
          setMetrics((prev) =>
            prev.status === "playing"
              ? prev
              : {
                  ...prev,
                  width: el.videoWidth,
                  height: el.videoHeight,
                  status: "playing",
                  errorMsg: null,
                }
          );
        }
      }
      rafId = window.requestAnimationFrame(paintLoop);
    };
    rafId = window.requestAnimationFrame(paintLoop);

    const stallTimer = window.setTimeout(() => {
      if (cancelled) return;
      if (el.videoWidth === 0 || el.readyState < 2) {
        console.warn(
          `[discclient::media] stream=${streamId} produced no video frames after 3s (readyState=${el.readyState}, trackState=${track?.readyState})`
        );
        setMetrics((prev) =>
          prev.status === "playing"
            ? prev
            : {
                ...prev,
                status: "stalled",
                errorMsg:
                  "Waiting for video frames from capture source… Check portal/screen permissions if this stays blank.",
              }
        );
      }
    }, 3000);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(stallTimer);
      el.removeEventListener("loadedmetadata", onLoadedMeta);
      el.removeEventListener("canplay", onCanPlay);
      el.removeEventListener("error", onVideoError);
      el.pause();
      el.srcObject = null;
    };
  }, [stream, muted, streamId]);

  return (
    <div className="call-preview-surface">
      {/* Hidden backing video feeds the synchronized canvas so WebKitGTK never shows a black surface */}
      <video
        ref={videoRef}
        className="call-stage-video-backing"
        autoPlay
        playsInline
        muted={muted}
      />
      <canvas ref={canvasRef} className="call-stage-video" />
      {metrics.status !== "playing" && (
        <div className="call-preview-status-overlay">
          {metrics.status === "loading" && <span>Starting live preview…</span>}
          {metrics.status === "stalled" && (
            <span>{metrics.errorMsg || "Waiting for capture frames…"}</span>
          )}
          {metrics.status === "error" && (
            <span className="voice-err-text">
              {metrics.errorMsg || "Failed to render video stream."}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function CallStage({
  currentUser,
  channelName,
  voiceDiag,
  participants,
  speakingUsers,
  localTiles,
  mediaError,
  poppedOutStreamIds,
  voicePrefs,
  onClearMediaError,
  onUpdateVoicePrefs,
  onUpdateUserVolume,
  onToggleMute,
  onToggleDeafen,
  onToggleCamera,
  onStartScreenshare,
  onStopLocalTile,
  onPopoutStream,
  onToggleSoundboard,
  onDisconnect,
  onCloseStageView,
}: CallStageProps) {
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [showStats, setShowStats] = useState(false);
  const [screenPopoverOpen, setScreenPopoverOpen] = useState(false);
  const [captureSources, setCaptureSources] = useState<CaptureSourceInfo[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [micMenuOpen, setMicMenuOpen] = useState(false);
  const [inputDevices, setInputDevices] = useState<AudioDeviceInfo[]>([]);
  const [pickResolution, setPickResolution] = useState<"720p" | "1080p" | "source">(
    voicePrefs.streamResolution
  );
  const [pickFps, setPickFps] = useState<15 | 30 | 60>(voicePrefs.streamFps);
  const [pickAudio, setPickAudio] = useState(voicePrefs.shareSystemAudio);
  const [audioMenuUserId, setAudioMenuUserId] = useState<string | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<Record<string, PreviewMetrics>>({});

  const screenPopoverRef = useRef<HTMLDivElement | null>(null);
  const micMenuRef = useRef<HTMLDivElement | null>(null);

  const cameraTile = localTiles.find((t) => t.kind === "camera") ?? null;
  const screenTile = localTiles.find((t) => t.kind === "screen") ?? null;

  // Auto-spotlight newly started screenshare for an immediate large preview.
  useEffect(() => {
    if (screenTile && !spotlightId) {
      setSpotlightId(screenTile.streamId);
    } else if (spotlightId && !localTiles.some((t) => t.streamId === spotlightId)) {
      setSpotlightId(null);
    }
  }, [screenTile, localTiles, spotlightId]);

  // Close inline popovers on outside click or Escape.
  useEffect(() => {
    if (!screenPopoverOpen && !micMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (
        screenPopoverOpen &&
        screenPopoverRef.current &&
        !screenPopoverRef.current.contains(e.target as Node)
      ) {
        setScreenPopoverOpen(false);
      }
      if (
        micMenuOpen &&
        micMenuRef.current &&
        !micMenuRef.current.contains(e.target as Node)
      ) {
        setMicMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setScreenPopoverOpen(false);
        setMicMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [screenPopoverOpen, micMenuOpen]);

  const handleOpenMicMenu = () => {
    const next = !micMenuOpen;
    setMicMenuOpen(next);
    setScreenPopoverOpen(false);
    if (next) {
      listAudioDevices()
        .then((list) => setInputDevices(list.inputs))
        .catch(() => {});
    }
  };

  const handleScreenshareButtonClick = () => {
    setMicMenuOpen(false);
    if (screenTile) {
      onStopLocalTile(screenTile.streamId);
      setScreenPopoverOpen(false);
      return;
    }
    const nextOpen = !screenPopoverOpen;
    setScreenPopoverOpen(nextOpen);
    if (nextOpen) {
      listCaptureSources()
        .then((list) => {
          const withBoard = [...list, WHITEBOARD_SOURCE];
          setCaptureSources(withBoard);
          setSelectedSourceId((cur) =>
            cur && withBoard.some((s) => s.id === cur) ? cur : withBoard[0].id
          );
        })
        .catch(() => {
          setCaptureSources([WHITEBOARD_SOURCE]);
          setSelectedSourceId(WHITEBOARD_SOURCE.id);
        });
    }
  };

  const handleConfirmScreenshare = () => {
    const picked =
      captureSources.find((s) => s.id === selectedSourceId) ??
      captureSources[0] ?? {
        id: "entire-screen",
        name: "Entire Screen",
        kind: "screen" as const,
        backend: "desktop",
      };
    setScreenPopoverOpen(false);
    onUpdateVoicePrefs({
      streamResolution: pickResolution,
      streamFps: pickFps,
      shareSystemAudio: pickAudio,
    });
    onStartScreenshare({
      sourceId: picked.id,
      backend: picked.backend,
      resolution: pickResolution,
      fps: pickFps,
      shareAudio: pickAudio,
    });
  };

  const mergedParticipants = useMemo(() => {
    const map = new Map<string, VoiceStateInfo>();
    for (const p of participants) {
      map.set(p.user_id, p);
    }
    if (!map.has(currentUser.id)) {
      map.set(currentUser.id, {
        guild_id: voiceDiag.guild_id,
        channel_id: voiceDiag.channel_id,
        user_id: currentUser.id,
        session_id: "self",
        deaf: false,
        mute: false,
        self_deaf: voiceDiag.self_deaf,
        self_mute: voiceDiag.self_mute,
        self_stream: Boolean(screenTile),
        self_video: Boolean(cameraTile),
        suppress: false,
        user: {
          id: currentUser.id,
          username: currentUser.username,
          global_name: currentUser.global_name,
          discriminator: currentUser.discriminator,
          avatar_url: currentUser.avatar_url,
        },
      });
    }
    return Array.from(map.values());
  }, [participants, currentUser, voiceDiag, screenTile, cameraTile]);

  const remoteStreamParticipants = useMemo(
    () =>
      mergedParticipants.filter(
        (p) =>
          p.user_id !== currentUser.id && (p.self_stream || p.self_video)
      ),
    [mergedParticipants, currentUser.id]
  );

  const spotlightTile = spotlightId
    ? localTiles.find((t) => t.streamId === spotlightId) ?? null
    : null;

  const pingQuality =
    voiceDiag.ping_ms == null
      ? "idle"
      : voiceDiag.ping_ms < 75
        ? "good"
        : voiceDiag.ping_ms < 160
          ? "fair"
          : "poor";

  const formatTileStats = (tile: LocalMediaTile) => {
    const m = liveMetrics[tile.streamId];
    const dims = m && m.width > 0 ? `${m.width}×${m.height}` : tile.resolution;
    const fps = m && m.liveFps > 0 ? m.liveFps : tile.fps;
    return `${dims} · ${fps} FPS · ${tile.bitrateKbps} kbps · ${tile.codec}`;
  };

  return (
    <section className="call-stage">
      {/* Stage Top Header */}
      <header className="call-stage-header">
        <div className="call-stage-title-group">
          <button
            type="button"
            className="ghost-btn compact call-back-btn"
            onClick={onCloseStageView}
            title="Return to chat while keeping the call active"
          >
            &larr; Show Chat
          </button>
          <span className={`call-signal-badge is-${pingQuality}`}>
            <IconSignal size={14} />
          </span>
          <div>
            <div className="call-stage-channel">{channelName}</div>
            <div className="call-stage-sub">
              <span>{voiceDiag.state}</span>
              {voiceDiag.region && <span>&middot; {voiceDiag.region}</span>}
              {voiceDiag.ping_ms != null && (
                <span className="voice-mono">&middot; {voiceDiag.ping_ms} ms</span>
              )}
              {voiceDiag.encryption_mode && (
                <span className="call-stage-cipher">&middot; DAVE E2EE</span>
              )}
            </div>
          </div>
        </div>
        <div className="call-stage-header-actions">
          <button
            type="button"
            className={`ghost-btn compact ${showStats ? "is-active" : ""}`}
            onClick={() => setShowStats((s) => !s)}
          >
            Stats
          </button>
        </div>
      </header>

      {mediaError && (
        <div className="call-stage-banner-error">
          <span>{mediaError}</span>
          <button type="button" onClick={onClearMediaError} aria-label="Dismiss error">
            <IconClose size={13} />
          </button>
        </div>
      )}

      {/* Spotlight Area (double-click any media tile to toggle) */}
      {spotlightTile && (
        <div
          className={`call-stage-spotlight ${spotlightTile.whiteboard ? "is-whiteboard-spotlight" : ""}`}
        >
          <div
            className="call-tile call-tile-media is-spotlight"
            onDoubleClick={() => setSpotlightId(null)}
          >
            {spotlightTile.whiteboard ? (
              <WhiteboardSurface
                streamId={spotlightTile.streamId}
                isPoppedOut={Boolean(poppedOutStreamIds[spotlightTile.streamId])}
                onPopout={() => onPopoutStream(spotlightTile)}
                onDockBack={() => void closeStreamPopout(spotlightTile.streamId)}
                onStop={() => onStopLocalTile(spotlightTile.streamId)}
                onMetrics={(m) =>
                  setLiveMetrics((prev) => ({
                    ...prev,
                    [spotlightTile.streamId]: m,
                  }))
                }
              />
            ) : poppedOutStreamIds[spotlightTile.streamId] ? (
              <div className="call-tile-popped-state">
                <IconPopout size={24} />
                <strong>Popped out in separate window</strong>
                <div className="call-tile-popped-actions">
                  <button
                    type="button"
                    className="ghost-btn compact"
                    onClick={() => onPopoutStream(spotlightTile)}
                  >
                    Focus Window
                  </button>
                  <button
                    type="button"
                    className="primary-btn compact"
                    onClick={() =>
                      void closeStreamPopout(spotlightTile.streamId)
                    }
                  >
                    <IconDock size={13} /> Dock Back
                  </button>
                </div>
              </div>
            ) : spotlightTile.nativeCapture || !spotlightTile.stream ? (
              <NativeFramePreview
                streamId={spotlightTile.streamId}
                onMetrics={(m) =>
                  setLiveMetrics((prev) => ({
                    ...prev,
                    [spotlightTile.streamId]: m,
                  }))
                }
              />
            ) : (
              <VideoStreamPreview
                stream={spotlightTile.stream}
                streamId={spotlightTile.streamId}
                muted={spotlightTile.ownerUserId === currentUser.id}
                onMetrics={(m) =>
                  setLiveMetrics((prev) => ({
                    ...prev,
                    [spotlightTile.streamId]: m,
                  }))
                }
              />
            )}

            {!spotlightTile.whiteboard && (
              <>
                <div className="call-tile-overlay-top">
                  <span className="call-live-pill">
                    {spotlightTile.kind === "screen" ? "LIVE" : "CAM"}
                  </span>
                  {showStats && (
                    <span className="call-stats-pill">
                      {formatTileStats(spotlightTile)}
                    </span>
                  )}
                  <button
                    type="button"
                    className="call-tile-action-btn"
                    title="Pop Out Window"
                    onClick={() => onPopoutStream(spotlightTile)}
                  >
                    <IconPopout size={14} /> Pop Out
                  </button>
                  <button
                    type="button"
                    className="call-tile-action-btn is-stop"
                    title="Stop Stream"
                    onClick={() => onStopLocalTile(spotlightTile.streamId)}
                  >
                    Stop
                  </button>
                </div>
                <div className="call-tile-overlay-bottom">
                  <span>
                    {spotlightTile.ownerName} &middot; {spotlightTile.title}
                  </span>
                  <span className="call-tile-hint">Double-click to unpin</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Grid: Active Streams + Voice Participants */}
      <div
        className={`call-stage-grid ${spotlightTile?.whiteboard ? "is-whiteboard-strip" : ""}`}
      >
        {localTiles
          .filter((t) => t.streamId !== spotlightTile?.streamId)
          .map((tile) => {
            const isPopped = Boolean(poppedOutStreamIds[tile.streamId]);
            return (
              <div
                key={tile.streamId}
                className="call-tile call-tile-media"
                onDoubleClick={() => setSpotlightId(tile.streamId)}
              >
                {tile.whiteboard ? (
                  <WhiteboardSurface
                    streamId={tile.streamId}
                    isPoppedOut={isPopped}
                    onPopout={() => onPopoutStream(tile)}
                    onDockBack={() => void closeStreamPopout(tile.streamId)}
                    onStop={() => onStopLocalTile(tile.streamId)}
                    onMetrics={(m) =>
                      setLiveMetrics((prev) => ({
                        ...prev,
                        [tile.streamId]: m,
                      }))
                    }
                  />
                ) : isPopped ? (
                  <div className="call-tile-popped-state">
                    <IconPopout size={22} />
                    <strong>Popped out in separate window</strong>
                    <div className="call-tile-popped-actions">
                      <button
                        type="button"
                        className="ghost-btn compact"
                        onClick={() => onPopoutStream(tile)}
                      >
                        Focus
                      </button>
                      <button
                        type="button"
                        className="primary-btn compact"
                        onClick={() => void closeStreamPopout(tile.streamId)}
                      >
                        <IconDock size={13} /> Dock Back
                      </button>
                    </div>
                  </div>
                ) : tile.nativeCapture || !tile.stream ? (
                  <NativeFramePreview
                    streamId={tile.streamId}
                    onMetrics={(m) =>
                      setLiveMetrics((prev) => ({
                        ...prev,
                        [tile.streamId]: m,
                      }))
                    }
                  />
                ) : (
                  <VideoStreamPreview
                    stream={tile.stream}
                    streamId={tile.streamId}
                    muted={tile.ownerUserId === currentUser.id}
                    onMetrics={(m) =>
                      setLiveMetrics((prev) => ({
                        ...prev,
                        [tile.streamId]: m,
                      }))
                    }
                  />
                )}
                {!tile.whiteboard && (
                  <>
                    <div className="call-tile-overlay-top">
                      <span className="call-live-pill">
                        {tile.kind === "screen" ? "LIVE" : "CAM"}
                      </span>
                      {showStats && (
                        <span className="call-stats-pill">
                          {formatTileStats(tile)}
                        </span>
                      )}
                      <button
                        type="button"
                        className="call-tile-action-btn"
                        title="Pop Out Window"
                        onClick={() => onPopoutStream(tile)}
                      >
                        <IconPopout size={14} />
                      </button>
                    </div>
                    <div className="call-tile-overlay-bottom">
                      <span>
                        {tile.ownerName} &middot; {tile.title}
                      </span>
                    </div>
                  </>
                )}
              </div>
            );
          })}

        {/* Remote active stream tiles */}
        {remoteStreamParticipants.map((p) => {
          const streamId = `remote-${p.user_id}-${p.self_stream ? "screen" : "cam"}`;
          const name = p.user ? displayNameOf(p.user) : `User ${p.user_id.slice(-4)}`;
          const isPopped = Boolean(poppedOutStreamIds[streamId]);
          return (
            <div key={streamId} className="call-tile call-tile-media is-remote-stream">
              <div className="call-tile-popped-state">
                {p.self_stream ? <IconScreenShare size={24} /> : <IconVideo size={24} />}
                <strong>
                  {name} is {p.self_stream ? "streaming" : "sharing video"}
                </strong>
                <div className="call-tile-popped-actions">
                  {isPopped ? (
                    <button
                      type="button"
                      className="primary-btn compact"
                      onClick={() => void closeStreamPopout(streamId)}
                    >
                      <IconDock size={13} /> Dock Back
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ghost-btn compact"
                      onClick={() =>
                        onPopoutStream({
                          streamId,
                          title: p.self_stream ? "Go Live Stream" : "Camera",
                          ownerName: name,
                        })
                      }
                    >
                      <IconPopout size={13} /> Pop Out Window
                    </button>
                  )}
                </div>
              </div>
              <div className="call-tile-overlay-top">
                <span className="call-live-pill">
                  {p.self_stream ? "LIVE" : "CAM"}
                </span>
              </div>
              <div className="call-tile-overlay-bottom">
                <span>{name}</span>
              </div>
            </div>
          );
        })}

        {/* Voice Participant Avatar Tiles */}
        {mergedParticipants.map((p) => {
          const isSpeaking = Boolean(speakingUsers[p.user_id]);
          const isSelf = p.user_id === currentUser.id;
          const name = p.user
            ? displayNameOf(p.user)
            : `User ${p.user_id.slice(-4)}`;
          const volPref = voicePrefs.userVolumes[p.user_id] ?? {
            volume: 1.0,
            muted: false,
          };
          const menuOpen = audioMenuUserId === p.user_id;

          return (
            <div
              key={p.user_id}
              className={`call-tile call-tile-participant ${isSpeaking ? "is-speaking" : ""}`}
              onContextMenu={(e) => {
                if (isSelf) return;
                e.preventDefault();
                setAudioMenuUserId(menuOpen ? null : p.user_id);
              }}
            >
              <div
                className={`call-avatar-ring ${isSpeaking ? "is-speaking" : ""}`}
              >
                {p.user?.avatar_url ? (
                  <img src={p.user.avatar_url} alt={name} />
                ) : (
                  <div className="call-avatar-fallback">
                    {name.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>

              <div className="call-tile-overlay-bottom">
                <span className="call-participant-name">
                  {name}
                  {isSelf ? " (You)" : ""}
                </span>
                <span className="call-participant-badges">
                  {(p.self_mute || p.mute) && <IconMicOff size={13} />}
                  {(p.self_deaf || p.deaf) && <IconDeafen size={13} />}
                  {!isSelf && (
                    <button
                      type="button"
                      className={`call-user-vol-btn ${volPref.muted ? "is-muted" : ""}`}
                      title="Adjust user volume (0%–400% clean boost) or local mute"
                      onClick={() =>
                        setAudioMenuUserId(menuOpen ? null : p.user_id)
                      }
                    >
                      {volPref.muted ? (
                        <IconVolumeMuted size={13} />
                      ) : (
                        <IconVolume size={13} />
                      )}
                    </button>
                  )}
                </span>
              </div>

              {menuOpen && !isSelf && (
                <div
                  className="call-user-volume-popover"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="voice-slider-row">
                    <span>
                      User Volume
                      {volPref.volume > 1.01 && (
                        <span className="voice-boost-pill">BOOST</span>
                      )}
                    </span>
                    <span className="voice-mono">
                      {Math.round(volPref.volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={400}
                    step={5}
                    value={Math.round(volPref.volume * 100)}
                    onChange={(e) => {
                      const next: UserVolumePref = {
                        volume: Number(e.target.value) / 100,
                        muted: volPref.muted,
                      };
                      onUpdateUserVolume(p.user_id, next);
                      setVoiceUserAudio(p.user_id, next.volume, next.muted).catch(
                        () => {}
                      );
                    }}
                  />
                  <div className="call-vol-footer-row">
                    <label className="call-local-mute-row">
                      <input
                        type="checkbox"
                        checked={volPref.muted}
                        onChange={(e) => {
                          const next: UserVolumePref = {
                            volume: volPref.volume,
                            muted: e.target.checked,
                          };
                          onUpdateUserVolume(p.user_id, next);
                          setVoiceUserAudio(
                            p.user_id,
                            next.volume,
                            next.muted
                          ).catch(() => {});
                        }}
                      />
                      <span>Local Mute</span>
                    </label>
                    {Math.round(volPref.volume * 100) !== 100 && (
                      <button
                        type="button"
                        className="call-vol-reset-btn"
                        onClick={() => {
                          const next: UserVolumePref = {
                            volume: 1.0,
                            muted: volPref.muted,
                          };
                          onUpdateUserVolume(p.user_id, next);
                          setVoiceUserAudio(p.user_id, 1.0, next.muted).catch(
                            () => {}
                          );
                        }}
                      >
                        100%
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom-Center Predictable Call Control Dock */}
      <footer className="call-stage-controls">
        {/* Mic + Quick Input Device Switcher */}
        <div className="call-ctrl-split" ref={micMenuRef}>
          <button
            type="button"
            className={`call-ctrl-btn ${voiceDiag.self_mute ? "is-danger" : ""}`}
            onClick={onToggleMute}
            title={voiceDiag.self_mute ? "Unmute" : "Mute"}
          >
            {voiceDiag.self_mute ? <IconMicOff size={18} /> : <IconMic size={18} />}
          </button>
          <button
            type="button"
            className={`call-ctrl-caret ${micMenuOpen ? "is-active" : ""}`}
            onClick={handleOpenMicMenu}
            title="Select microphone input device"
            aria-label="Select microphone"
          >
            &#9652;
          </button>

          {micMenuOpen && (
            <div className="call-inline-popover call-mic-popover">
              <div className="call-popover-title">Input Device</div>
              <button
                type="button"
                className={`call-device-opt ${voicePrefs.inputDevice === "default" ? "is-selected" : ""}`}
                onClick={() => {
                  onUpdateVoicePrefs({ inputDevice: "default" });
                  setMicMenuOpen(false);
                }}
              >
                System Default
              </button>
              {inputDevices.map((dev) => (
                <button
                  key={dev.name}
                  type="button"
                  className={`call-device-opt ${voicePrefs.inputDevice === dev.name ? "is-selected" : ""}`}
                  onClick={() => {
                    onUpdateVoicePrefs({ inputDevice: dev.name });
                    setMicMenuOpen(false);
                  }}
                >
                  {dev.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`call-ctrl-btn ${voiceDiag.self_deaf ? "is-danger" : ""}`}
          onClick={onToggleDeafen}
          title={voiceDiag.self_deaf ? "Undeafen" : "Deafen"}
        >
          {voiceDiag.self_deaf ? (
            <IconDeafen size={18} />
          ) : (
            <IconHeadphones size={18} />
          )}
        </button>

        <button
          type="button"
          className={`call-ctrl-btn ${cameraTile ? "is-active" : ""}`}
          onClick={onToggleCamera}
          title={cameraTile ? "Turn Off Camera" : "Turn On Camera"}
        >
          {cameraTile ? <IconVideo size={18} /> : <IconVideoOff size={18} />}
        </button>

        {/* Screenshare Button + Single Sleek Inline Popover Directly Above */}
        <div className="call-ctrl-anchor" ref={screenPopoverRef}>
          <button
            type="button"
            className={`call-ctrl-btn ${
              screenTile
                ? "is-danger"
                : screenPopoverOpen
                  ? "is-active"
                  : ""
            }`}
            onClick={handleScreenshareButtonClick}
            title={screenTile ? "Stop Screenshare" : "Share Screen"}
          >
            <IconScreenShare size={18} />
          </button>

          {screenPopoverOpen && (
            <div className="call-inline-popover call-screen-popover">
              <div className="call-popover-header">
                <strong>Share Screen</strong>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setScreenPopoverOpen(false)}
                  aria-label="Close"
                >
                  <IconClose size={13} />
                </button>
              </div>

              {captureSources.length > 0 && (
                <div className="call-popover-field">
                  <span>Source</span>
                  <div className="call-source-list">
                    {captureSources.map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        className={`call-device-opt ${
                          selectedSourceId === src.id ? "is-selected" : ""
                        }`}
                        onClick={() => setSelectedSourceId(src.id)}
                      >
                        {src.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {selectedSourceId !== WHITEBOARD_SOURCE.id && (
                <>
                  <div className="call-popover-field">
                    <span>Resolution</span>
                    <div className="screenshare-seg">
                      {(["720p", "1080p", "source"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={pickResolution === r ? "is-selected" : ""}
                          onClick={() => setPickResolution(r)}
                        >
                          {r === "source" ? "Source" : r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="call-popover-field">
                    <span>Frame Rate</span>
                    <div className="screenshare-seg">
                      {([15, 30, 60] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          className={pickFps === f ? "is-selected" : ""}
                          onClick={() => setPickFps(f)}
                        >
                          {f} FPS
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="call-popover-toggle">
                    <span>Share System Audio</span>
                    <input
                      type="checkbox"
                      checked={pickAudio}
                      onChange={(e) => setPickAudio(e.target.checked)}
                    />
                  </label>
                </>
              )}

              <button
                type="button"
                className="primary-btn call-popover-cta"
                onClick={handleConfirmScreenshare}
              >
                <IconScreenShare size={14} />{" "}
                {selectedSourceId === WHITEBOARD_SOURCE.id
                  ? "Open Drawing Board"
                  : "Start Screenshare"}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          className="call-ctrl-btn"
          onClick={onToggleSoundboard}
          title="Soundboard & Voicemod"
        >
          <IconSoundboard size={18} />
        </button>

        <button
          type="button"
          className="call-ctrl-btn is-hangup"
          onClick={onDisconnect}
          title="Disconnect"
        >
          <IconPhoneOff size={18} />
        </button>
      </footer>
    </section>
  );
}
