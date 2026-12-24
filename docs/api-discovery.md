# Tsek Grade — API & Integration Discovery

> **Phase 6 Update (`P6.2`)** — Source of truth for active backend endpoints, Supabase Postgres tables/RLS, Storage bucket contracts, Supabase Auth session lifecycle, client service boundaries, local WASM/PDF worker interfaces, and Vercel Free static hosting rules.
> Updated at the start of each Tier 2 phase before `@integration-contract` generates endpoint contracts.

---

## 1. Current Status (Phase 6 — `P1.1` + `P1.2` + `P2.2` + `P3.2` + `P4.1`–`P4.3` + `P5.1`–`P5.3` + `P6.2` Active; `P6.1` Blocked on P1/P2/P4)

- **Backend-as-a-Service:** Supabase Free (PostgREST Data API + Postgres 17 + RLS + Private Storage + GoTrue Email/Password Auth).
- **Client SDK & Environment Contract:**
  - Package: `@supabase/supabase-js` (`2.120.0`, explicitly user-approved in `P1.1`; zero-dependency TypeScript validators — no `zod`; native History API routing — no router package).
  - Client env vars (declared in `src/vite-env.d.ts`, templated in `.env.example`, secrets kept in gitignored `.env.local`):
    - `VITE_SUPABASE_URL`
    - `VITE_SUPABASE_PUBLISHABLE_KEY` (publishable key only — NEVER `service_role`).
  - Active `P1.1` + `P1.2` client service modules: `src/services/supabaseClient.ts`, `src/services/schemaValidators.ts`, `src/services/postgresErrors.ts`, `src/services/timestamps.ts`, `src/services/database.types.ts`, `src/services/authErrors.ts`, `src/services/authService.ts`.
- **Supabase Auth & Session Lifecycle (`P1.2` ACTIVE):**
  - **Auth mode:** Single seeded teacher Email/Password account (Supabase Dashboard: **User Signups** disabled; no public signup, no OAuth, no password-reset email flow in v1).
  - **SDK Auth Operations (`@supabase/supabase-js` GoTrue client):**
    - `supabase.auth.getSession()` — initial session hydration on boot (`checking` gate before mounting protected views).
    - `supabase.auth.signInWithPassword({ email, password })` — `/login` submit and inline expired-session re-login modal submit.
    - `supabase.auth.onAuthStateChange((event, session) => ...)` — reactive session lifecycle listener (`INITIAL_SESSION`, `SIGNED_IN`, `TOKEN_REFRESHED`, `SIGNED_OUT`).
    - `supabase.auth.signOut()` (with `{ scope: 'local' }` fallback if remote call fails) — explicit workspace Sign Out (sets intentional-sign-out flag before invoking so the inline expired-session modal is NOT triggered).
  - **Paused-DB / Unreachable Detection Heuristic (Supabase Free 7-day inactivity pause):**
    - Triggers on HTTP `503` / `502` / `504`, `AuthRetryableFetchError` (status `0` or `502`/`503`/`504`), or network/fetch/Abort/timeout errors during boot hydration, login, or re-login.
    - Never triggers on auth/client errors (`400`, `401`, `422`, `429`).
    - Renders retryable banner: `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."`
  - **Mid-Session Expired JWT Recovery:**
    - Silent `TOKEN_REFRESHED` updates session in place without unmounting or interrupting work.
    - Unexpected `SIGNED_OUT` (when intentional-sign-out flag is false), failed token refresh, or reported `401` / `PGRST301..303` pauses active workspace actions and opens an inline re-login modal (`role="dialog"`, `aria-modal="true"`) over the still-mounted workspace, preserving in-memory state/queue.
