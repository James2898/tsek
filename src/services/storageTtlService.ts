import {
  PAUSED_DB_USER_MESSAGE,
  isPausedOrUnreachableError,
} from "@/services/authErrors";
import {
  WARPED_SHEETS_BUCKET,
  type ExamRow,
} from "@/services/database.types";
import { EXAM_SELECT_COLUMNS } from "@/services/examsService";
import { toDomainDbError, type DbErrorCode } from "@/services/postgresErrors";
import {
  POSTGREST_AUTH_CODES,
  mergePostgrestError,
  readErrorNameCrossRealm,
  readNumericStatus,
  readOwnStringProp,
} from "@/services/postgrestError";
import {
  classifyStorageError,
  isValidWarpedStoragePath,
  type StorageErrorStage,
} from "@/services/submissionsService";
import {
  SupabaseConfigError,
  getSupabaseClient,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";
import { isValidUtcTimestamp, toUtcEpochMs } from "@/services/timestamps";

export const STORAGE_QUOTA_BYTES = 1_000_000_000 as const; // Decimal 1 GB (Supabase Free conservative limit)
export const STORAGE_LIST_PAGE_SIZE = 100 as const;
export const STORAGE_REMOVE_CHUNK_SIZE = 100 as const;
export const DB_PAGE_SIZE = 500 as const;
export const PHOTO_TTL_DAYS = 30 as const;
export const PHOTO_TTL_MS = 30 * 86_400_000; // 2_592_000_000 ms

export type StorageTtlErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "NOT_FOUND"
  | "CONFIG_ERROR";

export type StorageTtlErrorStage =
  | "read"
  | "db_update"
  | StorageErrorStage;

export interface StorageTtlServiceError {
  readonly code: StorageTtlErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly stage: StorageTtlErrorStage;
}

export type StorageTtlServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: StorageTtlServiceError };

export type StorageExamStatus = "active" | "eligible_auto_purge" | "cleared";

export interface StorageUsageExamSummary {
  readonly exam: ExamRow;
  readonly photoCount: number;
  readonly knownBytes: number;
  readonly sizeUnavailableCount: number;
  readonly status: StorageExamStatus;
}

export interface StorageUsageSnapshot {
  readonly quotaBytes: typeof STORAGE_QUOTA_BYTES;
  readonly totalKnownBytes: number;
  readonly totalPhotoCount: number;
  readonly sizeUnavailableCount: number;
  readonly usedPct: number;
  readonly exams: readonly StorageUsageExamSummary[];
}

export interface ClearExamPhotosPartialResult {
  readonly examId: string;
  readonly deletedPathsCount: number;
  readonly clearedSubmissionRows: number;
  readonly failedPaths: readonly string[];
  readonly storageCleared: boolean;
  readonly photosClearedAt: string | null;
}

export type ClearExamPhotosResult =
  | {
      readonly ok: true;
      readonly data: ClearExamPhotosPartialResult & {
        readonly photosClearedAt: string;
      };
    }
  | {
      readonly ok: false;
      readonly error: StorageTtlServiceError;
      readonly partialResult: ClearExamPhotosPartialResult;
    };

export interface AutoPurgeExamFailure {
  readonly examId: string;
  readonly examTitle: string;
  readonly error: StorageTtlServiceError;
  readonly partialResult?: ClearExamPhotosPartialResult;
}

export interface AutoPurgeBatchResult {
  readonly purgedExams: readonly ClearExamPhotosPartialResult[];
  readonly failedExams: readonly AutoPurgeExamFailure[];
  readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
}

export interface StorageTtlServiceDependencies {
  readonly client?: TypedSupabaseClient;
  readonly nowMs?: () => number;
  readonly dbPageSize?: number;
}

export interface StorageTtlService {
  loadStorageUsage(): Promise<StorageTtlServiceResult<StorageUsageSnapshot>>;
  clearExamPhotos(examId: string): Promise<ClearExamPhotosResult>;
  runAutoPurgeEligibleExams(
    examIdsFilter?: readonly string[],
  ): Promise<StorageTtlServiceResult<AutoPurgeBatchResult>>;
}

