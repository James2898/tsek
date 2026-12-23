# Endpoint Contracts — P5.1 + P5.2 (Dynamic Marked Sheet Overlay, Results Tab, Inspector Drawer, Review Queue & Duplicate Side-by-Side Resolver)

> Summary table and reconciled domain/coordinate contracts live in `tasks/pending/contract.md` and `tasks/pending/schema.md`.

## Load Exams Dashboard — EXISTS
- **Method:** `GET` (3 parallel PostgREST selects + 1 roster select)
- **Path:** `/rest/v1/exams`, `/rest/v1/answer_keys`, `/rest/v1/submissions`, `/rest/v1/students`
- **Request Payload:** None
- **Success Response (200):** `{ exams: ExamRow[], answerKeys: AnswerKeyRow[], submissions: SubmissionSummaryRow[] }` + `StudentRow[]`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

## Load Exam Detail Metadata & Keys — EXISTS
- **Method:** `GET`
- **Path:** `/rest/v1/exams?id=eq.{examId}`, `/rest/v1/answer_keys?exam_id=eq.{examId}&order=set.asc`
- **Request Payload:** None
- **Success Response (200):** `{ exam: ExamRow, answerKeys: AnswerKeyRow[] }`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 404 / null / invalid UUID | `NOT_FOUND` | Exam Not Found card + Back to Exams |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |

## Load Exam Submissions (Paginated Full Rows) — EXISTS
- **Method:** `GET` (`.range(offset, offset + safePageSize - 1)`, `{ count: "exact" }`, default `pageSize = 500`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_FULL_SELECT_COLUMNS}&exam_id=eq.{examId}&order=created_at.desc,id.asc`
- **Request Payload:** None
- **Success Response (200):** `SubmissionsServiceResult<readonly SubmissionRow[]>`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

## Load Exam Submissions (Paginated Duplicate Candidates) — EXISTS
- **Method:** `GET` (existing `listExamSubmissionsPaginated`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_DUPLICATE_CANDIDATE_COLUMNS}&exam_id=eq.{examId}&order=created_at.asc,id.asc`
- **Request Payload:** None
- **Success Response (200):** `SubmissionsServiceResult<readonly DuplicateCandidate[]>`
- **Error Response:** Same as Paginated Full Rows.

## Load Student Roster (Paginated) — EXISTS
- **Method:** `GET` (existing `listStudentsPaginated`)
- **Path:** `/rest/v1/students?select={STUDENT_SELECT_COLUMNS}&order=section.asc,name.asc,id.asc`
- **Request Payload:** None
- **Success Response (200):** `SubmissionsServiceResult<readonly StudentRow[]>`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` + Retry (never fallback to `EMPTY_STUDENTS`) |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

## Retrieve Private Warped Sheet Signed URL — EXISTS
- **Method:** `POST` (`storage.from("warped-sheets").createSignedUrl(path, expiresInSec)`)
- **Path:** `/storage/v1/object/sign/warped-sheets/{warpedImagePath}`
- **Request Payload:** `{ "expiresIn": 3600 }` (clamped `60..3600`)
- **Success Response (200):** `{ ok: true, data: { signedUrl: string, expiresAtMs: number } }`
- **Error Response:** Reads `statusCode` before `status` (`BUG-003`, `stage: "storage_signed_url"`):
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 400 | `VALIDATION_ERROR` | Inline placeholder ("Sheet image unavailable") |
  | 401 | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 | `RLS_DENIED` | Inline `role="alert"` (never `reportAuthError()`) |
  | 404 | `NOT_FOUND` | Inline placeholder ("Sheet image unavailable") |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | Inline paused notice + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline error + Retry |

## Load Cross-Exam Flagged/Rejected Overview (`/review`) — EXISTS
- **Method:** `GET` (`.range()`, `{ count: "exact" }`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_SUMMARY_SELECT_COLUMNS}&status=in.(flagged,rejected)&order=created_at.desc,id.asc`
- **Request Payload:** None
- **Success Response (200):** `SubmissionsServiceResult<readonly SubmissionSummaryRow[]>` (paired with `examsService.loadDashboard().exams`; navigates into `/exams/:id?tab=review`)
- **Error Response:** Same as Paginated Full Rows.

## Bubble Click Override & Live Rescore — EXISTS
- **Method:** `PATCH`
- **Path:** `/rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Request Payload:** `{ "answers": "string[60]", "score_raw": "int 0..60", "score_pct": "number 0..100", "flags": "string[]", "status": "ok | flagged | resolved" }` (omits `warped_image_path`, `per_bubble_confidence`)
- **Success Response (200):** `SubmissionsServiceResult<SubmissionRow>` (promotes `flagged -> resolved` iff `nextFlags.length === 0`)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 400 / `23514` | `CHECK_VIOLATION` / `VALIDATION_ERROR` | Inline `role="alert"` |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 404 / `PGRST116` | `NOT_FOUND` | Inline `role="alert"` |
  | 409 / `23503` | `FOREIGN_KEY_VIOLATION` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |

## Set Picker Override / Assignment — EXISTS
- **Method:** `PATCH`
- **Path:** `/rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Request Payload:** `{ "set": "A | B | C | D", "score_raw": "int 0..60", "score_pct": "number 0..100", "flags": "string[]", "status": "ok | flagged | resolved" }`
- **Success Response (200):** `SubmissionsServiceResult<SubmissionRow>` (clears `INVALID_SET`; preserves manual `answers[]`, `LOW_CONFIDENCE:N`, unrelated sheet flags)
- **Error Response:** Same as Bubble Click Override.

