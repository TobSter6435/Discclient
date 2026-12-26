import {
  MouseEvent as ReactMouseEvent,
  WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { downloadMediaFile, formatError } from "../lib/api";

export interface LightboxImage {
  url: string;
  filename: string;
}

interface MediaLightboxProps {
  items: LightboxImage[];
  initialIndex: number;
  allowEditor?: boolean;
  onClose: () => void;
}

interface Stroke {
  color: string;
  size: number;
  points: Array<{ x: number; y: number }>;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const EDITOR_COLORS = ["#f06e6e", "#f7c948", "#3ecf8e", "#5865f2", "#ffffff"];

function QuickImageEditor({
  image,
  onDone,
  onToast,
}: {
  image: LightboxImage;
  onDone: () => void;
  onToast: (msg: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [tool, setTool] = useState<"draw" | "crop">("draw");
  const [brushColor, setBrushColor] = useState(EDITOR_COLORS[0]);
  const [brushSize, setBrushSize] = useState(4);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [appliedCrop, setAppliedCrop] = useState<CropRect | null>(null);
  const [saving, setSaving] = useState(false);

  const draggingRef = useRef(false);
  const cropOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setLoaded(false);
    setLoadErr(null);
    setRotation(0);
    setStrokes([]);
    setCropRect(null);
    setAppliedCrop(null);

    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => {
      imgRef.current = el;
      setLoaded(true);
    };
    el.onerror = () => {
      setLoadErr("Image server blocked canvas editing (CORS). You can still download the original.");
    };
    el.src = image.url;
  }, [image.url]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !loaded) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const swapped = rotation % 180 !== 0;
    const fullW = swapped ? img.naturalHeight : img.naturalWidth;
    const fullH = swapped ? img.naturalWidth : img.naturalHeight;

    const maxDim = 920;
    const scale = Math.min(1, maxDim / Math.max(fullW, fullH));
    const baseW = Math.max(1, Math.round(fullW * scale));
    const baseH = Math.max(1, Math.round(fullH * scale));

    // Render rotated base onto offscreen buffer so cropping & drawing stay crisp.
    const off = document.createElement("canvas");
    off.width = baseW;
    off.height = baseH;
    const octx = off.getContext("2d");
    if (!octx) return;

    octx.save();
    octx.translate(baseW / 2, baseH / 2);
    octx.rotate((rotation * Math.PI) / 180);
    const drawW = swapped ? baseH : baseW;
    const drawH = swapped ? baseW : baseH;
    octx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    octx.restore();

    if (appliedCrop && appliedCrop.w > 8 && appliedCrop.h > 8) {
      canvas.width = Math.round(appliedCrop.w);
      canvas.height = Math.round(appliedCrop.h);
      ctx.drawImage(
        off,
        appliedCrop.x,
        appliedCrop.y,
        appliedCrop.w,
        appliedCrop.h,
        0,
        0,
        canvas.width,
        canvas.height
      );
    } else {
      canvas.width = baseW;
      canvas.height = baseH;
      ctx.drawImage(off, 0, 0);
    }

    // Draw annotations
    for (const s of strokes) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x, s.points[i].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw active crop marquee
    if (cropRect && tool === "crop") {
      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.clearRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      ctx.drawImage(
        off,
        cropRect.x,
        cropRect.y,
        cropRect.w,
        cropRect.h,
        cropRect.x,
        cropRect.y,
        cropRect.w,
        cropRect.h
      );
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
      ctx.restore();
    }
  }, [loaded, rotation, appliedCrop, strokes, cropRect, tool]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  function getCanvasCoords(e: ReactMouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e: ReactMouseEvent<HTMLCanvasElement>) {
    if (!loaded) return;
    draggingRef.current = true;
    const pt = getCanvasCoords(e);
    if (tool === "draw") {
      setStrokes((prev) => [
        ...prev,
        { color: brushColor, size: brushSize, points: [pt] },
      ]);
    } else {
      cropOriginRef.current = pt;
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
    }
  }

  function handlePointerMove(e: ReactMouseEvent<HTMLCanvasElement>) {
    if (!draggingRef.current) return;
    const pt = getCanvasCoords(e);
    if (tool === "draw") {
      setStrokes((prev) => {
        if (prev.length === 0) return prev;
        const next = [...prev];
        const last = next[next.length - 1];
        next[next.length - 1] = { ...last, points: [...last.points, pt] };
        return next;
      });
    } else if (cropOriginRef.current) {
      const ox = cropOriginRef.current.x;
      const oy = cropOriginRef.current.y;
      setCropRect({
        x: Math.min(ox, pt.x),
        y: Math.min(oy, pt.y),
        w: Math.abs(pt.x - ox),
        h: Math.abs(pt.y - oy),
      });
    }
  }

  function handlePointerUp() {
    draggingRef.current = false;
    cropOriginRef.current = null;
  }

  function applyCropSelection() {
    if (!cropRect || cropRect.w < 12 || cropRect.h < 12) return;
    setAppliedCrop(cropRect);
    setCropRect(null);
    setStrokes([]);
    setTool("draw");
  }

  async function handleSaveEdited() {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setSaving(true);
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const base = image.filename.replace(/\.[^.]+$/, "") || "image";
      const savedPath = await downloadMediaFile({
        dataBase64: dataUrl,
        filename: `${base}-edited.png`,
      });
      onToast(`Saved to ${savedPath}`);
    } catch (err) {
      onToast(formatError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyEdited() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png")
      );
      if (blob && navigator.clipboard && "ClipboardItem" in window) {
        await navigator.clipboard.write([
          new window.ClipboardItem({ "image/png": blob }),
        ]);
        onToast("Edited image copied to clipboard");
      } else {
        onToast("Clipboard image copy not supported here — use Save Copy.");
      }
    } catch {
      onToast("Could not copy image to clipboard — use Save Copy.");
    }
  }

  return (
    <div className="lightbox-editor-wrap" onClick={(e) => e.stopPropagation()}>
      <div className="lightbox-editor-toolbar">
        <button
          type="button"
          className={
            tool === "draw"
              ? "lightbox-btn lightbox-btn-active"
              : "lightbox-btn"
          }
          onClick={() => {
            setTool("draw");
            setCropRect(null);
          }}
        >
          Draw
        </button>
        <button
          type="button"
          className={
            tool === "crop"
              ? "lightbox-btn lightbox-btn-active"
              : "lightbox-btn"
          }
          onClick={() => {
            setAppliedCrop(null);
            setTool("crop");
          }}
        >
          Crop
        </button>
        {tool === "crop" && cropRect && cropRect.w >= 12 && cropRect.h >= 12 && (
          <button
            type="button"
            className="lightbox-btn lightbox-btn-primary"
            onClick={applyCropSelection}
          >
            Apply Crop
          </button>
        )}
        <button
          type="button"
          className="lightbox-btn"
          onClick={() => {
            setRotation((r) => (r + 90) % 360);
            setAppliedCrop(null);
            setCropRect(null);
            setStrokes([]);
          }}
        >
          Rotate 90°
        </button>

        {tool === "draw" && (
          <div className="editor-swatches">
            {EDITOR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={
                  brushColor === c
                    ? "editor-swatch editor-swatch-active"
                    : "editor-swatch"
                }
                style={{ backgroundColor: c }}
                onClick={() => setBrushColor(c)}
                aria-label={`Brush color ${c}`}
              />
            ))}
            <input
              type="range"
              min={2}
              max={14}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="editor-size-slider"
              title="Brush size"
            />
          </div>
        )}

        <button
          type="button"
          className="lightbox-btn"
          onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          disabled={strokes.length === 0}
        >
          Undo
        </button>
        <button
          type="button"
          className="lightbox-btn"
          onClick={() => {
            setRotation(0);
            setAppliedCrop(null);
            setCropRect(null);
            setStrokes([]);
          }}
        >
          Reset
        </button>
        <div className="lightbox-spacer" />
        <button
          type="button"
          className="lightbox-btn"
          onClick={() => void handleCopyEdited()}
          disabled={!loaded}
        >
          Copy
        </button>
        <button
          type="button"
          className="lightbox-btn lightbox-btn-primary"
          onClick={() => void handleSaveEdited()}
          disabled={!loaded || saving}
        >
          {saving ? "Saving…" : "Save Copy"}
        </button>
        <button type="button" className="lightbox-btn" onClick={onDone}>
          Done
        </button>
      </div>

      <div className="lightbox-canvas-stage">
        {loadErr ? (
          <div className="lightbox-error">{loadErr}</div>
        ) : !loaded ? (
          <span className="spinner spinner-lg" aria-hidden="true" />
        ) : (
          <canvas
            ref={canvasRef}
            className="lightbox-canvas"
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onMouseLeave={handlePointerUp}
          />
        )}
      </div>
    </div>
  );
}

