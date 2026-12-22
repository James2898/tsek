import type {
  ClientRejectedSheetFlag,
  DetectedSetToken,
  PerBubbleConfidenceMap,
} from "@/domain/omrProtocol";
import type { QrMatchResult } from "@/domain/qrMatcher";
import {
  SHEET_FLAG_CODES,
  detectDuplicates,
  scoreSubmission,
  type DuplicateCandidate,
} from "@/domain/scoring";
import {
  PAUSED_DB_USER_MESSAGE,
  isPausedOrUnreachableError,
} from "@/services/authErrors";
import {
  RAW_SUBMISSION_ANSWER_COUNT,
  WARPED_SHEETS_BUCKET,
  WARPED_SHEET_MAX_BYTES,
  type AnswerKeyRow,
  type ExamRow,
  type Json,
  type StudentRow,
  type SubmissionInsert,
  type SubmissionRow,
  type SubmissionStatus,
} from "@/services/database.types";
import { SUBMISSION_FULL_SELECT_COLUMNS } from "@/services/examsService";
import { toDomainDbError, type DbErrorCode } from "@/services/postgresErrors";
import {
  POSTGREST_AUTH_CODES,
  mergePostgrestError,
  readErrorNameCrossRealm,
  readNumericStatus,
  readOwnStringProp,
} from "@/services/postgrestError";
import {
  validateSubmissionInput,
  type ValidationIssue,
} from "@/services/schemaValidators";
import { STUDENT_SELECT_COLUMNS } from "@/services/studentsService";
import {
  SupabaseConfigError,
  getSupabaseClient,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";

export type SubmissionsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE";

export type SubmissionsErrorStage =
  | "preflight"
  | "read"
  | "storage_upload"
  | "db_insert"
  | "duplicate_update";

export interface SubmissionsServiceError {
  readonly code: SubmissionsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly stage: SubmissionsErrorStage;
  readonly orphanStoragePath: string | null;
  readonly issues?: readonly ValidationIssue[];
}

export type SubmissionsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: SubmissionsServiceError };

export const SUBMISSION_DUPLICATE_CANDIDATE_COLUMNS =
  "id, exam_id, student_id, status, flags, exif_captured_at, created_at" as const;

export interface DuplicateSyncFailure {
  readonly submissionId: string;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
  readonly error: SubmissionsServiceError;
}

export interface PersistScannedSheetOutput {
  readonly submission: SubmissionRow;
  readonly updatedDuplicates: readonly SubmissionRow[];
  readonly duplicateSyncFailures: readonly DuplicateSyncFailure[];
  readonly abortedDuplicateReason:
    | "AUTH_REQUIRED"
    | "PAUSED_OR_UNREACHABLE"
    | null;
}

export type PersistScannedSheetInput =
  | {
      readonly outcome: "parsed";
      readonly submissionId: string;
      readonly exam: ExamRow;
      readonly answerKeys: readonly AnswerKeyRow[];
      readonly existingCandidates: readonly DuplicateCandidate[];
      readonly answers: readonly string[];
      readonly perBubbleConfidence: PerBubbleConfidenceMap;
      readonly lowConfidenceItems: readonly number[];
      readonly detectedSet: DetectedSetToken;
      readonly studentMatch: QrMatchResult;
      readonly exifCapturedAt: string | null;
      readonly warpedJpeg: Blob;
    }
  | {
      readonly outcome: "rejected";
      readonly submissionId: string;
      readonly examId: string;
      readonly rejectionFlag: ClientRejectedSheetFlag;
      readonly exifCapturedAt: string | null;
    };

