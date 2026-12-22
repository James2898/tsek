import type { StudentRow } from "@/services/database.types";

export type QrSegmentExtractor = (rawQr: string) => string | null;

export interface QrMatcherConfig {
  readonly id: string;
  readonly description: string;
  readonly extractStudentKey?: QrSegmentExtractor;
}

export const DEFAULT_QR_MATCHER_CONFIG: QrMatcherConfig = Object.freeze({
  id: "exact-trim",
  description:
    "Exact trimmed match against students.qr_value (pending P1 teacher QR sample in P6.1).",
});

export type QrMatchResult =
  | {
      readonly kind: "unreadable";
      readonly rawQr: null;
      readonly extractedKey: null;
      readonly student: null;
      readonly flag: "QR_UNREADABLE";
    }
  | {
      readonly kind: "no_match";
      readonly rawQr: string;
      readonly extractedKey: string | null;
      readonly student: null;
      readonly flag: "QR_NO_MATCH";
    }
  | {
      readonly kind: "matched";
      readonly rawQr: string;
      readonly extractedKey: string;
      readonly student: StudentRow;
      readonly flag: null;
    };

export function buildStudentQrMap(
  students: readonly StudentRow[],
): ReadonlyMap<string, StudentRow> {
  const map = new Map<string, StudentRow>();
  for (const student of students) {
    const key = student.qr_value.trim();
    if (key.length > 0 && !map.has(key)) {
      map.set(key, student);
    }
  }
  return map;
}

export function matchQrToStudent(
  rawQr: string | null | undefined,
  studentMap: ReadonlyMap<string, StudentRow>,
  config: QrMatcherConfig = DEFAULT_QR_MATCHER_CONFIG,
): QrMatchResult {
  if (typeof rawQr !== "string" || rawQr.trim().length === 0) {
    return {
      kind: "unreadable",
      rawQr: null,
      extractedKey: null,
      student: null,
      flag: "QR_UNREADABLE",
    };
  }

  const trimmedRaw = rawQr.trim();
  const extracted = config.extractStudentKey
    ? config.extractStudentKey(trimmedRaw)
    : trimmedRaw;

  if (typeof extracted !== "string" || extracted.trim().length === 0) {
    return {
      kind: "no_match",
      rawQr: trimmedRaw,
      extractedKey: null,
      student: null,
      flag: "QR_NO_MATCH",
    };
  }

  const normalizedKey = extracted.trim();
  const matched = studentMap.get(normalizedKey);
  if (!matched) {
    return {
      kind: "no_match",
      rawQr: trimmedRaw,
      extractedKey: normalizedKey,
      student: null,
      flag: "QR_NO_MATCH",
    };
  }

  return {
    kind: "matched",
    rawQr: trimmedRaw,
    extractedKey: normalizedKey,
    student: matched,
    flag: null,
  };
}
