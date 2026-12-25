export type PluginCategory =
  | "Privacy"
  | "Chat"
  | "Appearance"
  | "Navigation"
  | "Developer";

export interface PluginDefinition {
  id: PluginId;
  name: string;
  description: string;
  category: PluginCategory;
  defaultEnabled: boolean;
}

export type PluginId =
  | "silent_typing"
  | "clean_urls"
  | "message_logger"
  | "offline_action_queue"
  | "double_click_actions"
  | "keyword_highlights"
  | "local_profile_themes"
  | "exact_timestamps"
  | "quick_id_copy"
  | "performance_hud"
  | "jump_to_top"
  | "image_editor"
  | "emoji_link_48px"
  | "visual_format_mode"
  | "browser_tabs"
  | "show_hidden_channels"
  | "favorites_hub";

/**
 * Modular registry of every Discclient power feature beyond vanilla Discord.
 * Turning all plugins OFF turns Discclient into a pure, ultra-fast vanilla Discord client.
 */
export const BUILTIN_PLUGINS: ReadonlyArray<PluginDefinition> = [
  {
    id: "silent_typing",
    name: "Silent Typing",
    description:
      "Prevents sending POST /typing events to Discord when you type and adds a quick composer toggle.",
    category: "Privacy",
    defaultEnabled: true,
  },
  {
    id: "clean_urls",
    name: "Clean URLs",
    description:
      "Automatically strips tracking parameters (utm_*, si, igsh, fbclid, ref, etc.) from links before sending.",
    category: "Privacy",
    defaultEnabled: true,
  },
  {
    id: "message_logger",
    name: "Persistent Message Edit & Delete Logger",
    description:
      "Stores deleted messages and edit revision history in SQLite across restarts with inline history toggles.",
    category: "Chat",
    defaultEnabled: false,
  },
  {
    id: "offline_action_queue",
    name: "Offline Action Queue",
    description:
      "Queues outgoing messages, edits, deletes, and reactions in SQLite while offline and auto-flushes in order on reconnect.",
    category: "Chat",
    defaultEnabled: true,
  },
  {
    id: "double_click_actions",
    name: "Double-Click Quick Reply / Edit",
    description:
      "Double-click someone else's message to quick-reply, or double-click your own message to edit immediately.",
    category: "Chat",
    defaultEnabled: true,
  },
  {
    id: "keyword_highlights",
    name: "Keyword Highlights & Noise Filters",
    description:
      "Highlights messages matching your custom keywords and collapses spam/noise patterns locally.",
    category: "Chat",
    defaultEnabled: false,
  },
  {
    id: "local_profile_themes",
    name: "Local Profile Themes (Free Nitro Look)",
    description:
      "Enables unlimited client-side banners, profile gradients, avatar borders, badges, and local overrides on any user.",
    category: "Appearance",
    defaultEnabled: true,
  },
  {
    id: "exact_timestamps",
    name: "Exact Timestamps",
    description:
      "Displays full exact timestamps (DD.MM.YYYY HH:mm:ss) on every message header.",
    category: "Chat",
    defaultEnabled: false,
  },
  {
    id: "jump_to_top",
    name: "Jump to Top Button",
    description:
      "Adds the quick Jump to Top button in every channel and DM header.",
    category: "Navigation",
    defaultEnabled: true,
  },
  {
    id: "image_editor",
    name: "Lightbox Quick Image Editor",
    description:
      "Enables non-destructive Rotate, Crop, and Draw/Annotate tools inside the full-viewport Media Lightbox.",
    category: "Chat",
    defaultEnabled: true,
  },
  {
    id: "emoji_link_48px",
    name: "Free External Emojis (48px Link Mode)",
    description:
      "Sends external-server and animated emojis as masked 48px Discord CDN image links without needing Nitro.",
    category: "Chat",
    defaultEnabled: true,
  },
  {
    id: "visual_format_mode",
    name: "Visual Formatting Mode (Aa)",
    description:
      "Adds the Format Mode composer toggle with right-click text styling and live Markdown preview.",
    category: "Chat",
    defaultEnabled: true,
  },
  {
    id: "browser_tabs",
    name: "Browser-Style Tab System",
    description:
      "Enables multi-tab browsing across DMs, servers, and channels with Ctrl+T, Ctrl+W, and middle-click.",
    category: "Navigation",
    defaultEnabled: true,
  },
  {
    id: "favorites_hub",
    name: "Favorites Hub & Pinned DMs",
    description:
      "Adds the dedicated Favorites rail tab for servers, groups, and DMs plus pinning DMs to the top of the sidebar.",
    category: "Navigation",
    defaultEnabled: true,
  },
  {
    id: "show_hidden_channels",
    name: "Show Hidden Channels",
    description:
      "Reveals restricted channels in the server sidebar with a lock icon and read-only channel info view.",
    category: "Navigation",
    defaultEnabled: true,
  },
  {
    id: "quick_id_copy",
    name: "Quick ID Copy",
    description:
      "Adds one-click Copy User/Channel/Server/Message ID entries to all context menus.",
    category: "Developer",
    defaultEnabled: true,
  },
  {
    id: "performance_hud",
    name: "Performance HUD",
    description:
      "Displays an unobtrusive live pill showing FPS, real Discord Gateway ping, and cached channel count.",
    category: "Developer",
    defaultEnabled: false,
  },
];

export function buildDefaultPluginMap(): Record<PluginId, boolean> {
  const map = {} as Record<PluginId, boolean>;
  for (const p of BUILTIN_PLUGINS) {
    map[p.id] = p.defaultEnabled;
  }
  return map;
}

export function buildVanillaPluginMap(): Record<PluginId, boolean> {
  const map = {} as Record<PluginId, boolean>;
  for (const p of BUILTIN_PLUGINS) {
    map[p.id] = false;
  }
  return map;
}

const TRACKING_PARAMS = new Set([
  "si",
  "igsh",
  "igshid",
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "ref_src",
  "ref_url",
  "feature",
  "pp",
  "s",
  "t",
  "spm",
  "yclid",
]);

/** Strips known tracking query params from http(s) URLs in outgoing text when Clean URLs is enabled. */
export function cleanTrackingUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s<>()]+/g, (rawUrl) => {
    try {
      const parsed = new URL(rawUrl);
      let mutated = false;
      for (const key of Array.from(parsed.searchParams.keys())) {
        const lower = key.toLowerCase();
        if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
          // Keep YouTube timestamp `t` parameter on youtube/youtu.be links.
          if (
            lower === "t" &&
            (parsed.hostname.includes("youtube.com") ||
              parsed.hostname.includes("youtu.be"))
          ) {
            continue;
          }
          parsed.searchParams.delete(key);
          mutated = true;
        }
      }
      return mutated ? parsed.toString() : rawUrl;
    } catch {
      return rawUrl;
    }
  });
}

export function formatExactTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
