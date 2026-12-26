import {
  DragEvent,
  FormEvent,
  MouseEvent as ReactMouseEvent,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccountDetails,
  BookmarkEntry,
  ChannelSummary,
  CustomEmoji,
  DiscordUser,
  DmChannel,
  EditRevision,
  GatewayEvent,
  GifResult,
  GuildFolder,
  GuildNotificationSettings,
  GuildSticker,
  GuildSummary,
  LocalProfileOverride,
  Message,
  PendingAction,
  ProfileOverridesMap,
  ReadStateEntry,
  ReadySnapshot,
  Relationship,
  SavedAccountSummary,
  StreamDescriptor,
  UserActivity,
  UserSummary,
  VoiceDiagnostics,
  VoiceStateInfo,
  ackMessage,
  blockUser,
  closeDmChannel,
  connectVoicemod,
  createChannelInvite,
  displayNameOf,
  drainDueScheduledMessages,
  flushOfflineActions,
  formatDmTitle,
  formatError,
  getCachedMessages,
  getChannelMessageLogs,
  getDmAvatar,
  getFavoriteGifs,
  getGuildChannels,
  getVoiceDiagnostics,
  isSnowflakeNewer,
  joinVoiceChannel,
  leaveGuild,
  leaveVoiceChannel,
  listExternalPlugins,
  listOfflineActions,
  listSavedAccounts,
  loadClientSettings,
  loadProfileOverrides,
  loginWithToken,
  logout,
  onDeepLink,
  onGatewayEvent,
  onNotificationJump,
  onStreamPopoutClosed,
  onTrayAction,
  onVoiceSpeaking,
  onVoiceStatus,
  openDm,
  openStreamPopout,
  prefetchChannelMessages,
  recordMessageDeleteLog,
  recordMessageEditLog,
  registerMediaStream,
  relayStreamFrame,
  removeMediaStream,
  removeOfflineAction,
  removeRelationship,
  removeSavedAccount,
  resetProfileOverride,
  ringDmCall,
  saveClientSettings,
  saveGuildFolders,
  saveProfileOverride,
  sendDesktopNotification,
  sendFriendRequest,
  sendMessage,
  setCustomActivity,
  setDmMuted,
  setMediaCacheLimit,
  setTrayBehavior,
  setUserNote,
  setVoicePttActive,
  setVoiceSelfFlags,
  setVoiceUserAudio,
  startAddAccountLogin,
  startGateway,
  startNativeScreenCapture,
  stopGateway,
  stopNativeScreenCapture,
  switchAccount,
  takePendingDeepLink,
  toggleFavoriteGif,
  updateGuildNickname,
  updateGuildSettings,
  updateOwnStatus,
  updateTrayStatus,
  updateVoiceConfig,
  upsertBookmark,
} from "../lib/api";
import {
  ClientSettings,
  DEFAULT_SETTINGS,
  THEME_PRESETS,
  UserVolumePref,
  applySettingsToDocument,
  isPluginOn,
  mergeClientSettings,
  resolveEffectiveUser,
} from "../lib/settings";
import type { InboxItem } from "./BookmarksAndInbox";
import {
  CallStage,
  LocalMediaTile,
  ScreenshareStartOptions,
} from "./CallStage";
import { ChatView } from "./ChatView";
import { FriendsView } from "./FriendsView";
import {
  IconBookmark,
  IconClose,
  IconCpu,
  IconEdit,
  IconHash,
  IconInbox,
  IconMail,
  IconMic,
  IconMicOff,
  IconNitro,
  IconPhoneOff,
  IconSignal,
  IconStar,
  IconUsers,
  IconWifiOff,
} from "./Icons";
import { NitroJokePage } from "./NitroJokePage";
import { QuickSwitcher, SwitcherEntry } from "./QuickSwitcher";
import { pluginRuntime } from "../plugins/sdk";
import { GuildUnreadState, ServerRail } from "./ServerRail";
import type { SettingsTabId } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import {
  UserContextMenu,
  UserContextMenuState,
  UserProfileModal,
} from "./UserProfileModal";

// Lazy-loaded heavy overlays so initial app boot stays instantaneous.
const SettingsModal = lazy(() =>
  import("./SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const VisualEditOverlay = lazy(() =>
  import("./VisualEditOverlay").then((m) => ({ default: m.VisualEditOverlay }))
);
const SoundboardDrawer = lazy(() =>
  import("./SoundboardDrawer").then((m) => ({ default: m.SoundboardDrawer }))
);
const BookmarksDrawer = lazy(() =>
  import("./BookmarksAndInbox").then((m) => ({ default: m.BookmarksDrawer }))
);
const FastInboxDrawer = lazy(() =>
  import("./BookmarksAndInbox").then((m) => ({ default: m.FastInboxDrawer }))
);
const CustomizeUserModal = lazy(() =>
  import("./ProfileEditor").then((m) => ({ default: m.CustomizeUserModal }))
);
const CreateServerModal = lazy(() =>
  import("./CreateServerModal").then((m) => ({ default: m.CreateServerModal }))
);
const ServerSettingsModal = lazy(() =>
  import("./ServerSettingsModal").then((m) => ({
    default: m.ServerSettingsModal,
  }))
);
const CreatePollModal = lazy(() =>
  import("./CommunityModals").then((m) => ({ default: m.CreatePollModal }))
);
const ScheduledEventsModal = lazy(() =>
  import("./CommunityModals").then((m) => ({
    default: m.ScheduledEventsModal,
  }))
);
const ScheduleMessageModal = lazy(() =>
  import("./CommunityModals").then((m) => ({
    default: m.ScheduleMessageModal,
  }))
);
const ForumView = lazy(() =>
  import("./ForumView").then((m) => ({ default: m.ForumView }))
);
const CommandPaletteModal = lazy(() =>
  import("./PowerToolsModals").then((m) => ({
    default: m.CommandPaletteModal,
  }))
);
const ShortcutCheatSheetModal = lazy(() =>
  import("./PowerToolsModals").then((m) => ({
    default: m.ShortcutCheatSheetModal,
  }))
);
const WrappedStatsModal = lazy(() =>
  import("./PowerToolsModals").then((m) => ({
    default: m.WrappedStatsModal,
  }))
);

interface MainShellProps {
  user: DiscordUser;
  animateEntrance?: boolean;
  onLogout: () => void;
  onAccountSwitched: (user: DiscordUser) => void;
  onUserUpdated?: (user: DiscordUser) => void;
}

type ActiveView =
  | { kind: "friends" }
  | { kind: "requests" }
  | { kind: "favorites" }
  | { kind: "nitro" }
  | { kind: "dm"; channelId: string }
  | { kind: "guild"; guildId: string; channelId: string | null };

function playSubtleChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.24);
    window.setTimeout(() => void ctx.close(), 350);
  } catch {
    // Ignore audio context restrictions.
  }
}

interface WorkspaceTab {
  id: string;
  view: ActiveView;
}

interface LocalPrefs {
  pinnedDmIds: string[];
  favoriteGuildIds: string[];
  favoriteDmIds: string[];
  friendNicknames: Record<string, string>;
  ignoredUserIds: string[];
  mutedDmIds: string[];
}

const DEFAULT_PREFS: LocalPrefs = {
  pinnedDmIds: [],
  favoriteGuildIds: [],
  favoriteDmIds: [],
  friendNicknames: {},
  ignoredUserIds: [],
  mutedDmIds: [],
};

const SHOW_HIDDEN_KEY = "discclient_show_hidden_channels";

