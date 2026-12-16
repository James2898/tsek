import { useState, type FormEvent } from "react";
import { BrandCheckIcon } from "@/components/Icons";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import { useAuth } from "@/hooks/useAuth";

export function LoginScreen() {
  const {
    status,
    pauseOrigin,
    authError,
    isRetryingConnection,
    signIn,
    retryPausedConnection,
    clearAuthError,
  } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const isSubmitting = status === "submitting";
  const isPausedLogin = status === "paused_db" && pauseOrigin === "login";
  const inlineAlertMessage =
    validationError ?? (!isPausedLogin ? (authError?.userMessage ?? null) : null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || isRetryingConnection) {
      return;
    }

    const trimmedEmail = email.trim();
    if (trimmedEmail.length === 0 || password.length === 0) {
      setValidationError("Please enter both your email address and password.");
      return;
    }

    setValidationError(null);
    void signIn(trimmedEmail, password);
  };

  const handleRetry = () => {
    const trimmedEmail = email.trim();
    const pendingCredentials =
      trimmedEmail.length > 0 && password.length > 0
        ? { email: trimmedEmail, password }
        : undefined;
    void retryPausedConnection(pendingCredentials);
  };

  return (
    <main className="login-screen" aria-label="Teacher Login">
      <div className="login-wrap">
        <div className="glass-card login-card">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">
              <BrandCheckIcon size={22} />
            </div>
            <div>
              <div className="brand-title">Tsek Grade</div>
              <div className="brand-sub">Batch Photo Grader for ZipGrade</div>
            </div>
          </div>

          <h1 className="login-heading">Welcome back</h1>
          <p className="login-desc">
            Sign in to your private teacher workspace to grade 60-item sheets
            and export marked results.
          </p>

          {(isPausedLogin || inlineAlertMessage !== null) && (
            <div className="login-alert-stack">
              {isPausedLogin && (
                <PausedDbBanner
                  isRetrying={isRetryingConnection}
                  onRetry={handleRetry}
                />
              )}

              {inlineAlertMessage !== null && (
                <div className="alert-banner alert-danger" role="alert">
                  <span>{inlineAlertMessage}</span>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate>
            <div className="field">
              <label htmlFor="login-email">Email address</label>
              <input
                id="login-email"
                name="email"
                className="input"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (validationError !== null) {
                    setValidationError(null);
                  }
                  if (authError !== null && !isPausedLogin) {
                    clearAuthError();
                  }
                }}
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <input
                id="login-password"
                name="password"
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (validationError !== null) {
                    setValidationError(null);
                  }
                  if (authError !== null && !isPausedLogin) {
                    clearAuthError();
                  }
                }}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary login-submit"
              disabled={isSubmitting || isRetryingConnection}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? "Signing in..." : "Sign in to Workspace →"}
            </button>
          </form>

          <div className="login-meta">
            <span className="status-chip">
              <span className="status-dot" aria-hidden="true" />
              Local scanner ready
            </span>
            <span>Private v1 · Single teacher</span>
          </div>
        </div>

        <p className="login-footer-note">
          Photos are scanned locally in your desktop browser.
          <br />
          Mobile browsers open in read-only view for checking scores &amp;
          marked sheets.
        </p>
      </div>
    </main>
  );
}
