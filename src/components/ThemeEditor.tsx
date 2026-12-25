import { ChangeEvent, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  THEME_PRESETS,
  ThemeColors,
  ThemeConfig,
} from "../lib/settings";
import { IconEdit } from "./Icons";

interface ThemeEditorProps {
  theme: ThemeConfig;
  onChange: (next: ThemeConfig) => void;
  onOpenVisualEditor?: () => void;
  onNotify: (msg: string) => void;
}

const COLOR_FIELDS: ReadonlyArray<{ key: keyof ThemeColors; label: string }> = [
  { key: "bgApp", label: "App / Rail Background" },
  { key: "bgSidebar", label: "Sidebar Surface" },
  { key: "bgChat", label: "Chat Surface" },
  { key: "bgElevated", label: "Elevated Surface" },
  { key: "accent", label: "Accent Color" },
  { key: "textPrimary", label: "Primary Text" },
  { key: "textMuted", label: "Muted Text" },
  { key: "border", label: "Border Color" },
  { key: "mentionHighlight", label: "Mention Highlight" },
];

export function ThemeEditor({
  theme,
  onChange,
  onOpenVisualEditor,
  onNotify,
}: ThemeEditorProps) {
  const [importDraft, setImportDraft] = useState("");
  const [showImportBox, setShowImportBox] = useState(false);
  const wallpaperFileRef = useRef<HTMLInputElement | null>(null);

  function setColor(key: keyof ThemeColors, value: string) {
    onChange({
      ...theme,
      presetId: "custom",
      colors: { ...theme.colors, [key]: value },
    });
  }

  function applyPreset(presetId: string) {
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    onChange({
      ...theme,
      presetId: preset.id,
      colors: { ...preset.colors },
    });
    onNotify(`Applied preset: ${preset.name}`);
  }

  function handleWallpaperUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChange({
          ...theme,
          wallpaper: { ...theme.wallpaper, url: reader.result },
        });
        onNotify("Wallpaper image applied");
      }
    };
    reader.readAsDataURL(file);
  }

  function handleExportJson() {
    const payload = JSON.stringify(theme, null, 2);
    void navigator.clipboard?.writeText(payload).then(() => {
      onNotify("Theme JSON copied to clipboard");
    });
  }

  function handleImportJson() {
    try {
      const parsed = JSON.parse(importDraft) as Partial<ThemeConfig>;
      if (!parsed || typeof parsed !== "object") {
        throw new Error("Invalid theme JSON");
      }
      onChange({
        presetId: parsed.presetId ?? "custom",
        colors: { ...DEFAULT_SETTINGS.theme.colors, ...(parsed.colors ?? {}) },
        wallpaper: {
          ...DEFAULT_SETTINGS.theme.wallpaper,
          ...(parsed.wallpaper ?? {}),
        },
        typography: {
          ...DEFAULT_SETTINGS.theme.typography,
          ...(parsed.typography ?? {}),
        },
        customCss:
          typeof parsed.customCss === "string"
            ? parsed.customCss
            : theme.customCss,
      });
      setImportDraft("");
      setShowImportBox(false);
      onNotify("Imported theme JSON");
    } catch {
      onNotify("Could not parse theme JSON");
    }
  }

  return (
    <div className="settings-section-stack">
      <div className="settings-header-row">
        <div>
          <h2 className="settings-page-title">Appearance &amp; Theme Studio</h2>
          <p className="settings-page-desc">
            Every color, surface, wallpaper, font, and CSS rule updates live across Discclient.
          </p>
        </div>
        <div className="settings-header-actions">
          {onOpenVisualEditor && (
            <button
              type="button"
              className="btn-cta btn-cta-xs ve-launch-btn"
              onClick={onOpenVisualEditor}
              title="Edit colors, wallpaper, and layout directly on the live client (Ctrl+Shift+E)"
            >
              <IconEdit size={13} />
              <span>Open Live Visual Editor</span>
            </button>
          )}
          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={handleExportJson}
          >
            Export JSON
          </button>
          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={() => setShowImportBox((p) => !p)}
          >
            Import JSON
          </button>
          <button
            type="button"
            className="btn-ghost btn-ghost-sm"
            onClick={() => {
              onChange({ ...DEFAULT_SETTINGS.theme });
              onNotify("Reset theme to default");
            }}
          >
            Reset Theme
          </button>
        </div>
      </div>

      {showImportBox && (
        <div className="settings-card">
          <label className="field-label" htmlFor="theme-import-textarea">
            Paste Theme JSON
          </label>
          <textarea
            id="theme-import-textarea"
            className="text-input text-input-mono settings-textarea"
            rows={4}
            value={importDraft}
            onChange={(e) => setImportDraft(e.target.value)}
            placeholder='{"colors": {"accent": "#5865f2", ...}}'
          />
          <div className="settings-row-end">
            <button
              type="button"
              className="btn-subtle btn-compact"
              onClick={() => setShowImportBox(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn-cta btn-cta-xs"
              onClick={handleImportJson}
              disabled={!importDraft.trim()}
            >
              Apply Imported Theme
            </button>
          </div>
        </div>
      )}

      {/* Built-in Presets */}
      <section className="settings-card">
        <h3 className="settings-card-title">Built-In Presets</h3>
        <div className="preset-grid">
          {THEME_PRESETS.map((preset) => {
            const active = theme.presetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={
                  active ? "preset-card preset-card-active" : "preset-card"
                }
                onClick={() => applyPreset(preset.id)}
              >
                <div className="preset-swatches">
                  <span style={{ background: preset.colors.bgApp }} />
                  <span style={{ background: preset.colors.bgSidebar }} />
                  <span style={{ background: preset.colors.bgChat }} />
                  <span style={{ background: preset.colors.accent }} />
                </div>
                <span className="preset-name">{preset.name}</span>
                <span className="preset-desc">{preset.description}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Live Color Tokens */}
      <section className="settings-card">
        <h3 className="settings-card-title">Theme Colors</h3>
        <div className="color-token-grid">
          {COLOR_FIELDS.map(({ key, label }) => {
            const val = theme.colors[key];
            return (
              <div className="color-token-item" key={key}>
                <span className="color-token-label">{label}</span>
                <div className="color-token-controls">
                  <input
                    type="color"
                    className="color-picker-swatch"
                    value={/^#[0-9a-fA-F]{6}$/.test(val) ? val : "#111217"}
                    onChange={(e) => setColor(key, e.target.value)}
                    aria-label={label}
                  />
                  <input
                    type="text"
                    className="text-input text-input-mono color-hex-input"
                    value={val}
                    onChange={(e) => setColor(key, e.target.value)}
                    spellCheck={false}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Wallpaper / Background */}
      <section className="settings-card">
        <div className="settings-card-header">
          <h3 className="settings-card-title">Wallpaper &amp; Backdrop</h3>
          {(theme.wallpaper.url || theme.wallpaper.gradient) && (
            <button
              type="button"
              className="discreet-link"
              onClick={() =>
                onChange({
                  ...theme,
                  wallpaper: { ...DEFAULT_SETTINGS.theme.wallpaper },
                })
              }
            >
              Clear Wallpaper
            </button>
          )}
        </div>

        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="wallpaper-url">
              Image URL or Local File
            </label>
            <div className="settings-inline-input">
              <input
                id="wallpaper-url"
                type="text"
                className="text-input"
                value={
                  theme.wallpaper.url.startsWith("data:")
                    ? "(Local uploaded image)"
                    : theme.wallpaper.url
                }
                onChange={(e) =>
                  onChange({
                    ...theme,
                    wallpaper: { ...theme.wallpaper, url: e.target.value },
                  })
                }
                placeholder="https://example.com/wallpaper.jpg"
              />
              <input
                ref={wallpaperFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={handleWallpaperUpload}
              />
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => wallpaperFileRef.current?.click()}
              >
                Upload
              </button>
            </div>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="wallpaper-grad">
              Optional CSS Gradient
            </label>
            <input
              id="wallpaper-grad"
              type="text"
              className="text-input text-input-mono"
              value={theme.wallpaper.gradient}
              onChange={(e) =>
                onChange({
                  ...theme,
                  wallpaper: { ...theme.wallpaper, gradient: e.target.value },
                })
              }
              placeholder="linear-gradient(135deg, #0b1026, #1b1132)"
            />
          </div>
        </div>

        <div className="slider-grid">
          <label className="slider-field">
            <span className="slider-label-row">
              <span>Opacity</span>
              <span>{Math.round(theme.wallpaper.opacity * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={theme.wallpaper.opacity}
              onChange={(e) =>
                onChange({
                  ...theme,
                  wallpaper: {
                    ...theme.wallpaper,
                    opacity: Number(e.target.value),
                  },
                })
              }
            />
          </label>

          <label className="slider-field">
            <span className="slider-label-row">
              <span>Blur</span>
              <span>{theme.wallpaper.blur}px</span>
            </span>
            <input
              type="range"
              min={0}
              max={24}
              step={1}
              value={theme.wallpaper.blur}
              onChange={(e) =>
                onChange({
                  ...theme,
                  wallpaper: {
                    ...theme.wallpaper,
                    blur: Number(e.target.value),
                  },
                })
              }
            />
          </label>

          <label className="slider-field">
            <span className="slider-label-row">
              <span>Brightness</span>
              <span>{Math.round(theme.wallpaper.brightness * 100)}%</span>
            </span>
            <input
              type="range"
              min={0.2}
              max={1.4}
              step={0.05}
              value={theme.wallpaper.brightness}
              onChange={(e) =>
                onChange({
                  ...theme,
                  wallpaper: {
                    ...theme.wallpaper,
                    brightness: Number(e.target.value),
                  },
                })
              }
            />
          </label>
        </div>
      </section>

      {/* Typography & Density */}
      <section className="settings-card">
        <h3 className="settings-card-title">Typography &amp; Density</h3>
        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="font-family-select">
              Font Family
            </label>
            <select
              id="font-family-select"
              className="text-input"
              value={theme.typography.fontFamily}
              onChange={(e) =>
                onChange({
                  ...theme,
                  typography: {
                    ...theme.typography,
                    fontFamily: e.target.value,
                  },
                })
              }
            >
              <option value="system">System UI (Default)</option>
              <option value="inter">Inter / Clean Sans</option>
              <option value="mono">Monospace (Technical)</option>
              <option value="serif">Editorial Serif</option>
              <option value="rounded">Soft Rounded</option>
            </select>
          </div>

          <div className="settings-field">
            <span className="field-label">Message Density</span>
            <div className="segmented-control">
              <button
                type="button"
                className={
                  theme.typography.density === "cozy"
                    ? "seg-btn seg-btn-active"
                    : "seg-btn"
                }
                onClick={() =>
                  onChange({
                    ...theme,
                    typography: { ...theme.typography, density: "cozy" },
                  })
                }
              >
                Cozy
              </button>
              <button
                type="button"
                className={
                  theme.typography.density === "compact"
                    ? "seg-btn seg-btn-active"
                    : "seg-btn"
                }
                onClick={() =>
                  onChange({
                    ...theme,
                    typography: { ...theme.typography, density: "compact" },
                  })
                }
              >
                Compact
              </button>
            </div>
          </div>
        </div>

        <div className="slider-grid">
          <label className="slider-field">
            <span className="slider-label-row">
              <span>Font Scale</span>
              <span>{Math.round(theme.typography.fontSizeScale * 100)}%</span>
            </span>
            <input
              type="range"
              min={0.85}
              max={1.25}
              step={0.05}
              value={theme.typography.fontSizeScale}
              onChange={(e) =>
                onChange({
                  ...theme,
                  typography: {
                    ...theme.typography,
                    fontSizeScale: Number(e.target.value),
                  },
                })
              }
            />
          </label>

          <label className="slider-field">
            <span className="slider-label-row">
              <span>Message Spacing</span>
              <span>{theme.typography.messageSpacing}px</span>
            </span>
            <input
              type="range"
              min={0}
              max={14}
              step={1}
              value={theme.typography.messageSpacing}
              onChange={(e) =>
                onChange({
                  ...theme,
                  typography: {
                    ...theme.typography,
                    messageSpacing: Number(e.target.value),
                  },
                })
              }
            />
          </label>

          <label className="slider-field">
            <span className="slider-label-row">
              <span>Corner Radius</span>
              <span>{theme.typography.borderRadius}px</span>
            </span>
            <input
              type="range"
              min={0}
              max={16}
              step={1}
              value={theme.typography.borderRadius}
              onChange={(e) =>
                onChange({
                  ...theme,
                  typography: {
                    ...theme.typography,
                    borderRadius: Number(e.target.value),
                  },
                })
              }
            />
          </label>
        </div>
      </section>

      {/* Live Custom CSS */}
      <section className="settings-card">
        <h3 className="settings-card-title">Custom CSS (Live Hot-Reload)</h3>
        <p className="settings-card-desc">
          Inject custom stylesheets directly into Discclient. Changes take effect immediately.
        </p>
        <textarea
          className="text-input text-input-mono settings-textarea"
          rows={6}
          value={theme.customCss}
          onChange={(e) => onChange({ ...theme, customCss: e.target.value })}
          placeholder={"/* Example:\n.msg-author { letter-spacing: 0.02em; }\n*/"}
          spellCheck={false}
        />
      </section>
    </div>
  );
}
