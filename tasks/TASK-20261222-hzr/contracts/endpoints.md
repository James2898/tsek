# Endpoint Contracts — Desktop Web Worker OMR Engine & Batch Upload (P4.1 + P4.2 + P4.3)

## Load Exam Metadata & Answer Keys — EXISTS
- **Method:** GET (Supabase PostgREST via `examsService.getExamDetail`)
- **Path:** `/rest/v1/exams?id=eq.<exam_id>`, `/rest/v1/answer_keys?exam_id=eq.<exam_id>&order=set.asc`
- **Request Payload:** Query params only (`exam_id` UUID)
- **Success Response (2xx):**
  - `exams`: `ExamRow` (`id`, `title`, `subject`, `layout: "zg60"`, `item_count: 1..60`, `photos_cleared_at`, `created_at`)
  - `answer_keys`: `AnswerKeyRow[]` (`id`, `exam_id`, `set: "A"|"B"|"C"|"D"`, `answers: ("A"|"B"|"C"|"D")[]`, `updated_at`)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | 401 / `PGRST301..303` | Expired/invalid JWT | Call `useAuth().reportAuthError()` → `SessionExpiredModal` |
  | 403 / `42501` | RLS denied | Inline `role="alert"` (never `reportAuthError()`) |
  | 404 / null | Exam not found | Show Exam Not Found card + Back to Exams |
  | 502/503/504 / network | Paused DB / unreachable | `PausedDbBanner` with retry (`isRetrying = true`) |
- **Gap Strategy:** N/A

## Load Existing Exam Submissions (Paginated) — EXISTS
- **Method:** GET (Supabase PostgREST via `submissionsService.listExamSubmissionsPaginated`)
- **Path:** `/rest/v1/submissions?exam_id=eq.<exam_id>&order=created_at.asc,id.asc` with `.range(offset, offset + pageSize - 1)` (`pageSize = 500`, `count: "exact"`)
- **Request Payload:** Query params + `Range` header
- **Success Response (2xx):** `SubmissionRow[]` (`SUBMISSION_FULL_SELECT_COLUMNS`)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | 401 / `PGRST301..303` | Expired/invalid JWT | Call `useAuth().reportAuthError()` → `SessionExpiredModal` |
  | 403 / `42501` | RLS denied | Inline `role="alert"` + Retry (block scanning; never fall back to `EMPTY_SUBMISSIONS`) |
  | 502/503/504 / network | Paused DB / unreachable | `PausedDbBanner` with retry |
- **Gap Strategy:** N/A (client wrapper added in P4.3; zero DB migration)

## Load Student Roster for QR Matching (Paginated) — EXISTS
- **Method:** GET (Supabase PostgREST via `submissionsService.listStudentsPaginated`)
- **Path:** `/rest/v1/students?order=section.asc,name.asc,id.asc` with `.range(offset, offset + pageSize - 1)` (`pageSize = 500`, `count: "exact"`)
- **Request Payload:** Query params + `Range` header
- **Success Response (2xx):** `StudentRow[]` (`STUDENT_SELECT_COLUMNS`), indexed client-side into prototype-safe `Map<string, StudentRow>` keyed by trimmed `qr_value`
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | 401 / `PGRST301..303` | Expired/invalid JWT | Call `useAuth().reportAuthError()` → `SessionExpiredModal` |
  | 403 / `42501` | RLS denied | Inline `role="alert"` + Retry (block scanning; never fall back to `EMPTY_STUDENTS`) |
  | 502/503/504 / network | Paused DB / unreachable | `PausedDbBanner` with retry |
- **Gap Strategy:** N/A (client wrapper added in P4.3; zero DB migration)

