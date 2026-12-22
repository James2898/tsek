import type { RosterCsvError, RosterDryRunDiff } from "@/domain/rosterCsv";
import {
  PAUSED_DB_USER_MESSAGE,
  isPausedOrUnreachableError,
} from "@/services/authErrors";
import type {
  StudentInsert,
  StudentRow,
  StudentUpdate,
} from "@/services/database.types";
import { toDomainDbError, type DbErrorCode } from "@/services/postgresErrors";
import {
  validateStudentInput,
  type ValidationIssue,
} from "@/services/schemaValidators";
import {
  getSupabaseClient,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";

export const STUDENT_SELECT_COLUMNS =
  "id, name, section, qr_value, created_at, updated_at" as const;

export type StudentsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR";

export interface StudentsServiceError {
  readonly code: StudentsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly issues?: readonly ValidationIssue[];
}

export type StudentsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: StudentsServiceError };

export interface StudentImportEntryFailure {
  readonly operation: "insert" | "update";
  readonly lineNumber: number;
  readonly studentId?: StudentRow["id"];
  readonly qrValue: string;
  readonly error: StudentsServiceError;
}

export type StudentImportBatchStatus =
  | "success"
  | "partial_failure"
  | "failed"
  | "blocked";

export interface StudentImportBatchResult {
  readonly status: StudentImportBatchStatus;
  readonly inserted: readonly StudentRow[];
  readonly updated: readonly StudentRow[];
  readonly failed: readonly StudentImportEntryFailure[];
  readonly notAttemptedCount: number;
  readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  readonly error: StudentsServiceError | null;
}

export type StudentImportDiffInput = Pick<
  RosterDryRunDiff,
  "toInsert" | "toUpdate"
> & {
  readonly errors?: readonly RosterCsvError[];
};

export interface StudentsServiceDependencies {
  readonly client?: TypedSupabaseClient;
}

export interface StudentsService {
  listStudents(): Promise<StudentsServiceResult<readonly StudentRow[]>>;
  createStudent(
    input: StudentInsert,
  ): Promise<StudentsServiceResult<StudentRow>>;
  applyRosterDiff(
    diff: StudentImportDiffInput,
  ): Promise<StudentImportBatchResult>;
}

const POSTGREST_AUTH_CODES: ReadonlySet<string> = new Set([
  "PGRST301",
  "PGRST302",
  "PGRST303",
]);

const CHECK_CONSTRAINT_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["students_name_not_blank", "Student name must not be blank."],
  ["students_section_not_blank", "Section must not be blank."],
  ["students_qr_value_not_blank", "QR value must not be blank."],
]);

function readOwnStringProp(
  record: Record<string, unknown>,
  key: string,
): string | null {
  if (!Object.hasOwn(record, key)) {
    return null;
  }
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function readErrorNameCrossRealm(error: unknown): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as Record<string, unknown>;
  if (typeof record.name === "string") {
    return record.name;
  }
  return null;
}

