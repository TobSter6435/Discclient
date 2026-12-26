import { useEffect, useMemo, useRef, useState } from "react";
import {
  CommunitySound,
  GuildSoundboardSound,
  SoundboardClip,
  VoicemodState,
  deleteSoundboardClip,
  getGuildSoundboardSounds,
  getVoicemodState,
  importSoundboardClip,
  listSoundboardClips,
  onVoicemodStatus,
  playCommunitySound,
  playSoundboardClip,
  searchCommunitySounds,
  stopAllSoundboardClips,
  triggerGuildSoundboardSound,
  voicemodPlaySound,
  voicemodSelectVoice,
  voicemodStopAllSounds,
  voicemodToggleFeature,
} from "../lib/api";
import type { VoiceVideoPrefs } from "../lib/settings";
import {
  IconClose,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSoundboard,
  IconTrash,
  IconVolume,
  IconVolumeMuted,
} from "./Icons";

interface SoundboardDrawerProps {
  open: boolean;
  onClose: () => void;
  activeGuildId: string | null;
  voiceChannelId: string | null;
  voicePrefs: VoiceVideoPrefs;
  onUpdateVoicePrefs: (patch: Partial<VoiceVideoPrefs>) => void;
  onOpenVoiceSettings: () => void;
}

type DrawerTab = "voicemod" | "local" | "server";

const TUNA_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "memes", label: "Memes" },
  { id: "games", label: "Games" },
  { id: "reactions", label: "Reactions" },
  { id: "sound-effects", label: "SFX" },
  { id: "anime-and-manga", label: "Anime" },
  { id: "movies", label: "Movies" },
] as const;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Could not read audio file."));
    reader.readAsDataURL(file);
  });
}

