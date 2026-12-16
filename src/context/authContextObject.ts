import { createContext } from "react";
import type { Session, User } from "@supabase/supabase-js";
import type { AuthDomainError } from "@/services/authErrors";
import type {
  AuthServiceResult,
  AuthSessionSnapshot,
} from "@/services/authService";

export type AuthStatus =
  | "checking"
  | "unauthenticated"
  | "submitting"
  | "paused_db"
  | "authenticated"
  | "session_expired_modal"
  | "reauthenticating"
  | "signing_out";

export type AuthPauseOrigin = "boot" | "login" | "mid_session" | "reauth";

export interface PendingCredentials {
  readonly email: string;
  readonly password: string;
}

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly session: Session | null;
  readonly user: User | null;
  readonly teacherEmail: string | null;
  readonly isAuthenticated: boolean;
  readonly isWorkspaceMounted: boolean;
  readonly isSessionPaused: boolean;
  readonly pauseOrigin: AuthPauseOrigin | null;
  readonly authError: AuthDomainError | null;
  readonly isRetryingConnection: boolean;
  signIn(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  reauthenticate(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  retryPausedConnection(pendingCredentials?: PendingCredentials): Promise<void>;
  signOut(): Promise<void>;
  notifySessionExpired(): void;
  reportAuthError(error: unknown): void;
  clearAuthError(): void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
