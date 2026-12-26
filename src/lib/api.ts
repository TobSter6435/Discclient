import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";

export interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  discriminator: string;
  avatar: string | null;
  avatar_url: string;
}

export interface UserSummary {
  id: string;
  username: string;
  global_name: string | null;
  discriminator: string;
  avatar_url: string;
}

export interface SavedAccountSummary {
  id: string;
  username: string;
  global_name: string | null;
  discriminator: string;
  avatar_url: string;
}

export interface UserBadge {
  id: string;
  description: string;
  icon_url: string;
}

export interface MutualGuild {
  id: string;
  nick: string | null;
}

export interface AccountDetails {
  id: string;
  username: string;
  global_name: string | null;
  discriminator: string;
  avatar_url: string;
  banner_url: string | null;
  accent_color: number | null;
  bio: string | null;
  pronouns: string | null;
  email: string | null;
  phone: string | null;
  verified: boolean;
  mfa_enabled: boolean;
}

export interface AuthSessionInfo {
  id_hash: string;
  os: string;
  platform: string;
  location: string;
  approx_last_used_time: string;
}

export interface UserConnection {
  id: string;
  name: string;
  kind: string;
  verified: boolean;
  visibility: number;
}

export interface LocalProfileOverride {
  displayName?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  themePrimary?: string | null;
  themeAccent?: string | null;
  nameColor?: string | null;
  avatarBorderColor?: string | null;
  customBadge?: string | null;
  bioStyle?: string | null;
  localNote?: string | null;
}

export type ProfileOverridesMap = Record<string, LocalProfileOverride>;

export interface UserProfile {
  user: UserSummary;
  banner_url: string | null;
  accent_color: number | null;
  bio: string | null;
  pronouns: string | null;
  badges: UserBadge[];
  mutual_friends_count: number | null;
  mutual_guilds: MutualGuild[];
  premium_since: string | null;
}

export interface UserActivity {
  name: string;
  /** 0 = Playing, 1 = Streaming, 2 = Listening, 3 = Watching, 4 = Custom Status, 5 = Competing */
  kind: number;
  state: string | null;
  details: string | null;
  emoji: string | null;
}

export interface ReadStateEntry {
  channel_id: string;
  last_message_id: string | null;
  mention_count: number;
}

export interface CustomEmoji {
  id: string;
  name: string;
  animated: boolean;
  guild_id: string;
  url: string;
}

export interface PermissionOverwrite {
  id: string;
  kind: number;
  allow: string;
  deny: string;
}

export interface ChannelSummary {
  id: string;
  guild_id: string | null;
  name: string;
  /** 0 = text, 2 = voice, 4 = category, 5 = announcement, 15 = forum */
  kind: number;
  parent_id: string | null;
  position: number;
  topic: string | null;
  can_view: boolean;
  last_message_id?: string | null;
  permission_overwrites?: PermissionOverwrite[];
}

export interface GuildRole {
  id: string;
  name: string;
  color: number;
  position: number;
  mentionable: boolean;
  permissions?: string;
}

export interface GuildSticker {
  id: string;
  name: string;
  description: string | null;
  tags: string | null;
  /** 1 = PNG, 2 = APNG, 3 = LOTTIE, 4 = GIF */
  format_type: number;
  guild_id: string | null;
  pack_id: string | null;
  url: string;
}

export interface StickerPack {
  id: string;
  name: string;
  stickers: GuildSticker[];
}

export interface GuildSummary {
  id: string;
  name: string;
  icon_url: string | null;
  owner_id?: string | null;
  my_role_ids?: string[];
  everyone_permissions?: string | null;
  channels: ChannelSummary[];
  emojis: CustomEmoji[];
  roles: GuildRole[];
  stickers?: GuildSticker[];
}

export interface GuildFolder {
  id: string | null;
  name: string | null;
  color: number | null;
  guild_ids: string[];
}

export interface DmChannel {
  id: string;
  /** 1 = 1-on-1 DM, 3 = Group DM */
  kind: number;
  name: string | null;
  icon_url: string | null;
  recipients: UserSummary[];
  last_message_id: string | null;
  is_message_request?: boolean;
}

export interface GuildNotificationSettings {
  guild_id: string;
  muted: boolean;
  /** 0 = All Messages, 1 = Only @mentions, 2 = Nothing */
  message_notifications: number;
  hide_muted_channels: boolean;
}

export interface Relationship {
  id: string;
  /** 1 = Friend, 2 = Blocked, 3 = Incoming, 4 = Outgoing */
  kind: number;
  user: UserSummary;
}

export interface Attachment {
  id: string;
  filename: string;
  url: string;
  content_type: string | null;
  size: number;
  width?: number | null;
  height?: number | null;
  duration_secs?: number | null;
  waveform?: string | null;
  flags?: number;
}

export interface EmbedAuthor {
  name: string;
  url: string | null;
  icon_url: string | null;
}

export interface EmbedField {
  name: string;
  value: string;
  inline: boolean;
}

export interface EmbedMedia {
  url: string;
  proxy_url: string | null;
  width: number | null;
  height: number | null;
}

export interface EmbedFooter {
  text: string;
  icon_url: string | null;
}

export interface MessageEmbed {
  kind: string;
  title: string | null;
  description: string | null;
  url: string | null;
  color: number | null;
  provider_name?: string | null;
  author: EmbedAuthor | null;
  thumbnail: EmbedMedia | null;
  image: EmbedMedia | null;
  video: EmbedMedia | null;
  footer: EmbedFooter | null;
  fields: EmbedField[];
}

export interface MessageReaction {
  emoji_id: string | null;
  emoji_name: string;
  emoji_animated: boolean;
  count: number;
  me: boolean;
}

export interface MessageSticker {
  id: string;
  name: string;
  format_type: number;
  url: string;
}

export interface ReferencedMessage {
  id: string;
  author_name: string;
  author_avatar_url: string;
  content: string;
}

export interface ComponentEmoji {
  id: string | null;
  name: string | null;
  animated: boolean;
}

export interface SelectOption {
  label: string;
  value: string;
  description: string | null;
  default: boolean;
}

export interface MessageComponent {
  kind: number;
  custom_id: string | null;
  style: number | null;
  label: string | null;
  url: string | null;
  placeholder: string | null;
  disabled: boolean;
  emoji: ComponentEmoji | null;
  options: SelectOption[];
}

export interface MessageActionRow {
  components: MessageComponent[];
}

export interface Message {
  id: string;
  channel_id: string;
  guild_id: string | null;
  application_id?: string | null;
  author: UserSummary;
  content: string;
  timestamp: string;
  edited_timestamp: string | null;
  flags?: number;
  mention_everyone?: boolean;
  mentions?: UserSummary[];
  mention_roles?: string[];
  attachments: Attachment[];
  embeds?: MessageEmbed[];
  reactions?: MessageReaction[];
  stickers?: MessageSticker[];
  components?: MessageActionRow[];
  referenced_message: ReferencedMessage | null;
  /** Local-only flag for optimistic messages before Discord confirms delivery. */
  pending?: boolean;
  /** Local-only flags for offline queued messages. */
  queuedOffline?: boolean;
  queuedActionId?: number;
  queuedError?: string | null;
}

export interface EditRevision {
  content: string;
  edited_at: number;
}

