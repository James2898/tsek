import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import {
  type AuthDomainError,
  PAUSED_DB_USER_MESSAGE,
  classifyAuthError,
} from "@/services/authErrors";
import {
  type TypedSupabaseClient,
  getSupabaseClient,
  resolveSupabaseConfig,
} from "@/services/supabaseClient";

export interface AuthSessionSnapshot {
  readonly session: Session | null;
  readonly user: User | null;
}

export type AuthServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: AuthDomainError };

export interface AuthServiceDependencies {
  readonly client?: TypedSupabaseClient;
  readonly probeHealth?: () => Promise<AuthServiceResult<void>>;
  readonly fetchFn?: typeof fetch;
  readonly healthCheckTimeoutMs?: number;
}

export interface AuthService {
  getSession(): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  refreshSession(): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  signOut(): Promise<AuthServiceResult<void>>;
  probeReachability(): Promise<AuthServiceResult<void>>;
  onAuthStateChange(
    listener: (event: AuthChangeEvent, session: Session | null) => void,
  ): () => void;
}

const DEFAULT_HEALTH_CHECK_TIMEOUT_MS = 8000;

const PAUSED_HEALTH_STATUSES: ReadonlySet<number> = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 528, 529, 530, 540,
]);

export function createAuthService(
  deps?: AuthServiceDependencies,
): AuthService {
  const resolveClient = (): TypedSupabaseClient => {
    return deps?.client ?? getSupabaseClient();
  };

  const getSession = async (): Promise<
    AuthServiceResult<AuthSessionSnapshot>
  > => {
    try {
      const client = resolveClient();
      const { data, error } = await client.auth.getSession();
      if (error) {
        return { ok: false, error: classifyAuthError(error) };
      }
      return {
        ok: true,
        data: {
          session: data.session,
          user: data.session?.user ?? null,
        },
      };
    } catch (error: unknown) {
      return { ok: false, error: classifyAuthError(error) };
    }
  };

  const signInWithPassword = async (
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>> => {
    const trimmedEmail = email.trim();
    if (trimmedEmail.length === 0 || password.length === 0) {
      return {
        ok: false,
        error: {
          code: "AUTH_VALIDATION_ERROR",
          httpStatus: null,
          authCode: null,
          userMessage: "Please enter both your email address and password.",
          retryable: false,
        },
      };
    }

    try {
      const client = resolveClient();
      const { data, error } = await client.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });
      if (error) {
        return { ok: false, error: classifyAuthError(error) };
      }
      return {
        ok: true,
        data: {
          session: data.session,
          user: data.user,
        },
      };
    } catch (error: unknown) {
      return { ok: false, error: classifyAuthError(error) };
    }
  };

  const refreshSession = async (): Promise<
    AuthServiceResult<AuthSessionSnapshot>
  > => {
    try {
      const client = resolveClient();
      const { data, error } = await client.auth.refreshSession();
      if (error) {
        return { ok: false, error: classifyAuthError(error) };
      }
      return {
        ok: true,
        data: {
          session: data.session,
          user: data.user,
        },
      };
    } catch (error: unknown) {
      return { ok: false, error: classifyAuthError(error) };
    }
  };

  const signOut = async (): Promise<AuthServiceResult<void>> => {
    let client: TypedSupabaseClient;
    try {
      client = resolveClient();
    } catch (error: unknown) {
      return { ok: false, error: classifyAuthError(error) };
    }

    try {
      const { error } = await client.auth.signOut();
      if (error) {
        try {
          await client.auth.signOut({ scope: "local" });
        } catch {
          // Local cleanup best-effort fallback
        }
        return { ok: false, error: classifyAuthError(error) };
      }
      return { ok: true, data: undefined };
    } catch (error: unknown) {
      try {
        await client.auth.signOut({ scope: "local" });
      } catch {
        // Local cleanup best-effort fallback
      }
      return { ok: false, error: classifyAuthError(error) };
    }
  };

  const probeReachability = async (): Promise<AuthServiceResult<void>> => {
    if (deps?.probeHealth) {
      return deps.probeHealth();
    }

    let url: string;
    let anonKey: string;
    try {
      const config = resolveSupabaseConfig();
      url = config.url;
      anonKey = config.anonKey;
    } catch (error: unknown) {
      if (deps?.client) {
        const sessionResult = await getSession();
        if (sessionResult.ok) {
          return { ok: true, data: undefined };
        }
        return { ok: false, error: sessionResult.error };
      }
      return { ok: false, error: classifyAuthError(error) };
    }

    const fetchImpl = deps?.fetchFn ?? globalThis.fetch;
    const timeoutMs =
      deps?.healthCheckTimeoutMs ?? DEFAULT_HEALTH_CHECK_TIMEOUT_MS;
    const controller = new AbortController();
    const timeoutId = globalThis.setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const normalizedUrl = url.replace(/\/+$/, "");
      const response = await fetchImpl(`${normalizedUrl}/auth/v1/health`, {
        method: "GET",
        headers: {
          apikey: anonKey,
        },
        signal: controller.signal,
      });

      if (PAUSED_HEALTH_STATUSES.has(response.status) || response.status >= 500) {
        return {
          ok: false,
          error: {
            code: "PAUSED_OR_UNREACHABLE",
            httpStatus: response.status,
            authCode: null,
            userMessage: PAUSED_DB_USER_MESSAGE,
            retryable: true,
          },
        };
      }

      return { ok: true, data: undefined };
    } catch (error: unknown) {
      return { ok: false, error: classifyAuthError(error) };
    } finally {
      globalThis.clearTimeout(timeoutId);
    }
  };

  const onAuthStateChange = (
    listener: (event: AuthChangeEvent, session: Session | null) => void,
  ): (() => void) => {
    try {
      const client = resolveClient();
      const {
        data: { subscription },
      } = client.auth.onAuthStateChange((event, session) => {
        listener(event, session);
      });
      return () => {
        subscription.unsubscribe();
      };
    } catch {
      return () => {};
    }
  };

  return {
    getSession,
    signInWithPassword,
    refreshSession,
    signOut,
    probeReachability,
    onAuthStateChange,
  };
}
