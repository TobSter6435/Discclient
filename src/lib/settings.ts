import {
  PluginId,
  buildDefaultPluginMap,
} from "../plugins/registry";
import type { LocalProfileOverride, ProfileOverridesMap, UserSummary } from "./api";

export interface ThemeColors {
  bgApp: string;
  bgSidebar: string;
  bgChat: string;
  bgElevated: string;
  accent: string;
  textPrimary: string;
  textMuted: string;
  border: string;
  mentionHighlight: string;
}

export interface WallpaperConfig {
  url: string;
  gradient: string;
  opacity: number;
  blur: number;
  brightness: number;
}

export interface TypographyConfig {
  fontFamily: string;
  fontSizeScale: number;
  messageSpacing: number;
  borderRadius: number;
  density: "cozy" | "compact";
}

export interface ThemeConfig {
  presetId: string;
  colors: ThemeColors;
  wallpaper: WallpaperConfig;
  typography: TypographyConfig;
  customCss: string;
}

export interface DeclutterConfig {
  // Composer controls
  showAttachButton: boolean;
  showGifButton: boolean;
  showStickerButton: boolean;
  showEmojiButton: boolean;
  showVoiceButton: boolean;
  showSilentTypingButton: boolean;
  showFormatModeButton: boolean;
  showSendButton: boolean;
  // Layout chrome
  showServerList: boolean;
  showChannelList: boolean;
  showMemberList: boolean;
  showHeaderActions: boolean;
  showUserPanel: boolean;
  showNitroTab: boolean;
  // Message elements
  showAvatars: boolean;
  showTimestamps: boolean;
  showReactions: boolean;
  showEmbeds: boolean;
  showLinkPreviews: boolean;
  showRoleColors: boolean;
  showTypingIndicators: boolean;
}

export type ComposerActionKey =
  | "gif"
  | "sticker"
  | "emoji"
  | "voice"
  | "silent"
  | "format"
  | "send";

export type SidebarSectionKey =
  | "friends"
  | "requests"
  | "nitro"
  | "pinned"
  | "dms";

export interface LayoutConfig {
  serverRailSide: "left" | "right";
  memberListSide: "right" | "left";
  sidebarWidth: number;
  memberListWidth: number;
  composerOrder: ComposerActionKey[];
  sidebarSectionOrder: SidebarSectionKey[];
}

export interface NotificationPrefs {
  desktopEnabled: boolean;
  playSound: boolean;
  unreadBadgeStyle: "dot-and-count" | "count-only" | "minimal";
  suppressWhenDnd: boolean;
}

export interface TextMediaPrefs {
  autoplayGifs: boolean;
  showLinkPreviews: boolean;
  autoConvertEmoji: boolean;
  revealSpoilersOnHover: boolean;
  use24HourTime: boolean;
  autoCompressImages: boolean;
}

export interface AccessibilityPrefs {
  reducedMotion: boolean;
  saturation: number;
  highContrastBorders: boolean;
}

export interface KeybindPrefs {
  quickSwitcher: string;
  openSettings: string;
  newTab: string;
  closeTab: string;
  markAllRead: string;
  searchChat: string;
  toggleMute: string;
  toggleDeafen: string;
  commandPalette: string;
  shortcutSheet: string;
}

export interface AdvancedPrefs {
  developerMode: boolean;
  developerCliEnabled: boolean;
  mediaCacheMaxMb: number;
  autoLowPowerOnBlur: boolean;
  minimizeToTray: boolean;
  closeToTray: boolean;
  spellcheck: boolean;
}

export interface ChatFilterPrefs {
  highlightKeywords: string[];
  mutePatterns: string[];
}

export interface UserVolumePref {
  volume: number;
  muted: boolean;
}

