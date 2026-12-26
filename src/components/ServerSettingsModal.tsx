import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import {
  AdminRole,
  AuditLogEntry,
  ChannelSummary,
  GuildBanEntry,
  GuildInviteEntry,
  GuildSummary,
  createCustomInvite,
  createGuildChannel,
  createGuildEmoji,
  createGuildRole,
  deleteChannelOverwrite,
  deleteGuild,
  deleteGuildChannel,
  deleteGuildEmoji,
  deleteGuildRole,
  deleteGuildSticker,
  formatError,
  getGuildAuditLogs,
  getGuildBans,
  getGuildInvites,
  getGuildRolesAdmin,
  renameGuildEmoji,
  reorderGuildRoles,
  revokeInvite,
  setChannelOverwrite,
  unbanGuildMember,
  updateGuildChannel,
  updateGuildOverview,
  updateGuildRole,
} from "../lib/api";
import {
  PERM,
  PERMISSION_GROUPS,
  computeGuildPermissions,
  hasPerm,
  parsePermBits,
} from "../utils/permissions";
import { IconClose } from "./Icons";

type ServerTab =
  | "overview"
  | "roles"
  | "channels"
  | "bans"
  | "audit"
  | "invites_assets";

interface ServerSettingsModalProps {
  guild: GuildSummary;
  currentUserId: string;
  onGuildDeleted: (guildId: string) => void;
  onRefreshGuildChannels: (guildId: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

const AUDIT_ACTION_LABELS: Record<number, string> = {
  1: "Server Updated",
  10: "Channel Created",
  11: "Channel Updated",
  12: "Channel Deleted",
  13: "Channel Overwrite Created",
  14: "Channel Overwrite Updated",
  15: "Channel Overwrite Deleted",
  20: "Member Kicked",
  22: "Member Banned",
  23: "Member Unbanned",
  24: "Member Updated",
  25: "Member Role Updated",
  26: "Member Moved (Voice)",
  27: "Member Disconnected (Voice)",
  30: "Role Created",
  31: "Role Updated",
  32: "Role Deleted",
  40: "Invite Created",
  42: "Invite Deleted",
  60: "Emoji Created",
  61: "Emoji Updated",
  62: "Emoji Deleted",
  72: "Message Deleted",
};

export function ServerSettingsModal({
  guild,
  currentUserId,
  onGuildDeleted,
  onRefreshGuildChannels,
  onNotify,
  onClose,
}: ServerSettingsModalProps) {
  const perms = useMemo(
    () => computeGuildPermissions(guild, currentUserId),
    [guild, currentUserId]
  );
  const isOwner = guild.owner_id === currentUserId;
  const canManageGuild = hasPerm(perms, PERM.MANAGE_GUILD);
  const canManageRoles = hasPerm(perms, PERM.MANAGE_ROLES);
  const canManageChannels = hasPerm(perms, PERM.MANAGE_CHANNELS);
  const canBan = hasPerm(perms, PERM.BAN_MEMBERS);
  const canAudit = hasPerm(perms, PERM.VIEW_AUDIT_LOG);
  const canExpressions = hasPerm(perms, PERM.MANAGE_EMOJIS_AND_STICKERS);

  const [tab, setTab] = useState<ServerTab>("overview");

  // Overview state
  const [guildName, setGuildName] = useState(guild.name);
  const [guildDesc, setGuildDesc] = useState("");
  const [afkChannelId, setAfkChannelId] = useState<string>("");
  const [afkTimeout, setAfkTimeout] = useState<number>(300);
  const [verificationLevel, setVerificationLevel] = useState<number>(1);
  const [iconUri, setIconUri] = useState<string | null>(null);
  const [bannerUri, setBannerUri] = useState<string | null>(null);
  const [savingOverview, setSavingOverview] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [deletingGuild, setDeletingGuild] = useState(false);

  // Roles state
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [dragRoleId, setDragRoleId] = useState<string | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleColorHex, setRoleColorHex] = useState("#5865f2");
  const [roleHoist, setRoleHoist] = useState(false);
  const [roleMentionable, setRoleMentionable] = useState(false);
  const [rolePermBits, setRolePermBits] = useState<bigint>(0n);
  const [savingRole, setSavingRole] = useState(false);

  // Channels & Overwrites state
  const [selectedChId, setSelectedChId] = useState<string>(
    guild.channels[0]?.id ?? ""
  );
  const [newChName, setNewChName] = useState("");
  const [newChKind, setNewChKind] = useState<number>(0);
  const [newChParent, setNewChParent] = useState<string>("");
  const [editChName, setEditChName] = useState("");
  const [editChTopic, setEditChTopic] = useState("");
  const [editChSlowmode, setEditChSlowmode] = useState(0);
  const [editChNsfw, setEditChNsfw] = useState(false);
  const [editChBitrate, setEditChBitrate] = useState(64000);
  const [editChUserLimit, setEditChUserLimit] = useState(0);
  const [owTargetId, setOwTargetId] = useState<string>(guild.id);
  const [owAllowBits, setOwAllowBits] = useState<bigint>(0n);
  const [owDenyBits, setOwDenyBits] = useState<bigint>(0n);

  // Bans state
  const [bans, setBans] = useState<GuildBanEntry[]>([]);
  const [banSearch, setBanSearch] = useState("");
  const [loadingBans, setLoadingBans] = useState(false);

  // Audit Log state
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState<string>("");
  const [auditUserFilter, setAuditUserFilter] = useState<string>("");
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Invites & Expressions state
  const [invites, setInvites] = useState<GuildInviteEntry[]>([]);
  const [invMaxAge, setInvMaxAge] = useState<number>(86400);
  const [invMaxUses, setInvMaxUses] = useState<number>(0);
  const [newEmojiName, setNewEmojiName] = useState("");
  const [newEmojiUri, setNewEmojiUri] = useState<string | null>(null);

  const selectedChannel: ChannelSummary | null =
    guild.channels.find((c) => c.id === selectedChId) ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (selectedChannel) {
      setEditChName(selectedChannel.name);
      setEditChTopic(selectedChannel.topic ?? "");
      setEditChNsfw(false);
      setEditChSlowmode(0);
    }
  }, [selectedChannel?.id]);

  // Load tab data lazily
  useEffect(() => {
    if (tab === "roles" || tab === "channels") {
      void getGuildRolesAdmin(guild.id)
        .then((list) => {
          setRoles(list);
          if (!selectedRoleId && list.length > 0) {
            selectRole(list[0]);
          }
        })
        .catch((e) => onNotify(formatError(e)));
    }
    if (tab === "bans" && canBan) {
      setLoadingBans(true);
      void getGuildBans(guild.id)
        .then(setBans)
        .catch((e) => onNotify(formatError(e)))
        .finally(() => setLoadingBans(false));
    }
    if (tab === "audit" && canAudit) {
      void refreshAuditLogs();
    }
    if (tab === "invites_assets") {
      void getGuildInvites(guild.id)
        .then(setInvites)
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, guild.id]);

  function selectRole(r: AdminRole) {
    setSelectedRoleId(r.id);
    setRoleName(r.name);
    setRoleColorHex(`#${r.color.toString(16).padStart(6, "0")}`);
    setRoleHoist(r.hoist);
    setRoleMentionable(r.mentionable);
    setRolePermBits(parsePermBits(r.permissions));
  }

  async function refreshAuditLogs(actionStr = auditActionFilter, userStr = auditUserFilter) {
    setLoadingAudit(true);
    try {
      const actionNum = actionStr ? Number(actionStr) : null;
      const list = await getGuildAuditLogs(
        guild.id,
        Number.isFinite(actionNum) && actionNum !== null ? actionNum : null,
        userStr.trim() || null
      );
      setAuditLogs(list);
    } catch (e) {
      onNotify(formatError(e));
    } finally {
      setLoadingAudit(false);
    }
  }

  function readDataUri(
    e: ChangeEvent<HTMLInputElement>,
    cb: (uri: string) => void
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") cb(reader.result);
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveOverview(e: FormEvent) {
    e.preventDefault();
    if (savingOverview) return;
    setSavingOverview(true);
    try {
      await updateGuildOverview({
        guildId: guild.id,
        name: guildName,
        description: guildDesc || null,
        iconDataUri: iconUri,
        bannerDataUri: bannerUri,
        afkChannelId: afkChannelId || null,
        afkTimeout,
        verificationLevel,
      });
      onNotify("Server settings saved!");
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setSavingOverview(false);
    }
  }

  async function handleDeleteServer() {
    if (deleteConfirmName.trim() !== guild.name || deletingGuild) return;
    setDeletingGuild(true);
    try {
      await deleteGuild(guild.id);
      onGuildDeleted(guild.id);
      onClose();
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setDeletingGuild(false);
    }
  }

  async function handleCreateRole() {
    try {
      const created = await createGuildRole({
        guildId: guild.id,
        name: "new role",
        color: 0x5865f2,
        hoist: false,
        mentionable: false,
        permissions: "0",
      });
      setRoles((prev) => [created, ...prev]);
      selectRole(created);
      onNotify("Created new role");
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  async function handleSaveRole() {
    if (!selectedRoleId || savingRole) return;
    setSavingRole(true);
    try {
      const colorInt = parseInt(roleColorHex.replace("#", ""), 16) || 0;
      await updateGuildRole({
        guildId: guild.id,
        roleId: selectedRoleId,
        name: roleName,
        color: colorInt,
        hoist: roleHoist,
        mentionable: roleMentionable,
        permissions: rolePermBits.toString(),
      });
      setRoles((prev) =>
        prev.map((r) =>
          r.id === selectedRoleId
            ? {
                ...r,
                name: roleName,
                color: colorInt,
                hoist: roleHoist,
                mentionable: roleMentionable,
                permissions: rolePermBits.toString(),
              }
            : r
        )
      );
      onNotify("Role updated!");
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setSavingRole(false);
    }
  }

  async function handleDropRole(targetRoleId: string) {
    if (!dragRoleId || dragRoleId === targetRoleId) return;
    const from = roles.findIndex((r) => r.id === dragRoleId);
    const to = roles.findIndex((r) => r.id === targetRoleId);
    if (from < 0 || to < 0) return;
    const next = [...roles];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setRoles(next);
    setDragRoleId(null);
    const total = next.length;
    const positions = next
      .filter((r) => r.id !== guild.id)
      .map((r, idx) => ({ id: r.id, position: Math.max(1, total - idx) }));
    try {
      await reorderGuildRoles(guild.id, positions);
      onNotify("Saved role hierarchy order");
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  async function handleCreateChannel(e: FormEvent) {
    e.preventDefault();
    if (!newChName.trim()) return;
    try {
      await createGuildChannel({
        guildId: guild.id,
        name: newChName.trim(),
        kind: newChKind,
        parentId: newChParent || null,
      });
      setNewChName("");
      onRefreshGuildChannels(guild.id);
      onNotify("Channel created!");
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  async function handleSaveChannel() {
    if (!selectedChannel) return;
    try {
      await updateGuildChannel({
        channelId: selectedChannel.id,
        name: editChName,
        topic: selectedChannel.kind !== 2 ? editChTopic : null,
        nsfw: editChNsfw,
        rateLimitPerUser: selectedChannel.kind !== 2 ? editChSlowmode : null,
        bitrate: selectedChannel.kind === 2 ? editChBitrate : null,
        userLimit: selectedChannel.kind === 2 ? editChUserLimit : null,
      });
      onRefreshGuildChannels(guild.id);
      onNotify("Channel updated!");
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  const voiceChannels = guild.channels.filter((c) => c.kind === 2);
  const categories = guild.channels.filter((c) => c.kind === 4);
  const filteredBans = bans.filter(
    (b) =>
      !banSearch.trim() ||
      b.username.toLowerCase().includes(banSearch.toLowerCase()) ||
      (b.reason ?? "").toLowerCase().includes(banSearch.toLowerCase())
  );

  return (
    <div
      className="settings-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Server Settings: ${guild.name}`}
    >
      <div className="settings-shell">
        <aside className="settings-nav">
          <div className="settings-nav-section-label">
            {guild.name.toUpperCase()}
          </div>
          <button
            type="button"
            className={`settings-nav-item ${tab === "overview" ? "settings-nav-item-active" : ""}`}
            onClick={() => setTab("overview")}
          >
            Overview
          </button>
          {canManageRoles && (
            <button
              type="button"
              className={`settings-nav-item ${tab === "roles" ? "settings-nav-item-active" : ""}`}
              onClick={() => setTab("roles")}
            >
              Roles &amp; Hierarchy
            </button>
          )}
          {canManageChannels && (
            <button
              type="button"
              className={`settings-nav-item ${tab === "channels" ? "settings-nav-item-active" : ""}`}
              onClick={() => setTab("channels")}
            >
              Channels &amp; Overwrites
            </button>
          )}
          {canBan && (
            <button
              type="button"
              className={`settings-nav-item ${tab === "bans" ? "settings-nav-item-active" : ""}`}
              onClick={() => setTab("bans")}
            >
              Bans Manager
            </button>
          )}
          {canAudit && (
            <button
              type="button"
              className={`settings-nav-item ${tab === "audit" ? "settings-nav-item-active" : ""}`}
              onClick={() => setTab("audit")}
            >
              Audit Log
            </button>
          )}
          <button
            type="button"
            className={`settings-nav-item ${tab === "invites_assets" ? "settings-nav-item-active" : ""}`}
            onClick={() => setTab("invites_assets")}
          >
            Invites &amp; Expressions
          </button>
        </aside>

        <main className="settings-content">
          <div className="settings-scroll">
            <div className="settings-inner">
              {/* OVERVIEW */}
              {tab === "overview" && (
                <div className="settings-section-stack">
                  <h2 className="settings-page-title">Server Overview</h2>
                  <form
                    className="settings-card modal-form"
                    onSubmit={(e) => void handleSaveOverview(e)}
                  >
                    <label className="field-label">Server Name</label>
                    <input
                      className="text-input"
                      value={guildName}
                      disabled={!canManageGuild}
                      onChange={(e) => setGuildName(e.target.value)}
                    />
                    <label className="field-label">Description</label>
                    <input
                      className="text-input"
                      value={guildDesc}
                      disabled={!canManageGuild}
                      placeholder="Optional community description"
                      onChange={(e) => setGuildDesc(e.target.value)}
                    />
                    <div className="voice-two-col">
                      <div className="voice-field">
                        <label>Server Icon</label>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={!canManageGuild}
                          onChange={(e) => readDataUri(e, setIconUri)}
                        />
                      </div>
                      <div className="voice-field">
                        <label>Server Banner</label>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={!canManageGuild}
                          onChange={(e) => readDataUri(e, setBannerUri)}
                        />
                      </div>
                    </div>
                    <div className="voice-two-col">
                      <div className="voice-field">
                        <label>AFK Voice Channel</label>
                        <select
                          className="text-input"
                          value={afkChannelId}
                          disabled={!canManageGuild}
                          onChange={(e) => setAfkChannelId(e.target.value)}
                        >
                          <option value="">No AFK Channel</option>
                          {voiceChannels.map((vc) => (
                            <option key={vc.id} value={vc.id}>
                              {vc.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="voice-field">
                        <label>AFK Timeout</label>
                        <select
                          className="text-input"
                          value={afkTimeout}
                          disabled={!canManageGuild}
                          onChange={(e) => setAfkTimeout(Number(e.target.value))}
                        >
                          <option value={60}>1 minute</option>
                          <option value={300}>5 minutes</option>
                          <option value={900}>15 minutes</option>
                          <option value={1800}>30 minutes</option>
                          <option value={3600}>1 hour</option>
                        </select>
                      </div>
                    </div>
                    <div className="voice-field">
                      <label>Verification Level</label>
                      <select
                        className="text-input"
                        value={verificationLevel}
                        disabled={!canManageGuild}
                        onChange={(e) =>
                          setVerificationLevel(Number(e.target.value))
                        }
                      >
                        <option value={0}>None (Unrestricted)</option>
                        <option value={1}>Low (Verified email)</option>
                        <option value={2}>Medium (Registered 5+ mins)</option>
                        <option value={3}>High (Member 10+ mins)</option>
                        <option value={4}>Highest (Verified phone)</option>
                      </select>
                    </div>
                    {canManageGuild && (
                      <button
                        type="submit"
                        className="btn-cta"
                        disabled={savingOverview}
                      >
                        {savingOverview ? "Saving…" : "Save Overview Changes"}
                      </button>
                    )}
                  </form>

                  {isOwner && (
                    <section className="settings-card">
                      <h3 className="settings-card-title">
                        Danger Zone — Delete Server
                      </h3>
                      <p className="settings-page-desc">
                        Type <strong>{guild.name}</strong> to permanently delete
                        this server. This cannot be undone.
                      </p>
                      <div className="admin-inline-row">
                        <input
                          className="text-input"
                          placeholder={guild.name}
                          value={deleteConfirmName}
                          onChange={(e) => setDeleteConfirmName(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-danger-solid"
                          disabled={
                            deletingGuild ||
                            deleteConfirmName.trim() !== guild.name
                          }
                          onClick={() => void handleDeleteServer()}
                        >
                          {deletingGuild ? "Deleting…" : "Delete Server"}
                        </button>
                      </div>
                    </section>
                  )}
                </div>
              )}

              {/* ROLES & DRAG-AND-DROP HIERARCHY */}
              {tab === "roles" && (
                <div className="settings-section-stack">
                  <div className="settings-header-row">
                    <div>
                      <h2 className="settings-page-title">Roles</h2>
                      <p className="settings-page-desc">
                        Drag roles to reorder hierarchy. Click any role to edit
                        color and permissions.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn-cta btn-compact"
                      onClick={() => void handleCreateRole()}
                    >
                      + Create Role
                    </button>
                  </div>

                  <div className="admin-split-layout">
                    <div className="admin-list-col">
                      {roles.map((r) => (
                        <div
                          key={r.id}
                          draggable={r.id !== guild.id}
                          onDragStart={() => setDragRoleId(r.id)}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={() => void handleDropRole(r.id)}
                          className={`admin-list-item ${selectedRoleId === r.id ? "is-active" : ""}`}
                          onClick={() => selectRole(r)}
                        >
                          <span
                            className="ac-role-dot"
                            style={{
                              backgroundColor:
                                r.color > 0
                                  ? `#${r.color.toString(16).padStart(6, "0")}`
                                  : "#9298a6",
                            }}
                          />
                          <span>{r.name}</span>
                        </div>
                      ))}
                    </div>

                    {selectedRoleId && (
                      <div className="admin-editor-col settings-card">
                        <div className="admin-inline-row">
                          <input
                            className="text-input"
                            value={roleName}
                            onChange={(e) => setRoleName(e.target.value)}
                            placeholder="Role name"
                          />
                          <input
                            type="color"
                            value={roleColorHex}
                            onChange={(e) => setRoleColorHex(e.target.value)}
                          />
                        </div>
                        <div className="admin-inline-row">
                          <label className="call-local-mute-row">
                            <input
                              type="checkbox"
                              checked={roleHoist}
                              onChange={(e) => setRoleHoist(e.target.checked)}
                            />
                            <span>Display separately (Hoist)</span>
                          </label>
                          <label className="call-local-mute-row">
                            <input
                              type="checkbox"
                              checked={roleMentionable}
                              onChange={(e) =>
                                setRoleMentionable(e.target.checked)
                              }
                            />
                            <span>Allow @mention</span>
                          </label>
                        </div>

                        <div className="perm-matrix">
                          {PERMISSION_GROUPS.map((grp) => (
                            <div key={grp.title} className="perm-group">
                              <div className="perm-group-title">
                                {grp.title}
                              </div>
                              {grp.items.map((pm) => {
                                const on = (rolePermBits & pm.bit) === pm.bit;
                                return (
                                  <label
                                    key={pm.key}
                                    className="perm-row-check"
                                  >
                                    <div>
                                      <strong>{pm.label}</strong>
                                      <small>{pm.description}</small>
                                    </div>
                                    <input
                                      type="checkbox"
                                      checked={on}
                                      onChange={(e) =>
                                        setRolePermBits((prev) =>
                                          e.target.checked
                                            ? prev | pm.bit
                                            : prev & ~pm.bit
                                        )
                                      }
                                    />
                                  </label>
                                );
                              })}
                            </div>
                          ))}
                        </div>

                        <div className="admin-inline-row">
                          <button
                            type="button"
                            className="btn-cta"
                            disabled={savingRole}
                            onClick={() => void handleSaveRole()}
                          >
                            {savingRole ? "Saving…" : "Save Role"}
                          </button>
                          {selectedRoleId !== guild.id && (
                            <button
                              type="button"
                              className="btn-danger-solid"
                              onClick={() =>
                                void deleteGuildRole(guild.id, selectedRoleId)
                                  .then(() => {
                                    setRoles((prev) =>
                                      prev.filter((x) => x.id !== selectedRoleId)
                                    );
                                    setSelectedRoleId(null);
                                    onNotify("Role deleted");
                                  })
                                  .catch((e) => onNotify(formatError(e)))
                              }
                            >
                              Delete Role
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* CHANNELS & PERMISSION OVERWRITES */}
              {tab === "channels" && (
                <div className="settings-section-stack">
                  <h2 className="settings-page-title">
                    Channels &amp; Overwrites
                  </h2>
                  <form
                    className="settings-card admin-inline-row"
                    onSubmit={(e) => void handleCreateChannel(e)}
                  >
                    <input
                      className="text-input"
                      placeholder="new-channel-name"
                      value={newChName}
                      onChange={(e) => setNewChName(e.target.value)}
                    />
                    <select
                      className="text-input"
                      value={newChKind}
                      onChange={(e) => setNewChKind(Number(e.target.value))}
                    >
                      <option value={0}>Text Channel</option>
                      <option value={2}>Voice Channel</option>
                      <option value={4}>Category</option>
                      <option value={5}>Announcement</option>
                      <option value={15}>Forum Channel</option>
                    </select>
                    <select
                      className="text-input"
                      value={newChParent}
                      onChange={(e) => setNewChParent(e.target.value)}
                    >
                      <option value="">No Category</option>
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                    <button type="submit" className="btn-cta btn-compact">
                      Create
                    </button>
                  </form>

                  <div className="admin-split-layout">
                    <div className="admin-list-col">
                      {guild.channels.map((c) => (
                        <div
                          key={c.id}
                          className={`admin-list-item ${selectedChId === c.id ? "is-active" : ""}`}
                          onClick={() => setSelectedChId(c.id)}
                        >
                          <span>
                            {c.kind === 2
                              ? "🔊 "
                              : c.kind === 4
                                ? "📁 "
                                : c.kind === 15
                                  ? "💬 "
                                  : "# "}
                            {c.name}
                          </span>
                        </div>
                      ))}
                    </div>

                    {selectedChannel && (
                      <div className="admin-editor-col settings-card">
                        <label className="field-label">Channel Name</label>
                        <input
                          className="text-input"
                          value={editChName}
                          onChange={(e) => setEditChName(e.target.value)}
                        />
                        {selectedChannel.kind !== 2 &&
                          selectedChannel.kind !== 4 && (
                            <>
                              <label className="field-label">Topic</label>
                              <input
                                className="text-input"
                                value={editChTopic}
                                onChange={(e) => setEditChTopic(e.target.value)}
                              />
                              <div className="admin-inline-row">
                                <label className="field-label">
                                  Slowmode (secs)
                                  <input
                                    type="number"
                                    min={0}
                                    max={21600}
                                    className="text-input"
                                    value={editChSlowmode}
                                    onChange={(e) =>
                                      setEditChSlowmode(Number(e.target.value))
                                    }
                                  />
                                </label>
                                <label className="call-local-mute-row">
                                  <input
                                    type="checkbox"
                                    checked={editChNsfw}
                                    onChange={(e) =>
                                      setEditChNsfw(e.target.checked)
                                    }
                                  />
                                  <span>Age-Restricted (NSFW)</span>
                                </label>
                              </div>
                            </>
                          )}
                        {selectedChannel.kind === 2 && (
                          <div className="admin-inline-row">
                            <label className="field-label">
                              Bitrate (bps)
                              <input
                                type="number"
                                min={8000}
                                max={384000}
                                step={8000}
                                className="text-input"
                                value={editChBitrate}
                                onChange={(e) =>
                                  setEditChBitrate(Number(e.target.value))
                                }
                              />
                            </label>
                            <label className="field-label">
                              User Limit (0 = unlimited)
                              <input
                                type="number"
                                min={0}
                                max={99}
                                className="text-input"
                                value={editChUserLimit}
                                onChange={(e) =>
                                  setEditChUserLimit(Number(e.target.value))
                                }
                              />
                            </label>
                          </div>
                        )}
                        <div className="admin-inline-row">
                          <button
                            type="button"
                            className="btn-cta btn-compact"
                            onClick={() => void handleSaveChannel()}
                          >
                            Save Channel
                          </button>
                          <button
                            type="button"
                            className="btn-danger-solid btn-compact"
                            onClick={() =>
                              void deleteGuildChannel(selectedChannel.id)
                                .then(() => {
                                  onRefreshGuildChannels(guild.id);
                                  onNotify("Channel deleted");
                                })
                                .catch((e) => onNotify(formatError(e)))
                            }
                          >
                            Delete Channel
                          </button>
                        </div>

                        <hr className="settings-divider" />
                        <h4 className="settings-card-title">
                          Permission Overwrites (Allow / Inherit / Deny)
                        </h4>
                        <select
                          className="text-input"
                          value={owTargetId}
                          onChange={(e) => setOwTargetId(e.target.value)}
                        >
                          {roles.map((r) => (
                            <option key={r.id} value={r.id}>
                              Role: {r.name}
                            </option>
                          ))}
                        </select>
                        <div className="perm-overwrite-list">
                          {[
                            { label: "View Channel", bit: PERM.VIEW_CHANNEL },
                            { label: "Send Messages", bit: PERM.SEND_MESSAGES },
                            { label: "Connect (Voice)", bit: PERM.CONNECT },
                            { label: "Speak (Voice)", bit: PERM.SPEAK },
                            { label: "Move Members", bit: PERM.MOVE_MEMBERS },
                            { label: "Mute Members", bit: PERM.MUTE_MEMBERS },
                          ].map((row) => {
                            const state =
                              (owAllowBits & row.bit) === row.bit
                                ? "allow"
                                : (owDenyBits & row.bit) === row.bit
                                  ? "deny"
                                  : "inherit";
                            return (
                              <div key={row.label} className="perm-ow-row">
                                <span>{row.label}</span>
                                <div className="wb-seg">
                                  {(["deny", "inherit", "allow"] as const).map(
                                    (st) => (
                                      <button
                                        key={st}
                                        type="button"
                                        className={
                                          state === st ? "is-active" : ""
                                        }
                                        onClick={() => {
                                          setOwAllowBits((prev) =>
                                            st === "allow"
                                              ? prev | row.bit
                                              : prev & ~row.bit
                                          );
                                          setOwDenyBits((prev) =>
                                            st === "deny"
                                              ? prev | row.bit
                                              : prev & ~row.bit
                                          );
                                        }}
                                      >
                                        {st === "deny"
                                          ? "Deny"
                                          : st === "allow"
                                            ? "Allow"
                                            : "/"}
                                      </button>
                                    )
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="admin-inline-row">
                          <button
                            type="button"
                            className="btn-cta btn-compact"
                            onClick={() =>
                              void setChannelOverwrite({
                                channelId: selectedChannel.id,
                                targetId: owTargetId,
                                targetType: 0,
                                allow: owAllowBits.toString(),
                                deny: owDenyBits.toString(),
                              })
                                .then(() => onNotify("Saved channel overwrite"))
                                .catch((e) => onNotify(formatError(e)))
                            }
                          >
                            Apply Overwrite
                          </button>
                          <button
                            type="button"
                            className="btn-subtle btn-compact"
                            onClick={() =>
                              void deleteChannelOverwrite(
                                selectedChannel.id,
                                owTargetId
                              )
                                .then(() => {
                                  setOwAllowBits(0n);
                                  setOwDenyBits(0n);
                                  onNotify("Cleared overwrite");
                                })
                                .catch((e) => onNotify(formatError(e)))
                            }
                          >
                            Reset Overwrite
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* BANS MANAGER */}
              {tab === "bans" && (
                <div className="settings-section-stack">
                  <h2 className="settings-page-title">Bans ({bans.length})</h2>
                  <input
                    className="text-input"
                    placeholder="Search banned users or reasons…"
                    value={banSearch}
                    onChange={(e) => setBanSearch(e.target.value)}
                  />
                  <div className="settings-card">
                    {loadingBans ? (
                      <p className="settings-page-desc">Loading bans…</p>
                    ) : filteredBans.length === 0 ? (
                      <p className="settings-page-desc">No banned users found.</p>
                    ) : (
                      filteredBans.map((b) => (
                        <div key={b.user_id} className="settings-list-row">
                          <div className="settings-list-meta">
                            <strong>
                              {b.global_name || b.username} (@{b.username})
                            </strong>
                            <span>{b.reason || "No reason provided"}</span>
                          </div>
                          <button
                            type="button"
                            className="btn-subtle btn-compact"
                            onClick={() =>
                              void unbanGuildMember(guild.id, b.user_id)
                                .then(() => {
                                  setBans((prev) =>
                                    prev.filter((x) => x.user_id !== b.user_id)
                                  );
                                  onNotify(`Unbanned ${b.username}`);
                                })
                                .catch((e) => onNotify(formatError(e)))
                            }
                          >
                            Unban
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* AUDIT LOG VIEWER */}
              {tab === "audit" && (
                <div className="settings-section-stack">
                  <h2 className="settings-page-title">Audit Log</h2>
                  <div className="admin-inline-row">
                    <select
                      className="text-input"
                      value={auditActionFilter}
                      onChange={(e) => {
                        setAuditActionFilter(e.target.value);
                        void refreshAuditLogs(e.target.value, auditUserFilter);
                      }}
                    >
                      <option value="">All Action Types</option>
                      {Object.entries(AUDIT_ACTION_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      className="text-input"
                      placeholder="Filter by Moderator User ID"
                      value={auditUserFilter}
                      onChange={(e) => setAuditUserFilter(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() => void refreshAuditLogs()}
                    >
                      Filter
                    </button>
                  </div>
                  <div className="settings-card">
                    {loadingAudit ? (
                      <p className="settings-page-desc">Loading audit logs…</p>
                    ) : auditLogs.length === 0 ? (
                      <p className="settings-page-desc">No audit log entries.</p>
                    ) : (
                      auditLogs.map((entry) => (
                        <div key={entry.id} className="settings-list-row">
                          <div className="settings-list-meta">
                            <strong>
                              {AUDIT_ACTION_LABELS[entry.action_type] ??
                                `Action #${entry.action_type}`}
                              {entry.user_name ? ` — by @${entry.user_name}` : ""}
                            </strong>
                            <span>
                              {entry.changes_summary
                                ? `Changed: ${entry.changes_summary}`
                                : ""}
                              {entry.reason ? ` · Reason: ${entry.reason}` : ""}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* INVITES & EMOJI / STICKER MANAGER */}
              {tab === "invites_assets" && (
                <div className="settings-section-stack">
                  <h2 className="settings-page-title">
                    Invites &amp; Expressions
                  </h2>

                  <section className="settings-card">
                    <h3 className="settings-card-title">Active Invites</h3>
                    <div className="admin-inline-row">
                      <select
                        className="text-input"
                        value={invMaxAge}
                        onChange={(e) => setInvMaxAge(Number(e.target.value))}
                      >
                        <option value={1800}>30 minutes</option>
                        <option value={3600}>1 hour</option>
                        <option value={86400}>24 hours</option>
                        <option value={604800}>7 days</option>
                        <option value={0}>Never expires</option>
                      </select>
                      <select
                        className="text-input"
                        value={invMaxUses}
                        onChange={(e) => setInvMaxUses(Number(e.target.value))}
                      >
                        <option value={0}>No use limit</option>
                        <option value={1}>1 use</option>
                        <option value={5}>5 uses</option>
                        <option value={25}>25 uses</option>
                      </select>
                      <button
                        type="button"
                        className="btn-cta btn-compact"
                        onClick={() => {
                          const targetCh =
                            guild.channels.find((c) => c.kind === 0) ??
                            guild.channels[0];
                          if (!targetCh) return;
                          void createCustomInvite(
                            targetCh.id,
                            invMaxAge,
                            invMaxUses
                          )
                            .then((url) => {
                              void navigator.clipboard?.writeText(url);
                              onNotify(`Invite copied: ${url}`);
                              return getGuildInvites(guild.id).then(setInvites);
                            })
                            .catch((e) => onNotify(formatError(e)));
                        }}
                      >
                        Create Invite
                      </button>
                    </div>
                    {invites.map((inv) => (
                      <div key={inv.code} className="settings-list-row">
                        <div className="settings-list-meta">
                          <strong>
                            discord.gg/{inv.code} (#{inv.channel_name})
                          </strong>
                          <span>
                            Uses: {inv.uses}
                            {inv.max_uses ? `/${inv.max_uses}` : ""}
                            {inv.inviter_name ? ` · by @${inv.inviter_name}` : ""}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() =>
                            void revokeInvite(inv.code)
                              .then(() => {
                                setInvites((prev) =>
                                  prev.filter((x) => x.code !== inv.code)
                                );
                                onNotify("Revoked invite");
                              })
                              .catch((e) => onNotify(formatError(e)))
                          }
                        >
                          Revoke
                        </button>
                      </div>
                    ))}
                  </section>

                  {canExpressions && (
                    <section className="settings-card">
                      <h3 className="settings-card-title">
                        Custom Emojis ({guild.emojis.length}) &amp; Stickers (
                        {guild.stickers?.length ?? 0})
                      </h3>
                      <div className="admin-inline-row">
                        <input
                          className="text-input"
                          placeholder="emoji_name"
                          value={newEmojiName}
                          onChange={(e) => setNewEmojiName(e.target.value)}
                        />
                        <input
                          type="file"
                          accept="image/png,image/gif,image/webp"
                          onChange={(e) => readDataUri(e, setNewEmojiUri)}
                        />
                        <button
                          type="button"
                          className="btn-cta btn-compact"
                          disabled={!newEmojiName.trim() || !newEmojiUri}
                          onClick={() => {
                            if (!newEmojiUri) return;
                            void createGuildEmoji(
                              guild.id,
                              newEmojiName.trim(),
                              newEmojiUri
                            )
                              .then(() => {
                                setNewEmojiName("");
                                setNewEmojiUri(null);
                                onNotify("Uploaded server emoji!");
                              })
                              .catch((e) => onNotify(formatError(e)));
                          }}
                        >
                          Upload Emoji
                        </button>
                      </div>
                      <div className="admin-emoji-list">
                        {guild.emojis.slice(0, 40).map((em) => (
                          <div key={em.id} className="settings-list-row">
                            <div className="admin-inline-row">
                              <img
                                src={em.url}
                                alt={em.name}
                                width={24}
                                height={24}
                              />
                              <span>:{em.name}:</span>
                            </div>
                            <div className="admin-inline-row">
                              <button
                                type="button"
                                className="btn-subtle btn-compact"
                                onClick={() => {
                                  const next = window.prompt(
                                    "Rename emoji:",
                                    em.name
                                  );
                                  if (next && next.trim()) {
                                    void renameGuildEmoji(
                                      guild.id,
                                      em.id,
                                      next.trim()
                                    )
                                      .then(() => onNotify("Renamed emoji"))
                                      .catch((e) => onNotify(formatError(e)));
                                  }
                                }}
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                className="btn-subtle btn-compact"
                                onClick={() =>
                                  void deleteGuildEmoji(guild.id, em.id)
                                    .then(() => onNotify("Deleted emoji"))
                                    .catch((e) => onNotify(formatError(e)))
                                }
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                      {(guild.stickers?.length ?? 0) > 0 && (
                        <div className="admin-emoji-list">
                          {(guild.stickers ?? []).map((st) => (
                            <div key={st.id} className="settings-list-row">
                              <span>Sticker: {st.name}</span>
                              <button
                                type="button"
                                className="btn-subtle btn-compact"
                                onClick={() =>
                                  void deleteGuildSticker(guild.id, st.id)
                                    .then(() => onNotify("Deleted sticker"))
                                    .catch((e) => onNotify(formatError(e)))
                                }
                              >
                                Delete
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className="settings-close-btn"
            onClick={onClose}
            aria-label="Close Server Settings"
          >
            <span className="settings-close-x">
              <IconClose size={18} />
            </span>
            <span className="settings-close-esc">ESC</span>
          </button>
        </main>
      </div>
    </div>
  );
}
