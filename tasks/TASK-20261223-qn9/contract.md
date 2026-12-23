# Technical Schema & Integration Contract — P5.1 + P5.2 (PR #9 Vertical Slice)

> **Task ID:** `pending` (`@task-logger` moves to `tasks/TASK-NNN/` after assigning ID)
> **Scope:** Dynamic Marked Sheet Overlay (`MarkedSheetView`), Results Tab (`/exams/:id?tab=results`), Inspector Drawer (`MarkedSheetDrawer` — desktop & mobile read-only), Review Queue (`/review` overview + `/exams/:id?tab=review` interactive workspace), Duplicate Side-by-Side Resolver (**Keep This Scan**), Rejected Dismiss, Inline Quick-Add Student, Phase 5.3 disabled boundaries.
> **Backend:** Existing Supabase Free `P1.1` schema/RLS/private `warped-sheets` bucket + `@supabase/supabase-js` `2.120.0`. **Zero new npm packages. Zero new SQL migrations.**
> **Evidence Sources:** `docs/api-discovery.md`, `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql`, `src/services/database.types.ts`, `src/services/schemaValidators.ts`, `src/services/submissionsService.ts`, `src/services/examsService.ts`, `src/services/studentsService.ts`, `src/services/postgrestError.ts`, `src/services/postgresErrors.ts`, `src/domain/scoring.ts`, `src/domain/zg60Layout.ts`, `src/domain/examViewHelpers.ts`, `src/domain/rosterHelpers.ts`, `src/domain/omrProtocol.ts`, `src/workers/syntheticZg60.ts`, `src/lib/router.ts`, `src/App.tsx`, `src/components/ExamDetailScreen.tsx`, `src/components/ExamsDashboardScreen.tsx`.

---

## Endpoint Contract Table

| # | UI Action | Method / SDK Call | Path / Table / Bucket | Status | Gap Strategy |
|---|-----------|-------------------|-----------------------|--------|--------------|
| 1 | Load Exams Dashboard (KPIs, Review counts, Enable Review trigger) | `GET` (`.select()`) | `public.exams`, `public.answer_keys`, `public.submissions`, `public.students` | **EXISTS** | N/A (existing `examsService.loadDashboard()` + `studentsService.listStudents()`; note existing unbounded shortcut) |
| 2 | Load Exam Detail metadata & Answer Keys (`/exams/:id`, `?tab=results`, `?tab=review`) | `GET` (`.select().eq()`) | `public.exams`, `public.answer_keys` | **EXISTS** | N/A (`examsService.getExamDetail()` or dedicated header/keys fetch) |
| 3 | Load Exam Submissions — Paginated Full Rows (Results & Review Queue) | `GET` (`.select(..., { count: "exact" }).range()`) | `public.submissions` | **EXISTS** | N/A — add `submissionsService.listExamSubmissionsFullPaginated()` (fixes silent 1,000-row cap, `LESSON-012`) |
| 4 | Load Exam Submissions — Paginated Duplicate Candidates | `GET` (`.select(..., { count: "exact" }).range()`) | `public.submissions` | **EXISTS** | N/A (existing `submissionsService.listExamSubmissionsPaginated()`) |
| 5 | Load Student Roster — Paginated (`"Include absent students"` & Review dropdown) | `GET` (`.select(..., { count: "exact" }).range()`) | `public.students` | **EXISTS** | N/A (existing `submissionsService.listStudentsPaginated()`; inline `role="alert"` + Retry on failure, `BUG-011`) |
| 6 | Retrieve Private Warped Sheet Signed URL (`MarkedSheetView`) | `POST` (`storage.createSignedUrl(path, expiresIn)`) | bucket `warped-sheets` | **EXISTS** | N/A — add `submissionsService.createWarpedSheetSignedUrl()` + parameterized `classifyStorageError(..., "storage_signed_url")` (`BUG-003`) |
| 7 | Load Cross-Exam Flagged/Rejected Overview (`/review` route, desktop-only) | `GET` (`.in("status", ["flagged","rejected"]).range()`) | `public.submissions` + `public.exams` | **EXISTS** | N/A — add `submissionsService.listFlaggedSubmissionsPaginated()`; each exam row navigates into `/exams/:id?tab=review` |
| 8 | Bubble Click Override & Live Rescore (`?tab=review`, desktop-only) | `PATCH` (`.update().eq().eq().select().single()`) | `public.submissions` | **EXISTS** | N/A — add `submissionsService.updateSubmissionReview()`; never mutates `warped-sheets` |
| 9 | Set Picker Override / Assignment (`?tab=review`, desktop-only) | `PATCH` (`.update().eq().eq().select().single()`) | `public.submissions` | **EXISTS** | N/A — reuses `submissionsService.updateSubmissionReview()` |
| 10 | Assign Existing Student + Duplicate Re-Detection (`?tab=review`, desktop-only) | `PATCH` (target) + sequential `PATCH` (siblings via `applyDuplicateFlags`) | `public.submissions` | **EXISTS** | N/A — fix `BUG-019` (append trailing unattempted items to `failed[]` on early break) |
| 11 | Inline Quick-Add Student + Assign (`?tab=review`, desktop-only) | `POST` (`.insert().select().single()`) → then #10 | `public.students` → `public.submissions` | **EXISTS** | N/A — reuses `studentsService.createStudent()` (`23505` inline guidance) |
| 12 | Duplicate Resolver — **Keep This Scan** (DB-first delete → Storage remove → winner reconcile) | `DELETE` (losers) → `DELETE` (`storage.remove`) → `PATCH` (winner) | `public.submissions` → bucket `warped-sheets` → `public.submissions` | **EXISTS** | N/A — add `submissionsService.resolveDuplicateGroup()` with shared-path guard |
| 13 | Rejected Submission Dismiss (DB-first delete → optional Storage remove) | `DELETE` (`.eq("status","rejected")`) → `DELETE` (`storage.remove`) | `public.submissions` → bucket `warped-sheets` | **EXISTS** | N/A — add `submissionsService.dismissRejectedSubmission()` |
| 14 | Retry Failed Orphaned Storage Cleanup (after DB delete succeeded) | `DELETE` (`storage.remove([paths])`) | bucket `warped-sheets` | **EXISTS** | N/A — add `submissionsService.removeWarpedSheets()` |
| 15 | Export Results CSV | Client / P5.3 export boundary | N/A | **MISSING** | Disable control (`disabled`, `aria-disabled="true"`) + hint `"Available in Phase 5.3"` |
| 16 | Export Marked PDFs (`pdf.worker.ts` / `pdf-lib`) | Client Web Worker (P5.3) | N/A (`warped-sheets` read-only later) | **MISSING** | Disable control (`disabled`, `aria-disabled="true"`) + hint `"Available in Phase 5.3"` |
| 17 | Clear Exam Photos / 30-Day TTL Cleanup (`/settings`, `/exams`, `/exams/:id`) | Bulk `storage.remove` + `exams.photos_cleared_at` `PATCH` (P5.3) | bucket `warped-sheets` + `public.exams` | **MISSING** | Disable control (`disabled`, `aria-disabled="true"`) + hint `"Available in Phase 5.3"` |

