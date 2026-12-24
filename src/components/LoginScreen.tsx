import { FormEvent, useEffect, useState } from "react";
import {
  AuthError,
  DiscordUser,
  loginWithToken,
  parseAuthError,
  startInWindowDiscordLogin,
} from "../lib/api";

const APP_VERSION = "v0.1.0";

interface LoginScreenProps {
  onSuccess: (user: DiscordUser) => void;
  initialError?: AuthError | null;
  onRetryRestore?: () => void;
}

export function LoginScreen({
  onSuccess,
  initialError = null,
  onRetryRestore,
}: LoginScreenProps) {
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<AuthError | null>(initialError);

  const [showTokenDrawer, setShowTokenDrawer] = useState(false);
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  async function handleOpenDiscordLogin() {
    if (launching || tokenBusy) return;
    setError(null);
    setLaunching(true);
    try {
      await startInWindowDiscordLogin();
    } catch (err) {
      setLaunching(false);
      setError(parseAuthError(err));
    }
  }

  async function handleTokenSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (tokenBusy) return;

    const trimmed = token.trim();
    if (!trimmed) {
      setError({
        kind: "empty_token",
        message: "Please enter a Discord token.",
      });
      return;
    }

    setTokenBusy(true);
    setError(null);

    try {
      const user = await loginWithToken(trimmed);
      setToken("");
      onSuccess(user);
    } catch (err) {
      setError(parseAuthError(err));
    } finally {
      setTokenBusy(false);
    }
  }

  return (
    <main className="login-backdrop">
      <header className="login-topbar">
        <div className="brand">
          <span className="brand-mark brand-mark-blue" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 2.5H7.75C10.95 2.5 13 4.65 13 8C13 11.35 10.95 13.5 7.75 13.5H3.5V2.5ZM6.1 4.9V11.1H7.65C9.45 11.1 10.35 9.95 10.35 8C10.35 6.05 9.45 4.9 7.65 4.9H6.1Z"
                fill="currentColor"
              />
            </svg>
          </span>
          <span className="brand-name">Discclient</span>
        </div>
        <span className="version-tag login-version">{APP_VERSION}</span>
      </header>

      <div className="login-stage">
        {/* Edge-to-edge full-width dark login band */}
        <section className="login-band" aria-label="Sign in to Discclient">
          <div className="login-welcome-inner">
            <h1 className="login-welcome-title">Welcome to Discclient.</h1>
            <p className="login-welcome-subtitle">
              Sign in with Discord to continue.
            </p>

            <div className="login-welcome-actions">
              <button
                type="button"
                className="btn-discord-primary btn-welcome-cta"
                onClick={() => void handleOpenDiscordLogin()}
                disabled={launching || tokenBusy}
              >
                {launching ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>Opening Discord…</span>
                  </>
                ) : (
                  <>
                    <span>Sign in with Discord</span>
                    <span className="btn-arrow" aria-hidden="true">
                      →
                    </span>
                  </>
                )}
              </button>
            </div>

            <p className="login-disclaimer" role="note">
              <span className="login-disclaimer-icon" aria-hidden="true">
                i
              </span>
              <span>
                Discord may occasionally return <code>403</code> or login errors
                if you’re behind a VPN, proxy, or restricted network. If sign-in
                fails, try disabling your VPN briefly or use{" "}
                <button
                  type="button"
                  className="login-disclaimer-link"
                  onClick={() => setShowTokenDrawer(true)}
                  disabled={launching}
                >
                  Token login
                </button>
                .
              </span>
            </p>

            {error && (
              <div className="login-error login-welcome-error" role="alert">
                <span>{error.message}</span>
                {error.kind === "network" && onRetryRestore && (
                  <button
                    type="button"
                    className="btn-subtle btn-compact"
                    onClick={onRetryRestore}
                    disabled={launching || tokenBusy}
                  >
                    Retry saved session
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Discreet developer Token login fallback tucked in the bottom-right corner */}
      <footer className="login-bottom-bar">
        {showTokenDrawer ? (
          <form
            className="token-bar token-bar-compact"
            onSubmit={handleTokenSubmit}
            noValidate
          >
            <div className="input-wrap token-bar-input">
              <input
                id="discord-token-fallback"
                type={showToken ? "text" : "password"}
                className="login-input login-input-sm text-input-mono text-input-with-toggle"
                value={token}
                onChange={(event) => {
                  setToken(event.target.value);
                  if (error) setError(null);
                }}
                placeholder="Paste Discord token"
                aria-label="Discord token"
                autoComplete="off"
                spellCheck={false}
                autoFocus
                disabled={tokenBusy}
              />
              <button
                type="button"
                className="input-toggle"
                onClick={() => setShowToken((prev) => !prev)}
                disabled={tokenBusy}
                aria-label={showToken ? "Hide token" : "Show token"}
              >
                {showToken ? "Hide" : "Show"}
              </button>
            </div>
            <button
              type="submit"
              className="btn-subtle btn-compact"
              disabled={tokenBusy || token.trim().length === 0}
            >
              {tokenBusy ? "…" : "Sign in"}
            </button>
            <button
              type="button"
              className="discreet-link"
              onClick={() => setShowTokenDrawer(false)}
              disabled={tokenBusy}
            >
              Close
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="discreet-link login-corner-link"
            onClick={() => setShowTokenDrawer(true)}
            disabled={launching}
          >
            Token login
          </button>
        )}
      </footer>
    </main>
  );
}
