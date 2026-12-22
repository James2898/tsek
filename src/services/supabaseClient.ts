import {
  createClient,
  type SupabaseClient,
  type SupabaseClientOptions,
} from "@supabase/supabase-js";
import type { Database } from "@/services/database.types";

export interface SupabaseEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
}

export type TypedSupabaseClient = SupabaseClient<Database>;

export class SupabaseConfigError extends Error {
  readonly missingVars: readonly string[];

  constructor(message: string, missingVars: readonly string[]) {
    super(message);
    this.name = "SupabaseConfigError";
    this.missingVars = missingVars;
  }
}

function readEnvValue(env: SupabaseEnv, key: keyof SupabaseEnv): string {
  if (!Object.hasOwn(env, key)) {
    return "";
  }
  const value = env[key];
  return typeof value === "string" ? value.trim() : "";
}

export function resolveSupabaseConfig(env?: SupabaseEnv): {
  readonly url: string;
  readonly anonKey: string;
} {
  const source: SupabaseEnv = env ?? {
    VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  };

  const url = readEnvValue(source, "VITE_SUPABASE_URL");
  const anonKey = readEnvValue(source, "VITE_SUPABASE_PUBLISHABLE_KEY");

  const missingVars: string[] = [];
  if (!url) {
    missingVars.push("VITE_SUPABASE_URL");
  }
  if (!anonKey) {
    missingVars.push("VITE_SUPABASE_PUBLISHABLE_KEY");
  }

  if (missingVars.length > 0) {
    throw new SupabaseConfigError(
      `Missing required Supabase environment variable(s): ${missingVars.join(", ")}.`,
      missingVars,
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new SupabaseConfigError(
      "Invalid VITE_SUPABASE_URL: expected a valid http(s) URL.",
      ["VITE_SUPABASE_URL"],
    );
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new SupabaseConfigError(
      "Invalid VITE_SUPABASE_URL protocol: expected http: or https:.",
      ["VITE_SUPABASE_URL"],
    );
  }

  return { url, anonKey };
}

export function createSupabaseClient(
  env?: SupabaseEnv,
  options?: SupabaseClientOptions<"public">,
): TypedSupabaseClient {
  const { url, anonKey } = resolveSupabaseConfig(env);
  return createClient<Database>(url, anonKey, options);
}

let cachedClient: TypedSupabaseClient | null = null;

export function getSupabaseClient(): TypedSupabaseClient {
  if (cachedClient === null) {
    cachedClient = createSupabaseClient();
  }
  return cachedClient;
}

export function resetSupabaseClientForTests(): void {
  cachedClient = null;
}
