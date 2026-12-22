import {
  AuthApiError,
  AuthRetryableFetchError,
  type AuthChangeEvent,
  type Session,
} from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAUSED_DB_USER_MESSAGE } from "@/services/authErrors";
import { createAuthService } from "@/services/authService";
import {
  resetSupabaseClientForTests,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";
import { TEST_TEACHER_EMAIL, createMockSession } from "@/test/authTestHelpers";

function createFakeSupabaseClient(overrides?: {
  getSession?: ReturnType<typeof vi.fn>;
  signInWithPassword?: ReturnType<typeof vi.fn>;
  refreshSession?: ReturnType<typeof vi.fn>;
  signOut?: ReturnType<typeof vi.fn>;
  onAuthStateChange?: ReturnType<typeof vi.fn>;
}) {
  const unsubscribe = vi.fn();
  const listeners = new Set<
    (event: AuthChangeEvent, session: Session | null) => void
  >();

  const getSession =
    overrides?.getSession ??
    vi.fn(async () => ({ data: { session: null }, error: null }));
  const signInWithPassword =
    overrides?.signInWithPassword ??
    vi.fn(async () => {
      const session = createMockSession();
      return { data: { session, user: session.user }, error: null };
    });
  const refreshSession =
    overrides?.refreshSession ??
    vi.fn(async () => {
      const session = createMockSession();
      return { data: { session, user: session.user }, error: null };
    });
  const signOut =
    overrides?.signOut ?? vi.fn(async () => ({ error: null }));
  const onAuthStateChange =
    overrides?.onAuthStateChange ??
    vi.fn(
      (
        callback: (event: AuthChangeEvent, session: Session | null) => void,
      ) => {
        listeners.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(callback);
                unsubscribe();
              },
            },
          },
        };
      },
    );

  const client = {
    auth: {
      getSession,
      signInWithPassword,
      refreshSession,
      signOut,
      onAuthStateChange,
    },
  } as unknown as TypedSupabaseClient;

  return {
    client,
    getSession,
    signInWithPassword,
    refreshSession,
    signOut,
    onAuthStateChange,
    unsubscribe,
    emit(event: AuthChangeEvent, session: Session | null) {
      for (const listener of listeners) {
        listener(event, session);
      }
    },
  };
}

