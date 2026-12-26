import { useCallback, useEffect, useState } from "react";
import { LoginScreen } from "./components/LoginScreen";
import { MainShell } from "./components/MainShell";
import { StreamPopout } from "./components/StreamPopout";
import {
  AuthError,
  DiscordUser,
  onSessionExpired,
  parseAuthError,
  restoreSession,
} from "./lib/api";

type AppState =
  | { status: "loading" }
  | { status: "login"; error: AuthError | null }
  | { status: "authenticated"; user: DiscordUser; animateEntrance: boolean };

// Module-level single-flight promise prevents React <StrictMode> from running
// restore_session twice on startup in dev mode.
let startupRestorePromise: Promise<DiscordUser | null> | null = null;

function getStartupRestore(): Promise<DiscordUser | null> {
  if (!startupRestorePromise) {
    startupRestorePromise = restoreSession();
  }
  return startupRestorePromise;
}

export function App() {
  const searchParams = new URLSearchParams(window.location.search);
  const popoutStreamId = searchParams.get("popout_stream");
  if (popoutStreamId) {
    return (
      <StreamPopout
        streamId={popoutStreamId}
        title={searchParams.get("title") ?? "Stream"}
        ownerName={searchParams.get("owner") ?? "Stream"}
      />
    );
  }

  return <MainApp />;
}

function MainApp() {
  const [state, setState] = useState<AppState>({ status: "loading" });

  const runSessionCheck = useCallback((forceFresh: boolean) => {
    if (forceFresh) {
      startupRestorePromise = restoreSession();
      setState({ status: "loading" });
    }
    const promise = getStartupRestore();
    let cancelled = false;

    promise
      .then((user) => {
        if (cancelled) return;
        if (user) {
          setState({ status: "authenticated", user, animateEntrance: false });
        } else {
          setState({ status: "login", error: null });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ status: "login", error: parseAuthError(err) });
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return runSessionCheck(false);
  }, [runSessionCheck]);

  // If fast-boot's background /users/@me validation receives 401, return cleanly to LoginScreen.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onSessionExpired(() => {
      if (disposed) return;
      startupRestorePromise = null;
      setState({
        status: "login",
        error: {
          kind: "invalid_token",
          message: "Your Discord session expired. Please sign in again.",
        },
      });
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleAuthenticated = useCallback((user: DiscordUser) => {
    setState({ status: "authenticated", user, animateEntrance: true });
  }, []);

  const handleLogout = useCallback(() => {
    startupRestorePromise = null;
    setState({ status: "login", error: null });
  }, []);

  const handleAccountSwitched = useCallback((user: DiscordUser) => {
    startupRestorePromise = Promise.resolve(user);
    setState({ status: "authenticated", user, animateEntrance: false });
  }, []);

  const handleUserUpdated = useCallback((user: DiscordUser) => {
    setState((prev) =>
      prev.status === "authenticated"
        ? { ...prev, user }
        : prev
    );
  }, []);

  const handleRetryRestore = useCallback(() => {
    runSessionCheck(true);
  }, [runSessionCheck]);

  if (state.status === "loading") {
    // Minimal dark frame during startup validation — zero flicker before LoginScreen or MainShell.
    return <main className="startup-splash" aria-busy="true" />;
  }

  if (state.status === "authenticated") {
    return (
      <MainShell
        key={state.user.id}
        user={state.user}
        animateEntrance={state.animateEntrance}
        onLogout={handleLogout}
        onAccountSwitched={handleAccountSwitched}
        onUserUpdated={handleUserUpdated}
      />
    );
  }

  return (
    <LoginScreen
      initialError={state.error}
      onRetryRestore={
        state.error?.kind === "network" ? handleRetryRestore : undefined
      }
      onSuccess={handleAuthenticated}
    />
  );
}

export default App;