export interface ChannelMessageLogs {
  deleted_ids: string[];
  edit_history: Record<string, EditRevision[]>;
}

export interface PendingAction {
  id: number;
  action_type: "send_message" | "edit_message" | "delete_message" | "toggle_reaction" | string;
  channel_id: string;
  payload_json: string;
  temp_id: string | null;
  created_at: number;
  status: string;
  last_error: string | null;
}

export interface FlushedActionResult {
  action_id: number;
  action_type: string;
  channel_id: string;
  temp_id: string | null;
  ok: boolean;
  message: Message | null;
  error: string | null;
}

export interface BookmarkEntry {
  message_id: string;
  channel_id: string;
  guild_id: string | null;
  channel_name: string;
  author_name: string;
  author_avatar: string;
  content: string;
  timestamp: string;
  note: string;
  tag: string;
  created_at: number;
}

export interface OpenGraphMeta {
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  site_name: string | null;
}

export interface CacheStats {
  db_size_bytes: number;
  message_count: number;
  channel_count: number;
  guild_count: number;
  bookmark_count: number;
  pending_action_count: number;
  deleted_log_count: number;
  edit_log_count: number;
}

export interface LocalSearchHit {
  message: Message;
  channel_name: string | null;
}

export interface MessageUpdate {
  id: string;
  channel_id: string;
  content: string | null;
  edited_timestamp: string | null;
  embeds?: MessageEmbed[] | null;
  components?: MessageActionRow[] | null;
}

export interface UploadFile {
  filename: string;
  content_type: string | null;
  data_base64: string;
}

export interface GifResult {
  id: string;
  title: string;
  preview_url: string;
  static_preview_url?: string | null;
  send_url: string;
  is_video: boolean;
  width?: number | null;
  height?: number | null;
  order?: number | null;
  format?: number | null;
}

export interface ApplicationCommandChoice {
  name: string;
  value: string;
}

export interface ApplicationCommandOption {
  name: string;
  description: string;
  kind: number;
  required: boolean;
  choices: ApplicationCommandChoice[];
}

export interface ApplicationCommand {
  id: string;
  application_id: string;
  application_name: string;
  application_icon_url?: string | null;
  name: string;
  display_name: string;
  subcommand_group?: string | null;
  subcommand?: string | null;
  description: string;
  version: string;
  options: ApplicationCommandOption[];
}

export interface SlashCommandOptionInput {
  name: string;
  kind: number;
  value: string;
}

export interface VoiceStateInfo {
  guild_id: string | null;
  channel_id: string | null;
  user_id: string;
  session_id: string;
  deaf: boolean;
  mute: boolean;
  self_deaf: boolean;
  self_mute: boolean;
  self_stream: boolean;
  self_video: boolean;
  suppress: boolean;
  user: UserSummary | null;
}

export interface GuildSoundboardSound {
  sound_id: string;
  name: string;
  volume: number;
  emoji_id: string | null;
  emoji_name: string | null;
  guild_id: string | null;
  available: boolean;
  url: string;
}

export interface AudioDeviceInfo {
  name: string;
  is_default: boolean;
}

export interface AudioDeviceList {
  backend: string;
  sample_rate: number;
  inputs: AudioDeviceInfo[];
  outputs: AudioDeviceInfo[];
}

export interface VoiceConfigPayload {
  input_device: string | null;
  output_device: string | null;
  input_volume: number;
  input_boost_db: number;
  output_volume: number;
  input_mode: "vad" | "ptt";
  vad_threshold_db: number;
  vad_auto_sensitivity: boolean;
  ptt_release_ms: number;
  noise_suppression: "off" | "rnnoise";
  echo_cancellation: boolean;
  auto_gain_control: boolean;
  attenuation: boolean;
  soundboard_volume: number;
  bitrate_kbps: number;
}

export interface VoiceDiagnostics {
  state: "disconnected" | "connecting" | "connected" | "reconnecting" | "error" | string;
  guild_id: string | null;
  channel_id: string | null;
  channel_name: string | null;
  self_mute: boolean;
  self_deaf: boolean;
  self_video: boolean;
  self_stream: boolean;
  backend: string;
  sample_rate: number;
  input_device: string;
  output_device: string;
  region: string | null;
  ping_ms: number | null;
  packet_loss_pct: number;
  codec: string;
  bitrate_kbps: number;
  encryption_mode: string | null;
  noise_suppression: string;
  error: string | null;
}

export interface VoiceSpeakingEvent {
  user_id: string;
  ssrc: number;
  speaking: boolean;
}

export interface MicLevelEvent {
  db: number;
  rms: number;
  active: boolean;
}

export interface SoundboardClip {
  id: string;
  name: string;
  icon: string;
  category: string;
  file_name: string;
  duration_ms: number;
  volume: number;
  hotkey: string | null;
}

export interface CommunitySound {
  id: string;
  title: string;
  category: string;
  author: string;
  thumbnail_url: string | null;
  audio_url: string;
  source: string;
}

export interface StreamDescriptor {
  stream_id: string;
  owner_user_id: string;
  owner_name: string;
  title: string;
  kind: "camera" | "screen";
  resolution: string;
  fps: number;
  bitrate_kbps: number;
  codec: string;
  has_audio: boolean;
  popped_out: boolean;
}

export interface StreamFrameSync {
  stream_id: string;
  data_url: string;
  width: number;
  height: number;
  fps: number;
  bitrate_kbps: number;
  codec: string;
}

export interface CaptureSourceInfo {
  id: string;
  name: string;
  kind: "screen" | "window";
  backend: string;
}

export interface VoicemodVoice {
  id: string;
  friendly_name: string;
  favorited: boolean;
  is_custom: boolean;
}

export interface VoicemodSound {
  id: string;
  name: string;
  soundboard_name: string;
}

export interface VoicemodState {
  state: "disconnected" | "connecting" | "connected" | "unavailable" | string;
  port: number;
  active_voice_id: string | null;
  voice_changer_enabled: boolean;
  hear_myself_enabled: boolean;
  background_effects_enabled: boolean;
  voices: VoicemodVoice[];
  sounds: VoicemodSound[];
  error: string | null;
}

export interface ReadySnapshot {
  guilds: GuildSummary[];
  guild_folders: GuildFolder[];
  private_channels: DmChannel[];
  relationships: Relationship[];
  presences: Record<string, string>;
  activities: Record<string, UserActivity[]>;
  read_states: ReadStateEntry[];
  muted_guilds: string[];
  guild_settings?: Record<string, GuildNotificationSettings>;
  notes?: Record<string, string>;
  voice_states?: VoiceStateInfo[];
}