function readNumericStatus(record: Record<string, unknown>): number | null {
  const raw = Object.hasOwn(record, "status") ? record.status : undefined;
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

function mergePostgrestError(error: unknown, status?: number): unknown {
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

function classifyStudentsError(
  rawError: unknown,
  outerStatus?: number,
): StudentsServiceError {
  const rawName = readErrorNameCrossRealm(rawError);
  if (rawName === "SupabaseConfigError") {
    return {
      code: "CONFIG_ERROR",
      sqlState: null,
      httpStatus: null,
      userMessage: "Supabase is not configured for this environment.",
      retryable: false,
      constraint: null,
      rawError,
    };
  }

  const mergedError = mergePostgrestError(rawError, outerStatus);
  const record =
    typeof mergedError === "object" && mergedError !== null
      ? (mergedError as Record<string, unknown>)
      : null;
  const rawCode = record ? readOwnStringProp(record, "code") : null;
  const mergedStatus = record ? readNumericStatus(record) : null;

  if (
    (rawCode !== null && POSTGREST_AUTH_CODES.has(rawCode)) ||
    mergedStatus === 401
  ) {
    return {
      code: "AUTH_REQUIRED",
      sqlState: null,
      httpStatus: 401,
      userMessage:
        "Your session has expired. Please sign in again to continue.",
      retryable: false,
      constraint: null,
      rawError: mergedError,
    };
  }

  if (
    isPausedOrUnreachableError(rawError) ||
    isPausedOrUnreachableError(mergedError)
  ) {
    return {
      code: "PAUSED_OR_UNREACHABLE",
      sqlState: null,
      httpStatus: mergedStatus,
      userMessage: PAUSED_DB_USER_MESSAGE,
      retryable: true,
      constraint: null,
      rawError: mergedError,
    };
  }

  const domainErr = toDomainDbError(mergedError);

  if (domainErr.code === "RLS_DENIED") {
    return {
      code: "RLS_DENIED",
      sqlState: domainErr.sqlState,
      httpStatus: domainErr.httpStatus ?? 403,
      userMessage: "You do not have permission to perform this action.",
      retryable: false,
      constraint: domainErr.constraint,
      rawError: mergedError,
    };
  }

  if (domainErr.code === "UNIQUE_VIOLATION") {
    return {
      code: "UNIQUE_VIOLATION",
      sqlState: domainErr.sqlState,
      httpStatus: domainErr.httpStatus ?? 409,
      userMessage:
        domainErr.constraint === "uq_students_qr_value"
          ? "A student with this QR value already exists."
          : domainErr.userMessage,
      retryable: false,
      constraint: domainErr.constraint,
      rawError: mergedError,
    };
  }

  if (domainErr.code === "CHECK_VIOLATION") {
    const specificMessage =
      domainErr.constraint !== null
        ? CHECK_CONSTRAINT_MESSAGES.get(domainErr.constraint)
        : undefined;
    return {
      code: "CHECK_VIOLATION",
      sqlState: domainErr.sqlState,
      httpStatus: domainErr.httpStatus ?? 400,
      userMessage: specificMessage ?? domainErr.userMessage,
      retryable: false,
      constraint: domainErr.constraint,
      rawError: mergedError,
    };
  }

  if (rawCode === "PGRST116") {
    return {
      code: "NOT_FOUND",
      sqlState: null,
      httpStatus: mergedStatus ?? 406,
      userMessage:
        "Student record was not found. Refresh the roster and try again.",
      retryable: false,
      constraint: null,
      rawError: mergedError,
    };
  }

  return {
    code: "UNKNOWN_DB_ERROR",
    sqlState: domainErr.sqlState,
    httpStatus: domainErr.httpStatus ?? mergedStatus,
    userMessage: "An unexpected database error occurred. Please try again.",
    retryable: true,
    constraint: domainErr.constraint,
    rawError: mergedError,
  };
}

function makeValidationError(
  issues: readonly ValidationIssue[],
  fallbackMessage = "Please check the student fields and try again.",
): StudentsServiceError {
  return {
    code: "VALIDATION_ERROR",
    sqlState: null,
    httpStatus: null,
    userMessage: issues[0]?.message ?? fallbackMessage,
    retryable: false,
    constraint: null,
    rawError: null,
    issues,
  };
}

function validateStudentUpdatePayload(
  studentId: unknown,
  update: unknown,
):
  | { readonly ok: true; readonly studentId: string; readonly payload: StudentUpdate }
  | { readonly ok: false; readonly error: StudentsServiceError } {
  const issues: ValidationIssue[] = [];

  if (typeof studentId !== "string" || studentId.trim().length === 0) {
    issues.push({
      field: "id",
      code: "REQUIRED",
      message: "Student ID is required for update.",
    });
  }

  if (typeof update !== "object" || update === null || Array.isArray(update)) {
    issues.push({
      field: "root",
      code: "INVALID_TYPE",
      message: "Student update payload must be an object.",
    });
    return { ok: false, error: makeValidationError(issues) };
  }

  const record = update as Record<string, unknown>;
  const payload: { name?: string; section?: string; qr_value?: string } = {};
  const allowedFields = ["name", "section", "qr_value"] as const;

  for (const field of allowedFields) {
    if (!Object.hasOwn(record, field)) {
      continue;
    }
    const raw = record[field];
    if (raw === undefined) {
      continue;
    }
    if (typeof raw !== "string") {
      issues.push({
        field,
        code: "INVALID_TYPE",
        message: `${field} must be a string.`,
      });
      continue;
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      issues.push({
        field,
        code: "BLANK",
        message: `${field} must not be blank.`,
      });
      continue;
    }
    payload[field] = trimmed;
  }

  if (
    issues.length === 0 &&
    payload.name === undefined &&
    payload.section === undefined &&
    payload.qr_value === undefined
  ) {
    issues.push({
      field: "root",
      code: "REQUIRED",
      message: "At least one student field must be provided for update.",
    });
  }

  if (issues.length > 0 || typeof studentId !== "string") {
    return { ok: false, error: makeValidationError(issues) };
  }

  return { ok: true, studentId: studentId.trim(), payload };
}

export function createStudentsService(
  deps?: StudentsServiceDependencies,
): StudentsService {
  const resolveClient = ():
    | { readonly ok: true; readonly client: TypedSupabaseClient }
    | { readonly ok: false; readonly error: StudentsServiceError } => {
    try {
      const client = deps?.client ?? getSupabaseClient();
      return { ok: true, client };
    } catch (error) {
      return { ok: false, error: classifyStudentsError(error) };
    }
  };

  return {
    async listStudents(): Promise<StudentsServiceResult<readonly StudentRow[]>> {
      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const { data, error, status } = await resolved.client
          .from("students")
          .select(STUDENT_SELECT_COLUMNS)
          .order("section", { ascending: true })
          .order("name", { ascending: true });

        if (error) {
          return { ok: false, error: classifyStudentsError(error, status) };
        }

        return { ok: true, data: data ?? [] };
      } catch (error) {
        return { ok: false, error: classifyStudentsError(error) };
      }
    },

    async createStudent(
      input: StudentInsert,
    ): Promise<StudentsServiceResult<StudentRow>> {
      const validation = validateStudentInput(input);
      if (!validation.ok) {
        return { ok: false, error: makeValidationError(validation.issues) };
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const { data, error, status } = await resolved.client
          .from("students")
          .insert(validation.value)
          .select(STUDENT_SELECT_COLUMNS)
          .single();

        if (error) {
          return { ok: false, error: classifyStudentsError(error, status) };
        }

        if (!data) {
          return {
            ok: false,
            error: classifyStudentsError(
              { message: "No student row returned after insert." },
              status,
            ),
          };
        }

        return { ok: true, data };
      } catch (error) {
        return { ok: false, error: classifyStudentsError(error) };
      }
    },

    async applyRosterDiff(
      diff: StudentImportDiffInput,
    ): Promise<StudentImportBatchResult> {
      const totalPlanned = diff.toUpdate.length + diff.toInsert.length;

      if (Array.isArray(diff.errors) && diff.errors.length > 0) {
        return {
          status: "blocked",
          inserted: [],
          updated: [],
          failed: [],
          notAttemptedCount: totalPlanned,
          abortedReason: null,
          error: {
            code: "VALIDATION_ERROR",
            sqlState: null,
            httpStatus: null,
            userMessage:
              "Fix all CSV validation and duplicate QR errors before importing.",
            retryable: false,
            constraint: null,
            rawError: null,
          },
        };
      }

      if (totalPlanned === 0) {
        return {
          status: "success",
          inserted: [],
          updated: [],
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return {
          status: "failed",
          inserted: [],
          updated: [],
          failed: [],
          notAttemptedCount: totalPlanned,
          abortedReason: null,
          error: resolved.error,
        };
      }

      const inserted: StudentRow[] = [];
      const updated: StudentRow[] = [];
      const failed: StudentImportEntryFailure[] = [];
      let attemptedCount = 0;
      let abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null = null;
      let abortedError: StudentsServiceError | null = null;

      // Sequential updates first (strictly by entry.studentId), then inserts. Never DELETE.
      for (const entry of diff.toUpdate) {
        attemptedCount += 1;
        const validated = validateStudentUpdatePayload(
          entry.studentId,
          entry.update,
        );
        if (!validated.ok) {
          failed.push({
            operation: "update",
            lineNumber: entry.lineNumber,
            studentId: entry.studentId,
            qrValue: entry.qr_value,
            error: validated.error,
          });
          continue;
        }

        try {
          const { data, error, status } = await resolved.client
            .from("students")
            .update(validated.payload)
            .eq("id", validated.studentId)
            .select(STUDENT_SELECT_COLUMNS)
            .single();

          if (error || !data) {
            const classified = classifyStudentsError(
              error ?? { message: "No student row returned after update." },
              status,
            );
            failed.push({
              operation: "update",
              lineNumber: entry.lineNumber,
              studentId: entry.studentId,
              qrValue: entry.qr_value,
              error: classified,
            });
            if (
              classified.code === "AUTH_REQUIRED" ||
              classified.code === "PAUSED_OR_UNREACHABLE"
            ) {
              abortedReason = classified.code;
              abortedError = classified;
              break;
            }
            continue;
          }

          updated.push(data);
        } catch (error) {
          const classified = classifyStudentsError(error);
          failed.push({
            operation: "update",
            lineNumber: entry.lineNumber,
            studentId: entry.studentId,
            qrValue: entry.qr_value,
            error: classified,
          });
          if (
            classified.code === "AUTH_REQUIRED" ||
            classified.code === "PAUSED_OR_UNREACHABLE"
          ) {
            abortedReason = classified.code;
            abortedError = classified;
            break;
          }
        }
      }

      if (abortedReason === null) {
        for (const entry of diff.toInsert) {
          attemptedCount += 1;
          const validation = validateStudentInput(entry.student);
          if (!validation.ok) {
            failed.push({
              operation: "insert",
              lineNumber: entry.lineNumber,
              qrValue: entry.student.qr_value,
              error: makeValidationError(validation.issues),
            });
            continue;
          }

          try {
            const { data, error, status } = await resolved.client
              .from("students")
              .insert(validation.value)
              .select(STUDENT_SELECT_COLUMNS)
              .single();

            if (error || !data) {
              const classified = classifyStudentsError(
                error ?? { message: "No student row returned after insert." },
                status,
              );
              failed.push({
                operation: "insert",
                lineNumber: entry.lineNumber,
                qrValue: validation.value.qr_value,
                error: classified,
              });
              if (
                classified.code === "AUTH_REQUIRED" ||
                classified.code === "PAUSED_OR_UNREACHABLE"
              ) {
                abortedReason = classified.code;
                abortedError = classified;
                break;
              }
              continue;
            }

            inserted.push(data);
          } catch (error) {
            const classified = classifyStudentsError(error);
            failed.push({
              operation: "insert",
              lineNumber: entry.lineNumber,
              qrValue: validation.value.qr_value,
              error: classified,
            });
            if (
              classified.code === "AUTH_REQUIRED" ||
              classified.code === "PAUSED_OR_UNREACHABLE"
            ) {
              abortedReason = classified.code;
              abortedError = classified;
              break;
            }
          }
        }
      }

      const notAttemptedCount = Math.max(0, totalPlanned - attemptedCount);

      if (
        failed.length === 0 &&
        notAttemptedCount === 0 &&
        abortedReason === null
      ) {
        return {
          status: "success",
          inserted,
          updated,
          failed,
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      }

      const summaryError = abortedError ?? failed[0]?.error ?? null;
      const status: StudentImportBatchStatus =
        inserted.length > 0 || updated.length > 0
          ? "partial_failure"
          : "failed";

      return {
        status,
        inserted,
        updated,
        failed,
        notAttemptedCount,
        abortedReason,
        error: summaryError,
      };
    },
  };
}
