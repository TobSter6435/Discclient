import { ChangeEvent, FormEvent, useEffect, useRef, useState } from "react";
import {
  AccountDetails,
  DiscordUser,
  LocalProfileOverride,
  UserSummary,
  displayNameOf,
  formatError,
  getAccountDetails,
  handleOf,
  updateOwnAccount,
  updateOwnProfile,
  updateOwnStatus,
} from "../lib/api";

function fileToDataUri(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read image"));
    };
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

function hexToInt(hex: string): number | null {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return parseInt(clean, 16);
}

function intToHex(n: number | null | undefined): string {
  if (!n || n <= 0) return "#5865f2";
  return `#${(n & 0xffffff).toString(16).padStart(6, "0")}`;
}

interface ProfileEditorProps {
  currentUser: DiscordUser;
  ownStatus: string;
  ownCustomStatus: string;
  ownOverride: LocalProfileOverride | null;
  localThemesEnabled: boolean;
  onSyncUserUpdated: (details: AccountDetails) => void;
  onStatusUpdated: (status: string, customText: string) => void;
  onSaveLocalOverride: (
    userId: string,
    ov: LocalProfileOverride
  ) => Promise<void>;
  onResetLocalOverride: (userId: string) => Promise<void>;
  onNotify: (msg: string) => void;
}