### Summary
- **Total endpoints:** 17
- **EXISTS:** 14 (all backed by live `P1.1` tables, RLS `TO authenticated`, indexes, triggers, and `warped-sheets` bucket; existing service tests: `src/services/submissionsService.test.ts`, `src/services/examsService.test.ts`, `src/services/studentsService.test.ts`)
- **MISSING:** 3 (17.6% — Phase 5.3 features: CSV Export, PDF Export, Photo Cleanup)
- **All-MISSING escalation:** No (< 50%)

> **Hint Text Note:** Update `PHASE_HINTS.CSV_EXPORT`, `PHASE_HINTS.PDF_EXPORT`, and `PHASE_HINTS.PHOTO_CLEANUP` in `src/domain/examViewHelpers.ts` from `"… available in Phase 5."` to `"Available in Phase 5.3"` (or keep clear Phase 5.3 naming matching `spec.md` AC-8 & Fallback Behaviors).

---

## Reconciled Domain & Schema Contracts (Resolving `spec.md` Pending Reconciliation Items)

### 1. Exact `SubmissionRow.status` Enum Values
From `src/services/database.types.ts:11` and DB CHECK `submissions_status_valid`:
- **Persisted DB values:** `"ok" | "flagged" | "resolved" | "rejected"`
- **Synthetic UI-only value:** `"absent"` (never sent to Postgres, never included in KPI aggregates, never opens `MarkedSheetDrawer`, displays `—` for scores).
- **Absent Student Predicate (AC-7):** A roster student is rendered as synthetic `status = "absent"` when `"Include absent students"` is ON iff the student has **zero non-rejected submissions** (`status !== "rejected"`) in the exam. A student whose *only* submission(s) have `status === "rejected"` IS included as `absent`.

### 2. Exact Flag Codes & Review Queue Filter Mapping
From `src/domain/scoring.ts:22-48, 168-169` — there is **NO** `AMBIGUOUS_SET` constant in the codebase!
- **`ITEM_FLAG_CODES` (formatted as `${code}:${itemNumber}`, regex `/^(BLANK_ITEM|MULTI_FILL|LOW_CONFIDENCE):([1-9]|[1-5][0-9]|60)$/`):**
  - `BLANK_ITEM:<N>`
  - `MULTI_FILL:<N>`
  - `LOW_CONFIDENCE:<N>` (note: `public.submissions` has no `low_confidence_items` column; active low-confidence items persist via `LOW_CONFIDENCE:<N>` entries in `flags[]`)
- **`SHEET_FLAG_CODES`:**
  - `INVALID_SET` — covers `detectedSet === "AMBIGUOUS"`, `null` (when >1 key configured), or a set lacking a configured answer key.
  - `DUPLICATE_STUDENT`
  - `QR_UNREADABLE`
  - `QR_NO_MATCH`
  - `MARKS_NOT_FOUND` (rejected)
  - `UNREADABLE_FILE` (rejected)
  - `WORKER_ERROR` (rejected)
- **Review Queue Filter Pills → Exact Predicate:**
  | Pill Label | Predicate |
  |------------|-----------|
  | `All` | `status === "flagged" \|\| status === "rejected"` |
  | `Unmatched QR` | `status === "flagged"` AND (`flags` has `"QR_UNREADABLE"` OR `"QR_NO_MATCH"`) |
  | `Duplicate` | `status === "flagged"` AND `flags` has `"DUPLICATE_STUDENT"` |
  | `Bubble Issue` | `status === "flagged"` AND `flags.some(f => parseItemFlag(f) !== null)` |
  | `Ambiguous Set` | `status === "flagged"` AND `flags` has `"INVALID_SET"` |
  | `Rejected` | `status === "rejected"` |