## Upload Clean Warped JPEG — EXISTS
- **Method:** POST (Supabase Storage via `supabase.storage.from("warped-sheets").upload(...)`)
- **Path:** `/storage/v1/object/warped-sheets/<exam_id>/<submission_id>.jpg`
- **Request Payload:** Binary JPEG `Blob` (`contentType: "image/jpeg"`, `upsert: false`, `1 <= size <= 2_097_152`, target ~150–250 KB, clean image with zero baked overlays)
- **Success Response (2xx):** `{ path: "<exam_id>/<submission_id>.jpg" }` (only after `validateSubmissionInput()` succeeds)
- **Error Response:** (Check `statusCode` **before** `status` on `StorageApiError`/`StorageError` per `BUG-003`)
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | `statusCode: "401"` (outer often 400) | Expired/invalid JWT | Call `useAuth().reportAuthError()` → `SessionExpiredModal` |
  | `statusCode: "403"` / RLS text | Storage RLS denied | Inline item error (`RLS_DENIED`); never `reportAuthError()` |
  | `statusCode: "409"` | Object path already exists | Inline item error (`UNIQUE_VIOLATION`) |
  | `statusCode: "413"` | File exceeds 2 MB bucket limit | Inline item error (`PAYLOAD_TOO_LARGE`) |
  | `statusCode: "415"` | Non-JPEG MIME type rejected | Inline item error (`UNSUPPORTED_MEDIA_TYPE`) |
  | 502/503/504 / network | Paused DB / unreachable | `PausedDbBanner` with retry; abort DB insert |
- **Gap Strategy:** N/A (never called for `rejected` sheets)

## Delete Orphan Warped JPEG (Rollback) — EXISTS
- **Method:** DELETE (Supabase Storage via `supabase.storage.from("warped-sheets").remove([path])`)
- **Path:** `/storage/v1/object/warped-sheets`
- **Request Payload:** `["<exam_id>/<submission_id>.jpg"]`
- **Success Response (2xx):** Removed object metadata array
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | Any | Rollback failed after DB insert failure | Swallow rollback error, attach `orphanStoragePath`, always surface the primary DB insert error unmasked |
- **Gap Strategy:** N/A

## Insert Scanned Submission — EXISTS
- **Method:** POST (Supabase PostgREST via `submissionsService.persistScannedSheet`)
- **Path:** `/rest/v1/submissions`
- **Request Payload (`SubmissionInsert`, validated by `validateSubmissionInput()`):**
  ```json
  {
    "id": "uuid",
    "exam_id": "uuid",
    "student_id": "uuid | null",
    "set": "A | B | C | D | null",
    "answers": ["string (length 60; '' blank, 'A'..'D' single, 'AC' multi; 60 '' for rejected)"],
    "per_bubble_confidence": { "1": { "A": 0.04, "B": 0.91, "C": 0.03, "D": 0.02 } },
    "score_raw": 0,
    "score_pct": 0,
    "status": "ok | flagged | resolved | rejected",
    "flags": ["string (ITEM_FLAG_CODES:<1..60> or SHEET_FLAG_CODES)"],
    "warped_image_path": "<exam_id>/<submission_id>.jpg | null",
    "exif_captured_at": "2026-12-22T07:00:00.000Z | null"
  }
  ```
- **Success Response (2xx):** `SubmissionRow` (`SUBMISSION_FULL_SELECT_COLUMNS`)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | 400 / `23514` | CHECK constraint violation | Attempt Storage rollback (if uploaded); show constraint-specific message + Retry |
  | 401 / `PGRST301..303` | Expired/invalid JWT | Attempt Storage rollback; call `reportAuthError()` → `SessionExpiredModal` |
  | 403 / `42501` | RLS denied | Attempt Storage rollback; show inline `RLS_DENIED` (never `reportAuthError()`) |
  | 409 / `23505` | Duplicate primary key `id` | Attempt Storage rollback; show inline `UNIQUE_VIOLATION` |
  | 409 / `23503` | Missing `exam_id` or `student_id` FK | Attempt Storage rollback; show inline `FOREIGN_KEY_VIOLATION` |
  | 502/503/504 / network | Paused DB / unreachable | Attempt Storage rollback; show `PausedDbBanner` with retry |
- **Gap Strategy:** N/A (for `rejected` sheets, skip upload, pass `warped_image_path: null`, insert valid `status: "rejected"` row — see `tasks/pending/contract.md` §4.3)

