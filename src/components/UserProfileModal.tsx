import { useEffect, useMemo, useRef, useState } from "react";
import {
  GuildSummary,
  ProfileOverridesMap,
  Relationship,
  UserActivity,
  UserProfile,
  UserSummary,
  banGuildMember,
  displayNameOf,
  formatError,
  getUserProfile,
  handleOf,
  kickGuildMember,
  setMemberNickname,
  snowflakeCreatedAt,
  timeoutGuildMember,
} from "../lib/api";
import {
  PERM,
  computeGuildPermissions,
  hasPerm,
} from "../utils/permissions";
import { resolveEffectiveUser } from "../lib/settings";
import { renderMessageContent } from "./ChatView";
import { IconPin } from "./Icons";

function presenceLabel(status?: string): string {
  switch (status) {
    case "online":
      return "Online";
    case "idle":
      return "Idle";
    case "dnd":
      return "Do Not Disturb";
    default:
      return "Offline";
  }
}

function presenceDotClass(status?: string): string {
  switch (status) {
    case "online":
      return "status-dot status-online";
    case "idle":
      return "status-dot status-idle";
    case "dnd":
      return "status-dot status-dnd";
    default:
      return "status-dot status-offline";
  }
}

function activityVerb(kind: number): string {
  switch (kind) {
    case 0:
      return "Playing";
    case 1:
      return "Streaming";
    case 2:
      return "Listening to";
    case 3:
      return "Watching";
    case 5:
      return "Competing in";
    default:
      return "";
  }
}

function accentHex(color: number | null | undefined): string {
  if (!color || color === 0) return "#1e2a4a";
  return `#${color.toString(16).padStart(6, "0")}`;
}

interface UserProfileModalProps {
  user: UserSummary;
  guildId: string | null;
  currentUserId: string;
  presence?: string;
  activities?: UserActivity[];
  guilds: GuildSummary[];
  relationship?: Relationship | null;
  note?: string;
  friendNickname?: string;
  profileOverrides?: ProfileOverridesMap;
  localThemesEnabled?: boolean;
  showCopyId?: boolean;
  onCustomizeLocally?: (user: UserSummary) => void;
  onSaveNote?: (userId: string, note: string) => void;
  onClose: () => void;
  onMessageUser: (userId: string) => void;
  onAddFriend: (username: string) => void;
  onRemoveFriend: (userId: string) => void;
  onSelectGuild: (guildId: string) => void;
}

