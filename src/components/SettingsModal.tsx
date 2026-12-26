import {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  AccountDetails,
  AuthSessionInfo,
  CacheStats,
  DiscordUser,
  ExternalPluginInfo,
  LocalProfileOverride,
  MediaCacheStats,
  ProfileOverridesMap,
  UserConnection,
  clearLocalCaches,
  clearMediaCache,
  clearMessageLogs,
  createExamplePlugin,
  displayNameOf,
  exportPortableBackup,
  formatError,
  getAccountDetails,
  getAuthSessions,
  getCacheStats,
  getMediaCacheStats,
  getRedactedDebugReport,
  getUserConnections,
  handleOf,
  importPortableBackup,
  listExternalPlugins,
  openPluginsFolder,
  revokeAuthSession,
  setMediaCacheLimit,
  updateOwnStatus,
  updatePrivacySettings,
} from "../lib/api";
import {
  ClientSettings,
  DEFAULT_SETTINGS,
  KeybindPrefs,
  isPluginOn,
} from "../lib/settings";
import {
  BUILTIN_PLUGINS,
  PluginCategory,
  PluginId,
  buildDefaultPluginMap,
  buildVanillaPluginMap,
} from "../plugins/registry";
import { pluginRuntime } from "../plugins/sdk";
import { VoiceSettings } from "./VoiceSettings";
import {
  IconBell,
  IconCpu,
  IconDevices,
  IconEdit,
  IconHeadphones,
  IconLayout,
  IconPalette,
  IconPlug,
  IconSearch,
  IconSettings,
  IconShield,
  IconSliders,
  IconTerminal,
  IconUserCog,
  IconUsers,
} from "./Icons";
import { LayoutCustomizer } from "./LayoutCustomizer";
import { ProfileEditor } from "./ProfileEditor";
import { ThemeEditor } from "./ThemeEditor";

export type SettingsTabId =
  | "account"
  | "profile"
  | "privacy"
  | "devices"
  | "connections"
  | "appearance"
  | "layout"
  | "plugins"
  | "notifications"
  | "text_media"
  | "voice"
  | "accessibility"
  | "keybinds"
  | "advanced";

interface SettingsModalProps {
  initialTab?: SettingsTabId;
  currentUser: DiscordUser;
  ownStatus: string;
  ownCustomStatus: string;
  settings: ClientSettings;
  profileOverrides: ProfileOverridesMap;
  onChangeSettings: (next: ClientSettings) => void;
  onSyncUserUpdated: (details: AccountDetails) => void;
  onStatusUpdated: (status: string, customText: string) => void;
  onSaveProfileOverride: (
    userId: string,
    ov: LocalProfileOverride
  ) => Promise<void>;
  onResetProfileOverride: (userId: string) => Promise<void>;
  onLogout: () => Promise<void>;
  onOpenVisualEditor: () => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

function maskEmail(email: string | null): string {
  if (!email) return "Not set";
  const [name, domain] = email.split("@");
  if (!domain) return "••••••";
  return `${name.slice(0, 2)}••••@${domain}`;
}

function maskPhone(phone: string | null): string {
  if (!phone) return "Not set";
  return `••••••${phone.slice(-4)}`;
}

function formatKeyCombo(e: ReactKeyboardEvent<HTMLButtonElement>): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  const key =
    e.key === " "
      ? "Space"
      : e.key === "Escape"
        ? "Esc"
        : e.key.length === 1
          ? e.key.toUpperCase()
          : e.key;
  parts.push(key);
  return parts.join("+");
}

