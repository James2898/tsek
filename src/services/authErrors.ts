import {
  AuthInvalidCredentialsError,
  isAuthApiError,
  isAuthRetryableFetchError,
  isAuthSessionMissingError,
} from "@supabase/supabase-js";
import { SupabaseConfigError } from "@/services/supabaseClient";

export type AuthDomainErrorCode =
  | "PAUSED_OR_UNREACHABLE"
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  | "SESSION_EXPIRED"
  | "AUTH_VALIDATION_ERROR"
  | "AUTH_CONFIG_ERROR"
  | "UNKNOWN_AUTH_ERROR";

export interface AuthDomainError {
  readonly code: AuthDomainErrorCode;
  readonly httpStatus: number | null;
  readonly authCode: string | null;
  readonly userMessage: string;
  readonly retryable: boolean;
}

export const PAUSED_DB_USER_MESSAGE =
  "Database is sleeping (free tier). Unpause in Supabase Dashboard and retry." as const;

const NON_PAUSED_HTTP_STATUSES: ReadonlySet<number> = new Set([
  400, 401, 403, 404, 409, 422, 429,
]);

const PAUSED_HTTP_STATUSES: ReadonlySet<number> = new Set([
  502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 528, 529, 530, 540,
]);

const POSTGREST_AUTH_CODES: ReadonlySet<string> = new Set([
  "PGRST301",
  "PGRST302",
  "PGRST303",
]);

const PAUSED_MESSAGE_PATTERN =
  /failed to fetch|networkerror|network request failed|fetch failed|econnrefused|enotfound|etimedout|timed out|service unavailable|project.*paused|database.*sleeping/i;

function getOwnProp(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function readStringProp(
  obj: Record<string, unknown>,
  key: string,
): string | null {
  const val = getOwnProp(obj, key);
  return typeof val === "string" ? val : null;
}

function parseNumericStatus(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

function readEffectiveStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as Record<string, unknown>;
  const name = readErrorName(error);

  // BUG-003: StorageApiError sets numeric `status` (often 400) alongside string `statusCode` ("401"/"403").
  if (name === "StorageApiError" || name === "StorageError") {
    return (
      parseNumericStatus(getOwnProp(record, "statusCode")) ??
      parseNumericStatus(getOwnProp(record, "status"))
    );
  }

  return (
    parseNumericStatus(getOwnProp(record, "status")) ??
    parseNumericStatus(getOwnProp(record, "statusCode"))
  );
}

function readErrorName(error: unknown): string | null {
  if (
    error instanceof Error ||
    (typeof DOMException !== "undefined" && error instanceof DOMException)
  ) {
    return error.name;
  }
  if (typeof error === "object" && error !== null) {
    return readStringProp(error as Record<string, unknown>, "name");
  }
  return null;
}

function readErrorMessage(error: unknown): string {
  if (
    error instanceof Error ||
    (typeof DOMException !== "undefined" && error instanceof DOMException)
  ) {
    return error.message;
  }
  if (typeof error === "object" && error !== null) {
    return readStringProp(error as Record<string, unknown>, "message") ?? "";
  }
  return "";
}

function readAuthCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  return readStringProp(error as Record<string, unknown>, "code");
}

function isInvalidCredentialsInstance(error: unknown): boolean {
  return (
    error instanceof AuthInvalidCredentialsError ||
    readErrorName(error) === "AuthInvalidCredentialsError"
  );
}

function isExplicitlyNonPausedError(error: unknown): boolean {
  if (error instanceof SupabaseConfigError) {
    return true;
  }

  if (
    isInvalidCredentialsInstance(error) ||
    isAuthSessionMissingError(error)
  ) {
    return true;
  }

  const code = readAuthCode(error);
  if (code !== null && POSTGREST_AUTH_CODES.has(code)) {
    return true;
  }

  const status = readEffectiveStatus(error);
  if (status !== null && NON_PAUSED_HTTP_STATUSES.has(status)) {
    return true;
  }

  if (isAuthApiError(error)) {
    return status === null || !PAUSED_HTTP_STATUSES.has(status);
  }

  return false;
}

export function isPausedOrUnreachableError(error: unknown): boolean {
  if (error === null || error === undefined) {
    return false;
  }

  if (isExplicitlyNonPausedError(error)) {
    return false;
  }

  const status = readEffectiveStatus(error);
  if (status !== null && PAUSED_HTTP_STATUSES.has(status)) {
    return true;
  }

  const name = readErrorName(error);
  if (
    isAuthRetryableFetchError(error) ||
    name === "AuthRetryableFetchError" ||
    status === 0 ||
    error instanceof TypeError ||
    name === "AbortError" ||
    name === "TimeoutError"
  ) {
    return true;
  }

  const message = readErrorMessage(error);
  if (
    (status === null || status === 0 || status >= 500) &&
    PAUSED_MESSAGE_PATTERN.test(message)
  ) {
    return true;
  }

  return false;
}

export function classifyAuthError(error: unknown): AuthDomainError {
  if (error instanceof SupabaseConfigError) {
    return {
      code: "AUTH_CONFIG_ERROR",
      httpStatus: null,
      authCode: null,
      userMessage:
        "Supabase authentication is not configured for this environment.",
      retryable: false,
    };
  }

  const status = readEffectiveStatus(error);
  const authCode = readAuthCode(error);
  const message = readErrorMessage(error);

  if (
    isInvalidCredentialsInstance(error) ||
    authCode === "invalid_credentials"
  ) {
    return {
      code: "INVALID_CREDENTIALS",
      httpStatus: status ?? 400,
      authCode: authCode ?? "invalid_credentials",
      userMessage:
        "Invalid email or password. Please check your credentials and try again.",
      retryable: false,
    };
  }

  if (status === 429 || authCode === "over_request_rate_limit") {
    return {
      code: "RATE_LIMITED",
      httpStatus: 429,
      authCode: authCode ?? "over_request_rate_limit",
      userMessage:
        "Too many sign-in attempts. Please wait a moment and try again.",
      retryable: false,
    };
  }

  if (status === 422 || authCode === "validation_failed") {
    return {
      code: "AUTH_VALIDATION_ERROR",
      httpStatus: 422,
      authCode: authCode ?? "validation_failed",
      userMessage: "Please enter a valid email address and password.",
      retryable: false,
    };
  }

  if (
    isAuthSessionMissingError(error) ||
    status === 401 ||
    (authCode !== null && POSTGREST_AUTH_CODES.has(authCode)) ||
    authCode === "refresh_token_not_found" ||
    authCode === "session_expired" ||
    authCode === "invalid_jwt" ||
    authCode === "bad_jwt" ||
    /invalid jwt|jwt expired/i.test(message)
  ) {
    return {
      code: "SESSION_EXPIRED",
      httpStatus: status ?? 401,
      authCode,
      userMessage:
        "Your session has expired. Please sign in again to continue.",
      retryable: false,
    };
  }

  if (status === 400 || status === 403) {
    return {
      code: "INVALID_CREDENTIALS",
      httpStatus: status,
      authCode,
      userMessage:
        "Invalid email or password. Please check your credentials and try again.",
      retryable: false,
    };
  }

  if (isPausedOrUnreachableError(error)) {
    return {
      code: "PAUSED_OR_UNREACHABLE",
      httpStatus: status,
      authCode,
      userMessage: PAUSED_DB_USER_MESSAGE,
      retryable: true,
    };
  }

  return {
    code: "UNKNOWN_AUTH_ERROR",
    httpStatus: status,
    authCode,
    userMessage: "Unable to complete sign-in right now. Please try again.",
    retryable: true,
  };
}