### 3. Exact DB Table Columns & Constraints (from `P1.1` migration + `database.types.ts`)
- `public.students`: `id` (uuid PK), `name` (text), `section` (text), `qr_value` (text, `UNIQUE uq_students_qr_value`), `created_at` (timestamptz), `updated_at` (timestamptz). Searchable dropdown matches `name`, `section`, `qr_value` case-insensitively via `filterStudents()` (`src/domain/rosterHelpers.ts`).
- `public.exams`: `id` (uuid PK), `title` (text), `subject` (text), `layout` (`"zg60"`), `item_count` (smallint `1..60`), `photos_cleared_at` (timestamptz | null), `created_at` (timestamptz). *(No `updated_at` column.)*
- `public.answer_keys`: `id` (uuid PK), `exam_id` (uuid FK CASCADE), `set` (`"A"|"B"|"C"|"D"`), `answers` (`AnswerChoice[]`, 1-D length `1..60`), `updated_at` (timestamptz). `UNIQUE uq_answer_keys_exam_set (exam_id, "set")`.
- `public.submissions`: `id` (uuid PK), `exam_id` (uuid FK `fk_submissions_exam` CASCADE), `student_id` (uuid | null FK `fk_submissions_student` RESTRICT), `set` (`"A"|"B"|"C"|"D" | null`), `answers` (`string[]`, exact length **60**, CHECK `submissions_answers_len_60`), `per_bubble_confidence` (jsonb: `Record<string, { A: number; B: number; C: number; D: number }>`), `score_raw` (smallint `0..60`), `score_pct` (numeric(5,2) `0..100`), `status` (`"ok"|"flagged"|"resolved"|"rejected"`), `flags` (`text[]`), `warped_image_path` (text | null, non-blank CHECK `submissions_warped_image_path_not_blank`, convention `<exam_id>/<submission_id>.jpg`), `exif_captured_at` (timestamptz | null), `created_at` (timestamptz), `updated_at` (timestamptz).
- Storage bucket `warped-sheets`: private (`public = false`), `file_size_limit = 2097152`, `allowed_mime_types = ['image/jpeg']`. Authenticated `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies active on `storage.objects WHERE bucket_id = 'warped-sheets'`.

### 4. Critical `flagged -> resolved` Status Promotion Rule
- `scoreSubmission()` (`src/domain/scoring.ts:705-710`) returns `"ok"` when `input.status === "flagged"` and `nextFlags.length === 0`.
- `detectDuplicates()` (`src/domain/scoring.ts:864-866`) returns `"ok"` when `sub.status === "flagged"` and `nextFlags.length === 0` after removing `DUPLICATE_STUDENT`.
- **Contract Rule (AC-13, AC-14, AC-16, AC-18):** Keep `scoreSubmission()` and `detectDuplicates()` backwards-compatible with P3/P4 tests; in the P5 resolution planner/service layer, apply:
  - `if (prevStatus === "flagged" && nextFlags.length === 0) => nextStatus = "resolved"`
  - `if (prevStatus === "ok" && nextFlags.length === 0) => nextStatus = "ok"` (do not flip unrelated unflagged `"ok"` rows to `"resolved"` on manual edit)
  - `if (prevStatus === "resolved" && nextFlags.length === 0) => nextStatus = "resolved"`
  - `if (nextFlags.length > 0 && prevStatus !== "rejected") => nextStatus = "flagged"`
- Always forward full canonical `flags` and `status` in retries (`BUG-017`).

### 5. `zg60.json` Coordinate Projection & `MarkedSheetView` / P5.3 PDF Overlay Helper API
Verified from `layouts/zg60.json`, `src/domain/zg60Layout.ts`, and `src/workers/syntheticZg60.ts:220-243`:
- **Canonical Page Size:** `{ widthPx: 1200, heightPx: 1553 }` (SVG `viewBox="0 0 1200 1553"` matches warped JPEG aspect ratio and gives deterministic stroke/text metrics for both SVG and P5.3 `pdf-lib`).
- **Block-Local → Page-Normalized `[0..1]` Projection (for each `block` in `layout.blocks`, `q` in `block.questions`, `choice` in `["A","B","C","D"]`):**
  ```ts
  const bx0 = block.cornerMarks.topLeft.x;
  const by0 = block.cornerMarks.topLeft.y;
  const bw = block.cornerMarks.topRight.x - bx0;
  const bh = block.cornerMarks.bottomLeft.y - by0;
  const pageCx = bx0 + bubble.cx * bw;
  const pageCy = by0 + bubble.cy * bh;
  const pageRx = bubble.r * bw;
  const pageRy = bubble.r * bh;
  // Canonical pixel coords (SVG viewBox / P5.3 pdf-lib):
  const cxPx = pageCx * layout.canonicalSize.widthPx;
  const cyPx = pageCy * layout.canonicalSize.heightPx;
  const rxPx = pageRx * layout.canonicalSize.widthPx;
  const ryPx = pageRy * layout.canonicalSize.heightPx;
  ```
- **Pure Overlay Helper Module (`src/domain/markedSheetOverlay.ts`, zero React/DOM imports — directly reusable by P5.3 `src/workers/pdf.worker.ts`):**
  - `projectZg60BubbleGeometry(layout: Zg60Layout, itemCount: number): readonly ProjectedQuestionGeometry[]`
  - `computeMarkedSheetOverlayModel(input: MarkedSheetOverlayInput): MarkedSheetOverlayModel`
    - Input: `{ layout, itemCount, answers (len 60), set, answerKeys, flags, status, perBubbleConfidence? }`
    - Output:
      - `canonicalSize: { widthPx: number; heightPx: number }`
      - `hasValidKey: boolean` (false when `set` is null/invalid or absent from `answerKeys` via prototype-safe `Map`)
      - `showNeedsReviewWatermark: boolean` (`status === "flagged"`)
      - `items: readonly MarkedSheetItemOverlay[]` (strictly `1..itemCount`; items `> itemCount` omitted completely)
        - `itemNumber: number`
        - `state: "correct" | "wrong" | "blank" | "multi" | "ungraded"`
        - `studentChoices: readonly AnswerChoice[]`
        - `correctChoice: AnswerChoice | null`
        - `isLowConfidence: boolean` (`flags` contains `LOW_CONFIDENCE:${itemNumber}`)
        - `bubbles: readonly ProjectedBubbleOverlay[]` (each carries `choice`, `cxPx`, `cyPx`, `rxPx`, `ryPx`, `pageCx`, `pageCy`, `pageRx`, `pageRy`, `visualRole`: `"correct_fill" | "wrong_mark" | "key_outline" | "blank_key_ring" | "multi_amber" | "detected_ungraded" | "neutral"`, `isLowConfidenceBorder: boolean`)
- **`MarkedSheetView` (Single Visual Presenter, SVG overlay over `<img>`):**
  - Renders clean warped JPEG from signed URL (`<img>` with `alt`, `object-fit: contain`) + absolutely positioned `<svg viewBox="0 0 1200 1553">` derived strictly from `computeMarkedSheetOverlayModel()`.
  - Props contract:
    - `overlay: MarkedSheetOverlayModel`
    - `imageUrl: string | null`
    - `imageState: "idle" | "loading" | "ready" | "error"`
    - `imageError: { readonly code: SubmissionsServiceErrorCode; readonly message: string; readonly retryable: boolean } | null`
    - `onRetryImage?: () => void`
    - `interactive?: boolean` (strictly `false` on mobile, Results Drawer, and Duplicate Resolver; `true` only on desktop Review Queue)
    - `disabled?: boolean`
    - `onSelectBubble?: (itemNumber: number, choice: AnswerChoice) => void` (explicit set/confirm, never click-to-blank)
    - `title?: string`
    - `className?: string`
  - Shared verbatim across: (a) desktop Results `MarkedSheetDrawer`, (b) desktop Review Queue (interactive + Duplicate Resolver), (c) mobile read-only Results `MarkedSheetDrawer`. Zero duplicated OMR markup.

### 6. Routing Contract (`/review` vs `/exams/:id?tab=review`)
No changes required to `src/lib/router.ts` (`parseLocationRoute` already parses `/review` and `/exams/:id?tab=...`):
- `/exams/:id?tab=results`: Results Tab (desktop & mobile read-only).
- `/exams/:id?tab=review`: Full interactive Review Queue (desktop only). On mobile (`mode !== "desktop"`), renders desktop-only read-only notice + link back to `/exams/:id?tab=results`, zero mutation controls, zero mutation requests (`AC-11`).
- `/review`: Cross-exam Review Queue overview (desktop only; existing `App.tsx:149-150` redirects mobile to `/exams`). Lists exams with `flagged` or `rejected` counts derived from paginated `listFlaggedSubmissionsPaginated()` + `examsService.loadDashboard().exams`; clicking an exam navigates to `/exams/:id?tab=review`.
- Route-parameterized screens remain keyed by `key={examId}` with unmount `onModalOpenChange(false)` cleanup (`BUG-015`).

### 7. Storage Error Classification Contract (`BUG-003`)
Parameterize `classifyStorageError(rawError: unknown, stage: StorageErrorStage)` in `src/services/submissionsService.ts`:
- `StorageErrorStage = "storage_upload" | "storage_signed_url" | "storage_remove"`
- Expand `SubmissionsErrorStage` to include `"storage_signed_url" | "storage_remove" | "db_update" | "db_delete"`.
- **Mandatory precedence:** Read `statusCode` (via `parseNumericCode`) **before** `status` (via `readNumericStatus`). Never route Storage errors through `postgresErrors.ts#toDomainDbError()` (lines 114–116 read `status` first).
- Error mapping:
  | Condition | `code` | `httpStatus` | `retryable` | UI Behavior |
  |-----------|--------|--------------|-------------|-------------|
  | `SupabaseConfigError` | `CONFIG_ERROR` | `null` | `false` | Inline `role="alert"` |
  | `effectiveStatus === 401` or `/invalid jwt\|jwt expired/i` | `AUTH_REQUIRED` | `401` | `false` | Call `useAuth().reportAuthError()` |
  | `effectiveStatus === 403` or (`400` + RLS/forbidden text) | `RLS_DENIED` | `403` | `false` | Inline `role="alert"` — NEVER `reportAuthError()` |
  | `effectiveStatus === 404` or `/object not found\|not found/i` (`storage_signed_url`) | `NOT_FOUND` | `404` | `false` | Inline fallback placeholder ("Sheet image unavailable") |
  | `isPausedOrUnreachableError(rawError)` | `PAUSED_OR_UNREACHABLE` | `effectiveStatus` | `true` | `PausedDbBanner` with `onRetry` re-running failed op |
  | Fallback | `UNKNOWN_DB_ERROR` | `effectiveStatus` | `true` | Stage-specific message + Retry button |