export type GatewayEvent =
  | { type: "status"; state: string; message: string | null }
  | ({ type: "ready" } & ReadySnapshot)
  | { type: "guild_folders_update"; guild_folders: GuildFolder[] }
  | { type: "message_create"; message: Message }
  | { type: "message_update"; update: MessageUpdate }
  | {
      type: "message_delete";
      id: string;
      channel_id: string;
      guild_id: string | null;
    }
  | {
      type: "channel_create";
      dm: DmChannel | null;
      guild_channel: ChannelSummary | null;
    }
  | { type: "channel_delete"; id: string; guild_id: string | null }
  | { type: "relationship_add"; relationship: Relationship }
  | { type: "relationship_remove"; id: string }
  | {
      type: "presence_update";
      user_id: string;
      status: string;
      activities: UserActivity[];
    }
  | {
      type: "reaction_update";
      channel_id: string;
      message_id: string;
      user_id: string;
      emoji_id: string | null;
      emoji_name: string;
      emoji_animated: boolean;
      added: boolean;
    }
  | {
      type: "typing_start";
      channel_id: string;
      user_id: string;
      timestamp: number;
    }
  | {
      type: "message_ack";
      channel_id: string;
      message_id: string;
    }
  | {
      type: "guild_muted_update";
      guild_id: string;
      muted: boolean;
    }
  | {
      type: "guild_settings_update";
      settings: GuildNotificationSettings;
    }
  | {
      type: "guild_delete";
      id: string;
    }
  | {
      type: "note_update";
      user_id: string;
      note: string;
    }
  | {
      type: "voice_state_update";
      voice_state: VoiceStateInfo;
    }
  | {
      type: "voice_server_update";
      token: string;
      guild_id: string | null;
      channel_id: string | null;
      endpoint: string | null;
    }
  | {
      type: "call_create";
      channel_id: string;
      ringing: string[];
    }
  | {
      type: "call_delete";
      channel_id: string;
    }
  | {
      type: "ping";
      ms: number;
    };

export type AuthErrorKind =
  | "empty_token"
  | "invalid_token"
  | "network"
  | "storage"
  | "unknown";

export interface AuthError {
  kind: AuthErrorKind;
  message: string;
}

const KNOWN_ERROR_KINDS: ReadonlySet<string> = new Set([
  "empty_token",
  "invalid_token",
  "network",
  "storage",
]);

export function parseAuthError(error: unknown): AuthError {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { kind?: unknown; message?: unknown };
    if (
      typeof candidate.kind === "string" &&
      KNOWN_ERROR_KINDS.has(candidate.kind) &&
      typeof candidate.message === "string"
    ) {
      return {
        kind: candidate.kind as AuthErrorKind,
        message: candidate.message,
      };
    }
    if (typeof candidate.message === "string") {
      return { kind: "unknown", message: candidate.message };
    }
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return { kind: "unknown", message: error };
  }

  return {
    kind: "unknown",
    message: "An unexpected error occurred. Please try again.",
  };
}

export function formatError(error: unknown): string {
  return parseAuthError(error).message;
}

export function displayNameOf(user: {
  username: string;
  global_name: string | null;
}): string {
  return user.global_name ?? user.username;
}

export function handleOf(user: {
  username: string;
  discriminator: string;
}): string {
  return user.discriminator === "0"
    ? `@${user.username}`
    : `${user.username}#${user.discriminator}`;
}

export function formatDmTitle(dm: DmChannel): string {
  if (dm.name && dm.name.trim().length > 0) return dm.name;
  if (dm.recipients.length === 0) return "Direct Message";
  return dm.recipients.map(displayNameOf).join(", ");
}

export function getDmAvatar(dm: DmChannel): string | null {
  if (dm.icon_url) return dm.icon_url;
  if (dm.kind === 1 && dm.recipients[0]) return dm.recipients[0].avatar_url;
  return null;
}