function loadPrefs(userId: string): LocalPrefs {
  try {
    const raw = window.localStorage.getItem(`discclient_v3_prefs_${userId}`);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<LocalPrefs>;
    return {
      pinnedDmIds: Array.isArray(parsed.pinnedDmIds) ? parsed.pinnedDmIds : [],
      favoriteGuildIds: Array.isArray(parsed.favoriteGuildIds)
        ? parsed.favoriteGuildIds
        : [],
      favoriteDmIds: Array.isArray(parsed.favoriteDmIds)
        ? parsed.favoriteDmIds
        : [],
      friendNicknames:
        parsed.friendNicknames && typeof parsed.friendNicknames === "object"
          ? parsed.friendNicknames
          : {},
      ignoredUserIds: Array.isArray(parsed.ignoredUserIds)
        ? parsed.ignoredUserIds
        : [],
      mutedDmIds: Array.isArray(parsed.mutedDmIds) ? parsed.mutedDmIds : [],
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function savePrefs(userId: string, prefs: LocalPrefs) {
  try {
    window.localStorage.setItem(
      `discclient_v3_prefs_${userId}`,
      JSON.stringify(prefs)
    );
  } catch {
    // Ignore storage quota restrictions.
  }
}

function viewsEqual(a: ActiveView, b: ActiveView): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "dm" && b.kind === "dm") return a.channelId === b.channelId;
  if (a.kind === "guild" && b.kind === "guild") {
    return a.guildId === b.guildId && a.channelId === b.channelId;
  }
  return true;
}

function sortDmsByRecent(list: DmChannel[]): DmChannel[] {
  return [...list].sort((a, b) => {
    const aVal = a.last_message_id ? BigInt(a.last_message_id) : 0n;
    const bVal = b.last_message_id ? BigInt(b.last_message_id) : 0n;
    if (aVal === bVal) return 0;
    return bVal > aVal ? 1 : -1;
  });
}

export function MainShell({
  user,
  animateEntrance = false,
  onLogout,
  onAccountSwitched,
  onUserUpdated,
}: MainShellProps) {
  // v0.2.0: Persistent Client Settings, Local Profile Overrides, Status, HUD & Logger
  const [settings, setSettings] = useState<ClientSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [profileOverrides, setProfileOverrides] = useState<ProfileOverridesMap>(
    {}
  );
  const [settingsTab, setSettingsTab] = useState<SettingsTabId | null>(null);
  const [createServerModal, setCreateServerModal] = useState<{
    tab: "create" | "join";
    inviteCode?: string;
  } | null>(null);
  const [serverSettingsGuildId, setServerSettingsGuildId] = useState<
    string | null
  >(null);
  const [pollChannelId, setPollChannelId] = useState<string | null>(null);
  const [eventsGuildId, setEventsGuildId] = useState<string | null>(null);
  const [scheduleTarget, setScheduleTarget] = useState<{
    channelId: string;
    label: string;
  } | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [shortcutSheetOpen, setShortcutSheetOpen] = useState(false);
  const [wrappedStatsOpen, setWrappedStatsOpen] = useState(false);
  const [visualEditMode, setVisualEditMode] = useState(false);
  const [customizeUserTarget, setCustomizeUserTarget] =
    useState<UserSummary | null>(null);
  const [ownStatus, setOwnStatus] = useState<string>("online");
  const [ownCustomStatus, setOwnCustomStatus] = useState<string>("");
  const [gatewayPingMs, setGatewayPingMs] = useState<number | null>(null);
  const [fps, setFps] = useState<number>(60);
  const [deletedMessageIds, setDeletedMessageIds] = useState<
    Record<string, boolean>
  >({});
  const deletedMessageIdsRef = useRef<Record<string, boolean>>({});
  deletedMessageIdsRef.current = deletedMessageIds;
  const [editedMessageHistory, setEditedMessageHistory] = useState<
    Record<string, EditRevision[]>
  >({});
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [pendingActions, setPendingActions] = useState<PendingAction[]>([]);
  const [flushingQueue, setFlushingQueue] = useState(false);
  const [splitTarget, setSplitTarget] = useState<
    | null
    | { kind: "dm"; channelId: string }
    | { kind: "guild"; guildId: string; channelId: string }
  >(null);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [channelMenu, setChannelMenu] = useState<{
    x: number;
    y: number;
    channel: ChannelSummary;
  } | null>(null);
  const channelMenuRef = useRef<HTMLDivElement | null>(null);

  // v0.4.0: Native Rust Voice Engine, Call Stage, Multi-Popout Streams & Soundboard
  const [voiceDiag, setVoiceDiag] = useState<VoiceDiagnostics | null>(null);
  const [voiceStates, setVoiceStates] = useState<VoiceStateInfo[]>([]);
  const [speakingUsers, setSpeakingUsers] = useState<Record<string, boolean>>({});
  const [localTiles, setLocalTiles] = useState<LocalMediaTile[]>([]);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [poppedOutStreamIds, setPoppedOutStreamIds] = useState<Record<string, boolean>>({});
  const [showCallStage, setShowCallStage] = useState(false);
  const [miniPillDismissed, setMiniPillDismissed] = useState(false);
  const [soundboardOpen, setSoundboardOpen] = useState(false);

  const localTilesRef = useRef<LocalMediaTile[]>([]);
  localTilesRef.current = localTiles;
  const screenshareStartingRef = useRef(false);

  const stopAllLocalMediaTiles = useCallback(() => {
    setLocalTiles((prev) => {
      for (const tile of prev) {
        tile.stream?.getTracks().forEach((tr) => tr.stop());
        if (tile.nativeCapture) {
          void stopNativeScreenCapture(tile.streamId).catch(() => {});
        } else {
          void removeMediaStream(tile.streamId).catch(() => {});
        }
      }
      return [];
    });
    setPoppedOutStreamIds({});
  }, []);

  // Clean up any active camera/screenshare tracks if MainShell unmounts (logout/account switch).
  useEffect(() => {
    return () => {
      for (const tile of localTilesRef.current) {
        tile.stream?.getTracks().forEach((tr) => tr.stop());
        if (tile.nativeCapture) {
          void stopNativeScreenCapture(tile.streamId).catch(() => {});
        } else {
          void removeMediaStream(tile.streamId).catch(() => {});
        }
      }
    };
  }, []);

  // Sync camera/screenshare flags back to VoiceManager whenever localTiles changes.
  useEffect(() => {
    const camOn = localTiles.some((t) => t.kind === "camera");
    const scrOn = localTiles.some((t) => t.kind === "screen");
    void setVoiceSelfFlags({ selfVideo: camOn, selfStream: scrOn })
      .then(setVoiceDiag)
      .catch(() => {});
  }, [localTiles]);

  // Persistent frame relay for browser MediaStream popout windows (native Rust captures emit directly).
  useEffect(() => {
    const poppedTiles = localTiles.filter(
      (t) => !t.nativeCapture && t.stream && poppedOutStreamIds[t.streamId]
    );
    if (poppedTiles.length === 0) return;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const videoMap = new Map<string, HTMLVideoElement>();

    for (const tile of poppedTiles) {
      const v = document.createElement("video");
      v.srcObject = tile.stream;
      v.muted = true;
      v.playsInline = true;
      v.play().catch(() => {});
      videoMap.set(tile.streamId, v);
    }

    const timer = window.setInterval(() => {
      if (!ctx) return;
      for (const tile of poppedTiles) {
        const v = videoMap.get(tile.streamId);
        if (!v || v.videoWidth === 0 || v.videoHeight === 0) continue;
        const maxW = 1280;
        const scale = Math.min(1, maxW / v.videoWidth);
        const w = Math.max(2, Math.round(v.videoWidth * scale));
        const h = Math.max(2, Math.round(v.videoHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(v, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.78);
        void relayStreamFrame({
          stream_id: tile.streamId,
          data_url: dataUrl,
          width: v.videoWidth,
          height: v.videoHeight,
          fps: tile.fps,
          bitrate_kbps: tile.bitrateKbps,
          codec: tile.codec,
        }).catch(() => {});
      }
    }, 42);

    return () => {
      window.clearInterval(timer);
      for (const v of videoMap.values()) {
        v.pause();
        v.srcObject = null;
      }
    };
  }, [localTiles, poppedOutStreamIds]);

  const settingsRef = useRef<ClientSettings>(settings);
  settingsRef.current = settings;
  const ownStatusRef = useRef<string>(ownStatus);
  ownStatusRef.current = ownStatus;

  // Hydrate voice diagnostics & subscribe to real-time Rust voice/popout events.
  useEffect(() => {
    let disposed = false;
    getVoiceDiagnostics()
      .then((d) => {
        if (!disposed) setVoiceDiag(d);
      })
      .catch(() => {});

    let unsubStatus: (() => void) | undefined;
    let unsubSpeaking: (() => void) | undefined;
    let unsubPopout: (() => void) | undefined;

    void onVoiceStatus((d) => {
      if (disposed) return;
      setVoiceDiag(d);
      if (d.state === "disconnected") {
        setShowCallStage(false);
        setSpeakingUsers({});
        stopAllLocalMediaTiles();
      }
    }).then((fn) => {
      if (disposed) fn();
      else unsubStatus = fn;
    });

    void onVoiceSpeaking((ev) => {
      if (disposed) return;
      setSpeakingUsers((prev) => {
        if (prev[ev.user_id] === ev.speaking) return prev;
        return { ...prev, [ev.user_id]: ev.speaking };
      });
    }).then((fn) => {
      if (disposed) fn();
      else unsubSpeaking = fn;
    });

    void onStreamPopoutClosed(({ stream_id }) => {
      if (disposed) return;
      setPoppedOutStreamIds((prev) => {
        if (!prev[stream_id]) return prev;
        const next = { ...prev };
        delete next[stream_id];
        return next;
      });
    }).then((fn) => {
      if (disposed) fn();
      else unsubPopout = fn;
    });

    return () => {
      disposed = true;
      unsubStatus?.();
      unsubSpeaking?.();
      unsubPopout?.();
    };
  }, []);

  // Push loaded voice preferences & per-user volume overrides into Rust audio engine.
  useEffect(() => {
    if (!settingsLoaded) return;
    const vv = settings.voiceVideo;
    void updateVoiceConfig({
      input_device: vv.inputDevice === "default" ? null : vv.inputDevice,
      output_device: vv.outputDevice === "default" ? null : vv.outputDevice,
      input_volume: vv.inputVolume,
      input_boost_db: vv.inputBoostDb ?? 0,
      output_volume: vv.outputVolume,
      input_mode: vv.inputMode,
      vad_threshold_db: vv.vadThresholdDb,
      vad_auto_sensitivity: vv.vadAutoSensitivity,
      ptt_release_ms: vv.pttReleaseMs,
      noise_suppression: vv.noiseSuppression,
      echo_cancellation: vv.echoCancellation,
      auto_gain_control: vv.autoGainControl,
      attenuation: vv.attenuation,
      soundboard_volume: vv.soundboardVolume,
      bitrate_kbps: vv.bitrateKbps,
    }).catch(() => {});

    for (const [uid, pref] of Object.entries(vv.userVolumes ?? {})) {
      void setVoiceUserAudio(uid, pref.volume, pref.muted).catch(() => {});
    }

    if (vv.voicemodEnabled) {
      void connectVoicemod(vv.voicemodPort || 59129, vv.voicemodClientKey || "").catch(() => {});
    }
  }, [settingsLoaded, settings.voiceVideo]);

  // Global Push-to-Talk keybind handler when connected in PTT mode.
  useEffect(() => {
    if (
      settings.voiceVideo.inputMode !== "ptt" ||
      !voiceDiag ||
      voiceDiag.state === "disconnected"
    ) {
      return;
    }
    const targetCode = settings.voiceVideo.pttKeybind || "Backquote";
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.code === targetCode || e.key === targetCode) {
        void setVoicePttActive(true).catch(() => {});
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === targetCode || e.key === targetCode) {
        void setVoicePttActive(false).catch(() => {});
      }
    };
    const onBlur = () => {
      void setVoicePttActive(false).catch(() => {});
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    settings.voiceVideo.inputMode,
    settings.voiceVideo.pttKeybind,
    voiceDiag,
  ]);

  // Hydrate settings.json and overrides.json on mount.
  useEffect(() => {
    let cancelled = false;
    void loadClientSettings()
      .then((raw) => {
        if (cancelled) return;
        const merged = mergeClientSettings(raw);
        setSettings(merged);
        applySettingsToDocument(merged);
        setSettingsLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          applySettingsToDocument(DEFAULT_SETTINGS);
          setSettingsLoaded(true);
        }
      });

    void loadProfileOverrides()
      .then((map) => {
        if (!cancelled && map) setProfileOverrides(map);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, []);

  // Apply settings live to document CSS variables and debounce-persist to AppData/settings.json.
  useEffect(() => {
    applySettingsToDocument(settings);
    if (!settingsLoaded) return;
    const timer = window.setTimeout(() => {
      void saveClientSettings(settings).catch(() => {});
    }, 220);
    return () => window.clearTimeout(timer);
  }, [settings, settingsLoaded]);

  // Lightweight live FPS sampler — runs ONLY while Performance HUD plugin is enabled.
  const perfHudEnabled = isPluginOn(settings, "performance_hud");
  useEffect(() => {
    if (!perfHudEnabled) return;
    let rafId = 0;
    let frames = 0;
    let lastSample = performance.now();
    const tick = (now: number) => {
      frames += 1;
      if (now - lastSample >= 750) {
        setFps(Math.round((frames * 1000) / (now - lastSample)));
        frames = 0;
        lastSample = now;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [perfHudEnabled]);

  useEffect(() => {
    if (!channelMenu) return;
    function onDocDown(e: MouseEvent) {
      if (
        channelMenuRef.current &&
        !channelMenuRef.current.contains(e.target as Node)
      ) {
        setChannelMenu(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setChannelMenu(null);
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [channelMenu]);
  const [guilds, setGuilds] = useState<GuildSummary[]>([]);
  const [guildFolders, setGuildFolders] = useState<GuildFolder[]>([]);
  const [privateChannels, setPrivateChannels] = useState<DmChannel[]>([]);
  const [relationships, setRelationships] = useState<Relationship[]>([]);
  const [presences, setPresences] = useState<Record<string, string>>({});
  const [activities, setActivities] = useState<Record<string, UserActivity[]>>(
    {}
  );
  const [readStates, setReadStates] = useState<Record<string, ReadStateEntry>>(
    {}
  );
  const [mutedGuildIds, setMutedGuildIds] = useState<Set<string>>(
    () => new Set()
  );
  const [guildSettings, setGuildSettings] = useState<
    Record<string, GuildNotificationSettings>
  >({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [typingByChannel, setTypingByChannel] = useState<
    Record<string, Record<string, number>>
  >({});

  const [messagesByChannel, setMessagesByChannel] = useState<
    Record<string, Message[]>
  >({});
  const [draftsByChannel, setDraftsByChannel] = useState<
    Record<string, string>
  >({});

  // Persisted per-user preferences (pins, favorites, friend nicknames, ignored users, muted DMs)
  const [prefs, setPrefs] = useState<LocalPrefs>(() => loadPrefs(user.id));
  const [showHiddenChannels, setShowHiddenChannels] = useState(() => {
    try {
      const stored = window.localStorage.getItem(SHOW_HIDDEN_KEY);
      return stored === null ? true : stored === "1";
    } catch {
      return true;
    }
  });

  // Browser-style Tab System
  const [tabs, setTabs] = useState<WorkspaceTab[]>([
    { id: "tab-home", view: { kind: "friends" } },
  ]);
  const [activeTabId, setActiveTabId] = useState("tab-home");
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );
  const view = activeTab.view;

  // Quick Switcher ("Find or start a conversation" / Ctrl+K / Ctrl+T)
  const [quickOpen, setQuickOpen] = useState<null | { openInNewTab: boolean }>(
    null
  );

  // Small inline modals for Note & Friend Nickname + floating action toast
  const [noteModal, setNoteModal] = useState<{
    user: UserSummary;
    draft: string;
    busy: boolean;
  } | null>(null);
  const [friendNickModal, setFriendNickModal] = useState<{
    user: UserSummary;
    draft: string;
  } | null>(null);
  const [actionToast, setActionToast] = useState<{
    id: number;
    text: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const prewarmedTopDmsRef = useRef(false);

  const [gatewayState, setGatewayState] = useState("connecting");
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const [loadingGuildId, setLoadingGuildId] = useState<string | null>(null);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // Account switcher
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountSummary[]>([]);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(
    null
  );

  // User Profile Modal & Context Menu
  const [profileTarget, setProfileTarget] = useState<{
    user: UserSummary;
    guildId: string | null;
  } | null>(null);
  const [userMenu, setUserMenu] = useState<UserContextMenuState | null>(null);

  // Shared favorite GIFs
  const [favoriteGifs, setFavoriteGifs] = useState<GifResult[] | null>(null);
  const [favGifsLoading, setFavGifsLoading] = useState(false);
  const [favGifsError, setFavGifsError] = useState<string | null>(null);

  const fetchedGuildsRef = useRef<Set<string>>(new Set());
  const favPrewarmedRef = useRef(false);

  const showToast = useCallback((text: string) => {
    setActionToast({ id: Date.now(), text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setActionToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const updatePrefs = useCallback(
    (updater: (prev: LocalPrefs) => LocalPrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        savePrefs(user.id, next);
        return next;
      });
    },
    [user.id]
  );

  const favoriteGuildIds = useMemo(
    () => new Set(prefs.favoriteGuildIds),
    [prefs.favoriteGuildIds]
  );
  const favoriteDmIds = useMemo(
    () => new Set(prefs.favoriteDmIds),
    [prefs.favoriteDmIds]
  );
  const ignoredUserIds = useMemo(
    () => new Set(prefs.ignoredUserIds),
    [prefs.ignoredUserIds]
  );
  const mutedDmIds = useMemo(
    () => new Set(prefs.mutedDmIds),
    [prefs.mutedDmIds]
  );

  const activeChannelId =
    view.kind === "dm"
      ? view.channelId
      : view.kind === "guild"
      ? view.channelId
      : null;

  const activeChannelIdRef = useRef<string | null>(null);
  activeChannelIdRef.current = activeChannelId;

  // Phase 1: Sync configured Media Disk Cache limit on startup/change.
  useEffect(() => {
    void setMediaCacheLimit(settings.advanced.mediaCacheMaxMb).catch(() => {});
  }, [settings.advanced.mediaCacheMaxMb]);

  // Phase 4: Initialize window.DiscclientAPI & load enabled drop-in plugins safely.
  useEffect(() => {
    pluginRuntime.setToastHandler(showToast);
    pluginRuntime.installGlobalApi();
    void listExternalPlugins()
      .then((list) => {
        pluginRuntime.reloadAll(list, settings.externalPlugins);
      })
      .catch(() => {});
  }, [settings.externalPlugins, showToast]);

  // Phase 2: Sync Minimize/Close-to-Tray behavior to Rust DesktopState.
  useEffect(() => {
    void setTrayBehavior(
      settings.advanced.minimizeToTray,
      settings.advanced.closeToTray
    ).catch(() => {});
  }, [settings.advanced.minimizeToTray, settings.advanced.closeToTray]);

  // Phase 2: Update System Tray tooltip badge whenever unread count or voice state changes.
  useEffect(() => {
    const unreadTotal = Object.values(readStates).reduce(
      (sum, rs) => sum + (rs.mention_count ?? 0),
      0
    );
    const inCall = Boolean(voiceDiag && voiceDiag.state !== "disconnected");
    const muted = Boolean(voiceDiag?.self_mute);
    void updateTrayStatus(unreadTotal, inCall, muted).catch(() => {});
  }, [readStates, voiceDiag]);

  // Phase 1: Auto Low-Power / Unfocused Mode (pauses animations & transitions when window loses focus).
  useEffect(() => {
    const enabled = settings.advanced.autoLowPowerOnBlur;
    const applyLowPower = (unfocused: boolean) => {
      document.documentElement.classList.toggle(
        "app-low-power",
        enabled && unfocused
      );
    };
    if (!enabled) {
      applyLowPower(false);
      return;
    }
    const onBlur = () => applyLowPower(true);
    const onFocus = () => applyLowPower(false);
    const onVis = () => applyLowPower(document.hidden || !document.hasFocus());
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    onVis();
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      document.documentElement.classList.remove("app-low-power");
    };
  }, [settings.advanced.autoLowPowerOnBlur]);

  // Phase 1: Smart Idle Tab Memory Management — keep active, split & 8 most recent channels hot in RAM
  // while gently releasing older idle channels (SQLite re-hydrates them in <2ms on revisit).
  const recentChannelOrderRef = useRef<string[]>([]);
  useEffect(() => {
    if (!activeChannelId) return;
    recentChannelOrderRef.current = [
      activeChannelId,
      ...recentChannelOrderRef.current.filter((id) => id !== activeChannelId),
    ].slice(0, 10);

    setMessagesByChannel((prev) => {
      const keys = Object.keys(prev);
      if (keys.length <= 14) return prev;
      const keep = new Set<string>(recentChannelOrderRef.current);
      if (splitTarget) keep.add(splitTarget.channelId);
      const next: Record<string, Message[]> = {};
      let trimmed = false;
      for (const k of keys) {
        if (keep.has(k)) next[k] = prev[k];
        else trimmed = true;
      }
      return trimmed ? next : prev;
    });
  }, [activeChannelId, splitTarget]);

  const guildsRef = useRef<GuildSummary[]>([]);
  guildsRef.current = guilds;

  const mutedGuildsRef = useRef<Set<string>>(mutedGuildIds);
  mutedGuildsRef.current = mutedGuildIds;

  const mutedDmsRef = useRef<Set<string>>(mutedDmIds);
  mutedDmsRef.current = mutedDmIds;

  const navigateView = useCallback(
    (nextView: ActiveView, openInNewTab = false) => {
      // Never trap the user in CallStage when clicking any channel, server, DM, or Quick Switcher.
      setShowCallStage(false);
      if (openInNewTab) {
        setTabs((prev) => {
          const existing = prev.find((t) => viewsEqual(t.view, nextView));
          if (existing) {
            setActiveTabId(existing.id);
            showToast("Switched to existing tab");
            return prev;
          }
          const newId = `tab-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)}`;
          setActiveTabId(newId);
          showToast("Opened in new tab");
          return [...prev, { id: newId, view: nextView }];
        });
        return;
      }

      setTabs((prev) =>
        prev.map((t) => (t.id === activeTabId ? { ...t, view: nextView } : t))
      );
    },
    [activeTabId]
  );

  const closeTab = useCallback(
    (tabId: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        if (idx < 0) return prev;
        const next = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          const fallback = next[Math.max(0, idx - 1)] ?? next[0];
          setActiveTabId(fallback.id);
        }
        return next;
      });
    },
    [activeTabId]
  );

  // Global shortcuts: Ctrl+, (Settings), Shift+Esc (Mark All Read), Ctrl+K, Ctrl+T, Ctrl+W, Ctrl+Tab
  // Phase 2: Click-to-Jump OS Notifications, System Tray Actions, and Deep Links.
  useEffect(() => {
    let unsubNotif: (() => void) | null = null;
    let unsubTray: (() => void) | null = null;
    let unsubLink: (() => void) | null = null;

    const handleDeepTarget = (target: {
      kind: string;
      guild_id?: string | null;
      channel_id?: string;
      code?: string;
    }) => {
      if (target.kind === "channel" && target.channel_id) {
        if (target.guild_id) {
          navigateView(
            {
              kind: "guild",
              guildId: target.guild_id,
              channelId: target.channel_id,
            },
            false
          );
        } else {
          navigateView({ kind: "dm", channelId: target.channel_id }, false);
        }
        showToast("Jumped via deep link");
      } else if (target.kind === "invite" && target.code) {
        setCreateServerModal({ tab: "join", inviteCode: target.code });
      }
    };

    void onNotificationJump((ev) => {
      if (!ev.channel_id) return;
      if (ev.guild_id) {
        navigateView(
          { kind: "guild", guildId: ev.guild_id, channelId: ev.channel_id },
          false
        );
      } else {
        navigateView({ kind: "dm", channelId: ev.channel_id }, false);
      }
    })
      .then((fn) => {
        unsubNotif = fn;
      })
      .catch(() => {});

    void onTrayAction((ev) => {
      if (ev.action === "status" && ev.value) {
        setOwnStatus(ev.value);
        void updateOwnStatus({
          status: ev.value,
          customText: ownCustomStatus || null,
        }).catch(() => {});
        showToast(`Status set to ${ev.value}`);
      } else if (ev.action === "toggle_mute") {
        void setVoiceSelfFlags({
          selfMute: !(voiceDiag?.self_mute ?? false),
          selfDeaf: voiceDiag?.self_deaf ?? false,
        }).catch(() => {});
      } else if (ev.action === "toggle_deafen") {
        const nextDeaf = !(voiceDiag?.self_deaf ?? false);
        void setVoiceSelfFlags({
          selfMute: nextDeaf ? true : (voiceDiag?.self_mute ?? false),
          selfDeaf: nextDeaf,
        }).catch(() => {});
      }
    })
      .then((fn) => {
        unsubTray = fn;
      })
      .catch(() => {});

    void onDeepLink((target) => handleDeepTarget(target))
      .then((fn) => {
        unsubLink = fn;
      })
      .catch(() => {});

    void takePendingDeepLink()
      .then((pending) => {
        if (pending) handleDeepTarget(pending);
      })
      .catch(() => {});

    return () => {
      unsubNotif?.();
      unsubTray?.();
      unsubLink?.();
    };
  }, [navigateView, ownCustomStatus, showToast, voiceDiag]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      const browserTabsOn = isPluginOn(settingsRef.current, "browser_tabs");

      if (mod && e.key === ",") {
        e.preventDefault();
        setVisualEditMode(false);
        setSettingsTab((prev) => (prev ? null : "account"));
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        setSettingsTab(null);
        setVisualEditMode((prev) => !prev);
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }

      if (mod && !e.shiftKey && e.key === "/") {
        e.preventDefault();
        setShortcutSheetOpen((prev) => !prev);
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === "m") {
        e.preventDefault();
        if (voiceDiag && voiceDiag.state !== "disconnected") {
          void setVoiceSelfFlags({
            selfMute: !voiceDiag.self_mute,
            selfDeaf: voiceDiag.self_deaf,
          }).catch(() => {});
          showToast(voiceDiag.self_mute ? "Unmuted" : "Muted");
        }
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (voiceDiag && voiceDiag.state !== "disconnected") {
          const nextDeaf = !voiceDiag.self_deaf;
          void setVoiceSelfFlags({
            selfMute: nextDeaf ? true : voiceDiag.self_mute,
            selfDeaf: nextDeaf,
          }).catch(() => {});
          showToast(nextDeaf ? "Deafened" : "Undeafened");
        }
        return;
      }

      if (mod && !e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setInboxOpen(false);
        setBookmarksOpen((prev) => !prev);
        return;
      }

      if (mod && !e.shiftKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setBookmarksOpen(false);
        setInboxOpen((prev) => !prev);
        return;
      }

      if (e.shiftKey && e.key === "Escape") {
        e.preventDefault();
        // Mark all unread channels in the active server (or all DMs) as read.
        const currentView = activeTab.view;
        if (currentView.kind === "guild") {
          const g = guildsRef.current.find((x) => x.id === currentView.guildId);
          if (g) {
            for (const ch of g.channels) {
              if ((ch.kind === 0 || ch.kind === 5) && ch.last_message_id) {
                void ackMessage(ch.id, ch.last_message_id).catch(() => {});
              }
            }
            setReadStates((prev) => {
              const next = { ...prev };
              for (const ch of g.channels) {
                if (ch.last_message_id) {
                  next[ch.id] = {
                    channel_id: ch.id,
                    last_message_id: ch.last_message_id,
                    mention_count: 0,
                  };
                }
              }
              return next;
            });
            showToast(`Marked ${g.name} as read`);
          }
        } else {
          setReadStates((prev) => {
            const next = { ...prev };
            for (const dm of privateChannels) {
              if (dm.last_message_id) {
                next[dm.id] = {
                  channel_id: dm.id,
                  last_message_id: dm.last_message_id,
                  mention_count: 0,
                };
                void ackMessage(dm.id, dm.last_message_id).catch(() => {});
              }
            }
            return next;
          });
          showToast("Marked all Direct Messages as read");
        }
        return;
      }

      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setQuickOpen({ openInNewTab: false });
      } else if (key === "t" && browserTabsOn) {
        e.preventDefault();
        setQuickOpen({ openInNewTab: true });
      } else if (key === "w" && browserTabsOn && tabs.length > 1) {
        e.preventDefault();
        closeTab(activeTabId);
      } else if (e.key === "Tab" && browserTabsOn && tabs.length > 1) {
        e.preventDefault();
        const idx = tabs.findIndex((t) => t.id === activeTabId);
        const step = e.shiftKey ? -1 : 1;
        const next = tabs[(idx + step + tabs.length) % tabs.length];
        setActiveTabId(next.id);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tabs, activeTab, activeTabId, closeTab, privateChannels, showToast]);

  useEffect(() => {
    void listSavedAccounts()
      .then(setSavedAccounts)
      .catch(() => {});
  }, [user.id]);

  // Prune expired typing indicators every 2s.
  useEffect(() => {
    const interval = window.setInterval(() => {
      const now = Date.now();
      setTypingByChannel((prev) => {
        let changed = false;
        const next: Record<string, Record<string, number>> = {};
        for (const [chId, users] of Object.entries(prev)) {
          const kept: Record<string, number> = {};
          for (const [uid, exp] of Object.entries(users)) {
            if (exp > now) kept[uid] = exp;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[chId] = kept;
        }
        return changed ? next : prev;
      });
    }, 2000);
    return () => window.clearInterval(interval);
  }, []);

  const loadFavoriteGifs = useCallback((forceRefresh: boolean) => {
    setFavGifsLoading(true);
    setFavGifsError(null);
    void getFavoriteGifs(forceRefresh)
      .then((list) => setFavoriteGifs(list))
      .catch((err) => setFavGifsError(formatError(err)))
      .finally(() => setFavGifsLoading(false));
  }, []);

  const handleToggleFavoriteGif = useCallback(
    (gif: GifResult, nextFav: boolean) => {
      setFavoriteGifs((prev) => {
        const list = prev ?? [];
        const filtered = list.filter(
          (g) => g.send_url !== gif.send_url && g.preview_url !== gif.preview_url
        );
        return nextFav ? [gif, ...filtered] : filtered;
      });
      void toggleFavoriteGif(gif, nextFav)
        .then((synced) => setFavoriteGifs(synced))
        .catch((err) => setFavGifsError(formatError(err)));
    },
    []
  );

  useEffect(() => {
    if (gatewayState !== "connected" || favPrewarmedRef.current) return;
    favPrewarmedRef.current = true;
    loadFavoriteGifs(false);
  }, [gatewayState, loadFavoriteGifs]);

  // Gently pre-warm the top 2 pinned or most-recent DMs after READY so clicking them is 0 ms.
  useEffect(() => {
    if (
      gatewayState !== "connected" ||
      prewarmedTopDmsRef.current ||
      privateChannels.length === 0
    ) {
      return;
    }
    prewarmedTopDmsRef.current = true;
    const pinnedFirst = [
      ...prefs.pinnedDmIds.filter((id) =>
        privateChannels.some((d) => d.id === id)
      ),
      ...privateChannels
        .filter((d) => !d.is_message_request)
        .map((d) => d.id),
    ];
    const uniqueTop = Array.from(new Set(pinnedFirst)).slice(0, 2);
    const timers: number[] = [];
    uniqueTop.forEach((chId, idx) => {
      timers.push(
        window.setTimeout(() => {
          void prefetchChannelMessages(chId).catch(() => {});
        }, 350 + idx * 350)
      );
    });
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [gatewayState, privateChannels, prefs.pinnedDmIds]);

  const markChannelRead = useCallback(
    (channelId: string, latestMessageId: string | null | undefined) => {
      setReadStates((prev) => ({
        ...prev,
        [channelId]: {
          channel_id: channelId,
          last_message_id:
            latestMessageId ?? prev[channelId]?.last_message_id ?? null,
          mention_count: 0,
        },
      }));
      if (latestMessageId) {
        void ackMessage(channelId, latestMessageId).catch(() => {});
      }
    },
    []
  );

  const applySnapshot = useCallback((snap: ReadySnapshot) => {
    setGuilds(snap.guilds);
    setGuildFolders(snap.guild_folders);
    setPrivateChannels(sortDmsByRecent(snap.private_channels));
    setRelationships(snap.relationships);
    setPresences(snap.presences);
    setActivities(snap.activities ?? {});
    const rsMap: Record<string, ReadStateEntry> = {};
    for (const entry of snap.read_states ?? []) {
      rsMap[entry.channel_id] = entry;
    }
    setReadStates(rsMap);
    setMutedGuildIds(new Set(snap.muted_guilds ?? []));
    setGuildSettings(snap.guild_settings ?? {});
    setNotes(snap.notes ?? {});
    setVoiceStates(snap.voice_states ?? []);
    setGatewayState("connected");
    setGatewayError(null);
  }, []);

  const upsertMessage = useCallback(
    (message: Message, fromGateway = false) => {
      setMessagesByChannel((prev) => {
        const existing = prev[message.channel_id] ?? [];
        const idx = existing.findIndex((m) => m.id === message.id);
        if (idx >= 0) {
          const next = [...existing];
          next[idx] = message;
          return { ...prev, [message.channel_id]: next };
        }
        return { ...prev, [message.channel_id]: [...existing, message] };
      });

      if (!message.pending) {
        setPrivateChannels((prev) => {
          const idx = prev.findIndex((dm) => dm.id === message.channel_id);
          if (idx < 0) return prev;
          const updated = { ...prev[idx], last_message_id: message.id };
          const rest = prev.filter((_, i) => i !== idx);
          return [updated, ...rest];
        });

        if (message.guild_id) {
          setGuilds((prev) =>
            prev.map((g) => {
              if (g.id !== message.guild_id) return g;
              return {
                ...g,
                channels: g.channels.map((c) =>
                  c.id === message.channel_id
                    ? { ...c, last_message_id: message.id }
                    : c
                ),
              };
            })
          );
        }

        setTypingByChannel((prev) => {
          const ch = prev[message.channel_id];
          if (!ch || !(message.author.id in ch)) return prev;
          const nextCh = { ...ch };
          delete nextCh[message.author.id];
          return { ...prev, [message.channel_id]: nextCh };
        });

        if (fromGateway && message.author.id !== user.id) {
          const isDm = !message.guild_id;
          const isPinged =
            isDm ||
            Boolean(message.mention_everyone) ||
            (message.mentions?.some((u) => u.id === user.id) ?? false) ||
            message.content.includes(`<@${user.id}>`) ||
            message.content.includes(`<@!${user.id}>`) ||
            /\B@(?:everyone|here)\b/.test(message.content);

          const isViewingFocused =
            activeChannelIdRef.current === message.channel_id &&
            document.hasFocus();

          if (isViewingFocused) {
            markChannelRead(message.channel_id, message.id);
          } else {
            if (isPinged) {
              setReadStates((prev) => {
                const curr = prev[message.channel_id];
                return {
                  ...prev,
                  [message.channel_id]: {
                    channel_id: message.channel_id,
                    last_message_id: curr?.last_message_id ?? null,
                    mention_count: (curr?.mention_count ?? 0) + 1,
                  },
                };
              });
            }

            const isMutedTarget = isDm
              ? mutedDmsRef.current.has(message.channel_id)
              : message.guild_id !== null &&
                mutedGuildsRef.current.has(message.guild_id);

            if (isPinged && !isMutedTarget) {
              const notifPrefs = settingsRef.current.notifications;
              const dndSuppressed =
                notifPrefs.suppressWhenDnd && ownStatusRef.current === "dnd";
              if (!dndSuppressed) {
                if (notifPrefs.playSound) {
                  playSubtleChime();
                }
                if (notifPrefs.desktopEnabled) {
                  const authorName = displayNameOf(message.author);
                  let notifTitle = authorName;
                  if (message.guild_id) {
                    const g = guildsRef.current.find(
                      (x) => x.id === message.guild_id
                    );
                    const ch = g?.channels.find(
                      (c) => c.id === message.channel_id
                    );
                    if (ch) notifTitle = `${authorName} in #${ch.name}`;
                  }
                  const notifBody =
                    message.content.trim() ||
                    (message.attachments.length > 0
                      ? `Sent ${message.attachments[0].filename}`
                      : "Sent a message");
                  void sendDesktopNotification(notifTitle, notifBody, {
                    channelId: message.channel_id,
                    guildId: message.guild_id ?? null,
                    messageId: message.id,
                  }).catch(() => {});
                }
              }
            }
          }
        }
      }
    },
    [markChannelRead, user.id]
  );

  const replaceOptimisticMessage = useCallback(
    (tempId: string, confirmed: Message) => {
      setMessagesByChannel((prev) => {
        const existing = prev[confirmed.channel_id] ?? [];
        const alreadyConfirmed = existing.some((m) => m.id === confirmed.id);
        const next = alreadyConfirmed
          ? existing
              .filter((m) => m.id !== tempId)
              .map((m) => (m.id === confirmed.id ? confirmed : m))
          : existing.map((m) => (m.id === tempId ? confirmed : m));
        if (!alreadyConfirmed && !next.some((m) => m.id === confirmed.id)) {
          next.push(confirmed);
        }
        return { ...prev, [confirmed.channel_id]: next };
      });
    },
    []
  );

  const setChannelMessages = useCallback(
    (channelId: string, incoming: Message[]) => {
      setMessagesByChannel((prev) => {
        const loggerOn = isPluginOn(settingsRef.current, "message_logger");
        if (!loggerOn) {
          return { ...prev, [channelId]: incoming };
        }
        const existing = prev[channelId] ?? [];
        const incomingIds = new Set(incoming.map((m) => m.id));
        const deletedMap = deletedMessageIdsRef.current;
        const preservedDeleted = existing.filter(
          (m) => deletedMap[m.id] && !incomingIds.has(m.id)
        );
        if (preservedDeleted.length === 0) {
          return { ...prev, [channelId]: incoming };
        }
        const merged = [...incoming, ...preservedDeleted].sort((a, b) => {
          try {
            const diff = BigInt(a.id) - BigInt(b.id);
            return diff < 0n ? -1 : diff > 0n ? 1 : 0;
          } catch {
            return a.timestamp.localeCompare(b.timestamp);
          }
        });
        return { ...prev, [channelId]: merged };
      });
      if (activeChannelIdRef.current === channelId && incoming.length > 0) {
        const last = incoming[incoming.length - 1];
        if (!last.pending) {
          markChannelRead(channelId, last.id);
        }
      }
    },
    [markChannelRead]
  );

  const prependChannelMessages = useCallback(
    (channelId: string, older: Message[]) => {
      setMessagesByChannel((prev) => {
        const existing = prev[channelId] ?? [];
        const existingIds = new Set(existing.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
        return { ...prev, [channelId]: [...uniqueOlder, ...existing] };
      });
    },
    []
  );

  const removeMessage = useCallback((channelId: string, messageId: string) => {
    setMessagesByChannel((prev) => {
      const existing = prev[channelId];
      if (!existing) return prev;
      return {
        ...prev,
        [channelId]: existing.filter((m) => m.id !== messageId),
      };
    });
  }, []);

  // Phase 5: Local Scheduled Messages background dispatcher (checks SQLite every 5s).
  useEffect(() => {
    const timer = window.setInterval(() => {
      void drainDueScheduledMessages()
        .then(async (due) => {
          for (const item of due) {
            try {
              const sent = await sendMessage(item.channel_id, item.content, null);
              upsertMessage(sent, false);
              showToast(`Sent scheduled message to ${item.channel_label}`);
            } catch {
              // ignore network failures on individual scheduled sends
            }
          }
        })
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [showToast, upsertMessage]);

  const handleDismissDeletedMessage = useCallback(
    (channelId: string, messageId: string) => {
      removeMessage(channelId, messageId);
      setDeletedMessageIds((prev) => {
        if (!prev[messageId]) return prev;
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
      void recordMessageDeleteLog(messageId, false).catch(() => {});
    },
    [removeMessage]
  );

  const setChannelDraft = useCallback((channelId: string, value: string) => {
    setDraftsByChannel((prev) => {
      if (!value) {
        if (!(channelId in prev)) return prev;
        const next = { ...prev };
        delete next[channelId];
        return next;
      }
      return { ...prev, [channelId]: value };
    });
  }, []);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    function handleEvent(event: GatewayEvent) {
      if (disposed) return;
      switch (event.type) {
        case "status":
          setGatewayState(event.state);
          setGatewayError(event.message);
          break;
        case "ready":
          applySnapshot(event);
          break;
        case "guild_folders_update":
          setGuildFolders(event.guild_folders);
          break;
        case "message_create":
          upsertMessage(event.message, true);
          break;
        case "message_update":
          setMessagesByChannel((prev) => {
            const list = prev[event.update.channel_id];
            if (!list) return prev;
            const loggerOn = isPluginOn(settingsRef.current, "message_logger");
            return {
              ...prev,
              [event.update.channel_id]: list.map((m) => {
                if (m.id !== event.update.id) return m;
                if (
                  loggerOn &&
                  event.update.content &&
                  event.update.content !== m.content &&
                  m.content.trim().length > 0
                ) {
                  const rev: EditRevision = {
                    content: m.content,
                    edited_at: Math.floor(Date.now() / 1000),
                  };
                  setEditedMessageHistory((hist) => ({
                    ...hist,
                    [m.id]: [...(hist[m.id] ?? []), rev],
                  }));
                  void recordMessageEditLog({
                    messageId: m.id,
                    channelId: m.channel_id,
                    previousContent: m.content,
                    newContent: event.update.content,
                    editedTimestamp: event.update.edited_timestamp,
                  }).catch(() => {});
                }
                return {
                  ...m,
                  content: event.update.content ?? m.content,
                  edited_timestamp:
                    event.update.edited_timestamp ?? m.edited_timestamp,
                  embeds:
                    event.update.embeds !== undefined &&
                    event.update.embeds !== null
                      ? event.update.embeds
                      : m.embeds,
                  components:
                    event.update.components !== undefined &&
                    event.update.components !== null
                      ? event.update.components
                      : m.components,
                };
              }),
            };
          });
          break;
        case "reaction_update":
          setMessagesByChannel((prev) => {
            const list = prev[event.channel_id];
            if (!list) return prev;
            const isSelf = event.user_id === user.id;
            return {
              ...prev,
              [event.channel_id]: list.map((m) => {
                if (m.id !== event.message_id) return m;
                const current = m.reactions ?? [];
                const idx = current.findIndex(
                  (r) =>
                    (r.emoji_id ?? null) === (event.emoji_id ?? null) &&
                    r.emoji_name === event.emoji_name
                );
                if (event.added) {
                  if (idx >= 0) {
                    const next = [...current];
                    next[idx] = {
                      ...next[idx],
                      count: next[idx].count + 1,
                      me: isSelf ? true : next[idx].me,
                    };
                    return { ...m, reactions: next };
                  }
                  return {
                    ...m,
                    reactions: [
                      ...current,
                      {
                        emoji_id: event.emoji_id,
                        emoji_name: event.emoji_name,
                        emoji_animated: event.emoji_animated,
                        count: 1,
                        me: isSelf,
                      },
                    ],
                  };
                } else {
                  if (idx < 0) return m;
                  const next = [...current];
                  const nextCount = next[idx].count - 1;
                  if (nextCount <= 0) next.splice(idx, 1);
                  else {
                    next[idx] = {
                      ...next[idx],
                      count: nextCount,
                      me: isSelf ? false : next[idx].me,
                    };
                  }
                  return { ...m, reactions: next };
                }
              }),
            };
          });
          break;
        case "message_delete":
          if (isPluginOn(settingsRef.current, "message_logger")) {
            setDeletedMessageIds((prev) => ({ ...prev, [event.id]: true }));
            void recordMessageDeleteLog(event.id, true).catch(() => {});
          } else {
            removeMessage(event.channel_id, event.id);
            void recordMessageDeleteLog(event.id, false).catch(() => {});
          }
          break;
        case "ping":
          setGatewayPingMs(event.ms);
          break;
        case "channel_create":
          if (event.dm) {
            const newDm = event.dm;
            setPrivateChannels((prev) => {
              const filtered = prev.filter((c) => c.id !== newDm.id);
              return sortDmsByRecent([newDm, ...filtered]);
            });
          } else if (event.guild_channel && event.guild_channel.guild_id) {
            const ch = event.guild_channel;
            setGuilds((prev) =>
              prev.map((g) => {
                if (g.id !== ch.guild_id) return g;
                const filtered = g.channels.filter((c) => c.id !== ch.id);
                return {
                  ...g,
                  channels: [...filtered, ch].sort(
                    (a, b) => a.position - b.position
                  ),
                };
              })
            );
          }
          break;
        case "channel_delete":
          if (event.guild_id) {
            setGuilds((prev) =>
              prev.map((g) =>
                g.id === event.guild_id
                  ? {
                      ...g,
                      channels: g.channels.filter((c) => c.id !== event.id),
                    }
                  : g
              )
            );
          } else {
            setPrivateChannels((prev) =>
              prev.filter((c) => c.id !== event.id)
            );
          }
          break;
        case "guild_delete":
          setGuilds((prev) => prev.filter((g) => g.id !== event.id));
          break;
        case "relationship_add":
          setRelationships((prev) => {
            const filtered = prev.filter((r) => r.id !== event.relationship.id);
            return [...filtered, event.relationship];
          });
          break;
        case "relationship_remove":
          setRelationships((prev) => prev.filter((r) => r.id !== event.id));
          break;
        case "presence_update":
          setPresences((prev) => ({ ...prev, [event.user_id]: event.status }));
          setActivities((prev) => ({
            ...prev,
            [event.user_id]: event.activities ?? [],
          }));
          break;
        case "typing_start":
          if (event.user_id !== user.id) {
            setTypingByChannel((prev) => ({
              ...prev,
              [event.channel_id]: {
                ...(prev[event.channel_id] ?? {}),
                [event.user_id]: Date.now() + 9500,
              },
            }));
          }
          break;
        case "message_ack":
          setReadStates((prev) => ({
            ...prev,
            [event.channel_id]: {
              channel_id: event.channel_id,
              last_message_id: event.message_id,
              mention_count: 0,
            },
          }));
          break;
        case "guild_muted_update":
          setMutedGuildIds((prev) => {
            const next = new Set(prev);
            if (event.muted) next.add(event.guild_id);
            else next.delete(event.guild_id);
            return next;
          });
          break;
        case "guild_settings_update":
          setGuildSettings((prev) => ({
            ...prev,
            [event.settings.guild_id]: event.settings,
          }));
          break;
        case "note_update":
          setNotes((prev) => ({ ...prev, [event.user_id]: event.note }));
          break;
        case "voice_state_update":
          setVoiceStates((prev) => {
            const vs = event.voice_state;
            const filtered = prev.filter((item) => item.user_id !== vs.user_id);
            if (!vs.channel_id) return filtered;
            return [...filtered, vs];
          });
          break;
      }
    }

    async function bootGateway() {
      const cleanup = await onGatewayEvent(handleEvent);
      if (disposed) {
        cleanup();
        return;
      }
      unlisten = cleanup;

      try {
        const cached = await startGateway();
        if (!disposed && cached) {
          applySnapshot(cached);
        }
      } catch (err) {
        if (!disposed) {
          setGatewayState("error");
          setGatewayError(formatError(err));
        }
      }
    }

    void bootGateway();

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [applySnapshot, removeMessage, upsertMessage, user.id]);

  const selectedGuildId = view.kind === "guild" ? view.guildId : null;
  const selectedGuild = useMemo(
    () =>
      selectedGuildId
        ? guilds.find((g) => g.id === selectedGuildId) ?? null
        : null,
    [guilds, selectedGuildId]
  );

  const pendingIncomingCount = useMemo(
    () => relationships.filter((r) => r.kind === 3).length,
    [relationships]
  );

  const messageRequests = useMemo(
    () => privateChannels.filter((dm) => dm.is_message_request),
    [privateChannels]
  );

  const dmMentionCount = useMemo(
    () =>
      privateChannels.reduce(
        (sum, dm) => sum + (readStates[dm.id]?.mention_count ?? 0),
        0
      ),
    [privateChannels, readStates]
  );

  const unreadByGuild = useMemo<Record<string, GuildUnreadState>>(() => {
    const out: Record<string, GuildUnreadState> = {};
    for (const g of guilds) {
      let unread = false;
      let mentions = 0;
      for (const ch of g.channels) {
        if (ch.kind !== 0 && ch.kind !== 5) continue;
        if (ch.can_view === false) continue;
        const rs = readStates[ch.id];
        mentions += rs?.mention_count ?? 0;
        if (
          ch.id !== activeChannelId &&
          isSnowflakeNewer(ch.last_message_id, rs?.last_message_id)
        ) {
          unread = true;
        }
      }
      if (unread || mentions > 0) {
        out[g.id] = { unread, mentions };
      }
    }
    return out;
  }, [guilds, readStates, activeChannelId]);

  const customEmojis = useMemo<CustomEmoji[]>(() => {
    const ordered: CustomEmoji[] = [];
    if (selectedGuild) ordered.push(...selectedGuild.emojis);
    for (const g of guilds) {
      if (g.id !== selectedGuild?.id) ordered.push(...g.emojis);
    }
    return ordered;
  }, [guilds, selectedGuild]);

  const guildStickers = useMemo<GuildSticker[]>(() => {
    const ordered: GuildSticker[] = [];
    if (selectedGuild?.stickers) ordered.push(...selectedGuild.stickers);
    for (const g of guilds) {
      if (g.id !== selectedGuild?.id && g.stickers) {
        ordered.push(...g.stickers);
      }
    }
    return ordered;
  }, [guilds, selectedGuild]);

  const knownUsers = useMemo<UserSummary[]>(() => {
    const map = new Map<string, UserSummary>();
    for (const rel of relationships) map.set(rel.user.id, rel.user);
    for (const dm of privateChannels) {
      for (const r of dm.recipients) map.set(r.id, r);
    }
    return Array.from(map.values());
  }, [relationships, privateChannels]);

  const knownUserNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of knownUsers) map.set(u.id, displayNameOf(u));
    for (const list of Object.values(messagesByChannel)) {
      for (const m of list) map.set(m.author.id, displayNameOf(m.author));
    }
    return map;
  }, [knownUsers, messagesByChannel]);

  const activeTypingNames = useMemo(() => {
    if (!activeChannelId) return [];
    const entries = typingByChannel[activeChannelId];
    if (!entries) return [];
    const now = Date.now();
    return Object.entries(entries)
      .filter(([, exp]) => exp > now)
      .map(([uid]) => knownUserNameMap.get(uid) ?? "Someone");
  }, [activeChannelId, typingByChannel, knownUserNameMap]);

  // --- Navigation Handlers ---

  const handleSelectHome = useCallback(() => {
    navigateView({ kind: "friends" }, false);
  }, [navigateView]);

  const handleSelectRequests = useCallback(() => {
    navigateView({ kind: "requests" }, false);
  }, [navigateView]);

  const handleSelectFavorites = useCallback(() => {
    navigateView({ kind: "favorites" }, false);
  }, [navigateView]);

  const handleSelectNitro = useCallback(() => {
    navigateView({ kind: "nitro" }, false);
  }, [navigateView]);

  const handleSaveProfileOverride = useCallback(
    async (targetUserId: string, ov: LocalProfileOverride) => {
      const updated = await saveProfileOverride(targetUserId, ov);
      setProfileOverrides(updated);
      showToast("Saved local profile customization");
    },
    [showToast]
  );

  const handleResetProfileOverride = useCallback(
    async (targetUserId: string) => {
      const updated = await resetProfileOverride(targetUserId);
      setProfileOverrides(updated);
      showToast("Reset user to Discord default");
    },
    [showToast]
  );

  const handleQuickStatusChange = useCallback(
    (nextStatus: string, customText: string) => {
      setOwnStatus(nextStatus);
      setOwnCustomStatus(customText);
      void updateOwnStatus({
        status: nextStatus,
        customText: customText || null,
      })
        .then(() => showToast(`Status updated (${nextStatus})`))
        .catch((err) => showToast(formatError(err)));
    },
    [showToast]
  );

  const handleSyncUserUpdated = useCallback(
    (details: AccountDetails) => {
      onUserUpdated?.({
        ...user,
        username: details.username,
        discriminator: details.discriminator,
        global_name: details.global_name,
        avatar_url: details.avatar_url,
      });
    },
    [onUserUpdated, user]
  );

  // Track browser online/offline transitions + load any pending offline queue items on boot.
  useEffect(() => {
    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    void listOfflineActions()
      .then(setPendingActions)
      .catch(() => {});
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const refreshOfflineQueue = useCallback(() => {
    void listOfflineActions()
      .then(setPendingActions)
      .catch(() => {});
  }, []);

  const handleFlushOfflineQueue = useCallback(
    async (singleActionId?: number) => {
      if (flushingQueue) return;
      setFlushingQueue(true);
      try {
        const results = await flushOfflineActions(singleActionId ?? null);
        let sentCount = 0;
        for (const r of results) {
          if (r.ok && r.message && r.temp_id) {
            replaceOptimisticMessage(r.temp_id, r.message);
            sentCount += 1;
          } else if (r.ok && r.message) {
            upsertMessage(r.message, false);
            sentCount += 1;
          }
        }
        if (sentCount > 0) {
          showToast(
            `Flushed ${sentCount} queued offline action${
              sentCount === 1 ? "" : "s"
            }`
          );
        }
        refreshOfflineQueue();
      } catch (err) {
        showToast(formatError(err));
      } finally {
        setFlushingQueue(false);
      }
    },
    [
      flushingQueue,
      refreshOfflineQueue,
      replaceOptimisticMessage,
      showToast,
      upsertMessage,
    ]
  );

  const handleCancelQueuedAction = useCallback(
    (actionId: number, channelId: string, tempId: string) => {
      void removeOfflineAction(actionId)
        .then(() => {
          removeMessage(channelId, tempId);
          refreshOfflineQueue();
          showToast("Cancelled queued message");
        })
        .catch(() => {});
    },
    [refreshOfflineQueue, removeMessage, showToast]
  );

  // Auto-flush pending offline actions in FIFO order as soon as connection recovers!
  const isOffline =
    !browserOnline ||
    gatewayState === "reconnecting" ||
    gatewayState === "error";

  useEffect(() => {
    if (
      !isOffline &&
      gatewayState === "connected" &&
      pendingActions.length > 0 &&
      !flushingQueue
    ) {
      void handleFlushOfflineQueue();
    }
  }, [
    isOffline,
    gatewayState,
    pendingActions.length,
    flushingQueue,
    handleFlushOfflineQueue,
  ]);

  // Hydrate persisted SQLite deleted/edited message logs whenever viewing a channel.
  useEffect(() => {
    if (!activeChannelId) return;
    let cancelled = false;
    void getChannelMessageLogs(activeChannelId)
      .then((logs) => {
        if (cancelled) return;
        if (logs.deleted_ids.length > 0) {
          const delSet = new Set(logs.deleted_ids);
          setDeletedMessageIds((prev) => {
            const next = { ...prev };
            for (const id of logs.deleted_ids) next[id] = true;
            return next;
          });
          if (isPluginOn(settingsRef.current, "message_logger")) {
            void getCachedMessages(activeChannelId, true)
              .then((cached) => {
                if (cancelled || !cached) return;
                const deletedRows = cached.filter((m) => delSet.has(m.id));
                if (deletedRows.length === 0) return;
                setMessagesByChannel((prev) => {
                  const curr = prev[activeChannelId] ?? [];
                  const currIds = new Set(curr.map((m) => m.id));
                  const missing = deletedRows.filter((m) => !currIds.has(m.id));
                  if (missing.length === 0) return prev;
                  const merged = [...curr, ...missing].sort((a, b) => {
                    try {
                      const diff = BigInt(a.id) - BigInt(b.id);
                      return diff < 0n ? -1 : diff > 0n ? 1 : 0;
                    } catch {
                      return a.timestamp.localeCompare(b.timestamp);
                    }
                  });
                  return { ...prev, [activeChannelId]: merged };
                });
              })
              .catch(() => {});
          }
        }
        if (Object.keys(logs.edit_history).length > 0) {
          setEditedMessageHistory((prev) => ({ ...prev, ...logs.edit_history }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeChannelId]);

  const handleBookmarkMessage = useCallback(
    (entry: BookmarkEntry) => {
      void upsertBookmark(entry)
        .then(() => showToast("Saved message to Bookmarks (Ctrl+B)"))
        .catch((err) => showToast(formatError(err)));
    },
    [showToast]
  );

  const handleJumpToBookmark = useCallback(
    (entry: BookmarkEntry) => {
      if (entry.guild_id) {
        navigateView(
          {
            kind: "guild",
            guildId: entry.guild_id,
            channelId: entry.channel_id,
          },
          false
        );
      } else {
        navigateView({ kind: "dm", channelId: entry.channel_id }, false);
      }
    },
    [navigateView]
  );

  const handleOpenChannelSplit = useCallback(
    (channelId: string) => {
      const dm = privateChannels.find((d) => d.id === channelId);
      if (dm) {
        setSplitTarget({ kind: "dm", channelId: dm.id });
        showToast(`Opened ${formatDmTitle(dm)} in Split-View`);
        return;
      }
      for (const g of guilds) {
        const ch = g.channels.find((c) => c.id === channelId);
        if (ch) {
          setSplitTarget({ kind: "guild", guildId: g.id, channelId: ch.id });
          showToast(`Opened #${ch.name} in Split-View`);
          return;
        }
      }
    },
    [guilds, privateChannels, showToast]
  );

  const handleToggleSplitView = useCallback(() => {
    if (splitTarget) {
      setSplitTarget(null);
      return;
    }
    // Open the next most recent DM (or current channel) in Split-View immediately!
    const fallbackDm =
      privateChannels.find(
        (d) => !d.is_message_request && d.id !== activeChannelId
      ) ?? privateChannels[0];
    if (fallbackDm) {
      setSplitTarget({ kind: "dm", channelId: fallbackDm.id });
      showToast(
        "Split-View opened — Shift+Click any channel or DM to swap the right pane"
      );
    } else if (view.kind === "guild" && view.channelId) {
      setSplitTarget({
        kind: "guild",
        guildId: view.guildId,
        channelId: view.channelId,
      });
    }
  }, [activeChannelId, privateChannels, showToast, splitTarget, view]);

  function startSplitResize(e: ReactMouseEvent) {
    e.preventDefault();
    const box = splitContainerRef.current?.getBoundingClientRect();
    if (!box) return;
    function onMove(ev: MouseEvent) {
      const next = (ev.clientX - box!.left) / Math.max(1, box!.width);
      setSplitRatio(Math.min(0.72, Math.max(0.28, next)));
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  const inboxItems = useMemo<InboxItem[]>(() => {
    const out: InboxItem[] = [];
    for (const dm of privateChannels) {
      if (dm.is_message_request) continue;
      const rs = readStates[dm.id];
      const mentions = rs?.mention_count ?? 0;
      const unread =
        mentions > 0 ||
        isSnowflakeNewer(dm.last_message_id, rs?.last_message_id);
      if (!unread) continue;
      const cachedList = messagesByChannel[dm.id];
      const lastMsg =
        cachedList && cachedList.length > 0
          ? cachedList[cachedList.length - 1]
          : null;
      const peer = dm.kind === 1 ? dm.recipients[0] : null;
      out.push({
        id: `dm-${dm.id}`,
        channelId: dm.id,
        guildId: null,
        channelLabel: formatDmTitle(dm),
        authorName: lastMsg
          ? displayNameOf(lastMsg.author)
          : peer
            ? displayNameOf(peer)
            : formatDmTitle(dm),
        authorAvatar:
          lastMsg?.author.avatar_url ??
          getDmAvatar(dm) ??
          user.avatar_url,
        content: lastMsg?.content ?? "Unread Direct Message",
        timestamp: lastMsg?.timestamp ?? "",
        mentionCount: mentions,
        messageId: dm.last_message_id ?? lastMsg?.id ?? null,
      });
    }
    for (const g of guilds) {
      if (mutedGuildIds.has(g.id)) continue;
      for (const ch of g.channels) {
        const rs = readStates[ch.id];
        const mentions = rs?.mention_count ?? 0;
        if (mentions <= 0) continue;
        const cachedList = messagesByChannel[ch.id];
        const lastMsg =
          cachedList && cachedList.length > 0
            ? cachedList[cachedList.length - 1]
            : null;
        out.push({
          id: `ch-${ch.id}`,
          channelId: ch.id,
          guildId: g.id,
          channelLabel: `#${ch.name} · ${g.name}`,
          authorName: lastMsg ? displayNameOf(lastMsg.author) : g.name,
          authorAvatar:
            lastMsg?.author.avatar_url ?? g.icon_url ?? user.avatar_url,
          content: lastMsg?.content ?? `${mentions} unread mention(s)`,
          timestamp: lastMsg?.timestamp ?? "",
          mentionCount: mentions,
          messageId: ch.last_message_id ?? lastMsg?.id ?? null,
        });
      }
    }
    return out;
  }, [
    guilds,
    messagesByChannel,
    mutedGuildIds,
    privateChannels,
    readStates,
    user.avatar_url,
  ]);

  const handleOpenChannelContextMenu = useCallback(
    (e: ReactMouseEvent, channel: ChannelSummary) => {
      const x = Math.max(10, Math.min(e.clientX, window.innerWidth - 220));
      const y = Math.max(10, Math.min(e.clientY, window.innerHeight - 200));
      setChannelMenu({ x, y, channel });
    },
    []
  );

  const handleOpenGroupModal = useCallback(() => {
    navigateView({ kind: "friends" }, false);
    setGroupModalOpen(true);
  }, [navigateView]);

  const handleSelectGuild = useCallback(
    async (guildId: string, openInNewTab = false) => {
      const guild = guilds.find((g) => g.id === guildId);
      const firstViewable =
        guild?.channels.find(
          (c) => (c.kind === 0 || c.kind === 5) && c.can_view !== false
        ) ?? guild?.channels.find((c) => c.kind === 0 || c.kind === 5);

      navigateView(
        { kind: "guild", guildId, channelId: firstViewable?.id ?? null },
        openInNewTab
      );

      if (firstViewable && firstViewable.can_view !== false) {
        markChannelRead(firstViewable.id, firstViewable.last_message_id);
      }

      if (
        !fetchedGuildsRef.current.has(guildId) &&
        (!guild || guild.channels.length === 0)
      ) {
        setLoadingGuildId(guildId);
        try {
          const channels = await getGuildChannels(guildId);
          fetchedGuildsRef.current.add(guildId);
          setGuilds((prev) =>
            prev.map((g) => (g.id === guildId ? { ...g, channels } : g))
          );
          const initial = channels.find((c) => c.kind === 0 || c.kind === 5);
          if (initial) {
            setTabs((prev) =>
              prev.map((t) =>
                t.view.kind === "guild" &&
                t.view.guildId === guildId &&
                !t.view.channelId
                  ? {
                      ...t,
                      view: { kind: "guild", guildId, channelId: initial.id },
                    }
                  : t
              )
            );
          }
        } catch (err) {
          setGatewayError(formatError(err));
        } finally {
          setLoadingGuildId((curr) => (curr === guildId ? null : curr));
        }
      }
    },
    [guilds, markChannelRead, navigateView]
  );

  const handleSelectChannel = useCallback(
    (channelId: string, openInNewTab = false) => {
      const dm = privateChannels.find((d) => d.id === channelId);
      if (dm) {
        markChannelRead(dm.id, dm.last_message_id);
        navigateView({ kind: "dm", channelId }, openInNewTab);
        return;
      }

      if (view.kind === "guild") {
        const g = guildsRef.current.find((x) => x.id === view.guildId);
        const ch = g?.channels.find((c) => c.id === channelId);
        if (ch && ch.can_view !== false) {
          markChannelRead(ch.id, ch.last_message_id);
        }
        navigateView(
          { kind: "guild", guildId: view.guildId, channelId },
          openInNewTab
        );
      }
    },
    [markChannelRead, navigateView, privateChannels, view]
  );

  const handleOpenDmChannel = useCallback(
    (dm: DmChannel, openInNewTab = false) => {
      setPrivateChannels((prev) => {
        const filtered = prev.filter((c) => c.id !== dm.id);
        return sortDmsByRecent([dm, ...filtered]);
      });
      navigateView({ kind: "dm", channelId: dm.id }, openInNewTab);
      markChannelRead(dm.id, dm.last_message_id);
    },
    [markChannelRead, navigateView]
  );

  const handleMessageUserById = useCallback(
    async (targetUserId: string) => {
      const existing = privateChannels.find(
        (dm) => dm.kind === 1 && dm.recipients.some((r) => r.id === targetUserId)
      );
      if (existing) {
        handleOpenDmChannel(existing);
        return;
      }
      try {
        showToast("Opening conversation…");
        const dm = await openDm(targetUserId);
        handleOpenDmChannel(dm);
      } catch (err) {
        setGatewayError(formatError(err));
      }
    },
    [privateChannels, handleOpenDmChannel, showToast]
  );

  // --- Pins, Favorites, Notes, Nicknames, Server & User Actions ---

  const handleTogglePinDm = useCallback(
    (channelId: string) => {
      let nowPinned = false;
      updatePrefs((prev) => {
        const exists = prev.pinnedDmIds.includes(channelId);
        nowPinned = !exists;
        return {
          ...prev,
          pinnedDmIds: exists
            ? prev.pinnedDmIds.filter((id) => id !== channelId)
            : [channelId, ...prev.pinnedDmIds],
        };
      });
      showToast(nowPinned ? "Pinned to top" : "Unpinned conversation");
    },
    [updatePrefs, showToast]
  );

  const handleToggleFavoriteGuild = useCallback(
    (guildId: string) => {
      let nowFav = false;
      updatePrefs((prev) => {
        const exists = prev.favoriteGuildIds.includes(guildId);
        nowFav = !exists;
        return {
          ...prev,
          favoriteGuildIds: exists
            ? prev.favoriteGuildIds.filter((id) => id !== guildId)
            : [guildId, ...prev.favoriteGuildIds],
        };
      });
      showToast(nowFav ? "Added server to Favorites" : "Removed from Favorites");
    },
    [updatePrefs, showToast]
  );

  const handleToggleFavoriteDm = useCallback(
    (channelId: string) => {
      let nowFav = false;
      updatePrefs((prev) => {
        const exists = prev.favoriteDmIds.includes(channelId);
        nowFav = !exists;
        return {
          ...prev,
          favoriteDmIds: exists
            ? prev.favoriteDmIds.filter((id) => id !== channelId)
            : [channelId, ...prev.favoriteDmIds],
        };
      });
      showToast(nowFav ? "Added to Favorites" : "Removed from Favorites");
    },
    [updatePrefs, showToast]
  );

  const handleToggleIgnoreUser = useCallback(
    (userId: string) => {
      let nowIgnored = false;
      updatePrefs((prev) => {
        const exists = prev.ignoredUserIds.includes(userId);
        nowIgnored = !exists;
        return {
          ...prev,
          ignoredUserIds: exists
            ? prev.ignoredUserIds.filter((id) => id !== userId)
            : [...prev.ignoredUserIds, userId],
        };
      });
      showToast(nowIgnored ? "User ignored" : "User unignored");
    },
    [updatePrefs, showToast]
  );

  const handleToggleMuteDm = useCallback(
    (channelId: string, muted: boolean) => {
      updatePrefs((prev) => ({
        ...prev,
        mutedDmIds: muted
          ? Array.from(new Set([...prev.mutedDmIds, channelId]))
          : prev.mutedDmIds.filter((id) => id !== channelId),
      }));
      showToast(muted ? "Conversation muted" : "Conversation unmuted");
      void setDmMuted(channelId, muted).catch(() => {});
    },
    [updatePrefs, showToast]
  );

  const handleToggleShowHidden = useCallback(() => {
    setShowHiddenChannels((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_HIDDEN_KEY, next ? "1" : "0");
      } catch {
        // ignore
      }
      showToast(
        next ? "Showing hidden channels" : "Hiding restricted channels"
      );
      return next;
    });
  }, [showToast]);

  const handleSaveNote = useCallback(
    (userId: string, note: string) => {
      setNotes((prev) => ({ ...prev, [userId]: note }));
      void setUserNote(userId, note)
        .then(() => showToast("Note saved."))
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  const handleCloseDm = useCallback(
    (channelId: string) => {
      setPrivateChannels((prev) => prev.filter((d) => d.id !== channelId));
      setTabs((prev) =>
        prev.map((t) =>
          t.view.kind === "dm" && t.view.channelId === channelId
            ? { ...t, view: { kind: "friends" } }
            : t
        )
      );
      void closeDmChannel(channelId).catch((err) =>
        setGatewayError(formatError(err))
      );
    },
    []
  );

  const handleBlockUser = useCallback(
    (targetUserId: string) => {
      void blockUser(targetUserId)
        .then(() => showToast("User blocked."))
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  const handleInviteToGuild = useCallback(
    (guildId: string) => {
      const guild = guildsRef.current.find((g) => g.id === guildId);
      const ch = guild?.channels.find(
        (c) => (c.kind === 0 || c.kind === 5) && c.can_view !== false
      );
      if (!ch) {
        setGatewayError("No viewable channel available to create an invite.");
        return;
      }
      void createChannelInvite(ch.id)
        .then((url) => {
          void navigator.clipboard?.writeText(url);
          showToast(`Invite copied: ${url}`);
        })
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  const handleInviteUserToGuild = useCallback(
    (targetUserId: string, guildId: string) => {
      const guild = guildsRef.current.find((g) => g.id === guildId);
      const ch = guild?.channels.find(
        (c) => (c.kind === 0 || c.kind === 5) && c.can_view !== false
      );
      if (!ch) {
        setGatewayError("Could not create an invite for this server.");
        return;
      }
      void (async () => {
        try {
          const url = await createChannelInvite(ch.id);
          const dm = await openDm(targetUserId);
          await sendMessage(dm.id, url);
          showToast(`Sent invite to ${guild?.name ?? "server"}!`);
        } catch (err) {
          setGatewayError(formatError(err));
        }
      })();
    },
    [showToast]
  );

  const handleUpdateGuildSettings = useCallback(
    (params: {
      guildId: string;
      muted?: boolean;
      muteSeconds?: number | null;
      messageNotifications?: number;
      hideMutedChannels?: boolean;
    }) => {
      if (typeof params.muted === "boolean") {
        setMutedGuildIds((prev) => {
          const next = new Set(prev);
          if (params.muted) next.add(params.guildId);
          else next.delete(params.guildId);
          return next;
        });
      }
      setGuildSettings((prev) => {
        const curr = prev[params.guildId] ?? {
          guild_id: params.guildId,
          muted: false,
          message_notifications: 1,
          hide_muted_channels: false,
        };
        return {
          ...prev,
          [params.guildId]: {
            ...curr,
            muted: params.muted ?? curr.muted,
            message_notifications:
              params.messageNotifications ?? curr.message_notifications,
            hide_muted_channels:
              params.hideMutedChannels ?? curr.hide_muted_channels,
          },
        };
      });
      void updateGuildSettings(params)
        .then(() => {
          if (typeof params.muted === "boolean") {
            showToast(params.muted ? "Server muted" : "Server unmuted");
          } else if (typeof params.messageNotifications === "number") {
            const labels = ["All Messages", "Only @mentions", "Nothing"];
            showToast(
              `Notifications: ${labels[params.messageNotifications] ?? "Updated"}`
            );
          } else if (typeof params.hideMutedChannels === "boolean") {
            showToast(
              params.hideMutedChannels
                ? "Hiding muted channels"
                : "Showing muted channels"
            );
          }
        })
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  const handleEditServerNickname = useCallback(
    async (guildId: string, nick: string | null) => {
      await updateGuildNickname(guildId, nick);
      showToast(nick ? `Server nickname set to "${nick}".` : "Server nickname reset.");
    },
    [showToast]
  );

  const handleLeaveGuild = useCallback(
    async (guildId: string) => {
      await leaveGuild(guildId);
      setGuilds((prev) => prev.filter((g) => g.id !== guildId));
      setTabs((prev) =>
        prev.map((t) =>
          t.view.kind === "guild" && t.view.guildId === guildId
            ? { ...t, view: { kind: "friends" } }
            : t
        )
      );
      showToast("Left server.");
    },
    [showToast]
  );

  const handleUpdateFolders = useCallback((folders: GuildFolder[]) => {
    setGuildFolders(folders);
    void saveGuildFolders(folders).catch((err) =>
      setGatewayError(formatError(err))
    );
  }, []);

  const handleMarkGuildRead = useCallback(
    (guildId: string) => {
      const guild = guildsRef.current.find((g) => g.id === guildId);
      if (!guild) return;
      for (const ch of guild.channels) {
        if (
          (ch.kind === 0 || ch.kind === 5) &&
          ch.can_view !== false &&
          ch.last_message_id
        ) {
          markChannelRead(ch.id, ch.last_message_id);
        }
      }
      showToast(`Marked ${guild.name} as read`);
    },
    [markChannelRead, showToast]
  );

  const handleMarkFolderRead = useCallback(
    (guildIds: string[], folderName: string | null) => {
      const idSet = new Set(guildIds);
      for (const guild of guildsRef.current) {
        if (!idSet.has(guild.id)) continue;
        for (const ch of guild.channels) {
          if (
            (ch.kind === 0 || ch.kind === 5) &&
            ch.can_view !== false &&
            ch.last_message_id
          ) {
            markChannelRead(ch.id, ch.last_message_id);
          }
        }
      }
      showToast(
        folderName
          ? `Marked folder “${folderName}” as read`
          : `Marked ${guildIds.length} servers as read`
      );
    },
    [markChannelRead, showToast]
  );

  const handleMuteFolder = useCallback(
    (
      guildIds: string[],
      muted: boolean,
      muteSeconds: number | null = null,
      folderName: string | null = null
    ) => {
      if (guildIds.length === 0) return;
      setMutedGuildIds((prev) => {
        const next = new Set(prev);
        for (const gid of guildIds) {
          if (muted) next.add(gid);
          else next.delete(gid);
        }
        return next;
      });
      setGuildSettings((prev) => {
        const next = { ...prev };
        for (const gid of guildIds) {
          const curr = next[gid] ?? {
            guild_id: gid,
            muted: false,
            message_notifications: 1,
            hide_muted_channels: false,
          };
          next[gid] = { ...curr, muted };
        }
        return next;
      });

      const label = folderName
        ? `“${folderName}” (${guildIds.length} servers)`
        : `${guildIds.length} servers`;
      showToast(muted ? `Muted ${label}` : `Unmuted ${label}`);

      void (async () => {
        for (const gid of guildIds) {
          try {
            await updateGuildSettings({
              guildId: gid,
              muted,
              muteSeconds,
            });
          } catch {
            // Keep applying across remaining servers in folder.
          }
        }
      })();
    },
    [showToast]
  );

  const handleAddFriendByUsername = useCallback(
    (username: string) => {
      void sendFriendRequest(username)
        .then(() => showToast(`Friend request sent to ${username}`))
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  const handleRemoveFriendById = useCallback(
    (targetUserId: string) => {
      void removeRelationship(targetUserId)
        .then(() => showToast("Removed friend"))
        .catch((err) => setGatewayError(formatError(err)));
    },
    [showToast]
  );

  // --- Account Switcher ---

  const handleSwitchAccount = useCallback(
    async (accountId: string) => {
      if (switchingAccountId) return;
      setSwitchingAccountId(accountId);
      try {
        const nextUser = await switchAccount(accountId);
        onAccountSwitched(nextUser);
      } catch (err) {
        setGatewayError(formatError(err));
        setSwitchingAccountId(null);
      }
    },
    [switchingAccountId, onAccountSwitched]
  );

  const handleAddAccount = useCallback(() => {
    void startAddAccountLogin().catch((err) =>
      setGatewayError(formatError(err))
    );
  }, []);

  const handleAddAccountToken = useCallback(
    async (token: string) => {
      const nextUser = await loginWithToken(token);
      onAccountSwitched(nextUser);
    },
    [onAccountSwitched]
  );

  const handleRemoveSavedAccount = useCallback((accountId: string) => {
    void removeSavedAccount(accountId)
      .then(setSavedAccounts)
      .catch((err) => setGatewayError(formatError(err)));
  }, []);

  // --- Profile & User Context Menu ---

  const handleOpenUserProfile = useCallback(
    (targetUser: UserSummary, guildId: string | null) => {
      setUserMenu(null);
      setProfileTarget({ user: targetUser, guildId });
    },
    []
  );

  const handleOpenUserMenu = useCallback(
    (
      e: ReactMouseEvent,
      targetUser: UserSummary,
      guildId: string | null,
      canMention: boolean
    ) => {
      e.preventDefault();
      e.stopPropagation();
      setUserMenu({
        x: e.clientX,
        y: e.clientY,
        user: targetUser,
        channelId: activeChannelIdRef.current,
        guildId,
        canMention,
      });
    },
    []
  );

  const handleOpenDmContextMenu = useCallback(
    (e: ReactMouseEvent, dm: DmChannel) => {
      e.preventDefault();
      e.stopPropagation();
      const peer = dm.kind === 1 ? dm.recipients[0] ?? null : null;
      setUserMenu({
        x: e.clientX,
        y: e.clientY,
        user: peer,
        dmChannelId: dm.id,
        dmTitle: formatDmTitle(dm),
        isGroupDm: dm.kind === 3,
        channelId: dm.id,
        guildId: null,
        canMention: false,
      });
    },
    []
  );

  const handleMentionFromMenu = useCallback((targetUser: UserSummary) => {
    const chId = activeChannelIdRef.current;
    if (!chId) return;
    setDraftsByChannel((prev) => {
      const curr = prev[chId] ?? "";
      const sep = curr.length > 0 && !curr.endsWith(" ") ? " " : "";
      return { ...prev, [chId]: `${curr}${sep}<@${targetUser.id}> ` };
    });
  }, []);

  const handleLogout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    try {
      await stopGateway();
      await logout();
      onLogout();
    } catch (err) {
      setGatewayError(formatError(err));
      setIsLoggingOut(false);
    }
  }, [isLoggingOut, onLogout]);

  const handleSelectGuildSync = useCallback(
    (id: string, openInNewTab = false) => {
      void handleSelectGuild(id, openInNewTab);
    },
    [handleSelectGuild]
  );

  const handleLogoutSync = useCallback(() => {
    void handleLogout();
  }, [handleLogout]);

  // --- v0.4.0: Voice Channel, DM Call, Camera/Screenshare & User Volume Handlers ---

  const handleJoinVoiceChannel = useCallback(
    (guildId: string | null, channelId: string, channelName: string) => {
      void joinVoiceChannel({
        guildId,
        channelId,
        channelName,
        selfMute: voiceDiag?.self_mute ?? false,
        selfDeaf: voiceDiag?.self_deaf ?? false,
      })
        .then((diag) => {
          setVoiceDiag(diag);
          setMiniPillDismissed(false);
          setShowCallStage(true);
          if (!guildId) {
            void ringDmCall(channelId).catch(() => {});
          }
          showToast(`Joined ${channelName}`);
        })
        .catch((err) => showToast(formatError(err)));
    },
    [voiceDiag?.self_mute, voiceDiag?.self_deaf, showToast]
  );

  const handleDisconnectVoice = useCallback(() => {
    stopAllLocalMediaTiles();
    void leaveVoiceChannel()
      .then((diag) => {
        setVoiceDiag(diag);
        setShowCallStage(false);
        setSoundboardOpen(false);
        showToast("Disconnected from voice");
      })
      .catch(() => {});
  }, [stopAllLocalMediaTiles, showToast]);

  const handleToggleVoiceMute = useCallback(() => {
    const nextMute = !(voiceDiag?.self_mute ?? false);
    void setVoiceSelfFlags({ selfMute: nextMute })
      .then(setVoiceDiag)
      .catch(() => {});
  }, [voiceDiag?.self_mute]);

  const handleToggleVoiceDeafen = useCallback(() => {
    const nextDeaf = !(voiceDiag?.self_deaf ?? false);
    void setVoiceSelfFlags({ selfDeaf: nextDeaf })
      .then(setVoiceDiag)
      .catch(() => {});
  }, [voiceDiag?.self_deaf]);

  const handleStopLocalTile = useCallback((streamId: string) => {
    setLocalTiles((prev) => {
      const target = prev.find((t) => t.streamId === streamId);
      if (target) {
        console.info(`[discclient::media] stopping local stream=${streamId}`);
        target.stream?.getTracks().forEach((tr) => tr.stop());
        if (target.nativeCapture) {
          void stopNativeScreenCapture(streamId).catch(() => {});
        } else {
          void removeMediaStream(streamId).catch(() => {});
        }
      }
      return prev.filter((t) => t.streamId !== streamId);
    });
    setPoppedOutStreamIds((prev) => {
      if (!prev[streamId]) return prev;
      const next = { ...prev };
      delete next[streamId];
      return next;
    });
  }, []);

  const handleToggleCamera = useCallback(async () => {
    setMediaError(null);
    const existing = localTilesRef.current.find((t) => t.kind === "camera");
    if (existing) {
      handleStopLocalTile(existing.streamId);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaError("Camera access is not available in this WebView.");
      return;
    }
    try {
      const camDev = settingsRef.current.voiceVideo.cameraDevice;
      const constraints: MediaTrackConstraints =
        camDev && camDev !== "default"
          ? {
              deviceId: { exact: camDev },
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            }
          : {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              frameRate: { ideal: 30 },
            };
      const stream = await navigator.mediaDevices.getUserMedia({
        video: constraints,
        audio: false,
      });
      const streamId = `cam-${user.id}`;
      const track = stream.getVideoTracks()[0];
      const trackSettings = track?.getSettings();
      const resLabel = trackSettings?.height ? `${trackSettings.height}p` : "720p";
      const fpsVal = Math.round(trackSettings?.frameRate ?? 30);

      console.info(
        `[discclient::media] camera started label="${track?.label ?? "Camera"}" dims=${trackSettings?.width ?? "?"}x${trackSettings?.height ?? "?"} fps=${fpsVal}`
      );
      track?.addEventListener("ended", () => handleStopLocalTile(streamId));

      const tile: LocalMediaTile = {
        streamId,
        ownerUserId: user.id,
        ownerName: displayNameOf(user),
        title: track?.label || "Camera",
        kind: "camera",
        stream,
        resolution: resLabel,
        fps: fpsVal,
        bitrateKbps: 1800,
        codec: "VP8",
        hasAudio: false,
      };
      setLocalTiles((prev) => [...prev.filter((t) => t.kind !== "camera"), tile]);

      const desc: StreamDescriptor = {
        stream_id: streamId,
        owner_user_id: user.id,
        owner_name: tile.ownerName,
        title: tile.title,
        kind: "camera",
        resolution: resLabel,
        fps: fpsVal,
        bitrate_kbps: 1800,
        codec: "VP8",
        has_audio: false,
        popped_out: false,
      };
      void registerMediaStream(desc).catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not start camera.";
      console.error("[discclient::media] camera error:", err);
      setMediaError(msg);
      showToast(msg);
    }
  }, [handleStopLocalTile, showToast, user]);

  const handleStartScreenshare = useCallback(
    async (opts: ScreenshareStartOptions) => {
      if (screenshareStartingRef.current) return;
      screenshareStartingRef.current = true;
      setMediaError(null);

      try {
        const streamId = `screen-${user.id}`;
        // Built-in interactive Drawing Board (Whiteboard)
        if (opts.backend === "whiteboard") {
          const boardStreamId = `whiteboard-${user.id}`;
          const tile: LocalMediaTile = {
            streamId: boardStreamId,
            ownerUserId: user.id,
            ownerName: displayNameOf(user),
            title: "Drawing Board",
            kind: "screen",
            stream: null,
            nativeCapture: false,
            whiteboard: true,
            resolution: "1280×720",
            fps: 60,
            bitrateKbps: 2200,
            codec: "Canvas",
            hasAudio: false,
          };
          setLocalTiles((prev) => [
            ...prev.filter((t) => t.kind !== "screen"),
            tile,
          ]);
          void registerMediaStream({
            stream_id: boardStreamId,
            owner_user_id: user.id,
            owner_name: tile.ownerName,
            title: tile.title,
            kind: "screen",
            resolution: tile.resolution,
            fps: tile.fps,
            bitrate_kbps: tile.bitrateKbps,
            codec: tile.codec,
            has_audio: false,
            popped_out: false,
          }).catch(() => {});
          showToast("Drawing Board opened — draw right inside the call stage");
          return;
        }

        // Native Rust screen capture (Wayland `grim`/`slurp` on Linux — bypasses WebKitGTK getDisplayMedia block!)
        if (opts.backend === "wayland-grim") {
          const desc = await startNativeScreenCapture({
            streamId,
            ownerUserId: user.id,
            ownerName: displayNameOf(user),
            sourceId: opts.sourceId,
            resolution: opts.resolution,
            fps: opts.fps,
          });
          const tile: LocalMediaTile = {
            streamId: desc.stream_id,
            ownerUserId: desc.owner_user_id,
            ownerName: desc.owner_name,
            title: desc.title,
            kind: "screen",
            stream: null,
            nativeCapture: true,
            resolution: desc.resolution,
            fps: desc.fps,
            bitrateKbps: desc.bitrate_kbps,
            codec: desc.codec,
            hasAudio: desc.has_audio,
          };
          setLocalTiles((prev) => [
            ...prev.filter((t) => t.kind !== "screen"),
            tile,
          ]);
          showToast(`Screensharing ${desc.title}`);
          return;
        }

        if (!navigator.mediaDevices?.getDisplayMedia) {
          throw new Error(
            "Screen capture is unavailable in this WebView build. On Linux Wayland, install `grim` (and `slurp`) for native capture."
          );
        }

        const videoOpts: MediaTrackConstraints = {
          frameRate: { ideal: opts.fps, max: opts.fps },
        };
        if (opts.resolution === "720p") {
          videoOpts.width = { ideal: 1280 };
          videoOpts.height = { ideal: 720 };
        } else if (opts.resolution === "1080p") {
          videoOpts.width = { ideal: 1920 };
          videoOpts.height = { ideal: 1080 };
        }

        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: videoOpts,
          audio: opts.shareAudio,
        });
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState !== "live") {
          stream.getTracks().forEach((tr) => tr.stop());
          throw new Error("Capture source did not provide a live video track.");
        }

        const trackSettings = track.getSettings();
        const label = track.label || "Screen Share";
        const resLabel = trackSettings.height
          ? `${trackSettings.height}p`
          : opts.resolution;
        const actualFps = Math.round(trackSettings.frameRate ?? opts.fps);
        const hasAudio = stream.getAudioTracks().length > 0;

        track.addEventListener("ended", () => handleStopLocalTile(streamId));

        const tile: LocalMediaTile = {
          streamId,
          ownerUserId: user.id,
          ownerName: displayNameOf(user),
          title: label,
          kind: "screen",
          stream,
          nativeCapture: false,
          resolution: resLabel,
          fps: actualFps,
          bitrateKbps: opts.resolution === "720p" ? 2500 : 4800,
          codec: "VP9",
          hasAudio,
        };
        setLocalTiles((prev) => [
          ...prev.filter((t) => t.kind !== "screen"),
          tile,
        ]);

        void registerMediaStream({
          stream_id: streamId,
          owner_user_id: user.id,
          owner_name: tile.ownerName,
          title: tile.title,
          kind: "screen",
          resolution: resLabel,
          fps: actualFps,
          bitrate_kbps: tile.bitrateKbps,
          codec: "VP9",
          has_audio: hasAudio,
          popped_out: false,
        }).catch(() => {});
        showToast(`Screensharing ${label}`);
      } catch (err) {
        const msg = formatError(err);
        if (msg.toLowerCase().includes("cancelled")) {
          return;
        }
        console.error("[discclient::media] screenshare error:", err);
        setMediaError(msg);
        showToast(msg);
      } finally {
        screenshareStartingRef.current = false;
      }
    },
    [handleStopLocalTile, showToast, user]
  );

  const handlePopoutStream = useCallback(
    (tile: { streamId: string; title: string; ownerName: string }) => {
      void openStreamPopout({
        streamId: tile.streamId,
        title: tile.title,
        ownerName: tile.ownerName,
      })
        .then(() => {
          setPoppedOutStreamIds((prev) => ({ ...prev, [tile.streamId]: true }));
        })
        .catch((err) => {
          const msg = formatError(err);
          setMediaError(msg);
          showToast(msg);
        });
    },
    [showToast]
  );

  const handleUpdateVoiceUserVolume = useCallback(
    (targetUserId: string, pref: UserVolumePref) => {
      setSettings((prev) => ({
        ...prev,
        voiceVideo: {
          ...prev.voiceVideo,
          userVolumes: {
            ...prev.voiceVideo.userVolumes,
            [targetUserId]: pref,
          },
        },
      }));
    },
    []
  );

  const guildChannelsByGuildId = useMemo(() => {
    const out: Record<string, ChannelSummary[]> = {};
    for (const g of guilds) {
      out[g.id] = g.channels;
    }
    return out;
  }, [guilds]);

  const handleQuickSwitcherSelect = useCallback(
    (entry: SwitcherEntry, shiftNewTab: boolean) => {
      const openNew = Boolean(quickOpen?.openInNewTab || shiftNewTab);
      if (entry.kind === "dm") {
        handleOpenDmChannel(entry.dm, openNew);
      } else if (entry.kind === "guild") {
        void handleSelectGuild(entry.guild.id, openNew);
      } else {
        navigateView(
          {
            kind: "guild",
            guildId: entry.guild.id,
            channelId: entry.channel.id,
          },
          openNew
        );
      }
      setQuickOpen(null);
    },
    [quickOpen, handleOpenDmChannel, handleSelectGuild, navigateView]
  );

  // --- Browser Tab Rendering Helpers ---

  function describeTab(tab: WorkspaceTab): {
    label: string;
    iconUrl: string | null;
    iconKind: "friends" | "requests" | "favorites" | "nitro" | "dm" | "channel";
    unread: boolean;
    mentions: number;
  } {
    const v = tab.view;
    if (v.kind === "friends") {
      return {
        label: "Friends",
        iconUrl: null,
        iconKind: "friends",
        unread: false,
        mentions: pendingIncomingCount,
      };
    }
    if (v.kind === "requests") {
      return {
        label: "Requests",
        iconUrl: null,
        iconKind: "requests",
        unread: false,
        mentions: messageRequests.length,
      };
    }
    if (v.kind === "favorites") {
      return {
        label: "Favorites",
        iconUrl: null,
        iconKind: "favorites",
        unread: false,
        mentions: 0,
      };
    }
    if (v.kind === "nitro") {
      return {
        label: "Nitro",
        iconUrl: null,
        iconKind: "nitro",
        unread: false,
        mentions: 0,
      };
    }
    if (v.kind === "dm") {
      const dm = privateChannels.find((d) => d.id === v.channelId);
      const rs = readStates[v.channelId];
      const peer = dm?.kind === 1 ? dm.recipients[0] : null;
      const customNick = peer ? prefs.friendNicknames[peer.id] : undefined;
      return {
        label: customNick || (dm ? formatDmTitle(dm) : "DM"),
        iconUrl: dm ? getDmAvatar(dm) : null,
        iconKind: "dm",
        unread:
          tab.id !== activeTabId &&
          isSnowflakeNewer(dm?.last_message_id, rs?.last_message_id),
        mentions: tab.id !== activeTabId ? rs?.mention_count ?? 0 : 0,
      };
    }
    const g = guilds.find((x) => x.id === v.guildId);
    const ch = v.channelId
      ? g?.channels.find((c) => c.id === v.channelId)
      : null;
    const rs = ch ? readStates[ch.id] : undefined;
    return {
      label: ch ? `#${ch.name}` : g?.name ?? "Server",
      iconUrl: g?.icon_url ?? null,
      iconKind: "channel",
      unread:
        tab.id !== activeTabId &&
        Boolean(ch) &&
        isSnowflakeNewer(ch?.last_message_id, rs?.last_message_id),
      mentions: tab.id !== activeTabId ? rs?.mention_count ?? 0 : 0,
    };
  }

  function handleTabDrop(e: DragEvent, targetTabId: string) {
    e.preventDefault();
    if (!draggingTabId || draggingTabId === targetTabId) return;
    setTabs((prev) => {
      const from = prev.findIndex((t) => t.id === draggingTabId);
      const to = prev.findIndex((t) => t.id === targetTabId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDraggingTabId(null);
  }

  const activeDm =
    view.kind === "dm"
      ? privateChannels.find((dm) => dm.id === view.channelId) ?? null
      : null;

  const activeGuildChannel =
    view.kind === "guild" && selectedGuild && view.channelId
      ? selectedGuild.channels.find((c) => c.id === view.channelId) ?? null
      : null;

  const isInitialLoading =
    gatewayState === "connecting" &&
    guilds.length === 0 &&
    privateChannels.length === 0;

  const favoritesCount =
    prefs.favoriteGuildIds.length + prefs.favoriteDmIds.length;

  const localThemesOn = isPluginOn(settings, "local_profile_themes");
  const browserTabsOn = isPluginOn(settings, "browser_tabs");
  const favoritesPluginOn = isPluginOn(settings, "favorites_hub");
  const showCopyId =
    settings.advanced.developerMode || isPluginOn(settings, "quick_id_copy");

  const activeDmCustomTitle = activeDm
    ? (() => {
        if (activeDm.kind === 1 && activeDm.recipients[0]) {
          const eff = resolveEffectiveUser(
            activeDm.recipients[0],
            profileOverrides,
            localThemesOn
          );
          if (eff.override?.displayName) return eff.displayName;
          if (prefs.friendNicknames[activeDm.recipients[0].id]) {
            return prefs.friendNicknames[activeDm.recipients[0].id];
          }
        }
        return formatDmTitle(activeDm);
      })()
    : "";

  const wallpaper = settings.theme.wallpaper;
  const hasWallpaper = Boolean(
    wallpaper.url.trim() || wallpaper.gradient.trim()
  );

  const shellClass = [
    "app-shell",
    animateEntrance ? "shell-inflate" : "",
    settings.layout.serverRailSide === "right" ? "app-shell-rail-right" : "",
    hasWallpaper ? "app-shell-has-wallpaper" : "",
    visualEditMode ? "app-shell-visual-edit" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={shellClass}>
      {hasWallpaper && (
        <div
          className="app-wallpaper"
          aria-hidden="true"
          style={{
            backgroundImage: wallpaper.url.trim()
              ? `url(${wallpaper.url.trim()})`
              : wallpaper.gradient.trim(),
            opacity: wallpaper.opacity,
            filter: `blur(${wallpaper.blur}px) brightness(${wallpaper.brightness})`,
          }}
        />
      )}

      {settings.declutter.showServerList && (
        <ServerRail
          guilds={guilds}
          guildFolders={guildFolders}
          selectedGuildId={selectedGuildId}
          showingFavorites={view.kind === "favorites"}
          favoritesCount={favoritesCount}
          favoriteGuildIds={favoriteGuildIds}
          pendingCount={pendingIncomingCount + dmMentionCount}
          loading={isInitialLoading}
          mutedGuildIds={mutedGuildIds}
          guildSettings={guildSettings}
          showAllChannels={showHiddenChannels}
          showFavoritesTab={favoritesPluginOn}
          showBrowserTabs={browserTabsOn}
          showCopyId={showCopyId}
          unreadByGuild={unreadByGuild}
          activeVoiceGuildId={
            voiceDiag && voiceDiag.state !== "disconnected"
              ? voiceDiag.guild_id
              : null
          }
          voiceActiveGuildIds={
            new Set(
              voiceStates
                .map((vs) => vs.guild_id)
                .filter((gid): gid is string => Boolean(gid))
            )
          }
          onSelectHome={handleSelectHome}
          onSelectFavorites={handleSelectFavorites}
          onSelectGuild={handleSelectGuildSync}
          onToggleFavoriteGuild={handleToggleFavoriteGuild}
          onUpdateGuildSettings={handleUpdateGuildSettings}
          onToggleShowAllChannels={handleToggleShowHidden}
          onInviteToGuild={handleInviteToGuild}
          onEditServerNickname={handleEditServerNickname}
          onLeaveGuild={handleLeaveGuild}
          onUpdateFolders={handleUpdateFolders}
          onMarkGuildRead={handleMarkGuildRead}
          onMarkFolderRead={handleMarkFolderRead}
          onMuteFolder={handleMuteFolder}
          onOpenCreateServer={() => setCreateServerModal({ tab: "create" })}
          onOpenServerSettings={(gid) => setServerSettingsGuildId(gid)}
          onNotify={showToast}
        />
      )}

      {settings.declutter.showChannelList && (
        <Sidebar
          currentUser={user}
          settings={settings}
          profileOverrides={profileOverrides}
          ownStatus={ownStatus}
          ownCustomStatus={ownCustomStatus}
          selectedGuild={selectedGuild}
          showingFavorites={view.kind === "favorites"}
          showingRequests={view.kind === "requests"}
          showingNitro={view.kind === "nitro"}
          guilds={guilds}
          favoriteGuildIds={favoriteGuildIds}
          favoriteDmIds={favoriteDmIds}
          pinnedDmIds={prefs.pinnedDmIds}
          friendNicknames={prefs.friendNicknames}
          channelsLoading={
            selectedGuildId !== null && loadingGuildId === selectedGuildId
          }
          isInitialLoading={isInitialLoading}
          showHiddenChannels={showHiddenChannels}
          privateChannels={privateChannels}
          messageRequestCount={messageRequests.length}
          presences={presences}
          readStates={readStates}
          mutedGuildIds={mutedGuildIds}
          activeChannelId={activeChannelId}
          showingFriends={view.kind === "friends"}
          pendingCount={pendingIncomingCount}
          gatewayState={gatewayState}
          isLoggingOut={isLoggingOut}
          savedAccounts={savedAccounts}
          switchingAccountId={switchingAccountId}
          onSelectFriends={handleSelectHome}
          onSelectRequests={handleSelectRequests}
          onSelectNitro={handleSelectNitro}
          onOpenSettings={() => setSettingsTab("account")}
          onQuickStatusChange={handleQuickStatusChange}
          onOpenQuickSwitcher={() => setQuickOpen({ openInNewTab: false })}
          onSelectChannel={handleSelectChannel}
          onOpenChannelSplit={handleOpenChannelSplit}
          onSelectGuild={handleSelectGuildSync}
          onToggleShowHidden={handleToggleShowHidden}
          onToggleFavoriteGuild={handleToggleFavoriteGuild}
          onToggleFavoriteDm={handleToggleFavoriteDm}
          onOpenGroupModal={handleOpenGroupModal}
          onLogout={handleLogoutSync}
          onSwitchAccount={(id) => void handleSwitchAccount(id)}
          onAddAccount={handleAddAccount}
          onAddAccountToken={handleAddAccountToken}
          onRemoveSavedAccount={handleRemoveSavedAccount}
          onOpenUserProfile={handleOpenUserProfile}
          onOpenDmContextMenu={handleOpenDmContextMenu}
          onOpenChannelContextMenu={handleOpenChannelContextMenu}
          voiceDiag={voiceDiag}
          voiceStates={voiceStates}
          speakingUsers={speakingUsers}
          showingCallStage={showCallStage}
          onJoinVoiceChannel={handleJoinVoiceChannel}
          onOpenCallStage={() => setShowCallStage((prev) => !prev)}
          onToggleVoiceMute={handleToggleVoiceMute}
          onToggleVoiceDeafen={handleToggleVoiceDeafen}
          onToggleCamera={() => void handleToggleCamera()}
          onToggleSoundboard={() => setSoundboardOpen((prev) => !prev)}
          onDisconnectVoice={handleDisconnectVoice}
          onUpdateVoiceUserVolume={handleUpdateVoiceUserVolume}
        />
      )}

      <div className="content-column">
        {/* Browser-style Workspace Tab Bar */}
        {browserTabsOn && (
          <div
            className="browser-tabbar"
            data-edit-zone="tabbar"
            role="tablist"
            aria-label="Open tabs"
          >
            <div className="browser-tabs-scroll">
              {tabs.map((tab) => {
                const meta = describeTab(tab);
                const isActive = tab.id === activeTabId;
                return (
                  <div
                    key={tab.id}
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={0}
                    draggable
                    onDragStart={() => setDraggingTabId(tab.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleTabDrop(e, tab.id)}
                    onDragEnd={() => setDraggingTabId(null)}
                    className={
                      isActive
                        ? "browser-tab browser-tab-active"
                        : "browser-tab"
                    }
                    onClick={() => {
                      setShowCallStage(false);
                      setActiveTabId(tab.id);
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1 && tabs.length > 1) {
                        e.preventDefault();
                        closeTab(tab.id);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setShowCallStage(false);
                        setActiveTabId(tab.id);
                      }
                    }}
                    title={meta.label}
                  >
                    {meta.iconUrl ? (
                      <img
                        className="browser-tab-icon"
                        src={meta.iconUrl}
                        alt=""
                      />
                    ) : (
                      <span className="browser-tab-glyph" aria-hidden="true">
                        {meta.iconKind === "friends" ? (
                          <IconUsers size={13} />
                        ) : meta.iconKind === "requests" ? (
                          <IconMail size={13} />
                        ) : meta.iconKind === "favorites" ? (
                          <IconStar size={13} filled />
                        ) : meta.iconKind === "nitro" ? (
                          <IconNitro size={13} />
                        ) : meta.iconKind === "channel" ? (
                          <IconHash size={13} />
                        ) : (
                          "@"
                        )}
                      </span>
                    )}
                    <span className="browser-tab-title">{meta.label}</span>
                    {meta.mentions > 0 ? (
                      <span className="browser-tab-badge">
                        {meta.mentions > 99 ? "99+" : meta.mentions}
                      </span>
                    ) : meta.unread ? (
                      <span className="browser-tab-dot" aria-hidden="true" />
                    ) : null}
                    {tabs.length > 1 && (
                      <button
                        type="button"
                        className="browser-tab-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tab.id);
                        }}
                        aria-label={`Close ${meta.label} tab`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="browser-tab-new"
              onClick={() => setQuickOpen({ openInNewTab: true })}
              title="New Tab (Ctrl+T)"
              aria-label="Open new tab"
            >
              +
            </button>
            <button
              type="button"
              className="browser-tab-new"
              onClick={() => setBookmarksOpen((p) => !p)}
              title="Bookmarks Drawer (Ctrl+B)"
              aria-label="Open Bookmarks"
            >
              <IconBookmark size={13} />
            </button>
            <button
              type="button"
              className="browser-tab-new"
              onClick={() => setInboxOpen((p) => !p)}
              title={`Fast Inbox (Ctrl+I)${inboxItems.length > 0 ? ` — ${inboxItems.length} unread` : ""}`}
              aria-label="Open Fast Inbox"
            >
              <IconInbox size={13} />
            </button>
            <button
              type="button"
              className={
                visualEditMode
                  ? "browser-tab-new browser-tab-edit-active"
                  : "browser-tab-new"
              }
              onClick={() => {
                setSettingsTab(null);
                setVisualEditMode((prev) => !prev);
              }}
              title="Toggle Live Visual Edit Mode (Ctrl+Shift+E)"
              aria-label="Toggle Live Visual Edit Mode"
            >
              <IconEdit size={13} />
            </button>
          </div>
        )}

        {(isOffline || pendingActions.length > 0) && (
          <div className="offline-status-bar" role="status">
            <span className="offline-bar-left">
              <IconWifiOff size={14} />
              <span>
                {isOffline
                  ? isPluginOn(settings, "offline_action_queue")
                    ? "Offline — outgoing messages will queue automatically and send on reconnect."
                    : "Offline — waiting for Discord Gateway to reconnect…"
                  : `${pendingActions.length} queued offline action${
                      pendingActions.length === 1 ? "" : "s"
                    } ready to send`}
              </span>
            </span>
            {pendingActions.length > 0 && !isOffline && (
              <button
                type="button"
                className="btn-subtle btn-compact"
                disabled={flushingQueue}
                onClick={() => void handleFlushOfflineQueue()}
              >
                {flushingQueue ? "Sending…" : "Send Queued Now"}
              </button>
            )}
          </div>
        )}

        {gatewayError && (
          <div className="gateway-banner" role="status">
            <span>{gatewayError}</span>
            <button
              type="button"
              className="discreet-link"
              onClick={() => setGatewayError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {showCallStage && voiceDiag && voiceDiag.state !== "disconnected" ? (
          <CallStage
            currentUser={user}
            channelName={voiceDiag.channel_name || "Voice Channel"}
            voiceDiag={voiceDiag}
            participants={voiceStates.filter(
              (vs) => vs.channel_id === voiceDiag.channel_id
            )}
            speakingUsers={speakingUsers}
            localTiles={localTiles}
            mediaError={mediaError}
            poppedOutStreamIds={poppedOutStreamIds}
            voicePrefs={settings.voiceVideo}
            onClearMediaError={() => setMediaError(null)}
            onUpdateVoicePrefs={(patch) =>
              setSettings((prev) => ({
                ...prev,
                voiceVideo: { ...prev.voiceVideo, ...patch },
              }))
            }
            onUpdateUserVolume={handleUpdateVoiceUserVolume}
            onToggleMute={handleToggleVoiceMute}
            onToggleDeafen={handleToggleVoiceDeafen}
            onToggleCamera={() => void handleToggleCamera()}
            onStartScreenshare={(opts) => void handleStartScreenshare(opts)}
            onStopLocalTile={handleStopLocalTile}
            onPopoutStream={handlePopoutStream}
            onToggleSoundboard={() => setSoundboardOpen((prev) => !prev)}
            onDisconnect={handleDisconnectVoice}
            onCloseStageView={() => setShowCallStage(false)}
          />
        ) : view.kind === "friends" ? (
          <FriendsView
            relationships={relationships}
            presences={presences}
            loading={isInitialLoading}
            groupModalOpen={groupModalOpen}
            onCloseGroupModal={() => setGroupModalOpen(false)}
            onOpenGroupModal={() => setGroupModalOpen(true)}
            onOpenDmChannel={(dm) => handleOpenDmChannel(dm, false)}
            onOpenUserProfile={handleOpenUserProfile}
            onOpenUserMenu={handleOpenUserMenu}
          />
        ) : view.kind === "requests" ? (
          <section className="main-pane" aria-label="Message Requests">
            <header className="pane-header">
              <span className="friends-heading">
                Message Requests ({messageRequests.length})
              </span>
            </header>
            <div className="friends-body">
              {messageRequests.length === 0 ? (
                <div className="pane-empty">
                  <p>No pending message requests right now.</p>
                </div>
              ) : (
                <div className="friends-list">
                  {messageRequests.map((dm) => {
                    const peer = dm.recipients[0];
                    const avatar = getDmAvatar(dm);
                    return (
                      <div className="friend-row" key={dm.id}>
                        <button
                          type="button"
                          className="friend-info friend-info-btn"
                          onClick={() =>
                            peer && handleOpenUserProfile(peer, null)
                          }
                        >
                          {avatar ? (
                            <img
                              className="friend-avatar"
                              src={avatar}
                              alt=""
                            />
                          ) : (
                            <span className="dm-avatar-fallback">?</span>
                          )}
                          <div className="friend-identity">
                            <span className="friend-name">
                              {formatDmTitle(dm)}
                            </span>
                            <span className="friend-status">
                              Message Request
                            </span>
                          </div>
                        </button>
                        <div className="friend-actions">
                          <button
                            type="button"
                            className="btn-cta btn-cta-xs"
                            onClick={() => handleOpenDmChannel(dm, false)}
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            className="btn-ghost btn-ghost-sm"
                            onClick={() => handleCloseDm(dm.id)}
                          >
                            Ignore
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        ) : view.kind === "favorites" ? (
          <section className="main-pane" aria-label="Favorites">
            <header className="pane-header">
              <span className="friends-heading sidebar-heading-with-icon">
                <IconStar size={15} filled />
                <span>Favorites ({favoritesCount})</span>
              </span>
            </header>
            <div className="friends-body">
              {favoritesCount === 0 ? (
                <div className="pane-empty">
                  <p>
                    No favorites yet. Right-click any server, group DM, or DM
                    and choose <strong>Add to Favorites</strong>.
                  </p>
                </div>
              ) : (
                <div className="fav-hub-grid">
                  {guilds
                    .filter((g) => favoriteGuildIds.has(g.id))
                    .map((g) => (
                      <div className="fav-hub-card" key={`fg-${g.id}`}>
                        <button
                          type="button"
                          className="fav-hub-main"
                          onClick={(e) =>
                            void handleSelectGuild(g.id, e.ctrlKey || e.metaKey)
                          }
                        >
                          {g.icon_url ? (
                            <img
                              className="fav-hub-avatar"
                              src={g.icon_url}
                              alt=""
                            />
                          ) : (
                            <span className="fav-hub-fallback">
                              {g.name.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <span className="fav-hub-meta">
                            <span className="fav-hub-title">{g.name}</span>
                            <span className="fav-hub-type">Server</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn fav-star-icon-btn"
                          onClick={() => handleToggleFavoriteGuild(g.id)}
                          title="Remove from Favorites"
                        >
                          <IconStar size={14} filled />
                        </button>
                      </div>
                    ))}

                  {privateChannels
                    .filter((dm) => favoriteDmIds.has(dm.id))
                    .map((dm) => {
                      const avatar = getDmAvatar(dm);
                      const title = formatDmTitle(dm);
                      return (
                        <div className="fav-hub-card" key={`fd-${dm.id}`}>
                          <button
                            type="button"
                            className="fav-hub-main"
                            onClick={(e) =>
                              handleOpenDmChannel(dm, e.ctrlKey || e.metaKey)
                            }
                          >
                            {avatar ? (
                              <img
                                className="fav-hub-avatar fav-hub-avatar-round"
                                src={avatar}
                                alt=""
                              />
                            ) : (
                              <span className="fav-hub-fallback fav-hub-avatar-round">
                                {title.slice(0, 2).toUpperCase()}
                              </span>
                            )}
                            <span className="fav-hub-meta">
                              <span className="fav-hub-title">{title}</span>
                              <span className="fav-hub-type">
                                {dm.kind === 3 ? "Group DM" : "Direct Message"}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="icon-btn fav-star-icon-btn"
                            onClick={() => handleToggleFavoriteDm(dm.id)}
                            title="Remove from Favorites"
                          >
                            <IconStar size={14} filled />
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </section>
        ) : view.kind === "nitro" ? (
          <NitroJokePage
            onOpenAppearance={() => setSettingsTab("appearance")}
            onOpenProfile={() => setSettingsTab("profile")}
            onOpenDeclutter={() => setSettingsTab("layout")}
          />
        ) : activeDm || activeGuildChannel ? (
          <div className="split-workspace" ref={splitContainerRef}>
            <div
              className="split-pane"
              style={
                splitTarget
                  ? { flex: `0 0 ${Math.round(splitRatio * 100)}%` }
                  : { flex: 1 }
              }
            >
              {activeDm ? (
                <ChatView
                  channelId={activeDm.id}
                  guildId={null}
                  settings={settings}
                  profileOverrides={profileOverrides}
                  deletedMessageIds={deletedMessageIds}
                  editedMessageHistory={editedMessageHistory}
                  isOffline={isOffline}
                  title={activeDmCustomTitle}
                  subtitle={
                    activeDm.kind === 3
                      ? `${activeDm.recipients.length + 1} members`
                      : null
                  }
                  avatarUrl={getDmAvatar(activeDm)}
                  dmPeer={
                    activeDm.kind === 1 ? activeDm.recipients[0] ?? null : null
                  }
                  isGroupDm={activeDm.kind === 3}
                  isChannelHash={false}
                  isLocked={false}
                  gatewayConnected={gatewayState === "connected"}
                  ignoredUserIds={ignoredUserIds}
                  typingNames={activeTypingNames}
                  currentUser={user}
                  messages={messagesByChannel[activeDm.id] ?? []}
                  hasCachedChannel={activeDm.id in messagesByChannel}
                  draft={draftsByChannel[activeDm.id] ?? ""}
                  customEmojis={customEmojis}
                  guildStickers={guildStickers}
                  knownUsers={knownUsers}
                  guildRoles={[]}
                  guildChannels={[]}
                  favoriteGifs={favoriteGifs}
                  favGifsLoading={favGifsLoading}
                  favGifsError={favGifsError}
                  onRefreshFavoriteGifs={() => loadFavoriteGifs(true)}
                  onToggleFavoriteGif={handleToggleFavoriteGif}
                  onDraftChange={setChannelDraft}
                  onSetMessages={setChannelMessages}
                  onPrependMessages={prependChannelMessages}
                  onUpsertMessage={(m) => upsertMessage(m, false)}
                  onReplaceOptimistic={replaceOptimisticMessage}
                  onRemoveMessage={removeMessage}
                  onOpenUserProfile={handleOpenUserProfile}
                  onOpenUserMenu={handleOpenUserMenu}
                  onCustomizeUserLocally={setCustomizeUserTarget}
                  onBookmarkMessage={handleBookmarkMessage}
                  onOpenBookmarks={() => setBookmarksOpen(true)}
                  onOpenInbox={() => setInboxOpen(true)}
                  onToggleSplitView={handleToggleSplitView}
                  onRetryQueuedAction={(aid) =>
                    void handleFlushOfflineQueue(aid)
                  }
                  onCancelQueuedAction={handleCancelQueuedAction}
                  onOfflineActionQueued={refreshOfflineQueue}
                  onDismissDeletedMessage={handleDismissDeletedMessage}
                  onNotify={showToast}
                />
              ) : activeGuildChannel && activeGuildChannel.kind === 15 && selectedGuild ? (
                <Suspense fallback={null}>
                  <ForumView
                    guildId={selectedGuild.id}
                    channelId={activeGuildChannel.id}
                    channelName={activeGuildChannel.name}
                    topic={activeGuildChannel.topic}
                    onOpenThread={(threadId) =>
                      navigateView(
                        {
                          kind: "guild",
                          guildId: selectedGuild.id,
                          channelId: threadId,
                        },
                        false
                      )
                    }
                    onNotify={showToast}
                  />
                </Suspense>
              ) : activeGuildChannel ? (
                <ChatView
                  channelId={activeGuildChannel.id}
                  guildId={selectedGuild?.id ?? null}
                  settings={settings}
                  profileOverrides={profileOverrides}
                  deletedMessageIds={deletedMessageIds}
                  editedMessageHistory={editedMessageHistory}
                  isOffline={isOffline}
                  title={activeGuildChannel.name}
                  subtitle={activeGuildChannel.topic}
                  isChannelHash={true}
                  isLocked={activeGuildChannel.can_view === false}
                  gatewayConnected={gatewayState === "connected"}
                  ignoredUserIds={ignoredUserIds}
                  typingNames={activeTypingNames}
                  currentUser={user}
                  messages={messagesByChannel[activeGuildChannel.id] ?? []}
                  hasCachedChannel={activeGuildChannel.id in messagesByChannel}
                  draft={draftsByChannel[activeGuildChannel.id] ?? ""}
                  customEmojis={customEmojis}
                  guildStickers={guildStickers}
                  knownUsers={knownUsers}
                  guildRoles={selectedGuild?.roles ?? []}
                  guildChannels={selectedGuild?.channels ?? []}
                  favoriteGifs={favoriteGifs}
                  favGifsLoading={favGifsLoading}
                  favGifsError={favGifsError}
                  onRefreshFavoriteGifs={() => loadFavoriteGifs(true)}
                  onToggleFavoriteGif={handleToggleFavoriteGif}
                  onDraftChange={setChannelDraft}
                  onSetMessages={setChannelMessages}
                  onPrependMessages={prependChannelMessages}
                  onUpsertMessage={(m) => upsertMessage(m, false)}
                  onReplaceOptimistic={replaceOptimisticMessage}
                  onRemoveMessage={removeMessage}
                  onOpenUserProfile={handleOpenUserProfile}
                  onOpenUserMenu={handleOpenUserMenu}
                  onCustomizeUserLocally={setCustomizeUserTarget}
                  onBookmarkMessage={handleBookmarkMessage}
                  onOpenBookmarks={() => setBookmarksOpen(true)}
                  onOpenInbox={() => setInboxOpen(true)}
                  onToggleSplitView={handleToggleSplitView}
                  onRetryQueuedAction={(aid) =>
                    void handleFlushOfflineQueue(aid)
                  }
                  onCancelQueuedAction={handleCancelQueuedAction}
                  onOfflineActionQueued={refreshOfflineQueue}
                  onDismissDeletedMessage={handleDismissDeletedMessage}
                  onNotify={showToast}
                />
              ) : null}
            </div>

            {splitTarget &&
              (() => {
                const splitDm =
                  splitTarget.kind === "dm"
                    ? privateChannels.find((d) => d.id === splitTarget.channelId) ??
                      null
                    : null;
                const splitGuild =
                  splitTarget.kind === "guild"
                    ? guilds.find((g) => g.id === splitTarget.guildId) ?? null
                    : null;
                const splitCh =
                  splitGuild && splitTarget.kind === "guild"
                    ? splitGuild.channels.find(
                        (c) => c.id === splitTarget.channelId
                      ) ?? null
                    : null;

                if (!splitDm && !splitCh) return null;
                const sChannelId = splitDm ? splitDm.id : splitCh!.id;
                return (
                  <>
                    <div
                      className="split-divider"
                      onMouseDown={startSplitResize}
                      title="Drag to resize Split-View panes"
                      role="separator"
                      aria-orientation="vertical"
                    />
                    <div className="split-pane" style={{ flex: 1 }}>
                      <ChatView
                        channelId={sChannelId}
                        guildId={splitGuild?.id ?? null}
                        settings={settings}
                        profileOverrides={profileOverrides}
                        deletedMessageIds={deletedMessageIds}
                        editedMessageHistory={editedMessageHistory}
                        isOffline={isOffline}
                        isSplitPane
                        title={splitDm ? formatDmTitle(splitDm) : splitCh!.name}
                        subtitle={splitDm ? null : splitCh!.topic}
                        avatarUrl={splitDm ? getDmAvatar(splitDm) : null}
                        dmPeer={
                          splitDm?.kind === 1
                            ? splitDm.recipients[0] ?? null
                            : null
                        }
                        isGroupDm={splitDm?.kind === 3}
                        isChannelHash={!splitDm}
                        isLocked={splitCh ? splitCh.can_view === false : false}
                        gatewayConnected={gatewayState === "connected"}
                        ignoredUserIds={ignoredUserIds}
                        typingNames={[]}
                        currentUser={user}
                        messages={messagesByChannel[sChannelId] ?? []}
                        hasCachedChannel={sChannelId in messagesByChannel}
                        draft={draftsByChannel[sChannelId] ?? ""}
                        customEmojis={customEmojis}
                        guildStickers={guildStickers}
                        knownUsers={knownUsers}
                        guildRoles={splitGuild?.roles ?? []}
                        guildChannels={splitGuild?.channels ?? []}
                        favoriteGifs={favoriteGifs}
                        favGifsLoading={favGifsLoading}
                        favGifsError={favGifsError}
                        onRefreshFavoriteGifs={() => loadFavoriteGifs(true)}
                        onToggleFavoriteGif={handleToggleFavoriteGif}
                        onDraftChange={setChannelDraft}
                        onSetMessages={setChannelMessages}
                        onPrependMessages={prependChannelMessages}
                        onUpsertMessage={(m) => upsertMessage(m, false)}
                        onReplaceOptimistic={replaceOptimisticMessage}
                        onRemoveMessage={removeMessage}
                        onOpenUserProfile={handleOpenUserProfile}
                        onOpenUserMenu={handleOpenUserMenu}
                        onCustomizeUserLocally={setCustomizeUserTarget}
                        onBookmarkMessage={handleBookmarkMessage}
                        onCloseSplitPane={() => setSplitTarget(null)}
                        onRetryQueuedAction={(aid) =>
                          void handleFlushOfflineQueue(aid)
                        }
                        onCancelQueuedAction={handleCancelQueuedAction}
                        onOfflineActionQueued={refreshOfflineQueue}
                        onNotify={showToast}
                      />
                    </div>
                  </>
                );
              })()}
          </div>
        ) : (
          <section className="main-pane">
            <div className="pane-empty">
              {gatewayState === "connecting" ? (
                <>
                  <span className="spinner spinner-lg" aria-hidden="true" />
                  <p>Connecting to Discord…</p>
                </>
              ) : (
                <p>Select a channel or conversation to start chatting.</p>
              )}
            </div>
          </section>
        )}
      </div>

      {/* Quick Switcher ("Find or start a conversation" / Ctrl+K / Ctrl+T) */}
      {quickOpen && (
        <QuickSwitcher
          dms={privateChannels}
          guilds={guilds}
          guildChannels={guildChannelsByGuildId}
          profileOverrides={profileOverrides}
          localThemesEnabled={localThemesOn}
          onSelect={handleQuickSwitcherSelect}
          onClose={() => setQuickOpen(null)}
        />
      )}

      {/* User Note Modal */}
      {noteModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Add Note"
          onClick={() => !noteModal.busy && setNoteModal(null)}
        >
          <form
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              handleSaveNote(noteModal.user.id, noteModal.draft);
              setNoteModal(null);
            }}
          >
            <header className="modal-header">
              <div>
                <h2 className="panel-title">
                  Note for {displayNameOf(noteModal.user)}
                </h2>
                <p className="panel-desc">Only visible to you.</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setNoteModal(null)}
              >
                ×
              </button>
            </header>
            <textarea
              className="text-input profile-note-input"
              rows={3}
              value={noteModal.draft}
              onChange={(e) =>
                setNoteModal((p) => (p ? { ...p, draft: e.target.value } : null))
              }
              placeholder="Write a private note…"
              autoFocus
            />
            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setNoteModal(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-cta btn-cta-sm">
                Save Note
              </button>
            </footer>
          </form>
        </div>
      )}

      {/* Friend Nickname Modal */}
      {friendNickModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Friend Nickname"
          onClick={() => setFriendNickModal(null)}
        >
          <form
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const trimmed = friendNickModal.draft.trim();
              updatePrefs((prev) => {
                const nextNicks = { ...prev.friendNicknames };
                if (trimmed) nextNicks[friendNickModal.user.id] = trimmed;
                else delete nextNicks[friendNickModal.user.id];
                return { ...prev, friendNicknames: nextNicks };
              });
              showToast(
                trimmed ? `Nickname set to "${trimmed}".` : "Nickname cleared."
              );
              setFriendNickModal(null);
            }}
          >
            <header className="modal-header">
              <div>
                <h2 className="panel-title">Friend Nickname</h2>
                <p className="panel-desc">
                  Local nickname for {displayNameOf(friendNickModal.user)}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFriendNickModal(null)}
              >
                ×
              </button>
            </header>
            <input
              type="text"
              className="text-input"
              value={friendNickModal.draft}
              onChange={(e) =>
                setFriendNickModal((p) =>
                  p ? { ...p, draft: e.target.value } : null
                )
              }
              placeholder="Leave empty to reset…"
              autoFocus
            />
            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setFriendNickModal(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-cta btn-cta-sm">
                Save
              </button>
            </footer>
          </form>
        </div>
      )}

      {profileTarget && (
        <UserProfileModal
          user={profileTarget.user}
          guildId={profileTarget.guildId}
          currentUserId={user.id}
          presence={presences[profileTarget.user.id]}
          activities={activities[profileTarget.user.id]}
          guilds={guilds}
          relationship={
            relationships.find((r) => r.user.id === profileTarget.user.id) ??
            null
          }
          note={notes[profileTarget.user.id] ?? ""}
          friendNickname={prefs.friendNicknames[profileTarget.user.id]}
          profileOverrides={profileOverrides}
          localThemesEnabled={localThemesOn}
          showCopyId={showCopyId}
          onCustomizeLocally={setCustomizeUserTarget}
          onSaveNote={handleSaveNote}
          onClose={() => setProfileTarget(null)}
          onMessageUser={(uid) => void handleMessageUserById(uid)}
          onAddFriend={handleAddFriendByUsername}
          onRemoveFriend={handleRemoveFriendById}
          onSelectGuild={(gid) => handleSelectGuildSync(gid, false)}
        />
      )}

      {userMenu && (
        <UserContextMenu
          menu={userMenu}
          currentUserId={user.id}
          guilds={guilds}
          relationship={
            userMenu.user
              ? relationships.find((r) => r.user.id === userMenu.user!.id) ??
                null
              : null
          }
          isPinnedDm={
            userMenu.dmChannelId
              ? prefs.pinnedDmIds.includes(userMenu.dmChannelId)
              : false
          }
          isFavoriteDm={
            userMenu.dmChannelId
              ? favoriteDmIds.has(userMenu.dmChannelId)
              : false
          }
          isUnreadDm={(() => {
            const dm = userMenu.dmChannelId
              ? privateChannels.find((d) => d.id === userMenu.dmChannelId)
              : null;
            if (!dm) return false;
            return (
              (readStates[dm.id]?.mention_count ?? 0) > 0 ||
              isSnowflakeNewer(
                dm.last_message_id,
                readStates[dm.id]?.last_message_id
              )
            );
          })()}
          isMutedDm={
            userMenu.dmChannelId ? mutedDmIds.has(userMenu.dmChannelId) : false
          }
          isIgnoredUser={
            userMenu.user ? ignoredUserIds.has(userMenu.user.id) : false
          }
          showCopyId={showCopyId}
          onCustomizeLocally={setCustomizeUserTarget}
          onClose={() => setUserMenu(null)}
          onMarkDmRead={(chId) => {
            const dm = privateChannels.find((d) => d.id === chId);
            markChannelRead(chId, dm?.last_message_id);
            showToast("Marked as read");
          }}
          onTogglePinDm={handleTogglePinDm}
          onOpenDmInNewTab={
            browserTabsOn
              ? (chId) => handleSelectChannel(chId, true)
              : undefined
          }
          onViewProfile={handleOpenUserProfile}
          onMessageUser={(uid) => void handleMessageUserById(uid)}
          onStartCallNotice={(name) => {
            if (userMenu.dmChannelId) {
              handleJoinVoiceChannel(null, userMenu.dmChannelId, name);
            } else if (userMenu.user) {
              void openDm(userMenu.user.id)
                .then((dm) =>
                  handleJoinVoiceChannel(null, dm.id, formatDmTitle(dm))
                )
                .catch((err) => showToast(formatError(err)));
            }
          }}
          onEditNote={(u) =>
            setNoteModal({ user: u, draft: notes[u.id] ?? "", busy: false })
          }
          onEditFriendNickname={(u) =>
            setFriendNickModal({
              user: u,
              draft: prefs.friendNicknames[u.id] ?? "",
            })
          }
          onCloseDm={handleCloseDm}
          onInviteUserToGuild={handleInviteUserToGuild}
          onMentionUser={handleMentionFromMenu}
          onAddFriend={handleAddFriendByUsername}
          onRemoveFriend={handleRemoveFriendById}
          onToggleIgnoreUser={handleToggleIgnoreUser}
          onBlockUser={handleBlockUser}
          onToggleMuteDm={handleToggleMuteDm}
          onToggleFavoriteDm={favoritesPluginOn ? handleToggleFavoriteDm : undefined}
          onNotify={showToast}
        />
      )}

      {/* Channel Right-Click Context Menu */}
      {channelMenu && (
        <div
          ref={channelMenuRef}
          className="ctx-menu ctx-menu-discord"
          style={{ left: channelMenu.x, top: channelMenu.y }}
          role="menu"
          aria-label={`Channel #${channelMenu.channel.name}`}
        >
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              markChannelRead(
                channelMenu.channel.id,
                channelMenu.channel.last_message_id
              );
              showToast(`Marked #${channelMenu.channel.name} as read`);
              setChannelMenu(null);
            }}
          >
            Mark As Read
          </button>
          {browserTabsOn && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                handleSelectChannel(channelMenu.channel.id, true);
                setChannelMenu(null);
              }}
            >
              Open in New Tab
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const link = `https://discord.com/channels/${
                channelMenu.channel.guild_id ?? selectedGuildId ?? "@me"
              }/${channelMenu.channel.id}`;
              void navigator.clipboard?.writeText(link);
              showToast("Copied Channel Link");
              setChannelMenu(null);
            }}
          >
            Copy Channel Link
          </button>
          {showCopyId && (
            <>
              <div className="ctx-divider" />
              <button
                type="button"
                role="menuitem"
                className="ctx-item ctx-item-id"
                onClick={() => {
                  void navigator.clipboard?.writeText(channelMenu.channel.id);
                  showToast("Copied Channel ID");
                  setChannelMenu(null);
                }}
              >
                <span className="ctx-id-badge" aria-hidden="true">
                  ID
                </span>
                <span>Copy Channel ID</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Full-Screen Discord-Style Settings Menu (Lazy-Loaded) */}
      <Suspense fallback={null}>
        {settingsTab && (
          <SettingsModal
            initialTab={settingsTab}
            currentUser={user}
            ownStatus={ownStatus}
            ownCustomStatus={ownCustomStatus}
            settings={settings}
            profileOverrides={profileOverrides}
            onChangeSettings={setSettings}
            onSyncUserUpdated={handleSyncUserUpdated}
            onStatusUpdated={(st, custom) => {
              setOwnStatus(st);
              setOwnCustomStatus(custom);
            }}
            onSaveProfileOverride={handleSaveProfileOverride}
            onResetProfileOverride={handleResetProfileOverride}
            onLogout={handleLogout}
            onOpenVisualEditor={() => {
              setSettingsTab(null);
              setVisualEditMode(true);
              showToast("Entered Live Visual Edit Mode");
            }}
            onNotify={showToast}
            onClose={() => setSettingsTab(null)}
          />
        )}

        {/* Live Visual Edit Mode Overlay (directly on top of the real client) */}
        {visualEditMode && (
          <VisualEditOverlay
            settings={settings}
            onChangeSettings={setSettings}
            onSaveAndExit={(latest) => {
              setVisualEditMode(false);
              void saveClientSettings(latest)
                .then(() => showToast("Saved visual layout & theme"))
                .catch((err) => showToast(formatError(err)));
            }}
            onNotify={showToast}
          />
        )}

        {/* Layer C: Customize Any User Locally (Client-Side Only) */}
        {customizeUserTarget && (
          <CustomizeUserModal
            user={customizeUserTarget}
            existing={profileOverrides[customizeUserTarget.id] ?? null}
            onSave={handleSaveProfileOverride}
            onReset={handleResetProfileOverride}
            onClose={() => setCustomizeUserTarget(null)}
          />
        )}

        {/* Bookmarks Drawer (Ctrl+B) */}
        {bookmarksOpen && (
          <BookmarksDrawer
            onJumpToBookmark={handleJumpToBookmark}
            onClose={() => setBookmarksOpen(false)}
            onNotify={showToast}
          />
        )}

        {/* Unified Fast Inbox Drawer (Ctrl+I) */}
        {inboxOpen && (
          <FastInboxDrawer
            items={inboxItems}
            onOpenChannel={(chId, gId) => {
              if (gId) {
                navigateView({ kind: "guild", guildId: gId, channelId: chId }, false);
              } else {
                navigateView({ kind: "dm", channelId: chId }, false);
              }
            }}
            onMarkRead={(chId, msgId) => markChannelRead(chId, msgId)}
            onQuickReplySent={(msg) => upsertMessage(msg, false)}
            onClose={() => setInboxOpen(false)}
            onNotify={showToast}
          />
        )}

        {/* Create / Join Server Modal (Phase 3) */}
        {createServerModal && (
          <CreateServerModal
            initialTab={createServerModal.tab}
            initialInviteCode={createServerModal.inviteCode}
            onSuccess={(msg) => showToast(msg)}
            onClose={() => setCreateServerModal(null)}
          />
        )}

        {/* Full Server Settings Modal (Phase 3) */}
        {serverSettingsGuildId &&
          (() => {
            const targetGuild = guilds.find(
              (g) => g.id === serverSettingsGuildId
            );
            if (!targetGuild) return null;
            return (
              <ServerSettingsModal
                guild={targetGuild}
                currentUserId={user.id}
                onGuildDeleted={(gid) => {
                  setGuilds((prev) => prev.filter((g) => g.id !== gid));
                  setServerSettingsGuildId(null);
                  showToast("Server deleted");
                }}
                onRefreshGuildChannels={(gid) => {
                  void getGuildChannels(gid)
                    .then((channels) =>
                      setGuilds((prev) =>
                        prev.map((g) => (g.id === gid ? { ...g, channels } : g))
                      )
                    )
                    .catch(() => {});
                }}
                onNotify={showToast}
                onClose={() => setServerSettingsGuildId(null)}
              />
            );
          })()}

        {/* Phase 5: Poll, Scheduled Events & Local Scheduled Messages Modals */}
        {pollChannelId && (
          <CreatePollModal
            channelId={pollChannelId}
            onCreated={() => showToast("Poll posted!")}
            onClose={() => setPollChannelId(null)}
          />
        )}

        {eventsGuildId &&
          (() => {
            const eg = guilds.find((g) => g.id === eventsGuildId);
            if (!eg) return null;
            return (
              <ScheduledEventsModal
                guildId={eg.id}
                guildName={eg.name}
                onNotify={showToast}
                onClose={() => setEventsGuildId(null)}
              />
            );
          })()}

        {scheduleTarget && (
          <ScheduleMessageModal
            channelId={scheduleTarget.channelId}
            channelLabel={scheduleTarget.label}
            initialText={draftsByChannel[scheduleTarget.channelId] ?? ""}
            onNotify={showToast}
            onClose={() => setScheduleTarget(null)}
          />
        )}

        {/* Phase 6: Global Command Palette (Ctrl+Shift+P), Shortcut Cheat Sheet (Ctrl+/) & Wrapped Stats */}
        {commandPaletteOpen && (
          <CommandPaletteModal
            commands={[
              {
                id: "settings",
                label: "Open Settings",
                category: "App",
                shortcut: "Ctrl+,",
                run: () => setSettingsTab("account"),
              },
              {
                id: "visual-edit",
                label: "Toggle Live Visual Edit Mode",
                category: "Theme",
                shortcut: "Ctrl+Shift+E",
                run: () => setVisualEditMode((v) => !v),
              },
              {
                id: "wrapped-stats",
                label: "Open Discclient Stats / Wrapped & Chat Exporter",
                category: "Data",
                run: () => setWrappedStatsOpen(true),
              },
              {
                id: "shortcuts",
                label: "Open Keyboard Shortcut Cheat Sheet",
                category: "Help",
                shortcut: "Ctrl+/",
                run: () => setShortcutSheetOpen(true),
              },
              {
                id: "split-view",
                label: "Toggle Split-View Chat",
                category: "Layout",
                run: () => handleToggleSplitView(),
              },
              {
                id: "bookmarks",
                label: "Open Local Bookmarks",
                category: "Chat",
                shortcut: "Ctrl+B",
                run: () => setBookmarksOpen(true),
              },
              {
                id: "inbox",
                label: "Open Unified Fast Inbox",
                category: "Chat",
                shortcut: "Ctrl+I",
                run: () => setInboxOpen(true),
              },
              {
                id: "create-server",
                label: "Create or Join a Server",
                category: "Server",
                run: () => setCreateServerModal({ tab: "create" }),
              },
              ...(selectedGuild
                ? [
                    {
                      id: "server-settings",
                      label: `Open Server Settings (${selectedGuild.name})`,
                      category: "Server",
                      run: () => setServerSettingsGuildId(selectedGuild.id),
                    },
                    {
                      id: "server-events",
                      label: `View Scheduled Events (${selectedGuild.name})`,
                      category: "Server",
                      run: () => setEventsGuildId(selectedGuild.id),
                    },
                  ]
                : []),
              ...(activeChannelId
                ? [
                    {
                      id: "create-poll",
                      label: "Create Poll in Current Channel",
                      category: "Chat",
                      run: () => setPollChannelId(activeChannelId),
                    },
                    {
                      id: "schedule-msg",
                      label: "Schedule Message in Current Channel",
                      category: "Chat",
                      run: () =>
                        setScheduleTarget({
                          channelId: activeChannelId,
                          label:
                            activeGuildChannel?.name
                              ? `#${activeGuildChannel.name}`
                              : activeDmCustomTitle || "DM",
                        }),
                    },
                  ]
                : []),
              {
                id: "set-activity",
                label: "Set Custom Rich Presence Activity (Playing / Watching / Listening)",
                category: "Presence",
                run: () => {
                  const text = window.prompt(
                    "Set custom activity text (leave empty to clear):",
                    "Discclient v0.5"
                  );
                  if (text !== null) {
                    void setCustomActivity({
                      status: ownStatus,
                      activityType: 0,
                      activityName: text.trim(),
                    })
                      .then(() =>
                        showToast(
                          text.trim()
                            ? `Activity set: Playing ${text.trim()}`
                            : "Cleared custom activity"
                        )
                      )
                      .catch((e) => showToast(formatError(e)));
                  }
                },
              },
              {
                id: "reload-plugins",
                label: "Reload All Drop-In Plugins",
                category: "Plugins",
                run: () => {
                  void listExternalPlugins()
                    .then((list) => {
                      pluginRuntime.reloadAll(list, settings.externalPlugins);
                      showToast(`Reloaded ${list.length} external plugin(s)`);
                    })
                    .catch((e) => showToast(formatError(e)));
                },
              },
              ...THEME_PRESETS.map((preset) => ({
                id: `theme-${preset.id}`,
                label: `Switch Theme: ${preset.name}`,
                category: "Theme",
                run: () => {
                  setSettings((prev) => ({
                    ...prev,
                    theme: {
                      ...prev.theme,
                      presetId: preset.id,
                      colors: { ...preset.colors },
                    },
                  }));
                  showToast(`Switched theme to ${preset.name}`);
                },
              })),
            ]}
            onClose={() => setCommandPaletteOpen(false)}
          />
        )}

        {shortcutSheetOpen && (
          <ShortcutCheatSheetModal onClose={() => setShortcutSheetOpen(false)} />
        )}

        {wrappedStatsOpen && (
          <WrappedStatsModal
            activeChannelId={activeChannelId}
            activeChannelTitle={
              activeGuildChannel?.name ?? activeDmCustomTitle ?? "chat"
            }
            onNotify={showToast}
            onClose={() => setWrappedStatsOpen(false)}
          />
        )}

        {/* Soundboard & Voicemod Drawer (only mount when opened to keep boot instant) */}
        {soundboardOpen && (
          <SoundboardDrawer
            open={soundboardOpen}
            onClose={() => setSoundboardOpen(false)}
            activeGuildId={voiceDiag?.guild_id ?? selectedGuildId}
            voiceChannelId={voiceDiag?.channel_id ?? null}
            voicePrefs={settings.voiceVideo}
            onUpdateVoicePrefs={(patch) =>
              setSettings((prev) => ({
                ...prev,
                voiceVideo: { ...prev.voiceVideo, ...patch },
              }))
            }
            onOpenVoiceSettings={() => {
              setSoundboardOpen(false);
              setSettingsTab("voice");
            }}
          />
        )}
      </Suspense>

      {/* Floating Mini Call Pill (when navigating chats during an active call) */}
      {!showCallStage &&
        !miniPillDismissed &&
        voiceDiag &&
        voiceDiag.state !== "disconnected" && (
          <div className="mini-call-pill" role="region" aria-label="Active Voice Call">
            <button
              type="button"
              className="mini-call-jump"
              onClick={() => setShowCallStage(true)}
              title="Return to Call Stage"
            >
              <span className="mini-call-signal">
                <IconSignal size={13} />
              </span>
              <span className="mini-call-name">
                {voiceDiag.channel_name || "Voice Call"}
              </span>
              {(localTiles.length > 0 || voiceDiag.self_stream) && (
                <span className="voice-mini-live">LIVE</span>
              )}
              {voiceDiag.ping_ms != null && (
                <span className="voice-mono mini-call-ping">
                  {voiceDiag.ping_ms}ms
                </span>
              )}
            </button>
            <button
              type="button"
              className={`mini-call-btn ${voiceDiag.self_mute ? "is-danger" : ""}`}
              onClick={handleToggleVoiceMute}
              title={voiceDiag.self_mute ? "Unmute" : "Mute"}
            >
              {voiceDiag.self_mute ? (
                <IconMicOff size={13} />
              ) : (
                <IconMic size={13} />
              )}
            </button>
            <button
              type="button"
              className="mini-call-btn is-hangup"
              onClick={handleDisconnectVoice}
              title="Disconnect"
            >
              <IconPhoneOff size={13} />
            </button>
            <button
              type="button"
              className="mini-call-btn"
              onClick={() => setMiniPillDismissed(true)}
              title="Hide floating pill (use sidebar Voice Bar anytime)"
              aria-label="Hide floating call pill"
            >
              <IconClose size={12} />
            </button>
          </div>
        )}

      {/* Performance HUD Pill (toggled via Performance HUD plugin) */}
      {perfHudEnabled && (
        <div
          className="perf-hud"
          aria-label="Performance HUD"
          title="Live FPS · Discord Gateway RTT · Cached Channels"
        >
          <IconCpu size={13} />
          <span>{fps} FPS</span>
          <span className="perf-hud-sep">&middot;</span>
          <span>
            {gatewayPingMs !== null ? `${gatewayPingMs} ms` : "… ms"}
          </span>
          <span className="perf-hud-sep">&middot;</span>
          <span>{Object.keys(messagesByChannel).length} cached</span>
        </div>
      )}

      {actionToast && (
        <div
          key={actionToast.id}
          className="floating-toast"
          role="status"
          aria-live="polite"
        >
          <span className="floating-toast-dot" aria-hidden="true" />
          <span>{actionToast.text}</span>
        </div>
      )}
    </div>
  );
}