### 8. Scoped URL Lifecycle (`SEED-004`)
- Signed URLs returned by `createSignedUrl()` are cached in a per-screen `Map<string, { url: string; expiresAtMs: number }>` keyed by `${submissionId}:${warpedImagePath}` with a 60s refresh safety margin before `expiresInSec` expires.
- Track in-flight signed URL requests with monotonic `attemptIdRef` + `isMountedRef`. Never clear unrelated active entries when one sheet closes/fails.
- If any component ever converts a response to a `Blob` Object URL (`URL.createObjectURL`), track it per invocation and call `URL.revokeObjectURL(url)` strictly for that invocation on switch, error, or unmount (never global `revokeAll()`).

### 9. Existing Results KPIs (from `src/domain/examViewHelpers.ts:324-356`)
Reuse `computeExamDetailStats(submissions)`:
- `totalSubmissions` (persisted rows excluding synthetic `"absent"`)
- `gradedCount` (`status !== "rejected"`, excluding synthetic `"absent"`)
- `averageScoreRaw` / `averageScorePct` (mean across `status !== "rejected"` only; `null` / `—` when `gradedCount === 0`)
- `flaggedCount` (`status === "flagged"`)
- `rejectedCount` (`status === "rejected"`)
- *(Note: numeric score KPIs strictly exclude `status === "rejected"` and synthetic `status === "absent"`.)*

