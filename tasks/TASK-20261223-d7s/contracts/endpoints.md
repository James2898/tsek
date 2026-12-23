# Endpoint Contracts — P5.3: CSV Export, On-Demand Marked PDF Builder & 30-Day Storage TTL / Settings

> Full reconciled rationale, 12-item Pending Reconciliation table, CSV/PDF/WinAnsi/TTL rules, and CSS/error mappings are in `tasks/pending/contract.md`.

## Read `public.exams` (Paginated) — EXISTS

- **Method:** `GET` via PostgREST (`supabase.from("exams").select(EXAM_SELECT_COLUMNS, { count: "exact" }).order("created_at", { ascending: false }).order("id", { ascending: true }).range(offset, offset + pageSize - 1)`)
- **Path:** `public.exams` (`EXAM_SELECT_COLUMNS = "id, title, subject, layout, item_count, photos_cleared_at, created_at"`)
- **Request Payload:** `{ pageSize?: number /* clamped 1..1000, default 500 */ }`
- **Success Response (2xx):** `ExamRow[]` (note: `public.exams` has NO `exam_date` and NO `updated_at` column)
- **Error Response:**
  | Status / Code | Meaning | UI Behavior |
  | --- | --- | --- |
  | `401` / `PGRST301..303` | `AUTH_REQUIRED` | Call `useAuth().reportAuthError()` (`SessionExpiredModal`); never discard loaded state |
  | `403` / `42501` | `RLS_DENIED` | Inline `role="alert"` message; do NOT call `reportAuthError()` |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | Render `PausedDbBanner` with `onRetry` re-running fetch |
  | `500` / other | `UNKNOWN_DB_ERROR` | Inline `role="alert"` with Retry |
- **Gap Strategy:** N/A (active via P1.1 RLS `exams_authenticated_select`).

## Read `public.submissions` (Paginated) — EXISTS

- **Method:** `GET` via PostgREST `.range(offset, offset + pageSize - 1)`
- **Path:** `public.submissions`
- **Variants:**
  - Export/detail full rows: `submissionsService.listExamSubmissionsFullPaginated(examId)` (`SUBMISSION_FULL_SELECT_COLUMNS` including `source_filename`)
  - Photo rows for single exam: `.select("id, warped_image_path", { count: "exact" }).eq("exam_id", examId).not("warped_image_path", "is", null).order("id", { ascending: true }).range(...)`
  - Photo rows global (Settings fallback cross-check): `.select("id, exam_id, warped_image_path", { count: "exact" }).not("warped_image_path", "is", null).order("exam_id", { ascending: true }).order("id", { ascending: true }).range(...)`
