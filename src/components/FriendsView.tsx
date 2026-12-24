import { FormEvent, MouseEvent as ReactMouseEvent, useMemo, useState } from "react";
import {
  DmChannel,
  Relationship,
  UserSummary,
  acceptFriendRequest,
  createGroupDm,
  displayNameOf,
  formatError,
  handleOf,
  openDm,
  removeRelationship,
  sendFriendRequest,
} from "../lib/api";

type FriendsTab = "online" | "all" | "pending" | "blocked" | "add";

interface FriendsViewProps {
  relationships: Relationship[];
  presences: Record<string, string>;
  loading?: boolean;
  groupModalOpen: boolean;
  onCloseGroupModal: () => void;
  onOpenGroupModal: () => void;
  onOpenDmChannel: (channel: DmChannel) => void;
  onOpenUserProfile: (user: UserSummary, guildId: string | null) => void;
  onOpenUserMenu: (
    e: ReactMouseEvent,
    user: UserSummary,
    guildId: string | null,
    canMention: boolean
  ) => void;
}

const STATUS_LABELS: Record<string, string> = {
  online: "Online",
  idle: "Idle",
  dnd: "Do Not Disturb",
  offline: "Offline",
};

export function FriendsView({
  relationships,
  presences,
  loading = false,
  groupModalOpen,
  onCloseGroupModal,
  onOpenGroupModal,
  onOpenDmChannel,
  onOpenUserProfile,
  onOpenUserMenu,
}: FriendsViewProps) {
  const [tab, setTab] = useState<FriendsTab>("online");
  const [search, setSearch] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Add Friend form state
  const [friendUsername, setFriendUsername] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [addResult, setAddResult] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  // Create Group DM modal state
  const [groupSearch, setGroupSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);

  const friends = useMemo(
    () =>
      relationships
        .filter((r) => r.kind === 1)
        .sort((a, b) =>
          displayNameOf(a.user).localeCompare(displayNameOf(b.user))
        ),
    [relationships]
  );

  const onlineFriends = useMemo(
    () =>
      friends.filter((r) => {
        const st = presences[r.user.id];
        return st && st !== "offline";
      }),
    [friends, presences]
  );

  const incoming = useMemo(
    () => relationships.filter((r) => r.kind === 3),
    [relationships]
  );

  const outgoing = useMemo(
    () => relationships.filter((r) => r.kind === 4),
    [relationships]
  );

  const blocked = useMemo(
    () => relationships.filter((r) => r.kind === 2),
    [relationships]
  );

  function matchesQuery(rel: Relationship, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      rel.user.username.toLowerCase().includes(q) ||
      (rel.user.global_name?.toLowerCase().includes(q) ?? false)
    );
  }

  async function handleStartDm(userId: string) {
    if (busyUserId) return;
    setBusyUserId(userId);
    setActionError(null);
    try {
      const dm = await openDm(userId);
      onOpenDmChannel(dm);
    } catch (err) {
      setActionError(formatError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleAccept(userId: string) {
    if (busyUserId) return;
    setBusyUserId(userId);
    setActionError(null);
    try {
      await acceptFriendRequest(userId);
    } catch (err) {
      setActionError(formatError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRemove(userId: string) {
    if (busyUserId) return;
    setBusyUserId(userId);
    setConfirmRemoveId(null);
    setActionError(null);
    try {
      await removeRelationship(userId);
    } catch (err) {
      setActionError(formatError(err));
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleAddFriend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addBusy) return;
    const trimmed = friendUsername.trim();
    if (!trimmed) return;

    setAddBusy(true);
    setAddResult(null);
    try {
      await sendFriendRequest(trimmed);
      setAddResult({
        kind: "success",
        message: `Friend request sent to ${trimmed}.`,
      });
      setFriendUsername("");
    } catch (err) {
      setAddResult({ kind: "error", message: formatError(err) });
    } finally {
      setAddBusy(false);
    }
  }

  function toggleGroupMember(userId: string) {
    setGroupError(null);
    setSelectedIds((prev) => {
      if (prev.includes(userId)) {
        return prev.filter((id) => id !== userId);
      }
      if (prev.length >= 9) {
        setGroupError("Group DMs support up to 9 other members.");
        return prev;
      }
      return [...prev, userId];
    });
  }

  async function handleCreateGroup() {
    if (groupBusy || selectedIds.length < 2) return;
    setGroupBusy(true);
    setGroupError(null);
    try {
      const dm = await createGroupDm(selectedIds);
      setSelectedIds([]);
      setGroupSearch("");
      onCloseGroupModal();
      onOpenDmChannel(dm);
    } catch (err) {
      setGroupError(formatError(err));
    } finally {
      setGroupBusy(false);
    }
  }

  const pendingTotal = incoming.length + outgoing.length;
  const visibleFriends = (tab === "online" ? onlineFriends : friends).filter(
    (r) => matchesQuery(r, search)
  );
  const visibleBlocked = blocked.filter((r) => matchesQuery(r, search));
  const groupCandidates = friends.filter((r) => matchesQuery(r, groupSearch));

  return (
    <section className="main-pane" aria-label="Friends">
      <header className="pane-header friends-header">
        <div className="friends-tabs" role="tablist">
          <span className="friends-heading">Friends</span>
          <span className="header-sep" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={tab === "online"}
            className={tab === "online" ? "tab-btn tab-btn-active" : "tab-btn"}
            onClick={() => setTab("online")}
          >
            Online
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={tab === "all" ? "tab-btn tab-btn-active" : "tab-btn"}
            onClick={() => setTab("all")}
          >
            All
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pending"}
            className={tab === "pending" ? "tab-btn tab-btn-active" : "tab-btn"}
            onClick={() => setTab("pending")}
          >
            Pending
            {incoming.length > 0 && (
              <span className="count-pill">{incoming.length}</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "blocked"}
            className={tab === "blocked" ? "tab-btn tab-btn-active" : "tab-btn"}
            onClick={() => setTab("blocked")}
          >
            Blocked
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "add"}
            className={
              tab === "add"
                ? "tab-btn tab-btn-cta tab-btn-active"
                : "tab-btn tab-btn-cta"
            }
            onClick={() => {
              setTab("add");
              setAddResult(null);
            }}
          >
            Add Friend
          </button>
        </div>

        <button
          type="button"
          className="btn-subtle btn-compact"
          onClick={onOpenGroupModal}
        >
          New Group
        </button>
      </header>

      <div className="friends-body">
        {actionError && (
          <div className="inline-alert inline-alert-error" role="alert">
            <span>{actionError}</span>
            <button
              type="button"
              className="discreet-link"
              onClick={() => setActionError(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {tab === "add" && (
          <div className="add-friend-panel">
            <h2 className="panel-title">Add Friend</h2>
            <p className="panel-desc">
              Enter a Discord username to send a friend request.
            </p>
            <form
              className="add-friend-form"
              onSubmit={handleAddFriend}
              noValidate
            >
              <input
                type="text"
                className="text-input"
                value={friendUsername}
                onChange={(e) => {
                  setFriendUsername(e.target.value);
                  if (addResult) setAddResult(null);
                }}
                placeholder="username"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                disabled={addBusy}
              />
              <button
                type="submit"
                className="btn-cta btn-cta-sm"
                disabled={addBusy || friendUsername.trim().length === 0}
              >
                {addBusy ? "Sending…" : "Send Request"}
              </button>
            </form>
            {addResult && (
              <div
                className={
                  addResult.kind === "success"
                    ? "inline-alert inline-alert-success"
                    : "inline-alert inline-alert-error"
                }
                role="status"
              >
                <span>{addResult.message}</span>
              </div>
            )}
          </div>
        )}

        {(tab === "online" || tab === "all") && (
          <>
            <div className="friends-toolbar">
              <input
                type="search"
                className="text-input search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter friends…"
              />
              <span className="list-count">
                {tab === "online" ? "ONLINE" : "ALL FRIENDS"} —{" "}
                {visibleFriends.length}
              </span>
            </div>

            {loading && relationships.length === 0 ? (
              <div className="friends-skeleton-list" aria-busy="true">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="skel-friend-row">
                    <span className="skel-circle skel-circle-md" />
                    <div className="skel-friend-lines">
                      <span className="skel-line skel-w-40" />
                      <span className="skel-line skel-w-25" />
                    </div>
                  </div>
                ))}
              </div>
            ) : visibleFriends.length === 0 ? (
              <div className="pane-empty">
                <p>
                  {tab === "online"
                    ? "No friends are online right now."
                    : "No friends match your filter."}
                </p>
              </div>
            ) : (
              <div className="friends-list">
                {visibleFriends.map((rel) => {
                  const status = presences[rel.user.id] ?? "offline";
                  const busy = busyUserId === rel.user.id;
                  const confirming = confirmRemoveId === rel.user.id;

                  return (
                    <div
                      className="friend-row"
                      key={rel.id}
                      onContextMenu={(e) =>
                        onOpenUserMenu(e, rel.user, null, false)
                      }
                    >
                      <button
                        type="button"
                        className="friend-info friend-info-btn"
                        onClick={() => onOpenUserProfile(rel.user, null)}
                      >
                        <span className="dm-avatar-wrap">
                          <img
                            className="friend-avatar"
                            src={rel.user.avatar_url}
                            alt=""
                            loading="lazy"
                          />
                          <span
                            className={`presence-dot presence-${status}`}
                            aria-hidden="true"
                          />
                        </span>
                        <div className="friend-identity">
                          <span className="friend-name">
                            {displayNameOf(rel.user)}
                            <span className="friend-handle">
                              {handleOf(rel.user)}
                            </span>
                          </span>
                          <span className="friend-status">
                            {STATUS_LABELS[status] ?? "Offline"}
                          </span>
                        </div>
                      </button>

                      <div className="friend-actions">
                        <button
                          type="button"
                          className="btn-subtle btn-compact"
                          onClick={() => void handleStartDm(rel.user.id)}
                          disabled={busy}
                        >
                          Message
                        </button>
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              className="btn-danger-sm"
                              onClick={() => void handleRemove(rel.user.id)}
                              disabled={busy}
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              className="discreet-link"
                              onClick={() => setConfirmRemoveId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn-ghost btn-ghost-sm"
                            onClick={() => setConfirmRemoveId(rel.user.id)}
                            disabled={busy}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === "pending" && (
          <div className="friends-list">
            <div className="friends-toolbar">
              <span className="list-count">PENDING — {pendingTotal}</span>
            </div>

            {pendingTotal === 0 ? (
              <div className="pane-empty">
                <p>No pending friend requests.</p>
              </div>
            ) : (
              <>
                {incoming.map((rel) => {
                  const busy = busyUserId === rel.user.id;
                  return (
                    <div className="friend-row" key={rel.id}>
                      <div className="friend-info">
                        <img
                          className="friend-avatar"
                          src={rel.user.avatar_url}
                          alt=""
                        />
                        <div className="friend-identity">
                          <span className="friend-name">
                            {displayNameOf(rel.user)}
                            <span className="friend-handle">
                              {handleOf(rel.user)}
                            </span>
                          </span>
                          <span className="friend-status">
                            Incoming Friend Request
                          </span>
                        </div>
                      </div>
                      <div className="friend-actions">
                        <button
                          type="button"
                          className="btn-cta btn-cta-xs"
                          onClick={() => void handleAccept(rel.user.id)}
                          disabled={busy}
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-ghost-sm"
                          onClick={() => void handleRemove(rel.user.id)}
                          disabled={busy}
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}

                {outgoing.map((rel) => {
                  const busy = busyUserId === rel.user.id;
                  return (
                    <div className="friend-row" key={rel.id}>
                      <div className="friend-info">
                        <img
                          className="friend-avatar"
                          src={rel.user.avatar_url}
                          alt=""
                        />
                        <div className="friend-identity">
                          <span className="friend-name">
                            {displayNameOf(rel.user)}
                            <span className="friend-handle">
                              {handleOf(rel.user)}
                            </span>
                          </span>
                          <span className="friend-status">
                            Outgoing Friend Request
                          </span>
                        </div>
                      </div>
                      <div className="friend-actions">
                        <button
                          type="button"
                          className="btn-ghost btn-ghost-sm"
                          onClick={() => void handleRemove(rel.user.id)}
                          disabled={busy}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        )}

        {tab === "blocked" && (
          <div className="friends-list">
            <div className="friends-toolbar">
              <span className="list-count">
                BLOCKED — {visibleBlocked.length}
              </span>
            </div>

            {visibleBlocked.length === 0 ? (
              <div className="pane-empty">
                <p>No blocked users.</p>
              </div>
            ) : (
              visibleBlocked.map((rel) => {
                const busy = busyUserId === rel.user.id;
                return (
                  <div className="friend-row" key={rel.id}>
                    <div className="friend-info">
                      <img
                        className="friend-avatar"
                        src={rel.user.avatar_url}
                        alt=""
                      />
                      <div className="friend-identity">
                        <span className="friend-name">
                          {displayNameOf(rel.user)}
                          <span className="friend-handle">
                            {handleOf(rel.user)}
                          </span>
                        </span>
                        <span className="friend-status">Blocked</span>
                      </div>
                    </div>
                    <div className="friend-actions">
                      <button
                        type="button"
                        className="btn-subtle btn-compact"
                        onClick={() => void handleRemove(rel.user.id)}
                        disabled={busy}
                      >
                        Unblock
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {groupModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Create Group DM"
          onClick={(e) => {
            if (e.target === e.currentTarget && !groupBusy) {
              onCloseGroupModal();
            }
          }}
        >
          <div className="modal-sheet">
            <header className="modal-header">
              <div>
                <h2 className="panel-title">Create Group DM</h2>
                <p className="panel-desc">
                  Select at least 2 friends ({selectedIds.length}/9 selected).
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={onCloseGroupModal}
                disabled={groupBusy}
                aria-label="Close"
              >
                ×
              </button>
            </header>

            <input
              type="search"
              className="text-input"
              value={groupSearch}
              onChange={(e) => setGroupSearch(e.target.value)}
              placeholder="Search friends…"
              autoFocus
            />

            {groupError && (
              <div className="inline-alert inline-alert-error" role="alert">
                <span>{groupError}</span>
              </div>
            )}

            <div className="modal-list">
              {groupCandidates.length === 0 ? (
                <div className="sidebar-empty">
                  <span>No friends available</span>
                </div>
              ) : (
                groupCandidates.map((rel) => {
                  const checked = selectedIds.includes(rel.user.id);
                  return (
                    <button
                      key={rel.user.id}
                      type="button"
                      className={
                        checked ? "picker-row picker-row-checked" : "picker-row"
                      }
                      onClick={() => toggleGroupMember(rel.user.id)}
                    >
                      <span className="picker-left">
                        <img
                          className="dm-avatar"
                          src={rel.user.avatar_url}
                          alt=""
                        />
                        <span className="picker-name">
                          {displayNameOf(rel.user)}
                        </span>
                        <span className="friend-handle">
                          {handleOf(rel.user)}
                        </span>
                      </span>
                      <span
                        className={checked ? "check-box check-box-on" : "check-box"}
                        aria-hidden="true"
                      >
                        {checked ? "✓" : ""}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <footer className="modal-footer">
              <button
                type="button"
                className="btn-subtle"
                onClick={onCloseGroupModal}
                disabled={groupBusy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-cta btn-cta-sm"
                onClick={() => void handleCreateGroup()}
                disabled={groupBusy || selectedIds.length < 2}
              >
                {groupBusy ? "Creating…" : "Create Group"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </section>
  );
}
