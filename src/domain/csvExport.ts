import {
  MARKED_SHEET_CHOICES,
  computeAbsentStudents,
} from "@/domain/markedSheetOverlay";
import {
  MAX_ITEM_COUNT,
  type AnswerChoice,
  type ExamRow,
  type StudentRow,
  type SubmissionRow,
} from "@/services/database.types";
import { isAnswerChoice } from "@/services/schemaValidators";
import {
  compareUtcTimestamps,
  isValidUtcTimestamp,
  toUtcDateKey,
} from "@/services/timestamps";

const UTF8_BOM = "\uFEFF";
const CRLF = "\r\n";
const UNASSIGNED_TOKEN = "Unassigned";

export interface ExamCsvExportInput {
  readonly exam: Pick<ExamRow, "title" | "item_count" | "created_at">;
  readonly students: readonly StudentRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly includeAbsent: boolean;
}

export interface ExamCsvExportResult {
  readonly csvText: string;
  readonly filename: string;
  readonly exportedRowCount: number;
  readonly absentRowCount: number;
  readonly unresolvedFlaggedCount: number;
}

function escapeCsvField(value: string): string {
  if (
    value.includes(",") ||
    value.includes('"') ||
    value.includes("\r") ||
    value.includes("\n")
  ) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatCsvRow(fields: readonly string[]): string {
  return fields.map(escapeCsvField).join(",");
}

function normalizeAnswerCell(raw: string | undefined): string {
  if (typeof raw !== "string") {
    return "";
  }
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.length === 0) {
    return "";
  }

  const found = new Set<AnswerChoice>();
  for (const ch of trimmed) {
    if (isAnswerChoice(ch)) {
      found.add(ch);
    }
  }

  if (found.size === 0) {
    return trimmed;
  }

  return MARKED_SHEET_CHOICES.filter((c) => found.has(c)).join("");
}

function compareCaseInsensitive(a: string, b: string): number {
  const cmp = a.localeCompare(b, undefined, { sensitivity: "base" });
  if (cmp !== 0) {
    return cmp;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareTimestampsSafe(a: string, b: string): number {
  if (isValidUtcTimestamp(a) && isValidUtcTimestamp(b)) {
    return compareUtcTimestamps(a, b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sanitizeExportFilename(
  title: string,
  ext: "csv" | "pdf",
  utcDateSource?: string | null,
): string {
  let noControls = "";
  for (const ch of title) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || (cp >= 0x00 && cp <= 0x1f) || cp === 0x7f) {
      noControls += " ";
    } else {
      noControls += ch;
    }
  }

  const stripped = noControls
    // Strip filesystem-unsafe characters
    .replace(/[/\\:*?"<>|]/g, " ")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");

  const slug = stripped.length > 0 ? stripped : "exam-results";
  const dateKey =
    utcDateSource && isValidUtcTimestamp(utcDateSource)
      ? toUtcDateKey(utcDateSource)
      : "export";
  const middle = ext === "csv" ? "results" : "marked-sheets";

  return `${slug}-${middle}-${dateKey}.${ext}`;
}

export function buildExamResultsCsv(
  input: ExamCsvExportInput,
): ExamCsvExportResult {
  const itemCount = Math.max(
    0,
    Math.min(MAX_ITEM_COUNT, Math.floor(input.exam.item_count)),
  );

  // Prototype-safe Map lookup for roster students
  const studentById = new Map<string, StudentRow>();
  for (const stu of input.students) {
    studentById.set(stu.id, stu);
  }

  interface ResolvedSubmissionEntry {
    readonly submission: SubmissionRow;
    readonly studentName: string;
    readonly section: string;
    readonly isMatched: boolean;
  }

  const eligible: ResolvedSubmissionEntry[] = [];
  let unresolvedFlaggedCount = 0;

  for (const sub of input.submissions) {
    if (sub.status === "rejected") {
      continue;
    }
    if (sub.status === "flagged") {
      unresolvedFlaggedCount += 1;
    }
    const stu = sub.student_id ? (studentById.get(sub.student_id) ?? null) : null;
    eligible.push({
      submission: sub,
      studentName: stu ? stu.name : UNASSIGNED_TOKEN,
      section: stu ? stu.section : UNASSIGNED_TOKEN,
      isMatched: stu !== null,
    });
  }

  eligible.sort((a, b) => {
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

  const headerFields: string[] = [
    "student",
    "section",
    "set",
    "raw_score",
    "percentage",
    "status",
  ];
  for (let i = 1; i <= itemCount; i += 1) {
    headerFields.push(`q${i}`);
  }

  const rows: string[] = [formatCsvRow(headerFields)];

  for (const entry of eligible) {
    const { submission } = entry;
    const pctText = Number.isFinite(submission.score_pct)
      ? submission.score_pct.toFixed(1)
      : "0.0";
    const rowFields: string[] = [
      entry.studentName,
      entry.section,
      submission.set ?? "",
      String(submission.score_raw),
      pctText,
      submission.status,
    ];
    for (let i = 0; i < itemCount; i += 1) {
      rowFields.push(normalizeAnswerCell(submission.answers[i]));
    }
    rows.push(formatCsvRow(rowFields));
  }

  let absentRowCount = 0;
  if (input.includeAbsent) {
    const absent = [...computeAbsentStudents(input.students, input.submissions)];
    absent.sort((a, b) => {
      const secCmp = compareCaseInsensitive(a.section, b.section);
      if (secCmp !== 0) return secCmp;
      const nameCmp = compareCaseInsensitive(a.name, b.name);
      if (nameCmp !== 0) return nameCmp;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

    const emptyAnswers = Array.from({ length: itemCount }, () => "");
    for (const stu of absent) {
      rows.push(
        formatCsvRow([
          stu.name,
          stu.section,
          "",
          "",
          "",
          "absent",
          ...emptyAnswers,
        ]),
      );
      absentRowCount += 1;
    }
  }

  return {
    csvText: UTF8_BOM + rows.join(CRLF),
    filename: sanitizeExportFilename(
      input.exam.title,
      "csv",
      input.exam.created_at,
    ),
    exportedRowCount: eligible.length + absentRowCount,
    absentRowCount,
    unresolvedFlaggedCount,
  };
}

/**
 * Triggers a browser download for a Blob and revokes ONLY this invocation's
 * Object URL inside `finally` (never calling a global revokeAll).
 */
export function downloadBlobWithScopedUrl(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}
