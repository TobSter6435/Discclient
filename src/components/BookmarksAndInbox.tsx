import { FormEvent, useEffect, useState } from "react";
import {
  BookmarkEntry,
  Message,
  formatError,
  listBookmarks,
  removeBookmark,
  sendMessage,
} from "../lib/api";
import { IconBookmark, IconInbox, IconSearch, IconTrash } from "./Icons";

// --- Local SQLite Bookmarks Drawer (Ctrl+B) ---

interface BookmarksDrawerProps {
  onJumpToBookmark: (entry: BookmarkEntry) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function BookmarksDrawer({
  onJumpToBookmark,
  onClose,
  onNotify,
}: BookmarksDrawerProps) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<BookmarkEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void listBookmarks(query.trim() || null)
        .then((res) => {
          if (!cancelled) setItems(res);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleRemove(msgId: string) {
    setItems((prev) => prev.filter((b) => b.message_id !== msgId));
    try {
      await removeBookmark(msgId);
      onNotify("Removed bookmark");
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Message Bookmarks"
      onClick={onClose}
    >
      <aside className="side-drawer" onClick={(e) => e.stopPropagation()}>
        <header className="side-drawer-head">
          <div className="side-drawer-title-row">
            <IconBookmark size={16} filled />
            <h2>Bookmarks</h2>
            <span className="settings-nav-badge">{items.length}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close bookmarks"
          >
            &times;
          </button>
        </header>

        <div className="side-drawer-search">
          <IconSearch size={14} className="plugin-search-icon" />
          <input
            type="search"
            className="text-input plugin-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search bookmarks, notes, tags…"
            autoFocus
          />
        </div>

        <div className="side-drawer-scroll">
          {loading && items.length === 0 ? (
            <p className="sidebar-empty">Loading bookmarks…</p>
          ) : items.length === 0 ? (
            <div className="sidebar-empty">
              <p>
                No bookmarks yet. Right-click any message in chat and select{" "}
                <strong>Bookmark</strong>.
              </p>
            </div>
          ) : (
            items.map((b) => (
              <div className="drawer-card" key={b.message_id}>
                <div className="drawer-card-top">
                  <img
                    className="reply-avatar"
                    src={b.author_avatar}
                    alt=""
                    loading="lazy"
                  />
                  <strong className="drawer-card-author">{b.author_name}</strong>
                  <span className="drawer-card-channel">{b.channel_name}</span>
                  {b.tag && <span className="local-badge-chip local-badge-chip-sm">{b.tag}</span>}
                </div>
                <p className="drawer-card-body">
                  {b.content || "(attachment / embed)"}
                </p>
                {b.note && <p className="drawer-card-note">Note: {b.note}</p>}
                <div className="drawer-card-actions">
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() => {
                      onJumpToBookmark(b);
                      onClose();
                    }}
                  >
                    Jump to Message
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void handleRemove(b.message_id)}
                    title="Remove bookmark"
                    aria-label="Remove bookmark"
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}

// --- Unified Fast Inbox Drawer (Ctrl+I) with Inline Quick-Reply ---

export interface InboxItem {
  id: string;
  channelId: string;
  guildId: string | null;
  channelLabel: string;
  authorName: string;
  authorAvatar: string;
  content: string;
  timestamp: string;
  mentionCount: number;
  messageId: string | null;
}

interface FastInboxDrawerProps {
  items: InboxItem[];
  onOpenChannel: (channelId: string, guildId: string | null) => void;
  onMarkRead: (channelId: string, messageId: string | null) => void;
  onQuickReplySent: (msg: Message) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function FastInboxDrawer({
  items,
  onOpenChannel,
  onMarkRead,
  onQuickReplySent,
  onClose,
  onNotify,
}: FastInboxDrawerProps) {
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleQuickReply(e: FormEvent, item: InboxItem) {
    e.preventDefault();
    const text = (replyDrafts[item.id] ?? "").trim();
    if (!text || sendingId) return;
    setSendingId(item.id);
    try {
      const sent = await sendMessage(item.channelId, text, item.messageId);
      setReplyDrafts((prev) => ({ ...prev, [item.id]: "" }));
      onQuickReplySent(sent);
      onMarkRead(item.channelId, sent.id);
      onNotify(`Replied to ${item.channelLabel}`);
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setSendingId(null);
    }
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Fast Inbox"
      onClick={onClose}
    >
      <aside className="side-drawer" onClick={(e) => e.stopPropagation()}>
        <header className="side-drawer-head">
          <div className="side-drawer-title-row">
            <IconInbox size={16} />
            <h2>Fast Inbox</h2>
            <span className="settings-nav-badge">{items.length}</span>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close inbox"
          >
            &times;
          </button>
        </header>

        <div className="side-drawer-scroll">
          {items.length === 0 ? (
            <div className="sidebar-empty">
              <p>All caught up — no unread DMs or mentions.</p>
            </div>
          ) : (
            items.map((item) => (
              <div className="drawer-card" key={item.id}>
                <div className="drawer-card-top">
                  <img
                    className="reply-avatar"
                    src={item.authorAvatar}
                    alt=""
                    loading="lazy"
                  />
                  <strong className="drawer-card-author">
                    {item.authorName}
                  </strong>
                  <span className="drawer-card-channel">
                    {item.channelLabel}
                  </span>
                  {item.mentionCount > 0 && (
                    <span className="count-pill count-pill-mention">
                      {item.mentionCount}
                    </span>
                  )}
                </div>

                <p className="drawer-card-body">
                  {item.content || "Unread conversation"}
                </p>

                <form
                  className="inbox-reply-form"
                  onSubmit={(e) => void handleQuickReply(e, item)}
                >
                  <input
                    type="text"
                    className="text-input inbox-reply-input"
                    value={replyDrafts[item.id] ?? ""}
                    onChange={(e) =>
                      setReplyDrafts((prev) => ({
                        ...prev,
                        [item.id]: e.target.value,
                      }))
                    }
                    placeholder={`Quick reply to ${item.channelLabel}…`}
                    disabled={sendingId === item.id}
                  />
                  <button
                    type="submit"
                    className="btn-cta btn-cta-xs"
                    disabled={
                      sendingId === item.id ||
                      !(replyDrafts[item.id] ?? "").trim()
                    }
                  >
                    {sendingId === item.id ? "…" : "Send"}
                  </button>
                </form>

                <div className="drawer-card-actions">
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() => {
                      onOpenChannel(item.channelId, item.guildId);
                      onClose();
                    }}
                  >
                    Open Chat
                  </button>
                  <button
                    type="button"
                    className="discreet-link"
                    onClick={() => onMarkRead(item.channelId, item.messageId)}
                  >
                    Mark Read
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
