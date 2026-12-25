import { useState } from "react";
import {
  ComposerActionKey,
  DEFAULT_SETTINGS,
  DeclutterConfig,
  LayoutConfig,
  SidebarSectionKey,
} from "../lib/settings";
import { IconEdit } from "./Icons";

interface LayoutCustomizerProps {
  declutter: DeclutterConfig;
  layout: LayoutConfig;
  onChangeDeclutter: (next: DeclutterConfig) => void;
  onChangeLayout: (next: LayoutConfig) => void;
  onOpenVisualEditor?: () => void;
  onNotify: (msg: string) => void;
}

const COMPOSER_LABELS: Record<ComposerActionKey, string> = {
  gif: "GIF Picker",
  sticker: "Sticker Picker",
  emoji: "Emoji Picker",
  voice: "Voice Message Mic",
  silent: "Silent Typing",
  format: "Format Mode (Aa)",
  send: "Send Button",
};

const SIDEBAR_LABELS: Record<SidebarSectionKey, string> = {
  friends: "Friends",
  requests: "Message Requests",
  nitro: "Nitro Tab",
  pinned: "Pinned DMs",
  dms: "Direct Messages",
};

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="settings-toggle-row">
      <span className="settings-toggle-label">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={checked ? "switch-pill switch-pill-on" : "switch-pill"}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </label>
  );
}