export interface SubmissionsService {
  listExamSubmissionsPaginated(
    examId: string,
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly DuplicateCandidate[]>>;
  listStudentsPaginated(
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly StudentRow[]>>;
  persistScannedSheet(
    input: PersistScannedSheetInput,
  ): Promise<SubmissionsServiceResult<PersistScannedSheetOutput>>;
  applyDuplicateFlags(
    examId: string,
    updates: readonly {
      readonly id: string;
      readonly flags: readonly string[];
      readonly status: SubmissionStatus;
    }[],
  ): Promise<{
    readonly updated: readonly SubmissionRow[];
    readonly failed: readonly DuplicateSyncFailure[];
    readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  }>;
}

const DEFAULT_PAGE_SIZE = 500;

/**
 * Generates an RFC 4122 v4 UUID using crypto.randomUUID() with a
 * crypto.getRandomValues() fallback for non-secure HTTP LAN origins (SEED-005).
 */
export function generateSubmissionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}

function parseNumericCode(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

function readBlobHeader(blob: Blob): Promise<Uint8Array> {
  const slice = blob.slice(0, 4);
  if (typeof slice.arrayBuffer === "function") {
    return slice.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (
        Object.prototype.toString.call(reader.result) === "[object ArrayBuffer]"
      ) {
        resolve(new Uint8Array(reader.result as ArrayBuffer));
      } else {
        reject(new Error("Unable to read warped JPEG header bytes."));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Unable to read warped JPEG header."));
    };
    reader.readAsArrayBuffer(slice);
  });
}

function makeConfigError(
  rawError: unknown,
  stage: SubmissionsErrorStage,
): SubmissionsServiceError {
  return {
    code: "CONFIG_ERROR",
    sqlState: null,
    httpStatus: null,
    userMessage:
      "Configure Supabase environment variables to enable sheet scanning and uploads.",
    retryable: false,
    constraint: null,
    rawError,
    stage,
    orphanStoragePath: null,
  };
}

/**
 * BUG-003 / AM-3: Inspects `statusCode` BEFORE `status` on StorageApiError / StorageError
 * so inner "401"/"403"/"409"/"413"/"415" are never masked by outer HTTP 400.
 */
function classifyStorageError(rawError: unknown): SubmissionsServiceError {
  if (
    rawError instanceof SupabaseConfigError ||
    readErrorNameCrossRealm(rawError) === "SupabaseConfigError"
  ) {
    return makeConfigError(rawError, "storage_upload");
  }

  const record =
    typeof rawError === "object" && rawError !== null
      ? (rawError as Record<string, unknown>)
      : null;

  const statusCode = record
    ? parseNumericCode(
        Object.hasOwn(record, "statusCode") ? record.statusCode : undefined,
      )
    : null;
  const outerStatus = record ? readNumericStatus(record) : null;
  const effectiveStatus = statusCode ?? outerStatus;
  const message = record ? (readOwnStringProp(record, "message") ?? "") : "";

  if (effectiveStatus === 401 || /invalid jwt|jwt expired/i.test(message)) {
    return {
      code: "AUTH_REQUIRED",
      sqlState: null,
      httpStatus: 401,
      userMessage: "Your session has expired. Sign in again to upload sheets.",
      retryable: false,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  if (
    effectiveStatus === 403 ||
    (effectiveStatus === 400 &&
      /row-level security|security policy|forbidden/i.test(message))
  ) {
    return {
      code: "RLS_DENIED",
      sqlState: null,
      httpStatus: 403,
      userMessage: "You do not have permission to upload sheet images.",
      retryable: false,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  if (effectiveStatus === 409 || /already exists|duplicate/i.test(message)) {
    return {
      code: "UNIQUE_VIOLATION",
      sqlState: null,
      httpStatus: 409,
      userMessage: "Sheet image already exists in storage.",
      retryable: false,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  if (
    effectiveStatus === 413 ||
    /payload too large|maximum allowed size|size exceeded/i.test(message)
  ) {
    return {
      code: "PAYLOAD_TOO_LARGE",
      sqlState: null,
      httpStatus: 413,
      userMessage: "Warped sheet image exceeds the 2 MB limit.",
      retryable: false,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  if (
    effectiveStatus === 415 ||
    /mime type|unsupported media/i.test(message)
  ) {
    return {
      code: "UNSUPPORTED_MEDIA_TYPE",
      sqlState: null,
      httpStatus: 415,
      userMessage: "Only JPEG warped sheets are accepted.",
      retryable: false,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  if (isPausedOrUnreachableError(rawError)) {
    return {
      code: "PAUSED_OR_UNREACHABLE",
      sqlState: null,
      httpStatus: effectiveStatus,
      userMessage: PAUSED_DB_USER_MESSAGE,
      retryable: true,
      constraint: null,
      rawError,
      stage: "storage_upload",
      orphanStoragePath: null,
    };
  }

  return {
    code: "UNKNOWN_DB_ERROR",
    sqlState: null,
    httpStatus: effectiveStatus,
    userMessage: "Unable to upload warped sheet image. Please retry.",
    retryable: true,
    constraint: null,
    rawError,
    stage: "storage_upload",
    orphanStoragePath: null,
  };
}

function classifyPostgrestError(
  rawError: unknown,
  stage: SubmissionsErrorStage,
  httpStatus?: number,
  orphanStoragePath: string | null = null,
): SubmissionsServiceError {
  if (
    rawError instanceof SupabaseConfigError ||
    readErrorNameCrossRealm(rawError) === "SupabaseConfigError"
  ) {
    return makeConfigError(rawError, stage);
  }

  const merged = mergePostgrestError(rawError, httpStatus);
  const record =
    typeof merged === "object" && merged !== null
      ? (merged as Record<string, unknown>)
      : null;

  const rawCode = record ? readOwnStringProp(record, "code") : null;
  const status = record ? readNumericStatus(record) : (httpStatus ?? null);

  if (rawCode === "PGRST116") {
    return {
      code: "NOT_FOUND",
      sqlState: null,
      httpStatus: 404,
      userMessage: "Submission record was not found. Refresh and try again.",
      retryable: false,
      constraint: null,
      rawError: merged,
      stage,
      orphanStoragePath,
    };
  }

  if (
    status === 401 ||
    (rawCode !== null && POSTGREST_AUTH_CODES.has(rawCode))
  ) {
    return {
      code: "AUTH_REQUIRED",
      sqlState: null,
      httpStatus: 401,
      userMessage: "Your session has expired. Please sign in again.",
      retryable: false,
      constraint: null,
      rawError: merged,
      stage,
      orphanStoragePath,
    };
  }

  if (status === 403 || rawCode === "42501") {
    return {
      code: "RLS_DENIED",
      sqlState: rawCode === "42501" ? "42501" : null,
      httpStatus: 403,
      userMessage: "You do not have permission to save submissions.",
      retryable: false,
      constraint: null,
      rawError: merged,
      stage,
      orphanStoragePath,
    };
  }

  if (isPausedOrUnreachableError(merged)) {
    return {
      code: "PAUSED_OR_UNREACHABLE",
      sqlState: null,
      httpStatus: status,
      userMessage: PAUSED_DB_USER_MESSAGE,
      retryable: true,
      constraint: null,
      rawError: merged,
      stage,
      orphanStoragePath,
    };
  }

  const domain = toDomainDbError(merged);
  let userMessage = domain.userMessage;
  if (domain.code === "UNIQUE_VIOLATION") {
    userMessage = "Submission already saved for this scan ID.";
  } else if (domain.code === "FOREIGN_KEY_VIOLATION") {
    userMessage =
      domain.constraint === "fk_submissions_student"
        ? "Matched student no longer exists in the roster."
        : "This exam no longer exists. Refresh and try again.";
  }

  return {
    code: domain.code,
    sqlState: domain.sqlState,
    httpStatus: domain.httpStatus ?? status,
    userMessage,
    retryable: domain.retryable,
    constraint: domain.constraint,
    rawError: merged,
    stage,
    orphanStoragePath,
  };
}

export function createSubmissionsService(deps?: {
  readonly client?: TypedSupabaseClient;
}): SubmissionsService {
  const resolveClient = (
    stage: SubmissionsErrorStage,
  ):
    | { readonly ok: true; readonly client: TypedSupabaseClient }
    | { readonly ok: false; readonly error: SubmissionsServiceError } => {
    if (deps?.client) {
      return { ok: true, client: deps.client };
    }
    try {
      return { ok: true, client: getSupabaseClient() };
    } catch (err) {
      return { ok: false, error: makeConfigError(err, stage) };
    }
  };

  const applyDuplicateFlags: SubmissionsService["applyDuplicateFlags"] = async (
    examId,
    updates,
  ) => {
    const resolved = resolveClient("duplicate_update");
    if (!resolved.ok) {
      return {
        updated: [],
        failed: updates.map((u) => ({
          submissionId: u.id,
          flags: [...u.flags],
          status: u.status,
          error: resolved.error,
        })),
        abortedReason: null,
      };
    }

    const updated: SubmissionRow[] = [];
    const failed: DuplicateSyncFailure[] = [];
    let abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null = null;

    for (const upd of updates) {
      try {
        const res = await resolved.client
          .from("submissions")
          .update({
            flags: [...upd.flags],
            status: upd.status,
          })
          .eq("id", upd.id)
          .eq("exam_id", examId)
          .select(SUBMISSION_FULL_SELECT_COLUMNS)
          .single();

        if (res.error) {
          const classified = classifyPostgrestError(
            res.error,
            "duplicate_update",
            res.status,
          );
          failed.push({
            submissionId: upd.id,
            flags: [...upd.flags],
            status: upd.status,
            error: classified,
          });
          if (
            classified.code === "AUTH_REQUIRED" ||
            classified.code === "PAUSED_OR_UNREACHABLE"
          ) {
            abortedReason = classified.code;
            break;
          }
          continue;
        }
        if (res.data) {
          updated.push(res.data as SubmissionRow);
        }
      } catch (err) {
        const classified = classifyPostgrestError(err, "duplicate_update");
        failed.push({
          submissionId: upd.id,
          flags: [...upd.flags],
          status: upd.status,
          error: classified,
        });
        if (
          classified.code === "AUTH_REQUIRED" ||
          classified.code === "PAUSED_OR_UNREACHABLE"
        ) {
          abortedReason = classified.code;
          break;
        }
      }
    }

    return { updated, failed, abortedReason };
  };

  return {
    listExamSubmissionsPaginated: async (
      examId,
      pageSize = DEFAULT_PAGE_SIZE,
    ) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) return resolved;

      const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
      const loaded: DuplicateCandidate[] = [];
      let offset = 0;

      while (true) {
        try {
          const res = await resolved.client
            .from("submissions")
            .select(SUBMISSION_DUPLICATE_CANDIDATE_COLUMNS, { count: "exact" })
            .eq("exam_id", examId)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + safePageSize - 1);

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(res.error, "read", res.status),
            };
          }

          const rows = (res.data ?? []) as DuplicateCandidate[];
          loaded.push(...rows);

          if (
            rows.length === 0 ||
            (res.count !== null && loaded.length >= res.count) ||
            (res.count === null && rows.length < safePageSize)
          ) {
            break;
          }
          offset += rows.length;
        } catch (err) {
          return {
            ok: false,
            error: classifyPostgrestError(err, "read"),
          };
        }
      }

      return { ok: true, data: loaded };
    },

    listStudentsPaginated: async (pageSize = DEFAULT_PAGE_SIZE) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) return resolved;

      const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
      const loaded: StudentRow[] = [];
      let offset = 0;

      while (true) {
        try {
          const res = await resolved.client
            .from("students")
            .select(STUDENT_SELECT_COLUMNS, { count: "exact" })
            .order("section", { ascending: true })
            .order("name", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + safePageSize - 1);

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(res.error, "read", res.status),
            };
          }

          const rows = (res.data ?? []) as StudentRow[];
          loaded.push(...rows);

          if (
            rows.length === 0 ||
            (res.count !== null && loaded.length >= res.count) ||
            (res.count === null && rows.length < safePageSize)
          ) {
            break;
          }
          offset += rows.length;
        } catch (err) {
          return {
            ok: false,
            error: classifyPostgrestError(err, "read"),
          };
        }
      }

      return { ok: true, data: loaded };
    },

    persistScannedSheet: async (input) => {
      const resolved = resolveClient("preflight");
      if (!resolved.ok) return resolved;
      const client = resolved.client;

      // Option A (locked): Rejected sheets skip Storage upload and insert valid status="rejected" row
      if (input.outcome === "rejected") {
        const rejectedPayload: SubmissionInsert = {
          id: input.submissionId,
          exam_id: input.examId,
          student_id: null,
          set: null,
          answers: Array.from<string>({
            length: RAW_SUBMISSION_ANSWER_COUNT,
          }).fill(""),
          per_bubble_confidence: {},
          score_raw: 0,
          score_pct: 0,
          status: "rejected",
          flags: [input.rejectionFlag],
          warped_image_path: null,
          exif_captured_at: input.exifCapturedAt,
        };

        const validated = validateSubmissionInput(rejectedPayload);
        if (!validated.ok) {
          return {
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              sqlState: null,
              httpStatus: 400,
              userMessage: "Rejected submission payload failed validation.",
              retryable: false,
              constraint: null,
              rawError: validated.issues,
              stage: "preflight",
              orphanStoragePath: null,
              issues: validated.issues,
            },
          };
        }

        try {
          const res = await client
            .from("submissions")
            .insert(validated.value)
            .select(SUBMISSION_FULL_SELECT_COLUMNS)
            .single();

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(
                res.error,
                "db_insert",
                res.status,
              ),
            };
          }

          return {
            ok: true,
            data: {
              submission: res.data as SubmissionRow,
              updatedDuplicates: [],
              duplicateSyncFailures: [],
              abortedDuplicateReason: null,
            },
          };
        } catch (err) {
          return {
            ok: false,
            error: classifyPostgrestError(err, "db_insert"),
          };
        }
      }

      // Parsed sheet persistence sequence
      const preFlags: string[] = [];
      if (input.studentMatch.flag) {
        preFlags.push(input.studentMatch.flag);
      }
      const matchedStudentId =
        input.studentMatch.kind === "matched"
          ? input.studentMatch.student.id
          : null;

      if (
        matchedStudentId !== null &&
        input.existingCandidates.some(
          (c) =>
            c.status !== "rejected" && c.student_id === matchedStudentId,
        )
      ) {
        preFlags.push(SHEET_FLAG_CODES.DUPLICATE_STUDENT);
      }

      const scored = scoreSubmission({
        itemCount: input.exam.item_count,
        answers: input.answers,
        set: input.detectedSet,
        answerKeys: input.answerKeys,
        existingFlags: preFlags,
        perBubbleConfidence: input.perBubbleConfidence as unknown as Json,
        lowConfidenceItems: input.lowConfidenceItems,
      });

      if (!scored.ok) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: 400,
            userMessage: scored.error.message,
            retryable: false,
            constraint: null,
            rawError: scored.error,
            stage: "preflight",
            orphanStoragePath: null,
          },
        };
      }

      // Preflight JPEG size & magic bytes before Storage upload
      if (input.warpedJpeg.size <= 0) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: 400,
            userMessage: "Warped JPEG image is empty.",
            retryable: false,
            constraint: null,
            rawError: null,
            stage: "preflight",
            orphanStoragePath: null,
          },
        };
      }
      if (input.warpedJpeg.size > WARPED_SHEET_MAX_BYTES) {
        return {
          ok: false,
          error: {
            code: "PAYLOAD_TOO_LARGE",
            sqlState: null,
            httpStatus: 413,
            userMessage: "Warped sheet image exceeds the 2 MB limit.",
            retryable: false,
            constraint: null,
            rawError: null,
            stage: "preflight",
            orphanStoragePath: null,
          },
        };
      }

      try {
        const hdr = await readBlobHeader(input.warpedJpeg);
        if (
          hdr.byteLength < 3 ||
          hdr[0] !== 0xff ||
          hdr[1] !== 0xd8 ||
          hdr[2] !== 0xff
        ) {
          return {
            ok: false,
            error: {
              code: "UNSUPPORTED_MEDIA_TYPE",
              sqlState: null,
              httpStatus: 415,
              userMessage: "Only JPEG warped sheets are accepted.",
              retryable: false,
              constraint: null,
              rawError: null,
              stage: "preflight",
              orphanStoragePath: null,
            },
          };
        }
      } catch (err) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: 400,
            userMessage: "Unable to verify warped JPEG header.",
            retryable: false,
            constraint: null,
            rawError: err,
            stage: "preflight",
            orphanStoragePath: null,
          },
        };
      }

      const storagePath = `${input.exam.id}/${input.submissionId}.jpg`;
      const insertPayload: SubmissionInsert = {
        id: input.submissionId,
        exam_id: input.exam.id,
        student_id: matchedStudentId,
        set: scored.data.resolvedSet,
        answers: [...scored.data.answers],
        per_bubble_confidence: input.perBubbleConfidence as unknown as Json,
        score_raw: scored.data.score_raw,
        score_pct: scored.data.score_pct,
        status: scored.data.status,
        flags: [...scored.data.flags],
        warped_image_path: storagePath,
        exif_captured_at: input.exifCapturedAt,
      };

      const validated = validateSubmissionInput(insertPayload);
      if (!validated.ok) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: 400,
            userMessage: "Scanned submission payload failed validation.",
            retryable: false,
            constraint: null,
            rawError: validated.issues,
            stage: "preflight",
            orphanStoragePath: null,
            issues: validated.issues,
          },
        };
      }

      // 1. Upload clean warped JPEG to warped-sheets bucket
      try {
        const uploadRes = await client.storage
          .from(WARPED_SHEETS_BUCKET)
          .upload(storagePath, input.warpedJpeg, {
            contentType: "image/jpeg",
            upsert: false,
          });

        if (uploadRes.error) {
          return {
            ok: false,
            error: classifyStorageError(uploadRes.error),
          };
        }
      } catch (err) {
        return {
          ok: false,
          error: classifyStorageError(err),
        };
      }

      // 2. Insert submission row; rollback Storage object on DB failure
      let insertedRow: SubmissionRow;
      try {
        const insertRes = await client
          .from("submissions")
          .insert(validated.value)
          .select(SUBMISSION_FULL_SELECT_COLUMNS)
          .single();

        if (insertRes.error) {
          let orphanPath: string | null = null;
          try {
            const rm = await client.storage
              .from(WARPED_SHEETS_BUCKET)
              .remove([storagePath]);
            if (rm.error) {
              orphanPath = storagePath;
            }
          } catch {
            orphanPath = storagePath;
          }
          return {
            ok: false,
            error: classifyPostgrestError(
              insertRes.error,
              "db_insert",
              insertRes.status,
              orphanPath,
            ),
          };
        }

        insertedRow = insertRes.data as SubmissionRow;
      } catch (err) {
        let orphanPath: string | null = null;
        try {
          const rm = await client.storage
            .from(WARPED_SHEETS_BUCKET)
            .remove([storagePath]);
          if (rm.error) {
            orphanPath = storagePath;
          }
        } catch {
          orphanPath = storagePath;
        }
        return {
          ok: false,
          error: classifyPostgrestError(err, "db_insert", undefined, orphanPath),
        };
      }

      // 3. Reconcile duplicates on prior rows (non-blocking: never roll back insertedRow)
      const allCandidates: DuplicateCandidate[] = [
        ...input.existingCandidates,
        insertedRow,
      ];
      const dupResult = detectDuplicates(allCandidates);
      const priorUpdates = dupResult.updates.filter(
        (u) => u.id !== insertedRow.id,
      );

      if (priorUpdates.length === 0) {
        return {
          ok: true,
          data: {
            submission: insertedRow,
            updatedDuplicates: [],
            duplicateSyncFailures: [],
            abortedDuplicateReason: null,
          },
        };
      }

      const syncRes = await applyDuplicateFlags(input.exam.id, priorUpdates);
      return {
        ok: true,
        data: {
          submission: insertedRow,
          updatedDuplicates: syncRes.updated,
          duplicateSyncFailures: syncRes.failed,
          abortedDuplicateReason: syncRes.abortedReason,
        },
      };
    },

    applyDuplicateFlags,
  };
}
