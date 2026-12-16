import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import {
  AuthContext,
  type AuthContextValue,
  type AuthPauseOrigin,
  type AuthStatus,
  type PendingCredentials,
} from "@/context/authContextObject";
import { LOGIN_ROUTE, navigateTo } from "@/lib/router";
import { type AuthDomainError, classifyAuthError } from "@/services/authErrors";
import {
  type AuthService,
  type AuthServiceResult,
  type AuthSessionSnapshot,
  createAuthService,
} from "@/services/authService";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export interface AuthProviderProps {
  readonly authService?: AuthService;
  readonly client?: TypedSupabaseClient;
  readonly children: ReactNode;
}

export function AuthProvider({
  authService,
  client,
  children,
}: AuthProviderProps) {
  const service = useMemo<AuthService>(
    () => authService ?? createAuthService(client ? { client } : undefined),
    [authService, client],
  );

  const [status, setStatus] = useState<AuthStatus>("checking");
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [teacherEmail, setTeacherEmail] = useState<string | null>(null);
  const [pauseOrigin, setPauseOrigin] = useState<AuthPauseOrigin | null>(null);
  const [authError, setAuthError] = useState<AuthDomainError | null>(null);
  const [isRetryingConnection, setIsRetryingConnection] = useState(false);

  const statusRef = useRef<AuthStatus>("checking");
  const pauseOriginRef = useRef<AuthPauseOrigin | null>(null);
  const intentionalSignOutRef = useRef(false);
  const attemptIdRef = useRef(0);
  const retryInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  const updateStatus = useCallback((next: AuthStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const updatePauseOrigin = useCallback((next: AuthPauseOrigin | null) => {
    pauseOriginRef.current = next;
    setPauseOrigin(next);
  }, []);

  const runHydrateSession = useCallback(
    async (preservePausedState = false) => {
      const attemptId = ++attemptIdRef.current;
      if (!preservePausedState) {
        updateStatus("checking");
        updatePauseOrigin(null);
        setAuthError(null);
      }

      const result = await service.getSession();
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return;
      }

      if (result.ok) {
        if (result.data.session !== null) {
          setSession(result.data.session);
          setUser(result.data.user);
          setTeacherEmail(result.data.user?.email ?? null);
          updatePauseOrigin(null);
          setAuthError(null);
          updateStatus("authenticated");
        } else {
          setSession(null);
          setUser(null);
          updatePauseOrigin(null);
          setAuthError(null);
          updateStatus("unauthenticated");
        }
        return;
      }

      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        updatePauseOrigin("boot");
        setAuthError(result.error);
        updateStatus("paused_db");
        return;
      }

      if (result.error.code === "AUTH_CONFIG_ERROR") {
        setSession(null);
        setUser(null);
        updatePauseOrigin(null);
        setAuthError(result.error);
        updateStatus("unauthenticated");
        return;
      }

      // Stale/revoked local token on boot -> clean unauthenticated state (no mid-session modal)
      setSession(null);
      setUser(null);
      updatePauseOrigin(null);
      setAuthError(null);
      updateStatus("unauthenticated");
    },
    [service, updatePauseOrigin, updateStatus],
  );

  useEffect(() => {
    isMountedRef.current = true;

    const unsubscribe = service.onAuthStateChange((event, nextSession) => {
      if (!isMountedRef.current) {
        return;
      }

      if (event === "INITIAL_SESSION") {
        return;
      }

      if (event === "SIGNED_IN") {
        if (nextSession !== null) {
          ++attemptIdRef.current;
          setSession(nextSession);
          setUser(nextSession.user);
          setTeacherEmail((prev) => nextSession.user.email ?? prev);
          updatePauseOrigin(null);
          setAuthError(null);
          updateStatus("authenticated");
        }
        return;
      }

      if (event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
        if (nextSession !== null) {
          setSession(nextSession);
          setUser(nextSession.user);
          setTeacherEmail((prev) => nextSession.user.email ?? prev);
        }
        return;
      }

      if (event === "SIGNED_OUT") {
        ++attemptIdRef.current;
        const currentStatus = statusRef.current;
        const currentOrigin = pauseOriginRef.current;

        if (
          intentionalSignOutRef.current ||
          currentStatus === "signing_out" ||
          currentStatus === "unauthenticated" ||
          currentStatus === "checking" ||
          currentStatus === "submitting" ||
          (currentStatus === "paused_db" &&
            currentOrigin !== "mid_session" &&
            currentOrigin !== "reauth")
        ) {
          setSession(null);
          setUser(null);
          if (currentStatus !== "signing_out") {
            updatePauseOrigin(null);
            updateStatus("unauthenticated");
          }
          return;
        }

        // Unexpected mid-session expiry: keep workspace mounted & open inline re-login modal
        setSession(null);
        updatePauseOrigin(null);
        setAuthError(null);
        updateStatus("session_expired_modal");
      }
    });

    void runHydrateSession(false);

    return () => {
      isMountedRef.current = false;
      unsubscribe();
    };
  }, [runHydrateSession, service, updatePauseOrigin, updateStatus]);

  const runSignIn = useCallback(
    async (
      email: string,
      password: string,
      preservePausedState = false,
    ): Promise<AuthServiceResult<AuthSessionSnapshot>> => {
      if (statusRef.current === "submitting") {
        return {
          ok: false,
          error: {
            code: "UNKNOWN_AUTH_ERROR",
            httpStatus: null,
            authCode: null,
            userMessage: "Sign-in is already in progress.",
            retryable: false,
          },
        };
      }

      const attemptId = ++attemptIdRef.current;
      if (!preservePausedState) {
        updateStatus("submitting");
        updatePauseOrigin(null);
        setAuthError(null);
      }

      const result = await service.signInWithPassword(email, password);
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return result;
      }

      if (result.ok) {
        setSession(result.data.session);
        setUser(result.data.user);
        setTeacherEmail(result.data.user?.email ?? email.trim());
        updatePauseOrigin(null);
        setAuthError(null);
        updateStatus("authenticated");
        return result;
      }

      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        updatePauseOrigin("login");
        setAuthError(result.error);
        updateStatus("paused_db");
        return result;
      }

      updatePauseOrigin(null);
      setAuthError(result.error);
      updateStatus("unauthenticated");
      return result;
    },
    [service, updatePauseOrigin, updateStatus],
  );

  const signIn = useCallback(
    (email: string, password: string) => runSignIn(email, password, false),
    [runSignIn],
  );

  const runReauthenticate = useCallback(
    async (
      email: string,
      password: string,
      preservePausedState = false,
    ): Promise<AuthServiceResult<AuthSessionSnapshot>> => {
      if (statusRef.current === "reauthenticating") {
        return {
          ok: false,
          error: {
            code: "UNKNOWN_AUTH_ERROR",
            httpStatus: null,
            authCode: null,
            userMessage: "Re-authentication is already in progress.",
            retryable: false,
          },
        };
      }

      const attemptId = ++attemptIdRef.current;
      if (!preservePausedState) {
        updateStatus("reauthenticating");
        setAuthError(null);
      }

      const result = await service.signInWithPassword(email, password);
      if (!isMountedRef.current || attemptId !== attemptIdRef.current) {
        return result;
      }

      if (result.ok) {
        setSession(result.data.session);
        setUser(result.data.user);
        setTeacherEmail(result.data.user?.email ?? email.trim());
        updatePauseOrigin(null);
        setAuthError(null);
        updateStatus("authenticated");
        return result;
      }

      if (result.error.code === "PAUSED_OR_UNREACHABLE") {
        updatePauseOrigin("reauth");
        setAuthError(result.error);
        updateStatus("paused_db");
        return result;
      }

      updatePauseOrigin(null);
      setAuthError(result.error);
      updateStatus("session_expired_modal");
      return result;
    },
    [service, updatePauseOrigin, updateStatus],
  );

  const reauthenticate = useCallback(
    (email: string, password: string) =>
      runReauthenticate(email, password, false),
    [runReauthenticate],
  );

  const retryPausedConnection = useCallback(
    async (pendingCredentials?: PendingCredentials): Promise<void> => {
      if (retryInFlightRef.current) {
        return;
      }

      retryInFlightRef.current = true;
      setIsRetryingConnection(true);

      const origin = pauseOriginRef.current;
      try {
        if (origin === "boot") {
          await runHydrateSession(true);
          return;
        }

        if (origin === "login") {
          if (
            pendingCredentials &&
            pendingCredentials.email.trim().length > 0 &&
            pendingCredentials.password.length > 0
          ) {
            await runSignIn(
              pendingCredentials.email,
              pendingCredentials.password,
              true,
            );
            return;
          }

          const attemptId = ++attemptIdRef.current;
          const probe = await service.probeReachability();
          if (
            isMountedRef.current &&
            attemptId === attemptIdRef.current &&
            statusRef.current === "paused_db" &&
            pauseOriginRef.current === origin &&
            probe.ok
          ) {
            updatePauseOrigin(null);
            setAuthError(null);
            updateStatus("unauthenticated");
          }
          return;
        }

        if (origin === "reauth") {
          if (
            pendingCredentials &&
            pendingCredentials.email.trim().length > 0 &&
            pendingCredentials.password.length > 0
          ) {
            await runReauthenticate(
              pendingCredentials.email,
              pendingCredentials.password,
              true,
            );
            return;
          }

          const attemptId = ++attemptIdRef.current;
          const probe = await service.probeReachability();
          if (
            isMountedRef.current &&
            attemptId === attemptIdRef.current &&
            statusRef.current === "paused_db" &&
            pauseOriginRef.current === origin &&
            probe.ok
          ) {
            updatePauseOrigin(null);
            setAuthError(null);
            updateStatus("session_expired_modal");
          }
          return;
        }

        if (origin === "mid_session") {
          const attemptId = ++attemptIdRef.current;
          const probe = await service.probeReachability();
          if (
            isMountedRef.current &&
            attemptId === attemptIdRef.current &&
            statusRef.current === "paused_db" &&
            pauseOriginRef.current === origin &&
            probe.ok
          ) {
            updatePauseOrigin(null);
            setAuthError(null);
            updateStatus("authenticated");
          }
        }
      } finally {
        retryInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsRetryingConnection(false);
        }
      }
    },
    [
      runHydrateSession,
      runReauthenticate,
      runSignIn,
      service,
      updatePauseOrigin,
      updateStatus,
    ],
  );

  const signOut = useCallback(async (): Promise<void> => {
    if (statusRef.current === "signing_out") {
      return;
    }

    intentionalSignOutRef.current = true;
    ++attemptIdRef.current;
    updateStatus("signing_out");

    try {
      await service.signOut();
    } finally {
      if (isMountedRef.current) {
        setSession(null);
        setUser(null);
        setTeacherEmail(null);
        setAuthError(null);
        updatePauseOrigin(null);
        navigateTo(LOGIN_ROUTE, { replace: true });
        updateStatus("unauthenticated");
      }
      intentionalSignOutRef.current = false;
    }
  }, [service, updatePauseOrigin, updateStatus]);

  const notifySessionExpired = useCallback(() => {
    const currentStatus = statusRef.current;
    const currentOrigin = pauseOriginRef.current;
    const mounted =
      currentStatus === "authenticated" ||
      currentStatus === "reauthenticating" ||
      (currentStatus === "paused_db" &&
        (currentOrigin === "mid_session" || currentOrigin === "reauth"));

    if (!mounted || intentionalSignOutRef.current) {
      return;
    }

    ++attemptIdRef.current;
    setSession(null);
    updatePauseOrigin(null);
    setAuthError(null);
    updateStatus("session_expired_modal");
  }, [updatePauseOrigin, updateStatus]);

  const reportAuthError = useCallback(
    (error: unknown) => {
      const classified = classifyAuthError(error);
      if (classified.code === "PAUSED_OR_UNREACHABLE") {
        if (
          statusRef.current === "authenticated" ||
          statusRef.current === "session_expired_modal"
        ) {
          ++attemptIdRef.current;
          updatePauseOrigin(
            statusRef.current === "session_expired_modal"
              ? "reauth"
              : "mid_session",
          );
          setAuthError(classified);
          updateStatus("paused_db");
        }
        return;
      }

      if (classified.code === "SESSION_EXPIRED") {
        notifySessionExpired();
      }
    },
    [notifySessionExpired, updatePauseOrigin, updateStatus],
  );

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const isWorkspaceMounted =
    status === "authenticated" ||
    status === "session_expired_modal" ||
    status === "reauthenticating" ||
    (status === "paused_db" &&
      (pauseOrigin === "mid_session" || pauseOrigin === "reauth"));

  const isSessionPaused =
    status === "session_expired_modal" ||
    status === "reauthenticating" ||
    (status === "paused_db" &&
      (pauseOrigin === "mid_session" || pauseOrigin === "reauth"));

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      user,
      teacherEmail,
      isAuthenticated: status === "authenticated",
      isWorkspaceMounted,
      isSessionPaused,
      pauseOrigin,
      authError,
      isRetryingConnection,
      signIn,
      reauthenticate,
      retryPausedConnection,
      signOut,
      notifySessionExpired,
      reportAuthError,
      clearAuthError,
    }),
    [
      status,
      session,
      user,
      teacherEmail,
      isWorkspaceMounted,
      isSessionPaused,
      pauseOrigin,
      authError,
      isRetryingConnection,
      signIn,
      reauthenticate,
      retryPausedConnection,
      signOut,
      notifySessionExpired,
      reportAuthError,
      clearAuthError,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
