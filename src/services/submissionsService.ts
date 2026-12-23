import {
  resolveP5SubmissionStatus,
} from "@/domain/markedSheetOverlay";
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
  type ExamSet,
  type Json,
  type StudentRow,
  type SubmissionInsert,
  type SubmissionRow,
  type SubmissionStatus,
  type SubmissionUpdate,
} from "@/services/database.types";
import {
  SUBMISSION_FULL_SELECT_COLUMNS,
  SUBMISSION_SUMMARY_SELECT_COLUMNS,
  type SubmissionSummaryRow,
} from "@/services/examsService";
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

export type StorageErrorStage =
  | "storage_upload"
  | "storage_signed_url"
  | "storage_remove"
  | "storage_list"
  | "storage_download";

export type SubmissionsErrorStage =
  | "preflight"
  | "read"
  | StorageErrorStage
  | "db_insert"
  | "db_update"
  | "db_delete"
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
      readonly sourceFilename?: string | null;
      readonly warpedJpeg: Blob;
    }
  | {
      readonly outcome: "rejected";
      readonly submissionId: string;
      readonly examId: string;
      readonly rejectionFlag: ClientRejectedSheetFlag;
      readonly exifCapturedAt: string | null;
      readonly sourceFilename?: string | null;
    };

export interface SignedWarpedSheetUrl {
  readonly signedUrl: string;
  readonly expiresAtMs: number;
}

export interface UpdateSubmissionReviewInput {
  readonly examId: string;
  readonly submissionId: string;
  readonly student_id?: string | null;
  readonly set?: ExamSet | null;
  readonly answers?: readonly string[];
  readonly score_raw?: number;
  readonly score_pct?: number;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
}

export interface StorageCleanupWarning {
  readonly failedPaths: readonly string[];
  readonly error: SubmissionsServiceError;
}

export interface DeleteSubmissionAndWarpedSheetInput {
  readonly examId: string;
  readonly submissionIds: readonly string[];
  readonly protectedStoragePaths?: readonly string[];
  readonly requireRejectedStatus?: boolean;
}

export interface DeleteSubmissionAndWarpedSheetOutput {
  readonly deletedIds: readonly string[];
  readonly removedStoragePaths: readonly string[];
  readonly storageWarning: StorageCleanupWarning | null;
}

export interface ResolveDuplicateGroupInput {
  readonly examId: string;
  readonly winner: SubmissionRow;
  readonly losers: readonly SubmissionRow[];
}

export interface ResolveDuplicateGroupOutput {
  readonly winner: SubmissionRow;
  readonly deletedLoserIds: readonly string[];
  readonly storageWarning: StorageCleanupWarning | null;
}

export interface ResolveDuplicateGroupPartialResult {
  readonly deletedLoserIds: readonly string[];
  readonly storageWarning: StorageCleanupWarning | null;
}

export type ResolveDuplicateGroupResult =
  | { readonly ok: true; readonly data: ResolveDuplicateGroupOutput }
  | {
      readonly ok: false;
      readonly error: SubmissionsServiceError;
      readonly partialResult?: ResolveDuplicateGroupPartialResult;
    };

export interface DismissRejectedSubmissionOutput {
  readonly deletedId: string;
  readonly storageWarning: StorageCleanupWarning | null;
}