### 10. Non-Endpoint Client Fix (AC-22)
- `src/components/ExamsFlow.test.tsx:549-556`: await loaded dashboard state before asserting `Scan / Upload Sheets` is enabled (no backend change).

---

## Endpoint Details

### 1. Load Exams Dashboard — EXISTS
- **Method:** `GET` (3 parallel PostgREST selects + 1 roster select)
- **Path:** `/rest/v1/exams`, `/rest/v1/answer_keys`, `/rest/v1/submissions`, `/rest/v1/students`
- **Service:** Existing `examsService.loadDashboard()` + `studentsService.listStudents()`.
- **Request Payload:** None (filters: none).
- **Success Response (200):** `{ exams: ExamRow[], answerKeys: AnswerKeyRow[], submissions: SubmissionSummaryRow[] }` + `StudentRow[]`.
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

### 2. Load Exam Detail Metadata & Answer Keys — EXISTS
- **Method:** `GET`
- **Path:** `/rest/v1/exams?id=eq.{examId}`, `/rest/v1/answer_keys?exam_id=eq.{examId}&order=set.asc`
- **Columns:** `EXAM_SELECT_COLUMNS`, `ANSWER_KEY_SELECT_COLUMNS`.
- **Success Response (200):** `{ exam: ExamRow, answerKeys: AnswerKeyRow[] }`.
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 404 / null row / invalid UUID | `NOT_FOUND` | "Exam Not Found" card + Back to Exams |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |

### 3. Load Exam Submissions — Paginated Full Rows — EXISTS
- **Method:** `GET` (looped `.range(offset, offset + safePageSize - 1)` with `{ count: "exact" }`, `safePageSize` clamped `1..1000`, default `500`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_FULL_SELECT_COLUMNS}&exam_id=eq.{examId}&order=created_at.desc,id.asc`
- **Service:** **New method** `submissionsService.listExamSubmissionsFullPaginated(examId, pageSize = 500)`.
- **Columns:** `id, exam_id, student_id, set, answers, per_bubble_confidence, score_raw, score_pct, status, flags, warped_image_path, exif_captured_at, created_at, updated_at`.
- **Success Response (200):** `SubmissionsServiceResult<readonly SubmissionRow[]>`.
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

### 4. Load Exam Submissions — Paginated Duplicate Candidates — EXISTS
- **Method:** `GET` (existing `.range()` loop in `submissionsService.listExamSubmissionsPaginated(examId, pageSize = 500)`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_DUPLICATE_CANDIDATE_COLUMNS}&exam_id=eq.{examId}&order=created_at.asc,id.asc`
- **Columns:** `id, exam_id, student_id, status, flags, exif_captured_at, created_at`.
- **Success Response (200):** `SubmissionsServiceResult<readonly DuplicateCandidate[]>`.
- **Error Response:** Same as #3.

