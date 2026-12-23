import type { SubmissionRescorePatch } from "@/domain/scoring";
import {
  PAUSED_DB_USER_MESSAGE,
  isPausedOrUnreachableError,
} from "@/services/authErrors";
import {
  MAX_ITEM_COUNT,
  MIN_ITEM_COUNT,
  type AnswerChoice,
  type AnswerKeyInsert,
  type AnswerKeyRow,
  type ExamLayout,
  type ExamRow,
  type ExamSet,
  type SubmissionRow,
} from "@/services/database.types";
import { toDomainDbError, type DbErrorCode } from "@/services/postgresErrors";
import {
  POSTGREST_AUTH_CODES,
  mergePostgrestError,
  readErrorNameCrossRealm,
  readNumericStatus,
  readOwnStringProp,
} from "@/services/postgrestError";
import {
  validateAnswerKeyInput,
  validateExamInput,
  type ValidationIssue,
} from "@/services/schemaValidators";
import {
  getSupabaseClient,
  type TypedSupabaseClient,
} from "@/services/supabaseClient";

export const EXAM_SELECT_COLUMNS =
  "id, title, subject, layout, item_count, photos_cleared_at, created_at" as const;
export const ANSWER_KEY_SELECT_COLUMNS =
  "id, exam_id, set, answers, updated_at" as const;
export const SUBMISSION_SUMMARY_SELECT_COLUMNS =
  "id, exam_id, student_id, set, score_raw, score_pct, status, flags, warped_image_path, source_filename, exif_captured_at, created_at, updated_at" as const;
export const SUBMISSION_FULL_SELECT_COLUMNS =
  "id, exam_id, student_id, set, answers, per_bubble_confidence, score_raw, score_pct, status, flags, warped_image_path, source_filename, exif_captured_at, created_at, updated_at" as const;

export type SubmissionSummaryRow = Omit<
  SubmissionRow,
  "answers" | "per_bubble_confidence"
>;

export type ExamsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR";

export interface ExamsServiceError {
  readonly code: ExamsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly issues?: readonly ValidationIssue[];
}

export type ExamsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ExamsServiceError };

export interface ExamsDashboardSnapshot {
  readonly exams: readonly ExamRow[];
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionSummaryRow[];
}

export interface ExamDetailSnapshot {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionRow[];
}

export interface SubmissionRescoreFailure {
  readonly submissionId: string;
  readonly error: ExamsServiceError;
}

export type RescoreBatchStatus = "success" | "partial_failure" | "failed";

export interface RescoreBatchResult {
  readonly status: RescoreBatchStatus;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly failed: readonly SubmissionRescoreFailure[];
  readonly notAttemptedCount: number;
  readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  readonly error: ExamsServiceError | null;
}

export interface ExamsServiceDependencies {
  readonly client?: TypedSupabaseClient;
}

export interface ExamsService {
  loadDashboard(): Promise<ExamsServiceResult<ExamsDashboardSnapshot>>;
  getExamDetail(examId: string): Promise<ExamsServiceResult<ExamDetailSnapshot>>;
  createExam(input: {
    readonly title: string;
    readonly subject: string;
    readonly item_count: number;
    readonly layout?: ExamLayout;
  }): Promise<ExamsServiceResult<ExamRow>>;
  updateExam(
    examId: string,
    update: {
      readonly title: string;
      readonly subject: string;
      readonly item_count: number;
    },
  ): Promise<ExamsServiceResult<ExamRow>>;
  upsertAnswerKeys(
    examId: string,
    expectedItemCount: number,
    keys: readonly {
      readonly set: ExamSet;
      readonly answers: readonly AnswerChoice[];
    }[],
  ): Promise<ExamsServiceResult<readonly AnswerKeyRow[]>>;
  rescoreSubmissions(
    examId: string,
    mode: "key_edit" | "item_count_change",
    patches: readonly SubmissionRescorePatch[],
  ): Promise<RescoreBatchResult>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CHECK_CONSTRAINT_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["exams_title_not_blank", "Exam title must not be blank."],
  ["exams_layout_valid", 'Exam layout must be "zg60".'],
  [
    "exams_item_count_range",
    `Item count must be between ${MIN_ITEM_COUNT} and ${MAX_ITEM_COUNT}.`,
  ],
  ["answer_keys_set_valid", "Answer key set must be A, B, C, or D."],
  [
    "answer_keys_answers_valid",
    "Answer key choices must be valid A–D answers matching item count.",
  ],
  ["submissions_set_valid", "Submission set must be A, B, C, or D."],
  ["submissions_answers_len_60", "Submission must store 60 raw answer readings."],
  ["submissions_score_raw_range", "Score raw must be between 0 and 60."],
  ["submissions_score_pct_range", "Score percentage must be between 0 and 100."],
  ["submissions_status_valid", "Invalid submission status."],
  [
    "submissions_warped_image_path_not_blank",
    "Warped image path must not be blank.",
  ],
]);

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_REGEX.test(value);
}