describe("authService", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    resetSupabaseClientForTests();
  });

  describe("getSession", () => {
    it("returns active session snapshot and maps SDK/thrown errors", async () => {
      const session = createMockSession();
      const fake = createFakeSupabaseClient({
        getSession: vi
          .fn()
          .mockResolvedValueOnce({ data: { session }, error: null })
          .mockResolvedValueOnce({
            data: { session: null },
            error: new AuthRetryableFetchError("Service Unavailable", 503),
          })
          .mockRejectedValueOnce(new TypeError("Failed to fetch")),
      });

      const service = createAuthService({ client: fake.client });

      const active = await service.getSession();
      expect(active).toEqual({
        ok: true,
        data: { session, user: session.user },
      });

      const paused = await service.getSession();
      expect(paused.ok).toBe(false);
      if (!paused.ok) {
        expect(paused.error.code).toBe("PAUSED_OR_UNREACHABLE");
      }

      const thrown = await service.getSession();
      expect(thrown.ok).toBe(false);
      if (!thrown.ok) {
        expect(thrown.error.code).toBe("PAUSED_OR_UNREACHABLE");
      }
    });

    it("returns AUTH_CONFIG_ERROR when no client is injected and env vars are missing", async () => {
      vi.stubEnv("VITE_SUPABASE_URL", "");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
      resetSupabaseClientForTests();

      const service = createAuthService();
      const result = await service.getSession();

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("AUTH_CONFIG_ERROR");
      }
    });
  });

  describe("signInWithPassword", () => {
    it("trims email before calling SDK and short-circuits empty credentials", async () => {
      const fake = createFakeSupabaseClient();
      const service = createAuthService({ client: fake.client });

      const emptyResult = await service.signInWithPassword("   ", "secret");
      expect(emptyResult.ok).toBe(false);
      if (!emptyResult.ok) {
        expect(emptyResult.error.code).toBe("AUTH_VALIDATION_ERROR");
      }
      expect(fake.signInWithPassword).not.toHaveBeenCalled();

      const okResult = await service.signInWithPassword(
        `  ${TEST_TEACHER_EMAIL}  `,
        "secret-pass",
      );
      expect(okResult.ok).toBe(true);
      expect(fake.signInWithPassword).toHaveBeenCalledWith({
        email: TEST_TEACHER_EMAIL,
        password: "secret-pass",
      });
    });

    it("classifies SDK invalid credentials errors", async () => {
      const fake = createFakeSupabaseClient({
        signInWithPassword: vi.fn(async () => ({
          data: { session: null, user: null },
          error: new AuthApiError(
            "Invalid login credentials",
            400,
            "invalid_credentials",
          ),
        })),
      });
      const service = createAuthService({ client: fake.client });

      const result = await service.signInWithPassword(
        TEST_TEACHER_EMAIL,
        "wrong",
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_CREDENTIALS");
      }
    });
  });

  describe("refreshSession", () => {
    it("returns refreshed session and classifies expired refresh errors", async () => {
      const session = createMockSession();
      const fake = createFakeSupabaseClient({
        refreshSession: vi
          .fn()
          .mockResolvedValueOnce({
            data: { session, user: session.user },
            error: null,
          })
          .mockResolvedValueOnce({
            data: { session: null, user: null },
            error: new AuthApiError(
              "Refresh Token Not Found",
              400,
              "refresh_token_not_found",
            ),
          }),
      });
      const service = createAuthService({ client: fake.client });

      const okResult = await service.refreshSession();
      expect(okResult).toEqual({
        ok: true,
        data: { session, user: session.user },
      });

      const expiredResult = await service.refreshSession();
      expect(expiredResult.ok).toBe(false);
      if (!expiredResult.ok) {
        expect(expiredResult.error.code).toBe("SESSION_EXPIRED");
      }
    });
  });

  describe("signOut", () => {
    it("falls back to scope: local when remote signOut returns an error or throws", async () => {
      const signOutMock = vi
        .fn()
        .mockResolvedValueOnce({
          error: new AuthRetryableFetchError("Service Unavailable", 503),
        })
        .mockResolvedValueOnce({ error: null })
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({ error: null });

      const fake = createFakeSupabaseClient({ signOut: signOutMock });
      const service = createAuthService({ client: fake.client });

      const errorRes = await service.signOut();
      expect(errorRes.ok).toBe(false);
      expect(signOutMock).toHaveBeenNthCalledWith(1);
      expect(signOutMock).toHaveBeenNthCalledWith(2, { scope: "local" });

      const thrownRes = await service.signOut();
      expect(thrownRes.ok).toBe(false);
      expect(signOutMock).toHaveBeenNthCalledWith(3);
      expect(signOutMock).toHaveBeenNthCalledWith(4, { scope: "local" });
    });

    it("returns AUTH_CONFIG_ERROR when client cannot be resolved", async () => {
      vi.stubEnv("VITE_SUPABASE_URL", "");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
      resetSupabaseClientForTests();

      const service = createAuthService();
      const result = await service.signOut();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("AUTH_CONFIG_ERROR");
      }
    });
  });

  describe("probeReachability", () => {
    it("probes /auth/v1/health with apikey header and classifies 200 vs 503", async () => {
      vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co/");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-anon-key");

      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response("{}", { status: 200 }))
        .mockResolvedValueOnce(new Response("paused", { status: 503 }));

      const service = createAuthService({ fetchFn });

      const healthy = await service.probeReachability();
      expect(healthy).toEqual({ ok: true, data: undefined });
      expect(fetchFn).toHaveBeenCalledWith(
        "https://example.supabase.co/auth/v1/health",
        expect.objectContaining({
          method: "GET",
          headers: { apikey: "test-anon-key" },
          signal: expect.any(AbortSignal),
        }),
      );

      const paused = await service.probeReachability();
      expect(paused.ok).toBe(false);
      if (!paused.ok) {
        expect(paused.error.code).toBe("PAUSED_OR_UNREACHABLE");
        expect(paused.error.httpStatus).toBe(503);
        expect(paused.error.userMessage).toBe(PAUSED_DB_USER_MESSAGE);
      }
    });

    it("aborts and classifies timeout as PAUSED_OR_UNREACHABLE", async () => {
      vi.useFakeTimers();
      vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "test-anon-key");

      const fetchFn = vi.fn<typeof fetch>((_input, init) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        });
      });

      const service = createAuthService({
        fetchFn,
        healthCheckTimeoutMs: 50,
      });

      const probePromise = service.probeReachability();
      await vi.advanceTimersByTimeAsync(60);
      const result = await probePromise;

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("PAUSED_OR_UNREACHABLE");
      }
    });

    it("falls back to injected client getSession when Supabase env config is missing", async () => {
      vi.stubEnv("VITE_SUPABASE_URL", "");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");

      const fake = createFakeSupabaseClient({
        getSession: vi
          .fn()
          .mockResolvedValueOnce({ data: { session: null }, error: null })
          .mockResolvedValueOnce({
            data: { session: null },
            error: new AuthRetryableFetchError("Service Unavailable", 503),
          }),
      });
      const service = createAuthService({ client: fake.client });

      expect(await service.probeReachability()).toEqual({
        ok: true,
        data: undefined,
      });

      const failed = await service.probeReachability();
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.error.code).toBe("PAUSED_OR_UNREACHABLE");
      }
    });

    it("returns AUTH_CONFIG_ERROR when neither env config nor mock client is provided", async () => {
      vi.stubEnv("VITE_SUPABASE_URL", "");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
      resetSupabaseClientForTests();

      const service = createAuthService();
      const result = await service.probeReachability();
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("AUTH_CONFIG_ERROR");
      }
    });
  });

  describe("onAuthStateChange", () => {
    it("forwards auth state events, unsubscribes cleanly, and safely no-ops on SupabaseConfigError", () => {
      const fake = createFakeSupabaseClient();
      const service = createAuthService({ client: fake.client });
      const listener = vi.fn();

      const unsubscribe = service.onAuthStateChange(listener);
      const session = createMockSession();
      fake.emit("SIGNED_IN", session);

      expect(listener).toHaveBeenCalledWith("SIGNED_IN", session);

      unsubscribe();
      expect(fake.unsubscribe).toHaveBeenCalledTimes(1);

      vi.stubEnv("VITE_SUPABASE_URL", "");
      vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
      resetSupabaseClientForTests();
      const unconfigured = createAuthService();
      const noopUnsub = unconfigured.onAuthStateChange(vi.fn());
      expect(() => noopUnsub()).not.toThrow();
    });
  });
});
