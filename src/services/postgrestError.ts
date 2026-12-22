export const POSTGREST_AUTH_CODES: ReadonlySet<string> = new Set([
  "PGRST301",
  "PGRST302",
  "PGRST303",
]);

export function readOwnStringProp(
  record: Record<string, unknown>,
  key: string,
): string | null {
  if (!Object.hasOwn(record, key)) {
    return null;
  }
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export function readErrorNameCrossRealm(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as Record<string, unknown>;
  if (typeof record.name === "string") {
    return record.name;
  }
  return null;
}

export function readNumericStatus(
  record: Record<string, unknown>,
): number | null {
  const raw = Object.hasOwn(record, "status") ? record.status : undefined;
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

export function mergePostgrestError(error: unknown, status?: number): unknown {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...record };
    if (typeof record.name === "string" && !Object.hasOwn(merged, "name")) {
      merged.name = record.name;
    }
    if (
      typeof record.message === "string" &&
      !Object.hasOwn(merged, "message")
    ) {
      merged.message = record.message;
    }
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      readNumericStatus(record) === null
    ) {
      merged.status = status;
    }
    return merged;
  }
  if (typeof status === "number" && Number.isInteger(status)) {
    return { message: typeof error === "string" ? error : "", status };
  }
  return error;
}
