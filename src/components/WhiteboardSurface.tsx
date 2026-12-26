import {
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { downloadMediaFile, relayStreamFrame } from "../lib/api";
import { IconClose, IconDock, IconPopout } from "./Icons";

export type WhiteboardTool =
  | "select"
  | "pan"
  | "pen"
  | "highlighter"
  | "eraser"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "sticky"
  | "laser";

export type PaperStyle = "blank" | "grid" | "ruled" | "dots";

interface Point {
  x: number;
  y: number;
  p?: number; // stylus pressure 0..1
}

type BoardItem =
  | {
      id: string;
      kind: "stroke";
      isHighlighter: boolean;
      color: string;
      size: number;
      points: Point[];
    }
  | {
      id: string;
      kind: "line" | "arrow" | "rect" | "ellipse";
      color: string;
      size: number;
      filled: boolean;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }
  | {
      id: string;
      kind: "text";
      color: string;
      fontSize: number;
      x: number;
      y: number;
      text: string;
    }
  | {
      id: string;
      kind: "sticky";
      bgColor: string;
      x: number;
      y: number;
      w: number;
      h: number;
      text: string;
    };

interface LaserSample {
  x: number;
  y: number;
  t: number;
}

interface BoardPage {
  id: string;
  name: string;
  paper: PaperStyle;
  items: BoardItem[];
  undoStack: BoardItem[][];
  redoStack: BoardItem[][];
}

interface PersistedBoardState {
  pages: BoardPage[];
  activePageId: string;
  darkBoard: boolean;
  camera: { x: number; y: number; zoom: number };
}

const INK_COLORS = [
  "#14161f", // Ink Black (default on white)
  "#3b4252", // Graphite
  "#e03131", // Crimson Red
  "#f76707", // Orange
  "#f59f00", // Amber / Gold
  "#2f9e44", // Forest Green
  "#0c8599", // Teal
  "#1971c2", // Royal Blue
  "#5865f2", // Blurple
  "#ae3ec9", // Purple
  "#ffffff", // Chalk White (for dark board)
];

const HIGHLIGHTER_COLORS = [
  "#ffe63b", // OneNote Yellow
  "#7dff9e", // Neon Mint
  "#74d4ff", // Sky Cyan
  "#ff8dc7", // Pink
  "#ffb35c", // Peach
];

const STICKY_COLORS = [
  "#fff4a3", // Classic Yellow
  "#c9f7dc", // Mint
  "#cde9ff", // Sky
  "#ffd6e5", // Rose
];

// Preserves pages, strokes, undo history & camera across chat switches and spotlight toggles.
const boardStore = new Map<string, PersistedBoardState>();

function makeInitialBoard(): PersistedBoardState {
  const firstId = `page-${Date.now()}`;
  return {
    pages: [
      {
        id: firstId,
        name: "Page 1",
        paper: "blank",
        items: [],
        undoStack: [],
        redoStack: [],
      },
    ],
    activePageId: firstId,
    darkBoard: false, // Crisp white whiteboard by default!
    camera: { x: 0, y: 0, zoom: 1 },
  };
}

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function getItemBounds(item: BoardItem): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  if (item.kind === "stroke") {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of item.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
    const pad = Math.max(6, item.size * 0.7);
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(12, maxX - minX + pad * 2),
      h: Math.max(12, maxY - minY + pad * 2),
    };
  }
  if (item.kind === "sticky") {
    return { x: item.x, y: item.y, w: item.w, h: item.h };
  }
  if (item.kind === "text") {
    const lines = item.text.split("\n");
    const maxLen = lines.reduce((acc, l) => Math.max(acc, l.length), 1);
    const w = Math.max(48, maxLen * item.fontSize * 0.62 + 16);
    const h = Math.max(item.fontSize * 1.4, lines.length * item.fontSize * 1.35 + 8);
    return { x: item.x - 4, y: item.y - 4, w, h };
  }
  const minX = Math.min(item.x1, item.x2);
  const minY = Math.min(item.y1, item.y2);
  const maxX = Math.max(item.x1, item.x2);
  const maxY = Math.max(item.y1, item.y2);
  const pad = Math.max(6, item.size);
  return {
    x: minX - pad,
    y: minY - pad,
    w: Math.max(14, maxX - minX + pad * 2),
    h: Math.max(14, maxY - minY + pad * 2),
  };
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestItem(item: BoardItem, wx: number, wy: number, tol: number): boolean {
  if (item.kind === "stroke") {
    const r = Math.max(tol, item.isHighlighter ? item.size * 2.2 : item.size * 1.3);
    const pts = item.points;
    if (pts.length === 1) {
      return Math.hypot(wx - pts[0].x, wy - pts[0].y) <= r;
    }
    for (let i = 1; i < pts.length; i++) {
      if (distToSegment(wx, wy, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= r) {
        return true;
      }
    }
    return false;
  }
  if (item.kind === "line" || item.kind === "arrow") {
    return (
      distToSegment(wx, wy, item.x1, item.y1, item.x2, item.y2) <=
      Math.max(tol, item.size + 6)
    );
  }
  if (item.kind === "sticky" || item.kind === "text") {
    const b = getItemBounds(item);
    return wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h;
  }
  if (item.kind === "rect") {
    const minX = Math.min(item.x1, item.x2);
    const maxX = Math.max(item.x1, item.x2);
    const minY = Math.min(item.y1, item.y2);
    const maxY = Math.max(item.y1, item.y2);
    if (item.filled) {
      return wx >= minX && wx <= maxX && wy >= minY && wy <= maxY;
    }
    const edge = Math.max(tol, item.size + 5);
    const nearX =
      (Math.abs(wx - minX) <= edge || Math.abs(wx - maxX) <= edge) &&
      wy >= minY - edge &&
      wy <= maxY + edge;
    const nearY =
      (Math.abs(wy - minY) <= edge || Math.abs(wy - maxY) <= edge) &&
      wx >= minX - edge &&
      wx <= maxX + edge;
    return nearX || nearY;
  }
  // ellipse
  const cx = (item.x1 + item.x2) / 2;
  const cy = (item.y1 + item.y2) / 2;
  const rx = Math.max(4, Math.abs(item.x2 - item.x1) / 2);
  const ry = Math.max(4, Math.abs(item.y2 - item.y1) / 2);
  const norm = ((wx - cx) / rx) ** 2 + ((wy - cy) / ry) ** 2;
  if (item.filled) return norm <= 1.06;
  const edgeRatio = Math.max(tol, item.size + 6) / Math.min(rx, ry);
  return Math.abs(Math.sqrt(norm) - 1) <= Math.max(0.14, edgeRatio);
}

function translateItem(item: BoardItem, dx: number, dy: number): BoardItem {
  if (item.kind === "stroke") {
    return {
      ...item,
      points: item.points.map((pt) => ({ ...pt, x: pt.x + dx, y: pt.y + dy })),
    };
  }
  if (item.kind === "text" || item.kind === "sticky") {
    return { ...item, x: item.x + dx, y: item.y + dy };
  }
  return {
    ...item,
    x1: item.x1 + dx,
    y1: item.y1 + dy,
    x2: item.x2 + dx,
    y2: item.y2 + dy,
  };
}

function drawPaperBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: { x: number; y: number; zoom: number },
  paper: PaperStyle,
  darkBoard: boolean
) {
  ctx.fillStyle = darkBoard ? "#14161e" : "#ffffff";
  ctx.fillRect(0, 0, width, height);

  if (paper === "blank") return;

  const spacing = 28 * camera.zoom;
  if (spacing < 7) return;

  const offsetX = ((camera.x * camera.zoom) % spacing + spacing) % spacing;
  const offsetY = ((camera.y * camera.zoom) % spacing + spacing) % spacing;

  ctx.save();
  if (paper === "grid") {
    ctx.strokeStyle = darkBoard
      ? "rgba(255, 255, 255, 0.065)"
      : "rgba(37, 99, 235, 0.11)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offsetX; x < width; x += spacing) {
      const rx = Math.round(x) + 0.5;
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, height);
    }
    for (let y = offsetY; y < height; y += spacing) {
      const ry = Math.round(y) + 0.5;
      ctx.moveTo(0, ry);
      ctx.lineTo(width, ry);
    }
    ctx.stroke();
  } else if (paper === "ruled") {
    const lineGap = 32 * camera.zoom;
    const oy = ((camera.y * camera.zoom) % lineGap + lineGap) % lineGap;
    ctx.strokeStyle = darkBoard
      ? "rgba(255, 255, 255, 0.08)"
      : "rgba(59, 130, 246, 0.17)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = oy; y < height; y += lineGap) {
      const ry = Math.round(y) + 0.5;
      ctx.moveTo(0, ry);
      ctx.lineTo(width, ry);
    }
    ctx.stroke();

    // Subtle OneNote vertical margin rule
    const marginX = 76 * camera.zoom + camera.x * camera.zoom;
    if (marginX > 0 && marginX < width) {
      ctx.strokeStyle = darkBoard
        ? "rgba(240, 71, 71, 0.2)"
        : "rgba(239, 68, 68, 0.24)";
      ctx.beginPath();
      ctx.moveTo(Math.round(marginX) + 0.5, 0);
      ctx.lineTo(Math.round(marginX) + 0.5, height);
      ctx.stroke();
    }
  } else if (paper === "dots") {
    ctx.fillStyle = darkBoard
      ? "rgba(255, 255, 255, 0.16)"
      : "rgba(100, 116, 139, 0.28)";
    const r = Math.max(1, Math.min(2, 1.3 * camera.zoom));
    for (let x = offsetX; x < width; x += spacing) {
      for (let y = offsetY; y < height; y += spacing) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawBoardItem(
  ctx: CanvasRenderingContext2D,
  item: BoardItem,
  darkBoard: boolean
) {
  ctx.save();
  if (item.kind === "stroke") {
    const pts = item.points;
    if (pts.length === 0) {
      ctx.restore();
      return;
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    if (item.isHighlighter) {
      ctx.globalAlpha = darkBoard ? 0.34 : 0.42;
      ctx.lineWidth = Math.max(12, item.size * 4.2);
      ctx.lineCap = "butt";
      if (!darkBoard) {
        ctx.globalCompositeOperation = "multiply";
      }
    } else {
      ctx.globalAlpha = 1;
      ctx.lineWidth = item.size;
    }

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  } else if (item.kind === "line") {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.size;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(item.x1, item.y1);
    ctx.lineTo(item.x2, item.y2);
    ctx.stroke();
  } else if (item.kind === "arrow") {
    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = item.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const angle = Math.atan2(item.y2 - item.y1, item.x2 - item.x1);
    const headLen = Math.max(12, item.size * 3.8);
    ctx.beginPath();
    ctx.moveTo(item.x1, item.y1);
    ctx.lineTo(
      item.x2 - Math.cos(angle) * (headLen * 0.55),
      item.y2 - Math.sin(angle) * (headLen * 0.55)
    );
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(item.x2, item.y2);
    ctx.lineTo(
      item.x2 - headLen * Math.cos(angle - Math.PI / 6),
      item.y2 - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.lineTo(
      item.x2 - headLen * Math.cos(angle + Math.PI / 6),
      item.y2 - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.closePath();
    ctx.fill();
  } else if (item.kind === "rect") {
    const x = Math.min(item.x1, item.x2);
    const y = Math.min(item.y1, item.y2);
    const w = Math.abs(item.x2 - item.x1);
    const h = Math.abs(item.y2 - item.y1);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.size;
    ctx.lineJoin = "round";
    if (item.filled) {
      ctx.fillStyle = item.color;
      ctx.globalAlpha = 0.16;
      ctx.fillRect(x, y, w, h);
      ctx.globalAlpha = 1;
    }
    ctx.strokeRect(x, y, w, h);
  } else if (item.kind === "ellipse") {
    const cx = (item.x1 + item.x2) / 2;
    const cy = (item.y1 + item.y2) / 2;
    const rx = Math.abs(item.x2 - item.x1) / 2;
    const ry = Math.abs(item.y2 - item.y1) / 2;
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.size;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    if (item.filled) {
      ctx.fillStyle = item.color;
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.stroke();
  } else if (item.kind === "text") {
    ctx.fillStyle = item.color;
    ctx.font = `500 ${item.fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = "top";
    const lines = item.text.split("\n");
    const lineH = item.fontSize * 1.35;
    lines.forEach((line, idx) => {
      ctx.fillText(line, item.x, item.y + idx * lineH);
    });
  } else if (item.kind === "sticky") {
    // Soft OneNote sticky note card
    ctx.shadowColor = "rgba(15, 23, 42, 0.18)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = item.bgColor;
    ctx.beginPath();
    ctx.roundRect(item.x, item.y, item.w, item.h, 8);
    ctx.fill();

    ctx.shadowColor = "transparent";
    // Subtle header bar
    ctx.fillStyle = "rgba(15, 23, 42, 0.07)";
    ctx.beginPath();
    ctx.roundRect(item.x, item.y, item.w, 22, [8, 8, 0, 0]);
    ctx.fill();

    ctx.strokeStyle = "rgba(15, 23, 42, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(item.x, item.y, item.w, item.h, 8);
    ctx.stroke();

    // Wrapped note text
    ctx.fillStyle = "#181a24";
    const fs = 14;
    ctx.font = `500 ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = "top";
    const padX = 12;
    const maxW = item.w - padX * 2;
    const rawLines = item.text.split("\n");
    const wrapped: string[] = [];
    for (const raw of rawLines) {
      const words = raw.split(" ");
      let cur = "";
      for (const word of words) {
        const test = cur ? `${cur} ${word}` : word;
        if (ctx.measureText(test).width > maxW && cur) {
          wrapped.push(cur);
          cur = word;
        } else {
          cur = test;
        }
      }
      wrapped.push(cur);
    }
    let ty = item.y + 30;
    const maxY = item.y + item.h - 14;
    for (const line of wrapped) {
      if (ty > maxY) break;
      ctx.fillText(line, item.x + padX, ty);
      ty += fs * 1.38;
    }
  }
  ctx.restore();
}

export interface WhiteboardSurfaceProps {
  streamId: string;
  isPoppedOut: boolean;
  onPopout?: () => void;
  onDockBack?: () => void;
  onStop?: () => void;
  onMetrics?: (m: {
    width: number;
    height: number;
    liveFps: number;
    status: "playing";
    errorMsg: null;
  }) => void;
}

export function WhiteboardSurface({
  streamId,
  isPoppedOut,
  onPopout,
  onDockBack,
  onStop,
  onMetrics,
}: WhiteboardSurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [board, setBoard] = useState<PersistedBoardState>(() => {
    const existing = boardStore.get(streamId);
    if (existing) return existing;
    const init = makeInitialBoard();
    boardStore.set(streamId, init);
    return init;
  });

  const boardRef = useRef(board);
  boardRef.current = board;
  useEffect(() => {
    boardStore.set(streamId, board);
  }, [board, streamId]);

  const [tool, setTool] = useState<WhiteboardTool>("pen");
  const [inkColor, setInkColor] = useState<string>("#14161f");
  const [highlighterColor, setHighlighterColor] = useState<string>("#ffe63b");
  const [stickyColor, setStickyColor] = useState<string>("#fff4a3");
  const [strokeSize, setStrokeSize] = useState<number>(3);
  const [shapeFilled, setShapeFilled] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState<boolean>(false);
  const [statusFlash, setStatusFlash] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: 1280,
    h: 720,
  });

  // Active inline text / sticky editor overlay
  const [editingOverlay, setEditingOverlay] = useState<{
    id: string | null;
    kind: "text" | "sticky";
    wx: number;
    wy: number;
    w: number;
    h: number;
    value: string;
    color: string;
    fontSize: number;
  } | null>(null);

  // Live drawing interaction refs (kept out of React state for buttery 60fps pointer ink)
  const draftItemRef = useRef<BoardItem | null>(null);
  const dragModeRef = useRef<
    | null
    | { kind: "pan"; startClientX: number; startClientY: number; origX: number; origY: number }
    | { kind: "move"; itemId: string; lastWx: number; lastWy: number; moved: boolean }
    | { kind: "erase"; erasedAny: boolean }
    | { kind: "draw" }
    | { kind: "laser" }
  >(null);
  const laserTrailRef = useRef<LaserSample[]>([]);
  const lastRelayRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);

  const activePage =
    board.pages.find((p) => p.id === board.activePageId) ?? board.pages[0];

  const showFlash = useCallback((msg: string) => {
    setStatusFlash(msg);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => setStatusFlash(null), 1800);
  }, []);

  const mutateActivePage = useCallback(
    (updater: (page: BoardPage) => BoardPage) => {
      setBoard((prev) => ({
        ...prev,
        pages: prev.pages.map((p) =>
          p.id === prev.activePageId ? updater(p) : p
        ),
      }));
    },
    []
  );

  const commitPageItems = useCallback(
    (nextItems: BoardItem[]) => {
      mutateActivePage((page) => {
        const nextUndo = [...page.undoStack, page.items];
        if (nextUndo.length > 60) nextUndo.shift();
        return {
          ...page,
          items: nextItems,
          undoStack: nextUndo,
          redoStack: [],
        };
      });
    },
    [mutateActivePage]
  );

  const handleUndo = useCallback(() => {
    setSelectedId(null);
    mutateActivePage((page) => {
      if (page.undoStack.length === 0) return page;
      const previous = page.undoStack[page.undoStack.length - 1];
      return {
        ...page,
        items: previous,
        undoStack: page.undoStack.slice(0, -1),
        redoStack: [...page.redoStack, page.items],
      };
    });
  }, [mutateActivePage]);

  const handleRedo = useCallback(() => {
    setSelectedId(null);
    mutateActivePage((page) => {
      if (page.redoStack.length === 0) return page;
      const next = page.redoStack[page.redoStack.length - 1];
      return {
        ...page,
        items: next,
        undoStack: [...page.undoStack, page.items],
        redoStack: page.redoStack.slice(0, -1),
      };
    });
  }, [mutateActivePage]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    const page =
      boardRef.current.pages.find((p) => p.id === boardRef.current.activePageId) ??
      boardRef.current.pages[0];
    if (!page) return;
    const filtered = page.items.filter((i) => i.id !== selectedId);
    if (filtered.length !== page.items.length) {
      commitPageItems(filtered);
    }
    setSelectedId(null);
  }, [commitPageItems, selectedId]);

  const renderScene = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(320, canvasSize.w);
    const cssH = Math.max(200, canvasSize.h);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const cur = boardRef.current;
    const page =
      cur.pages.find((p) => p.id === cur.activePageId) ?? cur.pages[0];

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background + OneNote paper rules/grid/dots
    drawPaperBackground(ctx, cssW, cssH, cur.camera, page.paper, cur.darkBoard);

    // 2. World-space vector objects (highlighters first, then crisp ink/shapes/notes)
    ctx.save();
    ctx.translate(cur.camera.x * cur.camera.zoom, cur.camera.y * cur.camera.zoom);
    ctx.scale(cur.camera.zoom, cur.camera.zoom);

    const allItems = draftItemRef.current
      ? [...page.items, draftItemRef.current]
      : page.items;

    // Draw highlighters beneath ink for true OneNote readability
    for (const item of allItems) {
      if (item.kind === "stroke" && item.isHighlighter) {
        drawBoardItem(ctx, item, cur.darkBoard);
      }
    }
    for (const item of allItems) {
      if (!(item.kind === "stroke" && item.isHighlighter)) {
        if (editingOverlay?.id && item.id === editingOverlay.id) continue;
        drawBoardItem(ctx, item, cur.darkBoard);
      }
    }

    // Selection bounding box
    if (selectedId) {
      const sel = page.items.find((i) => i.id === selectedId);
      if (sel) {
        const b = getItemBounds(sel);
        ctx.save();
        ctx.strokeStyle = "#5865f2";
        ctx.lineWidth = 1.5 / cur.camera.zoom;
        ctx.setLineDash([5 / cur.camera.zoom, 4 / cur.camera.zoom]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = "#ffffff";
        ctx.setLineDash([]);
        const hs = 6 / cur.camera.zoom;
        const corners = [
          [b.x, b.y],
          [b.x + b.w, b.y],
          [b.x, b.y + b.h],
          [b.x + b.w, b.y + b.h],
        ];
        for (const [cx, cy] of corners) {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        }
        ctx.restore();
      }
    }

    // Live Laser Pointer trail
    const now = performance.now();
    const trail = laserTrailRef.current.filter((s) => now - s.t < 1150);
    laserTrailRef.current = trail;
    if (trail.length > 1) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < trail.length; i++) {
        const age = (now - trail[i].t) / 1150;
        const alpha = Math.max(0, 1 - age);
        ctx.strokeStyle = `rgba(240, 46, 62, ${alpha * 0.9})`;
        ctx.lineWidth = (7 * alpha + 1.5) / cur.camera.zoom;
        ctx.beginPath();
        ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
        ctx.lineTo(trail[i].x, trail[i].y);
        ctx.stroke();
      }
      const tip = trail[trail.length - 1];
      ctx.fillStyle = "#ff2d43";
      ctx.shadowColor = "rgba(255, 45, 67, 0.85)";
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4.5 / cur.camera.zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
    ctx.restore();
  }, [canvasSize, editingOverlay?.id, selectedId]);

  const relayPopoutIfNeeded = useCallback(
    (force = false) => {
      if (!isPoppedOut) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const now = performance.now();
      if (!force && now - lastRelayRef.current < 90) return;
      lastRelayRef.current = now;
      const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
      void relayStreamFrame({
        stream_id: streamId,
        data_url: dataUrl,
        width: canvasSize.w,
        height: canvasSize.h,
        fps: 30,
        bitrate_kbps: 2400,
        codec: "Whiteboard",
      }).catch(() => {});
    },
    [canvasSize.h, canvasSize.w, isPoppedOut, streamId]
  );

  // Measure host element cleanly via ResizeObserver
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setCanvasSize({
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Report live metrics + re-render whenever board/selection/size changes
  useEffect(() => {
    renderScene();
    relayPopoutIfNeeded(true);
    onMetrics?.({
      width: canvasSize.w,
      height: canvasSize.h,
      liveFps: 60,
      status: "playing",
      errorMsg: null,
    });
  }, [board, selectedId, canvasSize, editingOverlay, renderScene, relayPopoutIfNeeded]);

  // Smooth fade animation loop when laser pointer trail is active
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      if (laserTrailRef.current.length > 0) {
        renderScene();
        relayPopoutIfNeeded(false);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [renderScene, relayPopoutIfNeeded]);

  // Keyboard shortcuts (OneNote / Excalidraw ergonomics)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        editingOverlay ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT"
      ) {
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }
      if (mod || e.altKey) return;

      const k = e.key.toLowerCase();
      const map: Record<string, WhiteboardTool> = {
        v: "select",
        h: "pan",
        p: "pen",
        m: "highlighter",
        e: "eraser",
        l: "line",
        a: "arrow",
        r: "rect",
        o: "ellipse",
        t: "text",
        s: "sticky",
        z: "laser",
      };
      if (map[k]) {
        setTool(map[k]);
        if (map[k] !== "select") setSelectedId(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [editingOverlay, handleDeleteSelected, handleRedo, handleUndo, selectedId]);

  const clientToWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = boardRef.current.camera;
    return {
      x: sx / cam.zoom - cam.x,
      y: sy / cam.zoom - cam.y,
    };
  };

  const commitEditingOverlay = useCallback(
    (overlay: typeof editingOverlay) => {
      if (!overlay) return;
      const trimmed = overlay.value.trim();
      const page =
        boardRef.current.pages.find((p) => p.id === boardRef.current.activePageId) ??
        boardRef.current.pages[0];

      if (trimmed) {
        if (overlay.id) {
          const updated = page.items.map((item) =>
            item.id === overlay.id
              ? item.kind === "text" || item.kind === "sticky"
                ? { ...item, text: overlay.value }
                : item
              : item
          );
          commitPageItems(updated);
        } else if (overlay.kind === "text") {
          const item: BoardItem = {
            id: uid("txt"),
            kind: "text",
            color: overlay.color,
            fontSize: overlay.fontSize,
            x: overlay.wx,
            y: overlay.wy,
            text: overlay.value,
          };
          commitPageItems([...page.items, item]);
          setSelectedId(item.id);
        } else {
          const item: BoardItem = {
            id: uid("note"),
            kind: "sticky",
            bgColor: overlay.color,
            x: overlay.wx,
            y: overlay.wy,
            w: overlay.w,
            h: overlay.h,
            text: overlay.value,
          };
          commitPageItems([...page.items, item]);
          setSelectedId(item.id);
        }
      } else if (overlay.id) {
        // Clearing text removes empty text/sticky node
        commitPageItems(page.items.filter((i) => i.id !== overlay.id));
      }
      setEditingOverlay(null);
    },
    [commitPageItems]
  );

  const activeTool: WhiteboardTool = spaceDown ? "pan" : tool;

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (editingOverlay) {
      commitEditingOverlay(editingOverlay);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    // Middle mouse button or Pan tool always pans smoothly
    if (e.button === 1 || activeTool === "pan") {
      dragModeRef.current = {
        kind: "pan",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: boardRef.current.camera.x,
        origY: boardRef.current.camera.y,
      };
      return;
    }

    if (e.button !== 0) return;

    const pt = clientToWorld(e.clientX, e.clientY);
    const page = activePage;
    const hitTol = 10 / boardRef.current.camera.zoom;

    if (activeTool === "select") {
      // Hit test from top-most to bottom-most
      let hit: BoardItem | null = null;
      for (let i = page.items.length - 1; i >= 0; i--) {
        if (hitTestItem(page.items[i], pt.x, pt.y, hitTol)) {
          hit = page.items[i];
          break;
        }
      }
      setSelectedId(hit?.id ?? null);
      if (hit) {
        dragModeRef.current = {
          kind: "move",
          itemId: hit.id,
          lastWx: pt.x,
          lastWy: pt.y,
          moved: false,
        };
      }
      return;
    }

    if (activeTool === "eraser") {
      dragModeRef.current = { kind: "erase", erasedAny: false };
      const remaining = page.items.filter(
        (item) => !hitTestItem(item, pt.x, pt.y, hitTol * 1.4)
      );
      if (remaining.length !== page.items.length) {
        dragModeRef.current.erasedAny = true;
        commitPageItems(remaining);
      }
      return;
    }

    if (activeTool === "laser") {
      dragModeRef.current = { kind: "laser" };
      laserTrailRef.current.push({ x: pt.x, y: pt.y, t: performance.now() });
      renderScene();
      return;
    }

    if (activeTool === "text") {
      const defaultColor =
        boardRef.current.darkBoard && inkColor === "#14161f"
          ? "#ffffff"
          : !boardRef.current.darkBoard && inkColor === "#ffffff"
            ? "#14161f"
            : inkColor;
      setEditingOverlay({
        id: null,
        kind: "text",
        wx: pt.x,
        wy: pt.y,
        w: 240,
        h: 44,
        value: "",
        color: defaultColor,
        fontSize: Math.max(15, 13 + strokeSize * 1.4),
      });
      return;
    }

    if (activeTool === "sticky") {
      setEditingOverlay({
        id: null,
        kind: "sticky",
        wx: pt.x - 95,
        wy: pt.y - 60,
        w: 196,
        h: 144,
        value: "",
        color: stickyColor,
        fontSize: 14,
      });
      return;
    }

    if (activeTool === "pen" || activeTool === "highlighter") {
      dragModeRef.current = { kind: "draw" };
      draftItemRef.current = {
        id: uid("str"),
        kind: "stroke",
        isHighlighter: activeTool === "highlighter",
        color: activeTool === "highlighter" ? highlighterColor : inkColor,
        size: strokeSize,
        points: [{ x: pt.x, y: pt.y, p: e.pressure || 0.5 }],
      };
      renderScene();
      return;
    }

    // Shapes: line, arrow, rect, ellipse
    dragModeRef.current = { kind: "draw" };
    draftItemRef.current = {
      id: uid("shp"),
      kind: activeTool,
      color: inkColor,
      size: strokeSize,
      filled: shapeFilled,
      x1: pt.x,
      y1: pt.y,
      x2: pt.x,
      y2: pt.y,
    };
    renderScene();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    e.stopPropagation();

    if (mode.kind === "pan") {
      const z = boardRef.current.camera.zoom;
      const dx = (e.clientX - mode.startClientX) / z;
      const dy = (e.clientY - mode.startClientY) / z;
      setBoard((prev) => ({
        ...prev,
        camera: { ...prev.camera, x: mode.origX + dx, y: mode.origY + dy },
      }));
      return;
    }

    const pt = clientToWorld(e.clientX, e.clientY);

    if (mode.kind === "move") {
      const dx = pt.x - mode.lastWx;
      const dy = pt.y - mode.lastWy;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
      mode.lastWx = pt.x;
      mode.lastWy = pt.y;
      if (!mode.moved) {
        // Push pre-drag snapshot once to undo stack
        mode.moved = true;
        mutateActivePage((page) => ({
          ...page,
          undoStack: [...page.undoStack.slice(-59), page.items],
          redoStack: [],
          items: page.items.map((item) =>
            item.id === mode.itemId ? translateItem(item, dx, dy) : item
          ),
        }));
      } else {
        mutateActivePage((page) => ({
          ...page,
          items: page.items.map((item) =>
            item.id === mode.itemId ? translateItem(item, dx, dy) : item
          ),
        }));
      }
      return;
    }

    if (mode.kind === "erase") {
      const hitTol = 13 / boardRef.current.camera.zoom;
      const page =
        boardRef.current.pages.find((p) => p.id === boardRef.current.activePageId) ??
        boardRef.current.pages[0];
      const remaining = page.items.filter(
        (item) => !hitTestItem(item, pt.x, pt.y, hitTol)
      );
      if (remaining.length !== page.items.length) {
        if (!mode.erasedAny) {
          mode.erasedAny = true;
          commitPageItems(remaining);
        } else {
          mutateActivePage((p) => ({ ...p, items: remaining }));
        }
      }
      return;
    }

    if (mode.kind === "laser") {
      laserTrailRef.current.push({ x: pt.x, y: pt.y, t: performance.now() });
      renderScene();
      relayPopoutIfNeeded(false);
      return;
    }

    const draft = draftItemRef.current;
    if (!draft) return;

    if (draft.kind === "stroke") {
      const last = draft.points[draft.points.length - 1];
      if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.2) {
        draft.points.push({ x: pt.x, y: pt.y, p: e.pressure || 0.5 });
      }
    } else if (
      draft.kind === "line" ||
      draft.kind === "arrow" ||
      draft.kind === "rect" ||
      draft.kind === "ellipse"
    ) {
      let x2 = pt.x;
      let y2 = pt.y;
      if (e.shiftKey) {
        const dx = x2 - draft.x1;
        const dy = y2 - draft.y1;
        if (draft.kind === "line" || draft.kind === "arrow") {
          const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(dx, dy);
          x2 = draft.x1 + Math.cos(angle) * len;
          y2 = draft.y1 + Math.sin(angle) * len;
        } else {
          const side = Math.max(Math.abs(dx), Math.abs(dy));
          x2 = draft.x1 + Math.sign(dx || 1) * side;
          y2 = draft.y1 + Math.sign(dy || 1) * side;
        }
      }
      draft.x2 = x2;
      draft.y2 = y2;
    }

    renderScene();
    relayPopoutIfNeeded(false);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    e.stopPropagation();
    dragModeRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (mode.kind === "draw" && draftItemRef.current) {
      const finished = draftItemRef.current;
      draftItemRef.current = null;
      const page =
        boardRef.current.pages.find((p) => p.id === boardRef.current.activePageId) ??
        boardRef.current.pages[0];
      commitPageItems([...page.items, finished]);
    }
    relayPopoutIfNeeded(true);
  };

  const handleCanvasDoubleClick = (e: ReactPointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const pt = clientToWorld(e.clientX, e.clientY);
    const tol = 12 / boardRef.current.camera.zoom;
    for (let i = activePage.items.length - 1; i >= 0; i--) {
      const item = activePage.items[i];
      if (
        (item.kind === "text" || item.kind === "sticky") &&
        hitTestItem(item, pt.x, pt.y, tol)
      ) {
        setEditingOverlay({
          id: item.id,
          kind: item.kind,
          wx: item.x,
          wy: item.y,
          w: item.kind === "sticky" ? item.w : 240,
          h: item.kind === "sticky" ? item.h : 48,
          value: item.text,
          color: item.kind === "sticky" ? item.bgColor : item.color,
          fontSize: item.kind === "text" ? item.fontSize : 14,
        });
        return;
      }
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      setBoard((prev) => {
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        const nextZoom = Math.max(0.25, Math.min(3.5, prev.camera.zoom * factor));
        const wx = sx / prev.camera.zoom - prev.camera.x;
        const wy = sy / prev.camera.zoom - prev.camera.y;
        return {
          ...prev,
          camera: {
            zoom: nextZoom,
            x: sx / nextZoom - wx,
            y: sy / nextZoom - wy,
          },
        };
      });
    } else {
      // Smooth OneNote-style infinite scroll panning!
      setBoard((prev) => ({
        ...prev,
        camera: {
          ...prev.camera,
          x: prev.camera.x - e.deltaX / prev.camera.zoom,
          y: prev.camera.y - e.deltaY / prev.camera.zoom,
        },
      }));
    }
  };

  const adjustZoom = (delta: number) => {
    setBoard((prev) => {
      const nextZoom = Math.max(
        0.25,
        Math.min(3.5, Math.round((prev.camera.zoom + delta) * 100) / 100)
      );
      return { ...prev, camera: { ...prev.camera, zoom: nextZoom } };
    });
  };

  const resetCamera = () => {
    setBoard((prev) => ({ ...prev, camera: { x: 0, y: 0, zoom: 1 } }));
  };

  const handleAddPage = () => {
    const newId = uid("page");
    const nextNum = board.pages.length + 1;
    setSelectedId(null);
    setBoard((prev) => ({
      ...prev,
      pages: [
        ...prev.pages,
        {
          id: newId,
          name: `Page ${nextNum}`,
          paper: activePage.paper,
          items: [],
          undoStack: [],
          redoStack: [],
        },
      ],
      activePageId: newId,
      camera: { x: 0, y: 0, zoom: 1 },
    }));
  };

  const handleRemovePage = (pageId: string) => {
    if (board.pages.length <= 1) return;
    setSelectedId(null);
    setBoard((prev) => {
      const filtered = prev.pages.filter((p) => p.id !== pageId);
      const nextActive =
        prev.activePageId === pageId ? filtered[0].id : prev.activePageId;
      return { ...prev, pages: filtered, activePageId: nextActive };
    });
  };

  const handleToggleDarkBoard = () => {
    setBoard((prev) => {
      const nextDark = !prev.darkBoard;
      if (nextDark && inkColor === "#14161f") setInkColor("#ffffff");
      else if (!nextDark && inkColor === "#ffffff") setInkColor("#14161f");
      return { ...prev, darkBoard: nextDark };
    });
  };

  const handleClearPage = () => {
    if (activePage.items.length === 0) return;
    setSelectedId(null);
    commitPageItems([]);
    showFlash("Page cleared (Ctrl+Z to undo)");
  };

  const handleSavePng = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/png");
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const safeName = activePage.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const filename = `discclient-whiteboard-${safeName}-${Date.now()}.png`;
    try {
      await downloadMediaFile({ dataBase64: base64, filename });
      showFlash(`Saved ${filename} to Downloads`);
    } catch {
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = filename;
      a.click();
      showFlash("Downloaded PNG");
    }
  };

  const handleCopyPng = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((res) =>
        canvas.toBlob(res, "image/png")
      );
      if (blob && navigator.clipboard && "ClipboardItem" in window) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        showFlash("Copied board image — paste straight into chat!");
        return;
      }
    } catch {
      // fallback
    }
    showFlash("Clipboard image copy blocked — use Save PNG");
  };

  const cursorClass =
    activeTool === "pan"
      ? "is-pan"
      : activeTool === "select"
        ? "is-select"
        : activeTool === "eraser"
          ? "is-eraser"
          : activeTool === "text"
            ? "is-text"
            : "is-draw";

  const activeSwatches =
    tool === "highlighter"
      ? HIGHLIGHTER_COLORS
      : tool === "sticky"
        ? STICKY_COLORS
        : INK_COLORS;

  const activeColor =
    tool === "highlighter"
      ? highlighterColor
      : tool === "sticky"
        ? stickyColor
        : inkColor;

  const setActiveColor = (hex: string) => {
    if (tool === "highlighter") setHighlighterColor(hex);
    else if (tool === "sticky") setStickyColor(hex);
    else {
      setInkColor(hex);
      if (tool === "eraser" || tool === "pan") setTool("pen");
    }
  };

  const isShapeTool =
    tool === "line" || tool === "arrow" || tool === "rect" || tool === "ellipse";

  return (
    <div
      className={`wb-shell ${board.darkBoard ? "is-dark-board" : "is-light-board"}`}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {/* Top OneNote-style Notebook Header Ribbon */}
      <div
        className="wb-topbar"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="wb-pages-strip">
          <span className="wb-live-badge">WHITEBOARD</span>
          {board.pages.map((p) => (
            <div
              key={p.id}
              className={`wb-page-tab ${p.id === activePage.id ? "is-active" : ""}`}
            >
              <button
                type="button"
                className="wb-page-tab-btn"
                onClick={() => {
                  setSelectedId(null);
                  setBoard((prev) => ({ ...prev, activePageId: p.id }));
                }}
              >
                {p.name}
              </button>
              {board.pages.length > 1 && (
                <button
                  type="button"
                  className="wb-page-close"
                  title={`Delete ${p.name}`}
                  onClick={() => handleRemovePage(p.id)}
                >
                  <IconClose size={9} />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="wb-icon-pill wb-add-page"
            onClick={handleAddPage}
            title="New whiteboard page"
          >
            +
          </button>
        </div>

        <div className="wb-top-controls">
          {/* Paper Style Switcher (Blank / Grid / Ruled / Dots) */}
          <div className="wb-seg" title="Paper rule style">
            {(["blank", "grid", "ruled", "dots"] as PaperStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                className={activePage.paper === st ? "is-active" : ""}
                onClick={() =>
                  mutateActivePage((page) => ({ ...page, paper: st }))
                }
              >
                {st[0].toUpperCase() + st.slice(1)}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="wb-top-btn"
            onClick={handleToggleDarkBoard}
            title="Toggle White / Dark Board"
          >
            {board.darkBoard ? "White" : "Dark"}
          </button>

          {/* Zoom Controls */}
          <div className="wb-zoom-group">
            <button
              type="button"
              className="wb-top-btn"
              onClick={() => adjustZoom(-0.15)}
              title="Zoom out (Ctrl+Wheel)"
            >
              −
            </button>
            <button
              type="button"
              className="wb-top-btn wb-zoom-readout"
              onClick={resetCamera}
              title="Reset zoom & pan to 100%"
            >
              {Math.round(board.camera.zoom * 100)}%
            </button>
            <button
              type="button"
              className="wb-top-btn"
              onClick={() => adjustZoom(0.15)}
              title="Zoom in (Ctrl+Wheel)"
            >
              +
            </button>
          </div>

          <button
            type="button"
            className="wb-top-btn"
            disabled={activePage.undoStack.length === 0}
            onClick={handleUndo}
            title="Undo (Ctrl+Z)"
          >
            Undo
          </button>
          <button
            type="button"
            className="wb-top-btn"
            disabled={activePage.redoStack.length === 0}
            onClick={handleRedo}
            title="Redo (Ctrl+Y)"
          >
            Redo
          </button>

          <button
            type="button"
            className="wb-top-btn"
            onClick={() => void handleCopyPng()}
            title="Copy image to clipboard"
          >
            Copy
          </button>
          <button
            type="button"
            className="wb-top-btn"
            onClick={() => void handleSavePng()}
            title="Save page as PNG"
          >
            PNG
          </button>
          <button
            type="button"
            className="wb-top-btn is-danger"
            onClick={handleClearPage}
            title="Clear current page"
          >
            Clear
          </button>

          {(onPopout || onDockBack) && (
            <button
              type="button"
              className="wb-top-btn"
              onClick={isPoppedOut ? onDockBack : onPopout}
              title={isPoppedOut ? "Dock back" : "Pop out whiteboard window"}
            >
              {isPoppedOut ? <IconDock size={13} /> : <IconPopout size={13} />}
            </button>
          )}
          {onStop && (
            <button
              type="button"
              className="wb-top-btn is-stop"
              onClick={onStop}
              title="Close Whiteboard"
            >
              Stop
            </button>
          )}
        </div>
      </div>

      {/* Main Infinite Canvas Viewport */}
      <div ref={hostRef} className="wb-viewport">
        <canvas
          ref={canvasRef}
          className={`wb-canvas ${cursorClass}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleCanvasDoubleClick}
          onWheel={handleWheel}
        />

        {/* Inline OneNote Text / Sticky Note Editor */}
        {editingOverlay && (
          <textarea
            className={`wb-inline-editor ${editingOverlay.kind === "sticky" ? "is-sticky" : ""}`}
            autoFocus
            value={editingOverlay.value}
            placeholder={
              editingOverlay.kind === "sticky"
                ? "Write a sticky note…"
                : "Type text… (Ctrl+Enter to finish)"
            }
            style={{
              left: (editingOverlay.wx + board.camera.x) * board.camera.zoom,
              top: (editingOverlay.wy + board.camera.y) * board.camera.zoom,
              width: editingOverlay.w * board.camera.zoom,
              minHeight: editingOverlay.h * board.camera.zoom,
              fontSize: editingOverlay.fontSize * board.camera.zoom,
              color:
                editingOverlay.kind === "sticky"
                  ? "#181a24"
                  : editingOverlay.color,
              backgroundColor:
                editingOverlay.kind === "sticky"
                  ? editingOverlay.color
                  : "transparent",
            }}
            onChange={(e) =>
              setEditingOverlay((prev) =>
                prev ? { ...prev, value: e.target.value } : null
              )
            }
            onBlur={() => commitEditingOverlay(editingOverlay)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") {
                setEditingOverlay(null);
              } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                commitEditingOverlay(editingOverlay);
              }
            }}
            onPointerDown={(e) => e.stopPropagation()}
          />
        )}

        {statusFlash && <div className="wb-toast">{statusFlash}</div>}

        {selectedId && (
          <div className="wb-selection-bar">
            <span>Selected item · Drag to move</span>
            <button
              type="button"
              className="wb-top-btn is-danger"
              onClick={handleDeleteSelected}
            >
              Delete
            </button>
          </div>
        )}

        {/* Bottom Floating OneNote / Excalidraw Tool Dock */}
        <div
          className="wb-dock"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="wb-tool-cluster">
            <ToolBtn
              active={activeTool === "select"}
              title="Select & Move (V)"
              onClick={() => setTool("select")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M5 3l14 9-7 2-3 7-4-18z" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "pan"}
              title="Pan Canvas (H or hold Space)"
              onClick={() => setTool("pan")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8l-1.5-1.5a2 2 0 0 0-2.8 2.8l5.6 5.6A4 4 0 0 0 10.1 22H15a5 5 0 0 0 5-5v-4a2 2 0 0 0-4 0" />
              </svg>
            </ToolBtn>

            <span className="wb-dock-sep" />

            <ToolBtn
              active={activeTool === "pen"}
              title="Pen (P)"
              onClick={() => setTool("pen")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 19l7-7 3 3-7 7-3-3z" />
                <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "highlighter"}
              title="Highlighter (M)"
              onClick={() => setTool("highlighter")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 11l-6 6v3h9l3-3" />
                <path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "eraser"}
              title="Stroke Eraser (E)"
              onClick={() => setTool("eraser")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 20H7L3 16c-.8-.8-.8-2 0-2.8L13.8 2.4c.8-.8 2-.8 2.8 0l5 5c.8.8.8 2 0 2.8L12 20" />
              </svg>
            </ToolBtn>

            <span className="wb-dock-sep" />

            <ToolBtn
              active={activeTool === "line"}
              title="Line (L · Shift to snap)"
              onClick={() => setTool("line")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <line x1="4" y1="20" x2="20" y2="4" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "arrow"}
              title="Arrow (A · Shift to snap)"
              onClick={() => setTool("arrow")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <line x1="5" y1="19" x2="19" y2="5" />
                <polyline points="10 5 19 5 19 14" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "rect"}
              title="Rectangle (R · Shift for square)"
              onClick={() => setTool("rect")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="4" y="5" width="16" height="14" rx="2" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "ellipse"}
              title="Circle / Ellipse (O · Shift for circle)"
              onClick={() => setTool("ellipse")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <ellipse cx="12" cy="12" rx="9" ry="7" />
              </svg>
            </ToolBtn>

            <span className="wb-dock-sep" />

            <ToolBtn
              active={activeTool === "text"}
              title="Text Box (T)"
              onClick={() => setTool("text")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <polyline points="4 7 4 4 20 4 20 7" />
                <line x1="9" y1="20" x2="15" y2="20" />
                <line x1="12" y1="4" x2="12" y2="20" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "sticky"}
              title="Sticky Note (S)"
              onClick={() => setTool("sticky")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3z" />
                <polyline points="15 3 15 9 21 9" />
              </svg>
            </ToolBtn>
            <ToolBtn
              active={activeTool === "laser"}
              title="Laser Pointer (Z)"
              onClick={() => setTool("laser")}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4" fill="#f04747" stroke="#f04747" />
                <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
              </svg>
            </ToolBtn>
          </div>

          <span className="wb-dock-sep" />

          {/* Dynamic Color Swatches */}
          <div className="wb-swatches">
            {activeSwatches.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`wb-swatch ${activeColor === hex ? "is-selected" : ""}`}
                style={{ backgroundColor: hex }}
                title={hex}
                onClick={() => setActiveColor(hex)}
              />
            ))}
          </div>

          {/* Stroke Width + Shape Fill */}
          {(tool === "pen" ||
            tool === "highlighter" ||
            isShapeTool ||
            tool === "text") && (
            <>
              <span className="wb-dock-sep" />
              <label className="wb-size-wrap" title={`Size: ${strokeSize}px`}>
                <span>{strokeSize}px</span>
                <input
                  type="range"
                  className="wb-size-slider"
                  min={1}
                  max={18}
                  step={1}
                  value={strokeSize}
                  onChange={(e) => setStrokeSize(Number(e.target.value))}
                />
              </label>
            </>
          )}

          {(tool === "rect" || tool === "ellipse") && (
            <button
              type="button"
              className={`wb-fill-btn ${shapeFilled ? "is-active" : ""}`}
              onClick={() => setShapeFilled((f) => !f)}
              title="Toggle subtle shape fill"
            >
              Fill
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ToolBtn({
  active,
  title,
  onClick,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`wb-tool-btn ${active ? "is-active" : ""}`}
      title={title}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