export interface SubmissionsService {
  listExamSubmissionsPaginated(
    examId: string,
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly DuplicateCandidate[]>>;
  listExamSubmissionsFullPaginated(
    examId: string,
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly SubmissionRow[]>>;
  listFlaggedSubmissionsPaginated(
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly SubmissionSummaryRow[]>>;
  listStudentsPaginated(
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly StudentRow[]>>;
  createWarpedSheetSignedUrl(
    warpedImagePath: string,
    expiresInSec?: number,
  ): Promise<SubmissionsServiceResult<SignedWarpedSheetUrl>>;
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
  updateSubmissionReview(
    input: UpdateSubmissionReviewInput,
  ): Promise<SubmissionsServiceResult<SubmissionRow>>;
  removeWarpedSheets(
    paths: readonly string[],
  ): Promise<SubmissionsServiceResult<{ readonly removedPaths: readonly string[] }>>;
  deleteSubmissionAndWarpedSheet(
    input: DeleteSubmissionAndWarpedSheetInput,
  ): Promise<SubmissionsServiceResult<DeleteSubmissionAndWarpedSheetOutput>>;
  resolveDuplicateGroup(
    input: ResolveDuplicateGroupInput,
  ): Promise<ResolveDuplicateGroupResult>;
  dismissRejectedSubmission(
    examId: string,
    submissionId: string,
  ): Promise<SubmissionsServiceResult<DismissRejectedSubmissionOutput>>;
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
 * so inner "401"/"403"/"404"/"409"/"413"/"415" are never masked by outer HTTP 400.
 */
export function classifyStorageError(
  rawError: unknown,
  stage: StorageErrorStage = "storage_upload",
): SubmissionsServiceError {
  if (
    rawError instanceof SupabaseConfigError ||
    readErrorNameCrossRealm(rawError) === "SupabaseConfigError"
  ) {
    return makeConfigError(rawError, stage);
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

  const authMsg =
    stage === "storage_signed_url"
      ? "Your session has expired. Sign in again to view sheet images."
      : stage === "storage_remove"
        ? "Your session has expired. Sign in again to delete sheet images."
        : stage === "storage_list"
          ? "Your session has expired. Sign in again to inspect storage usage."
          : stage === "storage_download"
            ? "Your session has expired. Sign in again to export marked PDFs."
            : "Your session has expired. Sign in again to upload sheets.";

  if (effectiveStatus === 401 || /invalid jwt|jwt expired/i.test(message)) {
    return {
      code: "AUTH_REQUIRED",
      sqlState: null,
      httpStatus: 401,
      userMessage: authMsg,
      retryable: false,
      constraint: null,
      rawError,
      stage,
      orphanStoragePath: null,
    };
  }

  const rlsMsg =
    stage === "storage_signed_url"
      ? "You do not have permission to view sheet images."
      : stage === "storage_remove"
        ? "You do not have permission to delete sheet images from storage."
        : stage === "storage_list"
          ? "You do not have permission to inspect stored sheet photos."
          : stage === "storage_download"
            ? "You do not have permission to download sheet images for PDF export."
            : "You do not have permission to upload sheet images.";

  if (
    effectiveStatus === 403 ||
    (effectiveStatus === 400 &&
      /row-level security|security policy|forbidden/i.test(message))
  ) {
    return {
      code: "RLS_DENIED",
      sqlState: null,
      httpStatus: 403,
      userMessage: rlsMsg,
      retryable: false,
      constraint: null,
      rawError,
      stage,
      orphanStoragePath: null,
    };
  }

  if (effectiveStatus === 404 || /not found|no such object/i.test(message)) {
    return {
      code: "NOT_FOUND",
      sqlState: null,
      httpStatus: 404,
      userMessage:
        stage === "storage_remove"
          ? "Sheet image was already removed from storage."
          : "Sheet image is unavailable in storage.",
      retryable: false,
      constraint: null,
      rawError,
      stage,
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
      stage,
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
      stage,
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
      stage,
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
      stage,
      orphanStoragePath: null,
    };
  }

  const fallbackMsg =
    stage === "storage_signed_url"
      ? "Unable to load warped sheet image. Please retry."
      : stage === "storage_remove"
        ? "Unable to delete old sheet image from storage. Please retry."
        : stage === "storage_list"
          ? "Unable to inspect stored sheet photos. Please retry."
          : stage === "storage_download"
            ? "Unable to download sheet image for PDF export. Please retry."
            : "Unable to upload warped sheet image. Please retry.";

  return {
    code: "UNKNOWN_DB_ERROR",
    sqlState: null,
    httpStatus: effectiveStatus,
    userMessage: fallbackMsg,
    retryable: true,
    constraint: null,
    rawError,
    stage,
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

export function isValidWarpedStoragePath(path: string): boolean {
  const trimmed = path.trim();
  if (trimmed.length === 0) return false;
  if (trimmed.startsWith("/") || trimmed.includes("..") || trimmed.includes("\\")) {
    return false;
  }
  return true;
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

    for (let i = 0; i < updates.length; i += 1) {
      const upd = updates[i]!;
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
            // BUG-019: Append all unattempted trailing updates carrying canonical flags/status
            for (const trailing of updates.slice(i + 1)) {
              failed.push({
                submissionId: trailing.id,
                flags: [...trailing.flags],
                status: trailing.status,
                error: classified,
              });
            }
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
          // BUG-019: Append all unattempted trailing updates carrying canonical flags/status
          for (const trailing of updates.slice(i + 1)) {
            failed.push({
              submissionId: trailing.id,
              flags: [...trailing.flags],
              status: trailing.status,
              error: classified,
            });
          }
          break;
        }
      }
    }

    return { updated, failed, abortedReason };
  };

  const deleteSubmissionAndWarpedSheet: SubmissionsService["deleteSubmissionAndWarpedSheet"] =
    async (input) => {
      const resolved = resolveClient("db_delete");
      if (!resolved.ok) return resolved;

      const uniqueIds = Array.from(
        new Set(input.submissionIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (uniqueIds.length === 0) {
        if (input.requireRejectedStatus) {
          return {
            ok: false,
            error: {
              code: "NOT_FOUND",
              sqlState: null,
              httpStatus: 404,
              userMessage:
                "Rejected submission was not found or already dismissed.",
              retryable: false,
              constraint: null,
              rawError: null,
              stage: "db_delete",
              orphanStoragePath: null,
            },
          };
        }
        return {
          ok: true,
          data: {
            deletedIds: [],
            removedStoragePaths: [],
            storageWarning: null,
          },
        };
      }

      const protectedSet = new Set(
        (input.protectedStoragePaths ?? [])
          .map((p) => p.trim())
          .filter(Boolean),
      );

      // Step 1: Delete Postgres rows FIRST so failed DB delete never orphans live rows
      let deletedRows: { id: string; warped_image_path: string | null }[] = [];
      try {
        if (input.requireRejectedStatus && uniqueIds.length === 1) {
          const res = await resolved.client
            .from("submissions")
            .delete()
            .eq("id", uniqueIds[0]!)
            .eq("exam_id", input.examId)
            .eq("status", "rejected")
            .select("id, warped_image_path")
            .maybeSingle();

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(res.error, "db_delete", res.status),
            };
          }
          if (!res.data) {
            return {
              ok: false,
              error: {
                code: "NOT_FOUND",
                sqlState: null,
                httpStatus: 404,
                userMessage:
                  "Rejected submission was not found or already dismissed.",
                retryable: false,
                constraint: null,
                rawError: null,
                stage: "db_delete",
                orphanStoragePath: null,
              },
            };
          }
          deletedRows = [
            res.data as { id: string; warped_image_path: string | null },
          ];
        } else {
          const res = await resolved.client
            .from("submissions")
            .delete()
            .eq("exam_id", input.examId)
            .in("id", uniqueIds)
            .select("id, warped_image_path");

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(res.error, "db_delete", res.status),
            };
          }
          deletedRows = (res.data ?? []) as {
            id: string;
            warped_image_path: string | null;
          }[];
        }
      } catch (err) {
        return {
          ok: false,
          error: classifyPostgrestError(err, "db_delete"),
        };
      }

      const deletedIds = deletedRows.map((r) => r.id);
      // Step 2: Only after DB delete succeeds, remove non-null, non-blank, non-protected Storage paths
      const pathsToRemove = Array.from(
        new Set(
          deletedRows
            .map((r) => r.warped_image_path?.trim() ?? "")
            .filter(
              (p) => isValidWarpedStoragePath(p) && !protectedSet.has(p),
            ),
        ),
      );

      if (pathsToRemove.length === 0) {
        return {
          ok: true,
          data: {
            deletedIds,
            removedStoragePaths: [],
            storageWarning: null,
          },
        };
      }

      try {
        const rmRes = await resolved.client.storage
          .from(WARPED_SHEETS_BUCKET)
          .remove(pathsToRemove);

        if (rmRes.error) {
          return {
            ok: true,
            data: {
              deletedIds,
              removedStoragePaths: [],
              storageWarning: {
                failedPaths: pathsToRemove,
                error: classifyStorageError(rmRes.error, "storage_remove"),
              },
            },
          };
        }

        return {
          ok: true,
          data: {
            deletedIds,
            removedStoragePaths: pathsToRemove,
            storageWarning: null,
          },
        };
      } catch (err) {
        return {
          ok: true,
          data: {
            deletedIds,
            removedStoragePaths: [],
            storageWarning: {
              failedPaths: pathsToRemove,
              error: classifyStorageError(err, "storage_remove"),
            },
          },
        };
      }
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
          source_filename: input.sourceFilename ?? null,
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
        source_filename: input.sourceFilename ?? null,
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

    listExamSubmissionsFullPaginated: async (
      examId,
      pageSize = DEFAULT_PAGE_SIZE,
    ) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) return resolved;

      const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
      const loaded: SubmissionRow[] = [];
      let offset = 0;

      while (true) {
        try {
          const res = await resolved.client
            .from("submissions")
            .select(SUBMISSION_FULL_SELECT_COLUMNS, { count: "exact" })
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

          const rows = (res.data ?? []) as SubmissionRow[];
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

    listFlaggedSubmissionsPaginated: async (pageSize = DEFAULT_PAGE_SIZE) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) return resolved;

      const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
      const loaded: SubmissionSummaryRow[] = [];
      let offset = 0;

      while (true) {
        try {
          const res = await resolved.client
            .from("submissions")
            .select(SUBMISSION_SUMMARY_SELECT_COLUMNS, { count: "exact" })
            .in("status", ["flagged", "rejected"])
            .order("created_at", { ascending: false })
            .order("id", { ascending: true })
            .range(offset, offset + safePageSize - 1);

          if (res.error) {
            return {
              ok: false,
              error: classifyPostgrestError(res.error, "read", res.status),
            };
          }

          const rows = (res.data ?? []) as SubmissionSummaryRow[];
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

    createWarpedSheetSignedUrl: async (
      warpedImagePath,
      expiresInSec = 3600,
    ) => {
      const trimmed = typeof warpedImagePath === "string" ? warpedImagePath.trim() : "";
      if (!isValidWarpedStoragePath(trimmed)) {
        return {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: 400,
            userMessage: "Invalid warped sheet storage path.",
            retryable: false,
            constraint: null,
            rawError: null,
            stage: "storage_signed_url",
            orphanStoragePath: null,
          },
        };
      }

      const resolved = resolveClient("storage_signed_url");
      if (!resolved.ok) return resolved;

      const clampedSec = Math.max(60, Math.min(3600, Math.floor(expiresInSec)));
      try {
        const res = await resolved.client.storage
          .from(WARPED_SHEETS_BUCKET)
          .createSignedUrl(trimmed, clampedSec);

        if (res.error || !res.data?.signedUrl) {
          return {
            ok: false,
            error: classifyStorageError(
              res.error ?? new Error("Missing signed URL."),
              "storage_signed_url",
            ),
          };
        }

        return {
          ok: true,
          data: {
            signedUrl: res.data.signedUrl,
            expiresAtMs: Date.now() + clampedSec * 1000,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: classifyStorageError(err, "storage_signed_url"),
        };
      }
    },

    updateSubmissionReview: async (input) => {
      const resolved = resolveClient("db_update");
      if (!resolved.ok) return resolved;

      const patch: SubmissionUpdate = {
        flags: [...input.flags],
        status: input.status,
      };
      if (input.student_id !== undefined) {
        patch.student_id = input.student_id;
      }
      if (input.set !== undefined) {
        patch.set = input.set;
      }
      if (input.answers !== undefined) {
        patch.answers = [...input.answers];
      }
      if (input.score_raw !== undefined) {
        patch.score_raw = input.score_raw;
      }
      if (input.score_pct !== undefined) {
        patch.score_pct = input.score_pct;
      }

      try {
        const res = await resolved.client
          .from("submissions")
          .update(patch)
          .eq("id", input.submissionId)
          .eq("exam_id", input.examId)
          .select(SUBMISSION_FULL_SELECT_COLUMNS)
          .single();

        if (res.error) {
          return {
            ok: false,
            error: classifyPostgrestError(res.error, "db_update", res.status),
          };
        }

        return { ok: true, data: res.data as SubmissionRow };
      } catch (err) {
        return {
          ok: false,
          error: classifyPostgrestError(err, "db_update"),
        };
      }
    },

    removeWarpedSheets: async (paths) => {
      const uniqueValid = Array.from(
        new Set(
          paths
            .map((p) => (typeof p === "string" ? p.trim() : ""))
            .filter((p) => isValidWarpedStoragePath(p)),
        ),
      );
      if (uniqueValid.length === 0) {
        return { ok: true, data: { removedPaths: [] } };
      }

      const resolved = resolveClient("storage_remove");
      if (!resolved.ok) return resolved;

      try {
        const res = await resolved.client.storage
          .from(WARPED_SHEETS_BUCKET)
          .remove(uniqueValid);

        if (res.error) {
          return {
            ok: false,
            error: classifyStorageError(res.error, "storage_remove"),
          };
        }

        return { ok: true, data: { removedPaths: uniqueValid } };
      } catch (err) {
        return {
          ok: false,
          error: classifyStorageError(err, "storage_remove"),
        };
      }
    },

    deleteSubmissionAndWarpedSheet,

    resolveDuplicateGroup: async (input) => {
      const resolved = resolveClient("db_delete");
      if (!resolved.ok) return resolved;

      const loserIds = input.losers
        .map((l) => l.id)
        .filter((id) => id !== input.winner.id);

      const protectedPaths = input.winner.warped_image_path
        ? [input.winner.warped_image_path]
        : [];

      // Step 1 + 2: Delete DB losers FIRST, then remove non-shared Storage objects
      let deletedLoserIds: readonly string[] = [];
      let storageWarning: StorageCleanupWarning | null = null;

      if (loserIds.length > 0) {
        const delRes = await deleteSubmissionAndWarpedSheet({
          examId: input.examId,
          submissionIds: loserIds,
          protectedStoragePaths: protectedPaths,
        });
        if (!delRes.ok) {
          return delRes;
        }
        deletedLoserIds = delRes.data.deletedIds;
        storageWarning = delRes.data.storageWarning;
      }

      const partialResult: ResolveDuplicateGroupPartialResult | undefined =
        deletedLoserIds.length > 0 || storageWarning !== null
          ? { deletedLoserIds, storageWarning }
          : undefined;

      // Step 3: Re-check remaining non-rejected submissions for (examId, winner.student_id)
      let remainingCount = 1;
      if (input.winner.student_id) {
        try {
          const checkRes = await resolved.client
            .from("submissions")
            .select("id")
            .eq("exam_id", input.examId)
            .eq("student_id", input.winner.student_id)
            .neq("status", "rejected");

          if (checkRes.error) {
            return {
              ok: false,
              error: classifyPostgrestError(
                checkRes.error,
                "read",
                checkRes.status,
              ),
              ...(partialResult ? { partialResult } : {}),
            };
          }
          remainingCount = (checkRes.data ?? []).length;
        } catch (err) {
          return {
            ok: false,
            error: classifyPostgrestError(err, "read"),
            ...(partialResult ? { partialResult } : {}),
          };
        }
      }

      if (remainingCount !== 1) {
        return {
          ok: true,
          data: {
            winner: input.winner,
            deletedLoserIds,
            storageWarning,
          },
        };
      }

      // Strip DUPLICATE_STUDENT while preserving all other pre-existing flags (BUG-017)
      const nextFlags = input.winner.flags.filter(
        (f) => f !== SHEET_FLAG_CODES.DUPLICATE_STUDENT,
      );
      const nextStatus = resolveP5SubmissionStatus(
        input.winner.status,
        nextFlags,
      );

      try {
        const updRes = await resolved.client
          .from("submissions")
          .update({
            flags: nextFlags,
            status: nextStatus,
          })
          .eq("id", input.winner.id)
          .eq("exam_id", input.examId)
          .select(SUBMISSION_FULL_SELECT_COLUMNS)
          .single();

        if (updRes.error) {
          return {
            ok: false,
            error: classifyPostgrestError(
              updRes.error,
              "db_update",
              updRes.status,
            ),
            ...(partialResult ? { partialResult } : {}),
          };
        }

        return {
          ok: true,
          data: {
            winner: updRes.data as SubmissionRow,
            deletedLoserIds,
            storageWarning,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: classifyPostgrestError(err, "db_update"),
          ...(partialResult ? { partialResult } : {}),
        };
      }
    },

    dismissRejectedSubmission: async (examId, submissionId) => {
      const delRes = await deleteSubmissionAndWarpedSheet({
        examId,
        submissionIds: [submissionId],
        requireRejectedStatus: true,
      });
      if (!delRes.ok) {
        return delRes;
      }
      return {
        ok: true,
        data: {
          deletedId: delRes.data.deletedIds[0] ?? submissionId,
          storageWarning: delRes.data.storageWarning,
        },
      };
    },
  };
}