function makeNotFoundError(
  userMessage = "Exam was not found. Return to the Exams Dashboard and try again.",
  rawError: unknown = null,
  httpStatus: number | null = 404,
): ExamsServiceError {
  return {
    code: "NOT_FOUND",
    sqlState: null,
    httpStatus,
    userMessage,
    retryable: false,
    constraint: null,
    rawError,
  };
}

function makeValidationError(
  issues: readonly ValidationIssue[],
  fallbackMessage = "Please check the exam fields and try again.",
): ExamsServiceError {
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

function classifyExamsError(
  rawError: unknown,
  outerStatus?: number,
): ExamsServiceError {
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
        domainErr.constraint === "uq_answer_keys_exam_set"
          ? "An answer key for this set already exists."
          : domainErr.userMessage,
      retryable: false,
      constraint: domainErr.constraint,
      rawError: mergedError,
    };
  }

  if (domainErr.code === "FOREIGN_KEY_VIOLATION") {
    const fkMessage =
      domainErr.constraint === "fk_answer_keys_exam" ||
      domainErr.constraint === "fk_submissions_exam"
        ? "This exam no longer exists. Refresh and try again."
        : domainErr.constraint === "fk_submissions_student"
          ? "Referenced student record no longer exists."
          : domainErr.userMessage;
    return {
      code: "FOREIGN_KEY_VIOLATION",
      sqlState: domainErr.sqlState,
      httpStatus: domainErr.httpStatus ?? 409,
      userMessage: fkMessage,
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
    return makeNotFoundError(
      "Exam or submission record was not found. Refresh and try again.",
      mergedError,
      mergedStatus ?? 406,
    );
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

function validateExamPayload(input: {
  readonly title: string;
  readonly subject: string;
  readonly item_count: number;
  readonly layout?: ExamLayout;
}):
  | {
      readonly ok: true;
      readonly value: {
        readonly title: string;
        readonly subject: string;
        readonly layout: ExamLayout;
        readonly item_count: number;
      };
    }
  | { readonly ok: false; readonly error: ExamsServiceError } {
  const baseValidation = validateExamInput({
    title: input.title,
    subject: input.subject,
    layout: input.layout ?? "zg60",
    item_count: input.item_count,
  });

  const issues: ValidationIssue[] = baseValidation.ok
    ? []
    : [...baseValidation.issues];

  const trimmedSubject =
    typeof input.subject === "string" ? input.subject.trim() : "";
  if (
    typeof input.subject === "string" &&
    trimmedSubject.length === 0 &&
    !issues.some((i) => i.field === "subject")
  ) {
    issues.push({
      field: "subject",
      code: "BLANK",
      message: "subject must not be blank.",
    });
  }

  if (issues.length > 0 || !baseValidation.ok) {
    return { ok: false, error: makeValidationError(issues) };
  }

  return {
    ok: true,
    value: {
      title: baseValidation.value.title,
      subject: trimmedSubject,
      layout: baseValidation.value.layout ?? "zg60",
      item_count: baseValidation.value.item_count,
    },
  };
}

export function createExamsService(
  deps?: ExamsServiceDependencies,
): ExamsService {
  const resolveClient = ():
    | { readonly ok: true; readonly client: TypedSupabaseClient }
    | { readonly ok: false; readonly error: ExamsServiceError } => {
    try {
      const client = deps?.client ?? getSupabaseClient();
      return { ok: true, client };
    } catch (error) {
      return { ok: false, error: classifyExamsError(error) };
    }
  };

  return {
    // shortcut: assumes <= 1000 total submissions (PostgREST default cap), paginate with .range() or add summary view before multi-semester rollout
    async loadDashboard(): Promise<ExamsServiceResult<ExamsDashboardSnapshot>> {
      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const [examsRes, keysRes, subsRes] = await Promise.all([
          resolved.client
            .from("exams")
            .select(EXAM_SELECT_COLUMNS)
            .order("created_at", { ascending: false }),
          resolved.client.from("answer_keys").select(ANSWER_KEY_SELECT_COLUMNS),
          resolved.client
            .from("submissions")
            .select(SUBMISSION_SUMMARY_SELECT_COLUMNS),
        ]);

        if (examsRes.error) {
          return {
            ok: false,
            error: classifyExamsError(examsRes.error, examsRes.status),
          };
        }
        if (keysRes.error) {
          return {
            ok: false,
            error: classifyExamsError(keysRes.error, keysRes.status),
          };
        }
        if (subsRes.error) {
          return {
            ok: false,
            error: classifyExamsError(subsRes.error, subsRes.status),
          };
        }

        return {
          ok: true,
          data: {
            exams: (examsRes.data ?? []) as ExamRow[],
            answerKeys: (keysRes.data ?? []) as AnswerKeyRow[],
            submissions: (subsRes.data ?? []) as SubmissionSummaryRow[],
          },
        };
      } catch (error) {
        return { ok: false, error: classifyExamsError(error) };
      }
    },

    async getExamDetail(
      examId: string,
    ): Promise<ExamsServiceResult<ExamDetailSnapshot>> {
      if (!isUuid(examId)) {
        return { ok: false, error: makeNotFoundError() };
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const examRes = await resolved.client
          .from("exams")
          .select(EXAM_SELECT_COLUMNS)
          .eq("id", examId)
          .maybeSingle();

        if (examRes.error) {
          return {
            ok: false,
            error: classifyExamsError(examRes.error, examRes.status),
          };
        }

        if (!examRes.data) {
          return { ok: false, error: makeNotFoundError() };
        }

        const [keysRes, subsRes] = await Promise.all([
          resolved.client
            .from("answer_keys")
            .select(ANSWER_KEY_SELECT_COLUMNS)
            .eq("exam_id", examId)
            .order("set", { ascending: true }),
          resolved.client
            .from("submissions")
            .select(SUBMISSION_FULL_SELECT_COLUMNS)
            .eq("exam_id", examId)
            .order("created_at", { ascending: false }),
        ]);

        if (keysRes.error) {
          return {
            ok: false,
            error: classifyExamsError(keysRes.error, keysRes.status),
          };
        }
        if (subsRes.error) {
          return {
            ok: false,
            error: classifyExamsError(subsRes.error, subsRes.status),
          };
        }

        return {
          ok: true,
          data: {
            exam: examRes.data as ExamRow,
            answerKeys: (keysRes.data ?? []) as AnswerKeyRow[],
            submissions: (subsRes.data ?? []) as SubmissionRow[],
          },
        };
      } catch (error) {
        return { ok: false, error: classifyExamsError(error) };
      }
    },

    async createExam(input: {
      readonly title: string;
      readonly subject: string;
      readonly item_count: number;
      readonly layout?: ExamLayout;
    }): Promise<ExamsServiceResult<ExamRow>> {
      const validated = validateExamPayload(input);
      if (!validated.ok) {
        return validated;
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const { data, error, status } = await resolved.client
          .from("exams")
          .insert({
            title: validated.value.title,
            subject: validated.value.subject,
            layout: validated.value.layout,
            item_count: validated.value.item_count,
          })
          .select(EXAM_SELECT_COLUMNS)
          .single();

        if (error || !data) {
          return {
            ok: false,
            error: classifyExamsError(
              error ?? { message: "No exam row returned after insert." },
              status,
            ),
          };
        }

        return { ok: true, data: data as ExamRow };
      } catch (error) {
        return { ok: false, error: classifyExamsError(error) };
      }
    },

    async updateExam(
      examId: string,
      update: {
        readonly title: string;
        readonly subject: string;
        readonly item_count: number;
      },
    ): Promise<ExamsServiceResult<ExamRow>> {
      if (!isUuid(examId)) {
        return { ok: false, error: makeNotFoundError() };
      }

      const validated = validateExamPayload({
        title: update.title,
        subject: update.subject,
        item_count: update.item_count,
        layout: "zg60",
      });
      if (!validated.ok) {
        return validated;
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        // Omit layout (immutable) and updated_at (public.exams has no updated_at column)
        const { data, error, status } = await resolved.client
          .from("exams")
          .update({
            title: validated.value.title,
            subject: validated.value.subject,
            item_count: validated.value.item_count,
          })
          .eq("id", examId)
          .select(EXAM_SELECT_COLUMNS)
          .single();

        if (error || !data) {
          return {
            ok: false,
            error: classifyExamsError(
              error ?? { message: "No exam row returned after update." },
              status,
            ),
          };
        }

        return { ok: true, data: data as ExamRow };
      } catch (error) {
        return { ok: false, error: classifyExamsError(error) };
      }
    },

    async upsertAnswerKeys(
      examId: string,
      expectedItemCount: number,
      keys: readonly {
        readonly set: ExamSet;
        readonly answers: readonly AnswerChoice[];
      }[],
    ): Promise<ExamsServiceResult<readonly AnswerKeyRow[]>> {
      if (!isUuid(examId)) {
        return { ok: false, error: makeNotFoundError() };
      }

      if (!Array.isArray(keys) || keys.length === 0) {
        return {
          ok: false,
          error: makeValidationError([
            {
              field: "keys",
              code: "REQUIRED",
              message: "At least one answer key must be provided.",
            },
          ]),
        };
      }

      const seenSets = new Set<ExamSet>();
      const rows: AnswerKeyInsert[] = [];

      for (const entry of keys) {
        if (seenSets.has(entry.set)) {
          return {
            ok: false,
            error: makeValidationError([
              {
                field: "set",
                code: "INVALID_FORMAT",
                message: `Duplicate answer key set "${entry.set}" in save batch.`,
              },
            ]),
          };
        }
        seenSets.add(entry.set);

        const validated = validateAnswerKeyInput(
          {
            exam_id: examId,
            set: entry.set,
            answers: [...entry.answers],
          },
          { expectedItemCount },
        );
        if (!validated.ok) {
          return { ok: false, error: makeValidationError(validated.issues) };
        }
        rows.push(validated.value);
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return resolved;
      }

      try {
        const { data, error, status } = await resolved.client
          .from("answer_keys")
          .upsert(rows, { onConflict: "exam_id,set" })
          .select(ANSWER_KEY_SELECT_COLUMNS);

        if (error) {
          return { ok: false, error: classifyExamsError(error, status) };
        }

        return { ok: true, data: (data ?? []) as AnswerKeyRow[] };
      } catch (error) {
        return { ok: false, error: classifyExamsError(error) };
      }
    },

    async rescoreSubmissions(
      examId: string,
      mode: "key_edit" | "item_count_change",
      patches: readonly SubmissionRescorePatch[],
    ): Promise<RescoreBatchResult> {
      const changedPatches = patches.filter((p) => p.changed);
      const unchangedCount = patches.length - changedPatches.length;

      if (changedPatches.length === 0) {
        return {
          status: "success",
          updatedCount: 0,
          unchangedCount,
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      }

      if (!isUuid(examId)) {
        const err = makeNotFoundError();
        return {
          status: "failed",
          updatedCount: 0,
          unchangedCount,
          failed: [],
          notAttemptedCount: changedPatches.length,
          abortedReason: null,
          error: err,
        };
      }

      const resolved = resolveClient();
      if (!resolved.ok) {
        return {
          status: "failed",
          updatedCount: 0,
          unchangedCount,
          failed: [],
          notAttemptedCount: changedPatches.length,
          abortedReason: null,
          error: resolved.error,
        };
      }

      let updatedCount = 0;
      let attemptedCount = 0;
      const failed: SubmissionRescoreFailure[] = [];
      let abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null = null;
      let abortedError: ExamsServiceError | null = null;

      for (const patch of changedPatches) {
        attemptedCount += 1;
        const payload =
          mode === "key_edit"
            ? {
                score_raw: patch.score_raw,
                score_pct: patch.score_pct,
              }
            : {
                score_raw: patch.score_raw,
                score_pct: patch.score_pct,
                flags: [...patch.flags],
                status: patch.status,
              };

        try {
          const { data, error, status } = await resolved.client
            .from("submissions")
            .update(payload)
            .eq("id", patch.id)
            .eq("exam_id", examId)
            .select(SUBMISSION_SUMMARY_SELECT_COLUMNS)
            .single();

          if (error || !data) {
            const classified = classifyExamsError(
              error ?? { message: "No submission row returned after rescore." },
              status,
            );
            failed.push({ submissionId: patch.id, error: classified });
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

          updatedCount += 1;
        } catch (error) {
          const classified = classifyExamsError(error);
          failed.push({ submissionId: patch.id, error: classified });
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

      const notAttemptedCount = Math.max(
        0,
        changedPatches.length - attemptedCount,
      );

      if (
        failed.length === 0 &&
        notAttemptedCount === 0 &&
        abortedReason === null
      ) {
        return {
          status: "success",
          updatedCount,
          unchangedCount,
          failed: [],
          notAttemptedCount: 0,
          abortedReason: null,
          error: null,
        };
      }

      const summaryError = abortedError ?? failed[0]?.error ?? null;
      const status: RescoreBatchStatus =
        updatedCount > 0 ? "partial_failure" : "failed";

      return {
        status,
        updatedCount,
        unchangedCount,
        failed,
        notAttemptedCount,
        abortedReason,
        error: summaryError,
      };
    },
  };
}
