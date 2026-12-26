import { ChangeEvent, FormEvent, useState } from "react";
import { createGuild, formatError, joinInvite } from "../lib/api";
import { IconClose } from "./Icons";

interface CreateServerModalProps {
  initialTab?: "create" | "join";
  initialInviteCode?: string;
  onSuccess: (message: string) => void;
  onClose: () => void;
}

const TEMPLATES = [
  { id: "blank", name: "Start Fresh", desc: "Clean minimal server" },
  { id: "gaming", name: "Gaming", desc: "Text + clips + Lobby & Squad voice" },
  { id: "friends", name: "Friends", desc: "Hangout, memes & Lounge voice" },
  { id: "study", name: "Study Group", desc: "Notes, resources & Study Room" },
] as const;

export function CreateServerModal({
  initialTab = "create",
  initialInviteCode = "",
  onSuccess,
  onClose,
}: CreateServerModalProps) {
  const [tab, setTab] = useState<"create" | "join">(initialTab);
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<string>("blank");
  const [iconDataUri, setIconDataUri] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleIconFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setError("Server icon must be smaller than 4 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setIconDataUri(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createGuild({
        name: name.trim(),
        iconDataUri,
        template,
      });
      onSuccess(`Created server "${name.trim()}"`);
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(e: FormEvent) {
    e.preventDefault();
    if (!inviteCode.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await joinInvite(inviteCode.trim());
      onSuccess("Joined server via invite!");
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Add a Server"
      onClick={onClose}
    >
      <div
        className="modal-card create-server-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3>{tab === "create" ? "Create a Server" : "Join a Server"}</h3>
            <p className="modal-sub">
              {tab === "create"
                ? "Spin up your own server with optional starter channels."
                : "Enter an invite link or code to join an existing server."}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <IconClose size={15} />
          </button>
        </div>

        <div className="create-server-tabs">
          <button
            type="button"
            className={tab === "create" ? "is-active" : ""}
            onClick={() => {
              setTab("create");
              setError(null);
            }}
          >
            Create New Server
          </button>
          <button
            type="button"
            className={tab === "join" ? "is-active" : ""}
            onClick={() => {
              setTab("join");
              setError(null);
            }}
          >
            Join via Invite
          </button>
        </div>

        {tab === "create" ? (
          <form className="modal-form" onSubmit={(e) => void handleCreate(e)}>
            <div className="create-server-icon-row">
              <label className="create-server-icon-picker">
                {iconDataUri ? (
                  <img src={iconDataUri} alt="Server icon preview" />
                ) : (
                  <span>Upload Icon</span>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleIconFile}
                  hidden
                />
              </label>
              <div className="create-server-name-wrap">
                <label className="field-label">Server Name</label>
                <input
                  type="text"
                  className="text-input"
                  placeholder="My Awesome Server"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                  autoFocus
                  required
                />
              </div>
            </div>

            <div className="create-server-templates">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`template-card ${template === t.id ? "is-selected" : ""}`}
                  onClick={() => setTemplate(t.id)}
                >
                  <strong>{t.name}</strong>
                  <span>{t.desc}</span>
                </button>
              ))}
            </div>

            {error && <div className="inline-alert inline-alert-error">{error}</div>}

            <div className="modal-actions">
              <button type="button" className="btn-subtle" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-cta"
                disabled={busy || name.trim().length < 2}
              >
                {busy ? "Creating…" : "Create Server"}
              </button>
            </div>
          </form>
        ) : (
          <form className="modal-form" onSubmit={(e) => void handleJoin(e)}>
            <label className="field-label">Invite Link or Code</label>
            <input
              type="text"
              className="text-input"
              placeholder="https://discord.gg/hTKzmak or hTKzmak"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              autoFocus
              required
            />

            {error && <div className="inline-alert inline-alert-error">{error}</div>}

            <div className="modal-actions">
              <button type="button" className="btn-subtle" onClick={onClose}>
                Cancel
              </button>
              <button
                type="submit"
                className="btn-cta"
                disabled={busy || !inviteCode.trim()}
              >
                {busy ? "Joining…" : "Join Server"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
