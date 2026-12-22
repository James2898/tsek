import { afterEach, describe, expect, it } from "vitest";
import {
  SupabaseConfigError,
  createSupabaseClient,
  resetSupabaseClientForTests,
  resolveSupabaseConfig,
} from "@/services/supabaseClient";

afterEach(() => {
  resetSupabaseClientForTests();
});

describe("supabaseClient — fail-fast env resolution", () => {
  it("throws SupabaseConfigError naming both missing vars when env is empty", () => {
    let caught: unknown;
    try {
      resolveSupabaseConfig({});
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SupabaseConfigError);
    const err = caught as SupabaseConfigError;
    expect(err.missingVars).toEqual(["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]);
    expect(err.message).toContain("VITE_SUPABASE_URL");
    expect(err.message).toContain("VITE_SUPABASE_PUBLISHABLE_KEY");
  });

  it("throws SupabaseConfigError on blank whitespace values without leaking secret keys", () => {
    const secretKey = "super-secret-anon-key-value-12345";
    let caught: unknown;
    try {
      resolveSupabaseConfig({
        VITE_SUPABASE_URL: "   ",
        VITE_SUPABASE_PUBLISHABLE_KEY: secretKey,
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SupabaseConfigError);
    const err = caught as SupabaseConfigError;
    expect(err.missingVars).toEqual(["VITE_SUPABASE_URL"]);
    expect(err.message).not.toContain(secretKey);
  });

  it("throws SupabaseConfigError on malformed or non-http(s) URL", () => {
    for (const badUrl of ["not-a-url", "ftp://example.supabase.co", "javascript:alert(1)"]) {
      expect(() =>
        resolveSupabaseConfig({
          VITE_SUPABASE_URL: badUrl,
          VITE_SUPABASE_PUBLISHABLE_KEY: "dummy-anon-key",
        }),
      ).toThrow(SupabaseConfigError);
    }
  });

  it("resolves valid config and instantiates a typed SupabaseClient", () => {
    const config = resolveSupabaseConfig({
      VITE_SUPABASE_URL: "  https://example.supabase.co  ",
      VITE_SUPABASE_PUBLISHABLE_KEY: "  dummy-anon-key  ",
    });

    expect(config).toEqual({
      url: "https://example.supabase.co",
      anonKey: "dummy-anon-key",
    });

    const client = createSupabaseClient(
      {
        VITE_SUPABASE_URL: "https://example.supabase.co",
        VITE_SUPABASE_PUBLISHABLE_KEY: "dummy-anon-key",
      },
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    expect(typeof client.from).toBe("function");
    expect(typeof client.storage.from).toBe("function");
  });
});