### 5. Load Student Roster — Paginated — EXISTS
- **Method:** `GET` (existing `.range()` loop in `submissionsService.listStudentsPaginated(pageSize = 500)`)
- **Path:** `/rest/v1/students?select={STUDENT_SELECT_COLUMNS}&order=section.asc,name.asc,id.asc`
- **Success Response (200):** `SubmissionsServiceResult<readonly StudentRow[]>`.
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` + Retry (NEVER fallback to `EMPTY_STUDENTS`, `BUG-011`) |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |

### 6. Retrieve Private Warped Sheet Signed URL — EXISTS
- **Method:** `POST` (`client.storage.from("warped-sheets").createSignedUrl(warpedImagePath, expiresInSec)`)
- **Path:** `/storage/v1/object/sign/warped-sheets/{warpedImagePath}`
- **Service:** **New method** `submissionsService.createWarpedSheetSignedUrl(warpedImagePath: string, expiresInSec = 3600)`.
- **Validation:** Trim `warpedImagePath`; reject empty/blank or path traversal (`..` / leading `/`) with `VALIDATION_ERROR` before calling SDK. Clamp `expiresInSec` to integer `60..3600` (default `3600`).
- **Request Payload:** `{ "expiresIn": 3600 }`
- **Success Response (200):** `{ ok: true, data: { signedUrl: string, expiresAtMs: number } }` (where `expiresAtMs = Date.now() + expiresInSec * 1000`).
- **Error Response:** Uses parameterized `classifyStorageError(err, "storage_signed_url")` reading `statusCode` before `status` (`BUG-003`):
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 400 (invalid path) | `VALIDATION_ERROR` | Inline placeholder ("Sheet image unavailable") |
  | 401 (inner or outer) | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 (inner or outer) | `RLS_DENIED` | Inline `role="alert"` (NEVER `reportAuthError()`) |
  | 404 / `"Object not found"` | `NOT_FOUND` | Inline placeholder ("Sheet image unavailable") |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | Inline paused message + Retry |
  | 500 | `UNKNOWN_DB_ERROR` | Inline error + Retry |

### 7. Load Cross-Exam Flagged/Rejected Overview (`/review`) — EXISTS
- **Method:** `GET` (looped `.range(offset, offset + safePageSize - 1)` with `{ count: "exact" }`)
- **Path:** `/rest/v1/submissions?select={SUBMISSION_SUMMARY_SELECT_COLUMNS}&status=in.(flagged,rejected)&order=created_at.desc,id.asc`
- **Service:** **New method** `submissionsService.listFlaggedSubmissionsPaginated(pageSize = 500)`.
- **Success Response (200):** `SubmissionsServiceResult<readonly SubmissionSummaryRow[]>`.
- **UI Note:** Cross-exam `/review` pairs these rows with `examsService.loadDashboard()` (or `.exams`) to display per-exam flagged/rejected queues linking directly to `/exams/:id?tab=review`.
- **Error Response:** Same as #3.

### 8. Bubble Click Override & Live Rescore — EXISTS
- **Method:** `PATCH`
- **Path:** `/rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Service:** **New method** `submissionsService.updateSubmissionReview(input)` (strictly validates UUIDs, `answers` len 60, `score_raw` int `0..60`, `score_pct` finite `0..100`, valid `set` or `null`, valid `status`, string[] `flags`).
- **Request Payload:**
  ```json
  {
    "answers": ["A", "B", "...", ""],
    "score_raw": 42,
    "score_pct": 84.0,
    "flags": ["LOW_CONFIDENCE:12"],
    "status": "flagged"
  }
  ```
  *(Omit `warped_image_path`, `per_bubble_confidence`, `exif_captured_at`, `created_at` — clean warped JPEG is strictly immutable!)*
- **Semantics (AC-13):**
  - Clicking choice `C` on item `N` (`1..item_count`) sets `nextAnswers[N - 1] = C` (explicit confirm; NEVER toggles off to blank).
  - Re-scores via `scoreSubmission()` passing `lowConfidenceItems` preserved from existing `LOW_CONFIDENCE:*` flags **excluding `N`**.
  - Promotes `status: "flagged" -> "resolved"` iff `nextFlags.length === 0`.
  - If `INVALID_SET` applies, persists `answers` with `score_raw: 0, score_pct: 0, status: "flagged"` and preserves `INVALID_SET`.
- **Success Response (200):** `SubmissionsServiceResult<SubmissionRow>` (`.single()`).
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 400 / `23514` | `CHECK_VIOLATION` / `VALIDATION_ERROR` | Inline `role="alert"` (preserve prior UI state) |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 404 / `PGRST116` | `NOT_FOUND` | Inline `role="alert"` ("Submission not found. Refresh.") |
  | 409 / `23503` | `FOREIGN_KEY_VIOLATION` | Inline `role="alert"` |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry exact payload |

