import {
  AuthApiError,
  AuthInvalidCredentialsError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  PAUSED_DB_USER_MESSAGE,
  classifyAuthError,
  isPausedOrUnreachableError,
} from "@/services/authErrors";
import { SupabaseConfigError } from "@/services/supabaseClient";

describe("authErrors (AC-4, AC-5, AC-9, RED-03, RED-07)", () => {
  it("classifies 503/502/504, AuthRetryableFetchError, status 0, and network TypeError as PAUSED_OR_UNREACHABLE", () => {
    const cases: unknown[] = [
      new AuthRetryableFetchError("Service Unavailable", 503),
      new AuthRetryableFetchError("Failed to fetch", 0),
      { status: 503, message: "Service Unavailable" },
      { status: 502, message: "Bad Gateway" },
      { status: 504, message: "Gateway Timeout" },
      new TypeError("Failed to fetch"),
      new DOMException("The operation timed out.", "TimeoutError"),
    ];

    for (const err of cases) {
      expect(isPausedOrUnreachableError(err)).toBe(true);
      const classified = classifyAuthError(err);
      expect(classified.code).toBe("PAUSED_OR_UNREACHABLE");
      expect(classified.userMessage).toBe(PAUSED_DB_USER_MESSAGE);
      expect(classified.retryable).toBe(true);
    }
  });

  it("never classifies 400, 401, 403, 422, 429, or StorageApiError 401 as PAUSED_OR_UNREACHABLE", () => {
    const invalidCreds = new AuthApiError(
      "Invalid login credentials",
      400,
      "invalid_credentials",
    );
    expect(isPausedOrUnreachableError(invalidCreds)).toBe(false);
    expect(classifyAuthError(invalidCreds).code).toBe("INVALID_CREDENTIALS");

    const invalidCredsClass = new AuthInvalidCredentialsError(
      "Invalid login credentials",
    );
    expect(isPausedOrUnreachableError(invalidCredsClass)).toBe(false);
    expect(classifyAuthError(invalidCredsClass).code).toBe(
      "INVALID_CREDENTIALS",
    );

    const rateLimited = new AuthApiError(
      "Request rate limit reached",
      429,
      "over_request_rate_limit",
    );
    expect(isPausedOrUnreachableError(rateLimited)).toBe(false);
    expect(classifyAuthError(rateLimited).code).toBe("RATE_LIMITED");

    const validationErr = new AuthApiError(
      "Unable to validate email address",
      422,
      "validation_failed",
    );
    expect(isPausedOrUnreachableError(validationErr)).toBe(false);
    expect(classifyAuthError(validationErr).code).toBe("AUTH_VALIDATION_ERROR");

    const sessionMissing = new AuthSessionMissingError();
    expect(isPausedOrUnreachableError(sessionMissing)).toBe(false);
    expect(classifyAuthError(sessionMissing).code).toBe("SESSION_EXPIRED");

    // BUG-003: StorageApiError sets status: 400 alongside statusCode: "401"
    const storageUnauthorized = {
      name: "StorageApiError",
      status: 400,
      statusCode: "401",
      message: "Invalid JWT",
    };
    expect(isPausedOrUnreachableError(storageUnauthorized)).toBe(false);
    expect(classifyAuthError(storageUnauthorized).code).toBe("SESSION_EXPIRED");

    const postgrestExpired = {
      code: "PGRST301",
      message: "JWT expired",
    };
    expect(isPausedOrUnreachableError(postgrestExpired)).toBe(false);
    expect(classifyAuthError(postgrestExpired).code).toBe("SESSION_EXPIRED");

    const invalidJwtCode = new AuthApiError("Token rejected", 403, "invalid_jwt");
    expect(isPausedOrUnreachableError(invalidJwtCode)).toBe(false);
    expect(classifyAuthError(invalidJwtCode).code).toBe("SESSION_EXPIRED");

    const badJwtCode = new AuthApiError("Malformed token", 400, "bad_jwt");
    expect(isPausedOrUnreachableError(badJwtCode)).toBe(false);
    expect(classifyAuthError(badJwtCode).code).toBe("SESSION_EXPIRED");
  });

  it("classifies SupabaseConfigError safely and handles prototype-free objects", () => {
    const configErr = new SupabaseConfigError("Missing env", [
      "VITE_SUPABASE_URL",
    ]);
    expect(isPausedOrUnreachableError(configErr)).toBe(false);
    expect(classifyAuthError(configErr).code).toBe("AUTH_CONFIG_ERROR");

    const protoFree = Object.create(null) as Record<string, unknown>;
    protoFree["code"] = "toString";
    expect(isPausedOrUnreachableError(protoFree)).toBe(false);
    expect(classifyAuthError(protoFree).code).toBe("UNKNOWN_AUTH_ERROR");
  });
});
