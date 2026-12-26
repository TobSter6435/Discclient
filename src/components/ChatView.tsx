import {
  DragEvent as ReactDragEvent,
  Fragment,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { AnimationItem } from "lottie-web";
import {
  Attachment,
  BookmarkEntry,
  ChannelSummary,
  CustomEmoji,
  DiscordUser,
  EditRevision,
  GifResult,
  GuildRole,
  GuildSticker,
  Message,
  MessageEmbed,
  MessageReaction,
  OpenGraphMeta,
  ProfileOverridesMap,
  UploadFile,
  UserSummary,
  clickMessageComponent,
  deleteMessage,
  displayNameOf,
  downloadMediaFile,
  editMessage,
  enqueueOfflineAction,
  fetchOpengraphPreview,
  formatError,
  getCachedMessages,
  getMessages,
  getMessagesAround,
  getStickerLottie,
  handleOf,
  searchLocalMessages,
  searchMessages,
  sendMessage,
  sendMessageWithFiles,
  sendSticker,
  sendVoiceMessage,
  toggleReaction,
  translateMessageText,
} from "../lib/api";
import {
  IconArrowDown,
  IconArrowUp,
  IconBookmark,
  IconCheck,
  IconClose,
  IconDownload,
  IconExternalLink,
  IconFile,
  IconHash,
  IconInbox,
  IconLock,
  IconPlay,
  IconSearch,
  IconSplit,
  IconStar,
  IconUsers,
} from "./Icons";
import {
  ClientSettings,
  isPluginOn,
  resolveEffectiveUser,
} from "../lib/settings";
import { formatExactTimestamp } from "../plugins/registry";
import { LightboxImage, MediaLightbox } from "./MediaLightbox";
import { MessageComposer } from "./MessageComposer";

export interface RenderLookupContext {
  userLookup: Map<string, string>;
  roleLookup?: Map<string, GuildRole>;
  channelLookup?: Map<string, string>;
  showRoleColors?: boolean;
  revealSpoilersOnHover?: boolean;
}

interface ChatViewProps {
  channelId: string;
  guildId: string | null;
  settings: ClientSettings;
  profileOverrides: ProfileOverridesMap;
  deletedMessageIds?: Record<string, boolean>;
  editedMessageHistory?: Record<string, EditRevision[]>;
  isOffline?: boolean;
  isSplitPane?: boolean;
  title: string;
  subtitle?: string | null;
  avatarUrl?: string | null;
  dmPeer?: UserSummary | null;
  isGroupDm?: boolean;
  isChannelHash: boolean;
  isLocked?: boolean;
  gatewayConnected?: boolean;
  ignoredUserIds?: Set<string>;
  typingNames?: string[];
  currentUser: DiscordUser;
  messages: Message[];
  hasCachedChannel: boolean;
  draft: string;
  customEmojis: CustomEmoji[];
  guildStickers: GuildSticker[];
  knownUsers: UserSummary[];
  guildRoles: GuildRole[];
  guildChannels: ChannelSummary[];
  favoriteGifs: GifResult[] | null;
  favGifsLoading: boolean;
  favGifsError: string | null;
  onRefreshFavoriteGifs: () => void;
  onToggleFavoriteGif: (gif: GifResult, nextFav: boolean) => void;
  onDraftChange: (channelId: string, value: string) => void;
  onSetMessages: (channelId: string, messages: Message[]) => void;
  onPrependMessages: (channelId: string, older: Message[]) => void;
  onUpsertMessage: (message: Message) => void;
  onReplaceOptimistic: (tempId: string, confirmed: Message) => void;
  onRemoveMessage: (channelId: string, messageId: string) => void;
  onOpenUserProfile: (user: UserSummary, guildId: string | null) => void;
  onOpenUserMenu: (
    e: ReactMouseEvent,
    user: UserSummary,
    guildId: string | null,
    canMention: boolean
  ) => void;
  onCustomizeUserLocally?: (user: UserSummary) => void;
  onBookmarkMessage?: (entry: BookmarkEntry) => void;
  onOpenBookmarks?: () => void;
  onOpenInbox?: () => void;
  onToggleSplitView?: () => void;
  onCloseSplitPane?: () => void;
  onRetryQueuedAction?: (actionId: number) => void;
  onCancelQueuedAction?: (actionId: number, channelId: string, tempId: string) => void;
  onOfflineActionQueued?: () => void;
  onDismissDeletedMessage?: (channelId: string, messageId: string) => void;
  onNotify?: (msg: string) => void;
  translatedText?: string | null;
  onDismissTranslation?: (messageId: string) => void;
  isBulkSelected?: boolean;
  onToggleBulkSelect?: (messageId: string) => void;
}

const GROUP_WINDOW_MS = 7 * 60 * 1000;
const FRESH_SYNC_WINDOW_MS = 15_000;
const VIRTUALIZE_THRESHOLD = 160;
const EST_ROW_HEIGHT = 58;
const channelLastSyncedAt = new Map<string, number>();
const channelScrollPositions = new Map<
  string,
  { scrollTop: number; atBottom: boolean }
>();
const channelReplyTargets = new Map<string, Message>();
const opengraphMemoryCache = new Map<string, OpenGraphMeta | null>();
const lottieJsonCache = new Map<string, Record<string, unknown>>();

/**
 * Renders any Discord sticker reliably:
 * - formatType 1 (PNG), 2 (APNG), 4 (GIF): <img> with automatic CDN fallback chain.
 * - formatType 3 (Lottie JSON): viewport-lazy SVG animation via lottie-web + Rust proxy.
 */
export const StickerVisual = memo(function StickerVisual({
  id,
  name,
  formatType,
  url,
  size = 148,
  hoverOnly = false,
}: {
  id: string;
  name: string;
  formatType: number;
  url: string;
  size?: number;
  hoverOnly?: boolean;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<AnimationItem | null>(null);
  const [inView, setInView] = useState(false);
  const [lottieFailed, setLottieFailed] = useState(false);
  const [imgAttempt, setImgAttempt] = useState(0);

  const imgCandidates = useMemo(() => {
    if (formatType === 4) {
      return [
        url,
        `https://cdn.discordapp.com/stickers/${id}.gif`,
        `https://media.discordapp.net/stickers/${id}.png?size=160`,
      ];
    }
    return [
      url,
      `https://cdn.discordapp.com/stickers/${id}.png`,
      `https://media.discordapp.net/stickers/${id}.png?size=160&passthrough=true`,
    ];
  }, [id, formatType, url]);

  useEffect(() => {
    setImgAttempt(0);
    setLottieFailed(false);
  }, [id]);

  useEffect(() => {
    if (formatType !== 3) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
          }
        }
      },
      { rootMargin: "120px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [formatType]);

  useEffect(() => {
    if (formatType !== 3 || !inView || !hostRef.current) return;
    let cancelled = false;

    async function mountLottie() {
      try {
        const [raw, lottieMod] = await Promise.all([
          lottieJsonCache.has(id)
            ? Promise.resolve<string | null>(null)
            : getStickerLottie(id),
          import("lottie-web/build/player/lottie_light"),
        ]);
        if (cancelled || !hostRef.current) return;
        let data = lottieJsonCache.get(id);
        if (!data && raw) {
          data = JSON.parse(raw) as Record<string, unknown>;
          lottieJsonCache.set(id, data);
        }
        if (!data) {
          setLottieFailed(true);
          return;
        }
        const player = lottieMod.default ?? lottieMod;
        animRef.current?.destroy();
        animRef.current = player.loadAnimation({
          container: hostRef.current,
          renderer: "svg",
          loop: true,
          autoplay: !hoverOnly,
          animationData: data,
        });
      } catch {
        if (!cancelled) setLottieFailed(true);
      }
    }

    void mountLottie();
    return () => {
      cancelled = true;
      animRef.current?.destroy();
      animRef.current = null;
    };
  }, [formatType, id, inView, hoverOnly]);

  if (formatType === 3) {
    if (lottieFailed) {
      return (
        <span className="sticker-fallback-card" style={{ width: size, height: size }}>
          <span>{name}</span>
        </span>
      );
    }
    return (
      <div
        ref={hostRef}
        className="sticker-lottie-host"
        style={{ width: size, height: size }}
        title={name}
        onMouseEnter={hoverOnly ? () => animRef.current?.play() : undefined}
        onMouseLeave={
          hoverOnly ? () => animRef.current?.goToAndStop(0, true) : undefined
        }
      />
    );
  }

  const src = imgCandidates[Math.min(imgAttempt, imgCandidates.length - 1)];
  if (imgAttempt >= imgCandidates.length) {
    return (
      <span className="sticker-fallback-card" style={{ width: size, height: size }}>
        <span>{name}</span>
      </span>
    );
  }

  return (
    <img
      className="msg-sticker-img"
      style={{ width: size, height: size }}
      src={src}
      alt={name}
      title={name}
      loading="lazy"
      decoding="async"
      onError={() => setImgAttempt((n) => n + 1)}
    />
  );
});

interface ResolvedClip {
  provider: string;
  mode: "video" | "iframe";
  src: string;
  originalUrl: string;
  isVertical: boolean;
}

function isDirectVideoStreamUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (/\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(lower)) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host.includes("cdn.medal.tv") ||
      host.includes("video.twimg.com") ||
      host.includes("v.redd.it") ||
      host.includes("cdn.discordapp.com") ||
      host.includes("media.discordapp.net")
    );
  } catch {
    return false;
  }
}

function resolveClipEmbed(embed: MessageEmbed): ResolvedClip | null {
  const pageUrl = embed.url ?? "";
  const videoUrl = embed.video?.proxy_url || embed.video?.url || "";
  const rawVideoUrl = embed.video?.url || "";
  const provider = embed.provider_name || "";
  const combined = `${pageUrl} ${rawVideoUrl}`;

  // 1. Direct playable MP4/WebM stream from Discord proxy or CDN (Medal CDN, Twitter/X, Reddit, etc.)
  if (videoUrl && isDirectVideoStreamUrl(videoUrl)) {
    const isVert =
      Boolean(embed.video?.height && embed.video?.width && embed.video.height > embed.video.width) ||
      /tiktok\.com/i.test(combined);
    return {
      provider: provider || (/medal\.tv/i.test(combined) ? "Medal.tv" : "Video"),
      mode: "video",
      src: videoUrl,
      originalUrl: pageUrl || videoUrl,
      isVertical: isVert,
    };
  }

  // 2. Medal.tv clip pages -> official Medal embed player
  const medalMatch =
    combined.match(/medal\.tv\/(?:games\/[^/\s]+\/)?clips\/([a-zA-Z0-9_-]+)/i) ||
    combined.match(/medal\.tv\/clip\/([a-zA-Z0-9_-]+)/i);
  if (medalMatch) {
    return {
      provider: provider || "Medal.tv",
      mode: "iframe",
      src: `https://medal.tv/clip/${medalMatch[1]}`,
      originalUrl: pageUrl || `https://medal.tv/clip/${medalMatch[1]}`,
      isVertical: false,
    };
  }

  // 3. TikTok video -> official TikTok v2 embed player
  const tiktokMatch =
    combined.match(/tiktok\.com\/@[^/\s]+\/video\/(\d+)/i) ||
    combined.match(/tiktok\.com\/embed\/v2\/(\d+)/i);
  if (tiktokMatch) {
    return {
      provider: provider || "TikTok",
      mode: "iframe",
      src: `https://www.tiktok.com/embed/v2/${tiktokMatch[1]}`,
      originalUrl: pageUrl || `https://www.tiktok.com/video/${tiktokMatch[1]}`,
      isVertical: true,
    };
  }

  // 4. YouTube / Shorts / youtu.be -> YouTube embed
  const ytMatch =
    combined.match(/youtube\.com\/watch\?[^#\s]*v=([a-zA-Z0-9_-]{11})/i) ||
    combined.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/i) ||
    combined.match(/youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/i) ||
    combined.match(/youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/i);
  if (ytMatch) {
    const isShort = /youtube\.com\/shorts\//i.test(combined);
    return {
      provider: provider || "YouTube",
      mode: "iframe",
      src: `https://www.youtube.com/embed/${ytMatch[1]}?autoplay=1`,
      originalUrl: pageUrl || `https://youtu.be/${ytMatch[1]}`,
      isVertical: isShort,
    };
  }

  // 5. Streamable -> Streamable embed
  const streamableMatch = combined.match(/streamable\.com\/(?:e\/)?([a-zA-Z0-9]+)/i);
  if (streamableMatch) {
    return {
      provider: provider || "Streamable",
      mode: "iframe",
      src: `https://streamable.com/e/${streamableMatch[1]}?autoplay=1`,
      originalUrl: pageUrl || `https://streamable.com/${streamableMatch[1]}`,
      isVertical: false,
    };
  }

  // 6. Generic Discord video embed (Twitch, Kick, Vimeo, etc.) -> iframe player
  if (rawVideoUrl && /^https?:\/\//i.test(rawVideoUrl)) {
    const isVert = Boolean(
      embed.video?.height &&
        embed.video?.width &&
        embed.video.height > embed.video.width
    );
    return {
      provider: provider || "Clip",
      mode: "iframe",
      src: rawVideoUrl,
      originalUrl: pageUrl || rawVideoUrl,
      isVertical: isVert,
    };
  }

  return null;
}

/**
 * Click-to-play preview card for clips & video embeds (Medal.tv, TikTok, YouTube, Streamable, etc.).
 * Keeps chat scrolling fast with a crisp poster thumbnail + Play button, then mounts native <video>
 * or sandboxed inline <iframe> when clicked, with an always-available "Open" link.
 */
function ClipEmbedPlayer({
  clip,
  poster,
}: {
  clip: ResolvedClip;
  poster: string | null;
}) {
  const [playing, setPlaying] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);

  const aspectClass = clip.isVertical
    ? "clip-player-box clip-player-vertical"
    : "clip-player-box";

  if (playing) {
    return (
      <div className={aspectClass}>
        {clip.mode === "video" && !videoFailed ? (
          <video
            className="clip-native-video"
            src={clip.src}
            poster={poster ?? undefined}
            controls
            autoPlay
            playsInline
            onError={() => setVideoFailed(true)}
          />
        ) : (
          <iframe
            className="clip-iframe"
            src={clip.src}
            title={`${clip.provider} clip`}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        )}
        <div className="clip-playing-bar">
          <span className="clip-provider-tag">{clip.provider}</span>
          <a
            className="clip-open-link"
            href={clip.originalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>Open original</span>
            <IconExternalLink size={12} />
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className={aspectClass}>
      <button
        type="button"
        className="clip-preview-btn"
        onClick={() => setPlaying(true)}
        aria-label={`Play ${clip.provider} clip`}
      >
        {poster ? (
          <img
            className="clip-poster-img"
            src={poster}
            alt=""
            loading="lazy"
          />
        ) : (
          <div className="clip-poster-fallback">
            <span className="clip-provider-large">{clip.provider}</span>
          </div>
        )}
        <span className="clip-scrim" aria-hidden="true" />
        <span className="clip-play-circle" aria-hidden="true">
          <IconPlay size={22} />
        </span>
        <span className="clip-provider-pill">{clip.provider}</span>
      </button>
      <a
        className="clip-corner-open"
        href={clip.originalUrl}
        target="_blank"
        rel="noopener noreferrer"
        title="Open in browser"
        onClick={(e) => e.stopPropagation()}
      >
        <IconExternalLink size={13} />
      </a>
    </div>
  );
}

function formatTimestamp(
  iso: string,
  use24Hour = false,
  exact = false
): string {
  if (exact) return formatExactTimestamp(iso);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const time = date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24Hour,
  });
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return time;

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return `Yesterday ${time}`;

  const day = date.toLocaleDateString([], { month: "short", day: "numeric" });
  return `${day}, ${time}`;
}

