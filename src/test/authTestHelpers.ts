import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import { vi } from "vitest";
import type {
  AuthService,
  AuthServiceResult,
  AuthSessionSnapshot,
} from "@/services/authService";

export const TEST_TEACHER_EMAIL = "teacher@example.test";

export function createMockSession(email = TEST_TEACHER_EMAIL): Session {
  const user: User = {
    id: "00000000-0000-4000-8000-000000000001",
    app_metadata: { provider: "email" },
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-12-16T00:00:00.000Z",
    email,
    role: "authenticated",
  };

  return {
    access_token: "test-access-token",
    refresh_token: "test-refresh-token",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
    user,
  };
}

export interface MockAuthServiceHarness {
  readonly service: AuthService;
  readonly getSession: ReturnType<
    typeof vi.fn<() => Promise<AuthServiceResult<AuthSessionSnapshot>>>
  >;
  readonly signInWithPassword: ReturnType<
    typeof vi.fn<
      (
        email: string,
        password: string,
      ) => Promise<AuthServiceResult<AuthSessionSnapshot>>
    >
  >;
  readonly refreshSession: ReturnType<
    typeof vi.fn<() => Promise<AuthServiceResult<AuthSessionSnapshot>>>
  >;
  readonly signOut: ReturnType<
    typeof vi.fn<() => Promise<AuthServiceResult<void>>>
  >;
  readonly probeReachability: ReturnType<
    typeof vi.fn<() => Promise<AuthServiceResult<void>>>
  >;
  emitAuthEvent(event: AuthChangeEvent, session: Session | null): void;
}

export function createMockAuthService(options?: {
  initialSession?: Session | null;
}): MockAuthServiceHarness {
  const listeners = new Set<
    (event: AuthChangeEvent, session: Session | null) => void
  >();

  const initialSession = options?.initialSession ?? null;

  const getSession = vi.fn<
    () => Promise<AuthServiceResult<AuthSessionSnapshot>>
  >(async () => ({
    ok: true,
    data: {
      session: initialSession,
      user: initialSession?.user ?? null,
    },
  }));

  const signInWithPassword = vi.fn<
    (
      email: string,
      password: string,
    ) => Promise<AuthServiceResult<AuthSessionSnapshot>>
  >(async (email: string) => {
    const session = createMockSession(email.trim() || TEST_TEACHER_EMAIL);
    return {
      ok: true,
      data: {
        session,
        user: session.user,
      },
    };
  });

  const refreshSession = vi.fn<
    () => Promise<AuthServiceResult<AuthSessionSnapshot>>
  >(async () => {
    const session = createMockSession();
    return {
      ok: true,
      data: {
        session,
        user: session.user,
      },
    };
  });

  const signOut = vi.fn<() => Promise<AuthServiceResult<void>>>(async () => ({
    ok: true,
    data: undefined,
  }));

  const probeReachability = vi.fn<() => Promise<AuthServiceResult<void>>>(
    async () => ({
      ok: true,
      data: undefined,
    }),
  );

  const service: AuthService = {
    getSession,
    signInWithPassword,
    refreshSession,
    signOut,
    probeReachability,
    onAuthStateChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    service,
    getSession,
    signInWithPassword,
    refreshSession,
    signOut,
    probeReachability,
    emitAuthEvent(event, session) {
      for (const listener of listeners) {
        listener(event, session);
      }
    },
  };
}
