import type { AnswerKeySlice } from "@/domain/scoring";
import type { Zg60Layout } from "@/domain/zg60Layout";
import type {
  ExamSet,
  StudentRow,
  SubmissionRow,
  SubmissionStatus,
} from "@/services/database.types";
import {
  compareUtcTimestamps,
  isValidUtcTimestamp,
  toUtcDateKey,
} from "@/services/timestamps";

export const PDF_PROTOCOL_VERSION = 1 as const;
export const PDF_PAGE_SIZE_A4 = Object.freeze({
  widthPt: 595.28,
  heightPt: 841.89,
});
export const PDF_BUILD_TIMEOUT_MS = 120_000 as const;

export const PDF_UNASSIGNED_TOKEN = "Unassigned";

export interface PdfBuildPageInput {
  readonly submissionId: string;
  readonly studentName: string;
  readonly section: string;
  readonly set: ExamSet | null;
  readonly scoreRaw: number;
  readonly scorePct: number;
  readonly status: Exclude<SubmissionStatus, "rejected">;
  readonly flags: readonly string[];
  readonly answers: readonly string[];
  readonly jpegBuffer: ArrayBuffer | null;
  readonly photoUnavailableReason?: string | null;
}

export type PdfWorkerInboundMessage =
  | {
      readonly type: "build";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly examTitle: string;
      readonly itemCount: number;
      readonly pageSize: "A4";
      readonly layout: Zg60Layout;
      readonly answerKeys: readonly AnswerKeySlice[];
      readonly pages: readonly PdfBuildPageInput[];
    }
  | {
      readonly type: "cancel";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
    };

export type PdfWorkerErrorCode =
  | "EMPTY_PAGES"
  | "ALL_PHOTOS_UNAVAILABLE"
  | "PDF_BUILD_FAILED"
  | "WORKER_ERROR"
  | "TIMEOUT";

export type PdfWorkerOutboundMessage =
  | {
      readonly type: "progress";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly completedPages: number;
      readonly totalPages: number;
      readonly message: string;
    }
  | {
      readonly type: "done";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly pdfBuffer: ArrayBuffer;
      readonly pageCount: number;
      readonly missingPhotoCount: number;
      readonly byteLength: number;
    }
  | {
      readonly type: "error";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly code: PdfWorkerErrorCode;
      readonly message: string;
    };

// Windows-1252 printable characters in 0x80..0x9F supported by pdf-lib WinAnsiEncoding
const WINANSI_EXTRA_CODEPOINTS: ReadonlySet<number> = new Set([
  0x20ac, // €
  0x201a, // ‚
  0x0192, // ƒ
  0x201e, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02c6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017d, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc, // ˜
  0x2122, // ™
  0x0161, // š
  0x203a, // ›
  0x0153, // œ
  0x017e, // ž
  0x0178, // Ÿ
]);

function isWinAnsiCodePoint(cp: number): boolean {
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA_CODEPOINTS.has(cp);
}

/**
 * Sanitizes text for pdf-lib StandardFonts (WinAnsiEncoding) without throwing:
 * - Preserves printable ASCII, Latin-1 Supplement (Ñ, ñ, accented Latin, ·), and Windows-1252 symbols (€, —, …)
 * - Collapses CR/LF/Tab to single spaces and strips other ASCII control chars
 * - Replaces ₱ (U+20B1) with "PHP"
 * - Normalizes non-WinAnsi Latin-extended letters via NFKD diacritic stripping (e.g. Ā -> A)
 * - Replaces any remaining unsupported code point (CJK, emoji) with "?"
 */
export function sanitizeForWinAnsi(input: string): string {
  const normalizedWs = input.replace(/[\r\n\t]+/g, " ");
  let out = "";

  for (const ch of normalizedWs) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) {
      continue;
    }
    if ((cp >= 0x00 && cp <= 0x1f) || cp === 0x7f) {
      continue;
    }
    if (isWinAnsiCodePoint(cp)) {
      out += ch;
      continue;
    }
    if (cp === 0x20b1) {
      out += "PHP";
      continue;
    }

    const stripped = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    let replaced = "";
    for (const sub of stripped) {
      const subCp = sub.codePointAt(0);
      if (subCp !== undefined && isWinAnsiCodePoint(subCp)) {
        replaced += sub;
      }
    }
    out += replaced.length > 0 ? replaced : "?";
  }

  return out;
}

