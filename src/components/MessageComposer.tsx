import {
  ChangeEvent,
  ClipboardEvent,
  FormEvent,
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  UIEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ApplicationCommand,
  CustomEmoji,
  GifResult,
  GuildRole,
  GuildSticker,
  Message,
  StickerPack,
  UploadFile,
  UserSummary,
  displayNameOf,
  formatError,
  getApplicationCommands,
  getStickerPacks,
  handleOf,
  invokeSlashCommand,
  searchGifs,
  sendTyping,
} from "../lib/api";
import {
  ClientSettings,
  ComposerActionKey,
  isPluginOn,
} from "../lib/settings";
import { cleanTrackingUrls } from "../plugins/registry";
import {
  RenderLookupContext,
  StickerVisual,
  renderMessageContent,
} from "./ChatView";
import {
  IconFile,
  IconMic,
  IconRefresh,
  IconSliders,
  IconStar,
  IconSticker,
} from "./Icons";
import { VoiceRecorderBar } from "./VoiceRecorderBar";

const DISCORD_IMAGE_LIMIT_BYTES = 9.5 * 1024 * 1024;

interface StagedAttachment {
  id: string;
  file: File;
  originalFile: File;
  originalSize: number;
  compressed: boolean;
  compressing?: boolean;
  spoiler: boolean;
  previewUrl: string | null;
}

/** Locally downscales/re-encodes an oversized image via canvas so it fits under Discord's 10MB non-Nitro wall. */
async function compressImageToFit(
  file: File,
  maxBytes = DISCORD_IMAGE_LIMIT_BYTES
): Promise<File> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = bitmapUrl;
    });

    let scale = 1;
    let quality = 0.88;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    for (let attempt = 0; attempt < 7; attempt++) {
      const w = Math.max(320, Math.round(img.naturalWidth * scale));
      const h = Math.max(320, Math.round(img.naturalHeight * scale));
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", quality)
      );
      if (blob && blob.size <= maxBytes) {
        const nextName = file.name.replace(/\.[a-z0-9]+$/i, "") + ".webp";
        return new File([blob], nextName, { type: "image/webp" });
      }

      if (quality > 0.56) quality -= 0.12;
      else scale *= 0.78;
    }

    const fallbackBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.65)
    );
    if (fallbackBlob && fallbackBlob.size < file.size) {
      const nextName = file.name.replace(/\.[a-z0-9]+$/i, "") + ".jpg";
      return new File([fallbackBlob], nextName, { type: "image/jpeg" });
    }
    return file;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

interface SlashCommandItem {
  name: string;
  description: string;
  usage?: string;
}

const LOCAL_SLASH_COMMANDS: ReadonlyArray<SlashCommandItem> = [
  { name: "shrug", description: "Append ¯\\_(ツ)_/¯ to your message" },
  { name: "tableflip", description: "Append (╯°□°)╯︵ ┻━┻" },
  { name: "unflip", description: "Append ┬─┬ノ( º _ ºノ)" },
  { name: "lenny", description: "Append ( ͡° ͜ʖ ͡°)" },
  { name: "me", description: "Send italicized action text", usage: "<text>" },
  { name: "reply", description: "Reply to the latest message in this channel" },
  { name: "clear", description: "Clear the current draft and attachments" },
];

const UNICODE_EMOJIS: ReadonlyArray<{
  char: string;
  name: string;
  category: string;
}> = [
  { char: "😀", name: "grinning", category: "Smileys" },
  { char: "😂", name: "joy", category: "Smileys" },
  { char: "🥹", name: "holding_back_tears", category: "Smileys" },
  { char: "😊", name: "blush", category: "Smileys" },
  { char: "😍", name: "heart_eyes", category: "Smileys" },
  { char: "🤔", name: "thinking", category: "Smileys" },
  { char: "😎", name: "sunglasses", category: "Smileys" },
  { char: "😭", name: "sob", category: "Smileys" },
  { char: "😅", name: "sweat_smile", category: "Smileys" },
  { char: "🤯", name: "exploding_head", category: "Smileys" },
  { char: "😴", name: "sleeping", category: "Smileys" },
  { char: "🫡", name: "saluting_face", category: "Smileys" },
  { char: "💀", name: "skull", category: "Smileys" },
  { char: "👀", name: "eyes", category: "Smileys" },
  { char: "🔥", name: "fire", category: "Reactions" },
  { char: "✨", name: "sparkles", category: "Reactions" },
  { char: "🎉", name: "tada", category: "Reactions" },
  { char: "💯", name: "100", category: "Reactions" },
  { char: "❤️", name: "heart", category: "Reactions" },
  { char: "🚀", name: "rocket", category: "Reactions" },
  { char: "⚡", name: "zap", category: "Reactions" },
  { char: "⭐", name: "star", category: "Reactions" },
  { char: "👍", name: "thumbsup", category: "Gestures" },
  { char: "👎", name: "thumbsdown", category: "Gestures" },
  { char: "👏", name: "clap", category: "Gestures" },
  { char: "🙏", name: "pray", category: "Gestures" },
  { char: "🤝", name: "handshake", category: "Gestures" },
  { char: "✌️", name: "v", category: "Gestures" },
  { char: "👋", name: "wave", category: "Gestures" },
  { char: "💪", name: "muscle", category: "Gestures" },
  { char: "✅", name: "white_check_mark", category: "Symbols" },
  { char: "❌", name: "x", category: "Symbols" },
  { char: "⚠️", name: "warning", category: "Symbols" },
  { char: "📌", name: "pushpin", category: "Symbols" },
  { char: "💡", name: "bulb", category: "Symbols" },
  { char: "🛠️", name: "tools", category: "Symbols" },
  { char: "💻", name: "computer", category: "Symbols" },
  { char: "🎧", name: "headphones", category: "Symbols" },
  { char: "🎮", name: "video_game", category: "Symbols" },
  { char: "☕", name: "coffee", category: "Symbols" },
];

type AutocompleteMode =
  | { kind: "slash"; query: string; start: number }
  | { kind: "emoji"; query: string; start: number }
  | { kind: "mention"; query: string; start: number }
  | { kind: "channel"; query: string; start: number }
  | null;

type ActivePopover = "emoji" | "gif" | "sticker" | null;
type GifPickerMode = "favorites" | "search";

type FormatAction =
  | "bold"
  | "italic"
  | "underline"
  | "strikethrough"
  | "inline_code"
  | "code_block"
  | "spoiler"
  | "quote"
  | "clear";

interface FormatMenuState {
  x: number;
  y: number;
  start: number;
  end: number;
}

interface MessageComposerProps {
  channelId: string;
  guildId: string | null;
  settings: ClientSettings;
  placeholder: string;
  draft: string;
  onDraftChange: (value: string) => void;
  sending: boolean;
  sendError: string | null;
  onDismissError: () => void;
  replyingTo: Message | null;
  onCancelReply: () => void;
  onReplyLatest: () => void;
  customEmojis: CustomEmoji[];
  guildStickers: GuildSticker[];
  mentionCandidates: UserSummary[];
  guildRoles: GuildRole[];
  renderCtx: RenderLookupContext;
  favoriteGifs: GifResult[] | null;
  favGifsLoading: boolean;
  favGifsError: string | null;
  onRefreshFavoriteGifs: () => void;
  onToggleFavoriteGif: (gif: GifResult, nextFav: boolean) => void;
  onSend: (content: string, files: UploadFile[]) => Promise<boolean>;
  onSendSticker: (sticker: GuildSticker) => Promise<void>;
  onSendVoiceMessage?: (
    audioBase64: string,
    durationSecs: number,
    waveform: number[]
  ) => Promise<void>;
  onEditLastMessage?: () => void;
  droppedFiles?: File[] | null;
  onDroppedFilesConsumed?: () => void;
  onNotify?: (msg: string) => void;
}

const TENOR_KEY_STORAGE = "discclient_gif_api_key";
const EMOJI_LINK_MODE_STORAGE = "discclient_emoji_link_mode";
const SILENT_TYPING_STORAGE = "discclient_silent_typing";
const EMOJI_PAGE_SIZE = 48;
const EMOJI_MAX_RENDER = 72;
const GIF_PAGE_SIZE = 18;