### 9. Set Picker Override / Assignment — EXISTS
- **Method:** `PATCH` (reuses `submissionsService.updateSubmissionReview(input)`)
- **Path:** `/rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Request Payload:**
  ```json
  {
    "set": "B",
    "score_raw": 45,
    "score_pct": 90.0,
    "flags": [],
    "status": "resolved"
  }
  ```
- **Semantics (AC-16):** Lookup `AnswerKeyRow` via `Map<ExamSet, AnswerKeyRow>` (`SEED-008`). Clears `INVALID_SET`, recomputes against newly selected set's key preserving `answers[]`, `LOW_CONFIDENCE:N` items (`N <= item_count`), and unrelated sheet flags (`DUPLICATE_STUDENT`, `QR_UNREADABLE`, `QR_NO_MATCH`). Promotes `flagged -> resolved` iff `nextFlags.length === 0`.
- **Success / Error Response:** Same as #8.

### 10. Assign Existing Student + Duplicate Re-Detection — EXISTS
- **Method:** `PATCH` (target row via `updateSubmissionReview`) followed by sequential `PATCH` per affected sibling via `applyDuplicateFlags(examId, updates)`
- **Path:** `/rest/v1/submissions?id=eq.{id}&exam_id=eq.{examId}&select={SUBMISSION_FULL_SELECT_COLUMNS}`
- **Target Request Payload:**
  ```json
  {
    "student_id": "uuid",
    "flags": ["DUPLICATE_STUDENT"],
    "status": "flagged"
  }
  ```
  *(Strips `QR_UNREADABLE` & `QR_NO_MATCH`; preserves all other flags; sets `DUPLICATE_STUDENT` if another non-rejected submission in the exam has the same `student_id`; promotes `flagged -> resolved` iff `nextFlags.length === 0`.)*
- **Sibling Reconciliation (`detectDuplicates()` over full paginated exam submissions with target's new `student_id` applied):**
  - Covers **both** newly assigned student (adds `DUPLICATE_STUDENT` + `status: "flagged"` to colliding sibling(s)) AND previously assigned student if reassigned away (removes `DUPLICATE_STUDENT` when remaining non-rejected count drops to 1; promotes `flagged -> resolved` iff `nextFlags.length === 0`).
  - Rejected submissions excluded from collisions.
  - **`BUG-019` Fix Requirement in `applyDuplicateFlags()`:** Use indexed loop `for (let i = 0; i < updates.length; i += 1)`. On `AUTH_REQUIRED` or `PAUSED_OR_UNREACHABLE` `break`, append ALL unattempted trailing entries `updates.slice(i + 1)` onto `failed[]` carrying full canonical `flags`, `status`, and the aborting `classified` error (`BUG-017`, `BUG-019`).
- **Success Response (200):** Target `SubmissionRow` + `{ updated, failed, abortedReason }` for siblings.
- **Error Response:** Same as #8; `23503` on `fk_submissions_student` surfaces `"Selected student no longer exists in the roster."`. Partial sibling failures keep target patch committed and surface inline **Retry Duplicate Sync** forwarding full canonical `{ submissionId, flags, status }` (`BUG-017`).

### 11. Inline Quick-Add Student + Assign — EXISTS
- **Method:** `POST` (reuses `studentsService.createStudent(input)`) → on success executes #10
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at`
- **Request Payload:** `{ "name": "Maria Santos", "section": "SEC-A", "qr_value": "STU-0001" }` (validated via `validateStudentInput()`).
- **Success Response (201):** `StudentsServiceResult<StudentRow>`. Append via `mergeStudentsIntoRoster()`, then execute #10 with `student_id = data.id`.
- **Error Response:**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 400 / `23514` | `VALIDATION_ERROR` / `CHECK_VIOLATION` | Inline field error |
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | 409 / `23505` (`uq_students_qr_value`) | `UNIQUE_VIOLATION` | Inline alert guiding teacher to select existing student from dropdown |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry submit |

### 12. Duplicate Side-by-Side Resolver — **Keep This Scan** — EXISTS
- **Service:** **New method** `submissionsService.resolveDuplicateGroup(input)`:
  ```ts
  {
    examId: string;
    winner: SubmissionRow;
    losers: readonly Pick<SubmissionRow, "id" | "warped_image_path">[];
  }
  ```
- **Pre-selection Helper (read-only recommendation, never auto-deletes):** `pickPreferredDuplicate(candidates)` (`src/domain/scoring.ts:768-776`) — picks latest UTC `exif_captured_at` iff ALL candidates have valid `exif_captured_at`, otherwise latest UTC `created_at`, tie-break `id` ascending.
- **Strict 3-Step Execution Order:**
  1. **Step 1 — Postgres `DELETE` Losers FIRST (atomic single statement):**
     `DELETE /rest/v1/submissions?exam_id=eq.{examId}&id=in.({loserIds})&select=id,warped_image_path`
     - *If Step 1 fails:* ABORT immediately. Do NOT remove any Storage object. Do NOT clear `DUPLICATE_STUDENT` on winner. Return `{ ok: false, error }` (`stage: "db_delete"`).
  2. **Step 2 — Storage `.remove()` Non-Shared Loser Paths (only after Step 1 succeeds):**
     - Collect unique trimmed non-null, non-empty `warped_image_path` values from deleted losers (DB-returned rows), **excluding** `winner.warped_image_path` (shared-path guard).
     - If list is empty: skip `.remove()` cleanly.
     - Else: `client.storage.from("warped-sheets").remove(pathsToRemove)`.
     - *If Step 2 fails:* Classify via `classifyStorageError(err, "storage_remove")` (`BUG-003`). **Do NOT roll back Step 1.** Proceed to Step 3 and return non-blocking `storageWarning` + `failedStoragePaths`.
  3. **Step 3 — Re-check & Reconcile Winner (`public.submissions`):**
     - Fetch fresh remaining non-rejected submissions for `(exam_id, winner.student_id)` (`.eq("exam_id", examId).eq("student_id", winner.student_id).neq("status", "rejected")` paginated or `listExamSubmissionsPaginated(examId)`).
     - If `remainingCount === 1` (winner only): strip `DUPLICATE_STUDENT` preserving all other pre-existing flags (`BUG-017`); promote `status: "flagged" -> "resolved"` iff `nextFlags.length === 0`; persist via `.update({ flags, status }).eq("id", winner.id).eq("exam_id", examId).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`.
     - If `remainingCount >= 2` (concurrent new duplicate arrived): leave `DUPLICATE_STUDENT` intact on winner!
- **Success Response (200):**
  ```ts
  {
    ok: true;
    data: {
      deletedLoserIds: readonly string[];
      winnerSubmission: SubmissionRow | null;
      winnerSyncFailure: DuplicateSyncFailure | null; // canonical { flags, status } for retry
      abortedWinnerReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
      storageRemovedPaths: readonly string[];
      storageFailedPaths: readonly string[];
      storageWarning: SubmissionsServiceError | null;
    };
  }
  ```
