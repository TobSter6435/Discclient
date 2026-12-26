import type { ChannelSummary, GuildSummary } from "../lib/api";

/**
 * Discord 64-bit Permission Flags (BigInt-safe so bits > 31 never overflow in JS).
 */
export const PERM = {
  CREATE_INSTANT_INVITE: 1n << 0n,
  KICK_MEMBERS: 1n << 1n,
  BAN_MEMBERS: 1n << 2n,
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  ADD_REACTIONS: 1n << 6n,
  VIEW_AUDIT_LOG: 1n << 7n,
  PRIORITY_SPEAKER: 1n << 8n,
  STREAM: 1n << 9n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  MANAGE_MESSAGES: 1n << 13n,
  EMBED_LINKS: 1n << 14n,
  ATTACH_FILES: 1n << 15n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MENTION_EVERYONE: 1n << 17n,
  USE_EXTERNAL_EMOJIS: 1n << 18n,
  CONNECT: 1n << 20n,
  SPEAK: 1n << 21n,
  MUTE_MEMBERS: 1n << 22n,
  DEAFEN_MEMBERS: 1n << 23n,
  MOVE_MEMBERS: 1n << 24n,
  CHANGE_NICKNAME: 1n << 26n,
  MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_ROLES: 1n << 28n,
  MANAGE_WEBHOOKS: 1n << 29n,
  MANAGE_EMOJIS_AND_STICKERS: 1n << 30n,
  MANAGE_EVENTS: 1n << 33n,
  MANAGE_THREADS: 1n << 34n,
  MODERATE_MEMBERS: 1n << 40n,
} as const;

export const ALL_PERMISSIONS = Object.values(PERM).reduce((a, b) => a | b, 0n);

export interface PermissionMeta {
  key: keyof typeof PERM;
  bit: bigint;
  label: string;
  description: string;
}

export const PERMISSION_GROUPS: ReadonlyArray<{
  title: string;
  items: ReadonlyArray<PermissionMeta>;
}> = [
  {
    title: "General Server",
    items: [
      { key: "ADMINISTRATOR", bit: PERM.ADMINISTRATOR, label: "Administrator", description: "Grants every permission and bypasses channel overwrites." },
      { key: "MANAGE_GUILD", bit: PERM.MANAGE_GUILD, label: "Manage Server", description: "Edit server name, icon, banner, and overview." },
      { key: "MANAGE_ROLES", bit: PERM.MANAGE_ROLES, label: "Manage Roles", description: "Create, edit, reorder, and assign lower roles." },
      { key: "MANAGE_CHANNELS", bit: PERM.MANAGE_CHANNELS, label: "Manage Channels", description: "Create, edit, reorder, and delete channels." },
      { key: "VIEW_AUDIT_LOG", bit: PERM.VIEW_AUDIT_LOG, label: "View Audit Log", description: "Inspect server moderation and config history." },
      { key: "MANAGE_EMOJIS_AND_STICKERS", bit: PERM.MANAGE_EMOJIS_AND_STICKERS, label: "Manage Expressions", description: "Upload, rename, and delete custom emojis & stickers." },
      { key: "CREATE_INSTANT_INVITE", bit: PERM.CREATE_INSTANT_INVITE, label: "Create Invite", description: "Generate invite links to this server." },
    ],
  },
  {
    title: "Moderation",
    items: [
      { key: "KICK_MEMBERS", bit: PERM.KICK_MEMBERS, label: "Kick Members", description: "Remove members from the server." },
      { key: "BAN_MEMBERS", bit: PERM.BAN_MEMBERS, label: "Ban Members", description: "Permanently ban and unban members." },
      { key: "MODERATE_MEMBERS", bit: PERM.MODERATE_MEMBERS, label: "Timeout Members", description: "Temporarily silence members in chat and voice." },
      { key: "MANAGE_NICKNAMES", bit: PERM.MANAGE_NICKNAMES, label: "Manage Nicknames", description: "Change other members' server nicknames." },
      { key: "MANAGE_MESSAGES", bit: PERM.MANAGE_MESSAGES, label: "Manage Messages", description: "Delete or pin messages sent by other users." },
    ],
  },
  {
    title: "Text & Voice",
    items: [
      { key: "VIEW_CHANNEL", bit: PERM.VIEW_CHANNEL, label: "View Channels", description: "See text and voice channels." },
      { key: "SEND_MESSAGES", bit: PERM.SEND_MESSAGES, label: "Send Messages", description: "Send messages in text and forum channels." },
      { key: "CONNECT", bit: PERM.CONNECT, label: "Connect (Voice)", description: "Join voice channels." },
      { key: "SPEAK", bit: PERM.SPEAK, label: "Speak", description: "Talk in voice channels." },
      { key: "STREAM", bit: PERM.STREAM, label: "Video / Screenshare", description: "Share screen or webcam in voice channels." },
      { key: "MUTE_MEMBERS", bit: PERM.MUTE_MEMBERS, label: "Mute Members", description: "Server-mute members in voice channels." },
      { key: "DEAFEN_MEMBERS", bit: PERM.DEAFEN_MEMBERS, label: "Deafen Members", description: "Server-deafen members in voice channels." },
      { key: "MOVE_MEMBERS", bit: PERM.MOVE_MEMBERS, label: "Move Members", description: "Drag/move or disconnect members in voice channels." },
    ],
  },
];

