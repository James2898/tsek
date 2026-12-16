export type DbErrorCode =
  | "UNIQUE_VIOLATION"
  | "FOREIGN_KEY_VIOLATION"
  | "CHECK_VIOLATION"
  | "RLS_DENIED"
  | "AUTH_REQUIRED"
  | "STORAGE_FORBIDDEN"
  | "UNKNOWN_DB_ERROR";

export interface DomainDbError {
  readonly code: DbErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
}

interface SqlStateMapping {
  readonly code: DbErrorCode;
  readonly httpStatus: number;
  readonly userMessage: string;
  readonly retryable: boolean;
}

const SQLSTATE_MAP: ReadonlyMap<string, SqlStateMapping> = new Map<string, SqlStateMapping>([
  [
    "23505",
    {
      code: "UNIQUE_VIOLATION",
      httpStatus: 409,
      userMessage: "A record with that unique value already exists.",
      retryable: false,
    },
  ],
  [
    "23503",
    {
      code: "FOREIGN_KEY_VIOLATION",
      httpStatus: 409,
      userMessage: "This record cannot be modified or deleted because related records reference it.",
      retryable: false,
    },
  ],
  [
    "23514",
    {
      code: "CHECK_VIOLATION",
      httpStatus: 400,
      userMessage: "One or more fields fall outside the allowed values.",
      retryable: false,
    },
  ],
  [
    "42501",
    {
      code: "RLS_DENIED",
      httpStatus: 403,
      userMessage: "You do not have permission to perform this action.",
      retryable: false,
    },
  ],
]);

const POSTGREST_AUTH_CODES: ReadonlySet<string> = new Set([
  "PGRST301",
  "PGRST302",
  "PGRST303",
]);

const KNOWN_CONSTRAINTS: ReadonlySet<string> = new Set([
  "students_name_not_blank",
  "students_section_not_blank",
  "students_qr_value_not_blank",
  "uq_students_qr_value",
  "exams_title_not_blank",
  "exams_layout_valid",
  "exams_item_count_range",
  "fk_answer_keys_exam",
  "uq_answer_keys_exam_set",
  "answer_keys_set_valid",
  "answer_keys_answers_valid",
  "fk_submissions_exam",
  "fk_submissions_student",
  "submissions_set_valid",
  "submissions_answers_len_60",
  "submissions_score_raw_range",
  "submissions_score_pct_range",
  "submissions_status_valid",
  "submissions_warped_image_path_not_blank",
]);

const SAFE_CONSTRAINT_REGEX = /^[a-z0-9_]+$/;

function getOwnProp(obj: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function readStringProp(obj: Record<string, unknown>, key: string): string | null {
  const val = getOwnProp(obj, key);
  return typeof val === "string" ? val : null;
}

function parseNumericStatus(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw)) {
    return Number(raw);
  }
  return null;
}

function readStatusCode(obj: Record<string, unknown>): number | null {
  return parseNumericStatus(getOwnProp(obj, "status")) ?? parseNumericStatus(getOwnProp(obj, "statusCode"));
}

function extractSafeConstraint(obj: Record<string, unknown>): string | null {
  const direct = readStringProp(obj, "constraint");
  if (direct && SAFE_CONSTRAINT_REGEX.test(direct) && KNOWN_CONSTRAINTS.has(direct)) {
    return direct;
  }

  const message = readStringProp(obj, "message");
  if (!message) {
    return null;
  }

  const quotedMatches = message.matchAll(/"([a-z0-9_]+)"/g);
  for (const match of quotedMatches) {
    const candidate = match[1];
    if (candidate && KNOWN_CONSTRAINTS.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

function isStorageError(obj: Record<string, unknown>): boolean {
  const name = readStringProp(obj, "name");
  return name === "StorageApiError" || name === "StorageError";
}

export function toDomainDbError(error: unknown): DomainDbError {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const rawCode = readStringProp(record, "code");
    const status = readStatusCode(record);
    const message = readStringProp(record, "message") ?? "";
    const constraint = extractSafeConstraint(record);

    if (rawCode !== null) {
      const sqlMapped = SQLSTATE_MAP.get(rawCode);
      if (sqlMapped) {
        return {
          code: sqlMapped.code,
          sqlState: rawCode,
          httpStatus: sqlMapped.httpStatus,
          userMessage: sqlMapped.userMessage,
          retryable: sqlMapped.retryable,
          constraint,
        };
      }

      if (POSTGREST_AUTH_CODES.has(rawCode)) {
        return {
          code: "AUTH_REQUIRED",
          sqlState: null,
          httpStatus: 401,
          userMessage: "Your session has expired or is not authenticated. Please sign in again.",
          retryable: false,
          constraint: null,
        };
      }
    }

    if (isStorageError(record)) {
      // StorageApiError sets numeric `status` (often 400) alongside string `statusCode` ("401"/"403").
      const innerStatusCode = parseNumericStatus(getOwnProp(record, "statusCode"));

      if (status === 401 || innerStatusCode === 401 || /invalid jwt|jwt expired/i.test(message)) {
        return {
          code: "AUTH_REQUIRED",
          sqlState: null,
          httpStatus: 401,
          userMessage: "Authentication is required to access sheet images.",
          retryable: false,
          constraint: null,
        };
      }

      if (
        status === 403 ||
        innerStatusCode === 403 ||
        (status === 400 && /row-level security|security policy|forbidden/i.test(message))
      ) {
        return {
          code: "STORAGE_FORBIDDEN",
          sqlState: null,
          httpStatus: 403,
          userMessage: "You do not have permission to access this sheet image.",
          retryable: false,
          constraint: null,
        };
      }
    }

    if (status === 401) {
      return {
        code: "AUTH_REQUIRED",
        sqlState: null,
        httpStatus: 401,
        userMessage: "Authentication is required to perform this action.",
        retryable: false,
        constraint: null,
      };
    }

    if (status === 403) {
      return {
        code: "RLS_DENIED",
        sqlState: null,
        httpStatus: 403,
        userMessage: "You do not have permission to perform this action.",
        retryable: false,
        constraint: null,
      };
    }
  }

  return {
    code: "UNKNOWN_DB_ERROR",
    sqlState: null,
    httpStatus: null,
    userMessage: "An unexpected database error occurred. Please try again.",
    retryable: true,
    constraint: null,
  };
}

export function isForeignKeyDeleteRestricted(error: unknown): boolean {
  return toDomainDbError(error).code === "FOREIGN_KEY_VIOLATION";
}
