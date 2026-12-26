import {
  DragEvent,
  FormEvent,
  MouseEvent as ReactMouseEvent,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  GuildFolder,
  GuildNotificationSettings,
  GuildSummary,
} from "../lib/api";
import { IconStar, IconVolume } from "./Icons";

export interface GuildUnreadState {
  unread: boolean;
  mentions: number;
}

interface ServerRailProps {
  guilds: GuildSummary[];
  guildFolders: GuildFolder[];
  selectedGuildId: string | null;
  showingFavorites: boolean;
  favoritesCount: number;
  favoriteGuildIds: Set<string>;
  pendingCount: number;
  loading: boolean;
  mutedGuildIds: Set<string>;
  guildSettings: Record<string, GuildNotificationSettings>;
  showAllChannels: boolean;
  showFavoritesTab?: boolean;
  showBrowserTabs?: boolean;
  showCopyId?: boolean;
  unreadByGuild: Record<string, GuildUnreadState>;
  activeVoiceGuildId?: string | null;
  voiceActiveGuildIds?: Set<string>;
  onSelectHome: () => void;
  onSelectFavorites: () => void;
  onSelectGuild: (guildId: string, openInNewTab?: boolean) => void;
  onToggleFavoriteGuild: (guildId: string) => void;
  onUpdateGuildSettings: (params: {
    guildId: string;
    muted?: boolean;
    muteSeconds?: number | null;
    messageNotifications?: number;
    hideMutedChannels?: boolean;
  }) => void;
  onToggleShowAllChannels: () => void;
  onInviteToGuild: (guildId: string) => void;
  onEditServerNickname: (guildId: string, nick: string | null) => Promise<void>;
  onLeaveGuild: (guildId: string) => Promise<void>;
  onUpdateFolders: (folders: GuildFolder[]) => void;
  onMarkGuildRead: (guildId: string) => void;
  onMarkFolderRead: (guildIds: string[], folderName: string | null) => void;
  onMuteFolder: (
    guildIds: string[],
    muted: boolean,
    muteSeconds?: number | null,
    folderName?: string | null
  ) => void;
  onOpenCreateServer?: () => void;
  onOpenServerSettings?: (guildId: string) => void;
  onNotify: (msg: string) => void;
}

type RailEntry =
  | { kind: "guild"; guild: GuildSummary; folderIndex: number }
  | {
      kind: "folder";
      key: string;
      folderIndex: number;
      folder: GuildFolder;
      name: string | null;
      colorHex: string | null;
      guilds: GuildSummary[];
    };

type ContextMenuTarget =
  | {
      kind: "guild";
      x: number;
      y: number;
      guild: GuildSummary;
      parentFolderKey: string | null;
    }
  | {
      kind: "folder";
      x: number;
      y: number;
      folderKey: string;
      folderIndex: number;
      folder: GuildFolder;
    };

type FolderModalState =
  | {
      mode: "create";
      guildIds: string[];
      promptTitle?: string;
      name: string;
      color: number;
    }
  | { mode: "edit"; folderIndex: number; name: string; color: number }
  | null;

type DropIntent =
  | { targetKind: "guild"; targetId: string; zone: "before" | "after" | "merge" }
  | { targetKind: "folder"; targetKey: string; folderIndex: number; zone: "before" | "after" | "into" }
  | null;

const FOLDER_COLORS: ReadonlyArray<{ hex: string; num: number }> = [
  { hex: "#5865f2", num: 0x5865f2 },
  { hex: "#3ba55d", num: 0x3ba55d },
  { hex: "#faa61a", num: 0xfaa61a },
  { hex: "#ed4245", num: 0xed4245 },
  { hex: "#eb459e", num: 0xeb459e },
  { hex: "#00b0f4", num: 0x00b0f4 },
];

const NOTIF_LABELS: Record<number, string> = {
  0: "All Messages",
  1: "Only @mentions",
  2: "Nothing",
};

function guildInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function folderColorHex(color: number | null): string | null {
  if (color === null || color === undefined || color === 0) return null;
  return `#${(color & 0xffffff).toString(16).padStart(6, "0")}`;
}

/** Normalizes guildFolders so every known guild has an explicit slot before drag/move mutations. */
function buildNormalizedFolders(
  guilds: GuildSummary[],
  guildFolders: GuildFolder[]
): GuildFolder[] {
  const validIds = new Set(guilds.map((g) => g.id));
  const placed = new Set<string>();
  const out: GuildFolder[] = [];

  for (const folder of guildFolders) {
    const cleanIds = folder.guild_ids.filter(
      (id) => validIds.has(id) && !placed.has(id)
    );
    if (cleanIds.length === 0) continue;
    cleanIds.forEach((id) => placed.add(id));
    out.push({
      id: folder.id,
      name: folder.name,
      color: folder.color,
      guild_ids: cleanIds,
    });
  }

  for (const g of guilds) {
    if (!placed.has(g.id)) {
      out.push({ id: null, name: null, color: null, guild_ids: [g.id] });
    }
  }
  return out;
}