export function formatPdfHeaderBanner(input: {
  readonly studentName: string;
  readonly section: string;
  readonly set: ExamSet | null;
  readonly scoreRaw: number;
  readonly itemCount: number;
  readonly scorePct: number;
}): string {
  const pct = Number.isFinite(input.scorePct)
    ? input.scorePct.toFixed(1)
    : "0.0";
  const raw = `${input.studentName} · ${input.section} · Set ${input.set ?? "—"} · ${input.scoreRaw}/${input.itemCount} (${pct}%)`;
  return sanitizeForWinAnsi(raw);
}

export function formatPdfClearedTooltip(photosClearedAt: string): string {
  const dateKey = isValidUtcTimestamp(photosClearedAt)
    ? toUtcDateKey(photosClearedAt)
    : String(photosClearedAt).slice(0, 10);
  return `Sheet photos were cleared on ${dateKey}. CSV export is still available.`;
}

export interface SortedExportSubmissionEntry {
  readonly submission: SubmissionRow & {
    readonly status: Exclude<SubmissionStatus, "rejected">;
  };
  readonly studentName: string;
  readonly section: string;
  readonly isMatched: boolean;
}

function compareCaseInsensitive(a: string, b: string): number {
  const cmp = a.localeCompare(b, undefined, { sensitivity: "base" });
  if (cmp !== 0) return cmp;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareTimestampsSafe(a: string, b: string): number {
  if (isValidUtcTimestamp(a) && isValidUtcTimestamp(b)) {
    return compareUtcTimestamps(a, b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortEligibleSubmissionsForExport(
  submissions: readonly SubmissionRow[],
  studentById: ReadonlyMap<string, StudentRow>,
): readonly SortedExportSubmissionEntry[] {
  const entries: SortedExportSubmissionEntry[] = [];

  for (const sub of submissions) {
    if (sub.status === "rejected") {
      continue;
    }
    const stu = sub.student_id
      ? (studentById.get(sub.student_id) ?? null)
      : null;
    entries.push({
      submission: sub as SubmissionRow & {
        readonly status: Exclude<SubmissionStatus, "rejected">;
      },
      studentName: stu ? stu.name : PDF_UNASSIGNED_TOKEN,
      section: stu ? stu.section : PDF_UNASSIGNED_TOKEN,
      isMatched: stu !== null,
    });
  }

  entries.sort((a, b) => {
    if (a.isMatched !== b.isMatched) {
      return a.isMatched ? -1 : 1;
    }
    if (a.isMatched && b.isMatched) {
      const secCmp = compareCaseInsensitive(a.section, b.section);
      if (secCmp !== 0) return secCmp;
      const nameCmp = compareCaseInsensitive(a.studentName, b.studentName);
      if (nameCmp !== 0) return nameCmp;
    }
    const tsCmp = compareTimestampsSafe(
      a.submission.created_at,
      b.submission.created_at,
    );
    if (tsCmp !== 0) return tsCmp;
    return a.submission.id < b.submission.id
      ? -1
      : a.submission.id > b.submission.id
        ? 1
        : 0;
  });

  return entries;
}

/**
 * Cross-realm safe JPEG SOI magic-byte check (`0xFF 0xD8 0xFF`).
 * Uses `ArrayBuffer.isView()` / `Object.prototype.toString` rather than `instanceof`.
 */
export function isJpegMagicBytes(data: unknown): boolean {
  let bytes: Uint8Array | null = null;
  if (ArrayBuffer.isView(data)) {
    bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } else if (
    Object.prototype.toString.call(data) === "[object ArrayBuffer]"
  ) {
    bytes = new Uint8Array(data as ArrayBuffer);
  }

  if (!bytes || bytes.byteLength < 3) {
    return false;
  }
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