export interface VoiceVideoPrefs {
  inputDevice: string;
  outputDevice: string;
  inputVolume: number;
  inputBoostDb: number;
  outputVolume: number;
  inputMode: "vad" | "ptt";
  vadThresholdDb: number;
  vadAutoSensitivity: boolean;
  pttKeybind: string;
  pttReleaseMs: number;
  noiseSuppression: "off" | "rnnoise";
  echoCancellation: boolean;
  autoGainControl: boolean;
  attenuation: boolean;
  cameraDevice: string;
  streamResolution: "720p" | "1080p" | "source";
  streamFps: 15 | 30 | 60;
  shareSystemAudio: boolean;
  hardwareAcceleration: boolean;
  bitrateKbps: number;
  soundboardVolume: number;
  voicemodEnabled: boolean;
  voicemodPort: number;
  voicemodClientKey: string;
  userVolumes: Record<string, UserVolumePref>;
}

export interface ClientSettings {
  theme: ThemeConfig;
  declutter: DeclutterConfig;
  layout: LayoutConfig;
  notifications: NotificationPrefs;
  textMedia: TextMediaPrefs;
  accessibility: AccessibilityPrefs;
  keybinds: KeybindPrefs;
  advanced: AdvancedPrefs;
  chatFilters: ChatFilterPrefs;
  voiceVideo: VoiceVideoPrefs;
  plugins: Record<PluginId, boolean>;
  externalPlugins: Record<string, boolean>;
}

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
}

export const THEME_PRESETS: ReadonlyArray<ThemePreset> = [
  {
    id: "midnight",
    name: "Discclient Midnight",
    description: "Default matte obsidian dark theme with crisp contrast.",
    colors: {
      bgApp: "#0b0c0f",
      bgSidebar: "#111217",
      bgChat: "#0e1014",
      bgElevated: "#181a21",
      accent: "#5865f2",
      textPrimary: "#eceef4",
      textMuted: "#6c7280",
      border: "#1f222a",
      mentionHighlight: "#faa61a",
    },
  },
  {
    id: "amoled",
    name: "AMOLED Pure Black",
    description: "True #000000 pitch-black canvas built for OLED displays.",
    colors: {
      bgApp: "#000000",
      bgSidebar: "#050507",
      bgChat: "#000000",
      bgElevated: "#111216",
      accent: "#6c7bff",
      textPrimary: "#f5f7fc",
      textMuted: "#686e7c",
      border: "#181a20",
      mentionHighlight: "#f5a623",
    },
  },
  {
    id: "classic-discord",
    name: "Classic Discord Dark",
    description: "Familiar ash-charcoal surfaces with Blurple accents.",
    colors: {
      bgApp: "#1e1f22",
      bgSidebar: "#2b2d31",
      bgChat: "#313338",
      bgElevated: "#383a40",
      accent: "#5865f2",
      textPrimary: "#f2f3f5",
      textMuted: "#949ba4",
      border: "#3f4147",
      mentionHighlight: "#f0b232",
    },
  },
  {
    id: "minimal-light",
    name: "Minimal Light",
    description: "High-clarity daylight palette with soft neutral surfaces.",
    colors: {
      bgApp: "#f4f5f8",
      bgSidebar: "#ebedf2",
      bgChat: "#ffffff",
      bgElevated: "#e2e5ec",
      accent: "#4752c4",
      textPrimary: "#15171e",
      textMuted: "#606675",
      border: "#d5d9e3",
      mentionHighlight: "#d97706",
    },
  },
];