export const ServerRail = memo(function ServerRail({
  guilds,
  guildFolders,
  selectedGuildId,
  showingFavorites,
  favoritesCount,
  favoriteGuildIds,
  pendingCount,
  loading,
  mutedGuildIds,
  guildSettings,
  showAllChannels,
  showFavoritesTab = true,
  showBrowserTabs = true,
  showCopyId = true,
  unreadByGuild,
  activeVoiceGuildId = null,
  voiceActiveGuildIds,
  onSelectHome,
  onSelectFavorites,
  onSelectGuild,
  onToggleFavoriteGuild,
  onUpdateGuildSettings,
  onToggleShowAllChannels,
  onInviteToGuild,
  onEditServerNickname,
  onLeaveGuild,
  onUpdateFolders,
  onMarkGuildRead,
  onMarkFolderRead,
  onMuteFolder,
  onOpenCreateServer,
  onOpenServerSettings,
  onNotify,
}: ServerRailProps) {
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const [ctxMenu, setCtxMenu] = useState<ContextMenuTarget | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<
    "mute" | "notif" | "move" | "copy" | null
  >(null);
  const [folderModal, setFolderModal] = useState<FolderModalState>(null);
  const [nickModal, setNickModal] = useState<{
    guild: GuildSummary;
    nick: string;
    busy: boolean;
  } | null>(null);
  const [leaveConfirm, setLeaveConfirm] = useState<{
    guild: GuildSummary;
    busy: boolean;
  } | null>(null);

  // Drag-and-drop state
  const [draggingGuildId, setDraggingGuildId] = useState<string | null>(null);
  const [dropIntent, setDropIntent] = useState<DropIntent>(null);
  const [failedIconIds, setFailedIconIds] = useState<Record<string, boolean>>({});

  const ctxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ctxMenu) {
      setOpenSubmenu(null);
      return;
    }
    function onDocDown(e: MouseEvent) {
      if (ctxRef.current && !ctxRef.current.contains(e.target as Node)) {
        setCtxMenu(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setCtxMenu(null);
      } else if (
        ctxMenu?.kind === "folder" &&
        e.key.toLowerCase() === "m" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        const ids = ctxMenu.folder.guild_ids;
        const allMuted =
          ids.length > 0 && ids.every((id) => mutedGuildIds.has(id));
        onMuteFolder(ids, !allMuted, null, ctxMenu.folder.name);
        setCtxMenu(null);
      }
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu, mutedGuildIds, onMuteFolder]);

  const normalized = useMemo(
    () => buildNormalizedFolders(guilds, guildFolders),
    [guilds, guildFolders]
  );

  const guildById = useMemo(
    () => new Map(guilds.map((g) => [g.id, g])),
    [guilds]
  );

  const entries = useMemo<RailEntry[]>(() => {
    const result: RailEntry[] = [];
    for (let i = 0; i < normalized.length; i++) {
      const folder = normalized[i];
      const members = folder.guild_ids
        .map((id) => guildById.get(id))
        .filter((g): g is GuildSummary => Boolean(g));
      if (members.length === 0) continue;

      const isRealFolder = folder.id !== null || members.length > 1;
      if (isRealFolder) {
        result.push({
          kind: "folder",
          key: folder.id ?? `folder-${i}`,
          folderIndex: i,
          folder,
          name: folder.name,
          colorHex: folderColorHex(folder.color),
          guilds: members,
        });
      } else {
        result.push({ kind: "guild", guild: members[0], folderIndex: i });
      }
    }
    return result;
  }, [guildById, normalized]);

  const realFolders = useMemo(
    () => entries.filter((e) => e.kind === "folder"),
    [entries]
  );

  function toggleFolder(key: string) {
    setExpandedFolders((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function moveGuild(guildId: string, delta: -1 | 1) {
    const next = normalized.map((f) => ({
      ...f,
      guild_ids: [...f.guild_ids],
    }));
    const fIdx = next.findIndex((f) => f.guild_ids.includes(guildId));
    if (fIdx < 0) return;

    const folder = next[fIdx];
    const isRealFolder = folder.id !== null || folder.guild_ids.length > 1;
    if (isRealFolder && folder.guild_ids.length > 1) {
      const gIdx = folder.guild_ids.indexOf(guildId);
      const target = gIdx + delta;
      if (target >= 0 && target < folder.guild_ids.length) {
        [folder.guild_ids[gIdx], folder.guild_ids[target]] = [
          folder.guild_ids[target],
          folder.guild_ids[gIdx],
        ];
        onUpdateFolders(next);
        return;
      }
    }

    const targetFIdx = fIdx + delta;
    if (targetFIdx < 0 || targetFIdx >= next.length) return;
    [next[fIdx], next[targetFIdx]] = [next[targetFIdx], next[fIdx]];
    onUpdateFolders(next);
  }

  function moveFolderEntry(folderIndex: number, delta: -1 | 1) {
    const next = normalized.map((f) => ({ ...f, guild_ids: [...f.guild_ids] }));
    const target = folderIndex + delta;
    if (target < 0 || target >= next.length) return;
    [next[folderIndex], next[target]] = [next[target], next[folderIndex]];
    onUpdateFolders(next);
  }

  function moveFolderToEdge(folderIndex: number, edge: "top" | "bottom") {
    const next = normalized.map((f) => ({ ...f, guild_ids: [...f.guild_ids] }));
    if (folderIndex < 0 || folderIndex >= next.length) return;
    const [item] = next.splice(folderIndex, 1);
    if (edge === "top") next.unshift(item);
    else next.push(item);
    onUpdateFolders(next);
  }

  function addGuildToFolder(guildId: string, targetFolderIndex: number) {
    const next = normalized.map((f) => ({ ...f, guild_ids: [...f.guild_ids] }));
    const targetRef = next[targetFolderIndex];
    if (!targetRef || targetRef.guild_ids.includes(guildId)) return;

    for (const f of next) {
      f.guild_ids = f.guild_ids.filter((id) => id !== guildId);
    }
    if (!targetRef.id) {
      targetRef.id = String(Math.floor(Date.now() % 2_000_000_000));
    }
    targetRef.guild_ids.push(guildId);
    onUpdateFolders(next.filter((f) => f.guild_ids.length > 0));
    onNotify("Added server to folder");
  }

  function insertGuildAtPosition(
    draggedId: string,
    targetEntryIndex: number,
    position: "before" | "after"
  ) {
    const targetEntry = entries[targetEntryIndex];
    if (!targetEntry) return;

    // Remove dragged guild from its previous folder/slot
    const stripped = normalized
      .map((f) => ({
        ...f,
        guild_ids: f.guild_ids.filter((id) => id !== draggedId),
      }))
      .filter((f) => f.guild_ids.length > 0);

    // Find the target folder's index in `stripped`
    const anchorGuildId =
      targetEntry.kind === "guild"
        ? targetEntry.guild.id
        : targetEntry.guilds.find((g) => g.id !== draggedId)?.id;
    if (!anchorGuildId) return;

    const anchorIdx = stripped.findIndex((f) =>
      f.guild_ids.includes(anchorGuildId)
    );
    if (anchorIdx < 0) return;

    const insertIdx = position === "before" ? anchorIdx : anchorIdx + 1;
    stripped.splice(insertIdx, 0, {
      id: null,
      name: null,
      color: null,
      guild_ids: [draggedId],
    });
    onUpdateFolders(stripped);
  }

  function removeGuildFromFolder(guildId: string) {
    const next: GuildFolder[] = [];
    for (const f of normalized) {
      if (f.guild_ids.includes(guildId)) {
        const remaining = f.guild_ids.filter((id) => id !== guildId);
        if (remaining.length > 0) {
          next.push({ ...f, guild_ids: remaining });
        }
        next.push({ id: null, name: null, color: null, guild_ids: [guildId] });
      } else {
        next.push({ ...f, guild_ids: [...f.guild_ids] });
      }
    }
    onUpdateFolders(next);
    onNotify("Removed server from folder");
  }

  function ungroupFolder(folderIndex: number) {
    const next: GuildFolder[] = [];
    normalized.forEach((f, idx) => {
      if (idx === folderIndex) {
        for (const gid of f.guild_ids) {
          next.push({ id: null, name: null, color: null, guild_ids: [gid] });
        }
      } else {
        next.push({ ...f, guild_ids: [...f.guild_ids] });
      }
    });
    onUpdateFolders(next);
    onNotify("Ungrouped folder");
  }

  function handleSaveFolderModal(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!folderModal) return;
    const trimmedName = folderModal.name.trim() || null;

    if (folderModal.mode === "create") {
      const idSet = new Set(folderModal.guildIds);
      const anchorId = folderModal.guildIds[0];
      const newId = String(Math.floor(Date.now() % 2_000_000_000));
      const next: GuildFolder[] = [];
      let inserted = false;

      for (const f of normalized) {
        const hasAnchor = f.guild_ids.includes(anchorId);
        const remaining = f.guild_ids.filter((id) => !idSet.has(id));
        if (hasAnchor && !inserted) {
          if (remaining.length > 0) {
            next.push({ ...f, guild_ids: remaining });
          }
          next.push({
            id: newId,
            name: trimmedName,
            color: folderModal.color,
            guild_ids: [...folderModal.guildIds],
          });
          inserted = true;
        } else if (remaining.length > 0) {
          next.push({ ...f, guild_ids: remaining });
        }
      }
      if (!inserted) {
        next.push({
          id: newId,
          name: trimmedName,
          color: folderModal.color,
          guild_ids: [...folderModal.guildIds],
        });
      }
      setExpandedFolders((prev) => ({ ...prev, [newId]: true }));
      onUpdateFolders(next);
      onNotify(trimmedName ? `Created folder “${trimmedName}”` : "Created server folder");
    } else {
      const next = normalized.map((f, idx) =>
        idx === folderModal.folderIndex
          ? { ...f, name: trimmedName, color: folderModal.color }
          : { ...f, guild_ids: [...f.guild_ids] }
      );
      onUpdateFolders(next);
      onNotify("Folder updated");
    }
    setFolderModal(null);
  }

  // --- Drag & Drop Handlers ---

  function handleGuildDragStart(e: DragEvent, guildId: string) {
    setDraggingGuildId(guildId);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", guildId);
  }

  function handleDragEnd() {
    setDraggingGuildId(null);
    setDropIntent(null);
  }

  function handleGuildDragOver(
    e: DragEvent<HTMLDivElement>,
    targetGuild: GuildSummary,
    parentFolderIndex: number | null,
    parentFolderKey: string | null
  ) {
    if (!draggingGuildId || draggingGuildId === targetGuild.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";

    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);

    if (parentFolderIndex !== null && parentFolderKey !== null) {
      setDropIntent({
        targetKind: "folder",
        targetKey: parentFolderKey,
        folderIndex: parentFolderIndex,
        zone: "into",
      });
      return;
    }

    if (relY < 0.27) {
      setDropIntent({
        targetKind: "guild",
        targetId: targetGuild.id,
        zone: "before",
      });
    } else if (relY > 0.73) {
      setDropIntent({
        targetKind: "guild",
        targetId: targetGuild.id,
        zone: "after",
      });
    } else {
      setDropIntent({
        targetKind: "guild",
        targetId: targetGuild.id,
        zone: "merge",
      });
    }
  }

  function handleGuildDrop(
    e: DragEvent<HTMLDivElement>,
    targetGuild: GuildSummary,
    entryIndex: number,
    parentFolderIndex: number | null
  ) {
    e.preventDefault();
    const draggedId =
      draggingGuildId || e.dataTransfer.getData("text/plain").trim();
    const intent = dropIntent;
    setDraggingGuildId(null);
    setDropIntent(null);

    if (!draggedId || draggedId === targetGuild.id) return;

    // Dropping onto a server inside an existing expanded folder puts it straight into that folder!
    if (parentFolderIndex !== null) {
      addGuildToFolder(draggedId, parentFolderIndex);
      return;
    }

    if (intent?.targetKind === "guild" && intent.zone === "merge") {
      const draggedGuild = guildById.get(draggedId);
      setFolderModal({
        mode: "create",
        guildIds: [targetGuild.id, draggedId],
        promptTitle: `Create folder with ${targetGuild.name} & ${
          draggedGuild?.name ?? "Server"
        }?`,
        name: "",
        color: FOLDER_COLORS[0].num,
      });
      return;
    }

    const pos =
      intent?.targetKind === "guild" && intent.zone === "after"
        ? "after"
        : "before";
    insertGuildAtPosition(draggedId, entryIndex, pos);
  }

  function handleFolderDragOver(
    e: DragEvent<HTMLDivElement>,
    folderKey: string,
    folderIndex: number
  ) {
    if (!draggingGuildId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    const zone = relY < 0.22 ? "before" : relY > 0.78 ? "after" : "into";
    setDropIntent({
      targetKind: "folder",
      targetKey: folderKey,
      folderIndex,
      zone,
    });
  }

  function handleFolderDrop(
    e: DragEvent<HTMLDivElement>,
    entryIndex: number,
    folderKey: string,
    folderIndex: number
  ) {
    e.preventDefault();
    const draggedId =
      draggingGuildId || e.dataTransfer.getData("text/plain").trim();
    const intent = dropIntent;
    setDraggingGuildId(null);
    setDropIntent(null);
    if (!draggedId) return;

    if (
      intent?.targetKind === "folder" &&
      intent.targetKey === folderKey &&
      (intent.zone === "before" || intent.zone === "after")
    ) {
      insertGuildAtPosition(draggedId, entryIndex, intent.zone);
    } else {
      addGuildToFolder(draggedId, folderIndex);
    }
  }

  function openGuildMenu(
    e: ReactMouseEvent,
    guild: GuildSummary,
    parentFolderKey: string | null
  ) {
    e.preventDefault();
    e.stopPropagation();
    setOpenSubmenu(null);
    setCtxMenu({
      kind: "guild",
      x: Math.max(10, Math.min(e.clientX, window.innerWidth - 260)),
      y: Math.max(10, Math.min(e.clientY, window.innerHeight - 480)),
      guild,
      parentFolderKey,
    });
  }

  function openFolderMenu(
    e: ReactMouseEvent,
    folderKey: string,
    folderIndex: number,
    folder: GuildFolder
  ) {
    e.preventDefault();
    e.stopPropagation();
    setOpenSubmenu(null);
    setCtxMenu({
      kind: "folder",
      x: Math.max(10, Math.min(e.clientX, window.innerWidth - 252)),
      y: Math.max(10, Math.min(e.clientY, window.innerHeight - 310)),
      folderKey,
      folderIndex,
      folder,
    });
  }

  function renderGuildButton(
    guild: GuildSummary,
    entryIndex: number,
    parentFolderKey: string | null,
    parentFolderIndex: number | null
  ) {
    const active = !showingFavorites && selectedGuildId === guild.id;
    const isMuted = mutedGuildIds.has(guild.id);
    const badgeState = unreadByGuild[guild.id];
    const hasUnread = !isMuted && Boolean(badgeState?.unread);
    const mentions = isMuted ? 0 : badgeState?.mentions ?? 0;

    const isDropBefore =
      dropIntent?.targetKind === "guild" &&
      dropIntent.targetId === guild.id &&
      dropIntent.zone === "before";
    const isDropAfter =
      dropIntent?.targetKind === "guild" &&
      dropIntent.targetId === guild.id &&
      dropIntent.zone === "after";
    const isDropMerge =
      dropIntent?.targetKind === "guild" &&
      dropIntent.targetId === guild.id &&
      dropIntent.zone === "merge";

    return (
      <div
        className={[
          "rail-item-wrap",
          draggingGuildId === guild.id ? "rail-dragging" : "",
          isDropBefore ? "rail-drop-before" : "",
          isDropAfter ? "rail-drop-after" : "",
          isDropMerge ? "rail-drop-merge" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        key={guild.id}
        draggable
        onDragStart={(e) => handleGuildDragStart(e, guild.id)}
        onDragEnd={handleDragEnd}
        onDragOver={(e) =>
          handleGuildDragOver(e, guild, parentFolderIndex, parentFolderKey)
        }
        onDrop={(e) =>
          handleGuildDrop(e, guild, entryIndex, parentFolderIndex)
        }
      >
        {active ? (
          <span className="rail-pill" aria-hidden="true" />
        ) : hasUnread ? (
          <span className="rail-pill rail-pill-unread" aria-hidden="true" />
        ) : null}
        <button
          type="button"
          className={[
            "rail-btn",
            active ? "rail-btn-active" : "",
            isMuted ? "rail-btn-muted" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={(e) => onSelectGuild(guild.id, e.ctrlKey || e.metaKey)}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onSelectGuild(guild.id, true);
            }
          }}
          onContextMenu={(e) => openGuildMenu(e, guild, parentFolderKey)}
          title={
            isMuted
              ? `${guild.name} (Muted · Drag onto another server to make a folder)`
              : `${guild.name} (Drag to reorder or drop onto a server/folder)`
          }
          aria-label={guild.name}
          aria-current={active ? "page" : undefined}
        >
          {guild.icon_url && !failedIconIds[guild.id] ? (
            <img
              className="rail-icon"
              src={guild.icon_url}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() =>
                setFailedIconIds((prev) =>
                  prev[guild.id] ? prev : { ...prev, [guild.id]: true }
                )
              }
            />
          ) : (
            <span className="rail-initials">{guildInitials(guild.name)}</span>
          )}
          {(activeVoiceGuildId === guild.id ||
            voiceActiveGuildIds?.has(guild.id)) && (
            <span
              className={`rail-badge-voice ${
                activeVoiceGuildId === guild.id ? "is-self" : ""
              }`}
              title={
                activeVoiceGuildId === guild.id
                  ? "Connected to Voice in this server"
                  : "Active Voice Channel in this server"
              }
              aria-label="Voice active"
            >
              <IconVolume size={10} />
            </span>
          )}
          {mentions > 0 && (
            <span className="rail-badge" aria-label={`${mentions} mentions`}>
              {mentions > 99 ? "99+" : mentions}
            </span>
          )}
        </button>
      </div>
    );
  }

  const isHome = !showingFavorites && selectedGuildId === null;

  return (
    <nav
      className="server-rail"
      aria-label="Servers"
      data-edit-zone="server-rail"
    >
      {/* Home button */}
      <div className="rail-item-wrap">
        {isHome && <span className="rail-pill" aria-hidden="true" />}
        <button
          type="button"
          className={isHome ? "rail-btn rail-btn-active" : "rail-btn"}
          onClick={onSelectHome}
          title="Home — Direct Messages & Friends"
          aria-label="Home — Direct Messages and Friends"
          aria-current={isHome ? "page" : undefined}
        >
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
            <path
              d="M3.5 2.5H7.75C10.95 2.5 13 4.65 13 8C13 11.35 10.95 13.5 7.75 13.5H3.5V2.5ZM6.1 4.9V11.1H7.65C9.45 11.1 10.35 9.95 10.35 8C10.35 6.05 9.45 4.9 7.65 4.9H6.1Z"
              fill="currentColor"
            />
          </svg>
          {pendingCount > 0 && (
            <span className="rail-badge" aria-label={`${pendingCount} alerts`}>
              {pendingCount > 99 ? "99+" : pendingCount}
            </span>
          )}
        </button>
      </div>

      {/* Dedicated Favorites Tab button */}
      {showFavoritesTab && (
        <div className="rail-item-wrap">
          {showingFavorites && <span className="rail-pill" aria-hidden="true" />}
          <button
            type="button"
            className={
              showingFavorites
                ? "rail-btn rail-btn-fav rail-btn-active"
                : "rail-btn rail-btn-fav"
            }
            onClick={onSelectFavorites}
            title={`Favorites (${favoritesCount}) — Starred Servers, Groups & DMs`}
            aria-label="Favorites"
            aria-current={showingFavorites ? "page" : undefined}
          >
            <span className="rail-star-glyph" aria-hidden="true">
              <IconStar size={17} filled={showingFavorites} />
            </span>
          </button>
        </div>
      )}

      <div className="rail-divider" aria-hidden="true" />

      <div className="rail-list">
        {loading && entries.length === 0 ? (
          <div
            className="rail-skeleton-list"
            aria-busy="true"
            aria-label="Loading servers"
          >
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="rail-skeleton" />
            ))}
          </div>
        ) : (
          entries.map((entry, entryIdx) => {
            if (entry.kind === "guild") {
              return renderGuildButton(entry.guild, entryIdx, null, null);
            }

            const isExpanded = Boolean(expandedFolders[entry.key]);
            const containsActive =
              !showingFavorites &&
              entry.guilds.some((g) => g.id === selectedGuildId);
            const folderMentions = entry.guilds.reduce((sum, g) => {
              if (mutedGuildIds.has(g.id)) return sum;
              return sum + (unreadByGuild[g.id]?.mentions ?? 0);
            }, 0);
            const folderUnread = entry.guilds.some(
              (g) => !mutedGuildIds.has(g.id) && unreadByGuild[g.id]?.unread
            );
            const tooltip =
              entry.name || entry.guilds.map((g) => g.name).join(", ");
            const tintBg = entry.colorHex
              ? `${entry.colorHex}22`
              : "rgba(255, 255, 255, 0.045)";
            const tintIcon = entry.colorHex ?? "var(--text-secondary)";

            const isFolderInto =
              dropIntent?.targetKind === "folder" &&
              dropIntent.targetKey === entry.key &&
              dropIntent.zone === "into";
            const isFolderBefore =
              dropIntent?.targetKind === "folder" &&
              dropIntent.targetKey === entry.key &&
              dropIntent.zone === "before";
            const isFolderAfter =
              dropIntent?.targetKind === "folder" &&
              dropIntent.targetKey === entry.key &&
              dropIntent.zone === "after";

            if (!isExpanded) {
              return (
                <div
                  className={[
                    "rail-item-wrap",
                    isFolderInto ? "rail-drop-merge" : "",
                    isFolderBefore ? "rail-drop-before" : "",
                    isFolderAfter ? "rail-drop-after" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  key={entry.key}
                  onDragOver={(e) =>
                    handleFolderDragOver(e, entry.key, entry.folderIndex)
                  }
                  onDrop={(e) =>
                    handleFolderDrop(e, entryIdx, entry.key, entry.folderIndex)
                  }
                >
                  {containsActive ? (
                    <span className="rail-pill" aria-hidden="true" />
                  ) : folderUnread ? (
                    <span
                      className="rail-pill rail-pill-unread"
                      aria-hidden="true"
                    />
                  ) : null}
                  <button
                    type="button"
                    className={
                      containsActive
                        ? "rail-folder-collapsed rail-btn-active"
                        : "rail-folder-collapsed"
                    }
                    style={{ backgroundColor: tintBg }}
                    onClick={() => toggleFolder(entry.key)}
                    onContextMenu={(e) =>
                      openFolderMenu(
                        e,
                        entry.key,
                        entry.folderIndex,
                        entry.folder
                      )
                    }
                    title={`${tooltip} (${entry.guilds.length} servers · Drop a server here to add)`}
                    aria-label={`Expand folder ${tooltip}`}
                    aria-expanded={false}
                  >
                    <span className="folder-mini-grid">
                      {entry.guilds.slice(0, 4).map((g) =>
                        g.icon_url && !failedIconIds[g.id] ? (
                          <img
                            key={g.id}
                            className="folder-mini-icon"
                            src={g.icon_url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                            onError={() =>
                              setFailedIconIds((prev) =>
                                prev[g.id] ? prev : { ...prev, [g.id]: true }
                              )
                            }
                          />
                        ) : (
                          <span key={g.id} className="folder-mini-initials">
                            {guildInitials(g.name)}
                          </span>
                        )
                      )}
                    </span>
                    {folderMentions > 0 && (
                      <span className="rail-badge">
                        {folderMentions > 99 ? "99+" : folderMentions}
                      </span>
                    )}
                  </button>
                </div>
              );
            }

            return (
              <div
                className={[
                  "rail-folder-expanded",
                  isFolderInto ? "rail-drop-merge" : "",
                  isFolderBefore ? "rail-drop-before" : "",
                  isFolderAfter ? "rail-drop-after" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                key={entry.key}
                style={{ backgroundColor: tintBg }}
                onDragOver={(e) =>
                  handleFolderDragOver(e, entry.key, entry.folderIndex)
                }
                onDrop={(e) =>
                  handleFolderDrop(e, entryIdx, entry.key, entry.folderIndex)
                }
              >
                <button
                  type="button"
                  className="rail-folder-header"
                  onClick={() => toggleFolder(entry.key)}
                  onContextMenu={(e) =>
                    openFolderMenu(e, entry.key, entry.folderIndex, entry.folder)
                  }
                  title={`Collapse ${tooltip} (Right-click to edit)`}
                  aria-label={`Collapse folder ${tooltip}`}
                  aria-expanded={true}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    style={{ color: tintIcon }}
                  >
                    <path
                      d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <div className="rail-folder-children">
                  {entry.guilds.map((g) =>
                    renderGuildButton(g, entryIdx, entry.key, entry.folderIndex)
                  )}
                </div>
              </div>
            );
          })
        )}

        {onOpenCreateServer && (
          <div className="rail-item-wrap">
            <button
              type="button"
              className="rail-btn rail-add-btn"
              onClick={onOpenCreateServer}
              title="Add or Join a Server"
              aria-label="Add or Join a Server"
            >
              +
            </button>
          </div>
        )}
      </div>

      {/* Full Discord-Style Server & Folder Right-Click Context Menu (Screenshot 2) */}
      {ctxMenu && (
        <div
          ref={ctxRef}
          className="ctx-menu ctx-menu-discord"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          role="menu"
        >
          {ctxMenu.kind === "guild" ? (() => {
            const g = ctxMenu.guild;
            const gSet = guildSettings[g.id];
            const isMuted = mutedGuildIds.has(g.id) || Boolean(gSet?.muted);
            const notifLevel = gSet?.message_notifications ?? 1;
            const hideMuted = Boolean(gSet?.hide_muted_channels);
            const isFav = favoriteGuildIds.has(g.id);

            return (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item"
                  onClick={() => {
                    onMarkGuildRead(g.id);
                    setCtxMenu(null);
                  }}
                >
                  Mark As Read
                </button>

                <div className="ctx-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item"
                  onClick={() => {
                    onInviteToGuild(g.id);
                    setCtxMenu(null);
                  }}
                >
                  Invite to Server
                </button>
                {onOpenServerSettings && (
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item"
                    onClick={() => {
                      onOpenServerSettings(g.id);
                      setCtxMenu(null);
                    }}
                  >
                    Server Settings
                  </button>
                )}
                {showBrowserTabs && (
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item"
                    onClick={() => {
                      onSelectGuild(g.id, true);
                      setCtxMenu(null);
                    }}
                  >
                    Open in New Tab
                  </button>
                )}

                <div className="ctx-divider" />

                {/* Mute Server submenu */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("mute")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() =>
                      setOpenSubmenu((s) => (s === "mute" ? null : "mute"))
                    }
                  >
                    <span>{isMuted ? "Unmute Server" : "Mute Server"}</span>
                    <span className="ctx-chevron">›</span>
                  </button>
                  {openSubmenu === "mute" && (
                    <div className="ctx-submenu" role="menu">
                      {isMuted ? (
                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            onUpdateGuildSettings({
                              guildId: g.id,
                              muted: false,
                            });
                            setCtxMenu(null);
                          }}
                        >
                          Unmute Server
                        </button>
                      ) : (
                        <>
                          {[
                            { label: "For 15 Minutes", secs: 15 * 60 },
                            { label: "For 1 Hour", secs: 60 * 60 },
                            { label: "For 8 Hours", secs: 8 * 60 * 60 },
                            { label: "For 24 Hours", secs: 24 * 60 * 60 },
                            {
                              label: "Until I turn it back on",
                              secs: null,
                            },
                          ].map((opt) => (
                            <button
                              key={opt.label}
                              type="button"
                              className="ctx-item"
                              onClick={() => {
                                onUpdateGuildSettings({
                                  guildId: g.id,
                                  muted: true,
                                  muteSeconds: opt.secs,
                                });
                                setCtxMenu(null);
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Notification Settings submenu */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("notif")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() =>
                      setOpenSubmenu((s) => (s === "notif" ? null : "notif"))
                    }
                  >
                    <span className="ctx-item-stack">
                      <span>Notification Settings</span>
                      <span className="ctx-item-hint">
                        {NOTIF_LABELS[notifLevel] ?? "Only @mentions"}
                      </span>
                    </span>
                    <span className="ctx-chevron">›</span>
                  </button>
                  {openSubmenu === "notif" && (
                    <div className="ctx-submenu" role="menu">
                      {([0, 1, 2] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          className="ctx-item ctx-item-check"
                          onClick={() => {
                            onUpdateGuildSettings({
                              guildId: g.id,
                              messageNotifications: lvl,
                            });
                            setCtxMenu(null);
                          }}
                        >
                          <span>{NOTIF_LABELS[lvl]}</span>
                          <span className="ctx-check-mark">
                            {notifLevel === lvl ? "✓" : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Hide Muted Channels checkbox */}
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={hideMuted}
                  className="ctx-item ctx-item-check"
                  onClick={() => {
                    onUpdateGuildSettings({
                      guildId: g.id,
                      hideMutedChannels: !hideMuted,
                    });
                    setCtxMenu(null);
                  }}
                >
                  <span>Hide Muted Channels</span>
                  <span
                    className={
                      hideMuted ? "ctx-checkbox ctx-checkbox-on" : "ctx-checkbox"
                    }
                  >
                    {hideMuted ? "✓" : ""}
                  </span>
                </button>

                {/* Show All Channels checkbox */}
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={showAllChannels}
                  className="ctx-item ctx-item-check"
                  onClick={() => {
                    onToggleShowAllChannels();
                    setCtxMenu(null);
                  }}
                >
                  <span>Show All Channels</span>
                  <span
                    className={
                      showAllChannels
                        ? "ctx-checkbox ctx-checkbox-on"
                        : "ctx-checkbox"
                    }
                  >
                    {showAllChannels ? "✓" : ""}
                  </span>
                </button>

                <div className="ctx-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item"
                  onClick={() => {
                    setNickModal({ guild: g, nick: "", busy: false });
                    setCtxMenu(null);
                  }}
                >
                  Edit Server Profile
                </button>

                <div className="ctx-divider" />

                {/* Move to... submenu */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("move")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() =>
                      setOpenSubmenu((s) => (s === "move" ? null : "move"))
                    }
                  >
                    <span>Move to…</span>
                    <span className="ctx-chevron">›</span>
                  </button>
                  {openSubmenu === "move" && (
                    <div className="ctx-submenu" role="menu">
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveGuild(g.id, -1);
                          setCtxMenu(null);
                        }}
                      >
                        Move Up
                      </button>
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveGuild(g.id, 1);
                          setCtxMenu(null);
                        }}
                      >
                        Move Down
                      </button>
                      <div className="ctx-divider" />
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          setFolderModal({
                            mode: "create",
                            guildIds: [g.id],
                            name: "",
                            color: FOLDER_COLORS[0].num,
                          });
                          setCtxMenu(null);
                        }}
                      >
                        New Folder…
                      </button>
                      {realFolders
                        .filter((f) => f.key !== ctxMenu.parentFolderKey)
                        .slice(0, 8)
                        .map((f) => (
                          <button
                            key={f.key}
                            type="button"
                            className="ctx-item ctx-item-sub"
                            onClick={() => {
                              addGuildToFolder(g.id, f.folderIndex);
                              setCtxMenu(null);
                            }}
                          >
                            {f.name || "Folder"}
                          </button>
                        ))}
                      {ctxMenu.parentFolderKey && (
                        <>
                          <div className="ctx-divider" />
                          <button
                            type="button"
                            className="ctx-item ctx-item-danger"
                            onClick={() => {
                              removeGuildFromFolder(g.id);
                              setCtxMenu(null);
                            }}
                          >
                            Remove from Folder
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  role="menuitem"
                  className={isFav ? "ctx-item ctx-item-danger" : "ctx-item"}
                  onClick={() => {
                    onToggleFavoriteGuild(g.id);
                    setCtxMenu(null);
                  }}
                >
                  {isFav ? "Remove from Favorites" : "Add to Favorites"}
                </button>

                <div className="ctx-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item ctx-item-danger"
                  onClick={() => {
                    setLeaveConfirm({ guild: g, busy: false });
                    setCtxMenu(null);
                  }}
                >
                  Leave Server
                </button>

                <div className="ctx-divider" />

                {/* Copy Server Info submenu */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("copy")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() =>
                      setOpenSubmenu((s) => (s === "copy" ? null : "copy"))
                    }
                  >
                    <span>Copy Server Info</span>
                    <span className="ctx-chevron">›</span>
                  </button>
                  {openSubmenu === "copy" && (
                    <div className="ctx-submenu" role="menu">
                      {showCopyId && (
                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            void navigator.clipboard?.writeText(g.id);
                            onNotify("Copied Server ID");
                            setCtxMenu(null);
                          }}
                        >
                          Copy Server ID
                        </button>
                      )}
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          void navigator.clipboard?.writeText(g.name);
                          onNotify("Copied Server Name");
                          setCtxMenu(null);
                        }}
                      >
                        Copy Server Name
                      </button>
                      {g.icon_url && (
                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            void navigator.clipboard?.writeText(g.icon_url!);
                            onNotify("Copied Icon URL");
                            setCtxMenu(null);
                          }}
                        >
                          Copy Icon URL
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            );
          })() : (() => {
            const ids = ctxMenu.folder.guild_ids;
            const allMuted =
              ids.length > 0 && ids.every((id) => mutedGuildIds.has(id));
            const anyUnread = ids.some(
              (id) =>
                !mutedGuildIds.has(id) &&
                (unreadByGuild[id]?.unread || (unreadByGuild[id]?.mentions ?? 0) > 0)
            );
            const hasExpanded = Object.values(expandedFolders).some(Boolean);

            return (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={
                    anyUnread ? "ctx-item" : "ctx-item ctx-item-disabled"
                  }
                  disabled={!anyUnread}
                  onClick={() => {
                    onMarkFolderRead(ids, ctxMenu.folder.name);
                    setCtxMenu(null);
                  }}
                >
                  Mark Folder as Read
                </button>

                <div className="ctx-divider" />

                {/* Mute entire folder (all servers in group) */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("mute")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() => {
                      if (allMuted) {
                        onMuteFolder(ids, false, null, ctxMenu.folder.name);
                        setCtxMenu(null);
                      } else {
                        setOpenSubmenu((s) => (s === "mute" ? null : "mute"));
                      }
                    }}
                  >
                    <span className="ctx-item-stack">
                      <span>
                        {allMuted ? "Unmute Folder" : "Mute Folder"}
                      </span>
                      <span className="ctx-item-hint">
                        {ids.length} server{ids.length === 1 ? "" : "s"}
                      </span>
                    </span>
                    <span className="ctx-right-group">
                      <kbd className="ctx-kbd">M</kbd>
                      <span className="ctx-chevron">›</span>
                    </span>
                  </button>
                  {openSubmenu === "mute" && (
                    <div className="ctx-submenu" role="menu">
                      {allMuted ? (
                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            onMuteFolder(ids, false, null, ctxMenu.folder.name);
                            setCtxMenu(null);
                          }}
                        >
                          Unmute All Servers
                        </button>
                      ) : (
                        <>
                          {[
                            { label: "For 15 Minutes", secs: 15 * 60 },
                            { label: "For 1 Hour", secs: 60 * 60 },
                            { label: "For 8 Hours", secs: 8 * 60 * 60 },
                            { label: "For 24 Hours", secs: 24 * 60 * 60 },
                            {
                              label: "Until I turn it back on",
                              secs: null,
                            },
                          ].map((opt) => (
                            <button
                              key={opt.label}
                              type="button"
                              className="ctx-item"
                              onClick={() => {
                                onMuteFolder(
                                  ids,
                                  true,
                                  opt.secs,
                                  ctxMenu.folder.name
                                );
                                setCtxMenu(null);
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {/* Move to... submenu */}
                <div
                  className="ctx-sub-wrap"
                  onMouseEnter={() => setOpenSubmenu("move")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="ctx-item ctx-item-chevron"
                    onClick={() =>
                      setOpenSubmenu((s) => (s === "move" ? null : "move"))
                    }
                  >
                    <span>Move to…</span>
                    <span className="ctx-chevron">›</span>
                  </button>
                  {openSubmenu === "move" && (
                    <div className="ctx-submenu" role="menu">
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveFolderToEdge(ctxMenu.folderIndex, "top");
                          onNotify("Moved folder to top");
                          setCtxMenu(null);
                        }}
                      >
                        Move to Top
                      </button>
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveFolderEntry(ctxMenu.folderIndex, -1);
                          setCtxMenu(null);
                        }}
                      >
                        Move Up
                      </button>
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveFolderEntry(ctxMenu.folderIndex, 1);
                          setCtxMenu(null);
                        }}
                      >
                        Move Down
                      </button>
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={() => {
                          moveFolderToEdge(ctxMenu.folderIndex, "bottom");
                          onNotify("Moved folder to bottom");
                          setCtxMenu(null);
                        }}
                      >
                        Move to Bottom
                      </button>
                    </div>
                  )}
                </div>

                <div className="ctx-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item"
                  onClick={() => {
                    setFolderModal({
                      mode: "edit",
                      folderIndex: ctxMenu.folderIndex,
                      name: ctxMenu.folder.name ?? "",
                      color: ctxMenu.folder.color ?? FOLDER_COLORS[0].num,
                    });
                    setCtxMenu(null);
                  }}
                >
                  Folder Settings
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className={
                    hasExpanded ? "ctx-item" : "ctx-item ctx-item-disabled"
                  }
                  disabled={!hasExpanded}
                  onClick={() => {
                    setExpandedFolders({});
                    onNotify("Collapsed all folders");
                    setCtxMenu(null);
                  }}
                >
                  Collapse All Folders
                </button>

                <div className="ctx-divider" />

                <button
                  type="button"
                  role="menuitem"
                  className="ctx-item ctx-item-danger"
                  onClick={() => {
                    ungroupFolder(ctxMenu.folderIndex);
                    setCtxMenu(null);
                  }}
                >
                  Ungroup Folder
                </button>
              </>
            );
          })()}
        </div>
      )}

      {/* Create / Merge / Edit Folder Modal */}
      {folderModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Folder Settings"
          onClick={() => setFolderModal(null)}
        >
          <form
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveFolderModal}
          >
            <header className="modal-header">
              <div>
                <h2 className="panel-title">
                  {folderModal.mode === "create"
                    ? "Create Server Folder?"
                    : "Folder Settings"}
                </h2>
                {folderModal.mode === "create" && folderModal.promptTitle && (
                  <p className="panel-desc">{folderModal.promptTitle}</p>
                )}
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setFolderModal(null)}
                aria-label="Close"
              >
                ×
              </button>
            </header>

            <label className="field-label" htmlFor="folder-name-input">
              Folder Name
            </label>
            <input
              id="folder-name-input"
              type="text"
              className="text-input"
              value={folderModal.name}
              onChange={(e) =>
                setFolderModal((prev) =>
                  prev ? { ...prev, name: e.target.value } : null
                )
              }
              placeholder="e.g. Gaming, Work, Friends"
              autoFocus
            />

            <span className="field-label">Folder Color</span>
            <div className="color-swatches">
              {FOLDER_COLORS.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  className={
                    folderModal.color === c.num
                      ? "color-swatch color-swatch-active"
                      : "color-swatch"
                  }
                  style={{ backgroundColor: c.hex }}
                  onClick={() =>
                    setFolderModal((prev) =>
                      prev ? { ...prev, color: c.num } : null
                    )
                  }
                  aria-label={`Color ${c.hex}`}
                />
              ))}
            </div>

            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setFolderModal(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-cta btn-cta-sm">
                {folderModal.mode === "create"
                  ? "Create Folder"
                  : "Save Folder"}
              </button>
            </footer>
          </form>
        </div>
      )}

      {/* Edit Server Profile (Nickname) Modal */}
      {nickModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Server Profile"
          onClick={() => !nickModal.busy && setNickModal(null)}
        >
          <form
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (nickModal.busy) return;
              setNickModal((p) => (p ? { ...p, busy: true } : null));
              try {
                await onEditServerNickname(
                  nickModal.guild.id,
                  nickModal.nick.trim() || null
                );
                setNickModal(null);
              } catch {
                setNickModal((p) => (p ? { ...p, busy: false } : null));
              }
            }}
          >
            <header className="modal-header">
              <div>
                <h2 className="panel-title">Edit Server Profile</h2>
                <p className="panel-desc">{nickModal.guild.name}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setNickModal(null)}
                disabled={nickModal.busy}
                aria-label="Close"
              >
                ×
              </button>
            </header>

            <label className="field-label" htmlFor="server-nick-input">
              Server Nickname (leave empty to reset)
            </label>
            <input
              id="server-nick-input"
              type="text"
              className="text-input"
              value={nickModal.nick}
              onChange={(e) =>
                setNickModal((p) => (p ? { ...p, nick: e.target.value } : null))
              }
              placeholder="Enter server nickname…"
              autoFocus
              disabled={nickModal.busy}
            />

            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setNickModal(null)}
                disabled={nickModal.busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-cta btn-cta-sm"
                disabled={nickModal.busy}
              >
                {nickModal.busy ? "Saving…" : "Save"}
              </button>
            </footer>
          </form>
        </div>
      )}

      {/* Leave Server Confirmation Modal */}
      {leaveConfirm && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Leave Server"
          onClick={() => !leaveConfirm.busy && setLeaveConfirm(null)}
        >
          <div
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="modal-header">
              <h2 className="panel-title">
                Leave “{leaveConfirm.guild.name}”?
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setLeaveConfirm(null)}
                disabled={leaveConfirm.busy}
                aria-label="Close"
              >
                ×
              </button>
            </header>
            <p className="panel-desc">
              You won’t be able to rejoin this server unless you are invited
              again.
            </p>
            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setLeaveConfirm(null)}
                disabled={leaveConfirm.busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger-sm"
                disabled={leaveConfirm.busy}
                onClick={async () => {
                  setLeaveConfirm((p) => (p ? { ...p, busy: true } : null));
                  try {
                    await onLeaveGuild(leaveConfirm.guild.id);
                    setLeaveConfirm(null);
                  } catch {
                    setLeaveConfirm((p) => (p ? { ...p, busy: false } : null));
                  }
                }}
              >
                {leaveConfirm.busy ? "Leaving…" : "Leave Server"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </nav>
  );
});