export function SoundboardDrawer({
  open,
  onClose,
  activeGuildId,
  voiceChannelId,
  voicePrefs,
  onUpdateVoicePrefs,
}: SoundboardDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>("voicemod");
  const [clips, setClips] = useState<SoundboardClip[]>([]);
  const [serverSounds, setServerSounds] = useState<GuildSoundboardSound[]>([]);
  const [tunaSounds, setTunaSounds] = useState<CommunitySound[]>([]);
  const [tunaLoading, setTunaLoading] = useState(false);
  const [tunaCategory, setTunaCategory] = useState<string>("all");
  const [voicemod, setVoicemod] = useState<VoicemodState | null>(null);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [localPreviewOnly, setLocalPreviewOnly] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!open) return;
    listSoundboardClips()
      .then(setClips)
      .catch(() => {});
    getVoicemodState()
      .then(setVoicemod)
      .catch(() => {});

    let unsubVm: (() => void) | null = null;
    onVoicemodStatus(setVoicemod)
      .then((fn) => {
        unsubVm = fn;
      })
      .catch(() => {});

    return () => {
      unsubVm?.();
    };
  }, [open]);

  // Debounced zero-API-key Voicemod Tuna sound search!
  useEffect(() => {
    if (!open || tab !== "voicemod") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setTunaLoading(true);
      setError(null);
      searchCommunitySounds({
        query: search.trim(),
        category: tunaCategory === "all" ? null : tunaCategory,
        page: 1,
      })
        .then((list) => {
          if (!cancelled) setTunaSounds(list);
        })
        .catch((err) => {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!cancelled) setTunaLoading(false);
        });
    }, search.trim() ? 220 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, search, tunaCategory]);

  useEffect(() => {
    if (!open || tab !== "server") return;
    getGuildSoundboardSounds(activeGuildId)
      .then(setServerSounds)
      .catch(() => {});
  }, [open, tab, activeGuildId]);

  const categories = useMemo(() => {
    const set = new Set<string>(["All"]);
    for (const c of clips) {
      if (c.category) set.add(c.category);
    }
    return Array.from(set);
  }, [clips]);

  const filteredClips = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clips.filter((c) => {
      if (selectedCategory !== "All" && c.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        (c.hotkey ?? "").toLowerCase().includes(q)
      );
    });
  }, [clips, search, selectedCategory]);

  const filteredServerSounds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return serverSounds.filter((s) =>
      !q ? true : s.name.toLowerCase().includes(q)
    );
  }, [serverSounds, search]);

  if (!open) return null;

  const handleImportFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setError(null);
    setImporting(true);
    try {
      for (const file of list) {
        const b64 = await fileToBase64(file);
        const cleanName = file.name.replace(/\.[^.]+$/, "");
        const added = await importSoundboardClip({
          name: cleanName,
          category: selectedCategory === "All" ? "General" : selectedCategory,
          icon: "sound",
          fileName: file.name,
          bytesB64: b64,
        });
        setClips((prev) => [...prev, added]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : String(err || "Import failed.")
      );
    } finally {
      setImporting(false);
    }
  };

  const handlePlayLocal = async (clip: SoundboardClip) => {
    setError(null);
    setPlayingId(clip.id);
    try {
      await playSoundboardClip(clip.id, localPreviewOnly);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      window.setTimeout(() => {
        setPlayingId((cur) => (cur === clip.id ? null : cur));
      }, Math.min(2400, Math.max(450, clip.duration_ms || 700)));
    }
  };

  const handlePlayTuna = async (sound: CommunitySound, saveToLocal = false) => {
    setError(null);
    if (saveToLocal) setSavingId(sound.id);
    else setPlayingId(sound.id);
    try {
      const saved = await playCommunitySound({
        sound,
        saveToLocal,
        localOnly: localPreviewOnly,
      });
      if (saved) {
        setClips((prev) => [...prev, saved]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (saveToLocal) {
        setSavingId((cur) => (cur === sound.id ? null : cur));
      } else {
        window.setTimeout(() => {
          setPlayingId((cur) => (cur === sound.id ? null : cur));
        }, 1200);
      }
    }
  };

  const handleDeleteLocal = async (clipId: string) => {
    try {
      const updated = await deleteSoundboardClip(clipId);
      setClips(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlayServerSound = async (sound: GuildSoundboardSound) => {
    setError(null);
    setPlayingId(sound.sound_id);
    try {
      if (voiceChannelId && !localPreviewOnly) {
        await triggerGuildSoundboardSound({
          channelId: voiceChannelId,
          soundId: sound.sound_id,
          sourceGuildId: sound.guild_id,
        });
      }
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      const audio = new Audio(sound.url);
      audio.volume = Math.min(1, voicePrefs.soundboardVolume * sound.volume);
      previewAudioRef.current = audio;
      audio.play().catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      window.setTimeout(() => {
        setPlayingId((cur) => (cur === sound.sound_id ? null : cur));
      }, 900);
    }
  };

  const handleStopAll = () => {
    stopAllSoundboardClips().catch(() => {});
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (voicemod?.state === "connected") {
      voicemodStopAllSounds().catch(() => {});
    }
    setPlayingId(null);
  };

  return (
    <div
      className={`soundboard-drawer ${dragOver ? "is-drag-over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files?.length) {
          setTab("local");
          void handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      <div className="soundboard-header">
        <div className="soundboard-title">
          <IconSoundboard size={16} />
          <strong>Soundboard</strong>
        </div>
        <div className="soundboard-header-actions">
          <button
            type="button"
            className="ghost-btn compact"
            onClick={handleStopAll}
            title="Stop all playing sounds"
          >
            <IconVolumeMuted size={13} /> Stop All
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close Soundboard"
          >
            <IconClose size={15} />
          </button>
        </div>
      </div>

      <div className="soundboard-tabs">
        <button
          type="button"
          className={`soundboard-tab ${tab === "voicemod" ? "is-active" : ""}`}
          onClick={() => setTab("voicemod")}
        >
          Voicemod Tuna
        </button>
        <button
          type="button"
          className={`soundboard-tab ${tab === "local" ? "is-active" : ""}`}
          onClick={() => setTab("local")}
        >
          Local ({clips.length})
        </button>
        <button
          type="button"
          className={`soundboard-tab ${tab === "server" ? "is-active" : ""}`}
          onClick={() => setTab("server")}
        >
          Server ({serverSounds.length})
        </button>
      </div>

      <div className="soundboard-toolbar">
        <div className="soundboard-search">
          <IconSearch size={13} />
          <input
            type="text"
            placeholder={
              tab === "voicemod"
                ? "Search 500k+ Voicemod sounds (vine boom, bruh…)"
                : "Search sounds…"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label className="soundboard-vol-inline" title="Soundboard Volume">
          <IconVolume size={13} />
          <input
            type="range"
            min={0}
            max={150}
            value={Math.round(voicePrefs.soundboardVolume * 100)}
            onChange={(e) =>
              onUpdateVoicePrefs({
                soundboardVolume: Number(e.target.value) / 100,
              })
            }
          />
        </label>
      </div>

      {error && <div className="soundboard-error">{error}</div>}

      {/* Zero-API-Key Voicemod Tuna Library + Optional Local Voicemod Controls */}
      {tab === "voicemod" && (
        <div className="soundboard-body">
          {voicemod?.state === "connected" && (
            <div className="soundboard-voicemod-wrap">
              <div className="soundboard-vm-toggles">
                <button
                  type="button"
                  className={`soundboard-vm-pill ${voicemod.voice_changer_enabled ? "is-on" : ""}`}
                  onClick={() => void voicemodToggleFeature("voice_changer")}
                >
                  Voice Changer
                </button>
                <button
                  type="button"
                  className={`soundboard-vm-pill ${voicemod.hear_myself_enabled ? "is-on" : ""}`}
                  onClick={() => void voicemodToggleFeature("hear_myself")}
                >
                  Hear Myself
                </button>
                <button
                  type="button"
                  className={`soundboard-vm-pill ${voicemod.background_effects_enabled ? "is-on" : ""}`}
                  onClick={() =>
                    void voicemodToggleFeature("background_effects")
                  }
                >
                  BG Effects
                </button>
              </div>
              {voicemod.voices.length > 0 && (
                <div className="soundboard-cats" style={{ marginBottom: 6 }}>
                  {voicemod.voices.slice(0, 12).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={`soundboard-cat-pill ${voicemod.active_voice_id === v.id ? "is-active" : ""}`}
                      onClick={() => void voicemodSelectVoice(v.id)}
                    >
                      {v.friendly_name}
                    </button>
                  ))}
                </div>
              )}
              {voicemod.sounds.length > 0 && (
                <div className="soundboard-cats" style={{ marginBottom: 6 }}>
                  {voicemod.sounds.slice(0, 8).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="soundboard-cat-pill"
                      onClick={() => void voicemodPlaySound(s.id)}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="soundboard-local-bar">
            <div className="soundboard-cats">
              {TUNA_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`soundboard-cat-pill ${tunaCategory === cat.id ? "is-active" : ""}`}
                  onClick={() => setTunaCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <label className="soundboard-preview-toggle">
              <input
                type="checkbox"
                checked={localPreviewOnly}
                onChange={(e) => setLocalPreviewOnly(e.target.checked)}
              />
              <span>Preview only</span>
            </label>
          </div>

          {tunaLoading && tunaSounds.length === 0 ? (
            <div className="soundboard-empty">
              <strong>Loading Voicemod Tuna sounds…</strong>
              <span>No API key or login needed.</span>
            </div>
          ) : tunaSounds.length === 0 ? (
            <div className="soundboard-empty">
              <strong>No matching sounds found</strong>
              <span>Try searching for &ldquo;vine boom&rdquo;, &ldquo;bruh&rdquo;, or &ldquo;metal pipe&rdquo;.</span>
            </div>
          ) : (
            <div className="soundboard-grid">
              {tunaSounds.map((sound) => (
                <div
                  key={sound.id}
                  className={`soundboard-pad soundboard-pad-tuna ${playingId === sound.id ? "is-playing" : ""}`}
                >
                  <button
                    type="button"
                    className="soundboard-pad-trigger"
                    onClick={() => void handlePlayTuna(sound, false)}
                    title={
                      voiceChannelId && !localPreviewOnly
                        ? `Play "${sound.title}" straight into VC`
                        : `Preview "${sound.title}" locally`
                    }
                  >
                    <div className="soundboard-tuna-row">
                      {sound.thumbnail_url ? (
                        <img
                          src={sound.thumbnail_url}
                          alt=""
                          className="soundboard-tuna-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <IconPlay size={14} />
                      )}
                      <span className="soundboard-pad-name">{sound.title}</span>
                    </div>
                    <span className="soundboard-pad-meta">
                      {sound.category}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="soundboard-pad-delete soundboard-pad-save"
                    title="Save to Local Soundboard"
                    disabled={savingId === sound.id}
                    onClick={() => void handlePlayTuna(sound, true)}
                  >
                    <IconPlus size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "local" && (
        <div className="soundboard-body">
          <div className="soundboard-local-bar">
            <div className="soundboard-cats">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`soundboard-cat-pill ${selectedCategory === cat ? "is-active" : ""}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
            <div className="soundboard-local-actions">
              <label className="soundboard-preview-toggle">
                <input
                  type="checkbox"
                  checked={localPreviewOnly}
                  onChange={(e) => setLocalPreviewOnly(e.target.checked)}
                />
                <span>Preview only</span>
              </label>
              <button
                type="button"
                className="primary-btn compact"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconPlus size={13} /> {importing ? "Importing…" : "Add Audio"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.wav,.ogg,audio/*"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files) {
                    void handleImportFiles(e.target.files);
                    e.target.value = "";
                  }
                }}
              />
            </div>
          </div>

          {filteredClips.length === 0 ? (
            <div className="soundboard-empty">
              <IconSoundboard size={24} />
              <strong>Drop .mp3, .wav, or .ogg clips here</strong>
              <span>
                Or click + on any sound in the Voicemod Tuna tab to save it here
                permanently.
              </span>
            </div>
          ) : (
            <div className="soundboard-grid">
              {filteredClips.map((clip) => (
                <div
                  key={clip.id}
                  className={`soundboard-pad ${playingId === clip.id ? "is-playing" : ""}`}
                >
                  <button
                    type="button"
                    className="soundboard-pad-trigger"
                    onClick={() => void handlePlayLocal(clip)}
                    title={
                      voiceChannelId && !localPreviewOnly
                        ? `Play "${clip.name}" into voice call`
                        : `Preview "${clip.name}" locally`
                    }
                  >
                    <IconPlay size={14} />
                    <span className="soundboard-pad-name">{clip.name}</span>
                    <span className="soundboard-pad-meta">
                      {(clip.duration_ms / 1000).toFixed(1)}s
                      {clip.hotkey ? ` · ${clip.hotkey}` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="soundboard-pad-delete"
                    title="Delete clip"
                    onClick={() => void handleDeleteLocal(clip.id)}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "server" && (
        <div className="soundboard-body">
          {filteredServerSounds.length === 0 ? (
            <div className="soundboard-empty">
              <strong>No server soundboard clips found</strong>
              <span>
                Use the Voicemod Tuna tab for 500,000+ free sounds or Local for
                custom audio clips.
              </span>
            </div>
          ) : (
            <div className="soundboard-grid">
              {filteredServerSounds.map((sound) => (
                <div
                  key={sound.sound_id}
                  className={`soundboard-pad ${playingId === sound.sound_id ? "is-playing" : ""}`}
                >
                  <button
                    type="button"
                    className="soundboard-pad-trigger"
                    disabled={!sound.available}
                    onClick={() => void handlePlayServerSound(sound)}
                  >
                    <IconPlay size={14} />
                    <span className="soundboard-pad-name">{sound.name}</span>
                    <span className="soundboard-pad-meta">
                      {sound.guild_id ? "Server" : "Default"}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