export const DEFAULT_SETTINGS: ClientSettings = {
  theme: {
    presetId: "midnight",
    colors: { ...THEME_PRESETS[0].colors },
    wallpaper: {
      url: "",
      gradient: "",
      opacity: 0.22,
      blur: 0,
      brightness: 0.75,
    },
    typography: {
      fontFamily: "system",
      fontSizeScale: 1,
      messageSpacing: 4,
      borderRadius: 8,
      density: "cozy",
    },
    customCss: "",
  },
  declutter: {
    showAttachButton: true,
    showGifButton: true,
    showStickerButton: true,
    showEmojiButton: true,
    showVoiceButton: true,
    showSilentTypingButton: true,
    showFormatModeButton: true,
    showSendButton: true,
    showServerList: true,
    showChannelList: true,
    showMemberList: true,
    showHeaderActions: true,
    showUserPanel: true,
    showNitroTab: true,
    showAvatars: true,
    showTimestamps: true,
    showReactions: true,
    showEmbeds: true,
    showLinkPreviews: true,
    showRoleColors: true,
    showTypingIndicators: true,
  },
  layout: {
    serverRailSide: "left",
    memberListSide: "right",
    sidebarWidth: 244,
    memberListWidth: 236,
    composerOrder: ["gif", "sticker", "emoji", "voice", "silent", "format", "send"],
    sidebarSectionOrder: ["friends", "requests", "nitro", "pinned", "dms"],
  },
  notifications: {
    desktopEnabled: true,
    playSound: false,
    unreadBadgeStyle: "dot-and-count",
    suppressWhenDnd: true,
  },
  textMedia: {
    autoplayGifs: true,
    showLinkPreviews: true,
    autoConvertEmoji: true,
    revealSpoilersOnHover: false,
    use24HourTime: false,
    autoCompressImages: true,
  },
  accessibility: {
    reducedMotion: false,
    saturation: 100,
    highContrastBorders: false,
  },
  keybinds: {
    quickSwitcher: "Ctrl+K",
    openSettings: "Ctrl+,",
    newTab: "Ctrl+T",
    closeTab: "Ctrl+W",
    markAllRead: "Shift+Esc",
    searchChat: "Ctrl+F",
    toggleMute: "Ctrl+Shift+M",
    toggleDeafen: "Ctrl+Shift+D",
    commandPalette: "Ctrl+Shift+P",
    shortcutSheet: "Ctrl+/",
  },
  advanced: {
    developerMode: true,
    developerCliEnabled: false,
    mediaCacheMaxMb: 512,
    autoLowPowerOnBlur: true,
    minimizeToTray: false,
    closeToTray: false,
    spellcheck: true,
  },
  chatFilters: {
    highlightKeywords: [],
    mutePatterns: [],
  },
  voiceVideo: {
    inputDevice: "default",
    outputDevice: "default",
    inputVolume: 1.0,
    inputBoostDb: 0,
    outputVolume: 1.0,
    inputMode: "vad",
    vadThresholdDb: -48,
    vadAutoSensitivity: true,
    pttKeybind: "Backquote",
    pttReleaseMs: 160,
    noiseSuppression: "rnnoise",
    echoCancellation: true,
    autoGainControl: true,
    attenuation: false,
    cameraDevice: "default",
    streamResolution: "1080p",
    streamFps: 60,
    shareSystemAudio: true,
    hardwareAcceleration: true,
    bitrateKbps: 64,
    soundboardVolume: 0.85,
    voicemodEnabled: false,
    voicemodPort: 59129,
    voicemodClientKey: "",
    userVolumes: {},
  },
  plugins: buildDefaultPluginMap(),
  externalPlugins: {},
};