- **Request Payload:** `{ examId?: string, pageSize?: number /* clamped 1..1000, default 500 */ }`
- **Success Response (2xx):** `SubmissionRow[]` or `Array<{ id: string; exam_id?: string; warped_image_path: string }>` (DB uses `score_raw`, `score_pct`, `status: "ok" | "flagged" | "resolved" | "rejected"`, `answers` len 60; NO `byte_size` column)
- **Error Response:**
  | Status / Code | Meaning | UI Behavior |
  | --- | --- | --- |
  | `401` / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` |
  | `403` / `42501` | `RLS_DENIED` | Inline `role="alert"` |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + `onRetry` |
  | `500` / other | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |
- **Gap Strategy:** N/A (active via P1.1 RLS `submissions_authenticated_select` + P5.2 `source_filename` migration).

## Read `public.answer_keys` & `public.students` — EXISTS

- **Method:** `GET` via PostgREST (`studentsService` / `submissionsService.listStudentsPaginated()` uses `.range()`; `answer_keys` `.eq("exam_id", examId).order("set", { ascending: true })`)
- **Path:** `public.answer_keys`, `public.students`
- **Request Payload:** `{ examId: string }` (for `answer_keys`), `{ pageSize?: number }` (for `students`)
- **Success Response (2xx):** `AnswerKeyRow[]`, `StudentRow[]`
- **Error Response:** Same PostgREST mapping (`401`/`PGRST301..303` -> `reportAuthError()`, `403`/`42501` -> inline `RLS_DENIED`, `502..504`/network -> `PausedDbBanner`).
- **Gap Strategy:** N/A (active via P1.1 RLS).

## List `warped-sheets` Objects & Byte Sizes — EXISTS

- **Method:** `supabase.storage.from("warped-sheets").list(examId, { limit: 100, offset, sortBy: { column: "name", order: "asc" } })`
- **Path:** Bucket `warped-sheets`, prefix `<exam_id>` (object key `<exam_id>/<submission_id>.jpg`)
- **Request Payload:** `{ examId: string, limit: 100, offset: number, sortBy: { column: "name", order: "asc" } }`
- **Success Response (2xx):** `FileObject[]` — skip folder entries (`entry.id === null`); read `entry.metadata.size` via own-property finite non-negative number check; if missing/invalid, flag `sizeUnavailable = true` (render `"Size unavailable"`). Loop `offset += rows.length` until `rows.length < 100`.
- **Error Response (`classifyStorageError(err, "storage_list")` checking `statusCode` before `status`):**
  | Status / `statusCode` | Meaning | UI Behavior |
  | --- | --- | --- |
  | `401` | `AUTH_REQUIRED` | `reportAuthError()` |
  | `403` | `RLS_DENIED` | Inline `role="alert"` |
  | `404` | `NOT_FOUND` | Treat prefix as 0 objects (empty folder) |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + `onRetry` |
  | `500` / other | `UNKNOWN_DB_ERROR` | Inline `role="alert"` + Retry |
- **Gap Strategy:** N/A (active via P1.1 RLS `warped_sheets_authenticated_select`).

## Download Warped JPEG for PDF Compilation — EXISTS

- **Method:** `supabase.storage.from("warped-sheets").download(warpedImagePath)`
- **Path:** Bucket `warped-sheets`, key `<exam_id>/<submission_id>.jpg`
- **Request Payload:** `{ warpedImagePath: string }` (validated via `isValidWarpedStoragePath()`)
- **Success Response (2xx):** `Blob` (`image/jpeg`, `<= 2_097_152` bytes) -> `ArrayBuffer` (with `FileReader` fallback) -> magic-byte check (`FF D8 FF`) -> transferred to `pdf.worker.ts`
- **Error Response (`classifyStorageError(err, "storage_download")` checking `statusCode` before `status`):**
  | Status / `statusCode` | Meaning | UI Behavior |
  | --- | --- | --- |
  | `401` | `AUTH_REQUIRED` | Abort entire PDF build; call `reportAuthError()`; do NOT download |
  | `403` | `RLS_DENIED` | Abort entire PDF build; inline `role="alert"`; do NOT call `reportAuthError()` |
  | `404` / corrupt bytes | `NOT_FOUND` / invalid JPEG | Emit placeholder page (`"Photo unavailable — see CSV export"`) and warn count; abort build if ALL eligible sheets fail |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | Abort entire PDF build; render `PausedDbBanner` + `onRetry` |
  | `500` / other | `UNKNOWN_DB_ERROR` | Emit placeholder page if transient single sheet or abort on fatal? Lock: abort entire build unless `404`/corrupt JPEG |
- **Gap Strategy:** N/A (active via P1.1 RLS `warped_sheets_authenticated_select`).

## Remove `warped-sheets` Objects (Chunked) — EXISTS

- **Method:** `supabase.storage.from("warped-sheets").remove(chunk)` (chunks of `<= 100` paths; skip empty chunks)
- **Path:** `DELETE /storage/v1/object/warped-sheets` body `{ prefixes: string[] }`
- **Request Payload:** `{ paths: string[] /* deduplicated, validated via isValidWarpedStoragePath() */ }`
- **Success Response (2xx):** `FileObject[]` (deleted entries; missing objects ignored idempotently by Supabase Storage API)
- **Error Response (`classifyStorageError(err, "storage_remove")` checking `statusCode` before `status`):**
  | Status / `statusCode` | Meaning | UI Behavior |
  | --- | --- | --- |
  | `401` | `AUTH_REQUIRED` | Abort immediately; append current chunk + trailing paths to `failedPaths[]`; do NOT clear DB; call `reportAuthError()` |
  | `403` | `RLS_DENIED` | Abort immediately; append current chunk + trailing paths to `failedPaths[]`; do NOT clear DB; inline `role="alert"` |
  | `404` | `NOT_FOUND` | Treat idempotently as already removed |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | Abort immediately; append current chunk + trailing paths to `failedPaths[]`; do NOT clear DB; `PausedDbBanner` / Retry notice |
  | `500` / other | `UNKNOWN_DB_ERROR` | Abort immediately; return `partialResult` with `storageCleared: false` |
- **Gap Strategy:** N/A (active via P1.1 RLS `warped_sheets_authenticated_delete`).

## Clear `submissions.warped_image_path` — EXISTS

- **Method:** `PATCH` via PostgREST (`supabase.from("submissions").update({ warped_image_path: null }).eq("exam_id", examId).not("warped_image_path", "is", null).select("id", { count: "exact" })`)
- **Path:** `public.submissions`
- **Precondition:** Executed ONLY after all `warped-sheets` `.remove()` chunks succeed with zero remaining `failedPaths`.
- **Success Response (2xx):** `{ count: number, data: Array<{ id: string }> }`; preserves `score_raw`, `score_pct`, `answers`, `per_bubble_confidence`, `flags`, `status`, `student_id`, `set`, `source_filename`, `exif_captured_at`.
- **Error Response:** Standard PostgREST mapping; returns `partialResult` with `storageCleared: true, clearedSubmissionRows: 0, photosClearedAt: null` so caller reconciles and retries DB step safely.
- **Gap Strategy:** N/A (active via P1.1 RLS `submissions_authenticated_update`).

## Stamp `exams.photos_cleared_at` — EXISTS

- **Method:** `PATCH` via PostgREST (`supabase.from("exams").update({ photos_cleared_at: nowUtcIso }).eq("id", examId).is("photos_cleared_at", null).select(EXAM_SELECT_COLUMNS).maybeSingle()`)
- **Path:** `public.exams`
- **Precondition:** Executed ONLY after `submissions.warped_image_path = null` succeeds (including 0-photo exams).
- **Success Response (2xx):** `ExamRow` with `photos_cleared_at` populated; if `data === null`, re-read `.eq("id", examId).maybeSingle()` for idempotent concurrent stamp (or `NOT_FOUND` if row deleted).
- **Error Response:** Standard PostgREST mapping; returns `partialResult` with `storageCleared: true, clearedSubmissionRows, photosClearedAt: null`.
- **Gap Strategy:** N/A (active via P1.1 RLS `exams_authenticated_update`).

## PDF Web Worker Protocol (`src/workers/pdf.worker.ts`) — MISSING (P5.3 Deliverable)

- **Method:** `Worker.postMessage` (ES module Worker, `new Worker(new URL("../workers/pdf.worker.ts", import.meta.url), { type: "module" })`)
- **Protocol Version:** `PDF_PROTOCOL_VERSION = 1`
- **Inbound Messages:**
  - `build`: `{ type: "build", protocolVersion: 1, jobId, examTitle, itemCount, pageSize: "A4", layout, answerKeys, pages: PdfBuildPageInput[] }` (transferring non-null `jpegBuffer` `ArrayBuffer`s)
  - `cancel`: `{ type: "cancel", protocolVersion: 1, jobId }` (main thread also calls `worker.terminate()`)
- **Outbound Messages:**
  - `progress`: `{ type: "progress", protocolVersion: 1, jobId, completedPages, totalPages, message: "Building PDF: X / N pages…" }`
  - `done`: `{ type: "done", protocolVersion: 1, jobId, pdfBuffer: ArrayBuffer, pageCount, missingPhotoCount, byteLength }` (transferring `[pdfBuffer]`)
  - `error`: `{ type: "error", protocolVersion: 1, jobId, code: "EMPTY_PAGES" | "PDF_BUILD_FAILED" | "WORKER_ERROR" | "TIMEOUT", message }`
- **Gap Strategy:** Currently disabled in UI (`PHASE_HINTS.PDF_EXPORT`); gated on explicit user approval of `pdf-lib` before installation. On `mobile-readonly`, stays disabled with desktop-only hint.

## CSV Export (`src/domain/csvExport.ts`) — MISSING (P5.3 Deliverable)

- **Method:** Pure synchronous client-side function (no network / no worker)
- **Columns:** `student,section,set,raw_score,percentage,status,q1,...,q{item_count}`
- **Format:** UTF-8 BOM (`\uFEFF`) + RFC 4180 CRLF (`\r\n`, no trailing blank record), quote cells containing `,`, `"`, `\r`, or `\n` (doubling `"` -> `""`).
- **Gap Strategy:** Currently disabled in UI (`PHASE_HINTS.CSV_EXPORT`). Enabled on both `desktop` and `mobile-readonly`, and permanently after `photos_cleared_at`.

## Settings Screen (`src/components/SettingsScreen.tsx`) & `storageTtlService.ts` — MISSING (P5.3 Deliverable)

- **Method:** React screen mounted at `/settings` backed by DI service `createStorageTtlService({ client?: TypedSupabaseClient })`
- **Gap Strategy:** Route `/settings` and rail button already EXIST; `src/App.tsx` renders placeholder card (`"Connects in Phase 5"`) until implemented.
