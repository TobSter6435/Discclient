import { useEffect, useMemo, useState } from "react";
import {
  LocalWrappedStats,
  exportChannelArchive,
  formatError,
  getLocalWrappedStats,
} from "../lib/api";
import { IconClose } from "./Icons";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

export function CommandPaletteModal({
  commands,
  onClose,
}: {
  commands: PaletteCommand[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => setIndex(0), [query]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card palette-modal" onClick={(e) => e.stopPropagation()}>
        <input
          className="text-input palette-input"
          placeholder="Type a command (e.g., Theme, Visual Editor, Mute, Export, Stats)…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onClose();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              setIndex((i) => Math.min(filtered.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIndex((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter" && filtered[index]) {
              e.preventDefault();
              filtered[index].run();
              onClose();
            }
          }}
          autoFocus
        />
        <div className="palette-list">
          {filtered.length === 0 ? (
            <p className="settings-card-desc" style={{ padding: 12 }}>
              No matching commands.
            </p>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                className={`palette-row ${idx === index ? "is-active" : ""}`}
                onMouseEnter={() => setIndex(idx)}
                onClick={() => {
                  cmd.run();
                  onClose();
                }}
              >
                <span className="palette-row-left">
                  <span className="scope-badge scope-badge-local">
                    {cmd.category}
                  </span>
                  <strong>{cmd.label}</strong>
                </span>
                {cmd.shortcut && <kbd className="palette-kbd">{cmd.shortcut}</kbd>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

const SHORTCUT_GROUPS = [
  {
    group: "Navigation & Tabs",
    items: [
      ["Ctrl+K", "Quick Switcher (Jump to any DM, server, or channel)"],
      ["Ctrl+Shift+P", "Global Command Palette"],
      ["Ctrl+/", "Keyboard Shortcut Cheat Sheet"],
      ["Ctrl+T", "Open New Browser Tab"],
      ["Ctrl+W", "Close Active Tab"],
      ["Ctrl+Tab", "Cycle Browser Tabs"],
      ["Shift+Click", "Open Channel or DM in Split-View"],
      ["Shift+Esc", "Mark All as Read"],
    ],
  },
  {
    group: "Messaging & Productivity",
    items: [
      ["Ctrl+B", "Open Local Bookmarks"],
      ["Ctrl+I", "Open Unified Fast Inbox"],
      ["Ctrl+F", "Search Current Chat (Local FTS5 + Discord)"],
      ["Arrow Up", "Edit Last Sent Message (when composer is empty)"],
      ["Shift+Click Message", "Toggle Multi-Message Bulk Selection"],
    ],
  },
  {
    group: "Voice, Appearance & Whiteboard",
    items: [
      ["Ctrl+Shift+M", "Toggle Voice Mute"],
      ["Ctrl+Shift+D", "Toggle Voice Deafen"],
      ["Ctrl+,", "Open Settings"],
      ["Ctrl+Shift+E", "Toggle Live Visual Edit Mode"],
      ["V / H / P / M / E / L / A / R / O / T / S / Z", "Whiteboard Tools"],
    ],
  },
];

export function ShortcutCheatSheetModal({ onClose }: { onClose: () => void }) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card palette-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Keyboard Shortcuts</h3>
          <button type="button" className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>
        <input
          className="text-input"
          placeholder="Filter shortcuts…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoFocus
        />
        <div className="palette-list" style={{ marginTop: 10 }}>
          {SHORTCUT_GROUPS.map((grp) => {
            const rows = grp.items.filter(
              ([k, d]) =>
                !q ||
                k.toLowerCase().includes(q) ||
                d.toLowerCase().includes(q)
            );
            if (rows.length === 0) return null;
            return (
              <div key={grp.group} style={{ marginBottom: 12 }}>
                <div className="perm-group-title">{grp.group}</div>
                {rows.map(([combo, desc]) => (
                  <div key={combo} className="settings-list-row">
                    <span>{desc}</span>
                    <kbd className="palette-kbd">{combo}</kbd>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function WrappedStatsModal({
  activeChannelId,
  activeChannelTitle,
  onNotify,
  onClose,
}: {
  activeChannelId: string | null;
  activeChannelTitle: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const [stats, setStats] = useState<LocalWrappedStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [exportFmt, setExportFmt] = useState<"html" | "md" | "json">("html");
  const [includeMedia, setIncludeMedia] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    void getLocalWrappedStats()
      .then(setStats)
      .catch((e) => onNotify(formatError(e)))
      .finally(() => setLoading(false));
  }, [onNotify]);

  const maxHeat = useMemo(() => {
    if (!stats) return 1;
    let m = 1;
    for (const row of stats.heatmap) {
      for (const v of row) if (v > m) m = v;
    }
    return m;
  }, [stats]);

  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  async function handleExport() {
    if (!activeChannelId || exporting) return;
    setExporting(true);
    try {
      const res = await exportChannelArchive({
        channelId: activeChannelId,
        channelTitle: activeChannelTitle || "chat",
        format: exportFmt,
        includeMedia,
      });
      onNotify(
        `Exported ${res.message_count} messages (${res.downloaded_assets} assets) to ${res.output_path}`
      );
    } catch (err) {
      onNotify(formatError(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card wrapped-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Discclient Stats / Wrapped &amp; Archive Exporter</h3>
            <p className="modal-sub">
              100% offline analytics from your local SQLite cache.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        {loading || !stats ? (
          <p className="settings-card-desc">Crunching local cache…</p>
        ) : (
          <div className="settings-section-stack">
            <div className="cache-stats-grid">
              <div className="cache-stat-box">
                <strong>{stats.total_messages.toLocaleString()}</strong>
                <span>Analyzed Messages</span>
              </div>
              <div className="cache-stat-box">
                <strong>{stats.total_channels}</strong>
                <span>Active Channels</span>
              </div>
              <div className="cache-stat-box">
                <strong>{stats.top_channels[0]?.[0] ?? "—"}</strong>
                <span>Top Channel</span>
              </div>
              <div className="cache-stat-box">
                <strong>{stats.top_words[0]?.[0] ?? "—"}</strong>
                <span>Most Used Word</span>
              </div>
            </div>

            <div className="settings-card">
              <div className="perm-group-title">Activity Heatmap (Day × Hour)</div>
              <div className="wrapped-heatmap">
                {stats.heatmap.map((row, d) => (
                  <div key={d} className="wrapped-hm-row">
                    <span className="wrapped-hm-day">{dayNames[d]}</span>
                    {row.map((val, h) => (
                      <span
                        key={h}
                        className="wrapped-hm-cell"
                        title={`${dayNames[d]} ${h}:00 — ${val} msgs`}
                        style={{
                          opacity: val === 0 ? 0.12 : 0.25 + (val / maxHeat) * 0.75,
                        }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="voice-two-col">
              <div className="settings-card">
                <div className="perm-group-title">Top Channels / DMs</div>
                {stats.top_channels.map(([name, count]) => (
                  <div key={name} className="settings-list-row">
                    <span>{name}</span>
                    <strong className="voice-mono">{count}</strong>
                  </div>
                ))}
              </div>
              <div className="settings-card">
                <div className="perm-group-title">Top Words</div>
                <div className="admin-inline-row">
                  {stats.top_words.map(([word, count]) => (
                    <span key={word} className="scope-badge scope-badge-local">
                      {word} ({count})
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {activeChannelId && (
              <div className="settings-card">
                <div className="perm-group-title">
                  Export Current Chat ({activeChannelTitle})
                </div>
                <div className="admin-inline-row">
                  <select
                    className="text-input"
                    value={exportFmt}
                    onChange={(e) =>
                      setExportFmt(e.target.value as "html" | "md" | "json")
                    }
                  >
                    <option value="html">Standalone Styled HTML</option>
                    <option value="md">Clean Markdown (.md)</option>
                    <option value="json">Raw JSON (.json)</option>
                  </select>
                  <label className="call-local-mute-row">
                    <input
                      type="checkbox"
                      checked={includeMedia}
                      onChange={(e) => setIncludeMedia(e.target.checked)}
                    />
                    <span>Bundle media assets/</span>
                  </label>
                  <button
                    type="button"
                    className="btn-cta btn-compact"
                    disabled={exporting}
                    onClick={() => void handleExport()}
                  >
                    {exporting ? "Exporting…" : "Export Archive"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