function buildEmojiSnippet(
  emoji: CustomEmoji,
  currentGuildId: string | null,
  linkExternal: boolean,
  hasExistingText: boolean
): string {
  const worksNatively =
    !emoji.animated && currentGuildId !== null && emoji.guild_id === currentGuildId;
  if (!linkExternal || worksNatively) {
    return `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}> `;
  }
  const ext = emoji.animated ? "gif" : "webp";
  const cdnUrl = `https://cdn.discordapp.com/emojis/${emoji.id}.${ext}?size=48&quality=lossless`;
  // Masked zero-width link hides the raw URL in Discord while still unfurling the 48px emoji embed.
  return hasExistingText ? ` [\u200b](${cdnUrl})` : `[\u200b](${cdnUrl})`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function detectAutocomplete(text: string, cursor: number): AutocompleteMode {
  const before = text.slice(0, cursor);
  if (before.startsWith("/") && !before.includes("\n")) {
    const query = before.slice(1).toLowerCase();
    // Allow up to 2 spaces so subcommands & subcommand groups (e.g. "/config welcome set") match live.
    if (query.length <= 64 && query.split(" ").length <= 3) {
      return { kind: "slash", query, start: 0 };
    }
  }

  const emojiMatch = before.match(/(?:^|\s):([a-zA-Z0-9_]{2,})$/);
  if (emojiMatch) {
    const query = emojiMatch[1].toLowerCase();
    return { kind: "emoji", query, start: cursor - query.length - 1 };
  }

  const mentionMatch = before.match(/(?:^|\s)@([^\s@]{0,32})$/);
  if (mentionMatch) {
    const query = mentionMatch[1].toLowerCase();
    return { kind: "mention", query, start: cursor - query.length - 1 };
  }

  const channelMatch = before.match(/(?:^|\s)#([a-zA-Z0-9_-]{0,32})$/);
  if (channelMatch) {
    const query = channelMatch[1].toLowerCase();
    return { kind: "channel", query, start: cursor - query.length - 1 };
  }

  return null;
}

/** Smart wrap/unwrap toggle for Visual Formatting Mode. */
function applyFormatToRange(
  text: string,
  start: number,
  end: number,
  action: FormatAction
): { next: string; nextStart: number; nextEnd: number } {
  const selected = text.slice(start, end);

  if (action === "clear") {
    const stripped = selected
      .replace(/^```(?:\w+\n)?([\s\S]*?)```$/gm, "$1")
      .replace(/^>\s?/gm, "")
      .replace(/(\*\*|__|~~|\|\||`|\*)(.*?)\1/g, "$2");
    return {
      next: text.slice(0, start) + stripped + text.slice(end),
      nextStart: start,
      nextEnd: start + stripped.length,
    };
  }

  if (action === "quote") {
    const lines = selected.split("\n");
    const allQuoted = lines.every((line) => line.startsWith("> "));
    const transformed = allQuoted
      ? lines.map((line) => line.slice(2)).join("\n")
      : lines.map((line) => `> ${line}`).join("\n");
    return {
      next: text.slice(0, start) + transformed + text.slice(end),
      nextStart: start,
      nextEnd: start + transformed.length,
    };
  }

  if (action === "code_block") {
    const fence = "```";
    if (
      selected.startsWith(fence) &&
      selected.endsWith(fence) &&
      selected.length >= 6
    ) {
      const inner = selected.slice(3, -3).replace(/^\n/, "").replace(/\n$/, "");
      return {
        next: text.slice(0, start) + inner + text.slice(end),
        nextStart: start,
        nextEnd: start + inner.length,
      };
    }
    const wrapped = `\`\`\`\n${selected}\n\`\`\``;
    return {
      next: text.slice(0, start) + wrapped + text.slice(end),
      nextStart: start + 4,
      nextEnd: start + 4 + selected.length,
    };
  }

  const markerMap: Record<
    Exclude<FormatAction, "clear" | "quote" | "code_block">,
    string
  > = {
    bold: "**",
    italic: "*",
    underline: "__",
    strikethrough: "~~",
    inline_code: "`",
    spoiler: "||",
  };
  const marker = markerMap[action];
  const mLen = marker.length;

  if (
    start >= mLen &&
    text.slice(start - mLen, start) === marker &&
    text.slice(end, end + mLen) === marker
  ) {
    const next =
      text.slice(0, start - mLen) + selected + text.slice(end + mLen);
    return {
      next,
      nextStart: start - mLen,
      nextEnd: end - mLen,
    };
  }

  if (
    selected.length >= mLen * 2 &&
    selected.startsWith(marker) &&
    selected.endsWith(marker)
  ) {
    const inner = selected.slice(mLen, -mLen);
    return {
      next: text.slice(0, start) + inner + text.slice(end),
      nextStart: start,
      nextEnd: start + inner.length,
    };
  }

  const wrapped = `${marker}${selected}${marker}`;
  return {
    next: text.slice(0, start) + wrapped + text.slice(end),
    nextStart: start + mLen,
    nextEnd: start + mLen + selected.length,
  };
}

function staticEmojiUrl(emoji: CustomEmoji): string {
  return `https://cdn.discordapp.com/emojis/${emoji.id}.webp?size=48`;
}

function labelFromUrl(url: string): string {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "GIF";
    return decodeURIComponent(seg)
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[-_]+/g, " ")
      .slice(0, 26);
  } catch {
    return "GIF";
  }
}

const CustomEmojiCell = memo(function CustomEmojiCell({
  emoji,
  isExternalLink,
  onPick,
}: {
  emoji: CustomEmoji;
  isExternalLink: boolean;
  onPick: (emoji: CustomEmoji) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const src = hovered && emoji.animated ? emoji.url : staticEmojiUrl(emoji);

  return (
    <button
      type="button"
      className={isExternalLink ? "emoji-cell emoji-cell-linked" : "emoji-cell"}
      title={
        isExternalLink
          ? `:${emoji.name}: (sends as 48px image link)`
          : `:${emoji.name}:`
      }
      onMouseEnter={emoji.animated ? () => setHovered(true) : undefined}
      onMouseLeave={emoji.animated ? () => setHovered(false) : undefined}
      onClick={() => onPick(emoji)}
    >
      <img
        className="emoji-img"
        src={src}
        alt={emoji.name}
        loading="lazy"
        decoding="async"
      />
    </button>
  );
});

/**
 * Viewport-aware GIF tile:
 * - Only mounts media when near/inside the popover viewport (IntersectionObserver).
 * - Video GIFs (.mp4/.webm) load first frame via `preload="metadata"` (`#t=0.01`) while paused
 *   so every favorite renders a real crisp thumbnail with zero idle CPU, and play smoothly on hover.
 * - Image GIFs use `loading="lazy" decoding="async"`.
 */
const GifTile = memo(function GifTile({
  gif,
  isFavorited,
  onPick,
  onToggleFavorite,
}: {
  gif: GifResult;
  isFavorited: boolean;
  onPick: (gif: GifResult) => void;
  onToggleFavorite: (gif: GifResult, nextFav: boolean) => void;
}) {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [inView, setInView] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [mediaFailed, setMediaFailed] = useState(false);

  useEffect(() => {
    const el = tileRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin: "140px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (hovered && inView) {
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [hovered, inView]);

  const staticThumb =
    gif.static_preview_url || (!gif.is_video ? gif.preview_url : null);
  const videoSrc = gif.preview_url.includes("#")
    ? gif.preview_url
    : `${gif.preview_url}#t=0.01`;

  return (
    <div
      ref={tileRef}
      className="gif-tile"
      title={gif.title}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => onPick(gif)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onPick(gif);
        }
      }}
    >
      {!inView ? (
        <div className="gif-tile-deferred" />
      ) : mediaFailed ? (
        <div className="gif-video-placeholder">
          <span className="gif-tile-badge">GIF</span>
          <span className="gif-placeholder-label">
            {gif.title !== "Favorite GIF"
              ? gif.title
              : labelFromUrl(gif.send_url)}
          </span>
        </div>
      ) : gif.is_video ? (
        <video
          ref={videoRef}
          src={videoSrc}
          poster={gif.static_preview_url ?? undefined}
          loop
          muted
          playsInline
          preload="metadata"
          onError={() => setMediaFailed(true)}
        />
      ) : (
        <img
          src={hovered ? gif.preview_url : staticThumb ?? gif.preview_url}
          alt={gif.title}
          loading="lazy"
          decoding="async"
          onError={() => setMediaFailed(true)}
        />
      )}

      <button
        type="button"
        className={
          isFavorited ? "gif-star-btn gif-star-active" : "gif-star-btn"
        }
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(gif, !isFavorited);
        }}
        title={isFavorited ? "Remove from Favorites" : "Add to Favorites"}
        aria-label={isFavorited ? "Remove from Favorites" : "Add to Favorites"}
      >
        <IconStar size={13} filled={isFavorited} />
      </button>
    </div>
  );
});