export function mergeClientSettings(raw: unknown): ClientSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_SETTINGS;
  const obj = raw as Partial<ClientSettings>;
  const base = DEFAULT_SETTINGS;

  return {
    theme: {
      presetId: obj.theme?.presetId ?? base.theme.presetId,
      colors: { ...base.theme.colors, ...(obj.theme?.colors ?? {}) },
      wallpaper: { ...base.theme.wallpaper, ...(obj.theme?.wallpaper ?? {}) },
      typography: {
        ...base.theme.typography,
        ...(obj.theme?.typography ?? {}),
      },
      customCss:
        typeof obj.theme?.customCss === "string"
          ? obj.theme.customCss
          : base.theme.customCss,
    },
    declutter: { ...base.declutter, ...(obj.declutter ?? {}) },
    layout: {
      ...base.layout,
      ...(obj.layout ?? {}),
      composerOrder:
        Array.isArray(obj.layout?.composerOrder) &&
        obj.layout.composerOrder.length > 0
          ? (obj.layout.composerOrder.includes("voice")
              ? obj.layout.composerOrder
              : [
                  ...obj.layout.composerOrder.slice(0, 3),
                  "voice",
                  ...obj.layout.composerOrder.slice(3),
                ])
          : base.layout.composerOrder,
      sidebarSectionOrder:
        Array.isArray(obj.layout?.sidebarSectionOrder) &&
        obj.layout.sidebarSectionOrder.length > 0
          ? obj.layout.sidebarSectionOrder
          : base.layout.sidebarSectionOrder,
    },
    notifications: { ...base.notifications, ...(obj.notifications ?? {}) },
    textMedia: { ...base.textMedia, ...(obj.textMedia ?? {}) },
    accessibility: { ...base.accessibility, ...(obj.accessibility ?? {}) },
    keybinds: { ...base.keybinds, ...(obj.keybinds ?? {}) },
    advanced: { ...base.advanced, ...(obj.advanced ?? {}) },
    chatFilters: {
      highlightKeywords: Array.isArray(obj.chatFilters?.highlightKeywords)
        ? obj.chatFilters.highlightKeywords
        : [],
      mutePatterns: Array.isArray(obj.chatFilters?.mutePatterns)
        ? obj.chatFilters.mutePatterns
        : [],
    },
    voiceVideo: {
      ...base.voiceVideo,
      ...(obj.voiceVideo ?? {}),
      userVolumes: {
        ...base.voiceVideo.userVolumes,
        ...(obj.voiceVideo?.userVolumes ?? {}),
      },
    },
    plugins: { ...base.plugins, ...(obj.plugins ?? {}) },
    externalPlugins: { ...(obj.externalPlugins ?? {}) },
  };
}

/** Builds an authentic Classic Discord preset (colors, left rail, standard widths & visible chrome) while keeping non-visual user prefs intact. */
export function buildClassicDiscordSettings(
  current: ClientSettings
): ClientSettings {
  const classicPreset =
    THEME_PRESETS.find((p) => p.id === "classic-discord") ?? THEME_PRESETS[2];
  return {
    ...current,
    theme: {
      presetId: classicPreset.id,
      colors: { ...classicPreset.colors },
      wallpaper: { ...DEFAULT_SETTINGS.theme.wallpaper },
      typography: {
        fontFamily: "system",
        fontSizeScale: 1,
        messageSpacing: 4,
        borderRadius: 8,
        density: "cozy",
      },
      customCss: "",
    },
    declutter: {
      ...DEFAULT_SETTINGS.declutter,
      showNitroTab: true,
    },
    layout: {
      ...DEFAULT_SETTINGS.layout,
      serverRailSide: "left",
      memberListSide: "right",
      sidebarWidth: 244,
      composerOrder: ["gif", "sticker", "emoji", "voice", "silent", "format", "send"],
      sidebarSectionOrder: ["friends", "requests", "nitro", "pinned", "dms"],
    },
  };
}

export function isPluginOn(settings: ClientSettings, id: PluginId): boolean {
  return Boolean(settings.plugins[id]);
}

const FONT_STACKS: Record<string, string> = {
  system:
    '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif',
  inter: '"Inter", "Segoe UI", -apple-system, sans-serif',
  mono: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, monospace',
  serif: 'Georgia, "Charter", "Times New Roman", serif',
  rounded: '"Nunito", "Quicksand", "Segoe UI Rounded", sans-serif',
};

