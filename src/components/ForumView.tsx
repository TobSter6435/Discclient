import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  ForumPostSummary,
  createForumPost,
  formatError,
  getForumPosts,
} from "../lib/api";

interface ForumViewProps {
  guildId: string;
  channelId: string;
  channelName: string;
  topic?: string | null;
  onOpenThread: (threadId: string) => void;
  onNotify: (msg: string) => void;
}

export function ForumView({
  guildId,
  channelId,
  channelName,
  topic,
  onOpenThread,
  onNotify,
}: ForumViewProps) {
  const [posts, setPosts] = useState<ForumPostSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"activity" | "created">("activity");
  const [newOpen, setNewOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void getForumPosts(guildId, channelId)
      .then((list) => {
        if (!cancelled) setPosts(list);
      })
      .catch((e) => {
        if (!cancelled) onNotify(formatError(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [guildId, channelId, onNotify]);

  const visiblePosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? posts.filter((p) => p.name.toLowerCase().includes(q))
      : posts;
    return [...filtered].sort((a, b) => {
      if (sortBy === "created") {
        return (b.created_at ?? b.id).localeCompare(a.created_at ?? a.id);
      }
      return (b.last_message_id ?? b.id).localeCompare(a.last_message_id ?? a.id);
    });
  }, [posts, search, sortBy]);

  async function handleCreatePost(e: FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || !newContent.trim() || creating) return;
    setCreating(true);
    try {
      await createForumPost({
        forumChannelId: channelId,
        title: newTitle.trim(),
        content: newContent.trim(),
        appliedTags: [],
      });
      setNewTitle("");
      setNewContent("");
      setNewOpen(false);
      onNotify("Forum post created!");
      const refreshed = await getForumPosts(guildId, channelId);
      setPosts(refreshed);
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className="chat-view">
      <header className="chat-header">
        <div className="chat-header-title">
          <strong># {channelName}</strong>
          {topic && <span className="chat-topic">{topic}</span>}
        </div>
        <div className="admin-inline-row">
          <input
            className="text-input"
            style={{ width: 190, height: 28, fontSize: 12 }}
            placeholder="Search posts…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="text-input"
            style={{ height: 28, fontSize: 12 }}
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as "activity" | "created")
            }
          >
            <option value="activity">Latest Activity</option>
            <option value="created">Newest Created</option>
          </select>
          <button
            type="button"
            className="btn-cta btn-compact"
            onClick={() => setNewOpen((v) => !v)}
          >
            {newOpen ? "Cancel" : "+ New Post"}
          </button>
        </div>
      </header>

      <div className="settings-scroll" style={{ padding: 16 }}>
        {newOpen && (
          <form
            className="settings-card modal-form"
            style={{ marginBottom: 14 }}
            onSubmit={(e) => void handleCreatePost(e)}
          >
            <input
              className="text-input"
              placeholder="Post Title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              required
            />
            <textarea
              className="text-input"
              rows={3}
              placeholder="Write your initial post message…"
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              required
            />
            <button type="submit" className="btn-cta" disabled={creating}>
              {creating ? "Publishing…" : "Publish Post"}
            </button>
          </form>
        )}

        {loading ? (
          <p className="settings-card-desc">Loading forum posts…</p>
        ) : visiblePosts.length === 0 ? (
          <p className="settings-card-desc">No forum posts found.</p>
        ) : (
          <div className="settings-list">
            {visiblePosts.map((post) => (
              <button
                key={post.id}
                type="button"
                className="template-card"
                onClick={() => onOpenThread(post.id)}
              >
                <strong>
                  {post.name} {post.archived ? "(Archived)" : ""}
                </strong>
                <span>
                  {post.message_count} replies · {post.member_count} participants
                  {post.created_at
                    ? ` · ${new Date(post.created_at).toLocaleDateString()}`
                    : ""}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