export function parsePermBits(raw?: string | number | null): bigint {
  if (raw === null || raw === undefined || raw === "") return 0n;
  try {
    return BigInt(raw);
  } catch {
    return 0n;
  }
}

export function hasPerm(bits: bigint, flag: bigint): boolean {
  return (bits & PERM.ADMINISTRATOR) !== 0n || (bits & flag) === flag;
}

/**
 * Computes effective guild-wide permissions for the current user from owner_id,
 * @everyone role, and all assigned user roles.
 */
export function computeGuildPermissions(
  guild: GuildSummary | null | undefined,
  currentUserId: string
): bigint {
  if (!guild) return 0n;
  if (guild.owner_id && guild.owner_id === currentUserId) {
    return ALL_PERMISSIONS;
  }
  const myRoles = new Set(guild.my_role_ids ?? []);
  let bits = parsePermBits(guild.everyone_permissions);
  for (const role of guild.roles ?? []) {
    if (role.id === guild.id || myRoles.has(role.id)) {
      bits |= parsePermBits(role.permissions);
    }
  }
  if ((bits & PERM.ADMINISTRATOR) !== 0n) {
    return ALL_PERMISSIONS;
  }
  return bits;
}

/**
 * Computes effective permissions for a specific channel by applying Discord's
 * overwrite precedence: @everyone overwrite -> combined role overwrites -> member overwrite.
 */
export function computeChannelPermissions(
  guild: GuildSummary | null | undefined,
  channel: ChannelSummary | null | undefined,
  currentUserId: string
): bigint {
  let bits = computeGuildPermissions(guild, currentUserId);
  if (!guild || !channel || (bits & PERM.ADMINISTRATOR) !== 0n) {
    return bits;
  }
  const overwrites = channel.permission_overwrites ?? [];
  if (overwrites.length === 0) return bits;

  // 1. @everyone overwrite
  const everyoneOw = overwrites.find((o) => o.id === guild.id);
  if (everyoneOw) {
    bits &= ~parsePermBits(everyoneOw.deny);
    bits |= parsePermBits(everyoneOw.allow);
  }

  // 2. Combined role overwrites
  const myRoles = new Set(guild.my_role_ids ?? []);
  let roleAllow = 0n;
  let roleDeny = 0n;
  for (const ow of overwrites) {
    if (ow.kind === 0 && myRoles.has(ow.id)) {
      roleAllow |= parsePermBits(ow.allow);
      roleDeny |= parsePermBits(ow.deny);
    }
  }
  bits &= ~roleDeny;
  bits |= roleAllow;

  // 3. Direct member overwrite
  const memberOw = overwrites.find(
    (o) => o.kind === 1 && o.id === currentUserId
  );
  if (memberOw) {
    bits &= ~parsePermBits(memberOw.deny);
    bits |= parsePermBits(memberOw.allow);
  }

  return bits;
}
