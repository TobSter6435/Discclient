import {
  FormEvent,
  MouseEvent as ReactMouseEvent,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChannelSummary,
  DiscordUser,
  DmChannel,
  GuildSummary,
  ProfileOverridesMap,
  ReadStateEntry,
  SavedAccountSummary,
  UserSummary,
  VoiceDiagnostics,
  VoiceStateInfo,
  displayNameOf,
  formatDmTitle,
  formatError,
  getDmAvatar,
  handleOf,
  isSnowflakeNewer,
  modifyGuildMemberVoice,
  prefetchChannelMessages,
  reorderGuildChannels,
  setVoiceUserAudio,
} from "../lib/api";
import {
  PERM,
  computeGuildPermissions,
  hasPerm,
} from "../utils/permissions";
import {
  ClientSettings,
  UserVolumePref,
  isPluginOn,
  resolveEffectiveUser,
} from "../lib/settings";
import {
  IconDeafen,
  IconHash,
  IconHeadphones,
  IconLock,
  IconMail,
  IconMegaphone,
  IconMic,
  IconMicOff,
  IconNitro,
  IconPhoneOff,
  IconPin,
  IconScreenShare,
  IconSettings,
  IconSignal,
  IconSoundboard,
  IconStar,
  IconUsers,
  IconVideo,
  IconVolume,
} from "./Icons";

interface SidebarProps {
  currentUser: DiscordUser;
  settings: ClientSettings;
  profileOverrides: ProfileOverridesMap;
  ownStatus: string;
  ownCustomStatus: string;
  selectedGuild: GuildSummary | null;
  showingFavorites: boolean;
  showingRequests: boolean;
  showingNitro: boolean;
  guilds: GuildSummary[];
  favoriteGuildIds: Set<string>;
  favoriteDmIds: Set<string>;
  pinnedDmIds: string[];
  friendNicknames: Record<string, string>;
  channelsLoading: boolean;
  isInitialLoading: boolean;
  showHiddenChannels: boolean;
  privateChannels: DmChannel[];
  messageRequestCount: number;
  presences: Record<string, string>;
  readStates: Record<string, ReadStateEntry>;
  mutedGuildIds: Set<string>;
  activeChannelId: string | null;
  showingFriends: boolean;
  pendingCount: number;
  gatewayState: string;
  isLoggingOut: boolean;
  savedAccounts: SavedAccountSummary[];
  switchingAccountId: string | null;
  onSelectFriends: () => void;
  onSelectRequests: () => void;
  onSelectNitro: () => void;
  onOpenSettings: () => void;
  onQuickStatusChange: (status: string, customText: string) => void;
  onOpenQuickSwitcher: () => void;
  onSelectChannel: (channelId: string, openInNewTab?: boolean) => void;
  onOpenChannelSplit?: (channelId: string) => void;
  onSelectGuild: (guildId: string, openInNewTab?: boolean) => void;
  onToggleShowHidden: () => void;
  onToggleFavoriteGuild: (guildId: string) => void;
  onToggleFavoriteDm: (channelId: string) => void;
  onOpenGroupModal: () => void;
  onLogout: () => void;
  onSwitchAccount: (userId: string) => void;
  onAddAccount: () => void;
  onAddAccountToken: (token: string) => Promise<void>;
  onRemoveSavedAccount: (userId: string) => void;
  onOpenUserProfile: (user: UserSummary, guildId: string | null) => void;
  onOpenDmContextMenu: (e: ReactMouseEvent, dm: DmChannel) => void;
  onOpenChannelContextMenu?: (e: ReactMouseEvent, channel: ChannelSummary) => void;
  voiceDiag: VoiceDiagnostics | null;
  voiceStates: VoiceStateInfo[];
  speakingUsers: Record<string, boolean>;
  showingCallStage: boolean;
  onJoinVoiceChannel: (guildId: string | null, channelId: string, channelName: string) => void;
  onOpenCallStage: () => void;
  onToggleVoiceMute: () => void;
  onToggleVoiceDeafen: () => void;
  onToggleCamera: () => void;
  onToggleSoundboard: () => void;
  onDisconnectVoice: () => void;
  onUpdateVoiceUserVolume: (userId: string, pref: UserVolumePref) => void;
}

