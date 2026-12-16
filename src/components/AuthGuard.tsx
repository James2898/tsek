import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BrandCheckIcon } from "@/components/Icons";
import { LoginScreen } from "@/components/LoginScreen";
import { PausedDbBanner } from "@/components/PausedDbBanner";
import { SessionExpiredModal } from "@/components/SessionExpiredModal";
import { useAuth } from "@/hooks/useAuth";
import { useModalKeyboardGuard } from "@/hooks/useModalKeyboardGuard";
import type { DeviceMode } from "@/lib/deviceMode";
import {
  DEFAULT_AUTHENTICATED_ROUTE,
  buildLoginUrl,
  navigateTo,
  parseLocationRoute,
  readCurrentLocation,
  subscribeNavigation,
} from "@/lib/router";

export interface AuthGuardProps {
  readonly mode: DeviceMode;
  readonly children: ReactNode;
}

export function AuthGuard({ mode, children }: AuthGuardProps) {
  const {
    status,
    teacherEmail,
    isWorkspaceMounted,
    pauseOrigin,
    authError,
    isRetryingConnection,
    reauthenticate,
    retryPausedConnection,
    signOut,
  } = useAuth();

  const [location, setLocation] = useState(() => readCurrentLocation());
  const midSessionDialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return subscribeNavigation(() => {
      setLocation(readCurrentLocation());
    });
  }, []);

  const route = useMemo(
    () => parseLocationRoute(location.pathname, location.search),
    [location.pathname, location.search],
  );

  const showExpiredModal =
    isWorkspaceMounted &&
    (status === "session_expired_modal" ||
      status === "reauthenticating" ||
      (status === "paused_db" && pauseOrigin === "reauth"));

  const showMidSessionPausedOverlay =
    isWorkspaceMounted &&
    status === "paused_db" &&
    pauseOrigin === "mid_session";

  useModalKeyboardGuard(showMidSessionPausedOverlay, midSessionDialogRef);

  useEffect(() => {
    if (showMidSessionPausedOverlay) {
      midSessionDialogRef.current?.focus();
    }
  }, [showMidSessionPausedOverlay]);

  useEffect(() => {
    if (status === "unauthenticated" && route.kind !== "login") {
      const target = buildLoginUrl(`${location.pathname}${location.search}`);
      navigateTo(target, { replace: true });
      return;
    }

    if (status === "authenticated" && route.kind === "login") {
      navigateTo(route.redirectTo, { replace: true });
      return;
    }

    if (status === "authenticated" && route.kind === "workspace") {
      if (mode === "mobile-readonly" && route.navId === "review") {
        navigateTo(DEFAULT_AUTHENTICATED_ROUTE, { replace: true });
        return;
      }
      if (route.needsCanonicalReplace) {
        navigateTo(route.pathname, { replace: true });
      }
    }
  }, [location.pathname, location.search, mode, route, status]);

  if (status === "checking" || status === "signing_out") {
    return (
      <main className="login-screen" aria-label="Loading workspace">
        <div className="login-wrap">
          <div className="glass-card login-card" role="status">
            <div className="brand-lockup">
              <div className="brand-mark" aria-hidden="true">
                <BrandCheckIcon size={22} />
              </div>
              <div>
                <div className="brand-title">Tsek Grade</div>
                <div className="brand-sub">
                  {status === "signing_out"
                    ? "Signing out..."
                    : "Checking your teacher session..."}
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (status === "paused_db" && pauseOrigin === "boot") {
    return (
      <main className="login-screen" aria-label="Database sleeping">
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
            <PausedDbBanner
              isRetrying={isRetryingConnection}
              onRetry={() => void retryPausedConnection()}
            />
          </div>
        </div>
      </main>
    );
  }

  if (!isWorkspaceMounted) {
    return <LoginScreen />;
  }

  return (
    <>
      <div
        data-workspace-shell=""
        inert={showExpiredModal || showMidSessionPausedOverlay ? true : undefined}
      >
        {children}
      </div>

      <SessionExpiredModal
        open={showExpiredModal}
        initialEmail={teacherEmail ?? ""}
        isSubmitting={status === "reauthenticating"}
        isPausedDb={status === "paused_db" && pauseOrigin === "reauth"}
        isRetryingConnection={isRetryingConnection}
        error={authError}
        onSubmit={(email, password) => {
          void reauthenticate(email, password);
        }}
        onRetryConnection={(pendingCredentials) => {
          void retryPausedConnection(pendingCredentials);
        }}
        onSignOut={() => {
          void signOut();
        }}
      />

      {showMidSessionPausedOverlay && (
        <div className="overlay-backdrop center">
          <div
            ref={midSessionDialogRef}
            tabIndex={-1}
            className="modal-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="paused-db-modal-title"
          >
            <h2 id="paused-db-modal-title" className="modal-panel__title">
              Connection paused
            </h2>
            <p className="modal-panel__desc">
              Your workspace is still open underneath. Retry once your Supabase
              project is awake.
            </p>
            <PausedDbBanner
              isRetrying={isRetryingConnection}
              onRetry={() => void retryPausedConnection()}
            />
          </div>
        </div>
      )}
    </>
  );
}