/**
 * Strict UTC 30-day eligibility check (`> 30 * 86_400_000` ms since `exam.created_at`).
 * Exact 30d 00h 00m 00s is NOT eligible; 30d 00h 00m 01s IS eligible.
 */
export function isEligibleForAutoPurge(
  exam: Pick<ExamRow, "photos_cleared_at" | "created_at">,
  nowUtcMs: number,
): boolean {
  if (exam.photos_cleared_at !== null || !isValidUtcTimestamp(exam.created_at)) {
    return false;
  }
  return nowUtcMs - toUtcEpochMs(exam.created_at) > PHOTO_TTL_MS;
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1_000) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1_000_000) {
    return `${(bytes / 1_000).toFixed(1)} KB`;
  }
  if (bytes < 1_000_000_000) {
    return `${(bytes / 1_000_000).toFixed(1)} MB`;
  }
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}

function makeConfigError(
  rawError: unknown,
  stage: StorageTtlErrorStage,
): StorageTtlServiceError {
  return {
    code: "CONFIG_ERROR",
    sqlState: null,
    httpStatus: null,
    userMessage:
      "Supabase is not configured. Check your environment variables.",
    retryable: false,
    constraint: null,
    rawError,
    stage,
  };
}

function classifyDbError(
  rawError: unknown,
  stage: StorageTtlErrorStage,
  httpStatus?: number,
): StorageTtlServiceError {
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

  const status = record ? readNumericStatus(record) : (httpStatus ?? null);
  const rawCode = record ? readOwnStringProp(record, "code") : null;

  if (
    status === 401 ||
    (rawCode !== null && POSTGREST_AUTH_CODES.has(rawCode))
  ) {
    return {
      code: "AUTH_REQUIRED",
      sqlState: rawCode,
      httpStatus: 401,
      userMessage:
        "Your session has expired. Sign in again to manage storage.",
      retryable: false,
      constraint: null,
      rawError: merged,
      stage,
    };
  }

  if (status === 403 || rawCode === "42501") {
    return {
      code: "RLS_DENIED",
      sqlState: rawCode === "42501" ? "42501" : null,
      httpStatus: 403,
      userMessage: "You do not have permission to access or clear exam photos.",
      retryable: false,
      constraint: null,
      rawError: merged,
      stage,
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
    };
  }

  const domain = toDomainDbError(merged);
  return {
    code: domain.code,
    sqlState: domain.sqlState,
    httpStatus: domain.httpStatus ?? status,
    userMessage: domain.userMessage,
    retryable: domain.retryable,
    constraint: domain.constraint,
    rawError: merged,
    stage,
  };
}

function mapStorageErrToTtl(
  rawError: unknown,
  stage: StorageErrorStage,
): StorageTtlServiceError {
  const classified = classifyStorageError(rawError, stage);
  const code: StorageTtlErrorCode =
    classified.code === "PAYLOAD_TOO_LARGE" ||
    classified.code === "UNSUPPORTED_MEDIA_TYPE" ||
    classified.code === "VALIDATION_ERROR"
      ? "UNKNOWN_DB_ERROR"
      : classified.code;

  return {
    code,
    sqlState: classified.sqlState,
    httpStatus: classified.httpStatus,
    userMessage: classified.userMessage,
    retryable: classified.retryable,
    constraint: classified.constraint,
    rawError: classified.rawError,
    stage,
  };
}

interface WarpedPathRow {
  readonly id: string;
  readonly exam_id: string;
  readonly warped_image_path: string | null;
}

interface ListedExamStorageInfo {
  readonly paths: readonly string[];
  readonly knownBytes: number;
  readonly sizeUnavailableCount: number;
}