function formatShortTime(iso: string, use24Hour = false): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: !use24Hour,
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const total = Math.floor(secs);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function roleColorHex(color: number | null | undefined): string | null {
  if (!color || color === 0) return null;
  return `#${color.toString(16).padStart(6, "0")}`;
}

function shouldGroupWithPrevious(
  prev: Message | undefined,
  curr: Message
): boolean {
  if (!prev) return false;
  if (curr.referenced_message) return false;
  if (prev.author.id !== curr.author.id) return false;
  const prevMs = Date.parse(prev.timestamp);
  const currMs = Date.parse(curr.timestamp);
  if (Number.isNaN(prevMs) || Number.isNaN(currMs)) return false;
  return currMs - prevMs <= GROUP_WINDOW_MS;
}

function isVoiceAttachment(msg: Message, att: Attachment): boolean {
  return (
    Boolean(att.waveform) ||
    typeof att.duration_secs === "number" ||
    (((msg.flags ?? 0) & 8192) !== 0 &&
      (att.content_type?.startsWith("audio/") ||
        /\.(ogg|opus|mp3|wav|m4a)$/i.test(att.filename)))
  );
}

function isImageAttachment(att: Attachment): boolean {
  return (
    (att.content_type?.startsWith("image/") ?? false) ||
    /\.(png|jpe?g|gif|webp|avif)$/i.test(att.filename)
  );
}

function isVideoAttachment(att: Attachment): boolean {
  return (
    (att.content_type?.startsWith("video/") ?? false) ||
    /\.(mp4|webm|mov|m4v)$/i.test(att.filename)
  );
}

function isDirectMediaUrl(url: string): "gif" | "video" | null {
  try {
    const u = new URL(url);
    const p = u.pathname.toLowerCase();
    if (p.endsWith(".mp4") || p.endsWith(".webm") || p.endsWith(".gifv")) {
      return "video";
    }
    if (p.endsWith(".gif")) {
      return "gif";
    }
    return null;
  } catch {
    return null;
  }
}

function SpoilerSpan({
  text,
  revealOnHover = false,
}: {
  text: string;
  revealOnHover?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      className={
        revealed
          ? "msg-spoiler msg-spoiler-open"
          : revealOnHover
            ? "msg-spoiler msg-spoiler-hover"
            : "msg-spoiler"
      }
      onClick={() => setRevealed(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setRevealed(true);
        }
      }}
    >
      {text}
    </span>
  );
}

/** Lightweight, zero-dependency syntax tokenizer for fenced code blocks. */
function highlightCodeLine(code: string): ReactNode[] {
  const tokenRe =
    /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|switch|case|break|continue|async|await|import|export|from|type|interface|class|extends|new|try|catch|finally|throw|fn|pub|struct|enum|impl|match|use|mod|mut|ref|where|def|elif|pass|None|True|False|true|false|null|undefined|Some|Ok|Err)\b|\b\d+(?:\.\d+)?\b)/g;
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = tokenRe.exec(code)) !== null) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const tok = m[0];
    let cls = "tok-kw";
    if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("#")) {
      cls = "tok-comment";
    } else if (
      tok.startsWith('"') ||
      tok.startsWith("'") ||
      tok.startsWith("`")
    ) {
      cls = "tok-str";
    } else if (/^\d/.test(tok)) {
      cls = "tok-num";
    }
    out.push(
      <span className={cls} key={k++}>
        {tok}
      </span>
    );
    last = tokenRe.lastIndex;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  }

  return (
    <div className="code-block-wrap">
      <div className="code-block-bar">
        <span className="code-block-lang">{lang || "text"}</span>
        <button
          type="button"
          className={
            copied ? "code-copy-btn code-copy-btn-done" : "code-copy-btn"
          }
          onClick={handleCopy}
        >
          {copied ? (
            <>
              <IconCheck size={11} />
              <span>Copied</span>
            </>
          ) : (
            <span>Copy</span>
          )}
        </button>
      </div>
      <pre className="code-block">
        <code>{highlightCodeLine(code)}</code>
      </pre>
    </div>
  );
}

/** Lazy viewport-aware OpenGraph fallback card when Discord provides no embed for a URL. */
const OpenGraphLinkCard = memo(function OpenGraphLinkCard({
  url,
}: {
  url: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [meta, setMeta] = useState<OpenGraphMeta | null>(() =>
    opengraphMemoryCache.has(url) ? opengraphMemoryCache.get(url) ?? null : null
  );
  const [fetched, setFetched] = useState(() => opengraphMemoryCache.has(url));

  useEffect(() => {
    if (fetched) return;
    const el = hostRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let cancelled = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        obs.disconnect();
        void fetchOpengraphPreview(url)
          .then((res) => {
            if (cancelled) return;
            const useful =
              res.title || res.description || res.image ? res : null;
            opengraphMemoryCache.set(url, useful);
            setMeta(useful);
            setFetched(true);
          })
          .catch(() => {
            if (!cancelled) {
              opengraphMemoryCache.set(url, null);
              setFetched(true);
            }
          });
      },
      { rootMargin: "120px" }
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [fetched, url]);

  if (!fetched) {
    return <div ref={hostRef} className="og-probe" aria-hidden="true" />;
  }
  if (!meta) return null;

  return (
    <a
      className="og-card"
      href={meta.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      <div className="og-card-body">
        {meta.site_name && (
          <span className="og-card-site">{meta.site_name}</span>
        )}
        {meta.title && <strong className="og-card-title">{meta.title}</strong>}
        {meta.description && (
          <span className="og-card-desc">{meta.description}</span>
        )}
      </div>
      {meta.image && (
        <img
          className="og-card-thumb"
          src={meta.image}
          alt=""
          loading="lazy"
        />
      )}
    </a>
  );
});

/** Auto-playing muted inline player (plays only while visible in viewport, click to toggle controls/audio). */
function InlineVideoPlayer({
  src,
  poster,
  loop = true,
  isGif = false,
  favoriteInfo,
}: {
  src: string;
  poster?: string | null;
  loop?: boolean;
  isGif?: boolean;
  favoriteInfo?: {
    gif: GifResult;
    isFavorited: boolean;
    onToggle: (gif: GifResult, nextFav: boolean) => void;
  };
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            void el.play().catch(() => {});
          } else {
            el.pause();
          }
        }
      },
      { threshold: 0.2 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);

  return (
    <div
      className="inline-video-wrap"
      onClick={() => {
        if (!isGif) {
          setExpanded(true);
          if (videoRef.current) {
            videoRef.current.muted = false;
            void videoRef.current.play().catch(() => {});
          }
        }
      }}
    >
      <video
        ref={videoRef}
        className="inline-video"
        src={src}
        poster={poster ?? undefined}
        loop={loop}
        muted={!expanded}
        controls={expanded && !isGif}
        playsInline
        preload="metadata"
      />
      {isGif && <span className="inline-gif-pill">GIF</span>}
      {!isGif && !expanded && (
        <span className="inline-gif-pill">Click to unmute</span>
      )}
      {favoriteInfo && (
        <button
          type="button"
          className={
            favoriteInfo.isFavorited
              ? "chat-gif-star-btn chat-gif-star-active"
              : "chat-gif-star-btn"
          }
          onClick={(e) => {
            e.stopPropagation();
            favoriteInfo.onToggle(favoriteInfo.gif, !favoriteInfo.isFavorited);
          }}
          title={
            favoriteInfo.isFavorited
              ? "Remove from Favorite GIFs"
              : "Add to Favorite GIFs"
          }
          aria-label={
            favoriteInfo.isFavorited
              ? "Remove from Favorite GIFs"
              : "Add to Favorite GIFs"
          }
        >
          <IconStar size={14} filled={favoriteInfo.isFavorited} />
        </button>
      )}
    </div>
  );
}

/** Inline Discord voice message player with decoded base64 waveform bars, scrubber, and 1-click .ogg download. */
function VoiceMessagePlayer({
  att,
  authorName,
  timestampIso,
  onDownload,
}: {
  att: Attachment;
  authorName: string;
  timestampIso: string;
  onDownload: (url: string, filename: string) => void;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(att.duration_secs ?? 0);
  const [downloaded, setDownloaded] = useState(false);

  function handleDownloadVoice() {
    const safeAuthor = authorName.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 24) || "user";
    const d = new Date(timestampIso);
    const stamp = Number.isNaN(d.getTime())
      ? String(Date.now())
      : `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
          d.getDate()
        ).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(
          d.getMinutes()
        ).padStart(2, "0")}`;
    onDownload(att.url, `voice-${safeAuthor}-${stamp}.ogg`);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 1800);
  }

  const bars = useMemo(() => {
    const fallback = Array.from({ length: 32 }, (_, i) =>
      Math.max(18, Math.round(30 + Math.sin(i * 0.7) * 24 + ((i * 17) % 35)))
    );
    if (!att.waveform) return fallback;
    try {
      const bin = window.atob(att.waveform);
      if (bin.length === 0) return fallback;
      const sampleCount = 36;
      const out: number[] = [];
      for (let i = 0; i < sampleCount; i++) {
        const idx = Math.floor((i / sampleCount) * bin.length);
        const raw = bin.charCodeAt(idx); // 0..255
        out.push(Math.max(14, Math.round((raw / 255) * 100)));
      }
      return out;
    } catch {
      return fallback;
    }
  }, [att.waveform]);

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
    } else {
      void audio.play().catch(() => {});
    }
  }

  function handleSeek(e: ReactMouseEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(
      1,
      Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))
    );
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  }

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="voice-player">
      <audio
        ref={audioRef}
        src={att.url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (
            Number.isFinite(e.currentTarget.duration) &&
            e.currentTarget.duration > 0
          ) {
            setDuration(e.currentTarget.duration);
          }
        }}
      />
      <button
        type="button"
        className="voice-play-btn"
        onClick={togglePlay}
        aria-label={playing ? "Pause voice message" : "Play voice message"}
      >
        {playing ? "❚❚" : "▶"}
      </button>
      <div
        className="voice-waveform"
        onClick={handleSeek}
        role="slider"
        aria-label="Voice message position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(currentTime)}
        tabIndex={0}
      >
        {bars.map((heightPct, idx) => {
          const filled = idx / bars.length <= progress;
          return (
            <span
              key={idx}
              className={
                filled ? "voice-bar voice-bar-filled" : "voice-bar"
              }
              style={{ height: `${heightPct}%` }}
            />
          );
        })}
      </div>
      <span className="voice-time">
        {playing || currentTime > 0
          ? formatDuration(currentTime)
          : formatDuration(duration)}
      </span>
      <button
        type="button"
        className={
          downloaded
            ? "voice-download-btn voice-download-done"
            : "voice-download-btn"
        }
        onClick={handleDownloadVoice}
        title="Download voice message (.ogg)"
        aria-label="Download voice message"
      >
        {downloaded ? <IconCheck size={13} /> : <IconDownload size={13} />}
      </button>
    </div>
  );
}