const EmojiPickerPopover = memo(function EmojiPickerPopover({
  customEmojis,
  currentGuildId,
  linkExternal,
  onToggleLinkExternal,
  onSelectUnicode,
  onSelectCustom,
}: {
  customEmojis: CustomEmoji[];
  currentGuildId: string | null;
  linkExternal: boolean;
  onToggleLinkExternal: () => void;
  onSelectUnicode: (snippet: string) => void;
  onSelectCustom: (emoji: CustomEmoji) => void;
}) {
  const [rawQuery, setRawQuery] = useState("");
  const [query, setQuery] = useState("");
  const [customLimit, setCustomLimit] = useState(EMOJI_PAGE_SIZE);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setQuery(rawQuery.trim().toLowerCase());
      setCustomLimit(EMOJI_PAGE_SIZE);
    }, 150);
    return () => window.clearTimeout(id);
  }, [rawQuery]);

  const { thisServer, otherServers } = useMemo(() => {
    const local: CustomEmoji[] = [];
    const external: CustomEmoji[] = [];
    for (const e of customEmojis) {
      if (query && !e.name.toLowerCase().includes(query)) continue;
      if (currentGuildId && e.guild_id === currentGuildId) {
        if (local.length < EMOJI_MAX_RENDER) local.push(e);
      } else if (external.length < EMOJI_MAX_RENDER) {
        external.push(e);
      }
      if (local.length >= EMOJI_MAX_RENDER && external.length >= EMOJI_MAX_RENDER) {
        break;
      }
    }
    return { thisServer: local, otherServers: external };
  }, [customEmojis, currentGuildId, query]);

  const visibleExternal = useMemo(
    () => otherServers.slice(0, customLimit),
    [otherServers, customLimit]
  );

  const filteredUnicode = useMemo(() => {
    if (!query) return UNICODE_EMOJIS;
    return UNICODE_EMOJIS.filter(
      (e) => e.name.includes(query) || e.category.toLowerCase().includes(query)
    );
  }, [query]);

  function handleScroll(e: UIEvent<HTMLDivElement>) {
    if (customLimit >= otherServers.length) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) {
      setCustomLimit((prev) =>
        Math.min(otherServers.length, prev + EMOJI_PAGE_SIZE)
      );
    }
  }

  return (
    <div className="composer-popover" role="dialog" aria-label="Emoji picker">
      <div className="emoji-picker-top">
        <input
          type="search"
          className="text-input popover-search"
          value={rawQuery}
          onChange={(e) => setRawQuery(e.target.value)}
          placeholder="Search emoji…"
          autoFocus
        />
        <button
          type="button"
          className={
            linkExternal
              ? "emoji-link-toggle emoji-link-toggle-on"
              : "emoji-link-toggle"
          }
          onClick={onToggleLinkExternal}
          aria-pressed={linkExternal}
          title={
            linkExternal
              ? "External & animated emojis send as 48px CDN image links (click to send native Nitro markup)"
              : "Sending native Discord emoji markup (click to send external/animated emojis as 48px image links)"
          }
        >
          {linkExternal ? "Link 48px" : "Native"}
        </button>
      </div>
      <div className="popover-scroll" onScroll={handleScroll}>
        {thisServer.length > 0 && (
          <>
            <div className="popover-section">THIS SERVER</div>
            <div className="emoji-grid">
              {thisServer.map((emoji) => (
                <CustomEmojiCell
                  key={emoji.id}
                  emoji={emoji}
                  isExternalLink={linkExternal && emoji.animated}
                  onPick={onSelectCustom}
                />
              ))}
            </div>
          </>
        )}

        {visibleExternal.length > 0 && (
          <>
            <div className="popover-section">
              OTHER SERVERS
              {linkExternal ? " · 48PX IMAGE LINK" : ""}
              {otherServers.length > visibleExternal.length
                ? ` (${visibleExternal.length}/${otherServers.length})`
                : ""}
            </div>
            <div className="emoji-grid">
              {visibleExternal.map((emoji) => (
                <CustomEmojiCell
                  key={emoji.id}
                  emoji={emoji}
                  isExternalLink={linkExternal}
                  onPick={onSelectCustom}
                />
              ))}
            </div>
            {visibleExternal.length < otherServers.length && (
              <button
                type="button"
                className="picker-more-btn"
                onClick={() =>
                  setCustomLimit((prev) =>
                    Math.min(otherServers.length, prev + EMOJI_PAGE_SIZE)
                  )
                }
              >
                Show more server emojis
              </button>
            )}
          </>
        )}

        <div className="popover-section">STANDARD</div>
        <div className="emoji-grid">
          {filteredUnicode.map((e) => (
            <button
              key={e.name}
              type="button"
              className="emoji-cell"
              title={`:${e.name}:`}
              onClick={() => onSelectUnicode(e.char)}
            >
              {e.char}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});

/** Favorites-first GIF Picker with one-click switch to search new/trending GIFs. */
const GifPickerPopover = memo(function GifPickerPopover({
  favoriteGifs,
  favLoading,
  favError,
  onRefreshFavorites,
  onToggleFavorite,
  onPickGif,
}: {
  favoriteGifs: GifResult[] | null;
  favLoading: boolean;
  favError: string | null;
  onRefreshFavorites: () => void;
  onToggleFavorite: (gif: GifResult, nextFav: boolean) => void;
  onPickGif: (gif: GifResult) => void;
}) {
  const [mode, setMode] = useState<GifPickerMode>("favorites");
  const [favFilterRaw, setFavFilterRaw] = useState("");
  const [favFilter, setFavFilter] = useState("");
  const [searchRaw, setSearchRaw] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [remoteGifs, setRemoteGifs] = useState<GifResult[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(GIF_PAGE_SIZE);
  const [showKeyConfig, setShowKeyConfig] = useState(false);
  const [gifApiKey, setGifApiKey] = useState(() => {
    try {
      return window.localStorage.getItem(TENOR_KEY_STORAGE) ?? "";
    } catch {
      return "";
    }
  });

  useEffect(() => {
    const id = window.setTimeout(() => {
      setFavFilter(favFilterRaw.trim().toLowerCase());
      setVisibleCount(GIF_PAGE_SIZE);
    }, 150);
    return () => window.clearTimeout(id);
  }, [favFilterRaw]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearchQuery(searchRaw.trim());
      setVisibleCount(GIF_PAGE_SIZE);
    }, 150);
    return () => window.clearTimeout(id);
  }, [searchRaw]);

  // Fetch remote search / trending GIFs only when Search mode is active.
  useEffect(() => {
    if (mode !== "search") return;
    let cancelled = false;
    setRemoteLoading(true);
    setRemoteError(null);
    void searchGifs(searchQuery || null, gifApiKey.trim() || null)
      .then((list) => {
        if (!cancelled) setRemoteGifs(list);
      })
      .catch((err) => {
        if (!cancelled) setRemoteError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setRemoteLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, searchQuery, gifApiKey]);

  const favoriteUrlSet = useMemo(() => {
    const set = new Set<string>();
    for (const g of favoriteGifs ?? []) {
      set.add(g.send_url);
      set.add(g.preview_url);
    }
    return set;
  }, [favoriteGifs]);

  const filteredFavorites = useMemo(() => {
    if (!favoriteGifs) return [];
    if (!favFilter) return favoriteGifs;
    return favoriteGifs.filter(
      (g) =>
        g.title.toLowerCase().includes(favFilter) ||
        g.send_url.toLowerCase().includes(favFilter) ||
        g.preview_url.toLowerCase().includes(favFilter)
    );
  }, [favoriteGifs, favFilter]);

  const activeList = mode === "favorites" ? filteredFavorites : remoteGifs;
  const visibleItems = useMemo(
    () => activeList.slice(0, visibleCount),
    [activeList, visibleCount]
  );

  function handleScroll(e: UIEvent<HTMLDivElement>) {
    if (visibleCount >= activeList.length) return;
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 120) {
      setVisibleCount((prev) =>
        Math.min(activeList.length, prev + GIF_PAGE_SIZE)
      );
    }
  }

  return (
    <div
      className="composer-popover composer-popover-wide"
      role="dialog"
      aria-label="GIF picker"
    >
      <div className="gif-picker-top">
        {mode === "favorites" ? (
          <>
            <input
              type="search"
              className="text-input popover-search"
              value={favFilterRaw}
              onChange={(e) => setFavFilterRaw(e.target.value)}
              placeholder={`Filter Favorites${
                favoriteGifs ? ` (${favoriteGifs.length})` : ""
              }…`}
            />
            <button
              type="button"
              className="btn-subtle btn-compact gif-mode-btn"
              onClick={() => {
                setMode("search");
                setVisibleCount(GIF_PAGE_SIZE);
              }}
              title="Search for new GIFs"
            >
              Search GIFs
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onRefreshFavorites}
              disabled={favLoading}
              title="Refresh favorites"
              aria-label="Refresh favorites"
            >
              <IconRefresh size={14} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn-subtle btn-compact gif-mode-btn"
              onClick={() => {
                setMode("favorites");
                setVisibleCount(GIF_PAGE_SIZE);
              }}
              title="Back to Favorites"
            >
              <IconStar size={12} filled />
              <span>Favorites</span>
            </button>
            <input
              type="search"
              className="text-input popover-search"
              value={searchRaw}
              onChange={(e) => setSearchRaw(e.target.value)}
              placeholder="Search new GIFs…"
              autoFocus
            />
            <button
              type="button"
              className="icon-btn"
              onClick={() => setShowKeyConfig((p) => !p)}
              title="Optional Tenor API key"
              aria-label="Configure optional Tenor API key"
            >
              <IconSliders size={14} />
            </button>
          </>
        )}
      </div>

      {mode === "search" && showKeyConfig && (
        <div className="gif-key-row">
          <input
            type="password"
            className="text-input text-input-mono"
            value={gifApiKey}
            onChange={(e) => {
              const val = e.target.value;
              setGifApiKey(val);
              try {
                if (val.trim()) {
                  window.localStorage.setItem(TENOR_KEY_STORAGE, val.trim());
                } else {
                  window.localStorage.removeItem(TENOR_KEY_STORAGE);
                }
              } catch {
                // Ignore storage restrictions.
              }
            }}
            placeholder="Optional Tenor v2 API key (leave empty for Discord proxy)"
          />
        </div>
      )}

      <div className="popover-scroll" onScroll={handleScroll}>
        {mode === "favorites" && favLoading && !favoriteGifs ? (
          <div className="gif-grid" aria-busy="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="gif-skeleton" />
            ))}
          </div>
        ) : mode === "favorites" && favError ? (
          <div className="sidebar-empty empty-error">{favError}</div>
        ) : mode === "search" && remoteLoading ? (
          <div className="gif-grid" aria-busy="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="gif-skeleton" />
            ))}
          </div>
        ) : mode === "search" && remoteError ? (
          <div className="sidebar-empty empty-error">{remoteError}</div>
        ) : visibleItems.length === 0 ? (
          <div className="sidebar-empty">
            {mode === "favorites"
              ? "No favorite GIFs yet — hover any GIF in chat or Search GIFs and click the star icon to save it."
              : "No GIFs found."}
          </div>
        ) : (
          <>
            <div className="gif-grid">
              {visibleItems.map((gif) => (
                <GifTile
                  key={gif.id}
                  gif={gif}
                  isFavorited={
                    favoriteUrlSet.has(gif.send_url) ||
                    favoriteUrlSet.has(gif.preview_url)
                  }
                  onPick={onPickGif}
                  onToggleFavorite={onToggleFavorite}
                />
              ))}
            </div>
            {visibleItems.length < activeList.length && (
              <button
                type="button"
                className="picker-more-btn"
                onClick={() =>
                  setVisibleCount((prev) =>
                    Math.min(activeList.length, prev + GIF_PAGE_SIZE)
                  )
                }
              >
                Load more GIFs ({activeList.length - visibleItems.length} left)
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
});

const StickerPickerPopover = memo(function StickerPickerPopover({
  guildStickers,
  currentGuildId,
  onPickSticker,
}: {
  guildStickers: GuildSticker[];
  currentGuildId: string | null;
  onPickSticker: (sticker: GuildSticker) => void;
}) {
  const [rawQuery, setRawQuery] = useState("");
  const [query, setQuery] = useState("");
  const [packs, setPacks] = useState<StickerPack[] | null>(null);
  const [loadingPacks, setLoadingPacks] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setQuery(rawQuery.trim().toLowerCase());
    }, 150);
    return () => window.clearTimeout(id);
  }, [rawQuery]);

  useEffect(() => {
    let cancelled = false;
    setLoadingPacks(true);
    void getStickerPacks()
      .then((res) => {
        if (!cancelled) setPacks(res);
      })
      .catch(() => {
        if (!cancelled) setPacks([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingPacks(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function matches(s: GuildSticker): boolean {
    if (!query) return true;
    return (
      s.name.toLowerCase().includes(query) ||
      (s.tags?.toLowerCase().includes(query) ?? false) ||
      (s.description?.toLowerCase().includes(query) ?? false)
    );
  }

  const thisServer = useMemo(
    () =>
      guildStickers
        .filter((s) => currentGuildId && s.guild_id === currentGuildId && matches(s))
        .slice(0, 36),
    [guildStickers, currentGuildId, query]
  );

  const otherServers = useMemo(
    () =>
      guildStickers
        .filter((s) => (!currentGuildId || s.guild_id !== currentGuildId) && matches(s))
        .slice(0, 36),
    [guildStickers, currentGuildId, query]
  );

  const filteredPacks = useMemo(() => {
    if (!packs) return [];
    return packs
      .map((p) => ({
        ...p,
        stickers: p.stickers.filter(matches).slice(0, 24),
      }))
      .filter((p) => p.stickers.length > 0)
      .slice(0, 8);
  }, [packs, query]);

  const isEmpty =
    thisServer.length === 0 &&
    otherServers.length === 0 &&
    filteredPacks.length === 0 &&
    !loadingPacks;

  return (
    <div
      className="composer-popover composer-popover-wide"
      role="dialog"
      aria-label="Sticker picker"
    >
      <div className="emoji-picker-top">
        <input
          type="search"
          className="text-input popover-search"
          value={rawQuery}
          onChange={(e) => setRawQuery(e.target.value)}
          placeholder="Search stickers…"
          autoFocus
        />
      </div>

      <div className="popover-scroll">
        {thisServer.length > 0 && (
          <>
            <div className="popover-section">THIS SERVER</div>
            <div className="sticker-grid">
              {thisServer.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="sticker-cell"
                  title={st.name}
                  onClick={() => onPickSticker(st)}
                >
                  <StickerVisual
                    id={st.id}
                    name={st.name}
                    formatType={st.format_type}
                    url={st.url}
                    size={76}
                    hoverOnly
                  />
                  <span className="sticker-cell-name">{st.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {otherServers.length > 0 && (
          <>
            <div className="popover-section">OTHER SERVERS</div>
            <div className="sticker-grid">
              {otherServers.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className="sticker-cell"
                  title={st.name}
                  onClick={() => onPickSticker(st)}
                >
                  <StickerVisual
                    id={st.id}
                    name={st.name}
                    formatType={st.format_type}
                    url={st.url}
                    size={76}
                    hoverOnly
                  />
                  <span className="sticker-cell-name">{st.name}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {loadingPacks && filteredPacks.length === 0 ? (
          <div className="sticker-grid" aria-busy="true">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="sticker-skeleton" />
            ))}
          </div>
        ) : (
          filteredPacks.map((pack) => (
            <div key={pack.id}>
              <div className="popover-section">{pack.name.toUpperCase()}</div>
              <div className="sticker-grid">
                {pack.stickers.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className="sticker-cell"
                    title={st.name}
                    onClick={() => onPickSticker(st)}
                  >
                    <StickerVisual
                      id={st.id}
                      name={st.name}
                      formatType={st.format_type}
                      url={st.url}
                      size={76}
                      hoverOnly
                    />
                    <span className="sticker-cell-name">{st.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))
        )}

        {isEmpty && (
          <div className="sidebar-empty">No matching stickers found.</div>
        )}
      </div>
    </div>
  );
});

export const MessageComposer = memo(function MessageComposer({
  channelId,
  guildId,
  settings,
  placeholder,
  draft: externalDraft,
  onDraftChange: onExternalDraftChange,
  sending,
  sendError,
  onDismissError,
  replyingTo,
  onCancelReply,
  onReplyLatest,
  customEmojis,
  guildStickers,
  mentionCandidates,
  guildRoles,
  renderCtx,
  favoriteGifs,
  favGifsLoading,
  favGifsError,
  onRefreshFavoriteGifs,
  onToggleFavoriteGif,
  onSend,
  onSendSticker,
  onSendVoiceMessage,
  onEditLastMessage,
  droppedFiles,
  onDroppedFilesConsumed,
  onNotify,
}: MessageComposerProps) {
  // Keep typing 100% local inside MessageComposer so every keystroke / Backspace
  // never re-renders ChatView or the 4000-line MainShell root; sync drafts debounced.
  const [draft, setDraftLocal] = useState(externalDraft);
  const draftRef = useRef(externalDraft);
  const lastSyncedExternalRef = useRef(externalDraft);
  const draftSyncTimerRef = useRef<number | null>(null);
  const onExternalDraftChangeRef = useRef(onExternalDraftChange);
  onExternalDraftChangeRef.current = onExternalDraftChange;

  const onDraftChange = useCallback((next: string) => {
    draftRef.current = next;
    setDraftLocal(next);
    if (draftSyncTimerRef.current !== null) {
      window.clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    if (next === "") {
      lastSyncedExternalRef.current = "";
      onExternalDraftChangeRef.current("");
      return;
    }
    draftSyncTimerRef.current = window.setTimeout(() => {
      draftSyncTimerRef.current = null;
      lastSyncedExternalRef.current = draftRef.current;
      onExternalDraftChangeRef.current(draftRef.current);
    }, 400);
  }, []);

  // Load saved draft when switching channels & flush pending draft on leave/unmount.
  useEffect(() => {
    draftRef.current = externalDraft;
    lastSyncedExternalRef.current = externalDraft;
    setDraftLocal(externalDraft);
    return () => {
      if (draftSyncTimerRef.current !== null) {
        window.clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
        if (draftRef.current !== lastSyncedExternalRef.current) {
          lastSyncedExternalRef.current = draftRef.current;
          onExternalDraftChangeRef.current(draftRef.current);
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  // Accept external draft injections (e.g. "Mention user" from context menu).
  useEffect(() => {
    if (externalDraft !== lastSyncedExternalRef.current) {
      draftRef.current = externalDraft;
      lastSyncedExternalRef.current = externalDraft;
      setDraftLocal(externalDraft);
    }
  }, [externalDraft]);

  const [attachments, setAttachments] = useState<StagedAttachment[]>([]);
  const [popover, setPopover] = useState<ActivePopover>(null);
  const [recordingVoice, setRecordingVoice] = useState(false);

  const [formatMode, setFormatMode] = useState(false);
  const [formatMenu, setFormatMenu] = useState<FormatMenuState | null>(null);
  const [silentTyping, setSilentTyping] = useState(() => {
    try {
      return window.localStorage.getItem(SILENT_TYPING_STORAGE) === "1";
    } catch {
      return false;
    }
  });
  const lastTypingSentRef = useRef<{ channelId: string; ts: number }>({
    channelId: "",
    ts: 0,
  });

  const handleToggleSilentTyping = useCallback(() => {
    setSilentTyping((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SILENT_TYPING_STORAGE, next ? "1" : "0");
      } catch {
        // Ignore storage restrictions.
      }
      onNotify?.(
        next
          ? "Silent typing ON — others won't see you typing"
          : "Typing indicator ON"
      );
      return next;
    });
  }, [onNotify]);

  const silentPluginOn = isPluginOn(settings, "silent_typing");
  const formatPluginOn = isPluginOn(settings, "visual_format_mode");
  const emojiLinkPluginOn = isPluginOn(settings, "emoji_link_48px");
  const cleanUrlsPluginOn = isPluginOn(settings, "clean_urls");

  const effectiveSilentTyping = silentPluginOn && silentTyping;
  const effectiveFormatMode = formatPluginOn && formatMode;

  const maybeBroadcastTyping = useCallback(
    (nextValue: string) => {
      if (effectiveSilentTyping) return;
      const trimmed = nextValue.trim();
      if (!trimmed || trimmed.startsWith("/")) return;
      const now = Date.now();
      if (
        lastTypingSentRef.current.channelId === channelId &&
        now - lastTypingSentRef.current.ts < 8000
      ) {
        return;
      }
      lastTypingSentRef.current = { channelId, ts: now };
      void sendTyping(channelId).catch(() => {});
    },
    [channelId, effectiveSilentTyping]
  );

  const [linkExternalEmojisRaw, setLinkExternalEmojis] = useState(() => {
    try {
      const saved = window.localStorage.getItem(EMOJI_LINK_MODE_STORAGE);
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const linkExternalEmojis = emojiLinkPluginOn && linkExternalEmojisRaw;

  const handleToggleLinkExternal = useCallback(() => {
    setLinkExternalEmojis((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(EMOJI_LINK_MODE_STORAGE, next ? "1" : "0");
      } catch {
        // Ignore storage restrictions.
      }
      onNotify?.(
        next
          ? "Emoji mode: 48px CDN image link for external/animated"
          : "Emoji mode: Native Discord markup"
      );
      return next;
    });
  }, [onNotify]);

  // Guild / DM slash commands cache + active runner bar
  const cmdScopeKey = guildId ? `guild:${guildId}` : `dm:${channelId}`;
  const [appCommands, setAppCommands] = useState<ApplicationCommand[]>([]);
  const [commandsLoading, setCommandsLoading] = useState(false);
  const [commandsError, setCommandsError] = useState<string | null>(null);
  const loadedCmdScopeRef = useRef<string | null>(null);
  const inFlightCmdScopeRef = useRef<string | null>(null);
  const [activeSlashCmd, setActiveSlashCmd] =
    useState<ApplicationCommand | null>(null);
  const [slashOptionValues, setSlashOptionValues] = useState<
    Record<string, string>
  >({});
  const [slashRunning, setSlashRunning] = useState(false);
  const [slashError, setSlashError] = useState<string | null>(null);

  const [cursorPos, setCursorPos] = useState(0);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(
    null
  );
  const [acIndex, setAcIndex] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const formatMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAttachments((prev) => {
      prev.forEach((a) => {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      });
      return [];
    });
    setPopover(null);
    setSelection(null);
    setFormatMenu(null);
    setActiveSlashCmd(null);
    setSlashOptionValues({});
    setSlashError(null);
    textareaRef.current?.focus();
  }, [channelId]);

  const lastTextareaHeightRef = useRef<number>(0);
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    // Avoid synchronous layout reflow on every single character of short single-line typing.
    if (
      !draft.includes("\n") &&
      draft.length < 64 &&
      lastTextareaHeightRef.current === 0
    ) {
      return;
    }
    el.style.height = "auto";
    const nextH = Math.min(el.scrollHeight, 160);
    el.style.height = `${nextH}px`;
    lastTextareaHeightRef.current = draft.includes("\n") || draft.length >= 64 ? nextH : 0;
  }, [draft, channelId]);

  useEffect(() => {
    if (!popover) return;
    function onDocMouseDown(event: MouseEvent) {
      if (
        composerRef.current &&
        !composerRef.current.contains(event.target as Node)
      ) {
        setPopover(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [popover]);

  useEffect(() => {
    if (!formatMenu) return;
    function onDocMouseDown(event: MouseEvent) {
      if (
        formatMenuRef.current &&
        !formatMenuRef.current.contains(event.target as Node)
      ) {
        setFormatMenu(null);
      }
    }
    function onDocKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setFormatMenu(null);
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [formatMenu]);

  // If favorites weren't pre-warmed yet when user opens GIF picker, trigger a load.
  useEffect(() => {
    if (popover === "gif" && favoriteGifs === null && !favGifsLoading) {
      onRefreshFavoriteGifs();
    }
  }, [popover, favoriteGifs, favGifsLoading, onRefreshFavoriteGifs]);

  const autocomplete = useMemo(
    () => detectAutocomplete(draft, cursorPos),
    [draft, cursorPos]
  );

  // Reset scope state when switching between servers/DMs and pre-warm server slash commands in background.
  const loadCommandsForScope = useCallback(
    (scope: string, gId: string | null, chId: string) => {
      if (
        loadedCmdScopeRef.current === scope ||
        inFlightCmdScopeRef.current === scope
      ) {
        return;
      }
      inFlightCmdScopeRef.current = scope;
      setCommandsLoading(true);
      setCommandsError(null);
      void getApplicationCommands(gId, chId)
        .then((list) => {
          if (inFlightCmdScopeRef.current !== scope) return;
          inFlightCmdScopeRef.current = null;
          loadedCmdScopeRef.current = scope;
          setAppCommands(list);
          setCommandsLoading(false);
        })
        .catch((err) => {
          if (inFlightCmdScopeRef.current !== scope) return;
          inFlightCmdScopeRef.current = null;
          setAppCommands([]);
          setCommandsLoading(false);
          setCommandsError(formatError(err));
        });
    },
    []
  );

  // Switch scope cleanly when entering a different guild or DM, and pre-warm guild commands after 200ms
  // so typing `/` suggests server bot commands instantly in 0ms.
  useEffect(() => {
    if (loadedCmdScopeRef.current !== cmdScopeKey) {
      loadedCmdScopeRef.current = null;
      inFlightCmdScopeRef.current = null;
      setAppCommands([]);
      setCommandsError(null);
      setCommandsLoading(false);
    }
    if (!guildId) return;
    const timer = window.setTimeout(() => {
      loadCommandsForScope(cmdScopeKey, guildId, channelId);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [cmdScopeKey, guildId, channelId, loadCommandsForScope]);

  // Also fetch immediately if user types `/` before the 200ms pre-warm fires (or in DMs).
  useEffect(() => {
    if (autocomplete?.kind === "slash") {
      loadCommandsForScope(cmdScopeKey, guildId, channelId);
    }
  }, [autocomplete?.kind, cmdScopeKey, guildId, channelId, loadCommandsForScope]);

  interface AcEntry {
    key: string;
    group: string;
    label: string;
    sub: string;
    insert: string;
    iconUrl: string | null;
    emojiChar: string | null;
    colorDot: string | null;
    appCommand?: ApplicationCommand;
  }

  const acItems = useMemo<AcEntry[]>(() => {
    if (!autocomplete) return [];

    if (autocomplete.kind === "slash") {
      const q = autocomplete.query.trim();
      const matchedApps = appCommands.filter((c) => {
        if (!q) return true;
        const dn = (c.display_name || c.name).toLowerCase();
        return (
          dn.includes(q) ||
          c.name.toLowerCase().includes(q) ||
          c.application_name.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q)
        );
      });
      if (q) {
        matchedApps.sort((a, b) => {
          const ad = (a.display_name || a.name).toLowerCase();
          const bd = (b.display_name || b.name).toLowerCase();
          const aStarts = ad.startsWith(q) ? 0 : 1;
          const bStarts = bd.startsWith(q) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return ad.localeCompare(bd);
        });
      }

      const appMatches: AcEntry[] = matchedApps
        .slice(0, 28)
        .map((c) => {
          const displayCmd = c.display_name || c.name;
          const optHint =
            c.options.length > 0
              ? " " +
                c.options
                  .map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`))
                  .join(" ")
              : "";
          return {
            key: `appcmd-${c.id}-${c.subcommand_group ?? ""}-${c.subcommand ?? ""}`,
            group: c.application_name,
            label: `/${displayCmd}${optHint}`,
            sub: c.description,
            insert: "",
            iconUrl: c.application_icon_url ?? null,
            emojiChar: null,
            colorDot: null,
            appCommand: c,
          };
        });

      const localMatches: AcEntry[] = LOCAL_SLASH_COMMANDS.filter((c) =>
        !q ? true : c.name.startsWith(q)
      ).map((c) => ({
        key: `cmd-${c.name}`,
        group: "Discclient",
        label: `/${c.name}${c.usage ? ` ${c.usage}` : ""}`,
        sub: c.description,
        insert: `/${c.name} `,
        iconUrl: null,
        emojiChar: null,
        colorDot: null,
      }));

      return [...appMatches, ...localMatches].slice(0, 32);
    }

    if (autocomplete.kind === "emoji") {
      const customMatches: AcEntry[] = customEmojis
        .filter((e) => e.name.toLowerCase().includes(autocomplete.query))
        .slice(0, 6)
        .map((e) => {
          const isLinked =
            linkExternalEmojis &&
            (e.animated || guildId === null || e.guild_id !== guildId);
          return {
            key: `ce-${e.id}`,
            group: "Server Emoji",
            label: `:${e.name}:`,
            sub: isLinked ? "48px image link" : "Server emoji",
            insert: buildEmojiSnippet(
              e,
              guildId,
              linkExternalEmojis,
              draft.slice(0, autocomplete.start).trim().length > 0
            ),
            iconUrl: staticEmojiUrl(e),
            emojiChar: null,
            colorDot: null,
          };
        });
      const unicodeMatches: AcEntry[] = UNICODE_EMOJIS.filter((e) =>
        e.name.includes(autocomplete.query)
      )
        .slice(0, 6)
        .map((e) => ({
          key: `ue-${e.name}`,
          group: "Standard",
          label: `:${e.name}:`,
          sub: e.category,
          insert: `${e.char} `,
          iconUrl: null,
          emojiChar: e.char,
          colorDot: null,
        }));
      return [...customMatches, ...unicodeMatches].slice(0, 10);
    }

    if (autocomplete.kind === "channel") {
      const q = autocomplete.query;
      const entries: AcEntry[] = [];
      for (const [id, name] of renderCtx.channelLookup?.entries() ?? []) {
        if (!q || name.toLowerCase().includes(q)) {
          entries.push({
            key: `ch-${id}`,
            group: "Channels",
            label: `#${name}`,
            sub: "Channel",
            insert: `<#${id}> `,
            iconUrl: null,
            emojiChar: "#",
            colorDot: null,
          });
        }
        if (entries.length >= 10) break;
      }
      return entries;
    }

    // @mention autocomplete: Users + Server Roles + @everyone/@here
    const q = autocomplete.query;
    const users: AcEntry[] = mentionCandidates
      .filter(
        (u) =>
          !q ||
          u.username.toLowerCase().includes(q) ||
          (u.global_name?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 6)
      .map((u) => ({
        key: `u-${u.id}`,
        group: "Members",
        label: displayNameOf(u),
        sub: handleOf(u),
        insert: `<@${u.id}> `,
        iconUrl: u.avatar_url,
        emojiChar: null,
        colorDot: null,
      }));

    const roles: AcEntry[] = guildId
      ? guildRoles
          .filter((r) => !q || r.name.toLowerCase().includes(q))
          .slice(0, 4)
          .map((r) => ({
            key: `r-${r.id}`,
            group: "Roles",
            label: `@${r.name}`,
            sub: "Role",
            insert: `<@&${r.id}> `,
            iconUrl: null,
            emojiChar: null,
            colorDot:
              r.color > 0 ? `#${r.color.toString(16).padStart(6, "0")}` : "#9298a6",
          }))
      : [];

    const specials: AcEntry[] = [];
    if (guildId) {
      if (!q || "everyone".startsWith(q)) {
        specials.push({
          key: "sp-everyone",
          group: "Broadcast",
          label: "@everyone",
          sub: "Notify everyone in this channel",
          insert: "@everyone ",
          iconUrl: null,
          emojiChar: null,
          colorDot: "#e5a93b",
        });
      }
      if (!q || "here".startsWith(q)) {
        specials.push({
          key: "sp-here",
          group: "Broadcast",
          label: "@here",
          sub: "Notify online members",
          insert: "@here ",
          iconUrl: null,
          emojiChar: null,
          colorDot: "#e5a93b",
        });
      }
    }

    return [...users, ...roles, ...specials].slice(0, 10);
  }, [
    autocomplete,
    appCommands,
    customEmojis,
    mentionCandidates,
    guildId,
    guildRoles,
    linkExternalEmojis,
    draft,
  ]);

  useEffect(() => {
    setAcIndex(0);
  }, [autocomplete?.kind, autocomplete?.query]);

  function syncSelection() {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    if (end > start) {
      setCursorPos((prev) => (prev === start ? prev : start));
      setSelection((prev) =>
        prev && prev.start === start && prev.end === end
          ? prev
          : { start, end }
      );
    } else {
      if (selection !== null) setSelection(null);
      // Only update cursorPos on selection/nav events if autocomplete could be active.
      if (
        draftRef.current.startsWith("/") ||
        draftRef.current.includes("@") ||
        draftRef.current.includes(":")
      ) {
        setCursorPos((prev) => (prev === start ? prev : start));
      }
    }
  }

  function applyAutocomplete(idx: number) {
    if (!autocomplete || !acItems[idx]) return;
    const item = acItems[idx];

    if (item.appCommand) {
      setActiveSlashCmd(item.appCommand);
      setSlashOptionValues({});
      setSlashError(null);
      onDraftChange("");
      setCursorPos(0);
      return;
    }

    const next =
      draft.slice(0, autocomplete.start) + item.insert + draft.slice(cursorPos);
    const nextPos = autocomplete.start + item.insert.length;
    onDraftChange(next);
    setCursorPos(nextPos);
    setSelection(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextPos, nextPos);
    });
  }

  async function handleRunSlashCommand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeSlashCmd || slashRunning) return;

    for (const opt of activeSlashCmd.options) {
      if (opt.required && !(slashOptionValues[opt.name] ?? "").trim()) {
        setSlashError(`Missing required option: ${opt.name}`);
        return;
      }
    }

    setSlashRunning(true);
    setSlashError(null);
    try {
      await invokeSlashCommand({
        channelId,
        guildId,
        commandId: activeSlashCmd.id,
        applicationId: activeSlashCmd.application_id,
        version: activeSlashCmd.version,
        name: activeSlashCmd.name,
        subcommandGroup: activeSlashCmd.subcommand_group ?? null,
        subcommand: activeSlashCmd.subcommand ?? null,
        options: activeSlashCmd.options
          .map((o) => ({
            name: o.name,
            kind: o.kind,
            value: (slashOptionValues[o.name] ?? "").trim(),
          }))
          .filter((o) => o.value.length > 0),
      });
      setActiveSlashCmd(null);
      setSlashOptionValues({});
      textareaRef.current?.focus();
    } catch (err) {
      setSlashError(formatError(err));
    } finally {
      setSlashRunning(false);
    }
  }

  const insertAtCursor = useCallback(
    (snippet: string) => {
      const el = textareaRef.current;
      const start = el?.selectionStart ?? draft.length;
      const end = el?.selectionEnd ?? draft.length;
      const next = draft.slice(0, start) + snippet + draft.slice(end);
      const nextPos = start + snippet.length;
      onDraftChange(next);
      setCursorPos(nextPos);
      setPopover(null);
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
        textareaRef.current?.setSelectionRange(nextPos, nextPos);
      });
    },
    [draft, onDraftChange]
  );

  const handleSelectCustomEmoji = useCallback(
    (emoji: CustomEmoji) => {
      const snippet = buildEmojiSnippet(
        emoji,
        guildId,
        linkExternalEmojis,
        draft.trim().length > 0
      );
      insertAtCursor(snippet);
    },
    [draft, guildId, insertAtCursor, linkExternalEmojis]
  );

  function executeFormat(start: number, end: number, action: FormatAction) {
    const { next, nextStart, nextEnd } = applyFormatToRange(
      draft,
      start,
      end,
      action
    );
    onDraftChange(next);
    setFormatMenu(null);
    setSelection(
      nextEnd > nextStart ? { start: nextStart, end: nextEnd } : null
    );
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextStart, nextEnd);
    });
  }

  function handleTextareaContextMenu(
    event: ReactMouseEvent<HTMLTextAreaElement>
  ) {
    if (!formatMode) return;
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    if (end <= start) return;

    event.preventDefault();
    const menuWidth = 216;
    const menuHeight = 336;
    const x = Math.min(event.clientX, window.innerWidth - menuWidth - 12);
    const y = Math.min(event.clientY, window.innerHeight - menuHeight - 12);

    setFormatMenu({
      x: Math.max(12, x),
      y: Math.max(12, y),
      start,
      end,
    });
  }

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const created: StagedAttachment[] = incoming.slice(0, 10).map((file) => {
        const isImg =
          file.type.startsWith("image/") && file.type !== "image/gif";
        const needsAutoCompress =
          settings.textMedia.autoCompressImages &&
          isImg &&
          file.size > DISCORD_IMAGE_LIMIT_BYTES;
        return {
          id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
          file,
          originalFile: file,
          originalSize: file.size,
          compressed: false,
          compressing: needsAutoCompress,
          spoiler: false,
          previewUrl: file.type.startsWith("image/")
            ? URL.createObjectURL(file)
            : null,
        };
      });

      setAttachments((prev) => {
        const remainingSlots = Math.max(0, 10 - prev.length);
        return [...prev, ...created.slice(0, remainingSlots)];
      });

      for (const item of created) {
        if (item.compressing) {
          void compressImageToFit(item.originalFile)
            .then((nextFile) => {
              setAttachments((prev) =>
                prev.map((a) =>
                  a.id === item.id
                    ? {
                        ...a,
                        file: nextFile,
                        compressed: nextFile.size < a.originalSize,
                        compressing: false,
                      }
                    : a
                )
              );
              if (nextFile.size < item.originalSize) {
                onNotify?.(
                  `Auto-compressed ${item.originalFile.name}: ${formatFileSize(
                    item.originalSize
                  )} → ${formatFileSize(nextFile.size)}`
                );
              }
            })
            .catch(() => {
              setAttachments((prev) =>
                prev.map((a) =>
                  a.id === item.id ? { ...a, compressing: false } : a
                )
              );
            });
        }
      }
    },
    [onNotify, settings.textMedia.autoCompressImages]
  );

  // Consume files dragged-and-dropped onto the ChatView area.
  useEffect(() => {
    if (droppedFiles && droppedFiles.length > 0) {
      addFiles(droppedFiles);
      onDroppedFilesConsumed?.();
    }
  }, [droppedFiles, addFiles, onDroppedFilesConsumed]);

  function toggleAttachmentSpoiler(id: string) {
    setAttachments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, spoiler: !a.spoiler } : a))
    );
  }

  function toggleAttachmentCompress(id: string) {
    const target = attachments.find((a) => a.id === id);
    if (!target || target.compressing) return;
    if (target.compressed) {
      setAttachments((prev) =>
        prev.map((a) =>
          a.id === id
            ? { ...a, file: a.originalFile, compressed: false }
            : a
        )
      );
      return;
    }
    setAttachments((prev) =>
      prev.map((a) => (a.id === id ? { ...a, compressing: true } : a))
    );
    void compressImageToFit(target.originalFile)
      .then((nextFile) => {
        setAttachments((prev) =>
          prev.map((a) =>
            a.id === id
              ? {
                  ...a,
                  file: nextFile,
                  compressed: nextFile.size < a.originalSize,
                  compressing: false,
                }
              : a
          )
        );
      })
      .catch(() => {
        setAttachments((prev) =>
          prev.map((a) => (a.id === id ? { ...a, compressing: false } : a))
        );
      });
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) {
      addFiles(event.target.files);
      event.target.value = "";
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      addFiles(files);
    }
  }

  function transformSlashCommand(raw: string): {
    handledLocally: boolean;
    content: string;
  } {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/")) {
      return { handledLocally: false, content: trimmed };
    }
    const [cmdToken, ...restParts] = trimmed.split(/\s+/);
    const cmd = cmdToken.slice(1).toLowerCase();
    const rest = restParts.join(" ").trim();

    switch (cmd) {
      case "clear":
        onDraftChange("");
        onCancelReply();
        setAttachments((prev) => {
          prev.forEach((a) => {
            if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
          });
          return [];
        });
        return { handledLocally: true, content: "" };
      case "reply":
        onDraftChange(rest);
        onReplyLatest();
        return { handledLocally: true, content: "" };
      case "shrug":
        return {
          handledLocally: false,
          content: rest ? `${rest} ¯\\_(ツ)_/¯` : "¯\\_(ツ)_/¯",
        };
      case "tableflip":
        return {
          handledLocally: false,
          content: rest ? `${rest} (╯°□°)╯︵ ┻━┻` : "(╯°□°)╯︵ ┻━┻",
        };
      case "unflip":
        return {
          handledLocally: false,
          content: rest ? `${rest} ┬─┬ノ( º _ ºノ)` : "┬─┬ノ( º _ ºノ)",
        };
      case "lenny":
        return {
          handledLocally: false,
          content: rest ? `${rest} ( ͡° ͜ʖ ͡°)` : "( ͡° ͜ʖ ͡°)",
        };
      case "me":
        return {
          handledLocally: false,
          content: rest ? `*${rest}*` : "",
        };
      default:
        return { handledLocally: false, content: trimmed };
    }
  }

  async function handleSubmit() {
    if (sending) return;
    const { handledLocally, content } = transformSlashCommand(draft);
    if (handledLocally) return;
    if (!content && attachments.length === 0) return;

    const previousDraft = draft;
    const currentAttachments = attachments;

    onDraftChange("");
    setSelection(null);
    setPopover(null);
    setFormatMenu(null);
    setAttachments([]);

    const encodedFiles: UploadFile[] = await Promise.all(
      currentAttachments.map(async (item) => ({
        filename:
          item.spoiler && !item.file.name.startsWith("SPOILER_")
            ? `SPOILER_${item.file.name}`
            : item.file.name,
        content_type: item.file.type || null,
        data_base64: await fileToBase64(item.file),
      }))
    );

    const ok = await onSend(
      cleanUrlsPluginOn ? cleanTrackingUrls(content) : content,
      encodedFiles
    );
    if (ok) {
      currentAttachments.forEach((a) => {
        if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      });
    } else {
      onDraftChange(previousDraft);
      setAttachments(currentAttachments);
    }
    textareaRef.current?.focus();
  }

  const handlePickGif = useCallback(
    (gif: GifResult) => {
      setPopover(null);
      void onSend(gif.send_url, []);
    },
    [onSend]
  );

  const handlePickSticker = useCallback(
    (sticker: GuildSticker) => {
      setPopover(null);
      void onSendSticker(sticker);
    },
    [onSendSticker]
  );

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (acItems.length > 0 && autocomplete) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setAcIndex((prev) => (prev + 1) % acItems.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setAcIndex((prev) => (prev - 1 + acItems.length) % acItems.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        applyAutocomplete(acIndex);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setCursorPos(0);
        return;
      }
    }

    if (event.key === "ArrowUp" && !draft.trim() && attachments.length === 0) {
      event.preventDefault();
      onEditLastMessage?.();
      return;
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSubmit();
    } else if (event.key === "Escape") {
      if (formatMenu) setFormatMenu(null);
      else if (popover) setPopover(null);
      else if (activeSlashCmd) setActiveSlashCmd(null);
      else if (replyingTo) onCancelReply();
    }
  }

  const canSend =
    !sending && (draft.trim().length > 0 || attachments.length > 0);

  return (
    <footer className="composer-wrap" ref={composerRef}>
      {sendError && (
        <div
          className="inline-alert inline-alert-error composer-alert"
          role="alert"
        >
          <span>{sendError}</span>
          <button
            type="button"
            className="discreet-link"
            onClick={onDismissError}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Inline grouped slash / emoji / @mention autocomplete palette */}
      {autocomplete &&
        (acItems.length > 0 ||
          (autocomplete.kind === "slash" &&
            (commandsLoading || Boolean(commandsError)))) && (
          <div className="ac-palette" role="listbox" aria-label="Suggestions">
            {autocomplete.kind === "slash" && commandsLoading && (
              <div className="ac-status-row">Loading server bot commands…</div>
            )}
            {autocomplete.kind === "slash" &&
              !commandsLoading &&
              commandsError && (
                <div className="ac-status-row ac-status-error">
                  Could not load bot commands: {commandsError}
                </div>
              )}
            {acItems.map((item, idx) => {
            const showGroup =
              idx === 0 || acItems[idx - 1].group !== item.group;
            return (
              <div key={item.key}>
                {showGroup && (
                  <div className="ac-header">{item.group.toUpperCase()}</div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === acIndex}
                  className={idx === acIndex ? "ac-row ac-row-active" : "ac-row"}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyAutocomplete(idx);
                  }}
                >
                  <span className="ac-left">
                    {item.iconUrl ? (
                      <img className="ac-icon" src={item.iconUrl} alt="" />
                    ) : item.emojiChar ? (
                      <span className="ac-emoji">{item.emojiChar}</span>
                    ) : item.colorDot ? (
                      <span
                        className="ac-role-dot"
                        style={{ backgroundColor: item.colorDot }}
                      />
                    ) : null}
                    <span className="ac-label">{item.label}</span>
                  </span>
                  <span className="ac-sub">{item.sub}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Active Guild/DM Slash Command Runner Bar */}
      {activeSlashCmd && (
        <form
          className="slash-runner-bar"
          onSubmit={(e) => void handleRunSlashCommand(e)}
        >
          <div className="slash-runner-top">
            <span className="slash-runner-pill">
              /{activeSlashCmd.display_name || activeSlashCmd.name}
            </span>
            <span className="slash-runner-app">
              {activeSlashCmd.application_name}
            </span>
            <span className="slash-runner-desc">
              {activeSlashCmd.description}
            </span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setActiveSlashCmd(null)}
              disabled={slashRunning}
              aria-label="Cancel slash command"
            >
              ×
            </button>
          </div>

          {activeSlashCmd.options.length > 0 && (
            <div className="slash-runner-options">
              {activeSlashCmd.options.map((opt, idx) => {
                const val = slashOptionValues[opt.name] ?? "";
                const onValChange = (next: string) =>
                  setSlashOptionValues((prev) => ({
                    ...prev,
                    [opt.name]: next,
                  }));

                const hint =
                  opt.description ||
                  (opt.kind === 6
                    ? "User ID or @mention"
                    : opt.kind === 7
                      ? "Channel ID or #channel"
                      : opt.kind === 8
                        ? "Role ID or @role"
                        : opt.name);

                return (
                  <label key={opt.name} className="slash-opt-field">
                    <span className="slash-opt-name">
                      {opt.name}
                      {opt.required && <span className="req-star">*</span>}
                    </span>
                    {opt.choices && opt.choices.length > 0 ? (
                      <select
                        className="text-input slash-opt-input"
                        value={val}
                        onChange={(e) => onValChange(e.target.value)}
                        autoFocus={idx === 0}
                        disabled={slashRunning}
                      >
                        <option value="">
                          {opt.required ? "Select an option…" : "(optional)"}
                        </option>
                        {opt.choices.map((ch) => (
                          <option key={ch.value} value={ch.value}>
                            {ch.name}
                          </option>
                        ))}
                      </select>
                    ) : opt.kind === 5 ? (
                      <select
                        className="text-input slash-opt-input"
                        value={val}
                        onChange={(e) => onValChange(e.target.value)}
                        autoFocus={idx === 0}
                        disabled={slashRunning}
                      >
                        <option value="">
                          {opt.required ? "True / False…" : "(optional)"}
                        </option>
                        <option value="true">True</option>
                        <option value="false">False</option>
                      </select>
                    ) : (
                      <input
                        type={opt.kind === 4 || opt.kind === 10 ? "number" : "text"}
                        step={opt.kind === 10 ? "any" : undefined}
                        className="text-input slash-opt-input"
                        value={val}
                        onChange={(e) => onValChange(e.target.value)}
                        placeholder={hint}
                        autoFocus={idx === 0}
                        disabled={slashRunning}
                      />
                    )}
                  </label>
                );
              })}
            </div>
          )}

          {slashError && (
            <div className="inline-alert inline-alert-error">{slashError}</div>
          )}

          <div className="slash-runner-actions">
            <button
              type="button"
              className="discreet-link"
              onClick={() => setActiveSlashCmd(null)}
              disabled={slashRunning}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-cta btn-cta-xs"
              disabled={slashRunning}
            >
              {slashRunning
                ? "Running…"
                : `Run /${activeSlashCmd.display_name || activeSlashCmd.name}`}
            </button>
          </div>
        </form>
      )}

      {/* Floating selection formatting strip */}
      {selection && !popover && !formatMenu && (
        <div className="format-strip" role="toolbar" aria-label="Text formatting">
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "bold");
            }}
            title="Bold"
          >
            <strong>B</strong>
          </button>
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "italic");
            }}
            title="Italic"
          >
            <em>I</em>
          </button>
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "underline");
            }}
            title="Underline"
          >
            <u>U</u>
          </button>
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "strikethrough");
            }}
            title="Strikethrough"
          >
            <s>S</s>
          </button>
          <button
            type="button"
            className="format-btn format-btn-mono"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "inline_code");
            }}
            title="Inline code"
          >
            {"</>"}
          </button>
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "spoiler");
            }}
            title="Spoiler"
          >
            Spoiler
          </button>
          <button
            type="button"
            className="format-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(selection.start, selection.end, "quote");
            }}
            title="Quote"
          >
            Quote
          </button>
        </div>
      )}

      {popover === "emoji" && (
        <EmojiPickerPopover
          customEmojis={customEmojis}
          currentGuildId={guildId}
          linkExternal={linkExternalEmojis}
          onToggleLinkExternal={handleToggleLinkExternal}
          onSelectUnicode={insertAtCursor}
          onSelectCustom={handleSelectCustomEmoji}
        />
      )}

      {popover === "gif" && (
        <GifPickerPopover
          favoriteGifs={favoriteGifs}
          favLoading={favGifsLoading}
          favError={favGifsError}
          onRefreshFavorites={onRefreshFavoriteGifs}
          onToggleFavorite={onToggleFavoriteGif}
          onPickGif={handlePickGif}
        />
      )}

      {popover === "sticker" && (
        <StickerPickerPopover
          guildStickers={guildStickers}
          currentGuildId={guildId}
          onPickSticker={handlePickSticker}
        />
      )}

      {/* Visual Formatting Mode indicator & live rendered preview */}
      {effectiveFormatMode && (
        <div className="format-mode-panel">
          <div className="format-mode-bar">
            <span className="format-mode-badge">Format Mode</span>
            <span className="format-mode-hint">
              Select text and right-click to style — no Markdown needed
            </span>
          </div>
          {draft.trim().length > 0 && (
            <div className="format-live-preview" aria-label="Formatted preview">
              <span className="format-preview-tag">Preview</span>
              <div className="format-preview-body">
                {renderMessageContent(draft, renderCtx)}
              </div>
            </div>
          )}
        </div>
      )}

      {replyingTo && (
        <div className="replying-bar">
          <span className="replying-label">
            Replying to <strong>{displayNameOf(replyingTo.author)}</strong>
            {replyingTo.content ? `: ${replyingTo.content.slice(0, 72)}` : ""}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancelReply}
            aria-label="Cancel reply"
          >
            ×
          </button>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="attachment-tray">
          {attachments.map((item) => {
            const isCompressibleImage =
              item.originalFile.type.startsWith("image/") &&
              item.originalFile.type !== "image/gif";
            const oversized = item.file.size > DISCORD_IMAGE_LIMIT_BYTES;
            return (
              <div className="attachment-chip" key={item.id}>
                {item.previewUrl ? (
                  <img
                    className={
                      item.spoiler
                        ? "attachment-chip-thumb attachment-chip-spoiler"
                        : "attachment-chip-thumb"
                    }
                    src={item.previewUrl}
                    alt={item.file.name}
                  />
                ) : (
                  <span className="attachment-chip-icon" aria-hidden="true">
                    <IconFile size={17} />
                  </span>
                )}
                <span className="attachment-chip-meta">
                  <span className="attachment-chip-name">{item.file.name}</span>
                  <span className="attachment-chip-size">
                    {item.compressing
                      ? "Compressing…"
                      : item.compressed
                        ? `${formatFileSize(item.originalSize)} → ${formatFileSize(
                            item.file.size
                          )}`
                        : formatFileSize(item.file.size)}
                    {oversized && !item.compressing ? " · >10MB" : ""}
                  </span>
                </span>
                {isCompressibleImage &&
                  (item.originalSize > DISCORD_IMAGE_LIMIT_BYTES ||
                    item.compressed) && (
                    <button
                      type="button"
                      className={
                        item.compressed
                          ? "att-chip-tag att-chip-tag-on"
                          : "att-chip-tag"
                      }
                      onClick={() => toggleAttachmentCompress(item.id)}
                      disabled={item.compressing}
                      title={
                        item.compressed
                          ? "Restore original file"
                          : "Compress to fit under 10 MB"
                      }
                    >
                      {item.compressed ? "Compressed" : "Compress"}
                    </button>
                  )}
                <button
                  type="button"
                  className={
                    item.spoiler
                      ? "att-chip-tag att-chip-tag-on"
                      : "att-chip-tag"
                  }
                  onClick={() => toggleAttachmentSpoiler(item.id)}
                  title="Mark attachment as Spoiler"
                >
                  Spoiler
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => removeAttachment(item.id)}
                  aria-label={`Remove ${item.file.name}`}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={handleFileChange}
      />

      {recordingVoice && onSendVoiceMessage ? (
        <VoiceRecorderBar
          sending={sending}
          onCancel={() => setRecordingVoice(false)}
          onSendVoice={async (b64, dur, wf) => {
            await onSendVoiceMessage(b64, dur, wf);
            setRecordingVoice(false);
          }}
        />
      ) : (
      <div
        data-edit-zone="composer"
        className={
          effectiveFormatMode ? "composer-box composer-box-format" : "composer-box"
        }
      >
        {settings.declutter.showAttachButton && (
          <button
            type="button"
            data-edit-item="composer:attach"
            className="composer-icon-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            title="Attach files"
            aria-label="Attach files"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 5v14M5 12h14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        )}

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          spellCheck={settings.advanced.spellcheck}
          value={draft}
          onChange={(e) => {
            const val = e.target.value;
            onDraftChange(val);
            maybeBroadcastTyping(val);
            if (
              val.startsWith("/") ||
              val.includes("@") ||
              val.includes(":") ||
              val.includes("#")
            ) {
              setCursorPos(e.target.selectionStart ?? val.length);
            }
            if (selection !== null) setSelection(null);
            if (formatMenu) setFormatMenu(null);
          }}
          onSelect={syncSelection}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onContextMenu={handleTextareaContextMenu}
          placeholder={
            effectiveFormatMode
              ? `${placeholder} (Select text & right-click to format)`
              : placeholder
          }
          disabled={sending}
        />

        <div className="composer-right-actions">
          {settings.layout.composerOrder.map((actionKey: ComposerActionKey) => {
            if (actionKey === "gif") {
              if (!settings.declutter.showGifButton) return null;
              return (
                <button
                  key="gif"
                  type="button"
                  data-edit-item="composer:gif"
                  className={
                    popover === "gif"
                      ? "composer-icon-btn composer-icon-active"
                      : "composer-icon-btn"
                  }
                  onClick={() => setPopover((p) => (p === "gif" ? null : "gif"))}
                  disabled={sending}
                  title="Send a GIF"
                  aria-label="GIF picker"
                >
                  <span className="gif-label">GIF</span>
                </button>
              );
            }

            if (actionKey === "sticker") {
              if (!settings.declutter.showStickerButton) return null;
              return (
                <button
                  key="sticker"
                  type="button"
                  data-edit-item="composer:sticker"
                  className={
                    popover === "sticker"
                      ? "composer-icon-btn composer-icon-active"
                      : "composer-icon-btn"
                  }
                  onClick={() =>
                    setPopover((p) => (p === "sticker" ? null : "sticker"))
                  }
                  disabled={sending}
                  title="Send a Sticker"
                  aria-label="Sticker picker"
                >
                  <IconSticker size={17} />
                </button>
              );
            }

            if (actionKey === "emoji") {
              if (!settings.declutter.showEmojiButton) return null;
              return (
                <button
                  key="emoji"
                  type="button"
                  data-edit-item="composer:emoji"
                  className={
                    popover === "emoji"
                      ? "composer-icon-btn composer-icon-active"
                      : "composer-icon-btn"
                  }
                  onClick={() =>
                    setPopover((p) => (p === "emoji" ? null : "emoji"))
                  }
                  disabled={sending}
                  title="Insert emoji"
                  aria-label="Emoji picker"
                >
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none">
                    <circle
                      cx="12"
                      cy="12"
                      r="9"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    />
                    <path
                      d="M8.5 14.2c.9 1.3 2.1 2 3.5 2s2.6-.7 3.5-2"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                    />
                    <circle cx="9" cy="10" r="1.1" fill="currentColor" />
                    <circle cx="15" cy="10" r="1.1" fill="currentColor" />
                  </svg>
                </button>
              );
            }

            if (actionKey === "voice") {
              if (!settings.declutter.showVoiceButton || !onSendVoiceMessage) {
                return null;
              }
              return (
                <button
                  key="voice"
                  type="button"
                  data-edit-item="composer:voice"
                  className="composer-icon-btn"
                  onClick={() => {
                    setPopover(null);
                    setRecordingVoice(true);
                  }}
                  disabled={sending}
                  title="Record & Send Voice Message"
                  aria-label="Record voice message"
                >
                  <IconMic size={16} />
                </button>
              );
            }

            if (actionKey === "silent") {
              if (!silentPluginOn || !settings.declutter.showSilentTypingButton) {
                return null;
              }
              return (
                <button
                  key="silent"
                  type="button"
                  data-edit-item="composer:silent"
                  className={
                    effectiveSilentTyping
                      ? "composer-silent-btn composer-silent-active"
                      : "composer-silent-btn"
                  }
                  onClick={handleToggleSilentTyping}
                  disabled={sending}
                  aria-pressed={effectiveSilentTyping}
                  title={
                    effectiveSilentTyping
                      ? "Silent Typing ON — others cannot see when you type (click to allow)"
                      : "Typing Indicator ON — click to hide when you type"
                  }
                  aria-label={
                    effectiveSilentTyping
                      ? "Silent Typing enabled"
                      : "Enable Silent Typing"
                  }
                >
                  {effectiveSilentTyping ? (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                      <circle cx="7" cy="12" r="1.5" fill="currentColor" opacity="0.45" />
                      <circle cx="12" cy="12" r="1.5" fill="currentColor" opacity="0.45" />
                      <circle cx="17" cy="12" r="1.5" fill="currentColor" opacity="0.45" />
                      <path
                        d="M4 4l16 16"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : (
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
                      <circle cx="7" cy="12" r="1.6" fill="currentColor" />
                      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
                      <circle cx="17" cy="12" r="1.6" fill="currentColor" />
                    </svg>
                  )}
                </button>
              );
            }

            if (actionKey === "format") {
              if (!formatPluginOn || !settings.declutter.showFormatModeButton) {
                return null;
              }
              return (
                <button
                  key="format"
                  type="button"
                  data-edit-item="composer:format"
                  className={
                    effectiveFormatMode
                      ? "composer-format-btn composer-format-active"
                      : "composer-format-btn"
                  }
                  onClick={() => {
                    setFormatMode((prev) => !prev);
                    setFormatMenu(null);
                    textareaRef.current?.focus();
                  }}
                  disabled={sending}
                  aria-pressed={effectiveFormatMode}
                  title={
                    effectiveFormatMode
                      ? "Exit Format Mode"
                      : "Format Mode (select text & right-click to style)"
                  }
                  aria-label="Toggle Format Mode"
                >
                  Aa
                </button>
              );
            }

            if (actionKey === "send") {
              if (!settings.declutter.showSendButton) return null;
              return (
                <button
                  key="send"
                  type="button"
                  data-edit-item="composer:send"
                  className={
                    canSend
                      ? "composer-send-btn composer-send-ready"
                      : "composer-send-btn"
                  }
                  onClick={() => void handleSubmit()}
                  disabled={!canSend}
                  title="Send message"
                  aria-label="Send message"
                >
                  {sending ? (
                    <span className="spinner spinner-dark" aria-hidden="true" />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M12 19V5m0 0-5.5 5.5M12 5l5.5 5.5"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              );
            }

            return null;
          })}
        </div>
      </div>
      )}

      {/* Native-style Format Mode right-click context menu */}
      {formatMenu && (
        <div
          ref={formatMenuRef}
          className="format-context-menu"
          style={{ left: formatMenu.x, top: formatMenu.y }}
          role="menu"
          aria-label="Format selected text"
        >
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "bold");
            }}
          >
            <span className="format-ctx-glyph">
              <strong>B</strong>
            </span>
            <span className="format-ctx-label">Bold</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "italic");
            }}
          >
            <span className="format-ctx-glyph">
              <em>I</em>
            </span>
            <span className="format-ctx-label">Italic</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "underline");
            }}
          >
            <span className="format-ctx-glyph">
              <u>U</u>
            </span>
            <span className="format-ctx-label">Underline</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "strikethrough");
            }}
          >
            <span className="format-ctx-glyph">
              <s>S</s>
            </span>
            <span className="format-ctx-label">Strikethrough</span>
          </button>

          <div className="format-ctx-divider" />

          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "inline_code");
            }}
          >
            <span className="format-ctx-glyph format-btn-mono">{"`c`"}</span>
            <span className="format-ctx-label">Inline Code</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "code_block");
            }}
          >
            <span className="format-ctx-glyph format-btn-mono">{"{ }"}</span>
            <span className="format-ctx-label">Code Block</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "spoiler");
            }}
          >
            <span className="format-ctx-glyph">||</span>
            <span className="format-ctx-label">Spoiler</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="format-ctx-item"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "quote");
            }}
          >
            <span className="format-ctx-glyph">“</span>
            <span className="format-ctx-label">Quote</span>
          </button>

          <div className="format-ctx-divider" />

          <button
            type="button"
            role="menuitem"
            className="format-ctx-item format-ctx-clear"
            onMouseDown={(e) => {
              e.preventDefault();
              executeFormat(formatMenu.start, formatMenu.end, "clear");
            }}
          >
            <span className="format-ctx-glyph">✕</span>
            <span className="format-ctx-label">Clear Formatting</span>
          </button>
        </div>
      )}
    </footer>
  );
});
