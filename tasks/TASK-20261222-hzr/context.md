# Context Bundle — P4.1 + P4.2 + P4.3: Desktop Web Worker OMR Engine & Batch Upload (PR #8)

## Relevant Files
| File | Why It's Relevant |
|------|------------------|
| `docs/implementation-plan.md` | Authoritative specs & Fail-First RED test matrices for `P4.1`, `P4.2`, `P4.3`, and `P6.1` calibration gate |
| `PROJECT_OVERVIEW.md` | Source of truth for `zg60` anatomy, clean warped JPEG pipeline, scoring/flag rules, and open questions (P1/P2/P4) |
| `docs/workflow.md` | End-to-end batch scan sequence, submission state machine, recovery matrix, and `beforeunload` / Worker crash rules |
| `docs/api-discovery.md` | Active Supabase table/RLS/Storage contracts (`warped-sheets` bucket, `submissions` table, PostgREST error boundary) |
| `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` | Real DDL constraints (`warped-sheets` 2 MB JPEG-only, `submissions` 60-item array, `status` enum, `student_id ON DELETE RESTRICT`, `warped_image_path` non-blank) |
| `src/domain/scoring.ts` | Pure scoring/flagging/duplicate engine to reuse on scan (`scoreSubmission`, `detectDuplicates`, `ITEM_FLAG_CODES`, `SHEET_FLAG_CODES`, `formatItemFlag`) |
| `src/domain/examViewHelpers.ts` | Shared `PHASE_HINTS`, hoisted `EMPTY_*` fallbacks, `GRID_COLUMNS`, KPI/breakdown helpers, and UTC date/score formatters |
| `src/services/database.types.ts` | Canonical `*Row`/`*Insert`/`*Update` aliases, `WARPED_SHEETS_BUCKET`, `WARPED_SHEET_MAX_BYTES`, `WARPED_SHEET_MIME_TYPES`, `RAW_SUBMISSION_ANSWER_COUNT` |
| `src/services/schemaValidators.ts` | `validateSubmissionInput()` (enforces 60-string `answers`, finite JSON `per_bubble_confidence`, valid UTC `exif_captured_at`, non-blank `warped_image_path`) and type guards |
| `src/services/postgrestError.ts` | Shared cross-realm helpers (`POSTGREST_AUTH_CODES`, `mergePostgrestError`, `readErrorNameCrossRealm`, `readNumericStatus`, `readOwnStringProp`) |
| `src/services/postgresErrors.ts` | `toDomainDbError()` SQLSTATE (`23505`/`23503`/`23514`/`42501`) and Storage error mapping (see BUG-003 note in Anti-Patterns) |
| `src/services/authErrors.ts` | `isPausedOrUnreachableError()` and `PAUSED_DB_USER_MESSAGE` (already handles `StorageApiError`/`StorageError` `statusCode` before `status`) |
| `src/services/supabaseClient.ts` | `getSupabaseClient()` / `TypedSupabaseClient` singleton and `SupabaseConfigError` |
| `src/services/examsService.ts` | Reference DI service pattern (`createExamsService`), `SUBMISSION_FULL_SELECT_COLUMNS`, `classifyExamsError`, and `getExamDetail` |
| `src/services/studentsService.ts` | Reuse `studentsService.listStudents()` to match decoded QR values to `StudentRow.id` without duplicating roster queries |
| `src/lib/router.ts` | History API router; already parses `/exams/:id?tab=...` into `parsedRoute.tab` (currently unused by `ExamDetailScreen`) |
| `src/lib/navigation.ts` | Sidebar nav config and capability-based visibility (`desktopOnly` gating) |
| `src/lib/deviceMode.ts` & `src/hooks/useDeviceMode.ts` | Capability-based desktop vs `mobile-readonly` detection (`!isMobileDevice`, pointer/UA, never viewport width alone) |
| `src/hooks/useAuth.ts` | `useAuth()` (`reportAuthError` strictly for `401`/`PGRST301..303`, `isSessionPaused` for modal keyboard guards & scan pausing) |
| `src/hooks/useModalKeyboardGuard.ts` | Reusable modal Escape/shortcut guard (gate on `!isSessionPaused` per BUG-007) |
| `src/components/ExamDetailScreen.tsx` | Host screen for `/exams/:id?tab=scan` — currently renders disabled `Scan / Upload Sheets` button with `PHASE_HINTS.SCAN_UPLOAD` |
| `src/components/ExamsDashboardScreen.tsx` | Hosts the currently disabled Quick-Start Batch Scan banner and `PHASE_HINTS.SCAN_UPLOAD` |
| `src/components/ExamsScreens.css` | Existing styles for exam cards, `.workspace-drop-strip--disabled`, `.set-tabs`, `.phase-actions-grid`, pills, and alerts |
| `src/components/AppShell.tsx` & `src/components/AppShell.css` | Shell stacking layers (`rail` `z-index: 30`, tooltips `40`, `main` `z-index: 1`) |
| `src/styles/tokens.css` | Sand & Amber design tokens, `.glass-card`, `.btn*`, `.pill*`, `.alert-banner`, `.overlay-backdrop` (`z-index: 60`) |
| `src/components/PausedDbBanner.tsx` | Shared retryable banner for Supabase Free 7-day pause recovery |
| `src/components/Icons.tsx` | Inline SVG icon library (`ScanFrameIcon`, `UploadIcon`, `AlertTriangleIcon`, `XIcon`, `ArrowLeftIcon`, etc.) |
| `src/App.tsx` | Route wiring, DI service instantiation (`resolvedExamsService`, `resolvedStudentsService`), and lifted `inert` wrapper (`[data-app-shell-wrapper]`) |
| `src/domain/rosterCsv.ts` | Reference pure byte-decoding module using `ArrayBuffer.isView()` (cross-realm safe per LESSON-007) |
| `src/vite-env.d.ts` | Vite client env typings (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`) |
| `vite.config.ts` | Vite 8 (`^8.4.3`) + Vitest 5 (`^5.1.2`) config — currently has **no** `worker` block and **no** COOP/COEP headers |
| `tsconfig.app.json` & `tsconfig.node.json` | Strict TS configs; `tsconfig.app.json` includes `["ES2022", "DOM", "DOM.Iterable"]` (no `WebWorker` lib yet) |
| `eslint.config.js` | ESLint 9 flat config for `src/**/*.{ts,tsx}` with `globals.browser`, `react-hooks`, `react-refresh` |
| `package.json` | Currently only `@supabase/supabase-js`, `react`, `react-dom` — **zero** CV/QR/HEIC/EXIF packages installed yet |
| `tasks/` | Naming convention is `TASK-YYYYMMDD-<3-char-slug>` (latest: `TASK-20261222-fm3` / `tasks/TASK-20261222-fm3.md`) |

## Reuse Candidates
- `src/domain/scoring.ts` — Reuse directly on every scanned sheet: `scoreSubmission()` (active `1..item_count` window, single-key auto-assign, blank/multi/low-conf flags, preserves all 60 raw answers), `detectDuplicates()` (reconcile `DUPLICATE_STUDENT` across newly saved + existing submissions, UTC `exif_captured_at` tie-breaker), `ITEM_FLAG_CODES`, `SHEET_FLAG_CODES`, `formatItemFlag()`.
- `src/services/database.types.ts` — Reuse `SubmissionRow`, `SubmissionInsert`, `SubmissionUpdate`, `WARPED_SHEETS_BUCKET` (`"warped-sheets"`), `WARPED_SHEET_MAX_BYTES` (`2_097_152`), `WARPED_SHEET_MIME_TYPES` (`["image/jpeg"]`), `RAW_SUBMISSION_ANSWER_COUNT` (`60`), `ExamRow`, `AnswerKeyRow`, `StudentRow`. Never redefine entity interfaces.
- `src/services/schemaValidators.ts` — Reuse `validateSubmissionInput()` before every `submissions.insert()` (note: client-generated `crypto.randomUUID()` `id` is already supported by the validator, matching `<exam_id>/<submission_id>.jpg` path convention).
- `src/services/postgrestError.ts` + `src/services/postgresErrors.ts` + `src/services/authErrors.ts` — Reuse `mergePostgrestError()`, `readErrorNameCrossRealm()`, `readNumericStatus()`, `readOwnStringProp()`, `POSTGREST_AUTH_CODES`, `toDomainDbError()`, `isPausedOrUnreachableError()`, `PAUSED_DB_USER_MESSAGE` for any new submission/storage upload service.
- `src/services/examsService.ts` — Reuse `SUBMISSION_FULL_SELECT_COLUMNS` and `getExamDetail()` + the `create*Service(deps?: { client?: TypedSupabaseClient })` DI factory pattern. Also note `ExamsDashboardScreen.tsx` / `ExamDetailScreen.tsx` already use `StudentsService` and `ExamsService`.
- `src/services/studentsService.ts` — Reuse `listStudents()` to build a prototype-safe `Map<string, StudentRow>` keyed by `qr_value` for matching QR decode results to `student_id` (and flagging `QR_NO_MATCH` when absent).
- `src/services/timestamps.ts` — Reuse `isValidUtcTimestamp()` / `toUtcIsoString()` when normalizing extracted `exif_captured_at` before calling `validateSubmissionInput()`.
- `src/domain/examViewHelpers.ts` — Reuse `EMPTY_ANSWER_KEYS`, `EMPTY_SUBMISSIONS`, `EMPTY_STUDENTS`, `PHASE_HINTS`, `formatScorePct()`, `formatUtcDateLabel()`, `computeExamDetailStats()`, and `computeSetBreakdown()`.
- `src/lib/router.ts` — Reuse `parsedRoute.tab` (already parsed on `/exams/:id?tab=...`) and `navigateTo()` for switching between Overview / Results / Scan tabs.
- `src/hooks/useDeviceMode.ts` & `src/hooks/useAuth.ts` — Reuse `mode === "desktop"` gating for Scan & Upload (both tab/dropzone and Dashboard quick-start), `isSessionPaused` to pause uploads and guard modals, and `reportAuthError()` strictly for `AUTH_REQUIRED`.
- `src/components/PausedDbBanner.tsx` & `src/components/Icons.tsx` — Reuse `PausedDbBanner` (wired to retry the failed upload/DB action, not dismiss) and existing icons (`ScanFrameIcon`, `UploadIcon`, `AlertTriangleIcon`, `XIcon`, `ArrowLeftIcon`).
- Platform / standard-library APIs (before adding dependencies):
  - **Magic-byte detection (JPEG/PNG/WebP/HEIC):** Zero-dependency `Uint8Array` / `DataView` header inspection (`FF D8 FF`, `89 50 4E 47`, `RIFF....WEBP`, ISO-BMFF `ftyp` brands `heic`/`heix`/`hevc`/`hevx`/`mif1`/`msf1`).
  - **Native image decode first:** Try `createImageBitmap()` in modern browsers/Safari (natively handles JPEG/PNG/WebP and EXIF orientation on modern engines, plus HEIC on Safari 17+) before invoking JS/WASM HEIC decoder.
  - **EXIF orientation + `DateTimeOriginal`:** Note `exifr` (~10–22 KB gzip, chunked/offset reading, JPEG+HEIC) or `exifreader` (~4 KB gzip minimal build, JPEG/PNG/WebP/HEIC) avoids fragile custom TIFF/HEIC container parsing (see **Package Options** below; user approval required before `npm install`).
  - **Worker communication / UUID:** Native ES module Web Worker (`new Worker(new URL(..., import.meta.url), { type: "module" })`), transferable `ArrayBuffer`s, and `crypto.randomUUID()` (guard for non-secure HTTP LAN contexts — see `SEED-005`).

## Patterns to Follow
- **DI Service Factory & Discriminated Result Union:** See `src/services/examsService.ts` and `src/services/studentsService.ts` — `create*Service(deps?: { client?: TypedSupabaseClient })` returning `{ ok: true, data } | { ok: false, error }` with explicit `AUTH_REQUIRED` / `PAUSED_OR_UNREACHABLE` / `RLS_DENIED` / `UNIQUE_VIOLATION` / `CHECK_VIOLATION` / `FOREIGN_KEY_VIOLATION` classification.
- **No Unapproved Packages (AGENTS.md + User Global Rule):** `package.json` currently has zero Phase 4 deps. Present the exact package list (and Vite/TS config changes) for explicit user approval before running `npm install`. After install, run `npm ls` and `npm audit` (`LESSON-001`).
- **Vite 8 Web Worker & TS Typing:** Configure `worker: { format: "es" }` in `vite.config.ts` (needed for ES module workers + WASM imports under Vite 8 / Rolldown). Avoid adding `"WebWorker"` directly to `tsconfig.app.json` `"lib"` (clashes with `DOM` globals); use a separate `tsconfig.worker.json` or triple-slash `/// <reference lib="webworker" />` and ensure `npm run typecheck` checks worker code. Only add COOP/COEP headers if a chosen WASM build uses `SharedArrayBuffer`/pthreads — single-threaded `opencv.js` + `zxing-wasm` avoids forcing cross-origin isolation.
- **Clean Warped JPEG Upload-Then-Insert & Rollback Contract:** Storage bucket `warped-sheets` allows `image/jpeg` up to `2_097_152` bytes at path `<exam_id>/<submission_id>.jpg`. Using a pre-generated UUID `id` enables uploading the JPEG first and passing `id` + `warped_image_path` to `submissions.insert()`; if DB insert fails, attempt best-effort `.remove([path])` (or log orphan) so unreferenced blobs don't accumulate.
- **Zero-Migration Reuse:** `public.submissions` and `storage.buckets('warped-sheets')` already exist from `P1.1` with authenticated-only RLS, non-unique `idx_submissions_exam_student`, and partial `idx_submissions_warped_image_not_null`. No SQL migration is needed for v1 P4.
- **Prototype-Safe Lookups & Cross-Realm Byte Checks:** Use `Map` / `Set` / `Object.hasOwn()` for QR lookups, `layouts/zg60.json` maps, flag handling, and error inspection (`src/domain/scoring.ts`, `src/services/schemaValidators.ts`). Use `ArrayBuffer.isView()` as in `src/domain/rosterCsv.ts:177` instead of `instanceof Uint8Array` (`LESSON-007`).
- **Flag & Confidence Contract with `scoreSubmission()`:** Always pass a 60-element string array for `answers` (items `> item_count` preserved, ignored in scoring/flags). Pass `per_bubble_confidence` containing only finite numbers (no `NaN`/`Infinity`). Pass sheet flags using `SHEET_FLAG_CODES` (`QR_UNREADABLE`, `QR_NO_MATCH`, `MARKS_NOT_FOUND`, `UNREADABLE_FILE`, `WORKER_ERROR`, `DUPLICATE_STUDENT`). Remember `exif_captured_at` must be an ISO-8601 string with explicit UTC/offset (`Z` or `±HH:MM`) — raw EXIF `"YYYY:MM:DD HH:MM:SS"` will fail `isValidUtcTimestamp()`.
- **Async Concurrency, Pause & Recovery:** Mirror `CsvImportModal.tsx` / `AnswerKeyEditorScreen.tsx`: monotonic `attemptIdRef`, synchronous `*InFlightRef` mutex, `isMountedRef` checks after every `await`, pausing/resuming gracefully on `AUTH_REQUIRED` without unmounting active queue state, and wiring `PausedDbBanner.onRetry` to re-run the failed operation.
- **Phase 6 Calibration Gate Isolation (`LESSON-009`):** Keep `layouts/zg60.json` geometry coordinates and QR segment matching behind typed adapter interfaces marked as uncalibrated placeholders until real teacher P1/P2/P4 files arrive in P6.1. Do not hardcode speculative ZipGrade QR segment rules.
- **Lightweight Package Options Researched (Not Installed — Needs User Approval):**
  - **QR decoding:** `zxing-wasm` (clean ESM + TS types, Web Worker friendly; keep `.wasm` path resolved via Vite `?url` or asset copy rather than assuming `self.location.href`).
  - **Computer Vision:** `opencv.js` / single-threaded Emscripten WASM wrapper (e.g., `@techstark/opencv-js` or `opencv-js-wasm` with explicit `cv.Mat.delete()` wrappers in `finally`). Prefer single-threaded build to avoid mandatory COOP/COEP (`SharedArrayBuffer`). Verify Vite 8 worker compatibility and exact version/audit before install.
  - **HEIC decoding:** Lazy dynamic-import only when magic bytes indicate HEIC/HEIF and native `createImageBitmap()` fails. `heic-to` (newer `libheif` 1.18+, handles modern iOS profiles better) vs `heic2any` (~1.3 MB min / ~330 KB gz, older `libheif`) vs `libheif-js` (low-level ~1.2–1.5 MB). Always lazy-load inside the Worker or on demand.
  - **EXIF (`Orientation` + `DateTimeOriginal`):** `exifreader` (modular minimal build ~4 KB gz, JPEG/PNG/WebP/HEIC) vs `exifr` (`exifr.pick`, ~10–22 KB gz, chunked offset reading for JPEG/HEIC). Prefer `exifr` or `exifreader` over a hand-rolled TIFF/HEIC `DataView` parser because of iOS HEIC/EXIF edge cases.
- **Component Structure & Styling:** Follow `src/components/ExamsScreens.css` + `src/styles/tokens.css` (`.glass-card`, `.btn-primary`, `.pill-*`, `.alert-banner`). Export only React components and TS types from `.tsx` files (`SEED-001`).

## Anti-Patterns Flagged
- `src/services/postgresErrors.ts` line 114–116 (`BUG-003`): `readStatusCode()` checks `status` before `statusCode`. While lines 178–207 explicitly read `innerStatusCode` for `StorageApiError`/`StorageError` `401`/`403`, any new Storage error handling must ALWAYS read `statusCode` before `status` (e.g., `400` outer wrapping `"401"`/`"403"`/`"409"`/`"413"`/`"415"`). Do not rely on `readStatusCode()` for Storage uploads.
- `src/services/examsService.ts` line 408–409 (`LESSON-012`): `loadDashboard()` issues an unbounded `.select()` on `submissions` (silent 1,000-row PostgREST cap; already flagged with a `shortcut:` comment). Also `getExamDetail()` (line 495–499) and `studentsService.listStudents()` (line 344–348) are unbounded — consider pagination when duplicate-checking or loading large semesters.
- `src/services/authErrors.ts` lines 91–92, 104–105, 177 (`LESSON-007`): Uses realm-sensitive `instanceof Error`, `instanceof DOMException`, and `instanceof TypeError` — do not replicate in Worker/WASM/buffer modules (prefer `readErrorNameCrossRealm()` and `ArrayBuffer.isView()`).
- `src/components/AnswerKeyImportModal.tsx` (`BUG-014`, deferred): Rejecting an invalid/oversized file in `<input type="file">` without clearing prior preview state and resetting `event.target.value = ""` — do not replicate in P4.3 file picker / dropzone.
- `src/App.tsx` line 179 (`BUG-015` risk): `<ExamDetailScreen>` is NOT keyed by `parsedRoute.examId` (unlike `<AnswerKeyEditorScreen key={parsedRoute.examId}>` on line 166). Adding scan queue state, Worker lifecycle, or lifted modal `inert` state to `ExamDetailScreen` without `key={parsedRoute.examId}` and unmount cleanup risks leaking state or leaving `[data-app-shell-wrapper]` stuck `inert`.
- `src/components/ExamDetailScreen.tsx` lines 24–28: Currently ignores `parsedRoute.tab` (and receives no `studentsService` or `scannerClient`), and `src/components/ExamsDashboardScreen.tsx` lines 251–274 hard-disables the Quick-Start Batch Scan banner — update both cleanly when P4.3 ships (keep desktop-only gating intact).
- Raw `Date.parse()` / unnormalized EXIF timestamps: `validateSubmissionInput()` rejects `exif_captured_at` strings lacking explicit `Z` or `±HH:MM`. Do not pass raw EXIF `"YYYY:MM:DD HH:MM:SS"` strings unparsed.

## MEMORY.md Notes
Exhaustive extraction for all downstream agents (`MEMORY.md` read once here):

- **SEED-001 (Fast Refresh):** `.tsx` files export only React components and TS types; place shared helpers/constants in `.ts` modules.
- **SEED-002 (Single Presenter & Hooks Order):** Share one pure presentational renderer across edit/read-only views (for P5 `MarkedSheetView`); declare all React hooks unconditionally before any early returns.
- **SEED-003 (Hoisted Fallbacks & Declaration Order):** Hoist empty fallback collections (`EMPTY_*`) to module scope; declare helper callbacks above hooks that reference them.
- **SEED-004 (Scoped Blob/Object URL Cleanup):** Track `URL.createObjectURL()` refs per invocation/item and revoke ONLY that invocation's URLs on unmount/error — never call a global `revokeAll()` that wipes concurrent active previews.
- **SEED-005 (CacheStorage & Secure Context Guard):** Guard any `caches.open()` / Service Worker WASM caching with `typeof window !== "undefined" && "caches" in window` so HTTP LAN previews (`http://<LAN-IP>:<port>`) degrade gracefully instead of throwing `ReferenceError`. (Also note `crypto.randomUUID()` requires secure context on non-localhost HTTP origins.)
- **SEED-006 (Async Re-entrancy, Modal Keyboard, Scroll Lock):** Guard async event handlers with monotonic `attemptIdRef`; suppress keyboard shortcuts when modals/drawers are open; keep `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`).
- **SEED-007 (Queue Drain Re-entrancy & Parse Failure Safety):** After flushing an async queue, slice only the processed prefix (`queue.slice(snapshotCount)`) — never overwrite an active queue with `[]`. Abort without writing on malformed JSON or unexpected payload shapes.
- **BUG-002 (Glass Stacking Context):** Never port `.app-stage` centering frames; assign explicit `z-index` layers above `.app-shell__main` (`z-index: 1`) / rail (`30` / tooltips `40`) / overlays (`60`) for popovers, drawers, or tooltips next to `backdrop-filter` glass cards.
- **BUG-005 (Async Retry/Probe Race Guards):** Bump `attemptId` before every `await` and on every transition; re-validate `attemptId` + status after `await`; never gate a retry banner on a status the retry itself changes.
- **BUG-006 (`aria-modal` Focus Containment):** Any `aria-modal` dialog needs background `inert` + initial focus + focus restore, not just key suppression.
- **BUG-007 (Modal Keyboard Guard vs Auth Overlay):** Gate every workspace modal's `useModalKeyboardGuard` and capture-phase `window` `keydown` listener on `!useAuth().isSessionPaused` so `SessionExpiredModal` owns keyboard events when session expires mid-scan.
- **BUG-008 (Post-`inert` Focus Restoration):** Restore trigger focus inside a post-commit `useEffect` after parent clears `inert` in the same commit (never synchronously in close handler); assert `!trigger.closest("[inert]")` in unit test spies because `jsdom` ignores `inert`.
- **LESSON-007 (Cross-Realm TypedArray & Error Checks):** Prefer `ArrayBuffer.isView()` over `instanceof Uint8Array`, and avoid realm-sensitive `instanceof Error`/`TypeError` narrowing around Web APIs (`TextDecoder`, Worker buffers, WASM transfers) tested under `jsdom`.
- **BUG-010 (PausedDbBanner Retry Semantics):** Wire `PausedDbBanner.onRetry` to re-execute the failed read/write callback while keeping the banner mounted with `isRetrying = true` (never turn Retry into a dismiss button).
- **BUG-011 (Secondary Query Failure Fallback):** Never fall back to `EMPTY_*` arrays when a secondary service query returns `!result.ok` (e.g., `listStudents()` failing during scan setup); render inline `role="alert"` + Retry (reserve `reportAuthError()` strictly for `AUTH_REQUIRED`).
- **BUG-012 (Stale Diff State After Refresh):** Apply committed patches to local state immediately before refreshing, and handle `!refreshed.ok` explicitly (`AUTH_REQUIRED` escalation + inline warning).
- **BUG-013 (Sync Ref Write Mutex):** Guard mutating async handlers against double-submit / cross-trigger re-entrancy with a synchronous `useRef` mutex (`*InFlightRef`) in addition to disabled state and `attemptIdRef`.
- **BUG-014 (File Input Rejection Reset):** On any `<input type="file">` rejection (oversize, wrong type, decode error), clear prior draft/preview state and filename, and reset `event.target.value = ""` in `onChange` so re-selecting the same filename triggers a fresh upload.
- **BUG-015 (Route-Param Screen `inert` Cleanup):** Key route-parameterized screens that own lifted modal `inert` state by their route param (e.g., `key={examId}`) and clean up `onModalOpenChange(false)` on unmount/param change.
- **SEED-008 & BUG-004 (Prototype-Safe Maps & Redirects):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for untrusted keys (QR strings, layout coords, enum maps); validate redirects only after URL normalization (backslash rejection + same origin + normalized `pathname` doesn't start with `//`).
- **BUG-001 (Favicon / CSP):** Note `index.html` uses `<link rel="icon" href="data:," />` — handle `img-src` before strict Phase 6 CSP.
- **SEED-009 (Auth Seeding):** Seed v1 single teacher via Dashboard/Admin API (not raw `auth.users` SQL).
- **SEED-010 (Postgres Guards & UTC Timestamps):** Mirror UI guards with RLS + `CHECK`/`FK`; handle `23505`/`23503`/`23514` explicitly; parse/compare `timestamptz` strictly in UTC.
- **BUG-003 (Storage Error Status Precedence):** For `StorageApiError` / `StorageError`, always read `statusCode` before `status` so inner `"401"`/`"403"` (or `"413"`/`"415"`) are not masked by outer HTTP `400`.
- **BUG-009 (PostgREST Outer Status & 403/42501 Trap):** Always merge finite numeric PostgREST envelope `status` onto `error` via `mergePostgrestError()` without stripping non-enumerable `Error` properties; NEVER pass `403`/`42501` (`RLS_DENIED`) to `useAuth().reportAuthError()` — only `401`/`PGRST301..303` open `SessionExpiredModal`.
- **LESSON-003 & LESSON-004 (Supabase MCP Migrations):** Rename local migration files to match server-assigned versions and omit redundant `DROP POLICY IF EXISTS` on fresh migrations (P4 requires zero migrations).
- **LESSON-012 (PostgREST 1,000-Row Silent Cap):** Unbounded `.select()` silently truncates at 1,000 rows; paginate via `.range()` or Postgres view/RPC for tables expected to exceed 1,000 rows.
- **SEED-011 & SEED-012 (Repo/PR Hygiene):** Keep tracked docs/`tasks/` strictly repo-relative (no `/home/...` paths); include `@live-verifier`'s final `tasks/TASK-*.md` update before PR; use `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>` instead of `gh pr edit`.
- **LESSON-001 (Dependency & Dev-Server Security):** Run `npm ls` and `npm audit` immediately after installing/upgrading ANY dependency; keep `"dev": "vite"` localhost-only (`"dev:host"` opt-in).
- **LESSON-002 (Handover Timing):** Emit project-tracker Handover Prompt only after PR merge.
- **LESSON-005 (Quota Fallback):** On 429 from a pinned-model subagent, fall back to `self` with the identical brief.
- **LESSON-006 (Worktree `.env.local`):** Copy/link `.env.local` in worktrees before live-verifying Supabase/auth paths.
- **LESSON-008 (Post-PR Retro):** Always offer/run `/retro` immediately after opening a PR.
- **LESSON-009 (No Speculative Vendor Heuristics):** Never hardcode unverified ZipGrade QR segment positions, CSV headers, or calibrated sheet coordinates before P1/P2/P4 teacher files arrive in P6.1.
- **LESSON-010 (PR Plain Explanation):** Include a concise Plain Explanation section at the top of every PR description.
- **LESSON-011 (Auto Branch on `/project-manager`):** Already applied (`feature/p4-omr-worker-scan`).
- **LESSON-013 (Fresh Vite Instance for Live Verify):** Launch a fresh isolated-port Vite instance (or restart dev server) before `@live-verifier` runs after subagent edits.