export const Sidebar = memo(function Sidebar({
  currentUser,
  settings,
  profileOverrides,
  ownStatus,
  ownCustomStatus,
  selectedGuild,
  showingFavorites,
  showingRequests,
  showingNitro,
  guilds,
  favoriteGuildIds,
  favoriteDmIds,
  pinnedDmIds,
  friendNicknames,
  channelsLoading,
  isInitialLoading,
  showHiddenChannels,
  privateChannels,
  messageRequestCount,
  presences,
  readStates,
  mutedGuildIds,
  activeChannelId,
  showingFriends,
  pendingCount,
  gatewayState,
  isLoggingOut,
  savedAccounts,
  switchingAccountId,
  onSelectFriends,
  onSelectRequests,
  onSelectNitro,
  onOpenSettings,
  onQuickStatusChange,
  onOpenQuickSwitcher,
  onSelectChannel,
  onOpenChannelSplit,
  onSelectGuild,
  onToggleShowHidden,
  onToggleFavoriteGuild,
  onToggleFavoriteDm,
  onOpenGroupModal,
  onLogout,
  onSwitchAccount,
  onAddAccount,
  onAddAccountToken,
  onRemoveSavedAccount,
  onOpenUserProfile,
  onOpenDmContextMenu,
  onOpenChannelContextMenu,
  voiceDiag,
  voiceStates,
  speakingUsers,
  showingCallStage,
  onJoinVoiceChannel,
  onOpenCallStage,
  onToggleVoiceMute,
  onToggleVoiceDeafen,
  onToggleCamera,
  onToggleSoundboard,
  onDisconnectVoice,
  onUpdateVoiceUserVolume,
}: SidebarProps) {
  const [collapsedCategories, setCollapsedCategories] = useState<
    Record<string, boolean>
  >({});
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [tokenMode, setTokenMode] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [customStatusDraft, setCustomStatusDraft] = useState(ownCustomStatus);
  const [voiceUserMenu, setVoiceUserMenu] = useState<{
    x: number;
    y: number;
    userId: string;
    name: string;
    user: UserSummary | null;
    guildId: string;
    voiceState: VoiceStateInfo;
  } | null>(null);
  const [dragVoiceTargetId, setDragVoiceTargetId] = useState<string | null>(null);
  const [dragChannelId, setDragChannelId] = useState<string | null>(null);
  const guildPerms = useMemo(
    () => computeGuildPermissions(selectedGuild, currentUser.id),
    [selectedGuild, currentUser.id]
  );
  const canMoveVoice = hasPerm(guildPerms, PERM.MOVE_MEMBERS);
  const canMuteVoice = hasPerm(guildPerms, PERM.MUTE_MEMBERS);
  const canDeafenVoice = hasPerm(guildPerms, PERM.DEAFEN_MEMBERS);
  const canManageChannels = hasPerm(guildPerms, PERM.MANAGE_CHANNELS);
  const voiceUserMenuRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!voiceUserMenu) return;
    const onDown = (e: MouseEvent) => {
      if (
        voiceUserMenuRef.current &&
        !voiceUserMenuRef.current.contains(e.target as Node)
      ) {
        setVoiceUserMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVoiceUserMenu(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [voiceUserMenu]);

  useEffect(() => {
    setCustomStatusDraft(ownCustomStatus);
  }, [ownCustomStatus]);

  // Always snap the sidebar back to the top when switching servers/views so small servers
  // never inherit a deep scroll offset from a large server (WebKitGTK scroll trap).
  useEffect(() => {
    if (sidebarScrollRef.current) {
      sidebarScrollRef.current.scrollTop = 0;
    }
  }, [selectedGuild?.id, showingFavorites, channelsLoading]);

  const localThemesEnabled = isPluginOn(settings, "local_profile_themes");
  const showHiddenPlugin = isPluginOn(settings, "show_hidden_channels");
  const favoritesPlugin = isPluginOn(settings, "favorites_hub");
  const badgeStyle = settings.notifications.unreadBadgeStyle;
  const hoverPrefetchTimerRef = useRef<number | null>(null);

  function schedulePrefetch(channelId: string) {
    if (channelId === activeChannelId) return;
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
    }
    hoverPrefetchTimerRef.current = window.setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      void prefetchChannelMessages(channelId).catch(() => {});
    }, 50);
  }

  function cancelPrefetch() {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }

  useEffect(() => {
    return () => cancelPrefetch();
  }, []);

  useEffect(() => {
    if (!switcherOpen) return;
    function onDocDown(e: MouseEvent) {
      if (
        switcherRef.current &&
        !switcherRef.current.contains(e.target as Node)
      ) {
        setSwitcherOpen(false);
        setTokenMode(false);
        setTokenError(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setSwitcherOpen(false);
        setTokenMode(false);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [switcherOpen]);

  function toggleCategory(categoryId: string) {
    setCollapsedCategories((prev) => ({
      ...prev,
      [categoryId]: !prev[categoryId],
    }));
  }

  async function handleTokenAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!tokenInput.trim() || tokenBusy) return;
    setTokenBusy(true);
    setTokenError(null);
    try {
      await onAddAccountToken(tokenInput.trim());
      setTokenInput("");
      setTokenMode(false);
      setSwitcherOpen(false);
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : String(err));
    } finally {
      setTokenBusy(false);
    }
  }

  const regularDms = useMemo(
    () => privateChannels.filter((dm) => !dm.is_message_request),
    [privateChannels]
  );

  const pinnedSet = useMemo(() => new Set(pinnedDmIds), [pinnedDmIds]);

  const pinnedDms = useMemo(() => {
    const byId = new Map(regularDms.map((d) => [d.id, d]));
    return pinnedDmIds
      .map((id) => byId.get(id))
      .filter((d): d is DmChannel => Boolean(d));
  }, [regularDms, pinnedDmIds]);

  const unpinnedDms = useMemo(
    () => regularDms.filter((dm) => !pinnedSet.has(dm.id)),
    [regularDms, pinnedSet]
  );

  const favoriteGuilds = useMemo(
    () => guilds.filter((g) => favoriteGuildIds.has(g.id)),
    [guilds, favoriteGuildIds]
  );

  const favoriteGroups = useMemo(
    () =>
      privateChannels.filter((dm) => dm.kind === 3 && favoriteDmIds.has(dm.id)),
    [privateChannels, favoriteDmIds]
  );

  const favoriteDirects = useMemo(
    () =>
      privateChannels.filter((dm) => dm.kind === 1 && favoriteDmIds.has(dm.id)),
    [privateChannels, favoriteDmIds]
  );

  const hiddenCount = selectedGuild
    ? selectedGuild.channels.filter(
        (c) => (c.kind === 0 || c.kind === 5) && c.can_view === false
      ).length
    : 0;

  function dmDisplayTitle(dm: DmChannel): string {
    if (dm.kind === 1 && dm.recipients[0]) {
      const eff = resolveEffectiveUser(
        dm.recipients[0],
        profileOverrides,
        localThemesEnabled
      );
      if (eff.override?.displayName) return eff.displayName;
      const customNick = friendNicknames[dm.recipients[0].id];
      if (customNick) return customNick;
    }
    return formatDmTitle(dm);
  }

  function renderDmRow(dm: DmChannel, isPinnedRow: boolean, showUnfavBtn = false) {
    const active =
      !showingFriends &&
      !showingRequests &&
      !showingNitro &&
      activeChannelId === dm.id;
    const title = dmDisplayTitle(dm);
    const peer = dm.kind === 1 ? dm.recipients[0] ?? null : null;
    const peerEff = peer
      ? resolveEffectiveUser(peer, profileOverrides, localThemesEnabled)
      : null;
    const avatar = peerEff ? peerEff.avatarUrl : getDmAvatar(dm);
    const status = peer ? presences[peer.id] ?? "offline" : null;
    const rs = readStates[dm.id];
    const mentions = rs?.mention_count ?? 0;
    const unread =
      !active &&
      (mentions > 0 ||
        isSnowflakeNewer(dm.last_message_id, rs?.last_message_id));

    return (
      <div className="dm-row-wrap" key={dm.id}>
        <button
          type="button"
          className={[
            "dm-row",
            active ? "dm-row-active" : "",
            unread ? "dm-row-unread" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={(e) => {
            if (e.shiftKey && onOpenChannelSplit) {
              e.preventDefault();
              onOpenChannelSplit(dm.id);
              return;
            }
            onSelectChannel(dm.id, e.ctrlKey || e.metaKey);
          }}
          onMouseEnter={() => schedulePrefetch(dm.id)}
          onMouseLeave={cancelPrefetch}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onSelectChannel(dm.id, true);
            }
          }}
          onContextMenu={(e) => onOpenDmContextMenu(e, dm)}
        >
          <span
            className="dm-avatar-wrap"
            style={
              peerEff?.avatarBorderColor
                ? {
                    borderRadius: "50%",
                    boxShadow: `0 0 0 2px ${peerEff.avatarBorderColor}`,
                  }
                : undefined
            }
          >
            {avatar ? (
              <img className="dm-avatar" src={avatar} alt="" loading="lazy" />
            ) : (
              <span className="dm-avatar-fallback">
                {dm.kind === 3
                  ? `${dm.recipients.length + 1}`
                  : title.slice(0, 2).toUpperCase()}
              </span>
            )}
            {status && (
              <span
                className={`presence-dot presence-${status}`}
                aria-hidden="true"
              />
            )}
          </span>

          <span className="dm-meta">
            <span
              className="dm-title"
              style={
                peerEff?.nameColor ? { color: peerEff.nameColor } : undefined
              }
            >
              {title}
            </span>
            {dm.kind === 3 && (
              <span className="dm-sub">
                {dm.recipients.length + 1} members
              </span>
            )}
          </span>

          {isPinnedRow && (
            <span className="dm-pin-indicator" title="Pinned" aria-hidden="true">
              <IconPin size={12} />
            </span>
          )}

          {mentions > 0 && badgeStyle !== "minimal" ? (
            <span className="count-pill count-pill-mention">
              {mentions > 99 ? "99+" : mentions}
            </span>
          ) : unread && badgeStyle !== "count-only" ? (
            <span className="dm-unread-dot" aria-hidden="true" />
          ) : null}
        </button>

        {showUnfavBtn && (
          <button
            type="button"
            className="fav-row-unstar"
            onClick={() => onToggleFavoriteDm(dm.id)}
            title="Remove from Favorites"
            aria-label={`Remove ${title} from Favorites`}
          >
            <IconStar size={14} filled />
          </button>
        )}
      </div>
    );
  }

  function renderServerChannels(guild: GuildSummary) {
    const guildMuted = mutedGuildIds.has(guild.id);
    const categories = guild.channels
      .filter((c) => c.kind === 4)
      .sort((a, b) => a.position - b.position);
    const textChannels = guild.channels
      .filter(
        (c) =>
          (c.kind === 0 || c.kind === 2 || c.kind === 5 || c.kind === 13) &&
          ((showHiddenPlugin && showHiddenChannels) || c.can_view !== false)
      )
      .sort((a, b) => a.position - b.position);

    if (channelsLoading && textChannels.length === 0) {
      return (
        <div className="sidebar-scroll sidebar-skeletons" aria-busy="true">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skel-row">
              <span className="skel-line skel-w-75" />
            </div>
          ))}
        </div>
      );
    }

    if (textChannels.length === 0) {
      return (
        <div className="sidebar-empty">
          <span>No text channels available</span>
        </div>
      );
    }

    const categoryIds = new Set(categories.map((c) => c.id));
    const uncategorized = textChannels.filter(
      (c) => !c.parent_id || !categoryIds.has(c.parent_id)
    );

    function renderChannelRow(channel: ChannelSummary) {
      const isVoice = channel.kind === 2 || channel.kind === 13;
      const voiceConnectedHere =
        isVoice &&
        voiceDiag !== null &&
        voiceDiag.state !== "disconnected" &&
        voiceDiag.channel_id === channel.id;
      const active = isVoice ? voiceConnectedHere : activeChannelId === channel.id;
      const locked = channel.can_view === false;
      const rs = readStates[channel.id];
      const mentions = locked || guildMuted || isVoice ? 0 : rs?.mention_count ?? 0;
      const unread =
        !locked &&
        !isVoice &&
        !guildMuted &&
        !active &&
        isSnowflakeNewer(channel.last_message_id, rs?.last_message_id);
      const voiceUsers = isVoice
        ? voiceStates.filter((vs) => vs.channel_id === channel.id)
        : [];

      return (
        <div
          key={channel.id}
          className={`channel-row-group ${dragVoiceTargetId === channel.id ? "is-voice-drop-target" : ""}`}
          draggable={canManageChannels}
          onDragStart={(e) => {
            if (!canManageChannels) return;
            setDragChannelId(channel.id);
            e.dataTransfer.setData("text/x-channel-id", channel.id);
          }}
          onDragEnd={() => {
            setDragChannelId(null);
            setDragVoiceTargetId(null);
          }}
          onDragOver={(e) => {
            if (
              (isVoice && canMoveVoice && e.dataTransfer.types.includes("text/x-voice-user")) ||
              (canManageChannels && dragChannelId && dragChannelId !== channel.id)
            ) {
              e.preventDefault();
              if (isVoice && e.dataTransfer.types.includes("text/x-voice-user")) {
                setDragVoiceTargetId(channel.id);
              }
            }
          }}
          onDragLeave={() => {
            if (dragVoiceTargetId === channel.id) setDragVoiceTargetId(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragVoiceTargetId(null);
            const rawVoice = e.dataTransfer.getData("text/x-voice-user");
            if (rawVoice && isVoice && canMoveVoice) {
              try {
                const parsed = JSON.parse(rawVoice) as {
                  userId: string;
                  guildId: string;
                };
                if (parsed.guildId === guild.id) {
                  void modifyGuildMemberVoice({
                    guildId: parsed.guildId,
                    userId: parsed.userId,
                    moveToChannel: channel.id,
                  }).catch(() => {});
                }
              } catch {
                // ignore
              }
              return;
            }
            if (canManageChannels && dragChannelId && dragChannelId !== channel.id) {
              void reorderGuildChannels(guild.id, [
                {
                  id: dragChannelId,
                  position: channel.position,
                  parent_id: channel.parent_id,
                },
              ]).catch(() => {});
              setDragChannelId(null);
            }
          }}
        >
          <button
            type="button"
            className={[
              "channel-row",
              active ? "channel-row-active" : "",
              voiceConnectedHere ? "channel-row-voice-active" : "",
              locked ? "channel-row-locked" : "",
              unread ? "channel-row-unread" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            onClick={(e) => {
              if (isVoice) {
                if (locked) return;
                if (voiceConnectedHere) {
                  onOpenCallStage();
                } else {
                  onJoinVoiceChannel(guild.id, channel.id, channel.name);
                }
                return;
              }
              if (e.shiftKey && !locked && onOpenChannelSplit) {
                e.preventDefault();
                onOpenChannelSplit(channel.id);
                return;
              }
              onSelectChannel(channel.id, e.ctrlKey || e.metaKey);
            }}
            onMouseEnter={() => {
              if (!locked && !isVoice) schedulePrefetch(channel.id);
            }}
            onMouseLeave={cancelPrefetch}
            onAuxClick={(e) => {
              if (!isVoice && e.button === 1) {
                e.preventDefault();
                onSelectChannel(channel.id, true);
              }
            }}
            onContextMenu={(e) => {
              if (onOpenChannelContextMenu) {
                e.preventDefault();
                onOpenChannelContextMenu(e, channel);
              }
            }}
            title={
              locked
                ? `${channel.name} (Hidden channel — no permission)`
                : isVoice
                  ? voiceConnectedHere
                    ? `Connected to ${channel.name} — click to open Call Stage`
                    : `Join voice channel ${channel.name}`
                  : `${channel.name} (Middle-click or Ctrl+Click for new tab)`
            }
          >
            {unread && <span className="channel-unread-dot" aria-hidden="true" />}
            <span className="channel-hash" aria-hidden="true">
              {locked ? (
                <IconLock size={14} />
              ) : channel.kind === 13 ? (
                <IconSignal size={14} />
              ) : channel.kind === 2 ? (
                <IconVolume size={14} />
              ) : channel.kind === 5 ? (
                <IconMegaphone size={14} />
              ) : (
                <IconHash size={14} />
              )}
            </span>
            <span className="channel-name">{channel.name}</span>
            {isVoice && voiceUsers.length > 0 && (
              <span className="voice-channel-count">{voiceUsers.length}</span>
            )}
            {mentions > 0 && (
              <span className="count-pill count-pill-mention">
                {mentions > 99 ? "99+" : mentions}
              </span>
            )}
          </button>

          {isVoice && voiceUsers.length > 0 && (
            <div className="voice-channel-users">
              {voiceUsers.map((vs) => {
                const speaking = Boolean(speakingUsers[vs.user_id]);
                const uname = vs.user
                  ? displayNameOf(vs.user)
                  : vs.user_id === currentUser.id
                    ? displayNameOf(currentUser)
                    : `User ${vs.user_id.slice(-4)}`;
                const avatar =
                  vs.user?.avatar_url ??
                  (vs.user_id === currentUser.id ? currentUser.avatar_url : null);
                return (
                  <div
                    key={vs.user_id}
                    className={`voice-channel-user-row ${speaking ? "is-speaking" : ""}`}
                    draggable={canMoveVoice}
                    onDragStart={(e) => {
                      if (!canMoveVoice) return;
                      e.stopPropagation();
                      e.dataTransfer.setData(
                        "text/x-voice-user",
                        JSON.stringify({ userId: vs.user_id, guildId: guild.id })
                      );
                    }}
                    onClick={() => {
                      if (vs.user) onOpenUserProfile(vs.user, guild.id);
                    }}
                    onContextMenu={(e) => {
                      if (vs.user_id === currentUser.id && !canMoveVoice && !canMuteVoice && !canDeafenVoice) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setVoiceUserMenu({
                        x: Math.min(e.clientX, window.innerWidth - 250),
                        y: Math.min(e.clientY, window.innerHeight - 280),
                        userId: vs.user_id,
                        name: uname,
                        user: vs.user,
                        guildId: guild.id,
                        voiceState: vs,
                      });
                    }}
                    title={
                      canMoveVoice
                        ? `${uname} (Drag to another voice channel to move · Right-click for audio & moderation)`
                        : vs.user_id === currentUser.id
                          ? uname
                          : `${uname} (Right-click for 0%–400% clean volume boost & mute)`
                    }
                  >
                    <span className={`voice-mini-avatar-wrap ${speaking ? "is-speaking" : ""}`}>
                      {avatar ? (
                        <img src={avatar} alt="" className="voice-mini-avatar" />
                      ) : (
                        <span className="voice-mini-avatar-fallback">
                          {uname.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span className="voice-mini-name">{uname}</span>
                    <span className="voice-mini-flags">
                      {vs.self_stream && <span className="voice-mini-live">LIVE</span>}
                      {vs.self_video && <IconVideo size={11} />}
                      {vs.mute ? (
                        <span className="voice-flag-server-mod" title="Server Muted">
                          <IconMicOff size={11} />
                        </span>
                      ) : vs.self_mute ? (
                        <IconMicOff size={11} />
                      ) : null}
                      {vs.deaf ? (
                        <span className="voice-flag-server-mod" title="Server Deafened">
                          <IconDeafen size={11} />
                        </span>
                      ) : vs.self_deaf ? (
                        <IconDeafen size={11} />
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        key={`guild-${guild.id}`}
        ref={sidebarScrollRef}
        className="sidebar-scroll"
      >
        {uncategorized.length > 0 && (
          <div className="channel-group">
            {uncategorized.map(renderChannelRow)}
          </div>
        )}

        {categories.map((cat) => {
          const children = textChannels.filter((c) => c.parent_id === cat.id);
          if (children.length === 0) return null;
          const collapsed = Boolean(collapsedCategories[cat.id]);

          return (
            <div className="channel-group" key={cat.id}>
              <button
                type="button"
                className="category-header"
                onClick={() => toggleCategory(cat.id)}
                aria-expanded={!collapsed}
              >
                <span className="category-caret" aria-hidden="true">
                  {collapsed ? "▸" : "▾"}
                </span>
                <span className="category-name">{cat.name}</span>
              </button>
              {!collapsed && children.map(renderChannelRow)}
            </div>
          );
        })}
      </div>
    );
  }

  function renderFavoritesSidebar() {
    const empty =
      favoriteGuilds.length === 0 &&
      favoriteGroups.length === 0 &&
      favoriteDirects.length === 0;

    return (
      <div key="favorites" ref={sidebarScrollRef} className="sidebar-scroll">
        {empty ? (
          <div className="sidebar-empty fav-empty">
            <span className="fav-empty-star" aria-hidden="true">
              <IconStar size={26} />
            </span>
            <p>
              Right-click any server, group, or DM and choose{" "}
              <strong>Add to Favorites</strong> to pin it here.
            </p>
          </div>
        ) : (
          <>
            {favoriteGuilds.length > 0 && (
              <>
                <div className="sidebar-section-header">
                  <span>FAVORITE SERVERS — {favoriteGuilds.length}</span>
                </div>
                {favoriteGuilds.map((g) => (
                  <div className="dm-row-wrap" key={g.id}>
                    <button
                      type="button"
                      className="dm-row"
                      onClick={(e) =>
                        onSelectGuild(g.id, e.ctrlKey || e.metaKey)
                      }
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onSelectGuild(g.id, true);
                        }
                      }}
                    >
                      <span className="dm-avatar-wrap">
                        {g.icon_url ? (
                          <img
                            className="dm-avatar fav-guild-avatar"
                            src={g.icon_url}
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          <span className="dm-avatar-fallback fav-guild-avatar">
                            {g.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </span>
                      <span className="dm-meta">
                        <span className="dm-title">{g.name}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="fav-row-unstar"
                      onClick={() => onToggleFavoriteGuild(g.id)}
                      title="Remove from Favorites"
                      aria-label={`Remove ${g.name} from Favorites`}
                    >
                      <IconStar size={14} filled />
                    </button>
                  </div>
                ))}
              </>
            )}

            {favoriteGroups.length > 0 && (
              <>
                <div className="sidebar-section-header">
                  <span>FAVORITE GROUPS — {favoriteGroups.length}</span>
                </div>
                {favoriteGroups.map((dm) => renderDmRow(dm, false, true))}
              </>
            )}

            {favoriteDirects.length > 0 && (
              <>
                <div className="sidebar-section-header">
                  <span>FAVORITE DMS — {favoriteDirects.length}</span>
                </div>
                {favoriteDirects.map((dm) => renderDmRow(dm, false, true))}
              </>
            )}
          </>
        )}
      </div>
    );
  }

  function renderHomeSidebar() {
    const dmsList = favoritesPlugin ? unpinnedDms : regularDms;

    return (
      <div key="home" ref={sidebarScrollRef} className="sidebar-scroll">
        {settings.layout.sidebarSectionOrder.map((sec) => {
          if (sec === "friends") {
            return (
              <button
                key="friends"
                type="button"
                data-edit-item="sidebar:friends"
                className={
                  showingFriends
                    ? "home-nav-row home-nav-row-active"
                    : "home-nav-row"
                }
                onClick={onSelectFriends}
              >
                <span className="home-nav-icon" aria-hidden="true">
                  <IconUsers size={20} />
                </span>
                <span className="home-nav-label">Friends</span>
                {pendingCount > 0 && (
                  <span className="count-pill count-pill-mention count-pill-nav">
                    {pendingCount > 99 ? "99+" : pendingCount}
                  </span>
                )}
              </button>
            );
          }

          if (sec === "requests") {
            return (
              <button
                key="requests"
                type="button"
                data-edit-item="sidebar:requests"
                className={
                  showingRequests
                    ? "home-nav-row home-nav-row-active"
                    : "home-nav-row"
                }
                onClick={onSelectRequests}
              >
                <span className="home-nav-icon" aria-hidden="true">
                  <IconMail size={20} />
                </span>
                <span className="home-nav-label">Message Requests</span>
                {messageRequestCount > 0 && (
                  <span className="count-pill count-pill-mention count-pill-nav">
                    {messageRequestCount > 99 ? "99+" : messageRequestCount}
                  </span>
                )}
              </button>
            );
          }

          if (sec === "nitro") {
            if (!settings.declutter.showNitroTab) return null;
            return (
              <button
                key="nitro"
                type="button"
                data-edit-item="sidebar:nitro"
                className={
                  showingNitro
                    ? "home-nav-row home-nav-row-nitro home-nav-row-active"
                    : "home-nav-row home-nav-row-nitro"
                }
                onClick={onSelectNitro}
              >
                <span className="home-nav-icon" aria-hidden="true">
                  <IconNitro size={19} />
                </span>
                <span className="home-nav-label">Nitro</span>
              </button>
            );
          }

          if (sec === "pinned") {
            if (!favoritesPlugin || pinnedDms.length === 0) return null;
            return (
              <div key="pinned" data-edit-item="sidebar:pinned">
                <div className="sidebar-section-header">
                  <span>PINNED — {pinnedDms.length}</span>
                </div>
                {pinnedDms.map((dm) => renderDmRow(dm, true))}
              </div>
            );
          }

          if (sec === "dms") {
            return (
              <div key="dms" data-edit-item="sidebar:dms">
                <div className="sidebar-section-header">
                  <span>DIRECT MESSAGES</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={onOpenGroupModal}
                    title="Create Group DM"
                    aria-label="Create Group DM"
                  >
                    +
                  </button>
                </div>

                {isInitialLoading ? (
                  <div className="sidebar-skeletons" aria-busy="true">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="skel-dm-row">
                        <span className="skel-circle" />
                        <span
                          className={
                            i % 2 === 0
                              ? "skel-line skel-w-60"
                              : "skel-line skel-w-75"
                          }
                        />
                      </div>
                    ))}
                  </div>
                ) : dmsList.length === 0 &&
                  (!favoritesPlugin || pinnedDms.length === 0) ? (
                  <div className="sidebar-empty">
                    <span>No conversations yet</span>
                  </div>
                ) : (
                  dmsList.map((dm) => renderDmRow(dm, false))
                )}
              </div>
            );
          }

          return null;
        })}
      </div>
    );
  }

  const selfEff = resolveEffectiveUser(
    currentUser,
    profileOverrides,
    localThemesEnabled
  );
  const displayName = selfEff.displayName;
  const handle = handleOf(currentUser);
  const otherAccounts = savedAccounts.filter((a) => a.id !== currentUser.id);

  return (
    <aside
      className="sidebar"
      data-edit-zone="sidebar"
      aria-label={
        showingFavorites
          ? "Favorites"
          : selectedGuild
          ? selectedGuild.name
          : "Direct Messages"
      }
    >
      <header className="pane-header sidebar-header">
        {!selectedGuild && !showingFavorites ? (
          /* Screenshot 3: Top "Find or start a conversation" quick-switcher button */
          <button
            type="button"
            className="quick-find-btn"
            onClick={onOpenQuickSwitcher}
            title="Quick Switcher (Ctrl+K)"
          >
            Find or start a conversation
          </button>
        ) : (
          <>
            <span className="sidebar-heading sidebar-heading-with-icon">
              {showingFavorites ? (
                <>
                  <IconStar size={15} filled />
                  <span>Favorites</span>
                </>
              ) : (
                selectedGuild?.name
              )}
            </span>
            {selectedGuild && showHiddenPlugin && hiddenCount > 0 && (
              <button
                type="button"
                className={
                  showHiddenChannels
                    ? "hidden-ch-toggle hidden-ch-toggle-on"
                    : "hidden-ch-toggle"
                }
                onClick={onToggleShowHidden}
                title={
                  showHiddenChannels
                    ? `Showing ${hiddenCount} locked/hidden channel${
                        hiddenCount === 1 ? "" : "s"
                      } (click to hide)`
                    : `Show ${hiddenCount} locked/hidden channel${
                        hiddenCount === 1 ? "" : "s"
                      }`
                }
              >
                <IconLock size={11} />
                <span>{hiddenCount}</span>
              </button>
            )}
          </>
        )}
      </header>

      {showingFavorites
        ? renderFavoritesSidebar()
        : selectedGuild
        ? renderServerChannels(selectedGuild)
        : renderHomeSidebar()}

      {voiceDiag && voiceDiag.state !== "disconnected" && (
        <div className="voice-connection-bar" role="region" aria-label="Voice Connection">
          <div className="voice-conn-top">
            <button
              type="button"
              className="voice-conn-info"
              onClick={onOpenCallStage}
              title={`Voice ${voiceDiag.state} · Ping: ${voiceDiag.ping_ms ?? "—"} ms · Loss: ${voiceDiag.packet_loss_pct.toFixed(1)}% · ${voiceDiag.codec} (${voiceDiag.bitrate_kbps} kbps) · ${voiceDiag.encryption_mode ?? "AEAD"}`}
            >
              <span
                className={`voice-conn-status-row is-${
                  voiceDiag.state === "connected"
                    ? voiceDiag.ping_ms != null && voiceDiag.ping_ms > 150
                      ? "warn"
                      : "good"
                    : voiceDiag.state === "error"
                      ? "error"
                      : "connecting"
                }`}
              >
                <IconSignal size={13} />
                <strong>
                  {voiceDiag.state === "connected"
                    ? "Voice Connected"
                    : voiceDiag.state === "reconnecting"
                      ? "Reconnecting…"
                      : voiceDiag.state === "error"
                        ? "Voice Error"
                        : "Connecting…"}
                </strong>
                {voiceDiag.ping_ms != null && (
                  <span className="voice-conn-ping">{voiceDiag.ping_ms} ms</span>
                )}
              </span>
              <span className="voice-conn-channel">
                {voiceDiag.channel_name || "Voice Channel"}
              </span>
            </button>
            <button
              type="button"
              className={`voice-conn-stage-pill ${showingCallStage ? "is-active" : ""}`}
              onClick={onOpenCallStage}
              title={showingCallStage ? "Return to chat" : "View Call Stage"}
            >
              {showingCallStage ? "Chat" : "View Call"}
            </button>
            <button
              type="button"
              className="voice-conn-hangup"
              onClick={onDisconnectVoice}
              title="Disconnect from voice"
              aria-label="Disconnect from voice"
            >
              <IconPhoneOff size={15} />
            </button>
          </div>
          <div className="voice-conn-actions">
            <button
              type="button"
              className={`voice-bar-btn ${voiceDiag.self_mute ? "is-danger" : ""}`}
              onClick={onToggleVoiceMute}
              title={voiceDiag.self_mute ? "Unmute" : "Mute"}
            >
              {voiceDiag.self_mute ? <IconMicOff size={14} /> : <IconMic size={14} />}
            </button>
            <button
              type="button"
              className={`voice-bar-btn ${voiceDiag.self_deaf ? "is-danger" : ""}`}
              onClick={onToggleVoiceDeafen}
              title={voiceDiag.self_deaf ? "Undeafen" : "Deafen"}
            >
              {voiceDiag.self_deaf ? (
                <IconDeafen size={14} />
              ) : (
                <IconHeadphones size={14} />
              )}
            </button>
            <button
              type="button"
              className={`voice-bar-btn ${voiceDiag.self_video ? "is-active" : ""}`}
              onClick={onToggleCamera}
              title={voiceDiag.self_video ? "Turn Off Camera" : "Turn On Camera"}
            >
              <IconVideo size={14} />
            </button>
            <button
              type="button"
              className={`voice-bar-btn ${voiceDiag.self_stream ? "is-active" : ""}`}
              onClick={onOpenCallStage}
              title="Screenshare & Popouts"
            >
              <IconScreenShare size={14} />
            </button>
            <button
              type="button"
              className="voice-bar-btn"
              onClick={onToggleSoundboard}
              title="Soundboard & Voicemod"
            >
              <IconSoundboard size={14} />
            </button>
          </div>
        </div>
      )}

      {settings.declutter.showUserPanel && (
      <footer className="user-bar" data-edit-zone="user-panel" ref={switcherRef}>
        {switcherOpen && (
          <div
            className="account-switcher-popover"
            role="dialog"
            aria-label="Account & Status"
          >
            <div className="switcher-section-label">STATUS</div>
            <div className="status-mini-row">
              {(
                [
                  { id: "online", label: "Online" },
                  { id: "idle", label: "Idle" },
                  { id: "dnd", label: "DND" },
                  { id: "invisible", label: "Invis" },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={
                    ownStatus === st.id
                      ? "status-mini-btn status-mini-btn-active"
                      : "status-mini-btn"
                  }
                  onClick={() =>
                    onQuickStatusChange(st.id, customStatusDraft.trim())
                  }
                >
                  <span className={`status-dot-inline status-${st.id}`} />
                  <span>{st.label}</span>
                </button>
              ))}
            </div>
            <form
              className="status-custom-form"
              onSubmit={(e) => {
                e.preventDefault();
                onQuickStatusChange(
                  ownStatus || "online",
                  customStatusDraft.trim()
                );
              }}
            >
              <input
                type="text"
                className="text-input status-custom-input"
                value={customStatusDraft}
                onChange={(e) => setCustomStatusDraft(e.target.value)}
                placeholder="Set a custom status…"
              />
              <button type="submit" className="btn-subtle btn-compact">
                Set
              </button>
            </form>

            <div className="ctx-divider" />

            <div className="switcher-section-label">CURRENT ACCOUNT</div>
            <div className="switcher-current-row">
              <button
                type="button"
                className="switcher-profile-btn"
                onClick={() => {
                  onOpenUserProfile(currentUser, selectedGuild?.id ?? null);
                  setSwitcherOpen(false);
                }}
              >
                <img
                  className="dm-avatar"
                  src={currentUser.avatar_url}
                  alt=""
                />
                <span className="switcher-identity">
                  <span className="switcher-name">{displayName}</span>
                  <span className="switcher-handle">{handle}</span>
                </span>
                <span className="switcher-active-tag">Profile</span>
              </button>
            </div>

            {otherAccounts.length > 0 && (
              <>
                <div className="switcher-section-label">SWITCH ACCOUNT</div>
                <div className="switcher-list">
                  {otherAccounts.map((acc) => {
                    const busy = switchingAccountId === acc.id;
                    return (
                      <div key={acc.id} className="switcher-account-row">
                        <button
                          type="button"
                          className="switcher-account-btn"
                          onClick={() => {
                            setSwitcherOpen(false);
                            onSwitchAccount(acc.id);
                          }}
                          disabled={switchingAccountId !== null}
                        >
                          <img
                            className="dm-avatar"
                            src={acc.avatar_url}
                            alt=""
                          />
                          <span className="switcher-identity">
                            <span className="switcher-name">
                              {displayNameOf(acc)}
                            </span>
                            <span className="switcher-handle">
                              {busy ? "Switching…" : handleOf(acc)}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => onRemoveSavedAccount(acc.id)}
                          title="Forget saved account"
                          aria-label={`Remove ${acc.username}`}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="ctx-divider" />

            {tokenMode ? (
              <form className="switcher-token-form" onSubmit={handleTokenAdd}>
                <input
                  type="password"
                  className="text-input text-input-mono"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste account token…"
                  autoFocus
                  disabled={tokenBusy}
                />
                {tokenError && <p className="switcher-error">{tokenError}</p>}
                <div className="switcher-token-actions">
                  <button
                    type="button"
                    className="discreet-link"
                    onClick={() => {
                      setTokenMode(false);
                      setTokenError(null);
                    }}
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    className="btn-cta btn-cta-xs"
                    disabled={tokenBusy || !tokenInput.trim()}
                  >
                    {tokenBusy ? "Signing in…" : "Sign in"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="switcher-footer-actions">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    setSwitcherOpen(false);
                    onAddAccount();
                  }}
                >
                  + Add Account (Discord Login)
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => setTokenMode(true)}
                >
                  + Add Account with Token
                </button>
                <div className="ctx-divider" />
                <button
                  type="button"
                  className="ctx-item ctx-item-danger"
                  onClick={() => {
                    setSwitcherOpen(false);
                    onLogout();
                  }}
                  disabled={isLoggingOut}
                >
                  {isLoggingOut ? "Signing out…" : "Log Out"}
                </button>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className="user-bar-profile user-bar-trigger"
          onClick={() => setSwitcherOpen((prev) => !prev)}
          title="Status, profile & account switcher"
          aria-expanded={switcherOpen}
        >
          <span
            className="user-bar-avatar-wrap"
            style={
              selfEff.avatarBorderColor
                ? {
                    borderRadius: "50%",
                    boxShadow: `0 0 0 2px ${selfEff.avatarBorderColor}`,
                  }
                : undefined
            }
          >
            <img
              className="user-bar-avatar"
              src={selfEff.avatarUrl}
              alt=""
            />
            <span
              className={`presence-dot ${
                gatewayState === "error"
                  ? "presence-dnd"
                  : ownStatus === "dnd"
                    ? "presence-dnd"
                    : ownStatus === "idle"
                      ? "presence-idle"
                      : ownStatus === "invisible"
                        ? "presence-offline"
                        : "presence-online"
              }`}
              title={`Status: ${ownStatus || "online"} · Gateway: ${gatewayState}`}
            />
          </span>
          <div className="user-bar-identity">
            <span
              className="user-bar-name"
              style={selfEff.nameColor ? { color: selfEff.nameColor } : undefined}
            >
              {displayName}
            </span>
            <span className="user-bar-handle">
              {ownCustomStatus || handle}
            </span>
          </div>
          <span className="user-bar-caret" aria-hidden="true">
            {switcherOpen ? "▾" : "▴"}
          </span>
        </button>

        <button
          type="button"
          className="user-bar-gear-btn"
          onClick={onOpenSettings}
          title={`User Settings (${settings.keybinds.openSettings})`}
          aria-label="User Settings"
        >
          <IconSettings size={17} />
        </button>
      </footer>
      )}

      {/* Right-click Voice Participant Volume Boost (0%–400%) & Local Mute Popover */}
      {voiceUserMenu && (() => {
        const pref = settings.voiceVideo.userVolumes[voiceUserMenu.userId] ?? {
          volume: 1.0,
          muted: false,
        };
        return (
          <div
            ref={voiceUserMenuRef}
            className="voice-sidebar-vol-menu"
            style={{ left: voiceUserMenu.x, top: voiceUserMenu.y }}
            role="dialog"
            aria-label={`Audio controls for ${voiceUserMenu.name}`}
          >
            <div className="voice-sidebar-vol-head">
              <strong>{voiceUserMenu.name}</strong>
              {pref.volume > 1.01 && (
                <span className="voice-boost-pill">BOOST</span>
              )}
            </div>
            <div className="voice-slider-row">
              <span>User Volume</span>
              <span className="voice-mono">
                {Math.round(pref.volume * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={400}
              step={5}
              value={Math.round(pref.volume * 100)}
              onChange={(e) => {
                const next: UserVolumePref = {
                  volume: Number(e.target.value) / 100,
                  muted: pref.muted,
                };
                onUpdateVoiceUserVolume(voiceUserMenu.userId, next);
                setVoiceUserAudio(
                  voiceUserMenu.userId,
                  next.volume,
                  next.muted
                ).catch(() => {});
              }}
            />
            <div className="call-vol-footer-row">
              <label className="call-local-mute-row">
                <input
                  type="checkbox"
                  checked={pref.muted}
                  onChange={(e) => {
                    const next: UserVolumePref = {
                      volume: pref.volume,
                      muted: e.target.checked,
                    };
                    onUpdateVoiceUserVolume(voiceUserMenu.userId, next);
                    setVoiceUserAudio(
                      voiceUserMenu.userId,
                      next.volume,
                      next.muted
                    ).catch(() => {});
                  }}
                />
                <span>Local Mute</span>
              </label>
              {Math.round(pref.volume * 100) !== 100 && (
                <button
                  type="button"
                  className="call-vol-reset-btn"
                  onClick={() => {
                    const next: UserVolumePref = {
                      volume: 1.0,
                      muted: pref.muted,
                    };
                    onUpdateVoiceUserVolume(voiceUserMenu.userId, next);
                    setVoiceUserAudio(
                      voiceUserMenu.userId,
                      1.0,
                      next.muted
                    ).catch(() => {});
                  }}
                >
                  100%
                </button>
              )}
            </div>
            {(canMoveVoice || canMuteVoice || canDeafenVoice) && selectedGuild && (
              <>
                <div className="ctx-divider" />
                <div className="voice-mod-section">
                  {canMoveVoice && (
                    <select
                      className="text-input"
                      style={{ height: 28, fontSize: 12 }}
                      defaultValue=""
                      onChange={(e) => {
                        const targetCh = e.target.value;
                        if (!targetCh) return;
                        void modifyGuildMemberVoice({
                          guildId: voiceUserMenu.guildId,
                          userId: voiceUserMenu.userId,
                          moveToChannel: targetCh,
                        }).catch((err) => console.error(formatError(err)));
                        setVoiceUserMenu(null);
                      }}
                    >
                      <option value="" disabled>
                        Move to Voice Channel…
                      </option>
                      {selectedGuild.channels
                        .filter((c) => c.kind === 2 || c.kind === 13)
                        .map((vc) => (
                          <option key={vc.id} value={vc.id}>
                            {vc.name}
                          </option>
                        ))}
                    </select>
                  )}
                  {canMuteVoice && (
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        void modifyGuildMemberVoice({
                          guildId: voiceUserMenu.guildId,
                          userId: voiceUserMenu.userId,
                          mute: !voiceUserMenu.voiceState.mute,
                        }).catch(() => {});
                        setVoiceUserMenu(null);
                      }}
                    >
                      {voiceUserMenu.voiceState.mute
                        ? "Remove Server Mute"
                        : "Server Mute"}
                    </button>
                  )}
                  {canDeafenVoice && (
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        void modifyGuildMemberVoice({
                          guildId: voiceUserMenu.guildId,
                          userId: voiceUserMenu.userId,
                          deaf: !voiceUserMenu.voiceState.deaf,
                        }).catch(() => {});
                        setVoiceUserMenu(null);
                      }}
                    >
                      {voiceUserMenu.voiceState.deaf
                        ? "Remove Server Deafen"
                        : "Server Deafen"}
                    </button>
                  )}
                  {canMoveVoice && (
                    <button
                      type="button"
                      className="ctx-item ctx-item-danger"
                      onClick={() => {
                        void modifyGuildMemberVoice({
                          guildId: voiceUserMenu.guildId,
                          userId: voiceUserMenu.userId,
                          disconnect: true,
                        }).catch(() => {});
                        setVoiceUserMenu(null);
                      }}
                    >
                      Disconnect from Voice
                    </button>
                  )}
                </div>
              </>
            )}

            {voiceUserMenu.user && (
              <button
                type="button"
                className="ctx-item"
                style={{ marginTop: 4 }}
                onClick={() => {
                  const u = voiceUserMenu.user!;
                  const gid = voiceUserMenu.guildId;
                  setVoiceUserMenu(null);
                  onOpenUserProfile(u, gid);
                }}
              >
                View Profile
              </button>
            )}
          </div>
        );
      })()}
    </aside>
  );
});