function SettingsSwitch({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="settings-switch-item">
      <div className="settings-switch-copy">
        <span className="settings-toggle-label">{label}</span>
        {description && <p className="settings-switch-desc">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={checked ? "switch-pill switch-pill-on" : "switch-pill"}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </div>
  );
}

const KEYBIND_LABELS: ReadonlyArray<{
  key: keyof KeybindPrefs;
  label: string;
  desc: string;
}> = [
  {
    key: "quickSwitcher",
    label: "Quick Switcher",
    desc: "Jump instantly to any DM, server, or channel.",
  },
  {
    key: "openSettings",
    label: "Open Settings",
    desc: "Open or close this full-screen Settings menu.",
  },
  {
    key: "newTab",
    label: "New Tab",
    desc: "Open the Quick Switcher to launch a new browser tab.",
  },
  {
    key: "closeTab",
    label: "Close Active Tab",
    desc: "Close the currently focused tab when multiple tabs are open.",
  },
  {
    key: "markAllRead",
    label: "Mark All as Read",
    desc: "Acknowledge unread indicators across active channels.",
  },
  {
    key: "searchChat",
    label: "Search Current Chat",
    desc: "Focus message search in the open channel or DM.",
  },
  {
    key: "toggleMute",
    label: "Toggle Voice Mute",
    desc: "Mute or unmute your microphone during a call.",
  },
  {
    key: "toggleDeafen",
    label: "Toggle Voice Deafen",
    desc: "Deafen or undeafen call audio.",
  },
  {
    key: "commandPalette",
    label: "Global Command Palette",
    desc: "Open the fuzzy command palette (Ctrl+Shift+P).",
  },
  {
    key: "shortcutSheet",
    label: "Keyboard Shortcut Cheat Sheet",
    desc: "Open the searchable list of all shortcuts (Ctrl+/).",
  },
];

export function SettingsModal({
  initialTab = "account",
  currentUser,
  ownStatus,
  ownCustomStatus,
  settings,
  profileOverrides,
  onChangeSettings,
  onSyncUserUpdated,
  onStatusUpdated,
  onSaveProfileOverride,
  onResetProfileOverride,
  onLogout,
  onOpenVisualEditor,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTabId>(initialTab);

  // My Account state
  const [accountDetails, setAccountDetails] = useState<AccountDetails | null>(
    null
  );
  const [revealContact, setRevealContact] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);

  // Devices & Sessions state
  const [sessions, setSessions] = useState<AuthSessionInfo[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingHash, setRevokingHash] = useState<string | null>(null);

  // Connections state
  const [connections, setConnections] = useState<UserConnection[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionsError, setConnectionsError] = useState<string | null>(null);

  // Privacy & Safety state
  const [explicitFilter, setExplicitFilter] = useState<number>(1);
  const [defaultGuildsRestricted, setDefaultGuildsRestricted] = useState(false);
  const [friendAll, setFriendAll] = useState(true);
  const [friendMutualGuilds, setFriendMutualGuilds] = useState(true);
  const [friendMutualFriends, setFriendMutualFriends] = useState(true);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyStatus, setPrivacyStatus] = useState<string | null>(null);

  // Plugins state
  const [pluginQuery, setPluginQuery] = useState("");
  const [pluginCategory, setPluginCategory] = useState<"All" | PluginCategory>(
    "All"
  );

  // Keybind recorder
  const [recordingKeybind, setRecordingKeybind] = useState<
    keyof KeybindPrefs | null
  >(null);

  // Advanced state
  const [clearingCache, setClearingCache] = useState(false);
  const [clearingMediaCache, setClearingMediaCache] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [mediaCacheStats, setMediaCacheStats] = useState<MediaCacheStats | null>(
    null
  );
  const [externalPlugins, setExternalPlugins] = useState<ExternalPluginInfo[]>([]);
  const [extPluginErrors, setExtPluginErrors] = useState<Map<string, string>>(
    () => new Map()
  );

  async function refreshExternalPlugins(enabledMap = settings.externalPlugins) {
    try {
      const list = await listExternalPlugins();
      setExternalPlugins(list);
      const errs = pluginRuntime.reloadAll(list, enabledMap);
      setExtPluginErrors(errs);
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  useEffect(() => {
    if (tab === "plugins") {
      void refreshExternalPlugins();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    if (tab !== "advanced") return;
    let cancelled = false;
    void getCacheStats()
      .then((st) => {
        if (!cancelled) setCacheStats(st);
      })
      .catch(() => {});
    void getMediaCacheStats()
      .then((st) => {
        if (!cancelled) setMediaCacheStats(st);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tab]);

  async function handleClearMediaCache() {
    if (clearingMediaCache) return;
    setClearingMediaCache(true);
    try {
      const next = await clearMediaCache();
      setMediaCacheStats(next);
      onNotify("Cleared local media disk cache");
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setClearingMediaCache(false);
    }
  }

  async function handleClearMessageLogs() {
    if (clearingLogs) return;
    setClearingLogs(true);
    try {
      await clearMessageLogs();
      onNotify("Cleared all persisted message edit & delete logs");
      void getCacheStats().then(setCacheStats).catch(() => {});
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setClearingLogs(false);
    }
  }

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !recordingKeybind) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, recordingKeybind]);

  useEffect(() => {
    if (tab !== "account") return;
    let cancelled = false;
    void getAccountDetails()
      .then((d) => {
        if (!cancelled) setAccountDetails(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== "devices") return;
    let cancelled = false;
    setSessionsLoading(true);
    setSessionsError(null);
    void getAuthSessions()
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch((err) => {
        if (!cancelled) setSessionsError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  useEffect(() => {
    if (tab !== "connections") return;
    let cancelled = false;
    setConnectionsLoading(true);
    setConnectionsError(null);
    void getUserConnections()
      .then((list) => {
        if (!cancelled) setConnections(list);
      })
      .catch((err) => {
        if (!cancelled) setConnectionsError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setConnectionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const filteredPlugins = useMemo(() => {
    const q = pluginQuery.trim().toLowerCase();
    return BUILTIN_PLUGINS.filter((p) => {
      if (pluginCategory !== "All" && p.category !== pluginCategory) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [pluginQuery, pluginCategory]);

  const enabledPluginCount = useMemo(
    () =>
      BUILTIN_PLUGINS.reduce(
        (acc, p) => (settings.plugins[p.id] ? acc + 1 : acc),
        0
      ),
    [settings.plugins]
  );

  async function handleQuickStatus(nextStatus: string) {
    if (statusBusy) return;
    setStatusBusy(true);
    try {
      await updateOwnStatus({
        status: nextStatus,
        customText: ownCustomStatus || null,
      });
      onStatusUpdated(nextStatus, ownCustomStatus);
      onNotify(`Status set to ${nextStatus}`);
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setStatusBusy(false);
    }
  }

  async function handleRevokeSession(idHash: string) {
    if (revokingHash) return;
    setRevokingHash(idHash);
    try {
      await revokeAuthSession(idHash);
      setSessions((prev) => prev.filter((s) => s.id_hash !== idHash));
      onNotify("Session revoked");
    } catch (err) {
      setSessionsError(formatError(err));
    } finally {
      setRevokingHash(null);
    }
  }

  async function handleSavePrivacy() {
    if (privacyBusy) return;
    setPrivacyBusy(true);
    setPrivacyStatus(null);
    try {
      await updatePrivacySettings({
        explicitContentFilter: explicitFilter,
        defaultGuildsRestricted,
        friendSourceAll: friendAll,
        friendSourceMutualGuilds: friendMutualGuilds,
        friendSourceMutualFriends: friendMutualFriends,
      });
      setPrivacyStatus("Saved privacy preferences to Discord.");
      onNotify("Privacy settings synced");
    } catch (err) {
      setPrivacyStatus(
        `Discord rejected the legacy settings endpoint (${formatError(err)}). Modern protobuf privacy writes may require the official web client for some flags.`
      );
    } finally {
      setPrivacyBusy(false);
    }
  }

  function togglePlugin(id: PluginId, enabled: boolean) {
    onChangeSettings({
      ...settings,
      plugins: { ...settings.plugins, [id]: enabled },
    });
  }

  async function handleClearCache() {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      await clearLocalCaches();
      onNotify("Cleared SQLite message cache & in-memory caches");
      void getCacheStats().then(setCacheStats).catch(() => {});
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setClearingCache(false);
    }
  }

  const navGroups: ReadonlyArray<{
    title: string;
    items: ReadonlyArray<{
      id: SettingsTabId;
      label: string;
      icon: ReactNode;
      badge?: string;
    }>;
  }> = [
    {
      title: "USER SETTINGS",
      items: [
        { id: "account", label: "My Account", icon: <IconUsers size={15} /> },
        { id: "profile", label: "User Profile", icon: <IconUserCog size={15} /> },
        {
          id: "privacy",
          label: "Privacy & Safety",
          icon: <IconShield size={15} />,
        },
        {
          id: "devices",
          label: "Devices & Sessions",
          icon: <IconDevices size={15} />,
        },
        {
          id: "connections",
          label: "Connections",
          icon: <IconPlug size={15} />,
        },
      ],
    },
    {
      title: "CUSTOMIZATION",
      items: [
        {
          id: "appearance",
          label: "Appearance & Theme",
          icon: <IconPalette size={15} />,
        },
        {
          id: "layout",
          label: "Layout & Declutter",
          icon: <IconLayout size={15} />,
        },
        {
          id: "plugins",
          label: "Plugins",
          icon: <IconPlug size={15} />,
          badge: `${enabledPluginCount}/${BUILTIN_PLUGINS.length}`,
        },
      ],
    },
    {
      title: "APP SETTINGS",
      items: [
        {
          id: "notifications",
          label: "Notifications",
          icon: <IconBell size={15} />,
        },
        {
          id: "text_media",
          label: "Text & Images",
          icon: <IconSliders size={15} />,
        },
        {
          id: "voice",
          label: "Voice & Video",
          icon: <IconHeadphones size={15} />,
        },
        {
          id: "accessibility",
          label: "Accessibility",
          icon: <IconSettings size={15} />,
        },
        {
          id: "keybinds",
          label: "Keybinds",
          icon: <IconSliders size={15} />,
        },
        {
          id: "advanced",
          label: "Advanced",
          icon: <IconCpu size={15} />,
        },
      ],
    },
  ];

  return (
    <div
      className="settings-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Discclient Settings"
    >
      <div className="settings-shell">
        <aside className="settings-nav" aria-label="Settings categories">
          <div className="settings-nav-scroll">
            {navGroups.map((group) => (
              <div className="settings-nav-group" key={group.title}>
                <div className="settings-nav-heading">{group.title}</div>
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      tab === item.id
                        ? "settings-nav-item settings-nav-item-active"
                        : "settings-nav-item"
                    }
                    onClick={() => setTab(item.id)}
                  >
                    <span className="settings-nav-icon">{item.icon}</span>
                    <span className="settings-nav-label">{item.label}</span>
                    {item.badge && (
                      <span className="settings-nav-badge">{item.badge}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}

            <div className="settings-nav-divider" />
            <button
              type="button"
              className="settings-nav-item settings-nav-item-visual"
              onClick={onOpenVisualEditor}
              title="Edit colors, layout, and buttons directly on the live client (Ctrl+Shift+E)"
            >
              <span className="settings-nav-icon">
                <IconEdit size={15} />
              </span>
              <span className="settings-nav-label">Live Visual Editor</span>
            </button>

            <div className="settings-nav-divider" />
            <button
              type="button"
              className="settings-nav-item settings-nav-item-danger"
              onClick={() => void onLogout()}
            >
              <span className="settings-nav-label">Sign Out</span>
            </button>
          </div>
        </aside>

        <main className="settings-main">
          <div className="settings-content-scroll">
            <div className="settings-content-inner">
              {/* 1. MY ACCOUNT */}
              {tab === "account" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">My Account</h2>
                      <p className="settings-page-desc">
                        Account identity, security status, and quick presence controls.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() => setTab("profile")}
                    >
                      Edit User Profile
                    </button>
                  </div>

                  <section className="settings-card account-overview-card">
                    <div className="account-overview-top">
                      <div className="account-avatar-ring">
                        <img
                          className="profile-avatar-lg"
                          src={currentUser.avatar_url}
                          alt=""
                        />
                        <span
                          className={`status-dot status-${ownStatus || "online"}`}
                        />
                      </div>
                      <div className="account-overview-meta">
                        <strong className="account-overview-name">
                          {displayNameOf(currentUser)}
                        </strong>
                        <span className="account-overview-handle">
                          {handleOf(currentUser)}
                        </span>
                        <div className="account-pill-row">
                          {accountDetails?.mfa_enabled && (
                            <span className="scope-badge scope-badge-synced">
                              2FA Enabled
                            </span>
                          )}
                          {accountDetails?.verified && (
                            <span className="scope-badge scope-badge-local">
                              Verified
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() => {
                          void navigator.clipboard?.writeText(currentUser.id);
                          onNotify("Copied User ID");
                        }}
                      >
                        Copy User ID
                      </button>
                    </div>

                    <div className="account-detail-grid">
                      <div className="account-detail-row">
                        <div>
                          <span className="account-detail-label">USER ID</span>
                          <span className="account-detail-value text-mono">
                            {currentUser.id}
                          </span>
                        </div>
                      </div>

                      <div className="account-detail-row">
                        <div>
                          <span className="account-detail-label">EMAIL</span>
                          <span className="account-detail-value">
                            {revealContact
                              ? accountDetails?.email ?? "Not set"
                              : maskEmail(accountDetails?.email ?? null)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() => setRevealContact((p) => !p)}
                        >
                          {revealContact ? "Hide" : "Reveal"}
                        </button>
                      </div>

                      <div className="account-detail-row">
                        <div>
                          <span className="account-detail-label">PHONE</span>
                          <span className="account-detail-value">
                            {revealContact
                              ? accountDetails?.phone ?? "Not set"
                              : maskPhone(accountDetails?.phone ?? null)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="settings-card">
                    <h3 className="settings-card-title">Quick Status Switcher</h3>
                    <div className="status-choice-grid">
                      {(
                        [
                          { id: "online", label: "Online" },
                          { id: "idle", label: "Idle" },
                          { id: "dnd", label: "Do Not Disturb" },
                          { id: "invisible", label: "Invisible" },
                        ] as const
                      ).map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          disabled={statusBusy}
                          className={
                            ownStatus === st.id
                              ? "status-choice-btn status-choice-btn-active"
                              : "status-choice-btn"
                          }
                          onClick={() => void handleQuickStatus(st.id)}
                        >
                          <span className={`status-dot-inline status-${st.id}`} />
                          <span>{st.label}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* 2. USER PROFILE */}
              {tab === "profile" && (
                <ProfileEditor
                  currentUser={currentUser}
                  ownStatus={ownStatus}
                  ownCustomStatus={ownCustomStatus}
                  ownOverride={profileOverrides[currentUser.id] ?? null}
                  localThemesEnabled={isPluginOn(
                    settings,
                    "local_profile_themes"
                  )}
                  onSyncUserUpdated={onSyncUserUpdated}
                  onStatusUpdated={onStatusUpdated}
                  onSaveLocalOverride={onSaveProfileOverride}
                  onResetLocalOverride={onResetProfileOverride}
                  onNotify={onNotify}
                />
              )}

              {/* 3. APPEARANCE & THEME */}
              {tab === "appearance" && (
                <ThemeEditor
                  theme={settings.theme}
                  onChange={(theme) =>
                    onChangeSettings({ ...settings, theme })
                  }
                  onOpenVisualEditor={onOpenVisualEditor}
                  onNotify={onNotify}
                />
              )}

              {/* 4. LAYOUT & DECLUTTER */}
              {tab === "layout" && (
                <LayoutCustomizer
                  declutter={settings.declutter}
                  layout={settings.layout}
                  onChangeDeclutter={(declutter) =>
                    onChangeSettings({ ...settings, declutter })
                  }
                  onChangeLayout={(layout) =>
                    onChangeSettings({ ...settings, layout })
                  }
                  onOpenVisualEditor={onOpenVisualEditor}
                  onNotify={onNotify}
                />
              )}

              {/* 5. PLUGINS */}
              {tab === "plugins" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Plugins</h2>
                      <p className="settings-page-desc">
                        Every Discclient feature beyond vanilla Discord lives here. Disable all plugins for a pure, ultra-fast vanilla Discord client.
                      </p>
                    </div>
                    <div className="settings-header-actions">
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() => {
                          onChangeSettings({
                            ...settings,
                            plugins: buildVanillaPluginMap(),
                          });
                          onNotify("Switched to Vanilla Mode (all plugins off)");
                        }}
                      >
                        Vanilla Mode (All Off)
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-ghost-sm"
                        onClick={() => {
                          onChangeSettings({
                            ...settings,
                            plugins: buildDefaultPluginMap(),
                          });
                          onNotify("Restored default plugins");
                        }}
                      >
                        Reset Defaults
                      </button>
                    </div>
                  </div>

                  <div className="plugin-toolbar">
                    <div className="plugin-search-wrap">
                      <IconSearch size={14} className="plugin-search-icon" />
                      <input
                        type="text"
                        className="text-input plugin-search-input"
                        value={pluginQuery}
                        onChange={(e) => setPluginQuery(e.target.value)}
                        placeholder="Search built-in plugins..."
                      />
                    </div>
                    <div className="plugin-cat-pills">
                      {(
                        [
                          "All",
                          "Privacy",
                          "Chat",
                          "Appearance",
                          "Navigation",
                          "Developer",
                        ] as const
                      ).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          className={
                            pluginCategory === cat
                              ? "seg-btn seg-btn-active"
                              : "seg-btn"
                          }
                          onClick={() => setPluginCategory(cat)}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="plugin-grid">
                    {filteredPlugins.map((plugin) => {
                      const enabled = Boolean(settings.plugins[plugin.id]);
                      return (
                        <div
                          key={plugin.id}
                          className={
                            enabled
                              ? "plugin-card plugin-card-enabled"
                              : "plugin-card"
                          }
                        >
                          <div className="plugin-card-head">
                            <div>
                              <strong className="plugin-card-name">
                                {plugin.name}
                              </strong>
                              <span className="plugin-category-tag">
                                {plugin.category}
                              </span>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={enabled}
                              aria-label={`Toggle ${plugin.name}`}
                              className={
                                enabled
                                  ? "switch-pill switch-pill-on"
                                  : "switch-pill"
                              }
                              onClick={() => togglePlugin(plugin.id, !enabled)}
                            >
                              <span className="switch-thumb" />
                            </button>
                          </div>
                          <p className="plugin-card-desc">
                            {plugin.description}
                          </p>
                          {plugin.id === "message_logger" && (
                            <div className="plugin-card-foot">
                              <button
                                type="button"
                                className="btn-subtle btn-compact"
                                disabled={clearingLogs}
                                onClick={() => void handleClearMessageLogs()}
                              >
                                {clearingLogs
                                  ? "Clearing…"
                                  : "Clear Message Logs"}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* External Drop-In JavaScript Plugins (AppData/plugins/) */}
                  <section className="settings-card">
                    <div className="settings-card-header">
                      <h3 className="settings-card-title">
                        Drop-In Plugins (AppData/plugins/)
                      </h3>
                      <div className="admin-inline-row">
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() =>
                            void openPluginsFolder()
                              .then((p) => onNotify(`Opened ${p}`))
                              .catch((e) => onNotify(formatError(e)))
                          }
                        >
                          Open Plugins Folder
                        </button>
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() =>
                            void createExamplePlugin()
                              .then(() => {
                                onNotify("Created hello-world.js starter plugin!");
                                return refreshExternalPlugins();
                              })
                              .catch((e) => onNotify(formatError(e)))
                          }
                        >
                          Create Example Plugin
                        </button>
                        <button
                          type="button"
                          className="btn-cta btn-compact"
                          onClick={() =>
                            void refreshExternalPlugins().then(() =>
                              onNotify("Reloaded all drop-in plugins")
                            )
                          }
                        >
                          Reload All Plugins
                        </button>
                      </div>
                    </div>

                    {externalPlugins.length === 0 ? (
                      <p className="settings-card-desc">
                        No external <code>.js</code> plugins found yet. Click{" "}
                        <strong>Create Example Plugin</strong> to generate a commented{" "}
                        <code>hello-world.js</code> template using{" "}
                        <code>window.DiscclientAPI</code>.
                      </p>
                    ) : (
                      <div className="settings-list">
                        {externalPlugins.map((ext) => {
                          const enabled = Boolean(settings.externalPlugins[ext.id]);
                          const errMsg = extPluginErrors.get(ext.id) ?? null;
                          return (
                            <div key={ext.id} className="settings-list-row">
                              <div className="settings-list-meta">
                                <strong>
                                  {ext.name} <small>v{ext.version} · by {ext.author}</small>
                                </strong>
                                <span>{ext.description}</span>
                                {ext.capabilities.length > 0 && (
                                  <div className="admin-inline-row" style={{ marginTop: 4 }}>
                                    {ext.capabilities.map((cap) => (
                                      <span
                                        key={cap}
                                        className="scope-badge scope-badge-local"
                                      >
                                        {cap}
                                      </span>
                                    ))}
                                  </div>
                                )}
                                {errMsg && (
                                  <span className="voice-err-text">
                                    Plugin error caught: {errMsg}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={enabled}
                                className={
                                  enabled ? "switch-pill switch-pill-on" : "switch-pill"
                                }
                                onClick={() => {
                                  const nextMap = {
                                    ...settings.externalPlugins,
                                    [ext.id]: !enabled,
                                  };
                                  onChangeSettings({
                                    ...settings,
                                    externalPlugins: nextMap,
                                  });
                                  void refreshExternalPlugins(nextMap);
                                }}
                              >
                                <span className="switch-thumb" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {isPluginOn(settings, "keyword_highlights") && (
                    <section className="settings-card">
                      <h3 className="settings-card-title">
                        Keyword Highlights &amp; Noise Filters
                      </h3>
                      <p className="settings-card-desc">
                        Comma-separated words or phrases evaluated locally in every chat.
                      </p>
                      <div className="settings-two-col">
                        <div className="settings-field">
                          <label className="field-label" htmlFor="filter-hl">
                            Highlight Keywords
                          </label>
                          <input
                            id="filter-hl"
                            type="text"
                            className="text-input"
                            value={settings.chatFilters.highlightKeywords.join(", ")}
                            onChange={(e) =>
                              onChangeSettings({
                                ...settings,
                                chatFilters: {
                                  ...settings.chatFilters,
                                  highlightKeywords: e.target.value
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                },
                              })
                            }
                            placeholder="urgent, deploy, giveaway"
                          />
                        </div>
                        <div className="settings-field">
                          <label className="field-label" htmlFor="filter-mute">
                            Noise / Collapse Patterns
                          </label>
                          <input
                            id="filter-mute"
                            type="text"
                            className="text-input"
                            value={settings.chatFilters.mutePatterns.join(", ")}
                            onChange={(e) =>
                              onChangeSettings({
                                ...settings,
                                chatFilters: {
                                  ...settings.chatFilters,
                                  mutePatterns: e.target.value
                                    .split(",")
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                },
                              })
                            }
                            placeholder="free nitro, spam bot phrase"
                          />
                        </div>
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* 6. PRIVACY & SAFETY */}
              {tab === "privacy" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Privacy &amp; Safety</h2>
                      <p className="settings-page-desc">
                        Manage Discord DM safety filters and who can send you friend requests.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    <h3 className="settings-card-title">Explicit Media Filter</h3>
                    <div className="segmented-control">
                      {[
                        { val: 2, label: "Filter All DMs" },
                        { val: 1, label: "Non-Friends Only" },
                        { val: 0, label: "Do Not Scan" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          className={
                            explicitFilter === opt.val
                              ? "seg-btn seg-btn-active"
                              : "seg-btn"
                          }
                          onClick={() => setExplicitFilter(opt.val)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="settings-card">
                    <h3 className="settings-card-title">
                      Server DMs &amp; Friend Request Sources
                    </h3>
                    <SettingsSwitch
                      label="Restrict Direct Messages from New Servers by Default"
                      description="Blocks unsolicited DMs from members of newly joined servers."
                      checked={defaultGuildsRestricted}
                      onChange={setDefaultGuildsRestricted}
                    />
                    <SettingsSwitch
                      label="Friend Requests: Everyone"
                      checked={friendAll}
                      onChange={setFriendAll}
                    />
                    <SettingsSwitch
                      label="Friend Requests: Mutual Servers"
                      checked={friendMutualGuilds}
                      onChange={setFriendMutualGuilds}
                    />
                    <SettingsSwitch
                      label="Friend Requests: Friends of Friends"
                      checked={friendMutualFriends}
                      onChange={setFriendMutualFriends}
                    />

                    {privacyStatus && (
                      <p className="settings-card-desc">{privacyStatus}</p>
                    )}

                    <div className="settings-row-end">
                      <button
                        type="button"
                        className="btn-cta btn-cta-sm"
                        disabled={privacyBusy}
                        onClick={() => void handleSavePrivacy()}
                      >
                        {privacyBusy ? "Syncing…" : "Sync Privacy Settings"}
                      </button>
                    </div>
                  </section>

                  <section className="settings-card">
                    <h3 className="settings-card-title">Zero Client Telemetry</h3>
                    <p className="settings-card-desc">
                      Discclient never sends Discord analytics (`POST /science`), crash reports, or third-party tracking beacons. Message Requests are always visible in your Home sidebar.
                    </p>
                  </section>
                </div>
              )}

              {/* 7. DEVICES & SESSIONS */}
              {tab === "devices" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Devices &amp; Sessions</h2>
                      <p className="settings-page-desc">
                        Active Discord logins across your desktop, mobile, and web devices.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    {sessionsLoading && (
                      <p className="settings-card-desc">Loading active sessions…</p>
                    )}
                    {sessionsError && (
                      <div className="inline-alert inline-alert-error">
                        {sessionsError}
                      </div>
                    )}
                    {!sessionsLoading && sessions.length === 0 && !sessionsError && (
                      <p className="settings-card-desc">No active sessions returned.</p>
                    )}
                    <div className="settings-list">
                      {sessions.map((s) => (
                        <div className="settings-list-row" key={s.id_hash}>
                          <div className="settings-list-meta">
                            <strong>
                              {s.platform} · {s.os}
                            </strong>
                            <span>
                              {s.location}
                              {s.approx_last_used_time
                                ? ` · Last active ${new Date(
                                    s.approx_last_used_time
                                  ).toLocaleString()}`
                                : ""}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn-subtle btn-compact btn-danger-text"
                            disabled={revokingHash === s.id_hash}
                            onClick={() => void handleRevokeSession(s.id_hash)}
                          >
                            {revokingHash === s.id_hash ? "Revoking…" : "Revoke"}
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* 8. CONNECTIONS */}
              {tab === "connections" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Connections</h2>
                      <p className="settings-page-desc">
                        Third-party accounts linked to your Discord profile.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    {connectionsLoading && (
                      <p className="settings-card-desc">Loading connections…</p>
                    )}
                    {connectionsError && (
                      <div className="inline-alert inline-alert-error">
                        {connectionsError}
                      </div>
                    )}
                    {!connectionsLoading &&
                      connections.length === 0 &&
                      !connectionsError && (
                        <p className="settings-card-desc">
                          No third-party connections linked to this account.
                        </p>
                      )}
                    <div className="settings-list">
                      {connections.map((c) => (
                        <div className="settings-list-row" key={`${c.kind}:${c.id}`}>
                          <div className="settings-list-meta">
                            <strong>{c.name}</strong>
                            <span>
                              {c.kind.toUpperCase()}
                              {c.visibility === 1 ? " · Shown on profile" : " · Hidden"}
                            </span>
                          </div>
                          {c.verified && (
                            <span className="scope-badge scope-badge-synced">
                              Verified
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {/* 9. NOTIFICATIONS */}
              {tab === "notifications" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Notifications</h2>
                      <p className="settings-page-desc">
                        Control OS desktop notifications, subtle audio pings, and unread badges.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    <SettingsSwitch
                      label="Enable Desktop Notifications"
                      description="Show native OS notifications for DMs and @mentions."
                      checked={settings.notifications.desktopEnabled}
                      onChange={(desktopEnabled) =>
                        onChangeSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            desktopEnabled,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Play Subtle Notification Sound"
                      description="Synthesizes a soft local chime on incoming DMs and mentions."
                      checked={settings.notifications.playSound}
                      onChange={(playSound) =>
                        onChangeSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            playSound,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Suppress Notifications in Do Not Disturb"
                      description="Mutes desktop popups and sounds whenever your status is DND."
                      checked={settings.notifications.suppressWhenDnd}
                      onChange={(suppressWhenDnd) =>
                        onChangeSettings({
                          ...settings,
                          notifications: {
                            ...settings.notifications,
                            suppressWhenDnd,
                          },
                        })
                      }
                    />

                    <div className="settings-field" style={{ marginTop: 12 }}>
                      <span className="field-label">Unread Badge Style</span>
                      <div className="segmented-control">
                        {(
                          [
                            { id: "dot-and-count", label: "Dot & Count" },
                            { id: "count-only", label: "Count Only" },
                            { id: "minimal", label: "Minimal Dot" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={
                              settings.notifications.unreadBadgeStyle === opt.id
                                ? "seg-btn seg-btn-active"
                                : "seg-btn"
                            }
                            onClick={() =>
                              onChangeSettings({
                                ...settings,
                                notifications: {
                                  ...settings.notifications,
                                  unreadBadgeStyle: opt.id,
                                },
                              })
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {/* 10. TEXT & IMAGES */}
              {tab === "text_media" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Text &amp; Images</h2>
                      <p className="settings-page-desc">
                        Configure media playback, spoiler behavior, and timestamp formatting.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    <SettingsSwitch
                      label="Auto-Play Inline GIFs"
                      description="Automatically animate looping GIF embeds in chat."
                      checked={settings.textMedia.autoplayGifs}
                      onChange={(autoplayGifs) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: { ...settings.textMedia, autoplayGifs },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Show Website & Clip Link Previews"
                      description="Render inline embeds and playable clip cards for links."
                      checked={settings.textMedia.showLinkPreviews}
                      onChange={(showLinkPreviews) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: {
                            ...settings.textMedia,
                            showLinkPreviews,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Auto-Convert :emoji: Shortcodes"
                      description="Replace typed shortcodes with matching Unicode or server emojis."
                      checked={settings.textMedia.autoConvertEmoji}
                      onChange={(autoConvertEmoji) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: {
                            ...settings.textMedia,
                            autoConvertEmoji,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Reveal Spoilers on Hover"
                      description="Temporarily reveal ||spoiler|| text when hovering instead of clicking."
                      checked={settings.textMedia.revealSpoilersOnHover}
                      onChange={(revealSpoilersOnHover) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: {
                            ...settings.textMedia,
                            revealSpoilersOnHover,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Use 24-Hour Timestamps"
                      description="Display message times as 14:35 instead of 2:35 PM."
                      checked={settings.textMedia.use24HourTime}
                      onChange={(use24HourTime) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: { ...settings.textMedia, use24HourTime },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Enable Native Spellchecker"
                      description="Highlight misspelled words inside the message composer."
                      checked={settings.advanced.spellcheck}
                      onChange={(spellcheck) =>
                        onChangeSettings({
                          ...settings,
                          advanced: { ...settings.advanced, spellcheck },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Auto-Compress Oversized Images (>10 MB)"
                      description="Automatically downscales large screenshots/images to WebP under Discord's non-Nitro upload limit."
                      checked={settings.textMedia.autoCompressImages}
                      onChange={(autoCompressImages) =>
                        onChangeSettings({
                          ...settings,
                          textMedia: {
                            ...settings.textMedia,
                            autoCompressImages,
                          },
                        })
                      }
                    />
                  </section>
                </div>
              )}

              {/* 11. VOICE & VIDEO */}
              {tab === "voice" && (
                <VoiceSettings
                  prefs={settings.voiceVideo}
                  onUpdate={(patch) =>
                    onChangeSettings({
                      ...settings,
                      voiceVideo: { ...settings.voiceVideo, ...patch },
                    })
                  }
                />
              )}

              {/* 12. ACCESSIBILITY */}
              {tab === "accessibility" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Accessibility</h2>
                      <p className="settings-page-desc">
                        Tune motion, color saturation, contrast borders, and text scale.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    <SettingsSwitch
                      label="Reduced Motion"
                      description="Disables UI transitions and hover animations across the app."
                      checked={settings.accessibility.reducedMotion}
                      onChange={(reducedMotion) =>
                        onChangeSettings({
                          ...settings,
                          accessibility: {
                            ...settings.accessibility,
                            reducedMotion,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="High-Contrast Borders"
                      description="Strengthens panel dividers, inputs, and interactive outlines."
                      checked={settings.accessibility.highContrastBorders}
                      onChange={(highContrastBorders) =>
                        onChangeSettings({
                          ...settings,
                          accessibility: {
                            ...settings.accessibility,
                            highContrastBorders,
                          },
                        })
                      }
                    />

                    <div className="slider-grid" style={{ marginTop: 14 }}>
                      <label className="slider-field">
                        <span className="slider-label-row">
                          <span>Color Saturation</span>
                          <span>{settings.accessibility.saturation}%</span>
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={150}
                          step={5}
                          value={settings.accessibility.saturation}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              accessibility: {
                                ...settings.accessibility,
                                saturation: Number(e.target.value),
                              },
                            })
                          }
                        />
                      </label>

                      <label className="slider-field">
                        <span className="slider-label-row">
                          <span>Font Size Scale</span>
                          <span>
                            {Math.round(
                              settings.theme.typography.fontSizeScale * 100
                            )}
                            %
                          </span>
                        </span>
                        <input
                          type="range"
                          min={0.85}
                          max={1.25}
                          step={0.05}
                          value={settings.theme.typography.fontSizeScale}
                          onChange={(e) =>
                            onChangeSettings({
                              ...settings,
                              theme: {
                                ...settings.theme,
                                typography: {
                                  ...settings.theme.typography,
                                  fontSizeScale: Number(e.target.value),
                                },
                              },
                            })
                          }
                        />
                      </label>
                    </div>
                  </section>
                </div>
              )}

              {/* 13. KEYBINDS */}
              {tab === "keybinds" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Keybinds</h2>
                      <p className="settings-page-desc">
                        Click any shortcut pill and press a new key combination to rebind it.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() => {
                        onChangeSettings({
                          ...settings,
                          keybinds: { ...DEFAULT_SETTINGS.keybinds },
                        });
                        onNotify("Reset keybinds to defaults");
                      }}
                    >
                      Reset Keybinds
                    </button>
                  </div>

                  <section className="settings-card">
                    <div className="settings-list">
                      {KEYBIND_LABELS.map(({ key, label, desc }) => {
                        const isRecording = recordingKeybind === key;
                        return (
                          <div className="settings-list-row" key={key}>
                            <div className="settings-list-meta">
                              <strong>{label}</strong>
                              <span>{desc}</span>
                            </div>
                            <button
                              type="button"
                              className={
                                isRecording
                                  ? "keybind-pill keybind-pill-recording"
                                  : "keybind-pill"
                              }
                              onClick={() =>
                                setRecordingKeybind(isRecording ? null : key)
                              }
                              onKeyDown={(e) => {
                                if (!isRecording) return;
                                e.preventDefault();
                                e.stopPropagation();
                                if (e.key === "Escape") {
                                  setRecordingKeybind(null);
                                  return;
                                }
                                const combo = formatKeyCombo(e);
                                if (!combo) return;
                                onChangeSettings({
                                  ...settings,
                                  keybinds: {
                                    ...settings.keybinds,
                                    [key]: combo,
                                  },
                                });
                                setRecordingKeybind(null);
                              }}
                            >
                              {isRecording
                                ? "Press keys…"
                                : settings.keybinds[key]}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>
              )}

              {/* 14. ADVANCED */}
              {tab === "advanced" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Advanced</h2>
                      <p className="settings-page-desc">
                        Developer tools, live performance overlay, and local cache management.
                      </p>
                    </div>
                  </div>

                  <section className="settings-card">
                    <SettingsSwitch
                      label="Developer Mode"
                      description="Shows Copy User ID, Channel ID, Server ID, and Message ID actions across context menus."
                      checked={settings.advanced.developerMode}
                      onChange={(developerMode) =>
                        onChangeSettings({
                          ...settings,
                          advanced: { ...settings.advanced, developerMode },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Performance HUD Overlay"
                      description="Shortcut for the Performance HUD plugin: shows live FPS, Gateway ping, and cached channel count."
                      checked={isPluginOn(settings, "performance_hud")}
                      onChange={(enabled) =>
                        togglePlugin("performance_hud", enabled)
                      }
                    />
                    <SettingsSwitch
                      label="Auto Low-Power Mode (When Unfocused)"
                      description="Pauses animated avatars, shimmers, and UI transitions whenever Discclient loses window focus to keep idle CPU near 0%."
                      checked={settings.advanced.autoLowPowerOnBlur}
                      onChange={(autoLowPowerOnBlur) =>
                        onChangeSettings({
                          ...settings,
                          advanced: {
                            ...settings.advanced,
                            autoLowPowerOnBlur,
                          },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Minimize to System Tray"
                      description="Hides Discclient to the OS tray icon when minimized."
                      checked={settings.advanced.minimizeToTray}
                      onChange={(minimizeToTray) =>
                        onChangeSettings({
                          ...settings,
                          advanced: { ...settings.advanced, minimizeToTray },
                        })
                      }
                    />
                    <SettingsSwitch
                      label="Close Button Hides to System Tray"
                      description="Closing the main window keeps Discclient running in the tray (use Quit from the tray menu to exit)."
                      checked={settings.advanced.closeToTray}
                      onChange={(closeToTray) =>
                        onChangeSettings({
                          ...settings,
                          advanced: { ...settings.advanced, closeToTray },
                        })
                      }
                    />
                  </section>

                  {/* Rust LRU Media Disk Cache */}
                  <section className="settings-card">
                    <div className="settings-card-header">
                      <h3 className="settings-card-title">
                        Media Disk Cache (LRU)
                      </h3>
                      {mediaCacheStats && (
                        <span className="scope-badge scope-badge-local">
                          {(mediaCacheStats.total_bytes / (1024 * 1024)).toFixed(1)} MB
                          {" · "}
                          {mediaCacheStats.file_count} files
                        </span>
                      )}
                    </div>

                    <div className="voice-slider-row">
                      <span>Max Disk Cache Limit</span>
                      <span className="voice-mono">
                        {settings.advanced.mediaCacheMaxMb >= 1024
                          ? `${(settings.advanced.mediaCacheMaxMb / 1024).toFixed(1)} GB`
                          : `${settings.advanced.mediaCacheMaxMb} MB`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={250}
                      max={5120}
                      step={50}
                      value={settings.advanced.mediaCacheMaxMb}
                      onChange={(e) => {
                        const mediaCacheMaxMb = Number(e.target.value);
                        onChangeSettings({
                          ...settings,
                          advanced: { ...settings.advanced, mediaCacheMaxMb },
                        });
                        void setMediaCacheLimit(mediaCacheMaxMb)
                          .then(setMediaCacheStats)
                          .catch(() => {});
                      }}
                    />

                    <div className="settings-list-row">
                      <div className="settings-list-meta">
                        <strong>Clear Media Disk Cache</strong>
                        <span>
                          Removes cached avatars, server icons, stickers, and image thumbnails from disk (`AppData/media_cache`).
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        disabled={clearingMediaCache}
                        onClick={() => void handleClearMediaCache()}
                      >
                        {clearingMediaCache ? "Clearing…" : "Clear Media Cache"}
                      </button>
                    </div>
                  </section>

                  {/* SQLite Cache Stats & Maintenance */}
                  <section className="settings-card">
                    <div className="settings-card-header">
                      <h3 className="settings-card-title">
                        Embedded SQLite Cache (FTS5 + WAL)
                      </h3>
                      {cacheStats && (
                        <span className="scope-badge scope-badge-local">
                          {(cacheStats.db_size_bytes / 1024).toFixed(1)} KB
                        </span>
                      )}
                    </div>

                    {cacheStats && (
                      <div className="cache-stats-grid">
                        <div className="cache-stat-box">
                          <strong>{cacheStats.message_count.toLocaleString()}</strong>
                          <span>Cached Messages</span>
                        </div>
                        <div className="cache-stat-box">
                          <strong>{cacheStats.channel_count.toLocaleString()}</strong>
                          <span>Channels &amp; DMs</span>
                        </div>
                        <div className="cache-stat-box">
                          <strong>{cacheStats.bookmark_count.toLocaleString()}</strong>
                          <span>Bookmarks</span>
                        </div>
                        <div className="cache-stat-box">
                          <strong>
                            {cacheStats.deleted_log_count + cacheStats.edit_log_count}
                          </strong>
                          <span>Logged Revisions</span>
                        </div>
                      </div>
                    )}

                    <div className="settings-list-row">
                      <div className="settings-list-meta">
                        <strong>Clear Local Cache</strong>
                        <span>
                          Clears cached SQLite messages, OpenGraph previews, and in-memory caches without signing you out or erasing bookmarks.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        disabled={clearingCache}
                        onClick={() => void handleClearCache()}
                      >
                        {clearingCache ? "Clearing…" : "Clear Local Cache"}
                      </button>
                    </div>
                  </section>

                  {/* Opt-In Developer Terminal CLI */}
                  <section className="settings-card">
                    <div className="settings-card-header">
                      <h3 className="settings-card-title sidebar-heading-with-icon">
                        <IconTerminal size={15} />
                        <span>Developer CLI / Terminal Commands</span>
                      </h3>
                      <span className="scope-badge scope-badge-synced">
                        Local IPC (0600) + Headless
                      </span>
                    </div>

                    <SettingsSwitch
                      label="Enable Developer Terminal CLI"
                      description="Off by default. Lets you send messages, set status, and query cached channels straight from your terminal with built-in rate limiting."
                      checked={settings.advanced.developerCliEnabled}
                      onChange={(developerCliEnabled) =>
                        onChangeSettings({
                          ...settings,
                          advanced: {
                            ...settings.advanced,
                            developerCliEnabled,
                          },
                        })
                      }
                    />

                    <div className="cli-cheatsheet">
                      {[
                        'discclient send #dev-logs "Build succeeded"',
                        'echo "deploy ok" | discclient send #dev-logs -',
                        'discclient send @username "Check this" --file ./log.txt',
                        'discclient status dnd "Deep work"',
                        "discclient channels dev --json",
                      ].map((cmd) => (
                        <div className="cli-cmd-row" key={cmd}>
                          <code>{cmd}</code>
                          <button
                            type="button"
                            className="code-copy-btn"
                            onClick={() => {
                              void navigator.clipboard?.writeText(cmd);
                              onNotify("Copied CLI command");
                            }}
                          >
                            Copy
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Phase 6: 1-Click Portable Backup/Restore & Redacted Diagnostics */}
                  <section className="settings-card">
                    <div className="settings-card-header">
                      <h3 className="settings-card-title">
                        Portable Backup &amp; Redacted Diagnostics
                      </h3>
                    </div>

                    <div className="settings-list-row">
                      <div className="settings-list-meta">
                        <strong>Settings, Theme &amp; Bookmarks Backup</strong>
                        <span>
                          Export or restore a single JSON bundle containing settings, themes, profile overrides, and bookmarks.
                        </span>
                      </div>
                      <div className="admin-inline-row">
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() =>
                            void exportPortableBackup()
                              .then((json) => {
                                const blob = new Blob([json], {
                                  type: "application/json",
                                });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement("a");
                                a.href = url;
                                a.download = `discclient-backup-${Date.now()}.json`;
                                a.click();
                                URL.revokeObjectURL(url);
                                onNotify("Exported Discclient portable backup!");
                              })
                              .catch((e) => onNotify(formatError(e)))
                          }
                        >
                          Export Backup
                        </button>
                        <label className="btn-subtle btn-compact" style={{ cursor: "pointer" }}>
                          Import Backup
                          <input
                            type="file"
                            accept="application/json"
                            hidden
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = () => {
                                if (typeof reader.result !== "string") return;
                                void importPortableBackup(reader.result)
                                  .then((n) =>
                                    onNotify(
                                      `Restored ${n} items from backup — restart or reload to apply all settings`
                                    )
                                  )
                                  .catch((err) => onNotify(formatError(err)));
                              };
                              reader.readAsText(file);
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="settings-list-row">
                      <div className="settings-list-meta">
                        <strong>Diagnostics &amp; Health Report</strong>
                        <span>
                          Copies OS, SQLite cache, Media Disk Cache, and Voice diagnostics with all tokens &amp; emails stripped.
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn-cta btn-compact"
                        onClick={() =>
                          void getRedactedDebugReport()
                            .then((report) => {
                              void navigator.clipboard?.writeText(report);
                              onNotify("Copied redacted debug report to clipboard!");
                            })
                            .catch((e) => onNotify(formatError(e)))
                        }
                      >
                        Copy Redacted Debug Report
                      </button>
                    </div>
                  </section>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className="settings-close-btn"
            onClick={onClose}
            aria-label="Close Settings"
          >
            <span className="settings-close-x">&times;</span>
            <span className="settings-close-esc">ESC</span>
          </button>
        </main>
      </div>
    </div>
  );
}