- **Postgres Tables (`P1.1` ACTIVE — schema `public`, RLS enabled, `REVOKE ALL FROM anon`, `TO authenticated` policies):**
  - `public.students` (`id`, `name`, `section`, `qr_value UNIQUE`, `created_at`, `updated_at`) — `BEFORE UPDATE` `set_updated_at()` trigger; index `idx_students_section_name (section, name)`.
  - `public.exams` (`id`, `title`, `subject`, `layout = 'zg60'`, `item_count 1..60`, `photos_cleared_at`, `created_at`) — index `idx_exams_created_at_desc (created_at DESC)`.
  - `public.answer_keys` (`id`, `exam_id FK -> exams ON DELETE CASCADE`, `"set" IN ('A','B','C','D')`, `answers text[]` 1-D length `1..60` subset of `A..D`, `updated_at`) — `UNIQUE (exam_id, "set")`; index `idx_answer_keys_exam_id (exam_id)`.
  - `public.submissions` (`id`, `exam_id FK -> exams ON DELETE CASCADE`, `student_id FK -> students ON DELETE RESTRICT`, `"set" NULL | A..D`, `answers text[]` 1-D length `60`, `per_bubble_confidence jsonb`, `score_raw 0..60`, `score_pct 0..100`, `status IN ('ok','flagged','resolved','rejected')`, `flags text[]`, `warped_image_path`, `source_filename`, `exif_captured_at`, `created_at`, `updated_at`) — non-unique `idx_submissions_exam_student` (allows duplicate scans until teacher resolves), `idx_submissions_student_id`, `idx_submissions_exam_status_created`, partial `idx_submissions_warped_image_not_null`.
- **Storage Bucket (`warped-sheets`):**
  - Private bucket (`public = false`, `file_size_limit = 2097152`, `allowed_mime_types = ['image/jpeg']`).
  - Object path convention: `<exam_id>/<submission_id>.jpg`.
  - `storage.objects` RLS: `SELECT`, `INSERT`, `UPDATE`, `DELETE` `TO authenticated` scoped to `bucket_id = 'warped-sheets'`; zero `anon` policies.
- **Error-Code & Timestamp Contract:**
  - Explicit Postgres SQLSTATE mapping (prototype-safe `Map` / `Object.create(null)` + `Object.hasOwn()`):
    - `23505` → `UNIQUE_VIOLATION` (e.g., duplicate `students.qr_value` or `(exam_id, set)` in `answer_keys`)
    - `23503` → `FOREIGN_KEY_VIOLATION` (e.g., hard-deleting a `Student` referenced by `submissions.student_id` via `ON DELETE RESTRICT`, or nonexistent `exam_id`)
    - `23514` → `CHECK_VIOLATION` (e.g., `item_count` outside `1..60`, `set` outside `A..D`, invalid `status` or `layout`)
    - `42501` → `RLS_DENIED` (unauthenticated/unauthorized `anon` access)
  - UTC `timestamptz` contract: all timestamps (`created_at`, `updated_at`, `photos_cleared_at`, `exif_captured_at`) parsed, formatted, and compared strictly in UTC (never local timezone shifts).