export function snowflakeCreatedAt(snowflake: string): Date | null {
  try {
    const ms = Number((BigInt(snowflake) >> 22n) + 1420070400000n);
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function isSnowflakeNewer(
  latest: string | null | undefined,
  read: string | null | undefined
): boolean {
  if (!latest) return false;
  if (!read) return true;
  try {
    return BigInt(latest) > BigInt(read);
  } catch {
    return false;
  }
}

// --- Auth & session commands ---

export function restoreSession(): Promise<DiscordUser | null> {
  return invoke<DiscordUser | null>("restore_session");
}

export function startInWindowDiscordLogin(): Promise<void> {
  return invoke<void>("start_in_window_discord_login");
}

export function loginWithToken(token: string): Promise<DiscordUser> {
  return invoke<DiscordUser>("login_with_token", { token });
}

export function logout(): Promise<void> {
  return invoke<void>("logout");
}

export function listSavedAccounts(): Promise<SavedAccountSummary[]> {
  return invoke<SavedAccountSummary[]>("list_saved_accounts");
}

export function switchAccount(userId: string): Promise<DiscordUser> {
  return invoke<DiscordUser>("switch_account", { userId });
}

export function startAddAccountLogin(): Promise<void> {
  return invoke<void>("start_add_account_login");
}

export function removeSavedAccount(
  userId: string
): Promise<SavedAccountSummary[]> {
  return invoke<SavedAccountSummary[]>("remove_saved_account", { userId });
}

// --- Gateway & Discord REST commands ---

export function startGateway(): Promise<ReadySnapshot | null> {
  return invoke<ReadySnapshot | null>("start_gateway");
}

export function stopGateway(): Promise<void> {
  return invoke<void>("stop_gateway");
}

export function onGatewayEvent(
  handler: (event: GatewayEvent) => void
): Promise<UnlistenFn> {
  return listen<GatewayEvent>("gateway-event", (evt) => handler(evt.payload));
}

export function onSessionExpired(handler: () => void): Promise<UnlistenFn> {
  return listen("session-expired", () => handler());
}

export function getGuildChannels(guildId: string): Promise<ChannelSummary[]> {
  return invoke<ChannelSummary[]>("get_guild_channels", { guildId });
}

export function getMessages(
  channelId: string,
  before?: string | null
): Promise<Message[]> {
  return invoke<Message[]>("get_messages", {
    channelId,
    before: before ?? null,
  });
}

export function getCachedMessages(
  channelId: string,
  includeDeleted = false
): Promise<Message[] | null> {
  return invoke<Message[] | null>("get_cached_messages", {
    channelId,
    includeDeleted,
  });
}

export function prefetchChannelMessages(channelId: string): Promise<void> {
  return invoke<void>("prefetch_channel_messages", { channelId });
}

export function getMessagesAround(
  channelId: string,
  aroundId: string
): Promise<Message[]> {
  return invoke<Message[]>("get_messages_around", { channelId, aroundId });
}

export function sendMessage(
  channelId: string,
  content: string,
  replyToMessageId?: string | null
): Promise<Message> {
  return invoke<Message>("send_message", {
    channelId,
    content,
    replyToMessageId: replyToMessageId ?? null,
  });
}

export function sendMessageWithFiles(
  channelId: string,
  content: string,
  files: UploadFile[],
  replyToMessageId?: string | null
): Promise<Message> {
  return invoke<Message>("send_message_with_files", {
    channelId,
    content,
    replyToMessageId: replyToMessageId ?? null,
    files,
  });
}

export function editMessage(
  channelId: string,
  messageId: string,
  content: string
): Promise<Message> {
  return invoke<Message>("edit_message", { channelId, messageId, content });
}

export function deleteMessage(
  channelId: string,
  messageId: string
): Promise<void> {
  return invoke<void>("delete_message", { channelId, messageId });
}

export function sendFriendRequest(username: string): Promise<void> {
  return invoke<void>("send_friend_request", { username });
}

export function acceptFriendRequest(userId: string): Promise<void> {
  return invoke<void>("accept_friend_request", { userId });
}

export function removeRelationship(userId: string): Promise<void> {
  return invoke<void>("remove_relationship", { userId });
}

export function openDm(recipientId: string): Promise<DmChannel> {
  return invoke<DmChannel>("open_dm", { recipientId });
}

export function createGroupDm(recipientIds: string[]): Promise<DmChannel> {
  return invoke<DmChannel>("create_group_dm", { recipientIds });
}

export function getFavoriteGifs(forceRefresh = false): Promise<GifResult[]> {
  return invoke<GifResult[]>("get_favorite_gifs", { forceRefresh });
}

export function searchGifs(
  query?: string | null,
  apiKey?: string | null
): Promise<GifResult[]> {
  return invoke<GifResult[]>("search_gifs", {
    query: query ?? null,
    apiKey: apiKey ?? null,
  });
}

export function toggleFavoriteGif(
  gif: GifResult,
  favorite: boolean
): Promise<GifResult[]> {
  return invoke<GifResult[]>("toggle_favorite_gif", { gif, favorite });
}

export function getStickerPacks(): Promise<StickerPack[]> {
  return invoke<StickerPack[]>("get_sticker_packs");
}

export function getStickerLottie(stickerId: string): Promise<string> {
  return invoke<string>("get_sticker_lottie", { stickerId });
}

export function sendSticker(
  channelId: string,
  stickerId: string,
  replyToMessageId?: string | null
): Promise<Message> {
  return invoke<Message>("send_sticker", {
    channelId,
    stickerId,
    replyToMessageId: replyToMessageId ?? null,
  });
}

export function toggleReaction(
  channelId: string,
  messageId: string,
  emojiName: string,
  emojiId: string | null,
  add: boolean
): Promise<void> {
  return invoke<void>("toggle_reaction", {
    channelId,
    messageId,
    emojiName,
    emojiId,
    add,
  });
}

export function getApplicationCommands(
  guildId: string | null,
  channelId: string
): Promise<ApplicationCommand[]> {
  return invoke<ApplicationCommand[]>("get_application_commands", {
    guildId,
    channelId,
  });
}

export function invokeSlashCommand(params: {
  channelId: string;
  guildId: string | null;
  commandId: string;
  applicationId: string;
  version: string;
  name: string;
  subcommandGroup?: string | null;
  subcommand?: string | null;
  options: SlashCommandOptionInput[];
}): Promise<void> {
  return invoke<void>("invoke_slash_command", params);
}

export function clickMessageComponent(params: {
  channelId: string;
  guildId: string | null;
  messageId: string;
  applicationId: string;
  messageFlags?: number;
  componentType: number;
  customId: string;
  values?: string[] | null;
}): Promise<void> {
  return invoke<void>("click_message_component", {
    channelId: params.channelId,
    guildId: params.guildId,
    messageId: params.messageId,
    applicationId: params.applicationId,
    messageFlags: params.messageFlags ?? 0,
    componentType: params.componentType,
    customId: params.customId,
    values: params.values ?? null,
  });
}

export function downloadMediaFile(params: {
  url?: string | null;
  dataBase64?: string | null;
  filename: string;
}): Promise<string> {
  return invoke<string>("download_media_file", {
    url: params.url ?? null,
    dataBase64: params.dataBase64 ?? null,
    filename: params.filename,
  });
}

// --- v0.3: Profiles, Typing, Read ACK, Search, Server Management & Notifications ---

export function getUserProfile(
  userId: string,
  guildId?: string | null
): Promise<UserProfile> {
  return invoke<UserProfile>("get_user_profile", {
    userId,
    guildId: guildId ?? null,
  });
}

export function sendTyping(channelId: string): Promise<void> {
  return invoke<void>("send_typing", { channelId });
}

export function ackMessage(
  channelId: string,
  messageId: string
): Promise<void> {
  return invoke<void>("ack_message", { channelId, messageId });
}

export function searchMessages(
  guildId: string | null,
  channelId: string,
  query: string
): Promise<Message[]> {
  return invoke<Message[]>("search_messages", {
    guildId,
    channelId,
    query,
  });
}

export function setGuildMuted(
  guildId: string,
  muted: boolean
): Promise<void> {
  return invoke<void>("set_guild_muted", { guildId, muted });
}

export function updateGuildSettings(params: {
  guildId: string;
  muted?: boolean | null;
  muteSeconds?: number | null;
  messageNotifications?: number | null;
  hideMutedChannels?: boolean | null;
}): Promise<void> {
  return invoke<void>("update_guild_settings", {
    guildId: params.guildId,
    muted: params.muted ?? null,
    muteSeconds: params.muteSeconds ?? null,
    messageNotifications: params.messageNotifications ?? null,
    hideMutedChannels: params.hideMutedChannels ?? null,
  });
}

export function setUserNote(userId: string, note: string): Promise<void> {
  return invoke<void>("set_user_note", { userId, note });
}

export function closeDmChannel(channelId: string): Promise<void> {
  return invoke<void>("close_dm_channel", { channelId });
}

export function blockUser(userId: string): Promise<void> {
  return invoke<void>("block_user", { userId });
}

export function createChannelInvite(channelId: string): Promise<string> {
  return invoke<string>("create_channel_invite", { channelId });
}

export function updateGuildNickname(
  guildId: string,
  nick: string | null
): Promise<void> {
  return invoke<void>("update_guild_nickname", { guildId, nick });
}

export function leaveGuild(guildId: string): Promise<void> {
  return invoke<void>("leave_guild", { guildId });
}

export function setDmMuted(channelId: string, muted: boolean): Promise<void> {
  return invoke<void>("set_dm_muted", { channelId, muted });
}

export function saveGuildFolders(folders: GuildFolder[]): Promise<void> {
  return invoke<void>("save_guild_folders", { folders });
}

export function sendDesktopNotification(
  title: string,
  body: string,
  opts?: {
    channelId?: string | null;
    guildId?: string | null;
    messageId?: string | null;
  }
): Promise<void> {
  return invoke<void>("send_desktop_notification", {
    title,
    body,
    channelId: opts?.channelId ?? null,
    guildId: opts?.guildId ?? null,
    messageId: opts?.messageId ?? null,
  });
}

// --- v0.2.0: Settings, Local Profile Overrides, Account Profile Sync, Devices & Connections ---

export function loadClientSettings(): Promise<unknown | null> {
  return invoke<unknown | null>("load_client_settings");
}

export function saveClientSettings(settings: unknown): Promise<void> {
  return invoke<void>("save_client_settings", { settings });
}

export function clearLocalCaches(): Promise<void> {
  return invoke<void>("clear_local_caches");
}

export function loadProfileOverrides(): Promise<ProfileOverridesMap> {
  return invoke<ProfileOverridesMap>("load_profile_overrides");
}

export function saveProfileOverride(
  userId: string,
  overrideData: LocalProfileOverride
): Promise<ProfileOverridesMap> {
  return invoke<ProfileOverridesMap>("save_profile_override", {
    userId,
    overrideData,
  });
}

export function resetProfileOverride(
  userId: string
): Promise<ProfileOverridesMap> {
  return invoke<ProfileOverridesMap>("reset_profile_override", { userId });
}

export function getAccountDetails(): Promise<AccountDetails> {
  return invoke<AccountDetails>("get_account_details");
}

export function updateOwnAccount(params: {
  globalName?: string | null;
  avatarDataUri?: string | null;
  bannerDataUri?: string | null;
}): Promise<AccountDetails> {
  return invoke<AccountDetails>("update_own_account", {
    globalName: params.globalName ?? null,
    avatarDataUri: params.avatarDataUri ?? null,
    bannerDataUri: params.bannerDataUri ?? null,
  });
}

export function updateOwnProfile(params: {
  bio?: string | null;
  pronouns?: string | null;
  accentColor?: number | null;
}): Promise<void> {
  return invoke<void>("update_own_profile", {
    bio: params.bio ?? null,
    pronouns: params.pronouns ?? null,
    accentColor: params.accentColor ?? null,
  });
}

export function updateOwnStatus(params: {
  status: string;
  customText?: string | null;
  customEmoji?: string | null;
}): Promise<void> {
  return invoke<void>("update_own_status", {
    status: params.status,
    customText: params.customText ?? null,
    customEmoji: params.customEmoji ?? null,
  });
}

export function getAuthSessions(): Promise<AuthSessionInfo[]> {
  return invoke<AuthSessionInfo[]>("get_auth_sessions");
}

export function revokeAuthSession(sessionIdHash: string): Promise<void> {
  return invoke<void>("revoke_auth_session", { sessionIdHash });
}

export function getUserConnections(): Promise<UserConnection[]> {
  return invoke<UserConnection[]>("get_user_connections");
}

export function updatePrivacySettings(params: {
  explicitContentFilter?: number | null;
  defaultGuildsRestricted?: boolean | null;
  friendSourceAll?: boolean | null;
  friendSourceMutualGuilds?: boolean | null;
  friendSourceMutualFriends?: boolean | null;
}): Promise<void> {
  return invoke<void>("update_privacy_settings", {
    explicitContentFilter: params.explicitContentFilter ?? null,
    defaultGuildsRestricted: params.defaultGuildsRestricted ?? null,
    friendSourceAll: params.friendSourceAll ?? null,
    friendSourceMutualGuilds: params.friendSourceMutualGuilds ?? null,
    friendSourceMutualFriends: params.friendSourceMutualFriends ?? null,
  });
}

// --- v0.3.0: SQLite Cache, FTS5 Search, Offline Queue, Persistent Logger, Bookmarks, OpenGraph & Voice Messages ---

export function searchLocalMessages(
  query: string,
  channelId?: string | null,
  limit = 40
): Promise<LocalSearchHit[]> {
  return invoke<LocalSearchHit[]>("search_local_messages", {
    query,
    channelId: channelId ?? null,
    limit,
  });
}

export function getCacheStats(): Promise<CacheStats> {
  return invoke<CacheStats>("get_cache_stats");
}

export function recordMessageEditLog(params: {
  messageId: string;
  channelId: string;
  previousContent: string;
  newContent?: string | null;
  editedTimestamp?: string | null;
}): Promise<void> {
  return invoke<void>("record_message_edit_log", {
    messageId: params.messageId,
    channelId: params.channelId,
    previousContent: params.previousContent,
    newContent: params.newContent ?? null,
    editedTimestamp: params.editedTimestamp ?? null,
  });
}

export function recordMessageDeleteLog(
  messageId: string,
  keepForLogger: boolean
): Promise<void> {
  return invoke<void>("record_message_delete_log", {
    messageId,
    keepForLogger,
  });
}

export function getChannelMessageLogs(
  channelId: string
): Promise<ChannelMessageLogs> {
  return invoke<ChannelMessageLogs>("get_channel_message_logs", { channelId });
}

export function clearMessageLogs(): Promise<void> {
  return invoke<void>("clear_message_logs");
}

export function enqueueOfflineAction(params: {
  actionType: string;
  channelId: string;
  payload: unknown;
  tempId?: string | null;
}): Promise<PendingAction> {
  return invoke<PendingAction>("enqueue_offline_action", {
    actionType: params.actionType,
    channelId: params.channelId,
    payloadJson: JSON.stringify(params.payload),
    tempId: params.tempId ?? null,
  });
}

export function listOfflineActions(): Promise<PendingAction[]> {
  return invoke<PendingAction[]>("list_offline_actions");
}

export function removeOfflineAction(actionId: number): Promise<void> {
  return invoke<void>("remove_offline_action", { actionId });
}

export function flushOfflineActions(
  actionId?: number | null
): Promise<FlushedActionResult[]> {
  return invoke<FlushedActionResult[]>("flush_offline_actions", {
    actionId: actionId ?? null,
  });
}

export function upsertBookmark(entry: BookmarkEntry): Promise<BookmarkEntry> {
  return invoke<BookmarkEntry>("upsert_bookmark", { entry });
}

export function removeBookmark(messageId: string): Promise<void> {
  return invoke<void>("remove_bookmark", { messageId });
}

export function listBookmarks(query?: string | null): Promise<BookmarkEntry[]> {
  return invoke<BookmarkEntry[]>("list_bookmarks", { query: query ?? null });
}

export function fetchOpengraphPreview(url: string): Promise<OpenGraphMeta> {
  return invoke<OpenGraphMeta>("fetch_opengraph_preview", { url });
}

export function sendVoiceMessage(params: {
  channelId: string;
  audioBase64: string;
  durationSecs: number;
  waveform: number[];
  replyToMessageId?: string | null;
}): Promise<Message> {
  return invoke<Message>("send_voice_message", {
    channelId: params.channelId,
    audioBase64: params.audioBase64,
    durationSecs: params.durationSecs,
    waveform: params.waveform,
    replyToMessageId: params.replyToMessageId ?? null,
  });
}

// --- v0.4: Native Voice Engine, Soundboard, Multi-Popout Media Streams & Voicemod ---

export function listAudioDevices(): Promise<AudioDeviceList> {
  return invoke<AudioDeviceList>("list_audio_devices");
}

export function getVoiceDiagnostics(): Promise<VoiceDiagnostics> {
  return invoke<VoiceDiagnostics>("get_voice_diagnostics");
}

export function updateVoiceConfig(config: VoiceConfigPayload): Promise<void> {
  return invoke<void>("update_voice_config", { config });
}

export function joinVoiceChannel(params: {
  guildId: string | null;
  channelId: string;
  channelName: string;
  selfMute: boolean;
  selfDeaf: boolean;
}): Promise<VoiceDiagnostics> {
  return invoke<VoiceDiagnostics>("join_voice_channel", {
    guildId: params.guildId,
    channelId: params.channelId,
    channelName: params.channelName,
    selfMute: params.selfMute,
    selfDeaf: params.selfDeaf,
  });
}

export function leaveVoiceChannel(): Promise<VoiceDiagnostics> {
  return invoke<VoiceDiagnostics>("leave_voice_channel");
}

export function setVoiceSelfFlags(params: {
  selfMute?: boolean;
  selfDeaf?: boolean;
  selfVideo?: boolean;
  selfStream?: boolean;
}): Promise<VoiceDiagnostics> {
  return invoke<VoiceDiagnostics>("set_voice_self_flags", {
    selfMute: params.selfMute ?? null,
    selfDeaf: params.selfDeaf ?? null,
    selfVideo: params.selfVideo ?? null,
    selfStream: params.selfStream ?? null,
  });
}

export function setVoiceUserAudio(
  userId: string,
  volume: number,
  muted: boolean
): Promise<void> {
  return invoke<void>("set_voice_user_audio", { userId, volume, muted });
}

export function setVoicePttActive(active: boolean): Promise<void> {
  return invoke<void>("set_voice_ptt_active", { active });
}

export function startMicTest(): Promise<void> {
  return invoke<void>("start_mic_test");
}

export function stopMicTest(): Promise<void> {
  return invoke<void>("stop_mic_test");
}

export function ringDmCall(
  channelId: string,
  recipients?: string[] | null
): Promise<void> {
  return invoke<void>("ring_dm_call", {
    channelId,
    recipients: recipients ?? null,
  });
}

export function stopRingingDmCall(channelId: string): Promise<void> {
  return invoke<void>("stop_ringing_dm_call", { channelId });
}

export function listSoundboardClips(): Promise<SoundboardClip[]> {
  return invoke<SoundboardClip[]>("list_soundboard_clips");
}

export function importSoundboardClip(params: {
  name: string;
  category: string;
  icon: string;
  fileName: string;
  bytesB64: string;
  hotkey?: string | null;
}): Promise<SoundboardClip> {
  return invoke<SoundboardClip>("import_soundboard_clip", {
    name: params.name,
    category: params.category,
    icon: params.icon,
    fileName: params.fileName,
    bytesB64: params.bytesB64,
    hotkey: params.hotkey ?? null,
  });
}

export function deleteSoundboardClip(clipId: string): Promise<SoundboardClip[]> {
  return invoke<SoundboardClip[]>("delete_soundboard_clip", { clipId });
}

export function playSoundboardClip(
  clipId: string,
  localOnly = false
): Promise<void> {
  return invoke<void>("play_soundboard_clip", { clipId, localOnly });
}

export function stopAllSoundboardClips(): Promise<void> {
  return invoke<void>("stop_all_soundboard_clips");
}

export function searchCommunitySounds(params: {
  query: string;
  category?: string | null;
  page?: number;
}): Promise<CommunitySound[]> {
  return invoke<CommunitySound[]>("search_community_sounds", {
    query: params.query,
    category: params.category ?? null,
    page: params.page ?? 1,
  });
}

export function playCommunitySound(params: {
  sound: CommunitySound;
  saveToLocal?: boolean;
  localOnly?: boolean;
}): Promise<SoundboardClip | null> {
  return invoke<SoundboardClip | null>("play_community_sound", {
    sound: params.sound,
    saveToLocal: params.saveToLocal ?? false,
    localOnly: params.localOnly ?? false,
  });
}

export function getGuildSoundboardSounds(
  guildId?: string | null
): Promise<GuildSoundboardSound[]> {
  return invoke<GuildSoundboardSound[]>("get_guild_soundboard_sounds", {
    guildId: guildId ?? null,
  });
}

export function triggerGuildSoundboardSound(params: {
  channelId: string;
  soundId: string;
  sourceGuildId?: string | null;
}): Promise<void> {
  return invoke<void>("trigger_guild_soundboard_sound", {
    channelId: params.channelId,
    soundId: params.soundId,
    sourceGuildId: params.sourceGuildId ?? null,
  });
}

export function registerMediaStream(
  descriptor: StreamDescriptor
): Promise<StreamDescriptor> {
  return invoke<StreamDescriptor>("register_media_stream", { descriptor });
}

export function removeMediaStream(streamId: string): Promise<void> {
  return invoke<void>("remove_media_stream", { streamId });
}

export function listMediaStreams(): Promise<StreamDescriptor[]> {
  return invoke<StreamDescriptor[]>("list_media_streams");
}

export function openStreamPopout(params: {
  streamId: string;
  title: string;
  ownerName: string;
}): Promise<string> {
  return invoke<string>("open_stream_popout", params);
}

export function closeStreamPopout(streamId: string): Promise<void> {
  return invoke<void>("close_stream_popout", { streamId });
}

export function setPopoutAlwaysOnTop(
  streamId: string,
  alwaysOnTop: boolean
): Promise<void> {
  return invoke<void>("set_popout_always_on_top", { streamId, alwaysOnTop });
}

export function relayStreamFrame(frame: StreamFrameSync): Promise<void> {
  return invoke<void>("relay_stream_frame", { frame });
}

export function listCaptureSources(): Promise<CaptureSourceInfo[]> {
  return invoke<CaptureSourceInfo[]>("list_capture_sources");
}

export function startNativeScreenCapture(params: {
  streamId: string;
  ownerUserId: string;
  ownerName: string;
  sourceId: string;
  resolution: string;
  fps: number;
}): Promise<StreamDescriptor> {
  return invoke<StreamDescriptor>("start_native_screen_capture", params);
}

export function stopNativeScreenCapture(streamId: string): Promise<void> {
  return invoke<void>("stop_native_screen_capture", { streamId });
}

export function connectVoicemod(
  port: number,
  clientKey: string
): Promise<VoicemodState> {
  return invoke<VoicemodState>("connect_voicemod", { port, clientKey });
}

export function disconnectVoicemod(): Promise<VoicemodState> {
  return invoke<VoicemodState>("disconnect_voicemod");
}

export function getVoicemodState(): Promise<VoicemodState> {
  return invoke<VoicemodState>("get_voicemod_state");
}

export function voicemodSelectVoice(voiceId: string): Promise<void> {
  return invoke<void>("voicemod_select_voice", { voiceId });
}

export function voicemodPlaySound(soundId: string): Promise<void> {
  return invoke<void>("voicemod_play_sound", { soundId });
}

export function voicemodStopAllSounds(): Promise<void> {
  return invoke<void>("voicemod_stop_all_sounds");
}

export function voicemodToggleFeature(
  feature: "hear_myself" | "voice_changer" | "background_effects"
): Promise<void> {
  return invoke<void>("voicemod_toggle_feature", { feature });
}

export function voicemodRefreshCatalog(): Promise<void> {
  return invoke<void>("voicemod_refresh_catalog");
}

// --- Phase 1: Rust LRU Media Disk Cache ---

export interface MediaCacheStats {
  file_count: number;
  total_bytes: number;
  max_bytes: number;
  cache_dir: string;
}

export interface CachedMediaResult {
  local_path: string;
  data_url: string;
  size_bytes: number;
  cache_hit: boolean;
}

export function getMediaCacheStats(): Promise<MediaCacheStats> {
  return invoke<MediaCacheStats>("get_media_cache_stats");
}

export function setMediaCacheLimit(limitMb: number): Promise<MediaCacheStats> {
  return invoke<MediaCacheStats>("set_media_cache_limit", { limitMb });
}

export function clearMediaCache(): Promise<MediaCacheStats> {
  return invoke<MediaCacheStats>("clear_media_cache");
}

export function fetchCachedMedia(url: string): Promise<CachedMediaResult> {
  return invoke<CachedMediaResult>("fetch_cached_media", { url });
}

// --- Phase 2: Native OS & Desktop Integration ---

export interface NotificationJumpEvent {
  channel_id: string | null;
  guild_id: string | null;
  message_id: string | null;
}

export interface TrayActionEvent {
  action: string;
  value: string | null;
}

export type DeepLinkTarget =
  | {
      kind: "channel";
      guild_id: string | null;
      channel_id: string;
      message_id: string | null;
    }
  | {
      kind: "invite";
      code: string;
    };

export function setTrayBehavior(
  minimizeToTray: boolean,
  closeToTray: boolean
): Promise<void> {
  return invoke<void>("set_tray_behavior", { minimizeToTray, closeToTray });
}

export function updateTrayStatus(
  unreadMentions: number,
  inCall: boolean,
  muted: boolean
): Promise<void> {
  return invoke<void>("update_tray_status", { unreadMentions, inCall, muted });
}

export function takePendingDeepLink(): Promise<DeepLinkTarget | null> {
  return invoke<DeepLinkTarget | null>("take_pending_deep_link");
}

export function openDeepLink(uri: string): Promise<DeepLinkTarget | null> {
  return invoke<DeepLinkTarget | null>("open_deep_link", { uri });
}

export function onNotificationJump(
  cb: (ev: NotificationJumpEvent) => void
): Promise<UnlistenFn> {
  return listen<NotificationJumpEvent>("notification-jump", (e) => cb(e.payload));
}

export function onTrayAction(
  cb: (ev: TrayActionEvent) => void
): Promise<UnlistenFn> {
  return listen<TrayActionEvent>("tray-action", (e) => cb(e.payload));
}

export function onDeepLink(
  cb: (target: DeepLinkTarget) => void
): Promise<UnlistenFn> {
  return listen<DeepLinkTarget>("deep-link", (e) => cb(e.payload));
}

// --- Phase 3: Server Creation, Admin & Voice Moderation ---

export interface AdminRole {
  id: string;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  position: number;
  permissions: string;
  managed: boolean;
}

export interface GuildBanEntry {
  user_id: string;
  username: string;
  global_name: string | null;
  avatar_url: string;
  reason: string | null;
}

export interface AuditLogEntry {
  id: string;
  action_type: number;
  user_id: string | null;
  user_name: string | null;
  target_id: string | null;
  reason: string | null;
  changes_summary: string;
}

export interface GuildInviteEntry {
  code: string;
  channel_id: string;
  channel_name: string;
  inviter_name: string | null;
  uses: number;
  max_uses: number;
  max_age: number;
  expires_at: string | null;
}

export function createGuild(params: {
  name: string;
  iconDataUri?: string | null;
  template?: string | null;
}): Promise<unknown> {
  return invoke("create_guild", params);
}

export function joinInvite(code: string): Promise<unknown> {
  return invoke("join_invite", { code });
}

export function deleteGuild(guildId: string): Promise<void> {
  return invoke("delete_guild", { guildId });
}

export function modifyGuildMemberVoice(params: {
  guildId: string;
  userId: string;
  moveToChannel?: string | null;
  disconnect?: boolean;
  mute?: boolean;
  deaf?: boolean;
}): Promise<void> {
  const moveToChannel = params.disconnect
    ? null
    : params.moveToChannel !== undefined
      ? params.moveToChannel
      : undefined;
  return invoke("modify_guild_member_voice", {
    guildId: params.guildId,
    userId: params.userId,
    moveToChannel,
    mute: params.mute,
    deaf: params.deaf,
  });
}

export function updateGuildOverview(params: {
  guildId: string;
  name?: string | null;
  description?: string | null;
  iconDataUri?: string | null;
  bannerDataUri?: string | null;
  afkChannelId?: string | null;
  afkTimeout?: number | null;
  verificationLevel?: number | null;
}): Promise<unknown> {
  return invoke("update_guild_overview", params);
}

export function getGuildRolesAdmin(guildId: string): Promise<AdminRole[]> {
  return invoke<AdminRole[]>("get_guild_roles_admin", { guildId });
}

export function createGuildRole(params: {
  guildId: string;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: string;
}): Promise<AdminRole> {
  return invoke<AdminRole>("create_guild_role", params);
}

export function updateGuildRole(params: {
  guildId: string;
  roleId: string;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: string;
}): Promise<void> {
  return invoke("update_guild_role", params);
}

export function deleteGuildRole(guildId: string, roleId: string): Promise<void> {
  return invoke("delete_guild_role", { guildId, roleId });
}

export function reorderGuildRoles(
  guildId: string,
  positions: Array<{ id: string; position: number }>
): Promise<void> {
  return invoke("reorder_guild_roles", { guildId, positions });
}

export function createGuildChannel(params: {
  guildId: string;
  name: string;
  kind: number;
  parentId?: string | null;
  topic?: string | null;
  nsfw?: boolean;
  rateLimitPerUser?: number | null;
  bitrate?: number | null;
  userLimit?: number | null;
}): Promise<unknown> {
  return invoke("create_guild_channel", {
    ...params,
    nsfw: Boolean(params.nsfw),
  });
}

export function updateGuildChannel(params: {
  channelId: string;
  name?: string | null;
  topic?: string | null;
  nsfw?: boolean | null;
  rateLimitPerUser?: number | null;
  bitrate?: number | null;
  userLimit?: number | null;
}): Promise<unknown> {
  return invoke("update_guild_channel", params);
}

export function deleteGuildChannel(channelId: string): Promise<void> {
  return invoke("delete_guild_channel", { channelId });
}

export function setChannelOverwrite(params: {
  channelId: string;
  targetId: string;
  targetType: number;
  allow: string;
  deny: string;
}): Promise<void> {
  return invoke("set_channel_overwrite", params);
}

export function deleteChannelOverwrite(
  channelId: string,
  targetId: string
): Promise<void> {
  return invoke("delete_channel_overwrite", { channelId, targetId });
}

export function reorderGuildChannels(
  guildId: string,
  items: Array<{ id: string; position: number; parent_id?: string | null }>
): Promise<void> {
  return invoke("reorder_guild_channels", { guildId, items });
}

export function kickGuildMember(guildId: string, userId: string): Promise<void> {
  return invoke("kick_guild_member", { guildId, userId });
}

export function banGuildMember(
  guildId: string,
  userId: string,
  deleteMessageSeconds: number
): Promise<void> {
  return invoke("ban_guild_member", { guildId, userId, deleteMessageSeconds });
}

export function timeoutGuildMember(
  guildId: string,
  userId: string,
  durationSecs: number | null
): Promise<void> {
  return invoke("timeout_guild_member", { guildId, userId, durationSecs });
}

export function setMemberRoles(
  guildId: string,
  userId: string,
  roleIds: string[]
): Promise<void> {
  return invoke("set_member_roles", { guildId, userId, roleIds });
}

export function setMemberNickname(
  guildId: string,
  userId: string,
  nick: string | null
): Promise<void> {
  return invoke("set_member_nickname", { guildId, userId, nick });
}

export function getGuildBans(guildId: string): Promise<GuildBanEntry[]> {
  return invoke<GuildBanEntry[]>("get_guild_bans", { guildId });
}

export function unbanGuildMember(guildId: string, userId: string): Promise<void> {
  return invoke("unban_guild_member", { guildId, userId });
}

export function getGuildAuditLogs(
  guildId: string,
  actionType?: number | null,
  userId?: string | null
): Promise<AuditLogEntry[]> {
  return invoke<AuditLogEntry[]>("get_guild_audit_logs", {
    guildId,
    actionType: actionType ?? null,
    userId: userId ?? null,
  });
}

export function getGuildInvites(guildId: string): Promise<GuildInviteEntry[]> {
  return invoke<GuildInviteEntry[]>("get_guild_invites", { guildId });
}

export function createCustomInvite(
  channelId: string,
  maxAge: number,
  maxUses: number
): Promise<string> {
  return invoke<string>("create_custom_invite", { channelId, maxAge, maxUses });
}

export function revokeInvite(code: string): Promise<void> {
  return invoke("revoke_invite", { code });
}

export function createGuildEmoji(
  guildId: string,
  name: string,
  imageDataUri: string
): Promise<unknown> {
  return invoke("create_guild_emoji", { guildId, name, imageDataUri });
}

export function renameGuildEmoji(
  guildId: string,
  emojiId: string,
  name: string
): Promise<void> {
  return invoke("rename_guild_emoji", { guildId, emojiId, name });
}

export function deleteGuildEmoji(guildId: string, emojiId: string): Promise<void> {
  return invoke("delete_guild_emoji", { guildId, emojiId });
}

export function deleteGuildSticker(
  guildId: string,
  stickerId: string
): Promise<void> {
  return invoke("delete_guild_sticker", { guildId, stickerId });
}

// --- Phase 4: Multi-Account Isolation & Drop-In Plugin SDK ---

export interface AccountIsolationInfo {
  user_id: string;
  cache_db_path: string;
  ready_cache_path: string;
}

export interface ExternalPluginInfo {
  id: string;
  filename: string;
  name: string;
  version: string;
  description: string;
  author: string;
  capabilities: string[];
  source: string;
}

export function getAccountIsolationInfo(
  userId: string
): Promise<AccountIsolationInfo> {
  return invoke<AccountIsolationInfo>("get_account_isolation_info", { userId });
}

export function listExternalPlugins(): Promise<ExternalPluginInfo[]> {
  return invoke<ExternalPluginInfo[]>("list_external_plugins");
}

export function openPluginsFolder(): Promise<string> {
  return invoke<string>("open_plugins_folder");
}

export function createExamplePlugin(): Promise<string> {
  return invoke<string>("create_example_plugin");
}

// --- Phase 5: Polls, Forums, Events, Local Scheduler, Translator & Rich Presence ---

export interface ForumPostSummary {
  id: string;
  parent_id: string;
  name: string;
  owner_id: string | null;
  message_count: number;
  member_count: number;
  last_message_id: string | null;
  created_at: string | null;
  applied_tags: string[];
  archived: boolean;
}

export interface ScheduledEventSummary {
  id: string;
  guild_id: string;
  name: string;
  description: string | null;
  scheduled_start_time: string;
  scheduled_end_time: string | null;
  location: string | null;
  image_url: string | null;
  user_count: number;
  status: number;
}

export interface ScheduledMessageEntry {
  id: number;
  channel_id: string;
  channel_label: string;
  content: string;
  send_at_unix: number;
}

export function createPoll(params: {
  channelId: string;
  question: string;
  answers: string[];
  durationHours: number;
  allowMultiselect: boolean;
}): Promise<unknown> {
  return invoke("create_poll", params);
}

export function votePollAnswer(
  channelId: string,
  messageId: string,
  answerId: number,
  add: boolean
): Promise<void> {
  return invoke("vote_poll_answer", { channelId, messageId, answerId, add });
}

export function getForumPosts(
  guildId: string,
  forumChannelId: string
): Promise<ForumPostSummary[]> {
  return invoke<ForumPostSummary[]>("get_forum_posts", {
    guildId,
    forumChannelId,
  });
}

export function createForumPost(params: {
  forumChannelId: string;
  title: string;
  content: string;
  appliedTags: string[];
}): Promise<unknown> {
  return invoke("create_forum_post", params);
}

export function getGuildScheduledEvents(
  guildId: string
): Promise<ScheduledEventSummary[]> {
  return invoke<ScheduledEventSummary[]>("get_guild_scheduled_events", {
    guildId,
  });
}

export function toggleEventRsvp(
  guildId: string,
  eventId: string,
  interested: boolean
): Promise<void> {
  return invoke("toggle_event_rsvp", { guildId, eventId, interested });
}

export function translateMessageText(
  text: string,
  targetLang: string
): Promise<string> {
  return invoke<string>("translate_message_text", { text, targetLang });
}

export function scheduleLocalMessage(params: {
  channelId: string;
  channelLabel: string;
  content: string;
  sendAtUnix: number;
}): Promise<ScheduledMessageEntry> {
  return invoke<ScheduledMessageEntry>("schedule_local_message", params);
}

export function listScheduledMessages(): Promise<ScheduledMessageEntry[]> {
  return invoke<ScheduledMessageEntry[]>("list_scheduled_messages");
}

export function deleteScheduledMessage(id: number): Promise<void> {
  return invoke("delete_scheduled_message", { id });
}

export function drainDueScheduledMessages(): Promise<ScheduledMessageEntry[]> {
  return invoke<ScheduledMessageEntry[]>("drain_due_scheduled_messages");
}

export function setCustomActivity(params: {
  status: string;
  activityType: number;
  activityName: string;
  details?: string | null;
}): Promise<void> {
  return invoke("set_custom_activity", params);
}

// --- Phase 6: Exporter, Local Wrapped Stats, Portable Backup & Redacted Diagnostics ---

export interface ExportResult {
  output_path: string;
  message_count: number;
  downloaded_assets: number;
}

export interface LocalWrappedStats {
  total_messages: number;
  total_channels: number;
  top_channels: Array<[string, number]>;
  top_words: Array<[string, number]>;
  heatmap: number[][];
}

export function exportChannelArchive(params: {
  channelId: string;
  channelTitle: string;
  format: "html" | "md" | "json";
  includeMedia: boolean;
}): Promise<ExportResult> {
  return invoke<ExportResult>("export_channel_archive", params);
}

export function getLocalWrappedStats(): Promise<LocalWrappedStats> {
  return invoke<LocalWrappedStats>("get_local_wrapped_stats");
}

export function exportPortableBackup(): Promise<string> {
  return invoke<string>("export_portable_backup");
}

export function importPortableBackup(rawJson: string): Promise<number> {
  return invoke<number>("import_portable_backup", { rawJson });
}

export function getRedactedDebugReport(): Promise<string> {
  return invoke<string>("get_redacted_debug_report");
}

export function onVoiceStatus(
  handler: (diag: VoiceDiagnostics) => void
): Promise<UnlistenFn> {
  return listen<VoiceDiagnostics>("voice-status", (e) => handler(e.payload));
}

export function onVoiceSpeaking(
  handler: (ev: VoiceSpeakingEvent) => void
): Promise<UnlistenFn> {
  return listen<VoiceSpeakingEvent>("voice-speaking", (e) =>
    handler(e.payload)
  );
}

export function onMicLevel(
  handler: (ev: MicLevelEvent) => void
): Promise<UnlistenFn> {
  return listen<MicLevelEvent>("mic-level", (e) => handler(e.payload));
}

export function onStreamPopoutClosed(
  handler: (ev: { stream_id: string }) => void
): Promise<UnlistenFn> {
  return listen<{ stream_id: string }>("stream-popout-closed", (e) =>
    handler(e.payload)
  );
}

export function onStreamFrameSync(
  handler: (frame: StreamFrameSync) => void
): Promise<UnlistenFn> {
  return listen<StreamFrameSync>("stream-frame-sync", (e) =>
    handler(e.payload)
  );
}

export function onVoicemodStatus(
  handler: (st: VoicemodState) => void
): Promise<UnlistenFn> {
  return listen<VoicemodState>("voicemod-status", (e) => handler(e.payload));
}