const CUSTOM_CSS_STYLE_ID = "discclient-user-custom-css";

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(250, 166, 26, ${alpha})`;
}

/** Applies live CSS custom properties, typography, accessibility, and Custom CSS to the document. */
export function applySettingsToDocument(settings: ClientSettings): void {
  const root = document.documentElement;
  const { colors, typography } = settings.theme;
  const isLight = colors.bgChat.toLowerCase() === "#ffffff" || settings.theme.presetId === "minimal-light";

  root.style.setProperty("--bg-app", colors.bgChat);
  root.style.setProperty("--bg-base", colors.bgChat);
  root.style.setProperty("--bg-rail", colors.bgApp);
  root.style.setProperty("--bg-sidebar", colors.bgSidebar);
  root.style.setProperty("--bg-surface", colors.bgSidebar);
  root.style.setProperty("--bg-elevated", colors.bgElevated);
  root.style.setProperty("--bg-input", isLight ? "#ffffff" : colors.bgApp);
  root.style.setProperty("--bg-hover", isLight ? "rgba(0, 0, 0, 0.05)" : "rgba(255, 255, 255, 0.045)");
  root.style.setProperty("--bg-active", isLight ? "rgba(0, 0, 0, 0.09)" : "rgba(255, 255, 255, 0.085)");
  root.style.setProperty("--accent", colors.accent);
  root.style.setProperty("--text-primary", colors.textPrimary);
  root.style.setProperty("--text-secondary", isLight ? "#4b5162" : "#9298a6");
  root.style.setProperty("--text-muted", colors.textMuted);
  root.style.setProperty("--cta-bg", isLight ? colors.accent : "#f2f3f5");
  root.style.setProperty("--cta-fg", isLight ? "#ffffff" : "#0b0c0f");
  root.style.setProperty("--cta-hover", isLight ? colors.accent : "#ffffff");
  root.style.setProperty(
    "--border-subtle",
    settings.accessibility.highContrastBorders ? colors.textMuted : colors.border
  );
  root.style.setProperty("--border-strong", colors.border);
  root.style.setProperty("--mention-accent", colors.mentionHighlight);
  root.style.setProperty(
    "--mention-bg",
    hexToRgba(colors.mentionHighlight, 0.095)
  );

  root.style.setProperty(
    "--font-sans",
    FONT_STACKS[typography.fontFamily] ?? FONT_STACKS.system
  );
  root.style.setProperty("--font-scale", String(typography.fontSizeScale));
  root.style.setProperty("--msg-gap", `${typography.messageSpacing}px`);
  root.style.setProperty("--radius-md", `${typography.borderRadius}px`);
  root.style.setProperty(
    "--radius-sm",
    `${Math.max(4, Math.round(typography.borderRadius * 0.72))}px`
  );
  root.style.setProperty("--sidebar-width", `${settings.layout.sidebarWidth}px`);
  root.style.setProperty(
    "--member-list-width",
    `${settings.layout.memberListWidth}px`
  );
  root.style.setProperty(
    "--app-saturation",
    `${settings.accessibility.saturation}%`
  );

  root.dataset.density = typography.density;
  root.dataset.themeMode = isLight ? "light" : "dark";
  root.dataset.reducedMotion = settings.accessibility.reducedMotion ? "1" : "0";
  root.dataset.highContrast = settings.accessibility.highContrastBorders
    ? "1"
    : "0";
  root.dataset.customSaturation =
    settings.accessibility.saturation !== 100 ? "1" : "0";

  let styleEl = document.getElementById(
    CUSTOM_CSS_STYLE_ID
  ) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = CUSTOM_CSS_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = settings.theme.customCss || "";
}

export interface EffectiveUserVisual {
  displayName: string;
  avatarUrl: string;
  nameColor: string | null;
  avatarBorderColor: string | null;
  customBadge: string | null;
  override: LocalProfileOverride | null;
}

/** Resolves a user's display name, avatar, color, and custom badge with optional local overrides. */
export function resolveEffectiveUser(
  user: Pick<UserSummary, "id" | "username" | "global_name" | "avatar_url">,
  overrides: ProfileOverridesMap,
  overridesEnabled: boolean
): EffectiveUserVisual {
  const ov = overridesEnabled ? overrides[user.id] ?? null : null;
  const fallbackName = user.global_name ?? user.username;
  return {
    displayName: ov?.displayName?.trim() || fallbackName,
    avatarUrl: ov?.avatarUrl?.trim() || user.avatar_url,
    nameColor: ov?.nameColor?.trim() || null,
    avatarBorderColor: ov?.avatarBorderColor?.trim() || null,
    customBadge: ov?.customBadge?.trim() || null,
    override: ov,
  };
}