export function ProfileEditor({
  currentUser,
  ownStatus,
  ownCustomStatus,
  ownOverride,
  localThemesEnabled,
  onSyncUserUpdated,
  onStatusUpdated,
  onSaveLocalOverride,
  onResetLocalOverride,
  onNotify,
}: ProfileEditorProps) {
  // Layer A: Synced Discord Profile
  const [loading, setLoading] = useState(true);
  const [displayName, setDisplayName] = useState(
    currentUser.global_name ?? ""
  );
  const [pronouns, setPronouns] = useState("");
  const [bio, setBio] = useState("");
  const [accentHex, setAccentHex] = useState("#5865f2");
  const [syncedBannerUrl, setSyncedBannerUrl] = useState<string | null>(null);
  const [pendingAvatarUri, setPendingAvatarUri] = useState<string | null>(null);
  const [pendingBannerUri, setPendingBannerUri] = useState<string | null>(null);
  const [statusVal, setStatusVal] = useState(ownStatus || "online");
  const [customStatusText, setCustomStatusText] = useState(ownCustomStatus);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Layer B: Unlimited Client-Side Overrides
  const [localBanner, setLocalBanner] = useState(ownOverride?.bannerUrl ?? "");
  const [localAvatar, setLocalAvatar] = useState(ownOverride?.avatarUrl ?? "");
  const [themePrimary, setThemePrimary] = useState(
    ownOverride?.themePrimary ?? "#181d36"
  );
  const [themeAccent, setThemeAccent] = useState(
    ownOverride?.themeAccent ?? "#5865f2"
  );
  const [nameColor, setNameColor] = useState(ownOverride?.nameColor ?? "");
  const [avatarBorder, setAvatarBorder] = useState(
    ownOverride?.avatarBorderColor ?? ""
  );
  const [customBadge, setCustomBadge] = useState(
    ownOverride?.customBadge ?? ""
  );
  const [bioStyle, setBioStyle] = useState(ownOverride?.bioStyle ?? "default");
  const [localBusy, setLocalBusy] = useState(false);

  const syncedAvatarInput = useRef<HTMLInputElement | null>(null);
  const syncedBannerInput = useRef<HTMLInputElement | null>(null);
  const localBannerInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void getAccountDetails()
      .then((d) => {
        if (cancelled) return;
        setDisplayName(d.global_name ?? "");
        setPronouns(d.pronouns ?? "");
        setBio(d.bio ?? "");
        setAccentHex(intToHex(d.accent_color));
        setSyncedBannerUrl(d.banner_url);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  async function handleSaveSynced(e: FormEvent) {
    e.preventDefault();
    if (syncBusy) return;
    setSyncBusy(true);
    setSyncError(null);
    try {
      const updated = await updateOwnAccount({
        globalName: displayName,
        avatarDataUri: pendingAvatarUri,
        bannerDataUri: pendingBannerUri,
      });
      await updateOwnProfile({
        bio,
        pronouns,
        accentColor: hexToInt(accentHex),
      });
      await updateOwnStatus({
        status: statusVal,
        customText: customStatusText,
      });
      setPendingAvatarUri(null);
      setPendingBannerUri(null);
      setSyncedBannerUrl(updated.banner_url);
      onSyncUserUpdated(updated);
      onStatusUpdated(statusVal, customStatusText);
      onNotify("Synced profile saved to Discord");
    } catch (err) {
      setSyncError(formatError(err));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleSaveLocal(e: FormEvent) {
    e.preventDefault();
    if (localBusy) return;
    setLocalBusy(true);
    try {
      await onSaveLocalOverride(currentUser.id, {
        displayName: ownOverride?.displayName ?? null,
        avatarUrl: localAvatar.trim() || null,
        bannerUrl: localBanner.trim() || null,
        themePrimary: themePrimary || null,
        themeAccent: themeAccent || null,
        nameColor: nameColor.trim() || null,
        avatarBorderColor: avatarBorder.trim() || null,
        customBadge: customBadge.trim() || null,
        bioStyle: bioStyle || "default",
        localNote: ownOverride?.localNote ?? null,
      });
      onNotify("Saved unlimited local profile style");
    } finally {
      setLocalBusy(false);
    }
  }

  async function handleResetLocal() {
    setLocalBusy(true);
    try {
      await onResetLocalOverride(currentUser.id);
      setLocalBanner("");
      setLocalAvatar("");
      setThemePrimary("#181d36");
      setThemeAccent("#5865f2");
      setNameColor("");
      setAvatarBorder("");
      setCustomBadge("");
      setBioStyle("default");
      onNotify("Reset local profile overrides");
    } finally {
      setLocalBusy(false);
    }
  }

  async function pickFile(
    e: ChangeEvent<HTMLInputElement>,
    cb: (uri: string) => void
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const uri = await fileToDataUri(file);
    cb(uri);
  }

  const previewBanner =
    (localThemesEnabled && localBanner.trim()) ||
    pendingBannerUri ||
    syncedBannerUrl;
  const previewAvatar =
    (localThemesEnabled && localAvatar.trim()) ||
    pendingAvatarUri ||
    currentUser.avatar_url;

  return (
    <div className="settings-section-stack">
      <div className="settings-header-row">
        <div>
          <h2 className="settings-page-title">User Profile</h2>
          <p className="settings-page-desc">
            Edit what everyone sees on Discord, or layer unlimited Nitro-free customization locally.
          </p>
        </div>
      </div>

      {/* Live Preview Card */}
      <div
        className="profile-preview-card"
        style={
          localThemesEnabled
            ? {
                background: `linear-gradient(180deg, ${themePrimary} 0%, ${themeAccent}44 100%)`,
              }
            : undefined
        }
      >
        <div
          className="profile-preview-banner"
          style={
            previewBanner
              ? { backgroundImage: `url(${previewBanner})` }
              : { backgroundColor: accentHex }
          }
        />
        <div className="profile-preview-body">
          <div
            className="profile-preview-avatar-wrap"
            style={
              localThemesEnabled && avatarBorder
                ? { boxShadow: `0 0 0 3px ${avatarBorder}` }
                : undefined
            }
          >
            <img className="profile-avatar-lg" src={previewAvatar} alt="" />
            <span className={`status-dot status-${statusVal}`} />
          </div>
          <div className="profile-preview-info">
            <div className="profile-preview-name-row">
              <strong
                style={
                  localThemesEnabled && nameColor
                    ? { color: nameColor }
                    : undefined
                }
              >
                {displayName.trim() || currentUser.username}
              </strong>
              {localThemesEnabled && customBadge.trim() && (
                <span className="local-badge-chip">{customBadge.trim()}</span>
              )}
            </div>
            <span className="profile-preview-handle">
              {handleOf(currentUser)}
              {pronouns.trim() ? ` · ${pronouns.trim()}` : ""}
            </span>
            {customStatusText.trim() && (
              <span className="profile-preview-status">
                {customStatusText.trim()}
              </span>
            )}
            {bio.trim() && (
              <p
                className={
                  localThemesEnabled && bioStyle === "mono"
                    ? "profile-preview-bio profile-bio-mono"
                    : "profile-preview-bio"
                }
              >
                {bio}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Layer A: Synced with Discord */}
      <form className="settings-card" onSubmit={(e) => void handleSaveSynced(e)}>
        <div className="settings-card-header">
          <h3 className="settings-card-title">Discord Profile</h3>
          <span className="scope-badge scope-badge-synced">
            Synced to Discord (Visible to Everyone)
          </span>
        </div>

        {loading && (
          <p className="settings-card-desc">Loading your Discord profile…</p>
        )}

        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="prof-display-name">
              Display Name
            </label>
            <input
              id="prof-display-name"
              type="text"
              className="text-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={currentUser.username}
            />
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="prof-pronouns">
              Pronouns
            </label>
            <input
              id="prof-pronouns"
              type="text"
              className="text-input"
              value={pronouns}
              onChange={(e) => setPronouns(e.target.value)}
              placeholder="e.g. he/him, she/her, they/them"
            />
          </div>
        </div>

        <div className="settings-field">
          <label className="field-label" htmlFor="prof-bio">
            About Me (Bio)
          </label>
          <textarea
            id="prof-bio"
            className="text-input settings-textarea"
            rows={3}
            maxLength={190}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell people a bit about yourself…"
          />
        </div>

        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="prof-status">
              Online Status
            </label>
            <select
              id="prof-status"
              className="text-input"
              value={statusVal}
              onChange={(e) => setStatusVal(e.target.value)}
            >
              <option value="online">Online</option>
              <option value="idle">Idle</option>
              <option value="dnd">Do Not Disturb</option>
              <option value="invisible">Invisible</option>
            </select>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="prof-custom-status">
              Custom Status Text
            </label>
            <input
              id="prof-custom-status"
              type="text"
              className="text-input"
              value={customStatusText}
              onChange={(e) => setCustomStatusText(e.target.value)}
              placeholder="What are you up to?"
            />
          </div>
        </div>

        <div className="settings-inline-actions">
          <input
            ref={syncedAvatarInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void pickFile(e, setPendingAvatarUri)}
          />
          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={() => syncedAvatarInput.current?.click()}
          >
            {pendingAvatarUri ? "Avatar Selected" : "Change Avatar"}
          </button>

          <input
            ref={syncedBannerInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void pickFile(e, setPendingBannerUri)}
          />
          <button
            type="button"
            className="btn-subtle btn-compact"
            onClick={() => syncedBannerInput.current?.click()}
          >
            {pendingBannerUri ? "Banner Selected" : "Upload Banner (Nitro)"}
          </button>

          <label className="inline-color-chip">
            <span>Accent</span>
            <input
              type="color"
              className="color-picker-swatch"
              value={accentHex}
              onChange={(e) => setAccentHex(e.target.value)}
            />
          </label>
        </div>

        {syncError && (
          <div className="inline-alert inline-alert-error">{syncError}</div>
        )}

        <div className="settings-row-end">
          <button
            type="submit"
            className="btn-cta btn-cta-sm"
            disabled={syncBusy}
          >
            {syncBusy ? "Syncing…" : "Save to Discord"}
          </button>
        </div>
      </form>

      {/* Layer B: Client-Side Unlimited Mode */}
      <form className="settings-card" onSubmit={(e) => void handleSaveLocal(e)}>
        <div className="settings-card-header">
          <h3 className="settings-card-title">
            Unlimited Client-Side Profile Style
          </h3>
          <span className="scope-badge scope-badge-local">
            Local Only · Zero Nitro Limits
          </span>
        </div>

        {!localThemesEnabled && (
          <p className="settings-card-desc">
            Enable the <strong>Local Profile Themes</strong> plugin in Settings → Plugins to activate these overrides across the UI.
          </p>
        )}

        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="local-banner-url">
              Custom Banner (Static or Animated GIF)
            </label>
            <div className="settings-inline-input">
              <input
                id="local-banner-url"
                type="text"
                className="text-input"
                value={
                  localBanner.startsWith("data:")
                    ? "(Uploaded local banner)"
                    : localBanner
                }
                onChange={(e) => setLocalBanner(e.target.value)}
                placeholder="https://media.tenor.com/.../banner.gif"
              />
              <input
                ref={localBannerInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => void pickFile(e, setLocalBanner)}
              />
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => localBannerInput.current?.click()}
              >
                Upload
              </button>
            </div>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="local-custom-badge">
              Custom Local Badge
            </label>
            <input
              id="local-custom-badge"
              type="text"
              className="text-input"
              maxLength={24}
              value={customBadge}
              onChange={(e) => setCustomBadge(e.target.value)}
              placeholder="e.g. FOUNDER, VIP, DEV"
            />
          </div>
        </div>

        <div className="color-token-grid">
          <div className="color-token-item">
            <span className="color-token-label">Profile Theme Primary</span>
            <div className="color-token-controls">
              <input
                type="color"
                className="color-picker-swatch"
                value={themePrimary}
                onChange={(e) => setThemePrimary(e.target.value)}
              />
              <input
                type="text"
                className="text-input text-input-mono color-hex-input"
                value={themePrimary}
                onChange={(e) => setThemePrimary(e.target.value)}
              />
            </div>
          </div>

          <div className="color-token-item">
            <span className="color-token-label">Profile Theme Accent</span>
            <div className="color-token-controls">
              <input
                type="color"
                className="color-picker-swatch"
                value={themeAccent}
                onChange={(e) => setThemeAccent(e.target.value)}
              />
              <input
                type="text"
                className="text-input text-input-mono color-hex-input"
                value={themeAccent}
                onChange={(e) => setThemeAccent(e.target.value)}
              />
            </div>
          </div>

          <div className="color-token-item">
            <span className="color-token-label">Avatar Border / Glow</span>
            <div className="color-token-controls">
              <input
                type="color"
                className="color-picker-swatch"
                value={avatarBorder || "#5865f2"}
                onChange={(e) => setAvatarBorder(e.target.value)}
              />
              <input
                type="text"
                className="text-input text-input-mono color-hex-input"
                value={avatarBorder}
                onChange={(e) => setAvatarBorder(e.target.value)}
                placeholder="None"
              />
            </div>
          </div>

          <div className="color-token-item">
            <span className="color-token-label">Chat Name Color</span>
            <div className="color-token-controls">
              <input
                type="color"
                className="color-picker-swatch"
                value={nameColor || "#eceef4"}
                onChange={(e) => setNameColor(e.target.value)}
              />
              <input
                type="text"
                className="text-input text-input-mono color-hex-input"
                value={nameColor}
                onChange={(e) => setNameColor(e.target.value)}
                placeholder="Default"
              />
            </div>
          </div>
        </div>

        <div className="settings-two-col">
          <div className="settings-field">
            <label className="field-label" htmlFor="local-bio-style">
              Bio Typography Style
            </label>
            <select
              id="local-bio-style"
              className="text-input"
              value={bioStyle}
              onChange={(e) => setBioStyle(e.target.value)}
            >
              <option value="default">Standard</option>
              <option value="mono">Monospace</option>
              <option value="accent">Accent Tinted</option>
            </select>
          </div>
          <div className="settings-field">
            <label className="field-label" htmlFor="local-avatar-url">
              Local Avatar Override URL
            </label>
            <input
              id="local-avatar-url"
              type="text"
              className="text-input"
              value={localAvatar}
              onChange={(e) => setLocalAvatar(e.target.value)}
              placeholder="Optional GIF/image URL"
            />
          </div>
        </div>

        <div className="settings-row-end">
          <button
            type="button"
            className="btn-ghost btn-ghost-sm"
            onClick={() => void handleResetLocal()}
            disabled={localBusy}
          >
            Reset Local Style
          </button>
          <button
            type="submit"
            className="btn-cta btn-cta-sm"
            disabled={localBusy}
          >
            {localBusy ? "Saving…" : "Save Local Style"}
          </button>
        </div>
      </form>
    </div>
  );
}

// --- Layer C: Customize OTHER Users Locally (Client-Side Only) ---

interface CustomizeUserModalProps {
  user: UserSummary;
  existing: LocalProfileOverride | null;
  onSave: (userId: string, ov: LocalProfileOverride) => Promise<void>;
  onReset: (userId: string) => Promise<void>;
  onClose: () => void;
}

export function CustomizeUserModal({
  user,
  existing,
  onSave,
  onReset,
  onClose,
}: CustomizeUserModalProps) {
  const [alias, setAlias] = useState(existing?.displayName ?? "");
  const [avatarUrl, setAvatarUrl] = useState(existing?.avatarUrl ?? "");
  const [bannerUrl, setBannerUrl] = useState(existing?.bannerUrl ?? "");
  const [nameColor, setNameColor] = useState(existing?.nameColor ?? "");
  const [avatarBorder, setAvatarBorder] = useState(
    existing?.avatarBorderColor ?? ""
  );
  const [themePrimary, setThemePrimary] = useState(
    existing?.themePrimary ?? ""
  );
  const [themeAccent, setThemeAccent] = useState(existing?.themeAccent ?? "");
  const [customBadge, setCustomBadge] = useState(existing?.customBadge ?? "");
  const [localNote, setLocalNote] = useState(existing?.localNote ?? "");
  const [busy, setBusy] = useState(false);

  const avatarFileRef = useRef<HTMLInputElement | null>(null);
  const bannerFileRef = useRef<HTMLInputElement | null>(null);

  async function pickFile(
    e: ChangeEvent<HTMLInputElement>,
    cb: (uri: string) => void
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    cb(await fileToDataUri(file));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await onSave(user.id, {
        displayName: alias.trim() || null,
        avatarUrl: avatarUrl.trim() || null,
        bannerUrl: bannerUrl.trim() || null,
        nameColor: nameColor.trim() || null,
        avatarBorderColor: avatarBorder.trim() || null,
        themePrimary: themePrimary.trim() || null,
        themeAccent: themeAccent.trim() || null,
        customBadge: customBadge.trim() || null,
        localNote: localNote.trim() || null,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (busy) return;
    setBusy(true);
    try {
      await onReset(user.id);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Customize ${displayNameOf(user)} locally`}
      onClick={() => !busy && onClose()}
    >
      <form
        className="modal-sheet customize-user-sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => void handleSubmit(e)}
      >
        <header className="modal-header">
          <div>
            <h2 className="panel-title">
              Customize {displayNameOf(user)} Locally
            </h2>
            <p className="panel-desc">
              Client-side only — applies across DMs, channels, mentions, and their profile.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            ×
          </button>
        </header>

        <div className="customize-user-scroll">
          <div className="settings-two-col">
            <div className="settings-field">
              <label className="field-label" htmlFor="cu-alias">
                Local Display Name / Alias
              </label>
              <input
                id="cu-alias"
                type="text"
                className="text-input"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                placeholder={displayNameOf(user)}
                autoFocus
              />
            </div>

            <div className="settings-field">
              <label className="field-label" htmlFor="cu-badge">
                Custom Local Tag / Badge
              </label>
              <input
                id="cu-badge"
                type="text"
                className="text-input"
                maxLength={20}
                value={customBadge}
                onChange={(e) => setCustomBadge(e.target.value)}
                placeholder="e.g. BESTIE, WORK, ALT"
              />
            </div>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="cu-avatar">
              Local Avatar URL or Upload
            </label>
            <div className="settings-inline-input">
              <input
                id="cu-avatar"
                type="text"
                className="text-input"
                value={avatarUrl.startsWith("data:") ? "(Uploaded image)" : avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
                placeholder="https://..."
              />
              <input
                ref={avatarFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => void pickFile(e, setAvatarUrl)}
              />
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => avatarFileRef.current?.click()}
              >
                Upload
              </button>
            </div>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="cu-banner">
              Local Banner URL or Upload (GIF supported)
            </label>
            <div className="settings-inline-input">
              <input
                id="cu-banner"
                type="text"
                className="text-input"
                value={bannerUrl.startsWith("data:") ? "(Uploaded banner)" : bannerUrl}
                onChange={(e) => setBannerUrl(e.target.value)}
                placeholder="https://..."
              />
              <input
                ref={bannerFileRef}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => void pickFile(e, setBannerUrl)}
              />
              <button
                type="button"
                className="btn-subtle btn-compact"
                onClick={() => bannerFileRef.current?.click()}
              >
                Upload
              </button>
            </div>
          </div>

          <div className="color-token-grid">
            <div className="color-token-item">
              <span className="color-token-label">Name Color</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  className="color-picker-swatch"
                  value={nameColor || "#eceef4"}
                  onChange={(e) => setNameColor(e.target.value)}
                />
                <input
                  type="text"
                  className="text-input text-input-mono color-hex-input"
                  value={nameColor}
                  onChange={(e) => setNameColor(e.target.value)}
                  placeholder="Default"
                />
              </div>
            </div>

            <div className="color-token-item">
              <span className="color-token-label">Avatar Border</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  className="color-picker-swatch"
                  value={avatarBorder || "#5865f2"}
                  onChange={(e) => setAvatarBorder(e.target.value)}
                />
                <input
                  type="text"
                  className="text-input text-input-mono color-hex-input"
                  value={avatarBorder}
                  onChange={(e) => setAvatarBorder(e.target.value)}
                  placeholder="None"
                />
              </div>
            </div>

            <div className="color-token-item">
              <span className="color-token-label">Profile Primary</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  className="color-picker-swatch"
                  value={themePrimary || "#181d36"}
                  onChange={(e) => setThemePrimary(e.target.value)}
                />
                <input
                  type="text"
                  className="text-input text-input-mono color-hex-input"
                  value={themePrimary}
                  onChange={(e) => setThemePrimary(e.target.value)}
                  placeholder="Default"
                />
              </div>
            </div>

            <div className="color-token-item">
              <span className="color-token-label">Profile Accent</span>
              <div className="color-token-controls">
                <input
                  type="color"
                  className="color-picker-swatch"
                  value={themeAccent || "#5865f2"}
                  onChange={(e) => setThemeAccent(e.target.value)}
                />
                <input
                  type="text"
                  className="text-input text-input-mono color-hex-input"
                  value={themeAccent}
                  onChange={(e) => setThemeAccent(e.target.value)}
                  placeholder="Default"
                />
              </div>
            </div>
          </div>

          <div className="settings-field">
            <label className="field-label" htmlFor="cu-note">
              Personal Local Note
            </label>
            <textarea
              id="cu-note"
              className="text-input settings-textarea"
              rows={2}
              value={localNote}
              onChange={(e) => setLocalNote(e.target.value)}
              placeholder="Private note stored locally in AppData/overrides.json…"
            />
          </div>
        </div>

        <footer className="modal-footer modal-footer-split">
          <button
            type="button"
            className="btn-danger-sm"
            onClick={() => void handleReset()}
            disabled={busy || !existing}
          >
            Reset to Discord Default
          </button>
          <div className="settings-header-actions">
            <button
              type="button"
              className="btn-subtle"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-cta btn-cta-sm"
              disabled={busy}
            >
              {busy ? "Saving…" : "Save Override"}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
