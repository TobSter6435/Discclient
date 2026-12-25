import { useEffect, useMemo, useState } from "react";
import {
  ChannelSummary,
  DmChannel,
  GuildSummary,
  ProfileOverridesMap,
  formatDmTitle,
  getDmAvatar,
} from "../lib/api";
import { resolveEffectiveUser } from "../lib/settings";
import { IconHash, IconSearch } from "./Icons";

export type SwitcherEntry =
  | {
      key: string;
      kind: "dm";
      label: string;
      sub: string;
      avatar: string | null;
      dm: DmChannel;
    }
  | {
      key: string;
      kind: "guild";
      label: string;
      sub: string;
      avatar: string | null;
      guild: GuildSummary;
    }
  | {
      key: string;
      kind: "channel";
      label: string;
      sub: string;
      avatar: string | null;
      guild: GuildSummary;
      channel: ChannelSummary;
    };

interface QuickSwitcherProps {
  dms: DmChannel[];
  guilds: GuildSummary[];
  guildChannels: Record<string, ChannelSummary[]>;
  profileOverrides: ProfileOverridesMap;
  localThemesEnabled: boolean;
  onSelect: (entry: SwitcherEntry, openInNewTab: boolean) => void;
  onClose: () => void;
}

export function QuickSwitcher({
  dms,
  guilds,
  guildChannels,
  profileOverrides,
  localThemesEnabled,
  onSelect,
  onClose,
}: QuickSwitcherProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo<SwitcherEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const results: SwitcherEntry[] = [];

    for (const dm of dms) {
      let label = formatDmTitle(dm);
      let avatar = getDmAvatar(dm);
      let sub = dm.kind === 3 ? "Group DM" : "Direct Message";

      if (dm.kind === 1 && dm.recipients[0]) {
        const peer = dm.recipients[0];
        const eff = resolveEffectiveUser(
          peer,
          profileOverrides,
          localThemesEnabled
        );
        label = eff.displayName;
        avatar = eff.avatarUrl;
        sub = `@${peer.username}`;
      }

      if (
        !q ||
        label.toLowerCase().includes(q) ||
        sub.toLowerCase().includes(q)
      ) {
        results.push({
          key: `dm:${dm.id}`,
          kind: "dm",
          label,
          sub,
          avatar,
          dm,
        });
      }
    }

    for (const guild of guilds) {
      if (!q || guild.name.toLowerCase().includes(q)) {
        results.push({
          key: `guild:${guild.id}`,
          kind: "guild",
          label: guild.name,
          sub: "Server",
          avatar: guild.icon_url,
          guild,
        });
      }

      if (q) {
        const chans = guildChannels[guild.id] ?? [];
        for (const ch of chans) {
          if (ch.kind === 4 || ch.can_view === false) continue;
          if (
            ch.name.toLowerCase().includes(q) ||
            `${guild.name} ${ch.name}`.toLowerCase().includes(q)
          ) {
            results.push({
              key: `ch:${ch.id}`,
              kind: "channel",
              label: `#${ch.name}`,
              sub: guild.name,
              avatar: guild.icon_url,
              guild,
              channel: ch,
            });
          }
        }
      }
    }

    return results.slice(0, 28);
  }, [dms, guilds, guildChannels, profileOverrides, localThemesEnabled, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) =>
          items.length === 0 ? 0 : (prev + 1) % items.length
        );
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) =>
          items.length === 0 ? 0 : (prev - 1 + items.length) % items.length
        );
      } else if (e.key === "Enter" && items[activeIndex]) {
        e.preventDefault();
        onSelect(items[activeIndex], e.shiftKey);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, activeIndex, onClose, onSelect]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Quick Switcher"
      onClick={onClose}
    >
      <div
        className="modal-sheet quick-switcher-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="quick-switcher-input-wrap">
          <IconSearch size={16} className="quick-switcher-search-icon" />
          <input
            type="text"
            className="text-input quick-switcher-input"
            placeholder="Where would you like to go? (DMs, servers, channels...)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>

        <div className="quick-switcher-list" role="listbox">
          {items.length === 0 ? (
            <p className="sidebar-empty">No matching conversations or channels.</p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={
                  idx === activeIndex
                    ? "quick-switcher-row quick-switcher-row-active"
                    : "quick-switcher-row"
                }
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={(e) => onSelect(item, e.shiftKey)}
              >
                {item.kind === "channel" ? (
                  <span className="quick-switcher-icon-badge">
                    <IconHash size={14} />
                  </span>
                ) : item.avatar ? (
                  <img
                    className="quick-switcher-avatar"
                    src={item.avatar}
                    alt=""
                  />
                ) : (
                  <span className="quick-switcher-icon-badge">
                    {item.label.slice(0, 2).toUpperCase()}
                  </span>
                )}
                <span className="quick-switcher-label">{item.label}</span>
                <span className="quick-switcher-sub">{item.sub}</span>
              </button>
            ))
          )}
        </div>

        <footer className="quick-switcher-foot">
          <span>
            <kbd>&uarr;&darr;</kbd> Navigate
          </span>
          <span>
            <kbd>Enter</kbd> Open
          </span>
          <span>
            <kbd>Shift+Enter</kbd> New tab
          </span>
          <span>
            <kbd>Esc</kbd> Close
          </span>
        </footer>
      </div>
    </div>
  );
}