- **Student Roster Client Service (`P2.2` ACTIVE — `src/services/studentsService.ts`):**
  - DI factory pattern matching `authService.ts` (`createStudentsService(deps?: { client?: TypedSupabaseClient })`) returning typed `{ ok: true, data } | { ok: false, error }` results.
  - Operations over `public.students` (table + RLS + indexes + `set_updated_at` trigger `ACTIVE` from `P1.1`; live via PR #6):
    - **List students:** `supabase.from("students").select("id, name, section, qr_value, created_at, updated_at").order("section", { ascending: true }).order("name", { ascending: true })` → `StudentRow[]`.
    - **Create single student (`+ Add Student`):** Validate via `validateStudentInput()`, then `supabase.from("students").insert(payload).select("id, name, section, qr_value, created_at, updated_at").single()` → `StudentRow`.
    - **Apply CSV dry-run diff (`CsvImportModal`):** Non-destructive only (NEVER calls `.delete()` on `students`). Executes `toUpdate` rows via `.update(entry.update).eq("id", entry.studentId).select(...).single()` (handles untrimmed legacy DB rows safely), and executes `toInsert` rows via `.insert(...)` with explicit `23505`/`23514`/`42501` handling and per-entry partial-failure reporting.
  - **PostgREST Error & Auth Escalation Boundary (shared across all PostgREST services):**
    - Merge finite numeric PostgREST response HTTP `status` onto the error payload without stripping non-enumerable `Error` properties before classifying (`toDomainDbError()` / `isPausedOrUnreachableError()`).
    - `401` / `PGRST301..303` → `AUTH_REQUIRED`; signal `useAuth().reportAuthError()` to trigger `SessionExpiredModal` without unmounting workspace.
    - `502`/`503`/`504` / network / fetch / abort errors → detect via `isPausedOrUnreachableError()` and trigger paused-DB recovery (`PAUSED_DB_USER_MESSAGE`).
    - `403` / `42501` → map via `toDomainDbError()` to `RLS_DENIED` inline (do NOT route through `reportAuthError()` / `classifyAuthError()`).
    - `23505` → `UNIQUE_VIOLATION`; `23503` → `FOREIGN_KEY_VIOLATION`; `23514` → `CHECK_VIOLATION`; `PGRST116` → `NOT_FOUND`.

- **Exams, Answer Keys & Submissions Read/Rescore Client Service (`P3.2` ACTIVE — `src/services/examsService.ts`):**
  - DI factory pattern matching `studentsService.ts` (`createExamsService(deps?: { client?: TypedSupabaseClient })`), sharing extracted `mergePostgrestError()` helper, returning typed `{ ok: true, data } | { ok: false, error }` results.
  - Operations over `public.exams`, `public.answer_keys`, `public.submissions`, and read-only `public.students` (all tables + RLS + indexes already `ACTIVE` from `P1.1`; zero new SQL migrations):
    - **Dashboard read (`/exams`):**
      - `exams`: `select("id, title, subject, layout, item_count, photos_cleared_at, created_at").order("created_at", { ascending: false })`
      - `answer_keys`: `select("id, exam_id, set, answers, updated_at")`
      - `submissions`: `select("id, exam_id, student_id, set, score_raw, score_pct, status, flags, warped_image_path, exif_captured_at, created_at, updated_at")`
      - `students` (read-only for Section Progress): reuses `studentsService.listStudents()` (no duplicate query)
    - **Exam detail & key editor read (`/exams/:id`, `/exams/:id/keys`):**
      - `exams`: `.select(...).eq("id", examId).maybeSingle()` (returns `NOT_FOUND` when null)
      - `answer_keys`: `.select(...).eq("exam_id", examId).order("set", { ascending: true })`
      - `submissions`: `.select("id, exam_id, student_id, set, answers, per_bubble_confidence, score_raw, score_pct, status, flags, warped_image_path, exif_captured_at, created_at, updated_at").eq("exam_id", examId).order("created_at", { ascending: false })`
    - **Create exam (`/exams/new`):** Validate via `validateExamInput()`, then `exams.insert({ title, subject, layout: "zg60", item_count }).select(...).single()`.
    - **Update exam metadata / `item_count` (`/exams/:id/keys`):** Validate via `validateExamInput()`, then `exams.update({ title, subject, item_count }).eq("id", examId).select(...).single()`. (Note: `exams` has no `updated_at` column.)
    - **Upsert answer key(s) (`/exams/:id/keys`):** Validate each key via `validateAnswerKeyInput(input, { expectedItemCount })`, then `answer_keys.upsert(rows, { onConflict: "exam_id,set" }).select("id, exam_id, set, answers, updated_at")`.
    - **Batch rescore submissions (after key edit or `item_count` change):** Pure rescore computed via `src/domain/scoring.ts` (preserving `answers[]`, `student_id`, `set`, `status: "resolved"`, and `rejected` rows); persist changed rows via `.update(...).eq("id", row.id).eq("exam_id", examId).select(...).single()` — `key_edit` updates `{ score_raw, score_pct }` only while `item_count_change` updates `{ score_raw, score_pct, flags, status }` — with sequential partial-failure reporting (`updatedCount`, `failed[]`, `abortedReason`) so UI can surface **Retry Rescore** on partial failure without silent success.

- **Web Worker OMR Engine & Batch Scan Persistence Boundary (`P4.1` + `P4.2` + `P4.3` — ACTIVE, live via PR #8 `e3cef1d`):**
  - **Client-Side Web Worker Boundary (`src/workers/omr.worker.ts` + `src/services/scannerClient.ts`):**
    - Dedicated ES module Web Worker (`new Worker(new URL("../workers/omr.worker.ts", import.meta.url), { type: "module" })`), desktop-only (`useDeviceMode().mode === "desktop"`).
    - Lazy-loads `opencv.js` + `zxing-wasm` on first scan (never at app boot); emits progress/state messages (`engine:loading`, `engine:ready`, `engine:error`).
    - Transferable `ArrayBuffer` input per file; bounded concurrency (1–2 files at a time); explicit `cv.Mat.delete()` in `finally` blocks; scoped `URL.revokeObjectURL()` per invocation; Worker `onerror` / `onmessageerror` auto-respawn marking only active in-flight file(s) `WORKER_ERROR`.
    - Magic-byte format detection (`JPEG`, `PNG`, `WebP`, `HEIC`/`HEIF`) using `DataView` / `ArrayBuffer.isView()` (never `instanceof Uint8Array` or file extension alone); HEIC routes through JS HEIC decoder before OpenCV; EXIF Orientation (1–8) + UTC `exif_captured_at` extraction.
    - Data-driven `layouts/zg60.json` (normalized `[0..1]` placeholder geometry until P4 real-PDF calibration in `P6.1`): 4 page corners, Set A–D header boxes, top-right QR region, 3 cols × 4 blocks × 5 questions (60 items) with 4 corner marks per block.
    - Multi-stage QR decode (full warped sheet → cropped top-right QR region → upscaled QR crop) + typed QR-to-student matcher adapter (default exact trimmed match via prototype-safe `Map`; configurable segment extractor ready for P1 in `P6.1`).
    - Outputs clean compressed warped JPEG (`~150–250 KB`, never baked overlays) + 60 raw bubble readings + per-bubble confidences + Set + QR string + flags + `exif_captured_at`.
  - **Per-Sheet Supabase Persistence Service (`src/services/submissionsService.ts` — ACTIVE over existing `P1.1` `warped-sheets` bucket + `public.submissions` table; zero new migrations):**
    - **Storage upload (`warped-sheets`):** Client generates UUID `submissionId` (`crypto.randomUUID()` with fallback); uploads clean warped JPEG Blob (`image/jpeg`, `<= 2 MB`) to `<exam_id>/<submission_id>.jpg` via `supabase.storage.from("warped-sheets").upload(path, blob, { contentType: "image/jpeg", upsert: false })`.
      - Storage error classification reads `statusCode` before `status` (`BUG-003`): `401` → `AUTH_REQUIRED` (`reportAuthError()`), `403` → `RLS_DENIED` (inline), `413` → `PAYLOAD_TOO_LARGE`, `415` → `UNSUPPORTED_MEDIA_TYPE`, `502`/`503`/`504`/network → paused-DB recovery.
    - **Submission insert (`public.submissions`):** Validates via `validateSubmissionInput()`, then `supabase.from("submissions").insert(row).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`.
      - Immediate per-sheet persistence as each sheet completes (never waiting for batch end).
      - `QR_UNREADABLE` / `QR_NO_MATCH` still upload clean warped JPEG and insert `status = "flagged"`.
      - Rejected sheets (`UNREADABLE_FILE`, `WORKER_ERROR`, `MARKS_NOT_FOUND`) do NOT upload invalid JPEGs; persisted with `warped_image_path: null` and `status = "rejected"`.
      - Best-effort rollback: if Storage upload succeeds and DB insert fails, calls `supabase.storage.from("warped-sheets").remove([path])` without masking the primary DB error.
    - **Duplicate detection (`DUPLICATE_STUDENT`):** Checks `(exam_id, student_id)` against paginated existing exam submissions (`.range()`) + earlier sheets in the same batch using `detectDuplicates()` from `src/domain/scoring.ts`. When a new scan matches an existing student's submission, flags **both** the newly inserted submission and the prior submission(s) with `DUPLICATE_STUDENT` (`status = "flagged"`, updating prior rows via `.update({ flags, status: "flagged" }).eq("id", priorId).eq("exam_id", examId)`).

- **Phase 5 Review, Signed URL Retrieval & Resolution Service Boundary (`P5.1` + `P5.2` — ACTIVE, live via PR #9 `a8aa0ea` over existing `P1.1` `warped-sheets` bucket + `public.submissions` + `public.students` RLS; zero new migrations):**
  - **Private Signed URL Retrieval (`warped-sheets`):**
    - `supabase.storage.from("warped-sheets").createSignedUrl(warpedImagePath, expiresInSeconds)` — authenticated `SELECT` policy already active on `storage.objects` (`bucket_id = 'warped-sheets'`).
    - Storage error classification MUST parameterize `stage` (`storage_signed_url` / `storage_remove` / `storage_upload`) and read `statusCode` before `status` (`BUG-003`): `401` → `AUTH_REQUIRED` (`reportAuthError()`), `403` → `RLS_DENIED` (inline), `404` / `Object not found` → `NOT_FOUND`, `502`/`503`/`504`/network → paused-DB recovery.
    - Never modifies or overwrites clean warped JPEGs in `warped-sheets`.
  - **Paginated Submission Reads for Results & Review Queue:**
    - Per-exam paginated fetch via `submissionsService.listExamSubmissionsFullPaginated(examId)` (`.range()`) and paginated student roster via `submissionsService.listStudentsPaginated()` / `studentsService.listStudents()` (never silently truncating at PostgREST 1,000-row cap).
    - Cross-exam flagged/rejected listing (for `/review` route, if accessed directly) paginated via `.range()` on `public.submissions` filtered by `status.in.(flagged,rejected)`.
  - **Submission Review Overrides (`public.submissions` `UPDATE` — authenticated policy active):**
    - Bubble override, Set assignment/override, or Student assignment updates `answers` / `set` / `student_id` / `score_raw` / `score_pct` / `flags` / `status` via `.update(patch).eq("id", submissionId).eq("exam_id", examId).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`.
    - Bubble override updates `answers[itemIndex]`, clears that item's flag (`BLANK_ITEM:N` / `MULTI_FILL:N` / `LOW_CONFIDENCE:N`), recalculates `score_raw` and `score_pct` against current key (`1..item_count`), and transitions `flagged → resolved` when `nextFlags.length === 0`.
    - Manual Student assignment (including after inline `studentsService.createStudent()` quick-add) clears `QR_UNREADABLE` / `QR_NO_MATCH`, re-runs `detectDuplicates()` across non-rejected submissions for the exam (for both newly assigned and previously assigned students), and persists canonical `{ flags, status }` patches for all affected sibling rows (including trailing unattempted items on early-break partial failures).
  - **Duplicate Resolution (**Keep This Scan**) & Rejected Dismiss (`public.submissions` `DELETE` + `warped-sheets` `.remove()` — authenticated policies active):**
    - **Strict DB-first ordering:** Delete losing/rejected row(s) from `public.submissions` first (`.delete().eq("id", id).eq("exam_id", examId)`).
    - Only AFTER DB delete succeeds, remove non-null/non-empty `warped_image_path` from `warped-sheets` via `supabase.storage.from("warped-sheets").remove([path])` (with shared-path guard: never delete a path equal to the winner's `warped_image_path`).
    - For duplicate resolution: after loser deletion, re-check remaining non-rejected submissions for that `student_id`; clear `DUPLICATE_STUDENT` on the winner iff no collision remains (preserving other pre-existing flags), transitioning `flagged → resolved` iff `nextFlags.length === 0`.
    - Post-DB-delete Storage cleanup failures are surfaced as non-blocking inline warnings without reverting the committed DB state.

- **Phase 5 Exports, Marked PDF Web Worker & 30-Day Storage TTL / Settings Boundary (`P5.3` — ACTIVE, live via PR #10 `a3e072a` over existing `P1.1` `warped-sheets` bucket + `public.exams` + `public.submissions` + `public.students` RLS; zero new migrations):**
  - **Client-Side Web Worker PDF Compiler (`src/workers/pdf.worker.ts` + `src/services/pdfExportClient.ts`):**
    - Dedicated lazy ES module Web Worker (`new Worker(new URL("../workers/pdf.worker.ts", import.meta.url), { type: "module" })`), desktop-only (`useDeviceMode().mode === "desktop"`), powered by `pdf-lib` (`^1.17.1`, installed).
    - Consumes clean warped JPEG bytes fetched from `warped-sheets` (via `supabase.storage.from("warped-sheets").createSignedUrl()` or `.download()`, reusing `classifyStorageError` with `statusCode` before `status`), current `AnswerKeyRow[]`, `StudentRow[]`, and `DEFAULT_ZG60_LAYOUT`.
    - Reuses zero-DOM `computeMarkedSheetOverlayModel()` + `projectZg60BubbleGeometry()` from `src/domain/markedSheetOverlay.ts` to burn fresh translucent overlays + top header banner (WinAnsi-safe) + diagonal `NEEDS REVIEW` watermark on `flagged` pages.
    - Streams per-page progress (`Building PDF: X / N pages…`), supports cancellation, revokes scoped Blob/Object URLs cleanly, and outputs compiled PDF `ArrayBuffer`/`Blob`.
  - **Storage Usage Metering (`warped-sheets` `storage.list` + paginated `public.exams` / `public.submissions` — authenticated `SELECT` RLS active):**
    - Reads paginated `public.exams` (including `created_at`, `photos_cleared_at`) and paginated `public.submissions` with non-null `warped_image_path` (`.range()`).
    - Lists per-exam folders in `warped-sheets` via paginated `supabase.storage.from("warped-sheets").list(examId, { limit, offset })` to aggregate exact `metadata.size` bytes against the 1 GB Supabase Free quota (`STORAGE_QUOTA_BYTES = 1_000_000_000` in `src/services/storageTtlService.ts`), falling back to `"Size unavailable"` if `metadata.size` is absent.
    - Zero new SQL migrations or RPCs required.
  - **Manual Finalize & Clear Photos + 30-Day UTC Auto-Purge (`warped-sheets` `.remove()` + `public.submissions` `UPDATE` + `public.exams` `UPDATE` — authenticated policies active):**
    - **Safe purge ordering per exam:**
      1. Paginate non-null `warped_image_path` rows for `exam_id` + paginated `warped-sheets` `.list(examId)` to collect all object paths (including orphaned files).
      2. Chunked `supabase.storage.from("warped-sheets").remove(chunk)` — aborts before DB mutation on Storage error (`classifyStorageError` reading `statusCode` before `status`).
      3. Only AFTER Storage removal succeeds, clear `public.submissions.warped_image_path = null` (`UPDATE ... WHERE exam_id = ? AND warped_image_path IS NOT NULL`) preserving all scores, answers, flags, status, student_id, and set.
      4. Set `public.exams.photos_cleared_at = nowUtcIso` (`UPDATE ... WHERE id = ? AND photos_cleared_at IS NULL`).
    - Returns structured `partialResult` on multi-step failures so UI reconciles committed steps and keeps remaining cleanup retryable.
    - 30-day auto-purge runs non-blocking once per desktop workspace entry (`mode === "desktop"` only, strict UTC `nowUtcMs - examCreatedUtcMs > 30 * 86_400_000`).

---

## 2. Planned Phase 1–6 Integration Boundaries

Derived from [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md) §6–§7 and [docs/implementation-plan.md](./implementation-plan.md):

| Boundary | Planned Phase | Target Layer / Technology | Status | Notes |
|---|---|---|---|---|
| **Supabase Postgres + RLS** (`students`, `exams`, `answer_keys`, `submissions`) | Phase 1 (`P1.1`) | `supabase/migrations/` + `src/services/` + Postgres RLS / `CHECK` / `FK` | `ACTIVE` | Live via PR #3 (`2b68451`). Anon role receives 0 rows and `401/403` (`42501`); explicit handling for `23505`, `23503`, `23514`, `42501`; UTC `timestamptz`. |
| **Supabase Storage (`warped-sheets`)** (private bucket, ~150–250 KB clean warped JPEGs, signed URL reads, loser/rejected `.remove()`, 1 GB usage listing, 30-day TTL purge) | Phase 1 (`P1.1` bucket/RLS), Phase 4 (`P4.3` upload), Phase 5 (`P5.1`–`P5.2` signed URLs + delete, `P5.3` usage + TTL) | `supabase/migrations/` + `src/services/submissionsService.ts` + `src/services/storageTtlService.ts` + Storage RLS | `ACTIVE` | Bucket & `storage.objects` RLS live via PR #3 (`2b68451`); per-sheet `<exam_id>/<submission_id>.jpg` upload + rollback live via PR #8 (`e3cef1d`); signed URLs + DB-first loser/rejected delete live via PR #9 (`a8aa0ea`); usage listing + chunked TTL purge live via PR #10 (`a3e072a`). |
| **Supabase Auth** (Email/Password single teacher session, JWT refresh, paused-DB detection) | Phase 1 (`P1.2`) | `src/services/authService.ts` + `src/components/AuthProvider.tsx` + `@supabase/supabase-js` | `ACTIVE` | Live via PR #4 (`448c982`). Single seeded teacher account; `/login`, `AuthGuard`, paused-DB banner, and inline `SessionExpiredModal`. |
| **Student Roster Client Service (`public.students`)** (list, single insert, non-destructive CSV diff upsert) | Phase 2 (`P2.2`) | `src/services/studentsService.ts` + `src/domain/rosterCsv.ts` | `ACTIVE` | Live via PR #6 (`045aae1`). Reuses `P1.1` `public.students` table/RLS and `P2.1` pure CSV engine (`src/domain/rosterCsv.ts`); updates by `entry.studentId`; zero deletes. |
| **Exams, Answer Keys & Submissions Read/Rescore Service (`public.exams`, `public.answer_keys`, `public.submissions`)** | Phase 3 (`P3.2`) | `src/services/examsService.ts` + `src/domain/scoring.ts` | `ACTIVE` | Reuses `P1.1` tables/RLS/indexes (zero migrations); dashboard read, exam CRUD, key upsert (`exam_id,set`), and batch auto-rescore with partial-failure recovery. |
| **Client-Side Web Worker OMR Engine & Per-Sheet Persistence** (`opencv.js` WASM, `zxing-wasm`, JS HEIC decoder, `layouts/zg60.json`, `submissionsService.ts`) | Phase 4 (`P4.1`, `P4.2`, `P4.3`) | `src/workers/omr.worker.ts` + `src/workers/omrPipeline.ts` + `src/services/scannerClient.ts` + `src/services/submissionsService.ts` | `ACTIVE` | Live via PR #8 (`e3cef1d`). Desktop browsers only (`useDeviceMode().mode === "desktop"`); per-sheet processing with `cv.Mat.delete()` cleanup and immediate `warped-sheets` + `submissions` persistence. |
| **Phase 5 Review, Signed URL Retrieval & Resolution Service** (`createSignedUrl`, bubble/set/student override PATCH, DB-first duplicate loser / rejected delete + Storage `.remove()`) | Phase 5 (`P5.1`, `P5.2`) | `src/services/submissionsService.ts` + `src/services/studentsService.ts` + `src/domain/scoring.ts` | `ACTIVE` | Live via PR #9 (`a8aa0ea`). Reuses `P1.1` tables/RLS/bucket (zero migrations); desktop-only mutations, mobile read-only signed URL viewing; DB-first delete ordering with shared-path guard. |
| **Client-Side Web Worker PDF Compiler & Storage TTL Service** (`pdf-lib` on-demand marked sheet compilation, `/settings` 1 GB meter, manual Clear Photos & 30-day UTC auto-purge) | Phase 5 (`P5.3`) | `src/workers/pdf.worker.ts` + `src/services/pdfExportClient.ts` + `src/services/storageTtlService.ts` + `src/domain/csvExport.ts` | `ACTIVE` | Live via PR #10 (`a3e072a`). Desktop browsers only for PDF & cleanup; disabled with tooltip after manual Clear Photos or 30-day TTL; CSV export stays permanently enabled. |
| **Vercel Free Static Hosting, WASM MIME & Mobile Read-Only E2E** (`vercel.json`, `docs/deployment-guide.md`, `P6.2`) | Phase 6 (`P6.2`) | `vercel.json` + `src/deployConfig.test.ts` + `src/App.deviceGating.e2e.test.tsx` | `ACTIVE` | Single primary hosting config (`vercel.json`) with `/assets/(.*)\.wasm` MIME + immutable cache, `/((?!assets/).*)` SPA rewrite, safe baseline headers (no COOP/COEP or breaking CSP), and full-route desktop/768px/mobile gating verification. `P6.1` real-photo calibration remains blocked on teacher P1/P2/P4 files. |

---

## 3. Missing-API UI Policy (Gap-Handling Default)

Whenever a UI feature depends on an endpoint, table, bucket, or worker boundary that is `MISSING` or `PENDING`:

1. **Disable the control:** Render the relevant UI trigger/action in an explicit disabled state.
2. **Explain clearly:** Display a concise, user-facing hint explaining why the action is unavailable (never fail silently).
3. **Never silently mock:** Do not fabricate fake backend responses or bypass missing contracts without explicitly documenting the gap in the phase's integration contract.
