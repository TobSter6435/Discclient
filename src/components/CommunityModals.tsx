import { FormEvent, useEffect, useState } from "react";
import {
  ScheduledEventSummary,
  ScheduledMessageEntry,
  createPoll,
  deleteScheduledMessage,
  formatError,
  getGuildScheduledEvents,
  listScheduledMessages,
  scheduleLocalMessage,
  toggleEventRsvp,
} from "../lib/api";
import { IconClose } from "./Icons";

export function CreatePollModal({
  channelId,
  onCreated,
  onClose,
}: {
  channelId: string;
  onCreated: () => void;
  onClose: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState<string[]>(["", ""]);
  const [durationHours, setDurationHours] = useState(24);
  const [allowMulti, setAllowMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = answers.map((a) => a.trim()).filter(Boolean);
    if (!question.trim() || cleaned.length < 2) {
      setError("Enter a question and at least 2 answers.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createPoll({
        channelId,
        question: question.trim(),
        answers: cleaned,
        durationHours,
        allowMultiselect: allowMulti,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card create-server-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Create a Poll</h3>
            <p className="modal-sub">Post an interactive Discord poll to this channel.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        <form className="modal-form" onSubmit={(e) => void handleSubmit(e)}>
          <label className="field-label">Question</label>
          <input
            className="text-input"
            placeholder="What should we play tonight?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            autoFocus
            required
          />

          <label className="field-label">Answers</label>
          {answers.map((ans, idx) => (
            <div key={idx} className="admin-inline-row">
              <input
                className="text-input"
                style={{ flex: 1 }}
                placeholder={`Option ${idx + 1}`}
                value={ans}
                onChange={(e) =>
                  setAnswers((prev) =>
                    prev.map((v, i) => (i === idx ? e.target.value : v))
                  )
                }
              />
              {answers.length > 2 && (
                <button
                  type="button"
                  className="btn-subtle btn-compact"
                  onClick={() =>
                    setAnswers((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  ×
                </button>
              )}
            </div>
          ))}
          {answers.length < 10 && (
            <button
              type="button"
              className="btn-subtle btn-compact"
              onClick={() => setAnswers((prev) => [...prev, ""])}
            >
              + Add Answer
            </button>
          )}

          <div className="admin-inline-row">
            <select
              className="text-input"
              value={durationHours}
              onChange={(e) => setDurationHours(Number(e.target.value))}
            >
              <option value={1}>1 Hour</option>
              <option value={4}>4 Hours</option>
              <option value={8}>8 Hours</option>
              <option value={24}>24 Hours</option>
              <option value={72}>3 Days</option>
              <option value={168}>1 Week</option>
            </select>
            <label className="call-local-mute-row">
              <input
                type="checkbox"
                checked={allowMulti}
                onChange={(e) => setAllowMulti(e.target.checked)}
              />
              <span>Allow multiple answers</span>
            </label>
          </div>

          {error && <div className="inline-alert inline-alert-error">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="btn-subtle" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-cta" disabled={busy}>
              {busy ? "Posting…" : "Post Poll"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ScheduledEventsModal({
  guildId,
  guildName,
  onNotify,
  onClose,
}: {
  guildId: string;
  guildName: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<ScheduledEventSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [rsvped, setRsvped] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLoading(true);
    void getGuildScheduledEvents(guildId)
      .then(setEvents)
      .catch((e) => onNotify(formatError(e)))
      .finally(() => setLoading(false));
  }, [guildId, onNotify]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card create-server-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Events — {guildName}</h3>
            <p className="modal-sub">Upcoming scheduled server events.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        <div className="settings-list" style={{ maxHeight: 420, overflowY: "auto" }}>
          {loading ? (
            <p className="settings-card-desc">Loading events…</p>
          ) : events.length === 0 ? (
            <p className="settings-card-desc">No upcoming events scheduled.</p>
          ) : (
            events.map((ev) => {
              const isInt = Boolean(rsvped[ev.id]);
              return (
                <div key={ev.id} className="settings-card" style={{ gap: 8 }}>
                  {ev.image_url && (
                    <img
                      src={ev.image_url}
                      alt={ev.name}
                      style={{
                        width: "100%",
                        height: 110,
                        objectFit: "cover",
                        borderRadius: 6,
                      }}
                    />
                  )}
                  <strong>{ev.name}</strong>
                  <span className="settings-card-desc">
                    {new Date(ev.scheduled_start_time).toLocaleString()}
                    {ev.location ? ` · ${ev.location}` : ""}
                    {` · ${ev.user_count} interested`}
                  </span>
                  {ev.description && (
                    <p className="settings-card-desc">{ev.description}</p>
                  )}
                  <button
                    type="button"
                    className={isInt ? "btn-cta btn-compact" : "btn-subtle btn-compact"}
                    onClick={() => {
                      const next = !isInt;
                      setRsvped((p) => ({ ...p, [ev.id]: next }));
                      void toggleEventRsvp(guildId, ev.id, next)
                        .then(() =>
                          onNotify(next ? "Marked as Interested" : "Removed RSVP")
                        )
                        .catch((e) => onNotify(formatError(e)));
                    }}
                  >
                    {isInt ? "Interested ✓" : "Mark Interested"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

export function ScheduleMessageModal({
  channelId,
  channelLabel,
  initialText,
  onNotify,
  onClose,
}: {
  channelId: string;
  channelLabel: string;
  initialText: string;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const [content, setContent] = useState(initialText);
  const [when, setWhen] = useState(() => {
    const d = new Date(Date.now() + 10 * 60 * 1000);
    d.setSeconds(0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  const [queue, setQueue] = useState<ScheduledMessageEntry[]>([]);

  useEffect(() => {
    void listScheduledMessages().then(setQueue).catch(() => {});
  }, []);

  async function handleSchedule(e: FormEvent) {
    e.preventDefault();
    const ts = Math.floor(new Date(when).getTime() / 1000);
    if (!content.trim() || !Number.isFinite(ts) || ts <= Math.floor(Date.now() / 1000)) {
      onNotify("Pick a future date/time and enter a message.");
      return;
    }
    try {
      const entry = await scheduleLocalMessage({
        channelId,
        channelLabel,
        content: content.trim(),
        sendAtUnix: ts,
      });
      setQueue((prev) => [...prev, entry]);
      setContent("");
      onNotify(`Scheduled message for ${new Date(ts * 1000).toLocaleString()}`);
    } catch (err) {
      onNotify(formatError(err));
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card create-server-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Schedule Message</h3>
            <p className="modal-sub">
              Stored locally in SQLite and sent automatically while Discclient is open.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        <form className="modal-form" onSubmit={(e) => void handleSchedule(e)}>
          <label className="field-label">Target: {channelLabel}</label>
          <textarea
            className="text-input"
            rows={3}
            placeholder="Message to send later…"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            required
          />
          <label className="field-label">Send At</label>
          <input
            type="datetime-local"
            className="text-input"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            required
          />
          <button type="submit" className="btn-cta">
            Schedule Message
          </button>
        </form>

        {queue.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div className="perm-group-title">Scheduled Queue ({queue.length})</div>
            <div className="settings-list" style={{ maxHeight: 170, overflowY: "auto" }}>
              {queue.map((item) => (
                <div key={item.id} className="settings-list-row">
                  <div className="settings-list-meta">
                    <strong>{item.channel_label}</strong>
                    <span>
                      {new Date(item.send_at_unix * 1000).toLocaleString()} —{" "}
                      {item.content.slice(0, 60)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={() =>
                      void deleteScheduledMessage(item.id)
                        .then(() =>
                          setQueue((prev) => prev.filter((x) => x.id !== item.id))
                        )
                        .catch(() => {})
                    }
                  >
                    Cancel
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
