import {
  ChangeEvent,
  MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ClientSettings,
  ComposerActionKey,
  DEFAULT_SETTINGS,
  DeclutterConfig,
  SidebarSectionKey,
  ThemeColors,
  buildClassicDiscordSettings,
} from "../lib/settings";
import { IconCheck, IconEdit, IconUndo } from "./Icons";

interface VisualEditOverlayProps {
  settings: ClientSettings;
  onChangeSettings: (next: ClientSettings) => void;
  onSaveAndExit: (latest: ClientSettings) => void;
  onNotify: (msg: string) => void;
}

interface HighlightBox {
  targetId: string;
  label: string;
  rect: DOMRect;
  draggable: boolean;
}

interface SelectedTarget {
  targetId: string;
  label: string;
  anchorX: number;
  anchorY: number;
}

interface DragState {
  sourceId: string;
  sourceKind: "composer" | "sidebar" | "rail";
  label: string;
  x: number;
  y: number;
  hoverTargetId: string | null;
  railSide: "left" | "right";
}

const TARGET_LABELS: Record<string, string> = {
  "server-rail": "Server Rail",
  sidebar: "Channel / DM Sidebar",
  "chat-surface": "Chat Surface & Wallpaper",
  "chat-header": "Channel Header",
  "chat-header-actions": "Header Action Buttons",
  "message-area": "Messages & Text",
  composer: "Message Composer Bar",
  "user-panel": "User Panel",
  tabbar: "Workspace Tab Bar",
  "composer:attach": "File Upload (+) Button",
  "composer:gif": "GIF Picker Button",
  "composer:sticker": "Sticker Button",
  "composer:emoji": "Emoji Button",
  "composer:voice": "Voice Message Mic",
  "composer:silent": "Silent Typing Toggle",
  "composer:format": "Format Mode (Aa) Button",
  "composer:send": "Send Button",
  "sidebar:friends": "Friends Nav Item",
  "sidebar:requests": "Message Requests Item",
  "sidebar:nitro": "Nitro Tab",
  "sidebar:pinned": "Pinned DMs Section",
  "sidebar:dms": "Direct Messages Section",
};

const HIDEABLE_MAP: Record<
  string,
  { key: keyof DeclutterConfig; label: string }
> = {
  "server-rail": { key: "showServerList", label: "Server Rail" },
  sidebar: { key: "showChannelList", label: "Channel / DM Sidebar" },
  "chat-header-actions": {
    key: "showHeaderActions",
    label: "Header Action Buttons",
  },
  "user-panel": { key: "showUserPanel", label: "User Panel" },
  "composer:attach": { key: "showAttachButton", label: "File Upload (+)" },
  "composer:gif": { key: "showGifButton", label: "GIF Button" },
  "composer:sticker": { key: "showStickerButton", label: "Sticker Button" },
  "composer:emoji": { key: "showEmojiButton", label: "Emoji Button" },
  "composer:voice": { key: "showVoiceButton", label: "Voice Message Mic" },
  "composer:silent": { key: "showSilentTypingButton", label: "Silent Typing" },
  "composer:format": { key: "showFormatModeButton", label: "Format Mode (Aa)" },
  "composer:send": { key: "showSendButton", label: "Send Button" },
  "sidebar:nitro": { key: "showNitroTab", label: "Nitro Tab" },
};

function isDraggableTarget(targetId: string): "composer" | "sidebar" | "rail" | null {
  if (targetId === "server-rail") return "rail";
  if (
    targetId.startsWith("composer:") &&
    targetId !== "composer:attach"
  ) {
    return "composer";
  }
  if (targetId.startsWith("sidebar:")) return "sidebar";
  return null;
}

function findEditableElement(node: EventTarget | null): {
  el: HTMLElement;
  targetId: string;
} | null {
  if (!(node instanceof Element)) return null;
  if (node.closest(".visual-edit-ui")) return null;
  const hit = node.closest<HTMLElement>("[data-edit-item], [data-edit-zone]");
  if (!hit) return null;
  const targetId =
    hit.getAttribute("data-edit-item") || hit.getAttribute("data-edit-zone");
  if (!targetId) return null;
  return { el: hit, targetId };
}

function ColorRow({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div className="ve-color-row">
      <span className="ve-field-label">{label}</span>
      <div className="ve-color-inputs">
        <input
          type="color"
          className="color-picker-swatch ve-swatch"
          value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#181a21"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
        />
        <input
          type="text"
          className="text-input text-input-mono ve-hex-input"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      </div>
    </div>
  );
}