// Safe inline markdown, spoiler, custom emoji, mention (@user/@role/#channel/@everyone/@here),
// masked links & bare links renderer (zero dangerouslySetInnerHTML).
function renderInlineTokens(
  text: string,
  ctx: RenderLookupContext
): ReactNode[] {
  const pattern =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\|\|[^|\n]+\|\||\*[^*\n]+\*|_[^_\n]+_|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|<a?:[a-zA-Z0-9_]+:\d+>|<@!?\d+>|<@&\d+>|<#\d+>|@(?:everyone|here)\b|https?:\/\/[^\s<>()]+[^\s<>().,!?;:'"])/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code className="inline-code" key={key++}>
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("__") && token.endsWith("__")) {
      nodes.push(<u key={key++}>{token.slice(2, -2)}</u>);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={key++}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith("||") && token.endsWith("||")) {
      nodes.push(
        <SpoilerSpan
          key={key++}
          text={token.slice(2, -2)}
          revealOnHover={Boolean(ctx.revealSpoilersOnHover)}
        />
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("[") && token.includes("](")) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (m) {
        const label = m[1];
        const url = m[2];
        // Render masked zero-width Discord emoji CDN links inline as crisp 48px emojis.
        if (
          label === "\u200b" &&
          /^https:\/\/cdn\.discordapp\.com\/emojis\/\d+\.(?:webp|png|gif)/i.test(
            url
          )
        ) {
          nodes.push(
            <img
              key={key++}
              className="msg-linked-emoji"
              src={url}
              alt="emoji"
              loading="lazy"
            />
          );
        } else {
          nodes.push(
            <a
              key={key++}
              className="msg-link"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              title={url}
            >
              {label}
            </a>
          );
        }
      } else {
        nodes.push(token);
      }
    } else if (token === "@everyone" || token === "@here") {
      nodes.push(
        <span key={key++} className="msg-mention msg-mention-everyone">
          {token}
        </span>
      );
    } else if (token.startsWith("<") && token.endsWith(">")) {
      const emojiMatch = token.match(/^<(a?):([a-zA-Z0-9_]+):(\d+)>$/);
      const userMention = token.match(/^<@!?(\d+)>$/);
      const roleMention = token.match(/^<@&(\d+)>$/);
      const channelMention = token.match(/^<#(\d+)>$/);
      if (emojiMatch) {
        const ext = emojiMatch[1] === "a" ? "gif" : "webp";
        const url = `https://cdn.discordapp.com/emojis/${emojiMatch[3]}.${ext}?size=48`;
        nodes.push(
          <img
            key={key++}
            className="msg-inline-emoji"
            src={url}
            alt={`:${emojiMatch[2]}:`}
            title={`:${emojiMatch[2]}:`}
            loading="lazy"
          />
        );
      } else if (userMention) {
        const name = ctx.userLookup.get(userMention[1]) ?? userMention[1];
        nodes.push(
          <span key={key++} className="msg-mention">
            @{name}
          </span>
        );
      } else if (roleMention) {
        const role = ctx.roleLookup?.get(roleMention[1]);
        const hex =
          ctx.showRoleColors === false ? null : roleColorHex(role?.color);
        nodes.push(
          <span
            key={key++}
            className="msg-mention msg-mention-role"
            style={
              hex
                ? {
                    color: hex,
                    backgroundColor: `${hex}22`,
                  }
                : undefined
            }
          >
            @{role?.name ?? "role"}
          </span>
        );
      } else if (channelMention) {
        const chName = ctx.channelLookup?.get(channelMention[1]) ?? "channel";
        nodes.push(
          <span key={key++} className="msg-mention msg-mention-channel">
            #{chName}
          </span>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("http://") || token.startsWith("https://")) {
      nodes.push(
        <a
          key={key++}
          className="msg-link"
          href={token}
          target="_blank"
          rel="noopener noreferrer"
        >
          {token}
        </a>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function renderMessageContent(
  content: string,
  lookup: Map<string, string> | RenderLookupContext
): ReactNode {
  if (!content) return null;
  const ctx: RenderLookupContext =
    lookup instanceof Map ? { userLookup: lookup } : lookup;

  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("```") && part.endsWith("```") && part.length >= 6) {
      const body = part.slice(3, -3);
      const langMatch = body.match(/^([a-zA-Z0-9_+#-]+)\n([\s\S]*)$/);
      const lang = langMatch ? langMatch[1] : "";
      const code = langMatch ? langMatch[2] : body.replace(/^\n/, "");
      return <CodeBlock key={idx} lang={lang} code={code} />;
    }
    const lines = part.split("\n");
    return (
      <Fragment key={idx}>
        {lines.map((line, lineIdx) => {
          if (line.startsWith("> ")) {
            return (
              <blockquote className="msg-quote" key={lineIdx}>
                {renderInlineTokens(line.slice(2), ctx)}
              </blockquote>
            );
          }
          const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
          if (headingMatch) {
            const level = headingMatch[1].length;
            return (
              <div
                key={lineIdx}
                className={`msg-heading msg-h${level}`}
              >
                {renderInlineTokens(headingMatch[2], ctx)}
              </div>
            );
          }
          const prevLine = lineIdx > 0 ? lines[lineIdx - 1] : "";
          const prevWasBlock =
            prevLine.startsWith("> ") || /^#{1,3}\s+/.test(prevLine);
          return (
            <Fragment key={lineIdx}>
              {lineIdx > 0 && !prevWasBlock && <br />}
              {renderInlineTokens(line, ctx)}
            </Fragment>
          );
        })}
      </Fragment>
    );
  });
}

function EmbedCard({
  embed,
  ctx,
  favoriteGifUrls,
  onToggleFavoriteGif,
  onOpenImage,
}: {
  embed: MessageEmbed;
  ctx: RenderLookupContext;
  favoriteGifUrls: Set<string>;
  onToggleFavoriteGif: (gif: GifResult, nextFav: boolean) => void;
  onOpenImage: (url: string) => void;
}) {
  // Pure GIF / video embeds render cleanly as inline media players with hover star-to-favorite.
  if (embed.kind === "gifv" && embed.video) {
    const src = embed.video.proxy_url || embed.video.url;
    const poster = embed.thumbnail?.proxy_url || embed.thumbnail?.url || null;
    const sendUrl = embed.url || src;
    const gifObj: GifResult = {
      id: sendUrl,
      title: embed.title || "Favorite GIF",
      preview_url: src,
      static_preview_url: poster,
      send_url: sendUrl,
      is_video: true,
      width: embed.video.width,
      height: embed.video.height,
      format: 2,
    };
    const isFav = favoriteGifUrls.has(sendUrl) || favoriteGifUrls.has(src);
    return (
      <InlineVideoPlayer
        src={src}
        poster={poster}
        loop
        isGif
        favoriteInfo={{
          gif: gifObj,
          isFavorited: isFav,
          onToggle: onToggleFavoriteGif,
        }}
      />
    );
  }

  if (embed.kind === "image" && (embed.image || embed.thumbnail)) {
    const media = embed.image ?? embed.thumbnail!;
    const src = media.proxy_url || media.url;
    // Render 48px Discord CDN emoji image embeds cleanly at emoji size instead of a large card.
    if (/^https:\/\/cdn\.discordapp\.com\/emojis\/\d+\.(?:webp|png|gif)/i.test(media.url)) {
      return (
        <img
          className="embed-emoji-img"
          src={src}
          alt="emoji"
          loading="lazy"
        />
      );
    }
    const isGifImg =
      /\.gif(?:$|\?)/i.test(media.url) || /\.gif(?:$|\?)/i.test(src);
    if (isGifImg) {
      const sendUrl = embed.url || media.url;
      const gifObj: GifResult = {
        id: sendUrl,
        title: embed.title || "Favorite GIF",
        preview_url: src,
        static_preview_url: null,
        send_url: sendUrl,
        is_video: false,
        width: media.width,
        height: media.height,
        format: 1,
      };
      const isFav = favoriteGifUrls.has(sendUrl) || favoriteGifUrls.has(src);
      return (
        <div className="chat-gif-img-wrap">
          <button
            type="button"
            className="att-image-btn"
            onClick={() => onOpenImage(media.url)}
          >
            <img className="att-image" src={src} alt="" loading="lazy" />
          </button>
          <button
            type="button"
            className={
              isFav
                ? "chat-gif-star-btn chat-gif-star-active"
                : "chat-gif-star-btn"
            }
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavoriteGif(gifObj, !isFav);
            }}
            title={isFav ? "Remove from Favorite GIFs" : "Add to Favorite GIFs"}
            aria-label={
              isFav ? "Remove from Favorite GIFs" : "Add to Favorite GIFs"
            }
          >
            <IconStar size={14} filled={isFav} />
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        className="att-image-btn"
        onClick={() => onOpenImage(media.url)}
      >
        <img className="att-image" src={src} alt="" loading="lazy" />
      </button>
    );
  }

  const resolvedClip = resolveClipEmbed(embed);

  if (
    embed.kind === "video" &&
    resolvedClip &&
    !embed.title &&
    !embed.description
  ) {
    const poster =
      embed.thumbnail?.proxy_url ||
      embed.thumbnail?.url ||
      embed.image?.proxy_url ||
      embed.image?.url ||
      null;
    return <ClipEmbedPlayer clip={resolvedClip} poster={poster} />;
  }

  const accent = roleColorHex(embed.color) ?? "#4e566d";
  const clipPoster =
    embed.thumbnail?.proxy_url ||
    embed.thumbnail?.url ||
    embed.image?.proxy_url ||
    embed.image?.url ||
    null;

  return (
    <div className="embed-card" style={{ borderLeftColor: accent }}>
      <div className="embed-body-row">
        <div className="embed-content">
          {embed.provider_name && !embed.author && (
            <div className="embed-provider">{embed.provider_name}</div>
          )}
          {embed.author && (
            <div className="embed-author">
              {embed.author.icon_url && (
                <img
                  className="embed-author-icon"
                  src={embed.author.icon_url}
                  alt=""
                  loading="lazy"
                />
              )}
              {embed.author.url ? (
                <a
                  href={embed.author.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {embed.author.name}
                </a>
              ) : (
                <span>{embed.author.name}</span>
              )}
            </div>
          )}

          {embed.title && (
            <div className="embed-title">
              {embed.url ? (
                <a
                  href={embed.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {embed.title}
                </a>
              ) : (
                embed.title
              )}
            </div>
          )}

          {embed.description && (
            <div className="embed-desc">
              {renderMessageContent(embed.description, ctx)}
            </div>
          )}

          {embed.fields.length > 0 && (
            <div className="embed-fields">
              {embed.fields.map((f, i) => (
                <div
                  key={i}
                  className={
                    f.inline
                      ? "embed-field embed-field-inline"
                      : "embed-field"
                  }
                >
                  <div className="embed-field-name">{f.name}</div>
                  <div className="embed-field-val">
                    {renderMessageContent(f.value, ctx)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {embed.thumbnail && !embed.image && !resolvedClip && (
          <img
            className="embed-thumb"
            src={embed.thumbnail.proxy_url || embed.thumbnail.url}
            alt=""
            loading="lazy"
          />
        )}
      </div>

      {resolvedClip && (
        <div className="embed-media-block">
          <ClipEmbedPlayer clip={resolvedClip} poster={clipPoster} />
        </div>
      )}

      {!resolvedClip && embed.image && (
        <button
          type="button"
          className="att-image-btn embed-media-block"
          onClick={() => onOpenImage(embed.image!.url)}
        >
          <img
            className="embed-image"
            src={embed.image.proxy_url || embed.image.url}
            alt=""
            loading="lazy"
          />
        </button>
      )}

      {embed.footer && (
        <div className="embed-footer">
          {embed.footer.icon_url && (
            <img
              className="embed-footer-icon"
              src={embed.footer.icon_url}
              alt=""
              loading="lazy"
            />
          )}
          <span>{embed.footer.text}</span>
        </div>
      )}
    </div>
  );
}

interface MessageRowProps {
  msg: Message;
  grouped: boolean;
  isOwn: boolean;
  isMentioned: boolean;
  isHighlighted: boolean;
  isEditing: boolean;
  editDraft: string;
  editBusy: boolean;
  confirmingDelete: boolean;
  settings: ClientSettings;
  profileOverrides: ProfileOverridesMap;
  isDeletedLocally: boolean;
  previousEdits?: EditRevision[];
  isKeywordHighlighted?: boolean;
  isNoiseFiltered?: boolean;
  renderCtx: RenderLookupContext;
  favoriteGifUrls: Set<string>;
  onToggleFavoriteGif: (gif: GifResult, nextFav: boolean) => void;
  onReply: (msg: Message) => void;
  onStartEdit: (msg: Message) => void;
  onEditDraftChange: (val: string) => void;
  onSubmitEdit: (msg: Message) => void;
  onCancelEdit: () => void;
  onRequestDelete: (id: string) => void;
  onConfirmDelete: (msg: Message) => void;
  onToggleReaction: (msg: Message, reaction: MessageReaction) => void;
  onOpenLightbox: (images: LightboxImage[], startIndex: number) => void;
  onDownloadFile: (url: string, filename: string) => void;
  onOpenUserProfile: (user: UserSummary, guildId: string | null) => void;
  onOpenUserMenu: (
    e: ReactMouseEvent,
    user: UserSummary,
    guildId: string | null,
    canMention: boolean
  ) => void;
  onOpenMessageMenu: (e: ReactMouseEvent, msg: Message) => void;
  onRetryQueuedAction?: (actionId: number) => void;
  onCancelQueuedAction?: (actionId: number, channelId: string, tempId: string) => void;
  onDismissDeletedMessage?: (channelId: string, messageId: string) => void;
  onNotify?: (msg: string) => void;
  translatedText?: string | null;
  onDismissTranslation?: (messageId: string) => void;
  isBulkSelected?: boolean;
  onToggleBulkSelect?: (messageId: string) => void;
}

const MessageRow = memo(function MessageRow({
  msg,
  grouped,
  isOwn,
  isMentioned,
  isHighlighted,
  isEditing,
  editDraft,
  editBusy,
  confirmingDelete,
  settings,
  profileOverrides,
  isDeletedLocally,
  previousEdits,
  isKeywordHighlighted = false,
  isNoiseFiltered = false,
  renderCtx,
  favoriteGifUrls,
  onToggleFavoriteGif,
  onReply,
  onStartEdit,
  onEditDraftChange,
  onSubmitEdit,
  onCancelEdit,
  onRequestDelete,
  onConfirmDelete,
  onToggleReaction,
  onOpenLightbox,
  onDownloadFile,
  onOpenUserProfile,
  onOpenUserMenu,
  onOpenMessageMenu,
  onRetryQueuedAction,
  onCancelQueuedAction,
  onDismissDeletedMessage,
  onNotify,
  translatedText,
  onDismissTranslation,
  isBulkSelected = false,
  onToggleBulkSelect,
}: MessageRowProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [noiseRevealed, setNoiseRevealed] = useState(false);
  const [busyCompId, setBusyCompId] = useState<string | null>(null);
  const embeds = msg.embeds ?? [];
  const reactions = msg.reactions ?? [];
  const stickers = msg.stickers ?? [];
  const components = msg.components ?? [];

  const handleBotComponentInteract = useCallback(
    async (customId: string, componentType: number, values?: string[]) => {
      if (busyCompId) return;
      setBusyCompId(customId);
      try {
        await clickMessageComponent({
          channelId: msg.channel_id,
          guildId: msg.guild_id ?? null,
          messageId: msg.id,
          applicationId: msg.application_id ?? msg.author.id,
          customId,
          componentType,
          values,
          messageFlags: msg.flags ?? 0,
        });
      } catch (err) {
        onNotify?.(formatError(err));
      } finally {
        setBusyCompId(null);
      }
    },
    [busyCompId, msg.application_id, msg.author.id, msg.channel_id, msg.flags, msg.guild_id, msg.id, onNotify]
  );
  const localThemesOn = isPluginOn(settings, "local_profile_themes");
  const exactTimestampsOn = isPluginOn(settings, "exact_timestamps");
  const doubleClickOn = isPluginOn(settings, "double_click_actions");
  const authorEff = resolveEffectiveUser(
    msg.author,
    profileOverrides,
    localThemesOn
  );
  const { declutter, textMedia } = settings;

  // Collect all images in this message for gallery lightbox navigation.
  const galleryImages = useMemo<LightboxImage[]>(() => {
    const out: LightboxImage[] = [];
    for (const att of msg.attachments) {
      if (isImageAttachment(att)) {
        out.push({ url: att.url, filename: att.filename });
      }
    }
    for (const e of embeds) {
      if (e.image?.url) {
        out.push({ url: e.image.url, filename: e.title || "image.png" });
      } else if (e.kind === "image" && e.thumbnail?.url) {
        out.push({ url: e.thumbnail.url, filename: "image.png" });
      }
    }
    return out;
  }, [msg.attachments, embeds]);

  const openImageByUrl = useCallback(
    (url: string) => {
      const idx = galleryImages.findIndex((img) => img.url === url);
      if (idx >= 0) {
        onOpenLightbox(galleryImages, idx);
      } else {
        onOpenLightbox([{ url, filename: "image.png" }], 0);
      }
    },
    [galleryImages, onOpenLightbox]
  );

  // Avoid rendering duplicate emoji image embed when the message already renders it inline via [\u200b](cdn.../emojis/...).
  const visibleEmbeds = useMemo(() => {
    return embeds.filter((e) => {
      if (
        e.kind === "image" &&
        e.url &&
        /^https:\/\/cdn\.discordapp\.com\/emojis\/\d+\./i.test(e.url) &&
        msg.content.includes(`[\u200b](${e.url})`)
      ) {
        return false;
      }
      return true;
    });
  }, [embeds, msg.content]);

  // Hide redundant bare link text when the entire message is just an unfurled GIF/image/video URL.
  const trimmedContent = msg.content.trim();
  const isBareUnfurledMediaLink =
    visibleEmbeds.length > 0 &&
    visibleEmbeds.some(
      (e) =>
        (e.kind === "gifv" || e.kind === "image" || e.kind === "video") &&
        e.url &&
        trimmedContent === e.url.trim()
    );

  // Direct standalone .gif / .mp4 link without embed yet
  const standaloneDirectMedia =
    embeds.length === 0 && /^https?:\/\/\S+$/.test(trimmedContent)
      ? isDirectMediaUrl(trimmedContent)
      : null;

  // Bare clip link (Medal.tv, TikTok, YouTube, Streamable) even if Discord hasn't attached an embed
  const standaloneClip = useMemo(() => {
    if (embeds.length > 0 || standaloneDirectMedia) return null;
    const urlMatch = trimmedContent.match(/https?:\/\/[^\s<>()]+/);
    if (!urlMatch) return null;
    return resolveClipEmbed({
      kind: "video",
      title: null,
      description: null,
      url: urlMatch[0],
      color: null,
      provider_name: null,
      author: null,
      thumbnail: null,
      image: null,
      video: null,
      footer: null,
      fields: [],
    });
  }, [embeds.length, standaloneDirectMedia, trimmedContent]);

  // Fallback OpenGraph preview URL when Discord provides no embed and it's not a direct media/clip link
  const fallbackOgUrl = useMemo(() => {
    if (
      !declutter.showLinkPreviews ||
      !textMedia.showLinkPreviews ||
      embeds.length > 0 ||
      standaloneDirectMedia ||
      standaloneClip
    ) {
      return null;
    }
    const m = msg.content.match(/https?:\/\/[^\s<>()]+/);
    if (!m) return null;
    const candidate = m[0].replace(/[.,!?;:'"]+$/, "");
    if (/cdn\.discordapp\.com\/emojis\//i.test(candidate)) return null;
    return candidate;
  }, [
    declutter.showLinkPreviews,
    textMedia.showLinkPreviews,
    embeds.length,
    standaloneDirectMedia,
    standaloneClip,
    msg.content,
  ]);

  if (isNoiseFiltered && !noiseRevealed) {
    return (
      <div className="msg-ignored-row msg-noise-row" data-message-id={msg.id}>
        <span>Message collapsed by noise filter ({authorEff.displayName})</span>
        <button
          type="button"
          className="discreet-link"
          onClick={() => setNoiseRevealed(true)}
        >
          Show hidden message
        </button>
      </div>
    );
  }

  const rowClass = [
    "msg-row",
    grouped ? "msg-row-grouped" : "",
    msg.pending ? "msg-row-pending" : "",
    msg.queuedOffline ? "msg-row-queued" : "",
    isMentioned ? "msg-row-mentioned" : "",
    isKeywordHighlighted ? "msg-row-keyword" : "",
    isHighlighted ? "msg-row-highlight" : "",
    isDeletedLocally ? "msg-row-deleted" : "",
    isBulkSelected ? "msg-row-bulk-selected" : "",
    !declutter.showAvatars ? "msg-row-no-avatar" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article
      className={rowClass}
      data-message-id={msg.id}
      onClick={(e) => {
        if (e.shiftKey && onToggleBulkSelect) {
          e.preventDefault();
          onToggleBulkSelect(msg.id);
        }
      }}
      onDoubleClick={(e) => {
        if (!doubleClickOn || isEditing || msg.pending || msg.queuedOffline) return;
        const target = e.target as HTMLElement;
        if (target.closest("button, a, input, textarea, video, audio")) return;
        if (isOwn) onStartEdit(msg);
        else onReply(msg);
      }}
      onContextMenu={(e) => {
        // Don't hijack right-click on author avatar/name which opens UserContextMenu.
        const target = e.target as HTMLElement;
        if (target.closest(".msg-avatar-btn, .msg-author-btn")) return;
        e.preventDefault();
        onOpenMessageMenu(e, msg);
      }}
    >
      {msg.referenced_message && (
        <div className="msg-reply-preview">
          <span className="reply-spine" aria-hidden="true" />
          <img
            className="reply-avatar"
            src={msg.referenced_message.author_avatar_url}
            alt=""
          />
          <span className="reply-author">
            {msg.referenced_message.author_name}
          </span>
          <span className="reply-snippet">
            {msg.referenced_message.content || "Attachment"}
          </span>
        </div>
      )}

      <div className="msg-main">
        {declutter.showAvatars &&
          (grouped ? (
            <span className="msg-gutter-time">
              {declutter.showTimestamps
                ? formatShortTime(msg.timestamp, textMedia.use24HourTime)
                : ""}
            </span>
          ) : (
            <button
              type="button"
              className="msg-avatar-btn"
              onClick={() => onOpenUserProfile(msg.author, msg.guild_id)}
              onContextMenu={(e) =>
                onOpenUserMenu(e, msg.author, msg.guild_id, true)
              }
              aria-label={`View ${authorEff.displayName}'s profile`}
            >
              <img
                className="msg-avatar"
                src={authorEff.avatarUrl}
                alt=""
                loading="lazy"
                style={
                  authorEff.avatarBorderColor
                    ? {
                        boxShadow: `0 0 0 2px ${authorEff.avatarBorderColor}`,
                      }
                    : undefined
                }
              />
            </button>
          ))}

        <div className="msg-body">
          {!grouped && (
            <div className="msg-header">
              <button
                type="button"
                className="msg-author msg-author-btn"
                style={
                  authorEff.nameColor
                    ? { color: authorEff.nameColor }
                    : undefined
                }
                onClick={() => onOpenUserProfile(msg.author, msg.guild_id)}
                onContextMenu={(e) =>
                  onOpenUserMenu(e, msg.author, msg.guild_id, true)
                }
              >
                {authorEff.displayName}
              </button>
              {authorEff.customBadge && (
                <span className="local-badge-chip local-badge-chip-sm">
                  {authorEff.customBadge}
                </span>
              )}
              {declutter.showTimestamps && (
                <time className="msg-time" dateTime={msg.timestamp}>
                  {msg.pending
                    ? "Sending…"
                    : formatTimestamp(
                        msg.timestamp,
                        textMedia.use24HourTime,
                        exactTimestampsOn
                      )}
                </time>
              )}
              {isDeletedLocally && (
                <span className="msg-deleted-wrap">
                  <span className="msg-deleted-badge">DELETED</span>
                  {onDismissDeletedMessage && (
                    <button
                      type="button"
                      className="msg-deleted-dismiss"
                      title="Hide this deleted message"
                      aria-label="Hide this deleted message"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDismissDeletedMessage(msg.channel_id, msg.id);
                      }}
                    >
                      <IconClose size={10} />
                    </button>
                  )}
                </span>
              )}
              {msg.queuedOffline && (
                <span className="msg-queued-chip">
                  <span>Queued (Offline)</span>
                  {msg.queuedActionId !== undefined && onRetryQueuedAction && (
                    <button
                      type="button"
                      className="msg-queued-btn"
                      onClick={() => onRetryQueuedAction(msg.queuedActionId!)}
                    >
                      Retry
                    </button>
                  )}
                  {msg.queuedActionId !== undefined && onCancelQueuedAction && (
                    <button
                      type="button"
                      className="msg-queued-btn msg-queued-btn-cancel"
                      onClick={() =>
                        onCancelQueuedAction(
                          msg.queuedActionId!,
                          msg.channel_id,
                          msg.id
                        )
                      }
                    >
                      Cancel
                    </button>
                  )}
                </span>
              )}
              {isOwn && !msg.pending && !msg.queuedOffline && (
                <span
                  className="msg-delivered-check"
                  title="Delivered to Discord"
                  aria-label="Delivered"
                >
                  <IconCheck size={11} />
                </span>
              )}
            </div>
          )}

          {isEditing ? (
            <div className="msg-edit-box">
              <input
                type="text"
                className="text-input"
                value={editDraft}
                onChange={(e) => onEditDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onSubmitEdit(msg);
                  } else if (e.key === "Escape") {
                    onCancelEdit();
                  }
                }}
                autoFocus
                disabled={editBusy}
              />
              <div className="msg-edit-hint">
                <span>Enter to save · Esc to cancel</span>
                <div className="msg-edit-btns">
                  <button
                    type="button"
                    className="discreet-link"
                    onClick={onCancelEdit}
                    disabled={editBusy}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() => onSubmitEdit(msg)}
                    disabled={editBusy || !editDraft.trim()}
                  >
                    {editBusy ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {msg.content &&
                !isBareUnfurledMediaLink &&
                !standaloneDirectMedia && (
                  <div className="msg-text">
                    {renderMessageContent(msg.content, renderCtx)}
                    {msg.edited_timestamp &&
                      (previousEdits && previousEdits.length > 0 ? (
                        <button
                          type="button"
                          className="msg-edited-toggle"
                          onClick={() => setHistoryOpen((p) => !p)}
                          title="Click to inspect previous edit revisions"
                        >
                          (edited · history {previousEdits.length})
                        </button>
                      ) : (
                        <span className="msg-edited">(edited)</span>
                      ))}
                    {grouped && msg.pending && (
                      <span className="msg-edited">Sending…</span>
                    )}
                    {grouped && isDeletedLocally && (
                      <span className="msg-deleted-wrap msg-deleted-wrap-inline">
                        <span className="msg-deleted-badge msg-deleted-badge-inline">
                          DELETED
                        </span>
                        {onDismissDeletedMessage && (
                          <button
                            type="button"
                            className="msg-deleted-dismiss"
                            title="Hide this deleted message"
                            aria-label="Hide this deleted message"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDismissDeletedMessage(msg.channel_id, msg.id);
                            }}
                          >
                            <IconClose size={10} />
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                )}
              {grouped &&
                isDeletedLocally &&
                (!msg.content ||
                  isBareUnfurledMediaLink ||
                  Boolean(standaloneDirectMedia)) && (
                  <div className="msg-deleted-orphan">
                    <span className="msg-deleted-wrap">
                      <span className="msg-deleted-badge msg-deleted-badge-inline">
                        DELETED
                      </span>
                      {onDismissDeletedMessage && (
                        <button
                          type="button"
                          className="msg-deleted-dismiss"
                          title="Hide this deleted message"
                          aria-label="Hide this deleted message"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDismissDeletedMessage(msg.channel_id, msg.id);
                          }}
                        >
                          <IconClose size={10} />
                        </button>
                      )}
                    </span>
                  </div>
                )}

              {standaloneDirectMedia === "gif" && (() => {
                const gifObj: GifResult = {
                  id: trimmedContent,
                  title: "Favorite GIF",
                  preview_url: trimmedContent,
                  static_preview_url: null,
                  send_url: trimmedContent,
                  is_video: false,
                  format: 1,
                };
                const isFav = favoriteGifUrls.has(trimmedContent);
                return (
                  <div className="chat-gif-img-wrap">
                    <button
                      type="button"
                      className="att-image-btn"
                      onClick={() => openImageByUrl(trimmedContent)}
                    >
                      <img
                        className="att-image"
                        src={trimmedContent}
                        alt="GIF"
                        loading="lazy"
                      />
                    </button>
                    <button
                      type="button"
                      className={
                        isFav
                          ? "chat-gif-star-btn chat-gif-star-active"
                          : "chat-gif-star-btn"
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavoriteGif(gifObj, !isFav);
                      }}
                      title={
                        isFav
                          ? "Remove from Favorite GIFs"
                          : "Add to Favorite GIFs"
                      }
                      aria-label={
                        isFav
                          ? "Remove from Favorite GIFs"
                          : "Add to Favorite GIFs"
                      }
                    >
                      <IconStar size={14} filled={isFav} />
                    </button>
                  </div>
                );
              })()}

              {standaloneDirectMedia === "video" && (() => {
                const mp4Url = trimmedContent.replace(/\.gifv$/i, ".mp4");
                const isGifv = /\.gifv$/i.test(trimmedContent);
                const gifObj: GifResult = {
                  id: trimmedContent,
                  title: "Favorite GIF",
                  preview_url: mp4Url,
                  static_preview_url: null,
                  send_url: trimmedContent,
                  is_video: true,
                  format: 2,
                };
                const isFav =
                  favoriteGifUrls.has(trimmedContent) ||
                  favoriteGifUrls.has(mp4Url);
                return (
                  <InlineVideoPlayer
                    src={mp4Url}
                    loop
                    isGif={isGifv}
                    favoriteInfo={
                      isGifv
                        ? {
                            gif: gifObj,
                            isFavorited: isFav,
                            onToggle: onToggleFavoriteGif,
                          }
                        : undefined
                    }
                  />
                );
              })()}

              {msg.attachments.length > 0 && (
                <div className="msg-attachments">
                  {msg.attachments.map((att) => {
                    if (isVoiceAttachment(msg, att)) {
                      return (
                        <VoiceMessagePlayer
                          key={att.id}
                          att={att}
                          authorName={authorEff.displayName}
                          timestampIso={msg.timestamp}
                          onDownload={onDownloadFile}
                        />
                      );
                    }
                    if (isImageAttachment(att)) {
                      const isGifAtt =
                        att.content_type === "image/gif" ||
                        /\.gif$/i.test(att.filename);
                      if (isGifAtt) {
                        const gifObj: GifResult = {
                          id: att.url,
                          title: att.filename,
                          preview_url: att.url,
                          static_preview_url: null,
                          send_url: att.url,
                          is_video: false,
                          width: att.width ?? null,
                          height: att.height ?? null,
                          format: 1,
                        };
                        const isFav = favoriteGifUrls.has(att.url);
                        return (
                          <div key={att.id} className="chat-gif-img-wrap">
                            <button
                              type="button"
                              className="att-image-btn"
                              onClick={() => openImageByUrl(att.url)}
                            >
                              <img
                                className="att-image"
                                src={att.url}
                                alt={att.filename}
                                loading="lazy"
                              />
                            </button>
                            <button
                              type="button"
                              className={
                                isFav
                                  ? "chat-gif-star-btn chat-gif-star-active"
                                  : "chat-gif-star-btn"
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavoriteGif(gifObj, !isFav);
                              }}
                              title={
                                isFav
                                  ? "Remove from Favorite GIFs"
                                  : "Add to Favorite GIFs"
                              }
                              aria-label={
                                isFav
                                  ? "Remove from Favorite GIFs"
                                  : "Add to Favorite GIFs"
                              }
                            >
                              <IconStar size={14} filled={isFav} />
                            </button>
                          </div>
                        );
                      }
                      return (
                        <button
                          key={att.id}
                          type="button"
                          className="att-image-btn"
                          onClick={() => openImageByUrl(att.url)}
                        >
                          <img
                            className="att-image"
                            src={att.url}
                            alt={att.filename}
                            loading="lazy"
                          />
                        </button>
                      );
                    }
                    if (isVideoAttachment(att)) {
                      return (
                        <InlineVideoPlayer
                          key={att.id}
                          src={att.url}
                          loop={false}
                        />
                      );
                    }
                    return (
                      <div key={att.id} className="att-file-card">
                        <span className="att-file-icon" aria-hidden="true">
                          <IconFile size={20} />
                        </span>
                        <div className="att-file-info">
                          <a
                            href={att.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="att-file-name"
                          >
                            {att.filename}
                          </a>
                          <span className="att-file-size">
                            {formatBytes(att.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() => onDownloadFile(att.url, att.filename)}
                          title="Download file"
                        >
                          Download
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {historyOpen && previousEdits && previousEdits.length > 0 && (
                <div className="msg-edit-history">
                  {previousEdits.map((rev, idx) => (
                    <div key={idx} className="msg-edit-prev">
                      <span className="msg-edit-prev-tag">
                        {new Date(rev.edited_at * 1000).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                        :
                      </span>{" "}
                      <span>{rev.content}</span>
                    </div>
                  ))}
                </div>
              )}

              {fallbackOgUrl && <OpenGraphLinkCard url={fallbackOgUrl} />}

              {declutter.showEmbeds && visibleEmbeds.length > 0 && (
                <div className="msg-embeds">
                  {visibleEmbeds.map((embed, i) => (
                    <EmbedCard
                      key={i}
                      embed={embed}
                      ctx={renderCtx}
                      favoriteGifUrls={favoriteGifUrls}
                      onToggleFavoriteGif={onToggleFavoriteGif}
                      onOpenImage={openImageByUrl}
                    />
                  ))}
                </div>
              )}

              {declutter.showLinkPreviews &&
                textMedia.showLinkPreviews &&
                standaloneClip && (
                  <div className="msg-embeds">
                    <ClipEmbedPlayer clip={standaloneClip} poster={null} />
                  </div>
                )}

              {stickers.length > 0 && (
                <div className="msg-stickers">
                  {stickers.map((s) => (
                    <StickerVisual
                      key={s.id}
                      id={s.id}
                      name={s.name}
                      formatType={s.format_type}
                      url={s.url}
                      size={148}
                    />
                  ))}
                </div>
              )}

              {translatedText && (
                <div className="msg-translation-box">
                  <div className="msg-translation-head">
                    <span>Translated</span>
                    {onDismissTranslation && (
                      <button
                        type="button"
                        className="msg-deleted-dismiss"
                        onClick={() => onDismissTranslation(msg.id)}
                        aria-label="Hide translation"
                      >
                        <IconClose size={10} />
                      </button>
                    )}
                  </div>
                  <div className="msg-translation-text">{translatedText}</div>
                </div>
              )}

              {components.length > 0 && (
                <div className="msg-components">
                  {components.map((row, rIdx) => (
                    <div key={rIdx} className="msg-action-row">
                      {row.components.map((comp, cIdx) => {
                        const emojiNode = comp.emoji ? (
                          comp.emoji.id ? (
                            <img
                              className="bot-btn-emoji-img"
                              src={`https://cdn.discordapp.com/emojis/${comp.emoji.id}.${
                                comp.emoji.animated ? "gif" : "webp"
                              }?size=32`}
                              alt={comp.emoji.name ?? ""}
                              loading="lazy"
                            />
                          ) : comp.emoji.name ? (
                            <span className="bot-btn-emoji-char">
                              {comp.emoji.name}
                            </span>
                          ) : null
                        ) : null;

                        if (comp.kind === 2) {
                          const styleClass =
                            comp.style === 1
                              ? "bot-btn-primary"
                              : comp.style === 3
                                ? "bot-btn-success"
                                : comp.style === 4
                                  ? "bot-btn-danger"
                                  : comp.style === 5
                                    ? "bot-btn-link"
                                    : "bot-btn-secondary";

                          if (comp.style === 5 && comp.url) {
                            return (
                              <a
                                key={cIdx}
                                href={comp.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className={`bot-btn ${styleClass}${comp.disabled ? " is-disabled" : ""}`}
                              >
                                {emojiNode}
                                {comp.label && <span>{comp.label}</span>}
                                <IconExternalLink size={12} />
                              </a>
                            );
                          }

                          const cid = comp.custom_id ?? `btn-${rIdx}-${cIdx}`;
                          const isBusy = busyCompId === cid;
                          return (
                            <button
                              key={cid}
                              type="button"
                              className={`bot-btn ${styleClass}${isBusy ? " is-loading" : ""}`}
                              disabled={
                                comp.disabled ||
                                !comp.custom_id ||
                                busyCompId !== null
                              }
                              onClick={() => {
                                if (comp.custom_id) {
                                  void handleBotComponentInteract(
                                    comp.custom_id,
                                    2
                                  );
                                }
                              }}
                            >
                              {emojiNode}
                              {comp.label && <span>{comp.label}</span>}
                              {isBusy && (
                                <span
                                  className="bot-btn-spinner"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        }

                        if (
                          comp.kind === 3 ||
                          comp.kind === 5 ||
                          comp.kind === 6 ||
                          comp.kind === 7 ||
                          comp.kind === 8
                        ) {
                          const cid = comp.custom_id ?? `sel-${rIdx}-${cIdx}`;
                          const defaultVal =
                            comp.options.find((o) => o.default)?.value ?? "";
                          return (
                            <select
                              key={cid}
                              className="bot-select"
                              defaultValue={defaultVal}
                              disabled={
                                comp.disabled ||
                                !comp.custom_id ||
                                busyCompId !== null ||
                                comp.options.length === 0
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val && comp.custom_id) {
                                  void handleBotComponentInteract(
                                    comp.custom_id,
                                    comp.kind,
                                    [val]
                                  );
                                }
                              }}
                            >
                              <option value="" disabled>
                                {comp.placeholder || "Make a selection…"}
                              </option>
                              {comp.options.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                  {opt.description
                                    ? ` — ${opt.description}`
                                    : ""}
                                </option>
                              ))}
                            </select>
                          );
                        }

                        return null;
                      })}
                    </div>
                  ))}
                </div>
              )}

              {declutter.showReactions && reactions.length > 0 && (
                <div className="msg-reactions">
                  {reactions.map((r) => {
                    const key = `${r.emoji_id ?? "u"}:${r.emoji_name}`;
                    const customUrl = r.emoji_id
                      ? `https://cdn.discordapp.com/emojis/${r.emoji_id}.${
                          r.emoji_animated ? "gif" : "webp"
                        }?size=32`
                      : null;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={
                          r.me
                            ? "reaction-chip reaction-chip-me"
                            : "reaction-chip"
                        }
                        onClick={() => onToggleReaction(msg, r)}
                        title={`:${r.emoji_name}:`}
                      >
                        {customUrl ? (
                          <img
                            className="reaction-emoji-img"
                            src={customUrl}
                            alt={r.emoji_name}
                            loading="lazy"
                          />
                        ) : (
                          <span className="reaction-emoji-char">
                            {r.emoji_name}
                          </span>
                        )}
                        <span className="reaction-count">{r.count}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {!isEditing && !msg.pending && (
          <div className="msg-actions" role="toolbar">
            <button
              type="button"
              className="msg-action-btn"
              onClick={() => onReply(msg)}
              title="Reply"
            >
              Reply
            </button>
            {isOwn && (
              <>
                <button
                  type="button"
                  className="msg-action-btn"
                  onClick={() => onStartEdit(msg)}
                  title="Edit message"
                >
                  Edit
                </button>
                {confirmingDelete ? (
                  <button
                    type="button"
                    className="msg-action-btn msg-action-danger"
                    onClick={() => onConfirmDelete(msg)}
                  >
                    Confirm
                  </button>
                ) : (
                  <button
                    type="button"
                    className="msg-action-btn msg-action-danger"
                    onClick={() => onRequestDelete(msg.id)}
                    title="Delete message"
                  >
                    Delete
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
});

export function ChatView({
  channelId,
  guildId,
  settings,
  profileOverrides,
  deletedMessageIds = {},
  editedMessageHistory = {},
  isOffline = false,
  isSplitPane = false,
  title,
  subtitle,
  avatarUrl,
  dmPeer = null,
  isGroupDm = false,
  isChannelHash,
  isLocked = false,
  gatewayConnected = false,
  ignoredUserIds,
  typingNames = [],
  currentUser,
  messages,
  hasCachedChannel,
  draft,
  customEmojis,
  guildStickers,
  knownUsers,
  guildRoles,
  guildChannels,
  favoriteGifs,
  favGifsLoading,
  favGifsError,
  onRefreshFavoriteGifs,
  onToggleFavoriteGif,
  onDraftChange,
  onSetMessages,
  onPrependMessages,
  onUpsertMessage,
  onReplaceOptimistic,
  onRemoveMessage,
  onOpenUserProfile,
  onOpenUserMenu,
  onCustomizeUserLocally,
  onBookmarkMessage,
  onOpenBookmarks,
  onOpenInbox,
  onToggleSplitView,
  onCloseSplitPane,
  onRetryQueuedAction,
  onCancelQueuedAction,
  onOfflineActionQueued,
  onDismissDeletedMessage,
  onNotify,
}: ChatViewProps) {
  const [loading, setLoading] = useState(!hasCachedChannel && !isLocked);
  const [backgroundSyncing, setBackgroundSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [scrolledUp, setScrolledUp] = useState(false);

  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(
    () => new Set()
  );

  const toggleBulkSelect = useCallback((id: string) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBulkCopyTranscript = useCallback(() => {
    const picked = messages.filter((m) => selectedMsgIds.has(m.id));
    if (picked.length === 0) return;
    const transcript = picked
      .map(
        (m) =>
          `[${new Date(m.timestamp).toLocaleString()}] ${displayNameOf(m.author)}: ${m.content}`
      )
      .join("\n");
    void navigator.clipboard?.writeText(transcript);
    onNotify?.(`Copied transcript (${picked.length} messages)`);
    setSelectedMsgIds(new Set());
  }, [messages, onNotify, selectedMsgIds]);

  const handleBulkDeleteOwn = useCallback(async () => {
    const own = messages.filter(
      (m) => selectedMsgIds.has(m.id) && m.author.id === currentUser.id
    );
    if (own.length === 0) {
      onNotify?.("No own messages selected to delete");
      return;
    }
    for (const m of own) {
      try {
        await deleteMessage(m.channel_id, m.id);
        onRemoveMessage(m.channel_id, m.id);
      } catch {
        // continue
      }
    }
    setSelectedMsgIds(new Set());
    onNotify?.(`Deleted ${own.length} message(s)`);
  }, [currentUser.id, messages, onNotify, onRemoveMessage, selectedMsgIds]);

  // Message search drawer
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Message[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const [lightbox, setLightbox] = useState<{
    items: LightboxImage[];
    index: number;
  } | null>(null);
  const [downloadToast, setDownloadToast] = useState<string | null>(null);
  const [dragOverFiles, setDragOverFiles] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[] | null>(null);
  const [virtualStart, setVirtualStart] = useState(0);
  const [bookmarkPrompt, setBookmarkPrompt] = useState<{
    msg: Message;
    note: string;
    tag: string;
  } | null>(null);
  const [msgMenu, setMsgMenu] = useState<{
    x: number;
    y: number;
    msg: Message;
  } | null>(null);
  const msgMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!msgMenu) return;
    function onDocDown(e: MouseEvent) {
      if (msgMenuRef.current && !msgMenuRef.current.contains(e.target as Node)) {
        setMsgMenu(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMsgMenu(null);
    }
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [msgMenu]);

  const handleOpenMessageMenu = useCallback(
    (e: ReactMouseEvent, msg: Message) => {
      const x = Math.max(10, Math.min(e.clientX, window.innerWidth - 220));
      const y = Math.max(10, Math.min(e.clientY, window.innerHeight - 280));
      setMsgMenu({ x, y, msg });
    },
    []
  );

  const localThemesOn = isPluginOn(settings, "local_profile_themes");
  const showCopyId =
    settings.advanced.developerMode || isPluginOn(settings, "quick_id_copy");

  const listRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const stickToBottomRef = useRef(true);
  const pendingScrollAdjustRef = useRef<number | null>(null);
  const pendingRestoreScrollRef = useRef<number | null>(null);
  const loadedChannelRef = useRef<string | null>(null);

  const mentionCandidates = useMemo(() => {
    const map = new Map<string, UserSummary>();
    for (const u of knownUsers) {
      map.set(u.id, u);
    }
    for (const m of messages) {
      map.set(m.author.id, m.author);
      for (const mu of m.mentions ?? []) {
        map.set(mu.id, mu);
      }
    }
    return Array.from(map.values());
  }, [knownUsers, messages]);

  const userLookup = useMemo(() => {
    const map = new Map<string, string>();
    map.set(
      currentUser.id,
      resolveEffectiveUser(currentUser, profileOverrides, localThemesOn)
        .displayName
    );
    for (const u of mentionCandidates) {
      map.set(
        u.id,
        resolveEffectiveUser(u, profileOverrides, localThemesOn).displayName
      );
    }
    return map;
  }, [currentUser, mentionCandidates, profileOverrides, localThemesOn]);

  const roleLookup = useMemo(() => {
    const map = new Map<string, GuildRole>();
    for (const r of guildRoles) {
      map.set(r.id, r);
    }
    return map;
  }, [guildRoles]);

  const channelLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of guildChannels) {
      map.set(ch.id, ch.name);
    }
    return map;
  }, [guildChannels]);

  const renderCtx = useMemo<RenderLookupContext>(
    () => ({
      userLookup,
      roleLookup,
      channelLookup,
      showRoleColors: settings.declutter.showRoleColors,
      revealSpoilersOnHover: settings.textMedia.revealSpoilersOnHover,
    }),
    [
      userLookup,
      roleLookup,
      channelLookup,
      settings.declutter.showRoleColors,
      settings.textMedia.revealSpoilersOnHover,
    ]
  );

  const favoriteGifUrls = useMemo(() => {
    const set = new Set<string>();
    for (const g of favoriteGifs ?? []) {
      set.add(g.send_url);
      set.add(g.preview_url);
    }
    return set;
  }, [favoriteGifs]);

  const syncChannel = useCallback(
    async (
      targetChannelId: string,
      alreadyCached: boolean,
      forceFetch = false
    ) => {
      setLoadError(null);
      setHasMore(true);
      stickToBottomRef.current = true;

      let showedCached = alreadyCached;
      const loggerEnabled = isPluginOn(settings, "message_logger");
      if (!showedCached) {
        setLoading(true);
        const rustCached = await getCachedMessages(
          targetChannelId,
          loggerEnabled
        ).catch(() => null);
        if (loadedChannelRef.current !== targetChannelId) return;
        if (rustCached && rustCached.length > 0) {
          onSetMessages(targetChannelId, rustCached);
          setLoading(false);
          showedCached = true;
          // Rust cache from hover-prefetch counts as freshly synced!
          if (!channelLastSyncedAt.has(targetChannelId)) {
            channelLastSyncedAt.set(targetChannelId, Date.now());
          }
        }
      } else {
        setLoading(false);
      }

      // Skip redundant HTTP fetch if channel was synced <15s ago and live Gateway keeps it fresh.
      const lastSync = channelLastSyncedAt.get(targetChannelId) ?? 0;
      if (
        !forceFetch &&
        showedCached &&
        gatewayConnected &&
        Date.now() - lastSync < FRESH_SYNC_WINDOW_MS
      ) {
        setBackgroundSyncing(false);
        return;
      }

      if (showedCached) {
        setBackgroundSyncing(true);
      }

      try {
        const fetched = await getMessages(targetChannelId);
        if (loadedChannelRef.current !== targetChannelId) return;
        channelLastSyncedAt.set(targetChannelId, Date.now());
        onSetMessages(targetChannelId, fetched);
        setHasMore(fetched.length >= 50);
      } catch (err) {
        if (loadedChannelRef.current !== targetChannelId) return;
        if (!showedCached) {
          setLoadError(formatError(err));
        } else {
          setSendError(formatError(err));
        }
      } finally {
        if (loadedChannelRef.current === targetChannelId) {
          setLoading(false);
          setBackgroundSyncing(false);
        }
      }
    },
    [gatewayConnected, onSetMessages]
  );

  useEffect(() => {
    loadedChannelRef.current = channelId;
    const savedReply = channelReplyTargets.get(channelId) ?? null;
    setReplyingTo(savedReply);
    setEditingId(null);
    setConfirmDeleteId(null);
    setSendError(null);
    const savedScroll = channelScrollPositions.get(channelId);
    stickToBottomRef.current = savedScroll ? savedScroll.atBottom : true;
    pendingRestoreScrollRef.current =
      savedScroll && !savedScroll.atBottom ? savedScroll.scrollTop : null;
    setScrolledUp(savedScroll ? !savedScroll.atBottom : false);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchNote(null);
    if (isLocked) {
      setLoading(false);
      setLoadError(null);
      return;
    }
    void syncChannel(channelId, hasCachedChannel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, isLocked]);

  // Persist active reply target per channel so switching tabs/channels never loses context.
  useEffect(() => {
    if (replyingTo) {
      channelReplyTargets.set(channelId, replyingTo);
    } else {
      channelReplyTargets.delete(channelId);
    }
  }, [channelId, replyingTo]);

  // Ctrl+F / Cmd+F shortcut opens in-channel message search.
  useEffect(() => {
    if (isLocked) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
      } else if (e.key === "Escape" && searchOpen) {
        setSearchOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLocked, searchOpen]);

  // Debounced message search via Discord search API with instant local fallback.
  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearchNote(null);
      setSearchLoading(false);
      return;
    }

    const lower = q.toLowerCase();
    const localMatches = [...messages]
      .reverse()
      .filter(
        (m) =>
          m.content.toLowerCase().includes(lower) ||
          displayNameOf(m.author).toLowerCase().includes(lower)
      );
    setSearchResults(localMatches);

    let cancelled = false;
    // Instant SQLite FTS5 search (<2ms) across all cached history in this channel!
    void searchLocalMessages(q, channelId, 30)
      .then((ftsHits) => {
        if (cancelled || ftsHits.length === 0) return;
        const ftsMsgs = ftsHits.map((h) => h.message);
        setSearchResults(ftsMsgs);
        setSearchNote("Instant SQLite FTS5 index");
      })
      .catch(() => {});

    const timer = window.setTimeout(() => {
      setSearchLoading(true);
      void searchMessages(guildId, channelId, q)
        .then((remote) => {
          if (cancelled) return;
          if (remote.length > 0) {
            setSearchResults(remote);
            setSearchNote(null);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery, guildId, channelId, messages]);

  function handleJumpToTop() {
    const el = listRef.current;
    if (!el) return;
    stickToBottomRef.current = false;
    pendingRestoreScrollRef.current = null;
    if (el.scrollTop > 40) {
      el.scrollTo({ top: 0, behavior: "smooth" });
    } else if (hasMore && !loadingOlder && !loading && messages.length > 0) {
      onNotify?.("Loading older messages…");
      void handleLoadOlder();
    } else if (!hasMore) {
      onNotify?.("Reached the start of this conversation");
    }
  }

  function handleJumpToPresent() {
    const el = listRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setScrolledUp(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  function scrollAndHighlightMessage(msgId: string) {
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector(
        `[data-message-id="${CSS.escape(msgId)}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        setHighlightedMsgId(msgId);
        window.setTimeout(
          () => setHighlightedMsgId((curr) => (curr === msgId ? null : curr)),
          2200
        );
      }
    });
  }

  async function handleJumpToMessage(msgId: string) {
    const inDom = messages.some((m) => m.id === msgId);
    if (inDom) {
      scrollAndHighlightMessage(msgId);
      setSearchOpen(false);
      return;
    }

    // Load surrounding history around older search hits so Jump ALWAYS works!
    setBackgroundSyncing(true);
    onNotify?.("Jumping to message in history…");
    try {
      const around = await getMessagesAround(channelId, msgId);
      if (loadedChannelRef.current !== channelId) return;
      if (around.length > 0) {
        stickToBottomRef.current = false;
        onSetMessages(channelId, around);
        setScrolledUp(true);
        setSearchOpen(false);
        window.setTimeout(() => scrollAndHighlightMessage(msgId), 60);
      }
    } catch (err) {
      setSendError(formatError(err));
    } finally {
      setBackgroundSyncing(false);
    }
  }

  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;

    if (pendingScrollAdjustRef.current !== null) {
      const prevScrollHeight = pendingScrollAdjustRef.current;
      pendingScrollAdjustRef.current = null;
      el.scrollTop = el.scrollHeight - prevScrollHeight;
      return;
    }

    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else if (pendingRestoreScrollRef.current !== null && messages.length > 0) {
      el.scrollTop = pendingRestoreScrollRef.current;
      pendingRestoreScrollRef.current = null;
    }
  }, [messages, channelId]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom < 80;
    stickToBottomRef.current = atBottom;
    setScrolledUp(distanceFromBottom > 240);
    channelScrollPositions.set(channelId, {
      scrollTop: el.scrollTop,
      atBottom,
    });

    if (messages.length > VIRTUALIZE_THRESHOLD) {
      const approxIdx = Math.max(0, Math.floor(el.scrollTop / EST_ROW_HEIGHT) - 24);
      setVirtualStart((prev) => (Math.abs(prev - approxIdx) > 10 ? approxIdx : prev));
    } else if (virtualStart !== 0) {
      setVirtualStart(0);
    }

    if (
      el.scrollTop < 40 &&
      hasMore &&
      !loadingOlder &&
      !loading &&
      messages.length > 0
    ) {
      void handleLoadOlder();
    }
  }

  async function handleLoadOlder() {
    if (loadingOlder || !hasMore || messages.length === 0) return;
    const oldest = messages.find((m) => !m.pending);
    if (!oldest) return;
    const el = listRef.current;
    setLoadingOlder(true);
    try {
      const older = await getMessages(channelId, oldest.id);
      if (loadedChannelRef.current !== channelId) return;
      if (el) {
        pendingScrollAdjustRef.current = el.scrollHeight;
      }
      if (older.length > 0) {
        onPrependMessages(channelId, older);
      }
      setHasMore(older.length >= 50);
    } catch (err) {
      setSendError(formatError(err));
    } finally {
      setLoadingOlder(false);
    }
  }

  const handleSend = useCallback(
    async (content: string, files: UploadFile[]): Promise<boolean> => {
      if (sending) return false;
      setSending(true);
      setSendError(null);
      const replyTarget = replyingTo;
      const replyId = replyTarget?.id ?? null;

      const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const optimistic: Message = {
        id: tempId,
        channel_id: channelId,
        guild_id: guildId,
        author: {
          id: currentUser.id,
          username: currentUser.username,
          global_name: currentUser.global_name,
          discriminator: currentUser.discriminator,
          avatar_url: currentUser.avatar_url,
        },
        content:
          content ||
          (files.length > 0
            ? `Uploading ${files.map((f) => f.filename).join(", ")}…`
            : ""),
        timestamp: new Date().toISOString(),
        edited_timestamp: null,
        attachments: [],
        embeds: [],
        reactions: [],
        stickers: [],
        referenced_message: replyTarget
          ? {
              id: replyTarget.id,
              author_name: displayNameOf(replyTarget.author),
              author_avatar_url: replyTarget.author.avatar_url,
              content: replyTarget.content,
            }
          : null,
        pending: true,
      };

      stickToBottomRef.current = true;
      setReplyingTo(null);
      const offlineQueueOn = isPluginOn(settings, "offline_action_queue");
      if (isOffline && offlineQueueOn && files.length === 0) {
        try {
          const action = await enqueueOfflineAction({
            actionType: "send_message",
            channelId,
            payload: { content, replyToMessageId: replyId },
            tempId,
          });
          onUpsertMessage({
            ...optimistic,
            pending: false,
            queuedOffline: true,
            queuedActionId: action.id,
          });
          onOfflineActionQueued?.();
          onNotify?.("Offline: message queued to send automatically on reconnect");
          setSending(false);
          return true;
        } catch (qErr) {
          setSendError(formatError(qErr));
          setSending(false);
          return false;
        }
      }

      onUpsertMessage(optimistic);

      try {
        const sent =
          files.length > 0
            ? await sendMessageWithFiles(channelId, content, files, replyId)
            : await sendMessage(channelId, content, replyId);
        onReplaceOptimistic(tempId, sent);
        return true;
      } catch (err) {
        const errMsg = formatError(err);
        if (
          offlineQueueOn &&
          files.length === 0 &&
          /reach discord|timed out|offline|network/i.test(errMsg)
        ) {
          try {
            const action = await enqueueOfflineAction({
              actionType: "send_message",
              channelId,
              payload: { content, replyToMessageId: replyId },
              tempId,
            });
            onUpsertMessage({
              ...optimistic,
              pending: false,
              queuedOffline: true,
              queuedActionId: action.id,
            });
            onOfflineActionQueued?.();
            onNotify?.("Connection lost — queued message for auto-retry");
            return true;
          } catch {
            // Fall through to error banner
          }
        }
        onRemoveMessage(channelId, tempId);
        if (replyTarget) setReplyingTo(replyTarget);
        setSendError(errMsg);
        return false;
      } finally {
        setSending(false);
      }
    },
    [
      channelId,
      currentUser,
      guildId,
      isOffline,
      onNotify,
      onOfflineActionQueued,
      onRemoveMessage,
      onReplaceOptimistic,
      onUpsertMessage,
      replyingTo,
      sending,
      settings,
    ]
  );

  const handleSendVoice = useCallback(
    async (audioBase64: string, durationSecs: number, waveform: number[]) => {
      if (sending) return;
      setSending(true);
      setSendError(null);
      const replyTarget = replyingTo;
      const replyId = replyTarget?.id ?? null;
      const tempId = `optimistic-voice-${Date.now()}`;
      stickToBottomRef.current = true;
      setReplyingTo(null);
      onUpsertMessage({
        id: tempId,
        channel_id: channelId,
        guild_id: guildId,
        author: {
          id: currentUser.id,
          username: currentUser.username,
          global_name: currentUser.global_name,
          discriminator: currentUser.discriminator,
          avatar_url: currentUser.avatar_url,
        },
        content: `Sending voice message (${formatDuration(durationSecs)})…`,
        timestamp: new Date().toISOString(),
        edited_timestamp: null,
        flags: 8192,
        attachments: [],
        embeds: [],
        reactions: [],
        stickers: [],
        referenced_message: null,
        pending: true,
      });

      try {
        const sent = await sendVoiceMessage({
          channelId,
          audioBase64,
          durationSecs,
          waveform,
          replyToMessageId: replyId,
        });
        onReplaceOptimistic(tempId, sent);
        onNotify?.("Voice message sent");
      } catch (err) {
        onRemoveMessage(channelId, tempId);
        if (replyTarget) setReplyingTo(replyTarget);
        setSendError(formatError(err));
      } finally {
        setSending(false);
      }
    },
    [
      channelId,
      currentUser,
      guildId,
      onNotify,
      onRemoveMessage,
      onReplaceOptimistic,
      onUpsertMessage,
      replyingTo,
      sending,
    ]
  );

  const handleEditLastMessage = useCallback(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.author.id === currentUser.id && !m.pending && !m.queuedOffline && m.content) {
        setEditingId(m.id);
        setEditDraft(m.content);
        return;
      }
    }
  }, [messages, currentUser.id]);

  const handleSendSticker = useCallback(
    async (sticker: GuildSticker) => {
      if (sending) return;
      setSending(true);
      setSendError(null);
      const replyId = replyingTo?.id ?? null;
      setReplyingTo(null);
      try {
        const sent = await sendSticker(channelId, sticker.id, replyId);
        onUpsertMessage(sent);
      } catch (err) {
        const msg = formatError(err);
        // If Discord blocks cross-server sticker without Nitro (PNG/APNG/GIF), fall back cleanly to 160px CDN image link.
        if (
          sticker.format_type !== 3 &&
          sticker.guild_id &&
          sticker.guild_id !== guildId
        ) {
          try {
            const fallback = await sendMessage(channelId, sticker.url, replyId);
            onUpsertMessage(fallback);
            onNotify?.("Sent external sticker as image link");
            return;
          } catch {
            // Fall through to showing original error.
          }
        }
        setSendError(msg);
      } finally {
        setSending(false);
      }
    },
    [channelId, guildId, onNotify, onUpsertMessage, replyingTo, sending]
  );

  const handleStartEdit = useCallback((msg: Message) => {
    setEditingId(msg.id);
    setEditDraft(msg.content);
    setConfirmDeleteId(null);
    setSendError(null);
  }, []);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleSubmitEdit = useCallback(
    async (msg: Message) => {
      if (editBusy) return;
      const trimmed = editDraft.trim();
      if (!trimmed) return;
      if (trimmed === msg.content) {
        setEditingId(null);
        return;
      }

      setEditBusy(true);
      setSendError(null);
      try {
        const updated = await editMessage(channelId, msg.id, trimmed);
        onUpsertMessage(updated);
        setEditingId(null);
      } catch (err) {
        setSendError(formatError(err));
      } finally {
        setEditBusy(false);
      }
    },
    [channelId, editBusy, editDraft, onUpsertMessage]
  );

  const handleConfirmDelete = useCallback(
    async (msg: Message) => {
      setConfirmDeleteId(null);
      setSendError(null);
      try {
        await deleteMessage(channelId, msg.id);
        onRemoveMessage(channelId, msg.id);
      } catch (err) {
        setSendError(formatError(err));
      }
    },
    [channelId, onRemoveMessage]
  );

  const handleReply = useCallback((msg: Message) => {
    setReplyingTo(msg);
  }, []);

  const handleRequestDelete = useCallback((id: string) => {
    setConfirmDeleteId(id);
  }, []);

  const handleToggleReaction = useCallback(
    (msg: Message, reaction: MessageReaction) => {
      const add = !reaction.me;
      void toggleReaction(
        msg.channel_id,
        msg.id,
        reaction.emoji_name,
        reaction.emoji_id,
        add
      ).catch((err) => {
        setSendError(formatError(err));
      });
    },
    []
  );

  const handleOpenLightbox = useCallback(
    (items: LightboxImage[], startIndex: number) => {
      setLightbox({ items, index: startIndex });
    },
    []
  );

  const handleDownloadFile = useCallback((url: string, filename: string) => {
    void downloadMediaFile({ url, filename })
      .then((savedPath) => {
        setDownloadToast(`Saved to ${savedPath}`);
        window.setTimeout(() => setDownloadToast(null), 3200);
      })
      .catch((err) => setSendError(formatError(err)));
  }, []);

  const typingLine = useMemo(() => {
    if (typingNames.length === 0) return null;
    if (typingNames.length === 1) return `${typingNames[0]} is typing…`;
    if (typingNames.length === 2) {
      return `${typingNames[0]} and ${typingNames[1]} are typing…`;
    }
    return "Several people are typing…";
  }, [typingNames]);

  function handleDragOverPane(e: ReactDragEvent<HTMLElement>) {
    if (isLocked) return;
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!dragOverFiles) setDragOverFiles(true);
    }
  }

  function handleDragLeavePane(e: ReactDragEvent<HTMLElement>) {
    if (e.currentTarget === e.target) {
      setDragOverFiles(false);
    }
  }

  function handleDropPane(e: ReactDragEvent<HTMLElement>) {
    setDragOverFiles(false);
    if (isLocked) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      setDroppedFiles(files);
    }
  }

  // Virtualized windowing kicks in for long timelines (>160 messages) to stay locked at 60fps.
  const isVirtualized = messages.length > VIRTUALIZE_THRESHOLD;
  const visibleSliceStart = isVirtualized
    ? Math.max(0, Math.min(virtualStart, messages.length - 110))
    : 0;
  const visibleSliceEnd = isVirtualized
    ? Math.min(messages.length, visibleSliceStart + 130)
    : messages.length;
  const topSpacerPx = isVirtualized ? visibleSliceStart * EST_ROW_HEIGHT : 0;
  const bottomSpacerPx = isVirtualized
    ? Math.max(0, (messages.length - visibleSliceEnd) * EST_ROW_HEIGHT)
    : 0;
  const renderedMessages = isVirtualized
    ? messages.slice(visibleSliceStart, visibleSliceEnd)
    : messages;

  const filtersEnabled = isPluginOn(settings, "keyword_highlights");
  const highlightWords = useMemo(
    () =>
      filtersEnabled
        ? settings.chatFilters.highlightKeywords
            .map((w) => w.trim().toLowerCase())
            .filter(Boolean)
        : [],
    [filtersEnabled, settings.chatFilters.highlightKeywords]
  );
  const muteWords = useMemo(
    () =>
      filtersEnabled
        ? settings.chatFilters.mutePatterns
            .map((w) => w.trim().toLowerCase())
            .filter(Boolean)
        : [],
    [filtersEnabled, settings.chatFilters.mutePatterns]
  );

  return (
    <section
      className={
        isSplitPane
          ? "main-pane chat-pane chat-pane-split"
          : "main-pane chat-pane"
      }
      data-edit-zone="chat-surface"
      aria-label={title}
      onDragOver={handleDragOverPane}
      onDragLeave={handleDragLeavePane}
      onDrop={handleDropPane}
    >
      {dragOverFiles && (
        <div className="chat-drop-overlay" aria-hidden="true">
          <div className="chat-drop-card">
            <IconFile size={24} />
            <strong>
              Drop files to upload to {isChannelHash ? `#${title}` : title}
            </strong>
            <span>Oversized images (&gt;10 MB) auto-compress cleanly</span>
          </div>
        </div>
      )}
      <header className="pane-header chat-header" data-edit-zone="chat-header">
        <div className="chat-header-title">
          {avatarUrl ? (
            <img className="chat-header-avatar" src={avatarUrl} alt="" />
          ) : isLocked ? (
            <span className="chat-header-hash" aria-hidden="true">
              <IconLock size={15} />
            </span>
          ) : isChannelHash ? (
            <span className="chat-header-hash" aria-hidden="true">
              <IconHash size={16} />
            </span>
          ) : isGroupDm ? (
            <span className="chat-header-hash" aria-hidden="true">
              <IconUsers size={16} />
            </span>
          ) : null}
          <span className="chat-title-text">{title}</span>
          {subtitle && (
            <>
              <span className="header-sep" aria-hidden="true" />
              <span className="chat-topic" title={subtitle}>
                {subtitle}
              </span>
            </>
          )}
        </div>

        <div
          className="chat-header-actions"
          data-edit-zone="chat-header-actions"
        >
          {downloadToast && (
            <span className="chat-toast" role="status">
              {downloadToast}
            </span>
          )}
          {!isLocked && settings.declutter.showHeaderActions && (
            <>
              {isPluginOn(settings, "jump_to_top") && (
                <button
                  type="button"
                  className="header-action-btn"
                  onClick={handleJumpToTop}
                  title="Jump to top of conversation"
                >
                  <IconArrowUp size={13} />
                  <span>Top</span>
                </button>
              )}
              <button
                type="button"
                className={
                  searchOpen
                    ? "header-action-btn header-action-active"
                    : "header-action-btn"
                }
                onClick={() => {
                  setSearchOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      requestAnimationFrame(() =>
                        searchInputRef.current?.focus()
                      );
                    }
                    return next;
                  });
                }}
                title="Search messages (Ctrl+F)"
                aria-expanded={searchOpen}
              >
                <IconSearch size={13} />
                <span>Search</span>
              </button>
              {onToggleSplitView && !isSplitPane && (
                <button
                  type="button"
                  className="header-action-btn"
                  onClick={onToggleSplitView}
                  title="Split-View: open a second chat side-by-side (or Shift+Click any channel/DM)"
                >
                  <IconSplit size={13} />
                </button>
              )}
              {onOpenBookmarks && !isSplitPane && (
                <button
                  type="button"
                  className="header-action-btn"
                  onClick={onOpenBookmarks}
                  title="Bookmarks Drawer (Ctrl+B)"
                >
                  <IconBookmark size={13} />
                </button>
              )}
              {onOpenInbox && !isSplitPane && (
                <button
                  type="button"
                  className="header-action-btn"
                  onClick={onOpenInbox}
                  title="Fast Inbox (Ctrl+I)"
                >
                  <IconInbox size={13} />
                </button>
              )}
              {isSplitPane && onCloseSplitPane && (
                <button
                  type="button"
                  className="header-action-btn"
                  onClick={onCloseSplitPane}
                  title="Close Split-View pane"
                >
                  &times; Close Split
                </button>
              )}
            </>
          )}
        </div>
        {!isLocked && (backgroundSyncing || loadingOlder) && (
          <div className="sync-progress-bar" aria-hidden="true" />
        )}
      </header>

      {isLocked ? (
        <div className="locked-channel-pane">
          <div className="locked-channel-icon" aria-hidden="true">
            <IconLock size={24} />
          </div>
          <h2 className="locked-channel-title">#{title}</h2>
          <p className="locked-channel-desc">
            This is a hidden/restricted channel. You can see its name via
            ShowHiddenChannels, but you do not have permission to view its
            messages.
          </p>
          {subtitle && (
            <div className="locked-channel-topic">
              <span className="locked-topic-label">CHANNEL TOPIC</span>
              <p>{subtitle}</p>
            </div>
          )}
        </div>
      ) : (
        <>
          {searchOpen && (
            <div className="chat-search-bar" role="search">
              <div className="chat-search-input-row">
                <input
                  ref={searchInputRef}
                  type="search"
                  className="text-input chat-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search in ${
                    isChannelHash ? `#${title}` : title
                  }…`}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setSearchOpen(false)}
                  aria-label="Close search"
                >
                  ×
                </button>
              </div>
              {searchQuery.trim().length > 0 && (
                <div className="chat-search-results">
                  <div className="chat-search-meta">
                    <span>
                      {searchLoading
                        ? "Searching Discord…"
                        : `${searchResults.length} result${
                            searchResults.length === 1 ? "" : "s"
                          }`}
                    </span>
                    {searchNote && <span>{searchNote}</span>}
                  </div>
                  {searchResults.length === 0 && !searchLoading ? (
                    <div className="chat-search-empty">
                      No matching messages found.
                    </div>
                  ) : (
                    <div className="chat-search-list">
                      {searchResults.slice(0, 25).map((hit) => {
                        const inDom = messages.some((m) => m.id === hit.id);
                        return (
                          <button
                            key={hit.id}
                            type="button"
                            className="chat-search-hit"
                            onClick={() => void handleJumpToMessage(hit.id)}
                          >
                            <div className="chat-search-hit-top">
                              <img
                                className="reply-avatar"
                                src={hit.author.avatar_url}
                                alt=""
                              />
                              <span className="chat-search-hit-author">
                                {displayNameOf(hit.author)}
                              </span>
                              <span className="chat-search-hit-time">
                                {formatTimestamp(hit.timestamp)}
                              </span>
                              <span className="chat-search-jump-tag">
                                {inDom ? "Jump" : "Load & Jump"}
                              </span>
                            </div>
                            <div className="chat-search-hit-text">
                              {hit.content || "(attachment / embed)"}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="chat-body-wrap">
            <div
              className="chat-messages"
              data-edit-zone="message-area"
              ref={listRef}
              onScroll={handleScroll}
              role="log"
              aria-live="polite"
            >
              {loading && messages.length === 0 ? (
                <div className="chat-skeleton-list" aria-busy="true">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="skel-msg-row">
                      <span className="skel-circle skel-circle-md" />
                      <div className="skel-msg-lines">
                        <span className="skel-line skel-w-30" />
                        <span
                          className={
                            i % 2 === 0
                              ? "skel-line skel-w-75"
                              : "skel-line skel-w-60"
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              ) : loadError && messages.length === 0 ? (
                <div className="pane-empty">
                  <p className="empty-error">{loadError}</p>
                  <button
                    type="button"
                    className="btn-subtle"
                    onClick={() => void syncChannel(channelId, false, true)}
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <div className="chat-messages-inner">
                  {hasMore && messages.length >= 50 && (
                    <div className="load-older-wrap">
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() => void handleLoadOlder()}
                        disabled={loadingOlder}
                      >
                        {loadingOlder
                          ? "Loading older…"
                          : "Load older messages"}
                      </button>
                    </div>
                  )}

                  {(!hasMore || messages.length < 50) && (
                    <div className="chat-beginning">
                      {dmPeer ? (
                        <button
                          type="button"
                          className="chat-hero-avatar-btn"
                          onClick={() => onOpenUserProfile(dmPeer, null)}
                          title={`View ${title}'s profile`}
                        >
                          <img
                            className="chat-hero-avatar"
                            src={dmPeer.avatar_url}
                            alt=""
                          />
                        </button>
                      ) : avatarUrl ? (
                        <img
                          className="chat-hero-avatar"
                          src={avatarUrl}
                          alt=""
                        />
                      ) : (
                        <div className="chat-hero-emblem" aria-hidden="true">
                          {isChannelHash ? (
                            <IconHash size={30} />
                          ) : (
                            <IconUsers size={28} />
                          )}
                        </div>
                      )}

                      <h2 className="chat-beginning-title">
                        {isChannelHash ? `Welcome to #${title}` : title}
                      </h2>

                      {dmPeer && (
                        <span className="chat-beginning-handle">
                          {handleOf(dmPeer)}
                        </span>
                      )}

                      <p className="chat-beginning-sub">
                        {dmPeer
                          ? `This is the beginning of your direct message history with ${title}.`
                          : isGroupDm
                          ? `Welcome to the beginning of the ${title} group.`
                          : subtitle
                          ? subtitle
                          : `This is the start of the #${title} channel.`}
                      </p>

                      {dmPeer && (
                        <div className="chat-beginning-actions">
                          <button
                            type="button"
                            className="btn-subtle btn-compact"
                            onClick={() => onOpenUserProfile(dmPeer, null)}
                          >
                            View Profile
                          </button>
                        </div>
                      )}

                      {messages.length > 0 && (
                        <div className="chat-beginning-rule" aria-hidden="true" />
                      )}
                    </div>
                  )}

                  {topSpacerPx > 0 && (
                    <div
                      style={{ height: topSpacerPx, flexShrink: 0 }}
                      aria-hidden="true"
                    />
                  )}

                  {renderedMessages.map((msg, localIdx) => {
                    const index = visibleSliceStart + localIdx;
                    if (ignoredUserIds?.has(msg.author.id)) {
                      return (
                        <div
                          key={msg.id}
                          className="msg-ignored-row"
                          data-message-id={msg.id}
                        >
                          1 message from ignored user (
                          {displayNameOf(msg.author)})
                        </div>
                      );
                    }
                    const isMentioned =
                      Boolean(msg.mention_everyone) ||
                      (msg.mentions?.some((u) => u.id === currentUser.id) ??
                        false) ||
                      msg.content.includes(`<@${currentUser.id}>`) ||
                      msg.content.includes(`<@!${currentUser.id}>`) ||
                      /\B@(?:everyone|here)\b/.test(msg.content);

                    const lowerContent =
                      highlightWords.length > 0 || muteWords.length > 0
                        ? msg.content.toLowerCase()
                        : "";
                    const isKeywordHit =
                      highlightWords.length > 0 &&
                      msg.author.id !== currentUser.id &&
                      highlightWords.some((w) => lowerContent.includes(w));
                    const isNoiseHit =
                      muteWords.length > 0 &&
                      msg.author.id !== currentUser.id &&
                      muteWords.some((w) => lowerContent.includes(w));

                    return (
                      <MessageRow
                        key={msg.id}
                        msg={msg}
                        grouped={shouldGroupWithPrevious(
                          messages[index - 1],
                          msg
                        )}
                        isOwn={msg.author.id === currentUser.id}
                        isMentioned={isMentioned}
                        isHighlighted={highlightedMsgId === msg.id}
                        isEditing={editingId === msg.id}
                        editDraft={editingId === msg.id ? editDraft : ""}
                        editBusy={editBusy}
                        confirmingDelete={confirmDeleteId === msg.id}
                        settings={settings}
                        profileOverrides={profileOverrides}
                        isDeletedLocally={Boolean(deletedMessageIds[msg.id])}
                        previousEdits={editedMessageHistory[msg.id]}
                        isKeywordHighlighted={isKeywordHit}
                        isNoiseFiltered={isNoiseHit}
                        renderCtx={renderCtx}
                        favoriteGifUrls={favoriteGifUrls}
                        onToggleFavoriteGif={onToggleFavoriteGif}
                        onReply={handleReply}
                        onStartEdit={handleStartEdit}
                        onEditDraftChange={setEditDraft}
                        onSubmitEdit={(m) => void handleSubmitEdit(m)}
                        onCancelEdit={handleCancelEdit}
                        onRequestDelete={handleRequestDelete}
                        onConfirmDelete={(m) => void handleConfirmDelete(m)}
                        onToggleReaction={handleToggleReaction}
                        onOpenLightbox={handleOpenLightbox}
                        onDownloadFile={handleDownloadFile}
                        onOpenUserProfile={onOpenUserProfile}
                        onOpenUserMenu={onOpenUserMenu}
                        onOpenMessageMenu={handleOpenMessageMenu}
                        onRetryQueuedAction={onRetryQueuedAction}
                        onCancelQueuedAction={onCancelQueuedAction}
                        onDismissDeletedMessage={onDismissDeletedMessage}
                        onNotify={onNotify}
                        translatedText={translations[msg.id] ?? null}
                        onDismissTranslation={(id) =>
                          setTranslations((prev) => {
                            const next = { ...prev };
                            delete next[id];
                            return next;
                          })
                        }
                        isBulkSelected={selectedMsgIds.has(msg.id)}
                        onToggleBulkSelect={toggleBulkSelect}
                      />
                    );
                  })}

                  {bottomSpacerPx > 0 && (
                    <div
                      style={{ height: bottomSpacerPx, flexShrink: 0 }}
                      aria-hidden="true"
                    />
                  )}
                </div>
              )}
            </div>

            {scrolledUp && (
              <button
                type="button"
                className="jump-present-pill"
                onClick={handleJumpToPresent}
              >
                <IconArrowDown size={13} />
                <span>Jump to Present</span>
              </button>
            )}

            {selectedMsgIds.size > 0 && (
              <div className="bulk-select-bar" role="toolbar">
                <strong>{selectedMsgIds.size} selected</strong>
                <button
                  type="button"
                  className="btn-subtle btn-compact"
                  onClick={handleBulkCopyTranscript}
                >
                  Copy Transcript
                </button>
                <button
                  type="button"
                  className="btn-subtle btn-compact"
                  onClick={() => void handleBulkDeleteOwn()}
                >
                  Delete Own
                </button>
                <button
                  type="button"
                  className="btn-subtle btn-compact"
                  onClick={() => setSelectedMsgIds(new Set())}
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {settings.declutter.showTypingIndicators && typingLine && (
            <div className="typing-bar" role="status" aria-live="polite">
              <span className="typing-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>{typingLine}</span>
            </div>
          )}

          <MessageComposer
            channelId={channelId}
            guildId={guildId}
            settings={settings}
            placeholder={isChannelHash ? `Message #${title}` : `Message ${title}`}
            draft={draft}
            onDraftChange={(val) => onDraftChange(channelId, val)}
            sending={sending}
            sendError={sendError}
            onDismissError={() => setSendError(null)}
            replyingTo={replyingTo}
            onCancelReply={() => setReplyingTo(null)}
            onReplyLatest={() => {
              if (messages.length > 0) {
                setReplyingTo(messages[messages.length - 1]);
              }
            }}
            customEmojis={customEmojis}
            guildStickers={guildStickers}
            mentionCandidates={mentionCandidates}
            guildRoles={guildRoles}
            renderCtx={renderCtx}
            favoriteGifs={favoriteGifs}
            favGifsLoading={favGifsLoading}
            favGifsError={favGifsError}
            onRefreshFavoriteGifs={onRefreshFavoriteGifs}
            onToggleFavoriteGif={onToggleFavoriteGif}
            onSend={handleSend}
            onSendSticker={handleSendSticker}
            onSendVoiceMessage={handleSendVoice}
            onEditLastMessage={handleEditLastMessage}
            droppedFiles={droppedFiles}
            onDroppedFilesConsumed={() => setDroppedFiles(null)}
            onNotify={onNotify}
          />
        </>
      )}

      {msgMenu && (
        <div
          ref={msgMenuRef}
          className="ctx-menu ctx-menu-discord"
          style={{ left: msgMenu.x, top: msgMenu.y }}
          role="menu"
          aria-label="Message actions"
        >
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              handleReply(msgMenu.msg);
              setMsgMenu(null);
            }}
          >
            Reply
          </button>
          {onBookmarkMessage && !msgMenu.msg.pending && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => {
                setBookmarkPrompt({ msg: msgMenu.msg, note: "", tag: "" });
                setMsgMenu(null);
              }}
            >
              Bookmark Message
            </button>
          )}
          {msgMenu.msg.content && (
            <>
              <button
                type="button"
                role="menuitem"
                className="ctx-item"
                onClick={() => {
                  const m = msgMenu.msg;
                  setMsgMenu(null);
                  const lang = navigator.language?.slice(0, 2) || "en";
                  void translateMessageText(m.content, lang)
                    .then((res) =>
                      setTranslations((prev) => ({ ...prev, [m.id]: res }))
                    )
                    .catch((e) => onNotify?.(formatError(e)));
                }}
              >
                Translate Message
              </button>
              <button
                type="button"
                role="menuitem"
                className="ctx-item"
                onClick={() => {
                  void navigator.clipboard?.writeText(msgMenu.msg.content);
                  onNotify?.("Copied message text");
                  setMsgMenu(null);
                }}
              >
                Copy Text
              </button>
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              toggleBulkSelect(msgMenu.msg.id);
              setMsgMenu(null);
            }}
          >
            {selectedMsgIds.has(msgMenu.msg.id)
              ? "Unselect Message"
              : "Select Message (Bulk)"}
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              const link = `https://discord.com/channels/${
                msgMenu.msg.guild_id ?? "@me"
              }/${msgMenu.msg.channel_id}/${msgMenu.msg.id}`;
              void navigator.clipboard?.writeText(link);
              onNotify?.("Copied message link");
              setMsgMenu(null);
            }}
          >
            Copy Message Link
          </button>
          {msgMenu.msg.author.id === currentUser.id && !msgMenu.msg.pending && (
            <>
              <div className="ctx-divider" />
              <button
                type="button"
                role="menuitem"
                className="ctx-item"
                onClick={() => {
                  handleStartEdit(msgMenu.msg);
                  setMsgMenu(null);
                }}
              >
                Edit Message
              </button>
              <button
                type="button"
                role="menuitem"
                className="ctx-item ctx-item-danger"
                onClick={() => {
                  void handleConfirmDelete(msgMenu.msg);
                  setMsgMenu(null);
                }}
              >
                Delete Message
              </button>
            </>
          )}
          {onCustomizeUserLocally && (
            <>
              <div className="ctx-divider" />
              <button
                type="button"
                role="menuitem"
                className="ctx-item"
                onClick={() => {
                  onCustomizeUserLocally(msgMenu.msg.author);
                  setMsgMenu(null);
                }}
              >
                Customize Author Locally
              </button>
            </>
          )}
          {showCopyId && (
            <>
              <div className="ctx-divider" />
              <button
                type="button"
                role="menuitem"
                className="ctx-item ctx-item-id"
                onClick={() => {
                  void navigator.clipboard?.writeText(msgMenu.msg.id);
                  onNotify?.("Copied Message ID");
                  setMsgMenu(null);
                }}
              >
                <span className="ctx-id-badge" aria-hidden="true">
                  ID
                </span>
                <span>Copy Message ID</span>
              </button>
            </>
          )}
        </div>
      )}

      {bookmarkPrompt && onBookmarkMessage && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Bookmark Message"
          onClick={() => setBookmarkPrompt(null)}
        >
          <form
            className="modal-sheet modal-sheet-sm"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onBookmarkMessage({
                message_id: bookmarkPrompt.msg.id,
                channel_id: bookmarkPrompt.msg.channel_id,
                guild_id: bookmarkPrompt.msg.guild_id,
                channel_name: isChannelHash ? `#${title}` : title,
                author_name: displayNameOf(bookmarkPrompt.msg.author),
                author_avatar: bookmarkPrompt.msg.author.avatar_url,
                content: bookmarkPrompt.msg.content,
                timestamp: bookmarkPrompt.msg.timestamp,
                note: bookmarkPrompt.note.trim(),
                tag: bookmarkPrompt.tag.trim(),
                created_at: Math.floor(Date.now() / 1000),
              });
              setBookmarkPrompt(null);
            }}
          >
            <header className="modal-header">
              <div>
                <h2 className="panel-title">Save Bookmark</h2>
                <p className="panel-desc">
                  Saved locally in SQLite — open anytime with Ctrl+B.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setBookmarkPrompt(null)}
              >
                &times;
              </button>
            </header>
            <div className="settings-field">
              <label className="field-label" htmlFor="bm-tag">
                Tag (optional)
              </label>
              <input
                id="bm-tag"
                type="text"
                className="text-input"
                maxLength={24}
                value={bookmarkPrompt.tag}
                onChange={(e) =>
                  setBookmarkPrompt((p) => (p ? { ...p, tag: e.target.value } : null))
                }
                placeholder="e.g. dev, quotes, links"
                autoFocus
              />
            </div>
            <div className="settings-field">
              <label className="field-label" htmlFor="bm-note">
                Short Note (optional)
              </label>
              <input
                id="bm-note"
                type="text"
                className="text-input"
                value={bookmarkPrompt.note}
                onChange={(e) =>
                  setBookmarkPrompt((p) => (p ? { ...p, note: e.target.value } : null))
                }
                placeholder="Why did you save this?"
              />
            </div>
            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={() => setBookmarkPrompt(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn-cta btn-cta-sm">
                Save Bookmark
              </button>
            </footer>
          </form>
        </div>
      )}

      {lightbox && (
        <MediaLightbox
          items={lightbox.items}
          initialIndex={lightbox.index}
          allowEditor={isPluginOn(settings, "image_editor")}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
}