export function LayoutCustomizer({
  declutter,
  layout,
  onChangeDeclutter,
  onChangeLayout,
  onOpenVisualEditor,
  onNotify,
}: LayoutCustomizerProps) {
  const [dragComposerKey, setDragComposerKey] =
    useState<ComposerActionKey | null>(null);
  const [dragSidebarKey, setDragSidebarKey] =
    useState<SidebarSectionKey | null>(null);

  function setDeclutter<K extends keyof DeclutterConfig>(
    key: K,
    val: DeclutterConfig[K]
  ) {
    onChangeDeclutter({ ...declutter, [key]: val });
  }

  function reorderComposer(target: ComposerActionKey) {
    if (!dragComposerKey || dragComposerKey === target) return;
    const list = [...layout.composerOrder];
    const from = list.indexOf(dragComposerKey);
    const to = list.indexOf(target);
    if (from < 0 || to < 0) return;
    list.splice(from, 1);
    list.splice(to, 0, dragComposerKey);
    onChangeLayout({ ...layout, composerOrder: list });
    setDragComposerKey(null);
  }

  function reorderSidebar(target: SidebarSectionKey) {
    if (!dragSidebarKey || dragSidebarKey === target) return;
    const list = [...layout.sidebarSectionOrder];
    const from = list.indexOf(dragSidebarKey);
    const to = list.indexOf(target);
    if (from < 0 || to < 0) return;
    list.splice(from, 1);
    list.splice(to, 0, dragSidebarKey);
    onChangeLayout({ ...layout, sidebarSectionOrder: list });
    setDragSidebarKey(null);
  }

  function handleResetAll() {
    onChangeDeclutter({ ...DEFAULT_SETTINGS.declutter });
    onChangeLayout({ ...DEFAULT_SETTINGS.layout });
    onNotify("Layout and element visibility reset");
  }

  return (
    <div className="settings-section-stack">
      <div className="settings-header-row">
        <div>
          <h2 className="settings-page-title">Layout &amp; Declutter Studio</h2>
          <p className="settings-page-desc">
            Reorder toolbars, flip panels, adjust column widths, or strip away any UI element you never use.
          </p>
        </div>
        <div className="settings-header-actions">
          {onOpenVisualEditor && (
            <button
              type="button"
              className="btn-cta btn-cta-xs ve-launch-btn"
              onClick={onOpenVisualEditor}
              title="Rearrange buttons, resize panels, and style live on Discclient (Ctrl+Shift+E)"
            >
              <IconEdit size={13} />
              <span>Open Live Visual Editor</span>
            </button>
          )}
          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={handleResetAll}
          >
            Reset Layout
          </button>
        </div>
      </div>

      {/* Live Mini Layout Preview + Panel Positioning */}
      <section className="settings-card">
        <h3 className="settings-card-title">Workspace Structure &amp; Widths</h3>
        <div
          className={
            layout.serverRailSide === "right"
              ? "layout-mini-preview layout-mini-rail-right"
              : "layout-mini-preview"
          }
          aria-hidden="true"
        >
          {declutter.showServerList && (
            <div className="mini-pane mini-rail">Rail</div>
          )}
          {declutter.showChannelList && (
            <div className="mini-pane mini-sidebar">Sidebar</div>
          )}
          <div className="mini-pane mini-chat">Chat Workspace</div>
        </div>

        <div className="settings-two-col">
          <div className="settings-field">
            <span className="field-label">Server List Position</span>
            <div className="segmented-control">
              <button
                type="button"
                className={
                  layout.serverRailSide === "left"
                    ? "seg-btn seg-btn-active"
                    : "seg-btn"
                }
                onClick={() =>
                  onChangeLayout({ ...layout, serverRailSide: "left" })
                }
              >
                Left Edge
              </button>
              <button
                type="button"
                className={
                  layout.serverRailSide === "right"
                    ? "seg-btn seg-btn-active"
                    : "seg-btn"
                }
                onClick={() =>
                  onChangeLayout({ ...layout, serverRailSide: "right" })
                }
              >
                Right Edge
              </button>
            </div>
          </div>

          <label className="slider-field">
            <span className="slider-label-row">
              <span>Sidebar Width</span>
              <span>{layout.sidebarWidth}px</span>
            </span>
            <input
              type="range"
              min={190}
              max={340}
              step={4}
              value={layout.sidebarWidth}
              onChange={(e) =>
                onChangeLayout({
                  ...layout,
                  sidebarWidth: Number(e.target.value),
                })
              }
            />
          </label>
        </div>
      </section>

      {/* Drag-and-Drop Composer Toolbar Order */}
      <section className="settings-card">
        <h3 className="settings-card-title">Composer Toolbar Order</h3>
        <p className="settings-card-desc">
          Drag pills to reorder the action buttons on the right side of the message bar.
        </p>
        <div className="dnd-chip-row">
          {layout.composerOrder.map((key) => (
            <div
              key={key}
              className={
                dragComposerKey === key ? "dnd-chip dnd-chip-dragging" : "dnd-chip"
              }
              draggable
              onDragStart={() => setDragComposerKey(key)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => reorderComposer(key)}
              onDragEnd={() => setDragComposerKey(null)}
            >
              <span className="dnd-grip" aria-hidden="true">
                ::
              </span>
              <span>{COMPOSER_LABELS[key]}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Drag-and-Drop Home Sidebar Sections */}
      <section className="settings-card">
        <h3 className="settings-card-title">Home Sidebar Section Order</h3>
        <p className="settings-card-desc">
          Drag rows to arrange your Home sidebar sections in any order.
        </p>
        <div className="dnd-stack">
          {layout.sidebarSectionOrder.map((key) => (
            <div
              key={key}
              className={
                dragSidebarKey === key ? "dnd-row dnd-chip-dragging" : "dnd-row"
              }
              draggable
              onDragStart={() => setDragSidebarKey(key)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => reorderSidebar(key)}
              onDragEnd={() => setDragSidebarKey(null)}
            >
              <span className="dnd-grip" aria-hidden="true">
                ::
              </span>
              <span>{SIDEBAR_LABELS[key]}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Declutter / Element Visibility Manager */}
      <section className="settings-card">
        <h3 className="settings-card-title">Declutter: Composer Controls</h3>
        <div className="toggle-grid">
          <ToggleRow
            label="File Upload (+) Button"
            checked={declutter.showAttachButton}
            onChange={(v) => setDeclutter("showAttachButton", v)}
          />
          <ToggleRow
            label="GIF Picker Button"
            checked={declutter.showGifButton}
            onChange={(v) => setDeclutter("showGifButton", v)}
          />
          <ToggleRow
            label="Sticker Picker Button"
            checked={declutter.showStickerButton}
            onChange={(v) => setDeclutter("showStickerButton", v)}
          />
          <ToggleRow
            label="Emoji Picker Button"
            checked={declutter.showEmojiButton}
            onChange={(v) => setDeclutter("showEmojiButton", v)}
          />
          <ToggleRow
            label="Voice Message Mic Button"
            checked={declutter.showVoiceButton}
            onChange={(v) => setDeclutter("showVoiceButton", v)}
          />
          <ToggleRow
            label="Silent Typing Toggle"
            checked={declutter.showSilentTypingButton}
            onChange={(v) => setDeclutter("showSilentTypingButton", v)}
          />
          <ToggleRow
            label="Format Mode (Aa) Button"
            checked={declutter.showFormatModeButton}
            onChange={(v) => setDeclutter("showFormatModeButton", v)}
          />
          <ToggleRow
            label="Send Button"
            checked={declutter.showSendButton}
            onChange={(v) => setDeclutter("showSendButton", v)}
          />
        </div>
      </section>

      <section className="settings-card">
        <h3 className="settings-card-title">Declutter: Layout Chrome</h3>
        <div className="toggle-grid">
          <ToggleRow
            label="Server List Rail"
            checked={declutter.showServerList}
            onChange={(v) => setDeclutter("showServerList", v)}
          />
          <ToggleRow
            label="Channel / DM Sidebar"
            checked={declutter.showChannelList}
            onChange={(v) => setDeclutter("showChannelList", v)}
          />
          <ToggleRow
            label="Channel Header Action Buttons"
            checked={declutter.showHeaderActions}
            onChange={(v) => setDeclutter("showHeaderActions", v)}
          />
          <ToggleRow
            label="Bottom-Left User Panel"
            checked={declutter.showUserPanel}
            onChange={(v) => setDeclutter("showUserPanel", v)}
          />
          <ToggleRow
            label="Nitro Easter-Egg Tab"
            checked={declutter.showNitroTab}
            onChange={(v) => setDeclutter("showNitroTab", v)}
          />
        </div>
      </section>

      <section className="settings-card">
        <h3 className="settings-card-title">Declutter: Message Elements</h3>
        <div className="toggle-grid">
          <ToggleRow
            label="Message Avatars"
            checked={declutter.showAvatars}
            onChange={(v) => setDeclutter("showAvatars", v)}
          />
          <ToggleRow
            label="Timestamps"
            checked={declutter.showTimestamps}
            onChange={(v) => setDeclutter("showTimestamps", v)}
          />
          <ToggleRow
            label="Reactions"
            checked={declutter.showReactions}
            onChange={(v) => setDeclutter("showReactions", v)}
          />
          <ToggleRow
            label="Rich Embeds"
            checked={declutter.showEmbeds}
            onChange={(v) => setDeclutter("showEmbeds", v)}
          />
          <ToggleRow
            label="Link & Clip Previews"
            checked={declutter.showLinkPreviews}
            onChange={(v) => setDeclutter("showLinkPreviews", v)}
          />
          <ToggleRow
            label="Role Colors"
            checked={declutter.showRoleColors}
            onChange={(v) => setDeclutter("showRoleColors", v)}
          />
          <ToggleRow
            label="Typing Indicators"
            checked={declutter.showTypingIndicators}
            onChange={(v) => setDeclutter("showTypingIndicators", v)}
          />
        </div>
      </section>
    </div>
  );
}