export function MediaLightbox({
  items,
  initialIndex,
  allowEditor = true,
  onClose,
}: MediaLightboxProps) {
  const [index, setIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1))
  );
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [editing, setEditing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const panStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });
  const current = items[index] ?? items[0];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const goPrev = useCallback(() => {
    setEditing(false);
    resetView();
    setIndex((i) => (i - 1 + items.length) % items.length);
  }, [items.length, resetView]);

  const goNext = useCallback(() => {
    setEditing(false);
    resetView();
    setIndex((i) => (i + 1) % items.length);
  }, [items.length, resetView]);

  // Preload adjacent gallery images in background for 0ms arrow-key switching.
  useEffect(() => {
    if (items.length <= 1) return;
    const prevItem = items[(index - 1 + items.length) % items.length];
    const nextItem = items[(index + 1) % items.length];
    const urls = new Set<string>();
    if (prevItem?.url) urls.add(prevItem.url);
    if (nextItem?.url) urls.add(nextItem.url);
    urls.forEach((url) => {
      const img = new Image();
      img.decoding = "async";
      img.src = url;
    });
  }, [index, items]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (editing) setEditing(false);
        else onClose();
      } else if (!editing && items.length > 1 && e.key === "ArrowLeft") {
        goPrev();
      } else if (!editing && items.length > 1 && e.key === "ArrowRight") {
        goNext();
      } else if (!editing && (e.key === "+" || e.key === "=")) {
        setZoom((z) => Math.min(5, +(z + 0.35).toFixed(2)));
      } else if (!editing && e.key === "-") {
        setZoom((z) => {
          const next = Math.max(0.5, +(z - 0.35).toFixed(2));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing, goNext, goPrev, items.length, onClose]);

  function handleWheel(e: ReactWheelEvent<HTMLDivElement>) {
    if (editing) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setZoom((prev) => {
      const next = Math.min(5, Math.max(0.5, +(prev + delta).toFixed(2)));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }

  function handleMouseDown(e: ReactMouseEvent<HTMLDivElement>) {
    if (zoom <= 1 || editing) return;
    e.preventDefault();
    setPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  }

  function handleMouseMove(e: ReactMouseEvent<HTMLDivElement>) {
    if (!panning) return;
    setPan({
      x: panStartRef.current.origX + (e.clientX - panStartRef.current.x),
      y: panStartRef.current.origY + (e.clientY - panStartRef.current.y),
    });
  }

  function handleMouseUp() {
    setPanning(false);
  }

  async function handleDownload() {
    if (!current || downloading) return;
    setDownloading(true);
    try {
      const savedPath = await downloadMediaFile({
        url: current.url,
        filename: current.filename,
      });
      showToast(`Saved to ${savedPath}`);
    } catch (err) {
      showToast(formatError(err));
    } finally {
      setDownloading(false);
    }
  }

  if (!current) return null;

  return (
    <div
      className="lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={current.filename}
      onClick={onClose}
    >
      <header
        className="lightbox-topbar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lightbox-meta">
          <span className="lightbox-filename">{current.filename}</span>
          {items.length > 1 && (
            <span className="lightbox-counter">
              {index + 1} / {items.length}
            </span>
          )}
        </div>

        <div className="lightbox-controls">
          {!editing && (
            <>
              <button
                type="button"
                className="lightbox-btn"
                onClick={() =>
                  setZoom((z) => {
                    const next = Math.max(0.5, +(z - 0.35).toFixed(2));
                    if (next <= 1) setPan({ x: 0, y: 0 });
                    return next;
                  })
                }
                title="Zoom out"
              >
                −
              </button>
              <button
                type="button"
                className="lightbox-btn lightbox-zoom-readout"
                onClick={resetView}
                title="Reset zoom"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="lightbox-btn"
                onClick={() =>
                  setZoom((z) => Math.min(5, +(z + 0.35).toFixed(2)))
                }
                title="Zoom in"
              >
                +
              </button>
            </>
          )}

          {allowEditor && (
            <button
              type="button"
              className={
                editing ? "lightbox-btn lightbox-btn-active" : "lightbox-btn"
              }
              onClick={() => {
                resetView();
                setEditing((prev) => !prev);
              }}
            >
              {editing ? "View" : "Edit"}
            </button>
          )}

          <button
            type="button"
            className="lightbox-btn"
            onClick={() => void handleDownload()}
            disabled={downloading}
          >
            {downloading ? "Saving…" : "Download"}
          </button>

          <a
            className="lightbox-btn"
            href={current.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open original
          </a>

          <button
            type="button"
            className="lightbox-btn lightbox-close-btn"
            onClick={onClose}
            aria-label="Close viewer"
          >
            ×
          </button>
        </div>
      </header>

      {editing ? (
        <QuickImageEditor
          image={current}
          onDone={() => setEditing(false)}
          onToast={showToast}
        />
      ) : (
        <div
          className={
            zoom > 1
              ? panning
                ? "lightbox-stage lightbox-stage-grabbing"
                : "lightbox-stage lightbox-stage-grab"
              : "lightbox-stage"
          }
          onWheel={handleWheel}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
        >
          {items.length > 1 && (
            <button
              type="button"
              className="lightbox-nav lightbox-nav-prev"
              onClick={(e) => {
                e.stopPropagation();
                goPrev();
              }}
              aria-label="Previous image"
            >
              ‹
            </button>
          )}

          <img
            className="lightbox-img"
            src={current.url}
            alt={current.filename}
            draggable={false}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
            }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (zoom > 1) resetView();
              else setZoom(2);
            }}
          />

          {items.length > 1 && (
            <button
              type="button"
              className="lightbox-nav lightbox-nav-next"
              onClick={(e) => {
                e.stopPropagation();
                goNext();
              }}
              aria-label="Next image"
            >
              ›
            </button>
          )}
        </div>
      )}

      {toast && (
        <div className="lightbox-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
