import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  RAW_SUBMISSION_ANSWER_COUNT,
  type AnswerChoice,
  type AnswerKeyInsert,
  type ExamInsert,
  type ExamLayout,
  type ExamSet,
  type Json,
  type StudentInsert,
  type SubmissionInsert,
  type SubmissionStatus,
} from "@/services/database.types";
import { isValidUtcTimestamp } from "@/services/timestamps";

export type ValidationIssueCode =
  | "REQUIRED"
  | "BLANK"
  | "INVALID_TYPE"
  | "INVALID_FORMAT"
  | "OUT_OF_RANGE"
  | "INVALID_ENUM"
  | "LENGTH_MISMATCH";

export interface ValidationIssue {
  readonly field: string;
  readonly code: ValidationIssueCode;
  readonly message: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

const EXAM_LAYOUT_SET: ReadonlySet<string> = new Set<ExamLayout>(["zg60"]);
const ANSWER_CHOICE_SET: ReadonlySet<string> = new Set<AnswerChoice>(["A", "B", "C", "D"]);
const EXAM_SET_SET: ReadonlySet<string> = new Set<ExamSet>(["A", "B", "C", "D"]);
const SUBMISSION_STATUS_SET: ReadonlySet<string> = new Set<SubmissionStatus>([
  "ok",
  "flagged",
  "resolved",
  "rejected",
]);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isExamLayout(value: unknown): value is ExamLayout {
  return typeof value === "string" && EXAM_LAYOUT_SET.has(value);
}

export function isAnswerChoice(value: unknown): value is AnswerChoice {
  return typeof value === "string" && ANSWER_CHOICE_SET.has(value);
}

export function isExamSet(value: unknown): value is ExamSet {
  return typeof value === "string" && EXAM_SET_SET.has(value);
}

export function isSubmissionStatus(value: unknown): value is SubmissionStatus {
  return typeof value === "string" && SUBMISSION_STATUS_SET.has(value);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function readProp(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function isJsonValue(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (!Object.hasOwn(value, i) || !isJsonValue(value[i])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i]!;
      const prop = readProp(value, k);
      if (prop !== undefined && !isJsonValue(prop)) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function validateRequiredNonBlankString(
  record: Record<string, unknown>,
  field: string,
  issues: ValidationIssue[],
): string | null {
  const raw = readProp(record, field);
  if (raw === undefined || raw === null) {
    issues.push({ field, code: "REQUIRED", message: `${field} is required.` });
    return null;
  }
  if (typeof raw !== "string") {
    issues.push({ field, code: "INVALID_TYPE", message: `${field} must be a string.` });
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    issues.push({ field, code: "BLANK", message: `${field} must not be blank.` });
    return null;
  }
  return trimmed;
}

function validateOptionalUuid(
  record: Record<string, unknown>,
  field: string,
  nullable: boolean,
  issues: ValidationIssue[],
): string | null | undefined {
  const raw = readProp(record, field);
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    if (nullable) {
      return null;
    }
    issues.push({ field, code: "INVALID_TYPE", message: `${field} must be a UUID string.` });
    return undefined;
  }
  if (!isUuid(raw)) {
    issues.push({ field, code: "INVALID_FORMAT", message: `${field} must be a valid UUID.` });
    return undefined;
  }
  return raw;
}

function validateOptionalTimestamp(
  record: Record<string, unknown>,
  field: string,
  nullable: boolean,
  issues: ValidationIssue[],
): string | null | undefined {
  const raw = readProp(record, field);
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    if (nullable) {
      return null;
    }
    issues.push({ field, code: "INVALID_TYPE", message: `${field} must be a UTC timestamp.` });
    return undefined;
  }
  if (!isValidUtcTimestamp(raw)) {
    issues.push({
      field,
      code: "INVALID_FORMAT",
      message: `${field} must be a valid UTC timestamptz string.`,
    });
    return undefined;
  }
  return raw;
}

export function validateStudentInput(input: unknown): ValidationResult<StudentInsert> {
  if (!isPlainRecord(input)) {
    return {
      ok: false,
      issues: [{ field: "root", code: "INVALID_TYPE", message: "Student input must be an object." }],
    };
  }

  const issues: ValidationIssue[] = [];
  const id = validateOptionalUuid(input, "id", false, issues);
  const name = validateRequiredNonBlankString(input, "name", issues);
  const section = validateRequiredNonBlankString(input, "section", issues);
  const qrValue = validateRequiredNonBlankString(input, "qr_value", issues);
  const createdAt = validateOptionalTimestamp(input, "created_at", false, issues);
  const updatedAt = validateOptionalTimestamp(input, "updated_at", false, issues);

  if (issues.length > 0 || name === null || section === null || qrValue === null) {
    return { ok: false, issues };
  }

  const value: StudentInsert = {
    name,
    section,
    qr_value: qrValue,
    ...(id !== undefined && id !== null ? { id } : {}),
    ...(createdAt !== undefined && createdAt !== null ? { created_at: createdAt } : {}),
    ...(updatedAt !== undefined && updatedAt !== null ? { updated_at: updatedAt } : {}),
  };

  return { ok: true, value };
}

export function validateExamInput(input: unknown): ValidationResult<ExamInsert> {
  if (!isPlainRecord(input)) {
    return {
      ok: false,
      issues: [{ field: "root", code: "INVALID_TYPE", message: "Exam input must be an object." }],
    };
  }

  const issues: ValidationIssue[] = [];
  const id = validateOptionalUuid(input, "id", false, issues);
  const title = validateRequiredNonBlankString(input, "title", issues);

  const rawSubject = readProp(input, "subject");
  let subject = "";
  if (rawSubject !== undefined) {
    if (typeof rawSubject !== "string") {
      issues.push({
        field: "subject",
        code: "INVALID_TYPE",
        message: "subject must be a string.",
      });
    } else {
      subject = rawSubject;
    }
  }

  const rawLayout = readProp(input, "layout");
  let layout: ExamLayout = "zg60";
  if (rawLayout !== undefined) {
    if (!isExamLayout(rawLayout)) {
      issues.push({
        field: "layout",
        code: "INVALID_ENUM",
        message: 'layout must be "zg60".',
      });
    } else {
      layout = rawLayout;
    }
  }

  const rawItemCount = readProp(input, "item_count");
  let itemCount: number | null = null;
  if (rawItemCount === undefined || rawItemCount === null) {
    issues.push({
      field: "item_count",
      code: "REQUIRED",
      message: "item_count is required.",
    });
  } else if (typeof rawItemCount !== "number" || !Number.isInteger(rawItemCount)) {
    issues.push({
      field: "item_count",
      code: "INVALID_TYPE",
      message: "item_count must be an integer.",
    });
  } else if (rawItemCount < MIN_ITEM_COUNT || rawItemCount > MAX_ITEM_COUNT) {
    issues.push({
      field: "item_count",
      code: "OUT_OF_RANGE",
      message: `item_count must be between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
    });
  } else {
    itemCount = rawItemCount;
  }

  const photosClearedAt = validateOptionalTimestamp(input, "photos_cleared_at", true, issues);
  const createdAt = validateOptionalTimestamp(input, "created_at", false, issues);

  if (issues.length > 0 || title === null || itemCount === null) {
    return { ok: false, issues };
  }

  const value: ExamInsert = {
    title,
    subject,
    layout,
    item_count: itemCount,
    ...(id !== undefined && id !== null ? { id } : {}),
    ...(photosClearedAt !== undefined ? { photos_cleared_at: photosClearedAt } : {}),
    ...(createdAt !== undefined && createdAt !== null ? { created_at: createdAt } : {}),
  };

  return { ok: true, value };
}

export function validateAnswerKeyInput(
  input: unknown,
  options?: { readonly expectedItemCount?: number },
): ValidationResult<AnswerKeyInsert> {
  if (!isPlainRecord(input)) {
    return {
      ok: false,
      issues: [
        { field: "root", code: "INVALID_TYPE", message: "AnswerKey input must be an object." },
      ],
    };
  }

  const issues: ValidationIssue[] = [];
  const id = validateOptionalUuid(input, "id", false, issues);

  const rawExamId = readProp(input, "exam_id");
  let examId: string | null = null;
  if (rawExamId === undefined || rawExamId === null) {
    issues.push({ field: "exam_id", code: "REQUIRED", message: "exam_id is required." });
  } else if (!isUuid(rawExamId)) {
    issues.push({
      field: "exam_id",
      code: "INVALID_FORMAT",
      message: "exam_id must be a valid UUID.",
    });
  } else {
    examId = rawExamId;
  }

  const rawSet = readProp(input, "set");
  let examSet: ExamSet | null = null;
  if (rawSet === undefined || rawSet === null) {
    issues.push({ field: "set", code: "REQUIRED", message: "set is required." });
  } else if (!isExamSet(rawSet)) {
    issues.push({
      field: "set",
      code: "INVALID_ENUM",
      message: 'set must be one of "A", "B", "C", or "D".',
    });
  } else {
    examSet = rawSet;
  }

  const rawAnswers = readProp(input, "answers");
  const validatedAnswers: AnswerChoice[] = [];
  if (rawAnswers === undefined || rawAnswers === null) {
    issues.push({ field: "answers", code: "REQUIRED", message: "answers is required." });
  } else if (!Array.isArray(rawAnswers)) {
    issues.push({
      field: "answers",
      code: "INVALID_TYPE",
      message: "answers must be an array.",
    });
  } else {
    if (rawAnswers.length < MIN_ITEM_COUNT || rawAnswers.length > MAX_ITEM_COUNT) {
      issues.push({
        field: "answers",
        code: "OUT_OF_RANGE",
        message: `answers length must be between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
      });
    }

    for (let index = 0; index < rawAnswers.length; index += 1) {
      const item: unknown = Object.hasOwn(rawAnswers, index) ? rawAnswers[index] : undefined;
      if (!isAnswerChoice(item)) {
        issues.push({
          field: `answers[${index}]`,
          code: "INVALID_ENUM",
          message: `answers[${index}] must be one of "A", "B", "C", or "D".`,
        });
      } else {
        validatedAnswers.push(item);
      }
    }

    if (options?.expectedItemCount !== undefined) {
      const expected = options.expectedItemCount;
      if (
        typeof expected !== "number" ||
        !Number.isInteger(expected) ||
        expected < MIN_ITEM_COUNT ||
        expected > MAX_ITEM_COUNT
      ) {
        issues.push({
          field: "expectedItemCount",
          code: "OUT_OF_RANGE",
          message: `expectedItemCount must be an integer between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
        });
      } else if (rawAnswers.length !== expected) {
        issues.push({
          field: "answers",
          code: "LENGTH_MISMATCH",
          message: `answers length (${rawAnswers.length}) must match exam item_count (${expected}).`,
        });
      }
    }
  }

  const updatedAt = validateOptionalTimestamp(input, "updated_at", false, issues);

  if (issues.length > 0 || examId === null || examSet === null) {
    return { ok: false, issues };
  }

  const value: AnswerKeyInsert = {
    exam_id: examId,
    set: examSet,
    answers: validatedAnswers,
    ...(id !== undefined && id !== null ? { id } : {}),
    ...(updatedAt !== undefined && updatedAt !== null ? { updated_at: updatedAt } : {}),
  };

  return { ok: true, value };
}

export function validateSubmissionInput(input: unknown): ValidationResult<SubmissionInsert> {
  if (!isPlainRecord(input)) {
    return {
      ok: false,
      issues: [
        { field: "root", code: "INVALID_TYPE", message: "Submission input must be an object." },
      ],
    };
  }

  const issues: ValidationIssue[] = [];
  const id = validateOptionalUuid(input, "id", false, issues);

  const rawExamId = readProp(input, "exam_id");
  let examId: string | null = null;
  if (rawExamId === undefined || rawExamId === null) {
    issues.push({ field: "exam_id", code: "REQUIRED", message: "exam_id is required." });
  } else if (!isUuid(rawExamId)) {
    issues.push({
      field: "exam_id",
      code: "INVALID_FORMAT",
      message: "exam_id must be a valid UUID.",
    });
  } else {
    examId = rawExamId;
  }

  const studentId = validateOptionalUuid(input, "student_id", true, issues);

  const rawSet = readProp(input, "set");
  let examSet: ExamSet | null | undefined;
  if (rawSet === undefined || rawSet === null) {
    examSet = rawSet;
  } else if (!isExamSet(rawSet)) {
    issues.push({
      field: "set",
      code: "INVALID_ENUM",
      message: 'set must be null or one of "A", "B", "C", or "D".',
    });
  } else {
    examSet = rawSet;
  }

  const rawAnswers = readProp(input, "answers");
  const validatedAnswers: string[] = [];
  if (rawAnswers === undefined || rawAnswers === null) {
    issues.push({ field: "answers", code: "REQUIRED", message: "answers is required." });
  } else if (!Array.isArray(rawAnswers)) {
    issues.push({
      field: "answers",
      code: "INVALID_TYPE",
      message: "answers must be an array of 60 strings.",
    });
  } else {
    if (rawAnswers.length !== RAW_SUBMISSION_ANSWER_COUNT) {
      issues.push({
        field: "answers",
        code: "LENGTH_MISMATCH",
        message: `answers must contain exactly ${RAW_SUBMISSION_ANSWER_COUNT} raw readings.`,
      });
    }

    for (let index = 0; index < rawAnswers.length; index += 1) {
      const item: unknown = Object.hasOwn(rawAnswers, index) ? rawAnswers[index] : undefined;
      if (typeof item !== "string") {
        issues.push({
          field: `answers[${index}]`,
          code: "INVALID_TYPE",
          message: `answers[${index}] must be a string.`,
        });
      } else {
        validatedAnswers.push(item);
      }
    }
  }

  const rawConfidence = readProp(input, "per_bubble_confidence");
  let perBubbleConfidence: Json = {};
  if (rawConfidence !== undefined) {
    if (!isJsonValue(rawConfidence)) {
      issues.push({
        field: "per_bubble_confidence",
        code: "INVALID_TYPE",
        message: "per_bubble_confidence must be valid JSON.",
      });
    } else {
      perBubbleConfidence = rawConfidence;
    }
  }

  const rawScoreRaw = readProp(input, "score_raw");
  let scoreRaw = 0;
  if (rawScoreRaw !== undefined) {
    if (typeof rawScoreRaw !== "number" || !Number.isInteger(rawScoreRaw)) {
      issues.push({
        field: "score_raw",
        code: "INVALID_TYPE",
        message: "score_raw must be an integer.",
      });
    } else if (rawScoreRaw < 0 || rawScoreRaw > MAX_ITEM_COUNT) {
      issues.push({
        field: "score_raw",
        code: "OUT_OF_RANGE",
        message: `score_raw must be between 0 and ${MAX_ITEM_COUNT}.`,
      });
    } else {
      scoreRaw = rawScoreRaw;
    }
  }

  const rawScorePct = readProp(input, "score_pct");
  let scorePct = 0;
  if (rawScorePct !== undefined) {
    if (typeof rawScorePct !== "number" || !Number.isFinite(rawScorePct)) {
      issues.push({
        field: "score_pct",
        code: "INVALID_TYPE",
        message: "score_pct must be a finite number.",
      });
    } else if (rawScorePct < 0 || rawScorePct > 100) {
      issues.push({
        field: "score_pct",
        code: "OUT_OF_RANGE",
        message: "score_pct must be between 0 and 100.",
      });
    } else {
      scorePct = rawScorePct;
    }
  }

  const rawStatus = readProp(input, "status");
  let status: SubmissionStatus | null = null;
  if (rawStatus === undefined || rawStatus === null) {
    issues.push({ field: "status", code: "REQUIRED", message: "status is required." });
  } else if (!isSubmissionStatus(rawStatus)) {
    issues.push({
      field: "status",
      code: "INVALID_ENUM",
      message: 'status must be one of "ok", "flagged", "resolved", or "rejected".',
    });
  } else {
    status = rawStatus;
  }

  const rawFlags = readProp(input, "flags");
  let flags: string[] = [];
  if (rawFlags !== undefined) {
    let flagsValid = Array.isArray(rawFlags);
    if (flagsValid && Array.isArray(rawFlags)) {
      for (let i = 0; i < rawFlags.length; i += 1) {
        if (!Object.hasOwn(rawFlags, i) || typeof rawFlags[i] !== "string") {
          flagsValid = false;
          break;
        }
      }
    }
    if (!flagsValid || !Array.isArray(rawFlags)) {
      issues.push({
        field: "flags",
        code: "INVALID_TYPE",
        message: "flags must be an array of strings.",
      });
    } else {
      flags = [...(rawFlags as string[])];
    }
  }

  const rawImagePath = readProp(input, "warped_image_path");
  let warpedImagePath: string | null | undefined;
  if (rawImagePath === undefined || rawImagePath === null) {
    warpedImagePath = rawImagePath;
  } else if (typeof rawImagePath !== "string") {
    issues.push({
      field: "warped_image_path",
      code: "INVALID_TYPE",
      message: "warped_image_path must be a string or null.",
    });
  } else {
    const trimmedPath = rawImagePath.trim();
    if (trimmedPath.length === 0) {
      issues.push({
        field: "warped_image_path",
        code: "BLANK",
        message: "warped_image_path must not be blank when provided.",
      });
    } else {
      warpedImagePath = trimmedPath;
    }
  }

  const rawSourceFilename = readProp(input, "source_filename");
  let sourceFilename: string | null | undefined;
  if (rawSourceFilename === undefined || rawSourceFilename === null) {
    sourceFilename = rawSourceFilename;
  } else if (typeof rawSourceFilename !== "string") {
    issues.push({
      field: "source_filename",
      code: "INVALID_TYPE",
      message: "source_filename must be a string or null.",
    });
  } else {
    const trimmedFilename = rawSourceFilename.trim();
    sourceFilename =
      trimmedFilename.length === 0 ? null : trimmedFilename.slice(0, 255);
  }

  const exifCapturedAt = validateOptionalTimestamp(input, "exif_captured_at", true, issues);
  const createdAt = validateOptionalTimestamp(input, "created_at", false, issues);
  const updatedAt = validateOptionalTimestamp(input, "updated_at", false, issues);

  if (issues.length > 0 || examId === null || status === null) {
    return { ok: false, issues };
  }

  const value: SubmissionInsert = {
    exam_id: examId,
    answers: validatedAnswers,
    per_bubble_confidence: perBubbleConfidence,
    score_raw: scoreRaw,
    score_pct: scorePct,
    status,
    flags,
    ...(id !== undefined && id !== null ? { id } : {}),
    ...(studentId !== undefined ? { student_id: studentId } : {}),
    ...(examSet !== undefined ? { set: examSet } : {}),
    ...(warpedImagePath !== undefined ? { warped_image_path: warpedImagePath } : {}),
    ...(sourceFilename !== undefined ? { source_filename: sourceFilename } : {}),
    ...(exifCapturedAt !== undefined ? { exif_captured_at: exifCapturedAt } : {}),
    ...(createdAt !== undefined && createdAt !== null ? { created_at: createdAt } : {}),
    ...(updatedAt !== undefined && updatedAt !== null ? { updated_at: updatedAt } : {}),
  };

  return { ok: true, value };
}