## Update Prior Duplicate Submission(s) — EXISTS
- **Method:** PATCH (Supabase PostgREST via `submissionsService.applyDuplicateFlags`)
- **Path:** `/rest/v1/submissions?id=eq.<prior_id>&exam_id=eq.<exam_id>`
- **Request Payload:** `{ "flags": ["DUPLICATE_STUDENT", "..."], "status": "flagged" }`
- **Success Response (2xx):** Updated `SubmissionRow` (`SUBMISSION_FULL_SELECT_COLUMNS`)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  | --- | --- | --- |
  | 401 / `PGRST301..303` | Expired/invalid JWT | Keep newly inserted row; abort remaining duplicate patches; call `reportAuthError()` |
  | 403 / `42501` | RLS denied | Keep newly inserted row; record in `duplicateSyncFailures[]` with inline warning |
  | 406 / `PGRST116` | Prior row deleted concurrently | Record in `duplicateSyncFailures[]` with inline refresh hint |
  | 502/503/504 / network | Paused DB / unreachable | Keep newly inserted row; stop remaining patches; surface `PausedDbBanner` + retry duplicate sync |
- **Gap Strategy:** N/A

## Client-Side OMR Web Worker — MISSING
- **Method:** `Worker.postMessage` (ES module Web Worker, transferable `ArrayBuffer`s)
- **Path:** `src/workers/omr.worker.ts` ↔ `src/services/scannerClient.ts`
- **Request Payload:** `WorkerInboundMessage` (`init` | `scan` | `cancel` | `dispose`) — see `tasks/pending/contract.md` §3.2
- **Success Response (2xx):** `WorkerOutboundMessage` (`engine:loading` | `engine:ready` | `engine:error` | `scan:result` | `scan:error`) — see `tasks/pending/contract.md` §3.3
- **Error Response:**
  | Status / Event | Meaning | UI Behavior |
  | --- | --- | --- |
  | `engine:error` | WASM load or layout validation failure | Exit loading state; show inline error + Retry |
  | `scan:result` (`outcome: "rejected"`) | `UNREADABLE_FILE` or `MARKS_NOT_FOUND` | Mark queue item `Rejected` with flag; persist `status: "rejected"`, `warped_image_path: null` |
  | `worker.onerror` / `onmessageerror` | Worker crash / clone error | Mark only active `jobId` `WORKER_ERROR`, terminate & respawn fresh Worker, continue queue |
- **Gap Strategy:** Build in P4.1 / P4.2 after user explicitly approves npm packages (`opencv.js` wrapper, `zxing-wasm`, lazy HEIC decoder, optional EXIF parser).

## Data-Driven Layout Geometry (`layouts/zg60.json`) — MISSING
- **Method:** Static JSON import validated by `validateZg60Layout()`
- **Path:** `layouts/zg60.json`
- **Request Payload:** N/A
- **Success Response (2xx):** `Zg60Layout` (`schemaVersion: 1`, `calibrated: false`, `calibrationStatus: "placeholder_pending_p4"`, 4 page corners, Set A–D boxes, top-right QR region, 12 blocks × 5 questions, thresholds)
- **Error Response:** Malformed JSON aborts Worker `init` with `LAYOUT_INVALID` (never runs OMR on corrupt geometry).
- **Gap Strategy:** Create uncalibrated placeholder in P4.2; real-PDF calibration deferred to P6.1.

## Phase 5 Controls (Results, Review Queue, CSV/PDF Export, Clear Photos) — MISSING
- **Method:** Deferred UI / Worker / Storage operations
- **Path:** `/exams/:id` tabs, `/review`, `pdf.worker.ts`, Storage bulk delete
- **Request Payload:** N/A
- **Success Response (2xx):** N/A
- **Error Response:** N/A
- **Gap Strategy:** Render visibly disabled buttons/tabs with `PHASE_HINTS` text (`RESULTS_VIEW`, `REVIEW_QUEUE`, `CSV_EXPORT`, `PDF_EXPORT`, `PHOTO_CLEANUP`). Non-desktop devices show `SCAN_DESKTOP_ONLY`; missing Supabase env shows `SCAN_SUPABASE_UNCONFIGURED`; zero-exam dashboard Quick-Start shows `SCAN_NO_EXAMS`.