export function VisualEditOverlay({
  settings,
  onChangeSettings,
  onSaveAndExit,
  onNotify,
}: VisualEditOverlayProps) {
  const [undoStack, setUndoStack] = useState<ClientSettings[]>([]);
  const [hovered, setHovered] = useState<HighlightBox | null>(null);
  const [selected, setSelected] = useState<SelectedTarget | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hiddenMenuOpen, setHiddenMenuOpen] = useState(false);

  // Draggable floating edit toolbar position (null = centered top)
  const [barPos, setBarPos] = useState<{ x: number; y: number } | null>(null);
  const barDragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);

  // Live sidebar edge resize state
  const [sidebarEdge, setSidebarEdge] = useState<{
    x: number;
    top: number;
    height: number;
  } | null>(null);
  const [resizingWidth, setResizingWidth] = useState<number | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  // Set when dispatching synthetic right-click navigation so capture listeners let it pass through.
  const bypassNavigationRef = useRef(false);
  const pointerDownRef = useRef<{
    targetId: string;
    label: string;
    dragKind: "composer" | "sidebar" | "rail" | null;
    startX: number;
    startY: number;
    downAt: number;
    rect: DOMRect;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const lastUndoPushAtRef = useRef(0);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);

  const commitChange = useCallback(
    (updater: (curr: ClientSettings) => ClientSettings, forceUndo = false) => {
      const curr = settingsRef.current;
      const now = Date.now();
      if (forceUndo || now - lastUndoPushAtRef.current > 450) {
        setUndoStack((prev) => [...prev.slice(-29), curr]);
        lastUndoPushAtRef.current = now;
      }
      onChangeSettings(updater(curr));
    },
    [onChangeSettings]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      onChangeSettings(previous);
      onNotify("Undid last visual change");
      return prev.slice(0, -1);
    });
  }, [onChangeSettings, onNotify]);

  // Measure sidebar right/left edge for the live drag-resize handle.
  const measureSidebarEdge = useCallback(() => {
    const el = document.querySelector<HTMLElement>('[data-edit-zone="sidebar"]');
    if (!el) {
      setSidebarEdge(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setSidebarEdge({
      x: r.right,
      top: r.top,
      height: r.height,
    });
  }, []);

  useEffect(() => {
    measureSidebarEdge();
    window.addEventListener("resize", measureSidebarEdge);
    return () => window.removeEventListener("resize", measureSidebarEdge);
  }, [measureSidebarEdge, settings.layout.sidebarWidth, settings.layout.serverRailSide, settings.declutter.showChannelList, settings.declutter.showServerList]);

  // Global capture-phase event engine while Visual Edit Mode is active.
  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      // 1. Floating toolbar drag
      if (barDragRef.current) {
        const dx = e.clientX - barDragRef.current.startX;
        const dy = e.clientY - barDragRef.current.startY;
        const barW = toolbarRef.current?.offsetWidth ?? 540;
        const x = Math.max(
          8,
          Math.min(window.innerWidth - barW - 8, barDragRef.current.origX + dx)
        );
        const y = Math.max(
          8,
          Math.min(window.innerHeight - 60, barDragRef.current.origY + dy)
        );
        setBarPos({ x, y });
        return;
      }

      // 2. Check hold-and-drag threshold on editable element
      const pd = pointerDownRef.current;
      if (pd && pd.dragKind) {
        const dist = Math.hypot(e.clientX - pd.startX, e.clientY - pd.startY);
        const heldMs = Date.now() - pd.downAt;
        if (dragRef.current || dist > 6 || (heldMs > 180 && dist > 2)) {
          let hoverTargetId: string | null = null;
          if (pd.dragKind === "composer" || pd.dragKind === "sidebar") {
            const under = document.elementFromPoint(e.clientX, e.clientY);
            const found = findEditableElement(under);
            if (found && found.targetId !== pd.targetId) {
              if (
                pd.dragKind === "composer" &&
                found.targetId.startsWith("composer:") &&
                found.targetId !== "composer:attach"
              ) {
                hoverTargetId = found.targetId;
              } else if (
                pd.dragKind === "sidebar" &&
                found.targetId.startsWith("sidebar:")
              ) {
                hoverTargetId = found.targetId;
              }
            }
          }
          const railSide: "left" | "right" =
            e.clientX > window.innerWidth * 0.5 ? "right" : "left";

          setSelected(null);
          setDrag({
            sourceId: pd.targetId,
            sourceKind: pd.dragKind,
            label: pd.label,
            x: e.clientX,
            y: e.clientY,
            hoverTargetId,
            railSide,
          });
          return;
        }
      }

      // 3. Hover outline tracking
      const hit = findEditableElement(e.target);
      if (!hit) {
        setHovered(null);
        return;
      }
      const rect = hit.el.getBoundingClientRect();
      setHovered({
        targetId: hit.targetId,
        label: TARGET_LABELS[hit.targetId] ?? hit.targetId,
        rect,
        draggable: isDraggableTarget(hit.targetId) !== null,
      });
    }

    function onMouseDown(e: MouseEvent) {
      if (bypassNavigationRef.current) return;
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (target?.closest(".visual-edit-ui")) return;

      const hit = findEditableElement(target);
      if (!hit) {
        setSelected(null);
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      suppressNextClickRef.current = true;

      pointerDownRef.current = {
        targetId: hit.targetId,
        label: TARGET_LABELS[hit.targetId] ?? hit.targetId,
        dragKind: isDraggableTarget(hit.targetId),
        startX: e.clientX,
        startY: e.clientY,
        downAt: Date.now(),
        rect: hit.el.getBoundingClientRect(),
      };
    }

    function onMouseUp(e: MouseEvent) {
      if (barDragRef.current) {
        barDragRef.current = null;
        return;
      }
      if (bypassNavigationRef.current) return;
      if (e.button !== 0) return;

      const pd = pointerDownRef.current;
      const activeDrag = dragRef.current;
      pointerDownRef.current = null;

      if (activeDrag) {
        e.preventDefault();
        e.stopPropagation();
        if (activeDrag.sourceKind === "rail") {
          const nextSide = activeDrag.railSide;
          if (settingsRef.current.layout.serverRailSide !== nextSide) {
            commitChange(
              (c) => ({
                ...c,
                layout: { ...c.layout, serverRailSide: nextSide },
              }),
              true
            );
            onNotify(
              nextSide === "right"
                ? "Moved Server Rail to right edge"
                : "Moved Server Rail to left edge"
            );
          }
        } else if (
          activeDrag.sourceKind === "composer" &&
          activeDrag.hoverTargetId
        ) {
          const fromKey = activeDrag.sourceId.replace(
            "composer:",
            ""
          ) as ComposerActionKey;
          const toKey = activeDrag.hoverTargetId.replace(
            "composer:",
            ""
          ) as ComposerActionKey;
          commitChange((c) => {
            const list = [...c.layout.composerOrder];
            const fromIdx = list.indexOf(fromKey);
            const toIdx = list.indexOf(toKey);
            if (fromIdx < 0 || toIdx < 0) return c;
            list.splice(fromIdx, 1);
            list.splice(toIdx, 0, fromKey);
            return { ...c, layout: { ...c.layout, composerOrder: list } };
          }, true);
          onNotify("Reordered composer buttons");
        } else if (
          activeDrag.sourceKind === "sidebar" &&
          activeDrag.hoverTargetId
        ) {
          const fromKey = activeDrag.sourceId.replace(
            "sidebar:",
            ""
          ) as SidebarSectionKey;
          const toKey = activeDrag.hoverTargetId.replace(
            "sidebar:",
            ""
          ) as SidebarSectionKey;
          commitChange((c) => {
            const list = [...c.layout.sidebarSectionOrder];
            const fromIdx = list.indexOf(fromKey);
            const toIdx = list.indexOf(toKey);
            if (fromIdx < 0 || toIdx < 0) return c;
            list.splice(fromIdx, 1);
            list.splice(toIdx, 0, fromKey);
            return {
              ...c,
              layout: { ...c.layout, sidebarSectionOrder: list },
            };
          }, true);
          onNotify("Reordered sidebar sections");
        }
        setDrag(null);
        return;
      }

      if (pd) {
        e.preventDefault();
        e.stopPropagation();
        setHiddenMenuOpen(false);
        setSelected({
          targetId: pd.targetId,
          label: pd.label,
          anchorX: Math.min(e.clientX + 14, window.innerWidth - 316),
          anchorY: Math.min(e.clientY + 14, window.innerHeight - 380),
        });
      }
    }

    function onClickCapture(e: MouseEvent) {
      if (bypassNavigationRef.current) return;
      const target = e.target as Element | null;
      if (target?.closest(".visual-edit-ui")) return;
      if (suppressNextClickRef.current || findEditableElement(target)) {
        suppressNextClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }

    // Right-click navigates through the real client so users can test every server/channel/DM!
    function onContextMenuCapture(e: MouseEvent) {
      const target = e.target as Element | null;
      if (target?.closest(".visual-edit-ui")) return;
      e.preventDefault();
      e.stopPropagation();
      setSelected(null);

      const clickable = target?.closest<HTMLElement>(
        "button, [role='tab'], .rail-btn, .rail-folder-collapsed, .rail-folder-header, .channel-row, .dm-row, .home-nav-row, .browser-tab, .category-header"
      );
      if (clickable) {
        bypassNavigationRef.current = true;
        try {
          clickable.click();
        } finally {
          window.setTimeout(() => {
            bypassNavigationRef.current = false;
          }, 0);
        }
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (selectedRef.current) {
          setSelected(null);
        } else {
          onSaveAndExit(settingsRef.current);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const activeTag = (document.activeElement?.tagName ?? "").toLowerCase();
        if (activeTag !== "input" && activeTag !== "textarea") {
          e.preventDefault();
          handleUndo();
        }
      }
    }

    document.addEventListener("mousemove", onMouseMove, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("mouseup", onMouseUp, true);
    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("contextmenu", onContextMenuCapture, true);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      document.removeEventListener("mousemove", onMouseMove, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("mouseup", onMouseUp, true);
      document.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("contextmenu", onContextMenuCapture, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [commitChange, handleUndo, onNotify, onSaveAndExit]);

  // Sidebar live edge drag-resizer
  function startSidebarResize(e: ReactMouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const origWidth = settingsRef.current.layout.sidebarWidth;
    setUndoStack((prev) => [...prev.slice(-29), settingsRef.current]);
    setResizingWidth(origWidth);

    function onMove(ev: MouseEvent) {
      const nextWidth = Math.max(
        190,
        Math.min(340, Math.round(origWidth + (ev.clientX - startX)))
      );
      setResizingWidth(nextWidth);
      onChangeSettings({
        ...settingsRef.current,
        layout: { ...settingsRef.current.layout, sidebarWidth: nextWidth },
      });
    }
    function onUp() {
      setResizingWidth(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function startToolbarDrag(e: ReactMouseEvent) {
    if ((e.target as HTMLElement).closest("button")) return;
    const rect = toolbarRef.current?.getBoundingClientRect();
    if (!rect) return;
    barDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    };
  }

  function setColor(key: keyof ThemeColors, val: string) {
    commitChange((c) => ({
      ...c,
      theme: {
        ...c.theme,
        presetId: "custom",
        colors: { ...c.theme.colors, [key]: val },
      },
    }));
  }

  function setDeclutterKey<K extends keyof DeclutterConfig>(
    key: K,
    val: DeclutterConfig[K]
  ) {
    commitChange(
      (c) => ({
        ...c,
        declutter: { ...c.declutter, [key]: val },
      }),
      true
    );
  }

  function shiftComposerButton(key: ComposerActionKey, delta: -1 | 1) {
    commitChange((c) => {
      const list = [...c.layout.composerOrder];
      const idx = list.indexOf(key);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return c;
      [list[idx], list[nextIdx]] = [list[nextIdx], list[idx]];
      return { ...c, layout: { ...c.layout, composerOrder: list } };
    }, true);
  }

  function shiftSidebarSection(key: SidebarSectionKey, delta: -1 | 1) {
    commitChange((c) => {
      const list = [...c.layout.sidebarSectionOrder];
      const idx = list.indexOf(key);
      const nextIdx = idx + delta;
      if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return c;
      [list[idx], list[nextIdx]] = [list[nextIdx], list[idx]];
      return { ...c, layout: { ...c.layout, sidebarSectionOrder: list } };
    }, true);
  }

  function resetSelectedElement(targetId: string) {
    const def = DEFAULT_SETTINGS;
    commitChange((c) => {
      if (targetId === "server-rail") {
        return {
          ...c,
          theme: {
            ...c.theme,
            colors: {
              ...c.theme.colors,
              bgApp: def.theme.colors.bgApp,
              border: def.theme.colors.border,
            },
          },
          layout: { ...c.layout, serverRailSide: def.layout.serverRailSide },
          declutter: { ...c.declutter, showServerList: true },
        };
      }
      if (targetId === "sidebar") {
        return {
          ...c,
          theme: {
            ...c.theme,
            colors: {
              ...c.theme.colors,
              bgSidebar: def.theme.colors.bgSidebar,
              border: def.theme.colors.border,
            },
          },
          layout: { ...c.layout, sidebarWidth: def.layout.sidebarWidth },
          declutter: { ...c.declutter, showChannelList: true },
        };
      }
      if (targetId === "chat-surface") {
        return {
          ...c,
          theme: {
            ...c.theme,
            colors: { ...c.theme.colors, bgChat: def.theme.colors.bgChat },
            wallpaper: { ...def.theme.wallpaper },
          },
        };
      }
      if (targetId === "message-area") {
        return {
          ...c,
          theme: {
            ...c.theme,
            colors: {
              ...c.theme.colors,
              textPrimary: def.theme.colors.textPrimary,
              textMuted: def.theme.colors.textMuted,
              mentionHighlight: def.theme.colors.mentionHighlight,
            },
            typography: { ...def.theme.typography },
          },
          declutter: {
            ...c.declutter,
            showAvatars: true,
            showTimestamps: true,
            showReactions: true,
            showEmbeds: true,
            showLinkPreviews: true,
            showRoleColors: true,
            showTypingIndicators: true,
          },
        };
      }
      if (targetId === "composer") {
        return {
          ...c,
          theme: {
            ...c.theme,
            colors: {
              ...c.theme.colors,
              bgElevated: def.theme.colors.bgElevated,
              accent: def.theme.colors.accent,
            },
            typography: {
              ...c.theme.typography,
              borderRadius: def.theme.typography.borderRadius,
            },
          },
        };
      }
      const hideEntry = HIDEABLE_MAP[targetId];
      if (hideEntry) {
        return {
          ...c,
          declutter: { ...c.declutter, [hideEntry.key]: true },
        };
      }
      return c;
    }, true);
    onNotify(`Reset ${TARGET_LABELS[targetId] ?? "element"}`);
  }

  function handleWallpaperUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        commitChange(
          (c) => ({
            ...c,
            theme: {
              ...c.theme,
              wallpaper: { ...c.theme.wallpaper, url: reader.result as string },
            },
          }),
          true
        );
        onNotify("Wallpaper applied");
      }
    };
    reader.readAsDataURL(file);
  }

  const hiddenItems = useMemo(() => {
    const out: Array<{ key: keyof DeclutterConfig; label: string }> = [];
    for (const entry of Object.values(HIDEABLE_MAP)) {
      if (!settings.declutter[entry.key]) {
        out.push(entry);
      }
    }
    return out;
  }, [settings.declutter]);

  const hideMeta = selected ? HIDEABLE_MAP[selected.targetId] ?? null : null;

  return (
    <>
      {/* 1. Floating Hover Outline + Corner Label Badge */}
      {hovered && !drag && (
        <div
          className="ve-hover-frame"
          style={{
            left: hovered.rect.left,
            top: hovered.rect.top,
            width: hovered.rect.width,
            height: hovered.rect.height,
          }}
          aria-hidden="true"
        >
          <span className="ve-hover-badge">
            {hovered.label}
            {hovered.draggable ? " · Drag to reorder" : ""}
          </span>
        </div>
      )}

      {/* 2. Live Sidebar Width Resize Handle */}
      {sidebarEdge && settings.declutter.showChannelList && (
        <div
          className="visual-edit-ui ve-resize-handle"
          style={{
            left: sidebarEdge.x - 4,
            top: sidebarEdge.top,
            height: sidebarEdge.height,
          }}
          onMouseDown={startSidebarResize}
          title="Drag to resize sidebar width"
        >
          {resizingWidth !== null && (
            <span className="ve-resize-pill">{resizingWidth}px</span>
          )}
        </div>
      )}

      {/* 3. Drag Ghost + Server Rail Left/Right Drop Zones */}
      {drag && (
        <>
          {drag.sourceKind === "rail" && (
            <>
              <div
                className={
                  drag.railSide === "left"
                    ? "ve-drop-edge ve-drop-edge-left ve-drop-edge-active"
                    : "ve-drop-edge ve-drop-edge-left"
                }
              >
                <span>Left Edge</span>
              </div>
              <div
                className={
                  drag.railSide === "right"
                    ? "ve-drop-edge ve-drop-edge-right ve-drop-edge-active"
                    : "ve-drop-edge ve-drop-edge-right"
                }
              >
                <span>Right Edge</span>
              </div>
            </>
          )}
          <div
            className="ve-drag-ghost"
            style={{ left: drag.x + 12, top: drag.y + 12 }}
          >
            Moving: <strong>{drag.label}</strong>
            {drag.hoverTargetId && (
              <span className="ve-drag-target">
                {" "}
                &rarr; {TARGET_LABELS[drag.hoverTargetId] ?? drag.hoverTargetId}
              </span>
            )}
          </div>
        </>
      )}

      {/* 4. Sleek Draggable Floating Edit Toolbar */}
      <div
        ref={toolbarRef}
        className="visual-edit-ui ve-toolbar"
        style={
          barPos
            ? { left: barPos.x, top: barPos.y, transform: "none" }
            : undefined
        }
        onMouseDown={startToolbarDrag}
        role="toolbar"
        aria-label="Visual Edit Mode Toolbar"
      >
        <div className="ve-toolbar-status" title="Drag bar to move">
          <span className="ve-grip" aria-hidden="true">
            ::
          </span>
          <span className="ve-live-dot" aria-hidden="true" />
          <IconEdit size={13} />
          <strong>Visual Edit Mode</strong>
          <span className="ve-toolbar-hint">
            Left-click: Style &middot; Drag: Reorder &middot; Right-click: Navigate
          </span>
        </div>

        <div className="ve-toolbar-actions">
          <button
            type="button"
            className="ve-bar-btn"
            disabled={undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
          >
            <IconUndo size={13} />
            <span>Undo</span>
          </button>

          {hiddenItems.length > 0 && (
            <div className="ve-hidden-wrap">
              <button
                type="button"
                className={
                  hiddenMenuOpen ? "ve-bar-btn ve-bar-btn-active" : "ve-bar-btn"
                }
                onClick={() => setHiddenMenuOpen((p) => !p)}
              >
                Hidden ({hiddenItems.length})
              </button>
              {hiddenMenuOpen && (
                <div className="ve-hidden-popover">
                  <div className="ve-hidden-title">Click to restore</div>
                  {hiddenItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      className="ve-hidden-row"
                      onClick={() => {
                        setDeclutterKey(item.key, true);
                        onNotify(`Restored ${item.label}`);
                      }}
                    >
                      <span>+ {item.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="ve-bar-btn"
            onClick={() => {
              commitChange((c) => buildClassicDiscordSettings(c), true);
              onNotify("Applied Classic Discord Look");
            }}
            title="Restore official Discord colors, standard left rail, default widths & visible buttons"
          >
            Classic Discord Look
          </button>

          <button
            type="button"
            className="ve-bar-btn"
            onClick={() => {
              commitChange(
                (c) => ({
                  ...c,
                  theme: { ...DEFAULT_SETTINGS.theme },
                  declutter: { ...DEFAULT_SETTINGS.declutter },
                  layout: { ...DEFAULT_SETTINGS.layout },
                }),
                true
              );
              onNotify("Reset to Discclient defaults");
            }}
          >
            Reset
          </button>

          <button
            type="button"
            className="ve-bar-btn ve-bar-btn-done"
            onClick={() => onSaveAndExit(settings)}
          >
            <IconCheck size={13} />
            <span>Done &amp; Save</span>
          </button>
        </div>
      </div>

      {/* 5. Context-Aware Floating Inspector Popover */}
      {selected && (
        <div
          className="visual-edit-ui ve-inspector"
          style={{
            left: Math.max(12, Math.min(selected.anchorX, window.innerWidth - 320)),
            top: Math.max(66, Math.min(selected.anchorY, window.innerHeight - 410)),
          }}
          role="dialog"
          aria-label={`Inspect ${selected.label}`}
        >
          <header className="ve-inspector-head">
            <div>
              <span className="ve-inspector-eyebrow">LIVE INSPECTOR</span>
              <h3 className="ve-inspector-title">{selected.label}</h3>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setSelected(null)}
              aria-label="Close inspector"
            >
              &times;
            </button>
          </header>

          <div className="ve-inspector-body">
            {/* Server Rail controls */}
            {selected.targetId === "server-rail" && (
              <>
                <ColorRow
                  label="Rail Background"
                  value={settings.theme.colors.bgApp}
                  onChange={(v) => setColor("bgApp", v)}
                />
                <ColorRow
                  label="Divider Border"
                  value={settings.theme.colors.border}
                  onChange={(v) => setColor("border", v)}
                />
                <div className="ve-field">
                  <span className="ve-field-label">Dock Position</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={
                        settings.layout.serverRailSide === "left"
                          ? "seg-btn seg-btn-active"
                          : "seg-btn"
                      }
                      onClick={() =>
                        commitChange(
                          (c) => ({
                            ...c,
                            layout: { ...c.layout, serverRailSide: "left" },
                          }),
                          true
                        )
                      }
                    >
                      Left
                    </button>
                    <button
                      type="button"
                      className={
                        settings.layout.serverRailSide === "right"
                          ? "seg-btn seg-btn-active"
                          : "seg-btn"
                      }
                      onClick={() =>
                        commitChange(
                          (c) => ({
                            ...c,
                            layout: { ...c.layout, serverRailSide: "right" },
                          }),
                          true
                        )
                      }
                    >
                      Right
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Channel / DM Sidebar controls */}
            {selected.targetId === "sidebar" && (
              <>
                <ColorRow
                  label="Sidebar Surface"
                  value={settings.theme.colors.bgSidebar}
                  onChange={(v) => setColor("bgSidebar", v)}
                />
                <ColorRow
                  label="Border Color"
                  value={settings.theme.colors.border}
                  onChange={(v) => setColor("border", v)}
                />
                <label className="slider-field">
                  <span className="slider-label-row">
                    <span>Sidebar Width</span>
                    <span>{settings.layout.sidebarWidth}px</span>
                  </span>
                  <input
                    type="range"
                    min={190}
                    max={340}
                    step={2}
                    value={settings.layout.sidebarWidth}
                    onChange={(e) =>
                      commitChange((c) => ({
                        ...c,
                        layout: {
                          ...c.layout,
                          sidebarWidth: Number(e.target.value),
                        },
                      }))
                    }
                  />
                </label>
              </>
            )}

            {/* Chat Surface & Wallpaper controls */}
            {selected.targetId === "chat-surface" && (
              <>
                <ColorRow
                  label="Chat Background"
                  value={settings.theme.colors.bgChat}
                  onChange={(v) => setColor("bgChat", v)}
                />
                <div className="ve-field">
                  <span className="ve-field-label">Wallpaper Image / URL</span>
                  <div className="settings-inline-input">
                    <input
                      type="text"
                      className="text-input ve-compact-input"
                      value={
                        settings.theme.wallpaper.url.startsWith("data:")
                          ? "(Uploaded image)"
                          : settings.theme.wallpaper.url
                      }
                      onChange={(e) =>
                        commitChange((c) => ({
                          ...c,
                          theme: {
                            ...c.theme,
                            wallpaper: {
                              ...c.theme.wallpaper,
                              url: e.target.value,
                            },
                          },
                        }))
                      }
                      placeholder="https://... or upload"
                    />
                    <input
                      ref={wallpaperInputRef}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={handleWallpaperUpload}
                    />
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() => wallpaperInputRef.current?.click()}
                    >
                      Upload
                    </button>
                  </div>
                </div>
                <label className="slider-field">
                  <span className="slider-label-row">
                    <span>Wallpaper Opacity</span>
                    <span>
                      {Math.round(settings.theme.wallpaper.opacity * 100)}%
                    </span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={settings.theme.wallpaper.opacity}
                    onChange={(e) =>
                      commitChange((c) => ({
                        ...c,
                        theme: {
                          ...c.theme,
                          wallpaper: {
                            ...c.theme.wallpaper,
                            opacity: Number(e.target.value),
                          },
                        },
                      }))
                    }
                  />
                </label>
                <label className="slider-field">
                  <span className="slider-label-row">
                    <span>Wallpaper Blur</span>
                    <span>{settings.theme.wallpaper.blur}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={1}
                    value={settings.theme.wallpaper.blur}
                    onChange={(e) =>
                      commitChange((c) => ({
                        ...c,
                        theme: {
                          ...c.theme,
                          wallpaper: {
                            ...c.theme.wallpaper,
                            blur: Number(e.target.value),
                          },
                        },
                      }))
                    }
                  />
                </label>
              </>
            )}

            {/* Messages & Typography controls */}
            {selected.targetId === "message-area" && (
              <>
                <ColorRow
                  label="Primary Text"
                  value={settings.theme.colors.textPrimary}
                  onChange={(v) => setColor("textPrimary", v)}
                />
                <ColorRow
                  label="Muted / Timestamps"
                  value={settings.theme.colors.textMuted}
                  onChange={(v) => setColor("textMuted", v)}
                />
                <ColorRow
                  label="Mention Highlight"
                  value={settings.theme.colors.mentionHighlight}
                  onChange={(v) => setColor("mentionHighlight", v)}
                />
                <ColorRow
                  label="Chat Background"
                  value={settings.theme.colors.bgChat}
                  onChange={(v) => setColor("bgChat", v)}
                />
                <div className="ve-field">
                  <span className="ve-field-label">Density</span>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={
                        settings.theme.typography.density === "cozy"
                          ? "seg-btn seg-btn-active"
                          : "seg-btn"
                      }
                      onClick={() =>
                        commitChange(
                          (c) => ({
                            ...c,
                            theme: {
                              ...c.theme,
                              typography: {
                                ...c.theme.typography,
                                density: "cozy",
                              },
                            },
                          }),
                          true
                        )
                      }
                    >
                      Cozy
                    </button>
                    <button
                      type="button"
                      className={
                        settings.theme.typography.density === "compact"
                          ? "seg-btn seg-btn-active"
                          : "seg-btn"
                      }
                      onClick={() =>
                        commitChange(
                          (c) => ({
                            ...c,
                            theme: {
                              ...c.theme,
                              typography: {
                                ...c.theme.typography,
                                density: "compact",
                              },
                            },
                          }),
                          true
                        )
                      }
                    >
                      Compact
                    </button>
                  </div>
                </div>
                <label className="slider-field">
                  <span className="slider-label-row">
                    <span>Message Spacing</span>
                    <span>{settings.theme.typography.messageSpacing}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={14}
                    step={1}
                    value={settings.theme.typography.messageSpacing}
                    onChange={(e) =>
                      commitChange((c) => ({
                        ...c,
                        theme: {
                          ...c.theme,
                          typography: {
                            ...c.theme.typography,
                            messageSpacing: Number(e.target.value),
                          },
                        },
                      }))
                    }
                  />
                </label>
                <div className="ve-mini-toggles">
                  {(
                    [
                      ["showAvatars", "Avatars"],
                      ["showTimestamps", "Times"],
                      ["showReactions", "Reactions"],
                      ["showEmbeds", "Embeds"],
                    ] as const
                  ).map(([k, lbl]) => {
                    const active = settings.declutter[k];
                    return (
                      <button
                        key={k}
                        type="button"
                        className={
                          active ? "ve-pill ve-pill-on" : "ve-pill"
                        }
                        onClick={() => setDeclutterKey(k, !active)}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Header / Composer / User Panel / Tab Bar controls */}
            {(selected.targetId === "composer" ||
              selected.targetId === "chat-header" ||
              selected.targetId === "chat-header-actions" ||
              selected.targetId === "user-panel" ||
              selected.targetId === "tabbar") && (
              <>
                <ColorRow
                  label="Elevated Surface"
                  value={settings.theme.colors.bgElevated}
                  onChange={(v) => setColor("bgElevated", v)}
                />
                <ColorRow
                  label="Accent Color"
                  value={settings.theme.colors.accent}
                  onChange={(v) => setColor("accent", v)}
                />
                <ColorRow
                  label="Border Color"
                  value={settings.theme.colors.border}
                  onChange={(v) => setColor("border", v)}
                />
                <label className="slider-field">
                  <span className="slider-label-row">
                    <span>Corner Radius</span>
                    <span>{settings.theme.typography.borderRadius}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={16}
                    step={1}
                    value={settings.theme.typography.borderRadius}
                    onChange={(e) =>
                      commitChange((c) => ({
                        ...c,
                        theme: {
                          ...c.theme,
                          typography: {
                            ...c.theme.typography,
                            borderRadius: Number(e.target.value),
                          },
                        },
                      }))
                    }
                  />
                </label>
              </>
            )}

            {/* Individual Composer Button controls */}
            {selected.targetId.startsWith("composer:") && (
              <>
                <ColorRow
                  label="Accent Color"
                  value={settings.theme.colors.accent}
                  onChange={(v) => setColor("accent", v)}
                />
                {selected.targetId !== "composer:attach" && (
                  <div className="ve-field">
                    <span className="ve-field-label">
                      Order (or drag directly on bar)
                    </span>
                    <div className="ve-order-row">
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() =>
                          shiftComposerButton(
                            selected.targetId.replace(
                              "composer:",
                              ""
                            ) as ComposerActionKey,
                            -1
                          )
                        }
                      >
                        &larr; Move Left
                      </button>
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() =>
                          shiftComposerButton(
                            selected.targetId.replace(
                              "composer:",
                              ""
                            ) as ComposerActionKey,
                            1
                          )
                        }
                      >
                        Move Right &rarr;
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Individual Home Sidebar Section controls */}
            {selected.targetId.startsWith("sidebar:") && (
              <>
                <ColorRow
                  label="Sidebar Surface"
                  value={settings.theme.colors.bgSidebar}
                  onChange={(v) => setColor("bgSidebar", v)}
                />
                <ColorRow
                  label="Accent Color"
                  value={settings.theme.colors.accent}
                  onChange={(v) => setColor("accent", v)}
                />
                <div className="ve-field">
                  <span className="ve-field-label">
                    Section Order (or drag vertically)
                  </span>
                  <div className="ve-order-row">
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() =>
                        shiftSidebarSection(
                          selected.targetId.replace(
                            "sidebar:",
                            ""
                          ) as SidebarSectionKey,
                          -1
                        )
                      }
                    >
                      &uarr; Move Up
                    </button>
                    <button
                      type="button"
                      className="btn-subtle btn-compact"
                      onClick={() =>
                        shiftSidebarSection(
                          selected.targetId.replace(
                            "sidebar:",
                            ""
                          ) as SidebarSectionKey,
                          1
                        )
                      }
                    >
                      Move Down &darr;
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Hide / Show Element Toggle */}
            {hideMeta && (
              <div className="ve-hide-row">
                <span className="ve-field-label">Visible in Client</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.declutter[hideMeta.key]}
                  className={
                    settings.declutter[hideMeta.key]
                      ? "switch-pill switch-pill-on"
                      : "switch-pill"
                  }
                  onClick={() => {
                    const nextVisible = !settings.declutter[hideMeta.key];
                    setDeclutterKey(hideMeta.key, nextVisible);
                    if (!nextVisible) {
                      setSelected(null);
                      onNotify(
                        `Hid ${hideMeta.label} (restore anytime from Hidden menu)`
                      );
                    }
                  }}
                >
                  <span className="switch-thumb" />
                </button>
              </div>
            )}
          </div>

          <footer className="ve-inspector-foot">
            <button
              type="button"
              className="discreet-link"
              onClick={() => resetSelectedElement(selected.targetId)}
            >
              Reset this element
            </button>
          </footer>
        </div>
      )}
    </>
  );
}