- **Error Response (Step 1 failure):**
  | Status | Code | UI Behavior |
  |--------|------|-------------|
  | 401 / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` (no Storage deleted) |
  | 403 / `42501` | `RLS_DENIED` | Inline `role="alert"` (no Storage deleted) |
  | 502 / 503 / 504 / network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry (no Storage deleted) |
  | 500 | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry (no Storage deleted) |

### 13. Rejected Submission Dismiss — EXISTS
- **Service:** **New method** `submissionsService.dismissRejectedSubmission(examId: string, submissionId: string)`.
- **Strict 2-Step Execution Order:**
  1. **Step 1 — Postgres `DELETE` FIRST (guarded by `status = 'rejected'`):**
     `DELETE /rest/v1/submissions?id=eq.{submissionId}&exam_id=eq.{examId}&status=eq.rejected&select=id,warped_image_path` (`.maybeSingle()`)
     - If `data === null`: return `NOT_FOUND` without calling Storage `.remove()` (prevents accidental deletion of a non-rejected or already-deleted row).
     - If DB error: abort cleanly without touching Storage (`stage: "db_delete"`).
  2. **Step 2 — Optional Storage `.remove()`:**
     - Use DB-returned `data.warped_image_path`. If null or blank/whitespace, skip Storage `.remove()` cleanly (`storageRemoved: false, storageWarning: null, failedStoragePath: null`).
     - Otherwise call `client.storage.from("warped-sheets").remove([path])`. On error, classify via `classifyStorageError(err, "storage_remove")` (`BUG-003`), keep DB delete committed, and return warning + `failedStoragePath` for UI retry.
- **Success Response (200):**
  ```ts
  {
    ok: true;
    data: {
      deletedSubmissionId: string;
      storageRemoved: boolean;
      failedStoragePath: string | null;
      storageWarning: SubmissionsServiceError | null;
    };
  }
  ```
- **Error Response (Step 1 failure):** Same as #12 Step 1, plus `NOT_FOUND` if row is absent or no longer `"rejected"`.

### 14. Retry Failed Orphaned Storage Cleanup — EXISTS
- **Method:** `DELETE` (`client.storage.from("warped-sheets").remove(uniqueValidPaths)`)
- **Path:** `/storage/v1/object/warped-sheets`
- **Service:** **New method** `submissionsService.removeWarpedSheets(paths: readonly string[])`.
- **Success Response (200):** `{ ok: true, data: { removedPaths: readonly string[] } }`.
- **Error Response:** Uses `classifyStorageError(err, "storage_remove")` (`BUG-003`): `401` → `reportAuthError()`, `403` → inline `RLS_DENIED`, `502/503/504`/network → paused warning + Retry, other → inline warning + Retry.

### 15. Export Results CSV — MISSING
- **Method / Path:** N/A (Phase 5.3 client-side CSV generator)
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and visible hint text `"Available in Phase 5.3"`.

### 16. Export Marked PDFs — MISSING
- **Method / Path:** N/A (Phase 5.3 `src/workers/pdf.worker.ts` using `pdf-lib` + `computeMarkedSheetOverlayModel()` from `src/domain/markedSheetOverlay.ts`)
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and visible hint text `"Available in Phase 5.3"`.

### 17. Clear Exam Photos / 30-Day TTL Cleanup — MISSING
- **Method / Path:** N/A (Phase 5.3 bulk `warped-sheets` deletion + `PATCH /rest/v1/exams` setting `photos_cleared_at`)
- **Gap Strategy:** Button rendered `disabled` with `aria-disabled="true"` and visible hint text `"Available in Phase 5.3"`. `/settings` remains Phase 5.3 placeholder.

---

## Concurrency, Modal & Error-Handling Contract Obligations (UI ↔ Service Boundary)

- **Sync Ref Mutex (`BUG-013`) + `attemptIdRef` (`BUG-005`, `SEED-006`):** Every mutating Review Queue handler (bubble override, set override, student assign, quick-add, **Keep This Scan**, Dismiss, retries) gates on a synchronous `useRef` mutex alongside `disabled` state and monotonic `attemptIdRef`.
- **Session Pause Ref Sync (`BUG-018`):** Mirror `useAuth().isSessionPaused` into guard refs inside `useEffect`, never unconditionally during render.
- **Modal/Drawer `inert` & Focus Hygiene (`BUG-006`, `BUG-007`, `BUG-008`, `BUG-015`):**
  - Portal `MarkedSheetDrawer` / dialogs to `modalContainer` in `src/App.tsx`.
  - Lift drawer/dialog open boolean to `WorkspaceView` so `[data-app-shell-wrapper]` sets `inert`.
  - Gate `useModalKeyboardGuard` AND capture-phase `keydown` listeners on `!isSessionPaused`.
  - Batch `onOpenChange(false)` with `setIsOpen(false)` and restore trigger focus in post-commit `useEffect` (`!trigger.closest("[inert]")`).
  - Unmount cleanup on `key={examId}` calls `onOpenChange(false)`.
- **Optimistic Patch + Explicit Post-Mutation Refresh Errors (`BUG-012`):** Apply committed server patches to local state immediately; surface any post-mutation refresh failure explicitly (do not silently discard).
- **Zero-Rollback Warnings:** Post-DB-delete Storage cleanup failures (endpoints #12 and #13) leave committed DB state intact and expose inline Retry (#14).
