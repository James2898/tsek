import { useEffect, useRef, useState, type FormEvent } from "react";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import type { PendingCredentials } from "@/context/authContextObject";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import type { AuthDomainError } from "@/services/authErrors";

export interface SessionExpiredModalProps {
  readonly open: boolean;
  readonly initialEmail: string;
  readonly isSubmitting: boolean;
  readonly isPausedDb: boolean;
  readonly isRetryingConnection: boolean;
  readonly error: AuthDomainError | null;
  readonly onSubmit: (email: string, password: string) => void;
  readonly onRetryConnection: (pendingCredentials?: PendingCredentials) => void;
  readonly onSignOut: () => void;
}

export function SessionExpiredModal({
  open,
  initialEmail,
  isSubmitting,
  isPausedDb,
  isRetryingConnection,
  error,
  onSubmit,
  onRetryConnection,
  onSignOut,
}: SessionExpiredModalProps) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setEmail(initialEmail);
      setPassword("");
      setValidationError(null);
      const focusTarget =
        initialEmail.trim().length > 0
          ? passwordInputRef.current
          : emailInputRef.current;
      focusTarget?.focus();
    }
  }, [open, initialEmail]);

  useModalKeyboardGuard(open, dialogRef);

  if (!open) {
    return null;
  }

  const inlineAlertMessage =
    validationError ?? (!isPausedDb ? (error?.userMessage ?? null) : null);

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
    onSubmit(trimmedEmail, password);
  };

  const handleRetry = () => {
    const trimmedEmail = email.trim();
    const pendingCredentials =
      trimmedEmail.length > 0 && password.length > 0
        ? { email: trimmedEmail, password }
        : undefined;
    onRetryConnection(pendingCredentials);
  };

  return (
    <div className="overlay-backdrop center">
      <div
        ref={dialogRef}
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-expired-title"
      >
        <div>
          <h2 id="session-expired-title" className="modal-panel__title">
            Session expired — sign in to continue
          </h2>
          <p className="modal-panel__desc">
            Your workspace and unsaved items are still preserved underneath.
            Re-enter your password to resume without losing your place.
          </p>
        </div>

        {isPausedDb && (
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

        <form onSubmit={handleSubmit} noValidate>
          <div className="field">
            <label htmlFor="reauth-email">Email address</label>
            <input
              ref={emailInputRef}
              id="reauth-email"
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
              }}
            />
          </div>

          <div className="field">
            <label htmlFor="reauth-password">Password</label>
            <input
              ref={passwordInputRef}
              id="reauth-password"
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
              }}
            />
          </div>

          <div className="modal-panel__actions">
            <button
              type="submit"
              className="btn btn-primary login-submit"
              disabled={isSubmitting || isRetryingConnection}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? "Restoring session..." : "Continue Session"}
            </button>
            <button
              type="button"
              className="btn btn-white"
              disabled={isSubmitting}
              onClick={onSignOut}
            >
              Sign out to login screen
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