export function UserProfileModal({
  user,
  guildId,
  currentUserId,
  presence,
  activities = [],
  guilds,
  relationship,
  note = "",
  friendNickname,
  profileOverrides = {},
  localThemesEnabled = true,
  showCopyId = true,
  onCustomizeLocally,
  onSaveNote,
  onClose,
  onMessageUser,
  onAddFriend,
  onRemoveFriend,
  onSelectGuild,
}: UserProfileModalProps) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"about" | "mutuals">("about");
  const [noteDraft, setNoteDraft] = useState(note);

  useEffect(() => {
    setNoteDraft(note);
  }, [note, user.id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setProfile(null);
    setTab("about");

    void getUserProfile(user.id, guildId)
      .then((res) => {
        if (!cancelled) setProfile(res);
      })
      .catch((err) => {
        if (!cancelled) setError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user.id, guildId]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const resolvedUser = profile?.user ?? user;
  const isSelf = resolvedUser.id === currentUserId;
  const isFriend = relationship?.kind === 1;
  const isPending = relationship?.kind === 3 || relationship?.kind === 4;
  const eff = resolveEffectiveUser(
    resolvedUser,
    profileOverrides,
    localThemesEnabled
  );
  const localOv = eff.override;
  const effectiveBanner = localOv?.bannerUrl || profile?.banner_url || null;
  const modalThemeStyle =
    localOv?.themePrimary && localOv?.themeAccent
      ? {
          background: `linear-gradient(180deg, ${localOv.themePrimary} 0%, ${localOv.themeAccent}40 100%)`,
        }
      : undefined;

  const createdDate = useMemo(
    () => snowflakeCreatedAt(resolvedUser.id),
    [resolvedUser.id]
  );

  const customStatus = useMemo(
    () => activities.find((a) => a.kind === 4) ?? null,
    [activities]
  );

  const richActivities = useMemo(
    () => activities.filter((a) => a.kind !== 4),
    [activities]
  );

  const mutualGuildEntries = useMemo(() => {
    if (!profile) return [];
    const guildMap = new Map(guilds.map((g) => [g.id, g]));
    return profile.mutual_guilds
      .map((mg) => {
        const g = guildMap.get(mg.id);
        return g ? { guild: g, nick: mg.nick } : null;
      })
      .filter((x): x is { guild: GuildSummary; nick: string | null } =>
        Boolean(x)
      );
  }, [profile, guilds]);

  function copyText(key: string, text: string) {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    });
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Profile of ${displayNameOf(resolvedUser)}`}
      onClick={onClose}
    >
      <div
        className="profile-modal"
        style={modalThemeStyle}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="profile-banner"
          style={
            effectiveBanner
              ? { backgroundImage: `url(${effectiveBanner})` }
              : { backgroundColor: accentHex(profile?.accent_color) }
          }
        >
          <button
            type="button"
            className="profile-close-btn"
            onClick={onClose}
            aria-label="Close profile"
          >
            ×
          </button>
        </div>

        <div className="profile-top-row">
          <div
            className="profile-avatar-ring"
            style={
              eff.avatarBorderColor
                ? { boxShadow: `0 0 0 3px ${eff.avatarBorderColor}` }
                : undefined
            }
          >
            <img
              className="profile-avatar-lg"
              src={eff.avatarUrl}
              alt=""
            />
            <span
              className={presenceDotClass(presence)}
              title={presenceLabel(presence)}
            />
          </div>

          <div className="profile-top-actions">
            {!isSelf && (
              <>
                <button
                  type="button"
                  className="btn-cta btn-cta-xs"
                  onClick={() => {
                    onMessageUser(resolvedUser.id);
                    onClose();
                  }}
                >
                  Message
                </button>
                {isFriend ? (
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() => onRemoveFriend(resolvedUser.id)}
                  >
                    Remove Friend
                  </button>
                ) : isPending ? (
                  <span className="profile-rel-pill">Pending</span>
                ) : (
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() => onAddFriend(resolvedUser.username)}
                  >
                    Add Friend
                  </button>
                )}
              </>
            )}
            {onCustomizeLocally && (
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => {
                  onClose();
                  onCustomizeLocally(resolvedUser);
                }}
                title="Customize this user's appearance locally (client-side only)"
              >
                Customize Locally
              </button>
            )}
            {showCopyId && (
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => copyText("id", resolvedUser.id)}
                title="Copy Discord User ID"
              >
                {copiedKey === "id" ? "Copied ID" : "Copy ID"}
              </button>
            )}
          </div>
        </div>

        <div className="profile-identity">
          <div className="profile-name-row">
            <h2
              className="profile-display-name"
              style={eff.nameColor ? { color: eff.nameColor } : undefined}
            >
              {localOv?.displayName || friendNickname || displayNameOf(resolvedUser)}
            </h2>
            {(localOv?.displayName || friendNickname) && (
              <span className="profile-rel-pill">
                aka {displayNameOf(resolvedUser)}
              </span>
            )}
            {eff.customBadge && (
              <span className="local-badge-chip">{eff.customBadge}</span>
            )}
            {profile?.badges && profile.badges.length > 0 && (
              <div className="profile-badges" aria-label="Badges">
                {profile.badges.map((b) => (
                  <img
                    key={b.id}
                    className="profile-badge-icon"
                    src={b.icon_url}
                    alt={b.description}
                    title={b.description}
                    loading="lazy"
                  />
                ))}
              </div>
            )}
          </div>

          <div className="profile-handle-row">
            <button
              type="button"
              className="profile-handle-copy"
              onClick={() => copyText("handle", resolvedUser.username)}
              title="Click to copy username"
            >
              {handleOf(resolvedUser)}
              {copiedKey === "handle" ? " · Copied" : ""}
            </button>
            {profile?.pronouns && (
              <>
                <span className="profile-dot-sep">·</span>
                <span className="profile-pronouns">{profile.pronouns}</span>
              </>
            )}
            <span className="profile-dot-sep">·</span>
            <span className="profile-status-text">
              {presenceLabel(presence)}
            </span>
          </div>

          {customStatus && (customStatus.state || customStatus.emoji) && (
            <div className="profile-custom-status">
              {customStatus.emoji && <span>{customStatus.emoji}</span>}
              {customStatus.state && <span>{customStatus.state}</span>}
            </div>
          )}
        </div>

        <div className="profile-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "about"}
            className={
              tab === "about" ? "profile-tab profile-tab-active" : "profile-tab"
            }
            onClick={() => setTab("about")}
          >
            About
          </button>
          {!isSelf && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "mutuals"}
              className={
                tab === "mutuals"
                  ? "profile-tab profile-tab-active"
                  : "profile-tab"
              }
              onClick={() => setTab("mutuals")}
            >
              Mutuals
              {(profile?.mutual_guilds.length ?? 0) > 0
                ? ` (${profile?.mutual_guilds.length})`
                : ""}
            </button>
          )}
        </div>

        <div className="profile-body">
          {tab === "about" ? (
            <>
              {loading && (
                <div className="profile-skeleton-block" aria-busy="true">
                  <div className="skel-line skel-w-60" />
                  <div className="skel-line skel-w-90" />
                </div>
              )}

              {error && !loading && (
                <p className="profile-note-muted">
                  Basic profile shown ({error}).
                </p>
              )}

              {profile?.bio && (
                <section className="profile-section">
                  <h3 className="profile-section-title">ABOUT ME</h3>
                  <div
                    className={
                      localOv?.bioStyle === "mono"
                        ? "profile-bio profile-bio-mono"
                        : localOv?.bioStyle === "accent"
                          ? "profile-bio profile-bio-accent"
                          : "profile-bio"
                    }
                  >
                    {renderMessageContent(profile.bio, new Map())}
                  </div>
                </section>
              )}

              {localOv?.localNote && (
                <section className="profile-section">
                  <h3 className="profile-section-title">
                    LOCAL OVERRIDE NOTE
                  </h3>
                  <p className="profile-bio">{localOv.localNote}</p>
                </section>
              )}

              {richActivities.length > 0 && (
                <section className="profile-section">
                  <h3 className="profile-section-title">ACTIVITY</h3>
                  <div className="profile-activities">
                    {richActivities.map((act, idx) => (
                      <div key={idx} className="profile-activity-card">
                        <div className="profile-activity-header">
                          {activityVerb(act.kind)}{" "}
                          <strong>{act.name}</strong>
                        </div>
                        {act.details && (
                          <div className="profile-activity-sub">
                            {act.details}
                          </div>
                        )}
                        {act.state && (
                          <div className="profile-activity-sub">
                            {act.state}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              <section className="profile-section">
                <h3 className="profile-section-title">MEMBER SINCE</h3>
                <div className="profile-meta-row">
                  <span>
                    {createdDate
                      ? createdDate.toLocaleDateString([], {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        })
                      : "Unknown"}
                  </span>
                  {profile?.premium_since && (
                    <span className="profile-nitro-pill">Nitro</span>
                  )}
                </div>
              </section>

              {onSaveNote && (
                <section className="profile-section">
                  <h3 className="profile-section-title">
                    NOTE (ONLY VISIBLE TO YOU)
                  </h3>
                  <textarea
                    className="text-input profile-note-input"
                    rows={2}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onBlur={() => {
                      if (noteDraft !== note) {
                        onSaveNote(resolvedUser.id, noteDraft);
                      }
                    }}
                    placeholder="Click to add a private note…"
                  />
                </section>
              )}
            </>
          ) : (
            <div className="profile-mutuals">
              {typeof profile?.mutual_friends_count === "number" && (
                <div className="profile-mutual-stat">
                  <strong>{profile.mutual_friends_count}</strong> Mutual Friend
                  {profile.mutual_friends_count === 1 ? "" : "s"}
                </div>
              )}

              {mutualGuildEntries.length === 0 ? (
                <p className="profile-note-muted">No mutual servers found.</p>
              ) : (
                <div className="profile-mutual-list">
                  {mutualGuildEntries.map(({ guild, nick }) => (
                    <button
                      key={guild.id}
                      type="button"
                      className="profile-mutual-row"
                      onClick={() => {
                        onSelectGuild(guild.id);
                        onClose();
                      }}
                    >
                      {guild.icon_url ? (
                        <img
                          className="profile-mutual-icon"
                          src={guild.icon_url}
                          alt=""
                        />
                      ) : (
                        <span className="profile-mutual-fallback">
                          {guild.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                      <span className="profile-mutual-meta">
                        <span className="profile-mutual-name">{guild.name}</span>
                        {nick && (
                          <span className="profile-mutual-nick">
                            aka {nick}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// --- Full Discord-Style User & DM Right-Click Context Menu (Screenshot 1) ---

export interface UserContextMenuState {
  x: number;
  y: number;
  user: UserSummary | null;
  dmChannelId?: string | null;
  dmTitle?: string | null;
  isGroupDm?: boolean;
  channelId?: string | null;
  guildId: string | null;
  canMention: boolean;
}

interface UserContextMenuProps {
  menu: UserContextMenuState;
  currentUserId: string;
  guilds: GuildSummary[];
  relationship?: Relationship | null;
  isPinnedDm?: boolean;
  isFavoriteDm?: boolean;
  isUnreadDm?: boolean;
  isMutedDm?: boolean;
  isIgnoredUser?: boolean;
  showCopyId?: boolean;
  onCustomizeLocally?: (user: UserSummary) => void;
  onClose: () => void;
  onMarkDmRead?: (channelId: string) => void;
  onTogglePinDm?: (channelId: string) => void;
  onOpenDmInNewTab?: (channelId: string) => void;
  onViewProfile: (user: UserSummary, guildId: string | null) => void;
  onMessageUser: (userId: string) => void;
  onStartCallNotice: (label: string) => void;
  onEditNote: (user: UserSummary) => void;
  onEditFriendNickname: (user: UserSummary) => void;
  onCloseDm?: (channelId: string) => void;
  onInviteUserToGuild: (userId: string, guildId: string) => void;
  onMentionUser?: (user: UserSummary) => void;
  onAddFriend: (username: string) => void;
  onRemoveFriend: (userId: string) => void;
  onToggleIgnoreUser: (userId: string) => void;
  onBlockUser: (userId: string) => void;
  onToggleMuteDm?: (channelId: string, muted: boolean) => void;
  onToggleFavoriteDm?: (channelId: string) => void;
  onNotify?: (msg: string) => void;
}

export function UserContextMenu({
  menu,
  currentUserId,
  guilds,
  relationship,
  isPinnedDm = false,
  isFavoriteDm = false,
  isUnreadDm = false,
  isMutedDm = false,
  isIgnoredUser = false,
  showCopyId = true,
  onCustomizeLocally,
  onClose,
  onMarkDmRead,
  onTogglePinDm,
  onOpenDmInNewTab,
  onViewProfile,
  onMessageUser,
  onStartCallNotice,
  onEditNote,
  onEditFriendNickname,
  onCloseDm,
  onInviteUserToGuild,
  onMentionUser,
  onAddFriend,
  onRemoveFriend,
  onToggleIgnoreUser,
  onBlockUser,
  onToggleMuteDm,
  onToggleFavoriteDm,
  onNotify,
}: UserContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [openSub, setOpenSub] = useState<"invite" | "mute" | null>(null);

  const user = menu.user;
  const isSelf = user?.id === currentUserId;
  const isFriend = relationship?.kind === 1;
  const dmId = menu.dmChannelId ?? null;
  const activeGuild = menu.guildId
    ? guilds.find((g) => g.id === menu.guildId) ?? null
    : null;
  const modPerms = activeGuild
    ? computeGuildPermissions(activeGuild, currentUserId)
    : 0n;
  const canKick = !isSelf && Boolean(activeGuild && user) && hasPerm(modPerms, PERM.KICK_MEMBERS);
  const canBan = !isSelf && Boolean(activeGuild && user) && hasPerm(modPerms, PERM.BAN_MEMBERS);
  const canTimeout = !isSelf && Boolean(activeGuild && user) && hasPerm(modPerms, PERM.MODERATE_MEMBERS);
  const canNick = Boolean(activeGuild && user) && hasPerm(modPerms, PERM.MANAGE_NICKNAMES);
  const effectiveChannelId = dmId ?? menu.channelId ?? null;

  const menuHeight = dmId ? 520 : 410;
  const x = Math.max(10, Math.min(menu.x, window.innerWidth - 252));
  const y = Math.max(10, Math.min(menu.y, window.innerHeight - menuHeight));

  useEffect(() => {
    function onDocMouseDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  function copyAndClose(text: string, label: string) {
    void navigator.clipboard?.writeText(text);
    onNotify?.(`Copied ${label}`);
    onClose();
  }

  const targetLabel = user
    ? `@${displayNameOf(user)}`
    : menu.dmTitle ?? "Group DM";

  return (
    <div
      ref={ref}
      className="ctx-menu ctx-menu-discord"
      style={{ left: x, top: y }}
      role="menu"
      aria-label={`Actions for ${targetLabel}`}
    >
      {/* Mark As Read */}
      {dmId && onMarkDmRead && (
        <>
          <button
            type="button"
            role="menuitem"
            className={
              isUnreadDm ? "ctx-item" : "ctx-item ctx-item-disabled"
            }
            disabled={!isUnreadDm}
            onClick={() => {
              onMarkDmRead(dmId);
              onClose();
            }}
          >
            Mark As Read
          </button>
          <div className="ctx-divider" />
        </>
      )}

      {/* Pin / Unpin DM or Group */}
      {dmId && onTogglePinDm && (
        <>
          <button
            type="button"
            role="menuitem"
            className="ctx-item ctx-item-icon"
            onClick={() => {
              onTogglePinDm(dmId);
              onClose();
            }}
          >
            <span className="ctx-leading-icon" aria-hidden="true">
              <IconPin size={14} />
            </span>
            <span>{isPinnedDm ? "Unpin" : "Pin to Top"}</span>
          </button>
          {onOpenDmInNewTab && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onOpenDmInNewTab(dmId);
                onClose();
              }}
            >
              Open in New Tab
            </button>
          )}
          <div className="ctx-divider" />
        </>
      )}

      {/* User actions */}
      {user && (
        <>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              onViewProfile(user, menu.guildId);
              onClose();
            }}
          >
            Profile
          </button>

          {onCustomizeLocally && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onCustomizeLocally(user);
                onClose();
              }}
            >
              <span className="ctx-item-stack">
                <span>Customize Locally</span>
                <span className="ctx-item-hint">Client-side only</span>
              </span>
            </button>
          )}

          {!isSelf && !dmId && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onMessageUser(user.id);
                onClose();
              }}
            >
              Message
            </button>
          )}

          {!isSelf && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onStartCallNotice(displayNameOf(user));
                onClose();
              }}
            >
              Start Call
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              onEditNote(user);
              onClose();
            }}
          >
            <span className="ctx-item-stack">
              <span>Add Note</span>
              <span className="ctx-item-hint">Only visible to you</span>
            </span>
          </button>

          {!isSelf && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onEditFriendNickname(user);
                onClose();
              }}
            >
              Add Friend Nickname
            </button>
          )}
        </>
      )}

      {dmId && onCloseDm && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={() => {
            onCloseDm(dmId);
            onClose();
          }}
        >
          {menu.isGroupDm ? "Leave Group DM" : "Close DM"}
        </button>
      )}

      {user && !isSelf && (
        <>
          <div className="ctx-divider" />

          {menu.canMention && onMentionUser && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onMentionUser(user);
                onClose();
              }}
            >
              Mention @{user.username}
            </button>
          )}

          {/* Invite to Server submenu */}
          {guilds.length > 0 && (
            <div
              className="ctx-sub-wrap"
              onMouseEnter={() => setOpenSub("invite")}
            >
              <button
                type="button"
                role="menuitem"
                className="ctx-item ctx-item-chevron"
                onClick={() =>
                  setOpenSub((s) => (s === "invite" ? null : "invite"))
                }
              >
                <span>Invite to Server</span>
                <span className="ctx-chevron">›</span>
              </button>
              {openSub === "invite" && (
                <div className="ctx-submenu ctx-submenu-scroll" role="menu">
                  {guilds.slice(0, 18).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        onInviteUserToGuild(user.id, g.id);
                        onClose();
                      }}
                    >
                      {g.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {isFriend ? (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onRemoveFriend(user.id);
                onClose();
              }}
            >
              Remove Friend
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                onAddFriend(user.username);
                onClose();
              }}
            >
              Add Friend
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              onToggleIgnoreUser(user.id);
              onClose();
            }}
          >
            {isIgnoredUser ? "Unignore" : "Ignore"}
          </button>

          <button
            type="button"
            role="menuitem"
            className="ctx-item ctx-item-danger"
            onClick={() => {
              onBlockUser(user.id);
              onClose();
            }}
          >
            Block
          </button>
        </>
      )}

      {/* Mute DM/Group */}
      {dmId && onToggleMuteDm && (
        <>
          <div className="ctx-divider" />
          <div
            className="ctx-sub-wrap"
            onMouseEnter={() => setOpenSub("mute")}
          >
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-chevron"
              onClick={() =>
                setOpenSub((s) => (s === "mute" ? null : "mute"))
              }
            >
              <span>
                {isMutedDm
                  ? `Unmute ${targetLabel}`
                  : `Mute ${targetLabel}`}
              </span>
              <span className="ctx-chevron">›</span>
            </button>
            {openSub === "mute" && (
              <div className="ctx-submenu" role="menu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onToggleMuteDm(dmId, !isMutedDm);
                    onClose();
                  }}
                >
                  {isMutedDm
                    ? "Unmute Notifications"
                    : "Mute Until I Turn Back On"}
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {/* Favorites toggle */}
      {dmId && onToggleFavoriteDm && (
        <>
          <div className="ctx-divider" />
          <button
            type="button"
            role="menuitem"
            className={
              isFavoriteDm ? "ctx-item ctx-item-danger" : "ctx-item"
            }
            onClick={() => {
              onToggleFavoriteDm(dmId);
              onClose();
            }}
          >
            {isFavoriteDm ? "Remove from Favorites" : "Add to Favorites"}
          </button>
        </>
      )}

      {/* Server Moderation Actions (Permission-Gated) */}
      {activeGuild && user && (canNick || canTimeout || canKick || canBan) && (
        <>
          <div className="ctx-divider" />
          {canNick && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                const next = window.prompt(
                  `Change server nickname for ${displayNameOf(user)} (leave empty to reset):`,
                  ""
                );
                if (next !== null) {
                  void setMemberNickname(activeGuild.id, user.id, next.trim() || null)
                    .then(() => onNotify?.("Updated member nickname"))
                    .catch((e) => onNotify?.(formatError(e)));
                }
                onClose();
              }}
            >
              Change Nickname
            </button>
          )}
          {canTimeout && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-danger"
              onClick={() => {
                const pick = window.prompt(
                  `Timeout ${displayNameOf(user)} — enter seconds (60, 300, 600, 3600, 86400, 604800) or 0 to clear:`,
                  "300"
                );
                if (pick !== null) {
                  const secs = Number(pick);
                  void timeoutGuildMember(
                    activeGuild.id,
                    user.id,
                    Number.isFinite(secs) && secs > 0 ? secs : null
                  )
                    .then(() =>
                      onNotify?.(
                        secs > 0 ? `Timed out ${displayNameOf(user)}` : "Cleared timeout"
                      )
                    )
                    .catch((e) => onNotify?.(formatError(e)));
                }
                onClose();
              }}
            >
              Timeout Member…
            </button>
          )}
          {canKick && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-danger"
              onClick={() => {
                if (window.confirm(`Kick ${displayNameOf(user)} from ${activeGuild.name}?`)) {
                  void kickGuildMember(activeGuild.id, user.id)
                    .then(() => onNotify?.(`Kicked ${displayNameOf(user)}`))
                    .catch((e) => onNotify?.(formatError(e)));
                }
                onClose();
              }}
            >
              Kick {displayNameOf(user)}
            </button>
          )}
          {canBan && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-danger"
              onClick={() => {
                if (window.confirm(`Ban ${displayNameOf(user)} from ${activeGuild.name}?`)) {
                  void banGuildMember(activeGuild.id, user.id, 3600)
                    .then(() => onNotify?.(`Banned ${displayNameOf(user)}`))
                    .catch((e) => onNotify?.(formatError(e)));
                }
                onClose();
              }}
            >
              Ban {displayNameOf(user)}
            </button>
          )}
        </>
      )}

      {showCopyId && (user || effectiveChannelId) && (
        <>
          <div className="ctx-divider" />

          {user && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-id"
              onClick={() => copyAndClose(user.id, "User ID")}
            >
              <span className="ctx-id-badge" aria-hidden="true">
                ID
              </span>
              <span>Copy User ID</span>
            </button>
          )}

          {effectiveChannelId && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item ctx-item-id"
              onClick={() => copyAndClose(effectiveChannelId, "Channel ID")}
            >
              <span className="ctx-id-badge" aria-hidden="true">
                ID
              </span>
              <span>Copy Channel ID</span>
            </button>
          )}
        </>
      )}
    </div>
  );
}