## Assign Existing Student + Duplicate Re-Detection — EXISTS
- **Method:** `PATCH` (target) + sequential `PATCH` (affected siblings via `applyDuplicateFlags`)
- **Path:** `/rest/v1/submissions?id=eq.{id}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Request Payload:** `{ "student_id": "uuid", "flags": "string[]", "status": "ok | flagged | resolved" }` (siblings receive canonical `{ flags, status }`; trailing unattempted items appended to `failed[]` on early break per `BUG-019`)
- **Success Response (200):** Target `SubmissionRow` + `{ updated, failed, abortedReason }`
- **Error Response:** Same as Bubble Click Override; `23503` (`fk_submissions_student`) shows student-missing message; partial sibling failure offers Retry Duplicate Sync with canonical payload (`BUG-017`).

## Inline Quick-Add Student + Assign — EXISTS
- **Method:** `POST` (reuses `studentsService.createStudent`) → then Assign Existing Student
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at`
- **Request Payload:** `{ "name": "string", "section": "string", "qr_value": "string" }`
- **Success Response (201):** `StudentsServiceResult<StudentRow>`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 400 / `23514` | `VALIDATION_ERROR` / `CHECK_VIOLATION` | Inline field error |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 409 / `23505` (`uq_students_qr_value`) | `UNIQUE_VIOLATION` | Inline message guiding teacher to pick existing student |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |

## Duplicate Resolver — Keep This Scan — EXISTS
- **Method:** `DELETE` (losers) → `DELETE` (`storage.remove` non-shared paths) → `PATCH` (winner reconciliation)
- **Path:** `/rest/v1/submissions?exam_id=eq.{examId}&id=in.({loserIds})&select=id,warped_image_path` → `/storage/v1/object/warped-sheets` → `/rest/v1/submissions?id=eq.{winnerId}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Request Payload:** `{ examId, winner, losers }` (winner update sends `{ flags, status }`)
- **Success Response (200):** `{ deletedLoserIds, winnerSubmission, winnerSyncFailure, abortedWinnerReason, storageRemovedPaths, storageFailedPaths, storageWarning }`
- **Error Response (Step 1 failure aborts before Storage & winner update):**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | Post-DB Storage failure | `storage_remove` error | Non-blocking inline warning + Retry Storage Cleanup (`BUG-003`) |

## Rejected Submission Dismiss — EXISTS
- **Method:** `DELETE` (`.eq("status", "rejected").maybeSingle()`) → optional `DELETE` (`storage.remove`)
- **Path:** `/rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&status=eq.rejected&select=id,warped_image_path` → `/storage/v1/object/warped-sheets`
- **Request Payload:** None (`submissionId`, `examId` in filter)
- **Success Response (200):** `{ deletedSubmissionId, storageRemoved, failedStoragePath, storageWarning }`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |--------|---------|-------------|
  | 404 / null row | `NOT_FOUND` | Inline `role="alert"` (no Storage delete) |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` (no Storage delete) |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` (no Storage delete) |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry (no Storage delete) |
  | Post-DB Storage failure | `storage_remove` error | Row removed locally + inline warning + Retry (`BUG-003`) |

## Retry Failed Orphaned Storage Cleanup — EXISTS
- **Method:** `DELETE` (`storage.from("warped-sheets").remove(paths)`)
- **Path:** `/storage/v1/object/warped-sheets`
- **Request Payload:** `{ "prefixes": ["string"] }`
- **Success Response (200):** `{ ok: true, data: { removedPaths: string[] } }`
- **Error Response:** Stage `storage_remove`, `statusCode` before `status` (`BUG-003`): `401` → `reportAuthError()`, `403` → inline `RLS_DENIED`, `502/503/504`/network → paused warning + Retry.

## Export Results CSV — MISSING
- **Method:** N/A
- **Path:** N/A (Phase 5.3 client export)
- **Request Payload:** N/A
- **Success Response (2xx):** N/A
- **Error Response:** N/A
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and hint `"Available in Phase 5.3"`.

## Export Marked PDFs — MISSING
- **Method:** N/A
- **Path:** N/A (Phase 5.3 `pdf.worker.ts` / `pdf-lib`)
- **Request Payload:** N/A
- **Success Response (2xx):** N/A
- **Error Response:** N/A
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and hint `"Available in Phase 5.3"`.

## Clear Exam Photos / 30-Day TTL Cleanup — MISSING
- **Method:** N/A
- **Path:** N/A (Phase 5.3 bulk `warped-sheets` removal + `exams.photos_cleared_at`)
- **Request Payload:** N/A
- **Success Response (2xx):** N/A
- **Error Response:** N/A
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and hint `"Available in Phase 5.3"`.