export function createStorageTtlService(
  deps: StorageTtlServiceDependencies = {},
): StorageTtlService {
  const nowMs = deps.nowMs ?? (() => Date.now());
  const dbPageSize = Math.max(1, Math.min(1000, deps.dbPageSize ?? DB_PAGE_SIZE));

  const resolveClient = (
    stage: StorageTtlErrorStage,
  ):
    | { readonly ok: true; readonly client: TypedSupabaseClient }
    | { readonly ok: false; readonly error: StorageTtlServiceError } => {
    if (deps.client) {
      return { ok: true, client: deps.client };
    }
    try {
      return { ok: true, client: getSupabaseClient() };
    } catch (err) {
      return { ok: false, error: classifyDbError(err, stage) };
    }
  };

  const listAllExamsPaginated = async (
    client: TypedSupabaseClient,
  ): Promise<StorageTtlServiceResult<readonly ExamRow[]>> => {
    const all: ExamRow[] = [];
    let offset = 0;

    while (true) {
      try {
        const res = await client
          .from("exams")
          .select(EXAM_SELECT_COLUMNS)
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(offset, offset + dbPageSize - 1);

        if (res.error) {
          return {
            ok: false,
            error: classifyDbError(res.error, "read", res.status),
          };
        }

        const page = (res.data ?? []) as ExamRow[];
        all.push(...page);
        if (page.length < dbPageSize) {
          break;
        }
        offset += dbPageSize;
      } catch (err) {
        return { ok: false, error: classifyDbError(err, "read") };
      }
    }

    return { ok: true, data: all };
  };

  const listWarpedSubmissionsPaginated = async (
    client: TypedSupabaseClient,
    examId?: string,
  ): Promise<StorageTtlServiceResult<readonly WarpedPathRow[]>> => {
    const all: WarpedPathRow[] = [];
    let offset = 0;

    while (true) {
      try {
        let query = client
          .from("submissions")
          .select("id, exam_id, warped_image_path");
        if (examId !== undefined) {
          query = query.eq("exam_id", examId);
        }
        const ordered =
          examId !== undefined
            ? query
                .not("warped_image_path", "is", null)
                .order("id", { ascending: true })
            : query
                .not("warped_image_path", "is", null)
                .order("exam_id", { ascending: true })
                .order("id", { ascending: true });

        const res = await ordered.range(offset, offset + dbPageSize - 1);

        if (res.error) {
          return {
            ok: false,
            error: classifyDbError(res.error, "read", res.status),
          };
        }

        const page = (res.data ?? []) as WarpedPathRow[];
        all.push(...page);
        if (page.length < dbPageSize) {
          break;
        }
        offset += dbPageSize;
      } catch (err) {
        return { ok: false, error: classifyDbError(err, "read") };
      }
    }

    return { ok: true, data: all };
  };

  const listExamStorageObjectsPaginated = async (
    client: TypedSupabaseClient,
    examId: string,
  ): Promise<StorageTtlServiceResult<ListedExamStorageInfo>> => {
    const paths: string[] = [];
    let knownBytes = 0;
    let sizeUnavailableCount = 0;
    let offset = 0;

    while (true) {
      try {
        const res = await client.storage
          .from(WARPED_SHEETS_BUCKET)
          .list(examId, {
            limit: STORAGE_LIST_PAGE_SIZE,
            offset,
            sortBy: { column: "name", order: "asc" },
          });

        if (res.error) {
          const mapped = mapStorageErrToTtl(res.error, "storage_list");
          // Treat 404 on storage.list as empty folder
          if (mapped.code === "NOT_FOUND") {
            break;
          }
          return { ok: false, error: mapped };
        }

        const entries = res.data ?? [];
        for (const entry of entries) {
          // Skip folder placeholders (id === null)
          if (entry.id === null || typeof entry.name !== "string") {
            continue;
          }
          const fullPath = `${examId}/${entry.name}`;
          if (!isValidWarpedStoragePath(fullPath)) {
            continue;
          }
          paths.push(fullPath);

          const meta = entry.metadata;
          if (
            meta !== null &&
            typeof meta === "object" &&
            Object.hasOwn(meta, "size") &&
            typeof (meta as Record<string, unknown>).size === "number" &&
            Number.isFinite((meta as Record<string, unknown>).size) &&
            ((meta as Record<string, unknown>).size as number) >= 0
          ) {
            knownBytes += (meta as Record<string, unknown>).size as number;
          } else {
            sizeUnavailableCount += 1;
          }
        }

        if (entries.length < STORAGE_LIST_PAGE_SIZE) {
          break;
        }
        offset += STORAGE_LIST_PAGE_SIZE;
      } catch (err) {
        const mapped = mapStorageErrToTtl(err, "storage_list");
        if (mapped.code === "NOT_FOUND") {
          break;
        }
        return { ok: false, error: mapped };
      }
    }

    return {
      ok: true,
      data: {
        paths,
        knownBytes,
        sizeUnavailableCount,
      },
    };
  };

  const clearExamPhotosInternal = async (
    client: TypedSupabaseClient,
    examId: string,
  ): Promise<ClearExamPhotosResult> => {
    const emptyPartial: ClearExamPhotosPartialResult = {
      examId,
      deletedPathsCount: 0,
      clearedSubmissionRows: 0,
      failedPaths: [],
      storageCleared: false,
      photosClearedAt: null,
    };

    // Step 1: Collect DB warped_image_path rows + Storage objects under examId prefix
    const dbPathsRes = await listWarpedSubmissionsPaginated(client, examId);
    if (!dbPathsRes.ok) {
      return {
        ok: false,
        error: dbPathsRes.error,
        partialResult: emptyPartial,
      };
    }

    const storageListRes = await listExamStorageObjectsPaginated(client, examId);
    if (!storageListRes.ok) {
      return {
        ok: false,
        error: storageListRes.error,
        partialResult: emptyPartial,
      };
    }

    const expectedPrefix = `${examId}/`;
    const uniquePathSet = new Set<string>();
    for (const row of dbPathsRes.data) {
      if (row.warped_image_path) {
        const trimmed = row.warped_image_path.trim();
        if (
          isValidWarpedStoragePath(trimmed) &&
          trimmed.startsWith(expectedPrefix)
        ) {
          uniquePathSet.add(trimmed);
        }
      }
    }
    for (const p of storageListRes.data.paths) {
      if (isValidWarpedStoragePath(p) && p.startsWith(expectedPrefix)) {
        uniquePathSet.add(p);
      }
    }

    const allPaths = Array.from(uniquePathSet);
    let deletedPathsCount = 0;

    // Step 2: Delete Storage objects in chunks <= 100 BEFORE any DB update (BUG-022)
    for (let i = 0; i < allPaths.length; i += STORAGE_REMOVE_CHUNK_SIZE) {
      const chunk = allPaths.slice(i, i + STORAGE_REMOVE_CHUNK_SIZE);
      if (chunk.length === 0) {
        continue;
      }

      try {
        const rmRes = await client.storage
          .from(WARPED_SHEETS_BUCKET)
          .remove(chunk);

        if (rmRes.error) {
          const mapped = mapStorageErrToTtl(rmRes.error, "storage_remove");
          if (mapped.code === "NOT_FOUND") {
            // Idempotent: already absent
            deletedPathsCount += chunk.length;
            continue;
          }
          // Halt immediately — append current chunk + all unattempted trailing paths
          const failedPaths = allPaths.slice(i);
          return {
            ok: false,
            error: mapped,
            partialResult: {
              examId,
              deletedPathsCount,
              clearedSubmissionRows: 0,
              failedPaths,
              storageCleared: false,
              photosClearedAt: null,
            },
          };
        }

        deletedPathsCount += chunk.length;
      } catch (err) {
        const mapped = mapStorageErrToTtl(err, "storage_remove");
        if (mapped.code === "NOT_FOUND") {
          deletedPathsCount += chunk.length;
          continue;
        }
        const failedPaths = allPaths.slice(i);
        return {
          ok: false,
          error: mapped,
          partialResult: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows: 0,
            failedPaths,
            storageCleared: false,
            photosClearedAt: null,
          },
        };
      }
    }

    // Step 3: ONLY after Storage deletion succeeds with 0 failed paths, clear submissions.warped_image_path
    let clearedSubmissionRows = 0;
    try {
      const subUpdRes = await client
        .from("submissions")
        .update({ warped_image_path: null }, { count: "exact" })
        .eq("exam_id", examId)
        .not("warped_image_path", "is", null)
        .select("id");

      if (subUpdRes.error) {
        return {
          ok: false,
          error: classifyDbError(
            subUpdRes.error,
            "db_update",
            subUpdRes.status,
          ),
          partialResult: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows: 0,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: null,
          },
        };
      }

      clearedSubmissionRows =
        typeof subUpdRes.count === "number"
          ? subUpdRes.count
          : (subUpdRes.data?.length ?? 0);
    } catch (err) {
      return {
        ok: false,
        error: classifyDbError(err, "db_update"),
        partialResult: {
          examId,
          deletedPathsCount,
          clearedSubmissionRows: 0,
          failedPaths: [],
          storageCleared: true,
          photosClearedAt: null,
        },
      };
    }

    // Step 4: Stamp exams.photos_cleared_at (idempotent concurrency guard)
    const nowUtcIso = new Date(nowMs()).toISOString();
    try {
      const examUpdRes = await client
        .from("exams")
        .update({ photos_cleared_at: nowUtcIso })
        .eq("id", examId)
        .is("photos_cleared_at", null)
        .select(EXAM_SELECT_COLUMNS)
        .maybeSingle();

      if (examUpdRes.error) {
        return {
          ok: false,
          error: classifyDbError(
            examUpdRes.error,
            "db_update",
            examUpdRes.status,
          ),
          partialResult: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: null,
          },
        };
      }

      if (examUpdRes.data) {
        const stamped =
          (examUpdRes.data as ExamRow).photos_cleared_at ?? nowUtcIso;
        return {
          ok: true,
          data: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: stamped,
          },
        };
      }

      // Fallback idempotent read in case another tab/run stamped photos_cleared_at first
      const fallbackRes = await client
        .from("exams")
        .select(EXAM_SELECT_COLUMNS)
        .eq("id", examId)
        .maybeSingle();

      if (fallbackRes.error) {
        return {
          ok: false,
          error: classifyDbError(
            fallbackRes.error,
            "read",
            fallbackRes.status,
          ),
          partialResult: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: null,
          },
        };
      }

      const existing = fallbackRes.data as ExamRow | null;
      if (!existing) {
        return {
          ok: false,
          error: {
            code: "NOT_FOUND",
            sqlState: null,
            httpStatus: 404,
            userMessage: "Exam no longer exists.",
            retryable: false,
            constraint: null,
            rawError: null,
            stage: "db_update",
          },
          partialResult: {
            examId,
            deletedPathsCount,
            clearedSubmissionRows,
            failedPaths: [],
            storageCleared: true,
            photosClearedAt: null,
          },
        };
      }

      return {
        ok: true,
        data: {
          examId,
          deletedPathsCount,
          clearedSubmissionRows,
          failedPaths: [],
          storageCleared: true,
          photosClearedAt: existing.photos_cleared_at ?? nowUtcIso,
        },
      };
    } catch (err) {
      return {
        ok: false,
        error: classifyDbError(err, "db_update"),
        partialResult: {
          examId,
          deletedPathsCount,
          clearedSubmissionRows,
          failedPaths: [],
          storageCleared: true,
          photosClearedAt: null,
        },
      };
    }
  };

  return {
    loadStorageUsage: async () => {
      const resolved = resolveClient("read");
      if (!resolved.ok) {
        return resolved;
      }

      const examsRes = await listAllExamsPaginated(resolved.client);
      if (!examsRes.ok) {
        return examsRes;
      }

      const subsRes = await listWarpedSubmissionsPaginated(resolved.client);
      if (!subsRes.ok) {
        return subsRes;
      }

      const dbPathsByExam = new Map<string, Set<string>>();
      for (const row of subsRes.data) {
        if (!row.warped_image_path) continue;
        let bucket = dbPathsByExam.get(row.exam_id);
        if (!bucket) {
          bucket = new Set<string>();
          dbPathsByExam.set(row.exam_id, bucket);
        }
        bucket.add(row.warped_image_path);
      }

      const currentNowMs = nowMs();
      const examSummaries: StorageUsageExamSummary[] = [];
      let totalKnownBytes = 0;
      let totalPhotoCount = 0;
      let totalSizeUnavailableCount = 0;

      for (const exam of examsRes.data) {
        const listedRes = await listExamStorageObjectsPaginated(
          resolved.client,
          exam.id,
        );
        if (!listedRes.ok) {
          return listedRes;
        }

        const unionPaths = new Set<string>(listedRes.data.paths);
        const dbSet = dbPathsByExam.get(exam.id);
        if (dbSet) {
          for (const p of dbSet) {
            unionPaths.add(p);
          }
        }

        const photoCount = unionPaths.size;
        const knownBytes = listedRes.data.knownBytes;
        const sizeUnavailableCount = listedRes.data.sizeUnavailableCount;

        const status: StorageExamStatus =
          exam.photos_cleared_at !== null
            ? "cleared"
            : isEligibleForAutoPurge(exam, currentNowMs)
              ? "eligible_auto_purge"
              : "active";

        totalKnownBytes += knownBytes;
        totalPhotoCount += photoCount;
        totalSizeUnavailableCount += sizeUnavailableCount;

        examSummaries.push({
          exam,
          photoCount,
          knownBytes,
          sizeUnavailableCount,
          status,
        });
      }

      const usedPct = Math.min(
        100,
        Math.max(0, (totalKnownBytes / STORAGE_QUOTA_BYTES) * 100),
      );

      return {
        ok: true,
        data: {
          quotaBytes: STORAGE_QUOTA_BYTES,
          totalKnownBytes,
          totalPhotoCount,
          sizeUnavailableCount: totalSizeUnavailableCount,
          usedPct,
          exams: examSummaries,
        },
      };
    },

    clearExamPhotos: async (examId) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) {
        return {
          ok: false,
          error: resolved.error,
          partialResult: {
            examId,
            deletedPathsCount: 0,
            clearedSubmissionRows: 0,
            failedPaths: [],
            storageCleared: false,
            photosClearedAt: null,
          },
        };
      }
      return clearExamPhotosInternal(resolved.client, examId);
    },

    runAutoPurgeEligibleExams: async (examIdsFilter) => {
      const resolved = resolveClient("read");
      if (!resolved.ok) {
        return resolved;
      }

      const examsRes = await listAllExamsPaginated(resolved.client);
      if (!examsRes.ok) {
        return examsRes;
      }

      const filterSet = examIdsFilter ? new Set(examIdsFilter) : null;
      const currentNowMs = nowMs();
      const eligible = examsRes.data.filter(
        (exam) =>
          isEligibleForAutoPurge(exam, currentNowMs) &&
          (filterSet === null || filterSet.has(exam.id)),
      );

      const purgedExams: ClearExamPhotosPartialResult[] = [];
      const failedExams: AutoPurgeExamFailure[] = [];
      let abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null = null;

      for (let i = 0; i < eligible.length; i += 1) {
        const exam = eligible[i]!;
        const res = await clearExamPhotosInternal(resolved.client, exam.id);

        if (res.ok) {
          purgedExams.push(res.data);
          continue;
        }

        failedExams.push({
          examId: exam.id,
          examTitle: exam.title,
          error: res.error,
          partialResult: res.partialResult,
        });

        if (
          res.error.code === "AUTH_REQUIRED" ||
          res.error.code === "PAUSED_OR_UNREACHABLE"
        ) {
          abortedReason = res.error.code;
          // Append all unattempted trailing eligible exams so retry covers them
          for (let j = i + 1; j < eligible.length; j += 1) {
            const trailing = eligible[j]!;
            failedExams.push({
              examId: trailing.id,
              examTitle: trailing.title,
              error: res.error,
            });
          }
          break;
        }
      }

      return {
        ok: true,
        data: {
          purgedExams,
          failedExams,
          abortedReason,
        },
      };
    },
  };
}
