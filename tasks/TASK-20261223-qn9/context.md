# Context Bundle — P5.1 + P5.2 (Dynamic Marked Sheet Overlay, Results Tab, Inspector Drawer, Review Queue & Duplicate Side-by-Side Resolver)

## Relevant Files
| File | Why It's Relevant |
|------|------------------|
| `layouts/zg60.json` | Defines `canonicalSize` (`1200x1553`), page-normalized `setBoxes`/`qrRegion`/`headerRegion`/`pageCornerMarks`, 12 block specs with block-local `questions[].bubbles[A..D]`, and `thresholds`; currently `calibrated: false` (`placeholder_pending_p4`). |
| `src/domain/zg60Layout.ts` | Exports `DEFAULT_ZG60_LAYOUT`, `validateZg60Layout()`, and layout geometry types (`Zg60Layout`, `Zg60BlockSpec`, `BlockBubbleSpec`, `BubbleSpec`, etc.). |
| `src/domain/scoring.ts` | Exports `scoreSubmission()`, `detectDuplicates()`, `pickPreferredDuplicate()`, `computeScorePct()`, `formatItemFlag()`, `parseItemFlag()`, `ITEM_FLAG_CODES`, `SHEET_FLAG_CODES`, `SUBMISSION_FLAG_CODES`, and rescore batch planners. |
| `src/domain/examViewHelpers.ts` | Exports hoisted `EMPTY_*` fallbacks, `PHASE_HINTS`, `EXAM_SETS`, `ANSWER_CHOICES`, `GRID_COLUMNS`, KPI/breakdown helpers, and UTC/score formatters. |
| `src/domain/omrProtocol.ts` | Defines `PerBubbleConfidenceMap` (`Record<string, { A, B, C, D }>`) and `BubbleConfidenceEntry`. |
| `src/domain/rosterHelpers.ts` | Exports `EMPTY_STUDENTS`, `sortStudents()`, `compareStudents()`, `filterStudents()`, `mergeStudentsIntoRoster()`. |
| `src/domain/scanQueueHelpers.ts` | Defines `ScanQueueItem` and `QUEUE_STAGE_LABELS` pill-class map (pattern reference for status pills). |
| `src/services/database.types.ts` | Exports `WARPED_SHEETS_BUCKET`, `WARPED_SHEET_MAX_BYTES`, `RAW_SUBMISSION_ANSWER_COUNT`, `*Row`/`*Insert`/`*Update` aliases (`StudentRow`, `ExamRow`, `AnswerKeyRow`, `SubmissionRow`), and enum unions. |
| `src/services/schemaValidators.ts` | Exports `validateStudentInput()`, `validateExamInput()`, `validateAnswerKeyInput()`, `validateSubmissionInput()`, and enum type guards (`isExamSet`, `isAnswerChoice`, `isSubmissionStatus`, `isExamLayout`). |
| `src/services/postgrestError.ts` | Shared `POSTGREST_AUTH_CODES`, `mergePostgrestError()`, `readErrorNameCrossRealm()`, `readNumericStatus()`, `readOwnStringProp()`. |
| `src/services/postgresErrors.ts` | SQLSTATE mapper (`23505`, `23503`, `23514`, `42501`, `PGRST301..303`) and `toDomainDbError()`. Contains deferred `BUG-003` ordering for Storage errors. |
| `src/services/timestamps.ts` | Strict UTC `timestamptz` helpers (`parseUtcTimestamp`, `isValidUtcTimestamp`, `toUtcDateKey`, `compareUtcTimestamps`, `toUtcIsoString`). |
| `src/services/submissionsService.ts` | Existing `SubmissionsService` for paginated reads, Storage upload/rollback (`warped-sheets`), `persistScannedSheet()`, `applyDuplicateFlags()`, `generateSubmissionId()`, and `classifyStorageError()` (`statusCode` before `status`). |
| `src/services/examsService.ts` | Existing `ExamsService` (`loadDashboard`, `getExamDetail`, `createExam`, `updateExam`, `upsertAnswerKeys`, `rescoreSubmissions`) and `*_SELECT_COLUMNS` constants. |
| `src/services/studentsService.ts` | Existing `StudentsService` (`listStudents`, `createStudent`, `applyRosterDiff`) and `STUDENT_SELECT_COLUMNS`. |
| `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` | Confirms `public.submissions` and `storage.objects` (`warped-sheets`) already grant authenticated `SELECT`, `INSERT`, `UPDATE`, and `DELETE` RLS policies — zero new SQL migrations required. |
| `src/App.tsx` | History routing host, `[data-app-shell-wrapper]` `inert` aggregation, `[data-modal-portal-root]` portal container, `pendingReviewCount` state, desktop-only `/review` guard, and current `/review` placeholder card. |
| `src/lib/router.ts` | Already parses `/review`, `/exams/:id?tab=...`, and `/exams/:id/keys`; `navigateTo()`, `parseLocationRoute()`, `subscribeNavigation()`. |
| `src/lib/navigation.ts` | Already marks `"review"` as `desktopOnly: true` and hides it on mobile via `getVisiblePrimaryNavItems()`. |
| `src/components/AppShell.tsx` | Renders topbar Bell button (`pendingReviewCount` badge) and left rail `"review"` nav button (`z-index: 30`, tooltips `40`). |
| `src/components/ExamsDashboardScreen.tsx` | Currently disables "Open Review Queue" (`PHASE_HINTS.REVIEW_QUEUE`) and "Clear Exam Photos" (`PHASE_HINTS.PHOTO_CLEANUP`); emits `onPendingReviewCountChange(kpis.needsReviewCount)`. |
| `src/components/ExamDetailScreen.tsx` | Currently disables `"Results (Phase 5)"` tab, `"Results & Sheet Overlays"`, `"Review Queue"`, and P5.3 Export/Cleanup buttons; needs `studentsService`, `modalContainer`, and modal open callback threaded from `App.tsx`. |
| `src/components/StudentsScreen.tsx` | Reference inline **Add Student** form (`validateStudentInput`, `createStudent`, `addInFlightRef`, `addAttemptIdRef`, `PausedDbBanner` retry) and `createPortal` + post-`inert` focus restoration pattern. |
| `src/components/CsvImportModal.tsx` | Reference `useModalKeyboardGuard` + idle capture-phase `keydown` guard gated on `!isSessionPaused` (`BUG-007`). |
| `src/components/AnswerKeyImportModal.tsx` | Reference `BUG-007` gated keyboard listener pattern. |
| `src/components/AnswerKeyEditorScreen.tsx` | Reference `key={examId}` + unmount `on*ModalOpenChange(false)` cleanup (`BUG-015`) + post-`inert` `wasOpenRef` focus restore (`BUG-008`) + `saveInFlightRef` mutex (`BUG-013`). |
| `src/components/SessionExpiredModal.tsx` | Owns keyboard capture when `isSessionPaused === true`. |
| `src/components/PausedDbBanner.tsx` | Shared free-tier sleeping-DB recovery banner (must re-run failed operation on retry). |
| `src/components/Icons.tsx` | Shared SVG icons (`AlertTriangleIcon`, `ArrowLeftIcon`, `BellIcon`, `FileTextIcon`, `PlusIcon`, `ScanFrameIcon`, `SearchIcon`, `UploadIcon`, `UsersIcon`, `XIcon`). |
| `src/hooks/useDeviceMode.ts` | Capability-based desktop vs `mobile-readonly` detection (`!isMobileDevice`, never viewport width). |
| `src/hooks/useModalKeyboardGuard.ts` | Capture-phase keyboard guard for blocking overlays/modals (must be gated on `!isSessionPaused`). |
| `src/styles/tokens.css` | Sand & Amber frosted primitives including `.overlay-backdrop` (already `justify-content: flex-end` for right-side drawer, `z-index: 60`), `.overlay-backdrop.center`, `.modal-panel`, `.pill-*`, `.alert-*`, `.btn-*`. |
| `src/components/ExamsScreens.css` | Existing layout, KPI, tab (`.set-tabs`, `.set-tab-btn`), table (`.exams-table*`), filter pill (`.exams-filter-pill*`), and answer-key bubble (`.bubble-btn*`) styles. |
| `src/workers/syntheticZg60.ts` | Lines 220–243 show the canonical conversion from block-local `q.bubbles[choice]` coords to page coords via `block.cornerMarks`. |
| `src/components/ExamsFlow.test.tsx` | Lines 534–563 contain the flaky Quick-Start Scan assertion race (`findByText("Total Exams")` resolves during `loadStatus === "loading"` while `exams.length === 0`). |
| `docs/api-discovery.md` | Current Supabase/RLS/Storage/service contract source of truth. |
| `AGENTS.md` | Enforces Single Visual Presenter (`MarkedSheetView`), scoped URL cleanup, prototype-safe lookups, `*Row` aliases, and no-new-packages-without-approval. |

## Reuse Candidates

### 1. Exact Existing Exports / Signatures to Reuse

#### `src/domain/zg60Layout.ts`
- `DEFAULT_ZG60_LAYOUT: Zg60Layout` (backed by `layouts/zg60.json`)
- `validateZg60Layout(candidate: unknown): LayoutValidationResult`
- Types: `Point2D`, `NormalizedRect`, `CornerMarkSpec`, `BubbleSpec`, `BlockBubbleSpec`, `Zg60QuestionSpec`, `Zg60BlockSpec`, `Zg60Thresholds`, `Zg60Layout`, `LayoutValidationResult`
- **Critical Coordinate Contract** (from `layouts/zg60.json` + `src/workers/syntheticZg60.ts:220-243`):
  - `canonicalSize`: `{ widthPx: 1200, heightPx: 1553 }`
  - `pageCornerMarks`, `headerRegion`, `qrRegion`: **page-normalized** `[0..1]` rects (`x, y, width, height`).
  - `setBoxes[A..D]`: **page-normalized** `[0..1]` ellipses (`cx, cy, rx, ry`).
  - `blocks[i].questions[].bubbles[A..D]`: **block-local** `[0..1]` circles (`cx, cy, r`) relative to `blocks[i].cornerMarks`. Convert to page-normalized coords as:
    - `bx0 = block.cornerMarks.topLeft.x`, `by0 = block.cornerMarks.topLeft.y`
    - `bw = block.cornerMarks.topRight.x - bx0`, `bh = block.cornerMarks.bottomLeft.y - by0`
    - `pageCx = bx0 + bubble.cx * bw`, `pageCy = by0 + bubble.cy * bh`
    - `pageRx = bubble.r * bw`, `pageRy = bubble.r * bh`
  - No shared helper exists yet in `src/domain/` for projecting block-local bubble specs to page coords — a small pure helper (e.g., in `src/domain/zg60Layout.ts` or a new overlay helper) should serve both `MarkedSheetView` and tests (keeping `src/workers/syntheticZg60.ts` untouched unless needed).

#### `src/domain/scoring.ts`
- Constants:
  - `ITEM_FLAG_CODES = { BLANK_ITEM, MULTI_FILL, LOW_CONFIDENCE } as const`
  - `SHEET_FLAG_CODES = { INVALID_SET, DUPLICATE_STUDENT, QR_UNREADABLE, QR_NO_MATCH, MARKS_NOT_FOUND, UNREADABLE_FILE, WORKER_ERROR } as const`
  - `SUBMISSION_FLAG_CODES` (spread union of both)
- Functions:
  - `formatItemFlag(code: ItemFlagCode, itemNumber: number): string`
  - `parseItemFlag(flag: string): ItemFlag | null`
  - `computeScorePct(scoreRaw: number, itemCount: number): number`
  - `validateExamDomainFields(input)`
  - `validateAnswerKeyDomain(answers, itemCount)`
  - `scoreSubmission(input: ScoreSubmissionInput): ScoringResult<ScoredSubmission>` — recomputes `INVALID_SET`, all active item flags (`1..itemCount`), `score_raw`, `score_pct`, preserves non-item sheet flags (like `DUPLICATE_STUDENT`, `QR_UNREADABLE`, `QR_NO_MATCH`), preserves `status: "resolved"` when `nextFlags.length === 0`, and skips scoring when `status === "rejected"`.
  - `pickPreferredDuplicate(candidates: readonly DuplicateCandidate[]): DuplicateCandidate | null` — picks latest UTC `exif_captured_at` only if *all* candidates have valid `exif_captured_at`, otherwise latest UTC `created_at`, tie-break `id` ascending.
  - `detectDuplicates(submissions: readonly DuplicateCandidate[]): DuplicateDetectionResult` — ignores `rejected` and null/blank `student_id`; returns `{ groups, updates, all }`; strips `DUPLICATE_STUDENT` and restores `flagged -> ok` when `nextFlags.length === 0` after duplicate loser deletion!
  - `rescoreForAnswerKeyEdit(input)`, `rescoreForItemCountChange(input)`

#### `src/domain/examViewHelpers.ts`
- Hoisted fallbacks: `EMPTY_STUDENTS` (re-exported from `rosterHelpers.ts`), `EMPTY_EXAMS`, `EMPTY_ANSWER_KEYS`, `EMPTY_SUBMISSION_SUMMARIES`, `EMPTY_SUBMISSIONS`
- Constants: `EXAM_SETS`, `ANSWER_CHOICES`, `GRID_COLUMNS`, `PHASE_HINTS`
- Formatters: `formatUtcDateLabel(timestamp)`, `formatScorePct(pct)`
- Pure calculators: `computeDashboardKpis()`, `buildExamRowSummaries()`, `filterExamRowSummaries()`, `computeSectionProgress()`, `computeQueueStorageStats()`, `computeExamDetailStats()`, `computeSetBreakdown()`, `createEmptyDraftSlots()`, `buildDraftMapFromKeys()`, `findMissingItemsInDraft()`
- `PHASE_HINTS` keys to keep disabled for **P5.3**: `CSV_EXPORT`, `PDF_EXPORT`, `PHOTO_CLEANUP`. Keys unlocked in P5.1/P5.2: `RESULTS_VIEW`, `REVIEW_QUEUE`.

#### `src/services/submissionsService.ts`
- `SUBMISSION_DUPLICATE_CANDIDATE_COLUMNS`
- `generateSubmissionId(): string` (non-secure HTTP LAN safe)
- `createSubmissionsService(deps?: { readonly client?: TypedSupabaseClient }): SubmissionsService`
- Existing methods:
  - `listExamSubmissionsPaginated(examId, pageSize?): Promise<SubmissionsServiceResult<readonly DuplicateCandidate[]>>`
  - `listStudentsPaginated(pageSize?): Promise<SubmissionsServiceResult<readonly StudentRow[]>>`
  - `persistScannedSheet(input): Promise<SubmissionsServiceResult<PersistScannedSheetOutput>>`
  - `applyDuplicateFlags(examId, updates): Promise<{ updated, failed, abortedReason }>`
- **Extend here for P5.1/P5.2** (zero new packages, zero new SQL migrations):
  - Signed URL creation: `client.storage.from(WARPED_SHEETS_BUCKET).createSignedUrl(path, expiresInSec)`
  - Submission update (bubble/set/student override, `score_raw`, `score_pct`, `flags`, `status`) with `.eq("id", id).eq("exam_id", examId).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`
  - Duplicate loser delete + Storage `.remove([warped_image_path])` + remaining-group duplicate reconciliation via `detectDuplicates()`
  - Paginated flagged/cross-exam submission listing for `/review` (using `.range()` like `listExamSubmissionsPaginated`)

#### `src/services/examsService.ts`
- Column constants: `EXAM_SELECT_COLUMNS`, `ANSWER_KEY_SELECT_COLUMNS`, `SUBMISSION_SUMMARY_SELECT_COLUMNS`, `SUBMISSION_FULL_SELECT_COLUMNS`
- `SubmissionSummaryRow`
- `createExamsService(deps?: ExamsServiceDependencies): ExamsService`
- Methods: `loadDashboard()`, `getExamDetail(examId)`, `createExam(input)`, `updateExam(examId, update)`, `upsertAnswerKeys(examId, expectedItemCount, keys)`, `rescoreSubmissions(examId, mode, patches)`

#### `src/services/studentsService.ts`
- `STUDENT_SELECT_COLUMNS`
- `createStudentsService(deps?: StudentsServiceDependencies): StudentsService`
- Methods: `listStudents()`, `createStudent(input)` (reuse directly for inline Add Student inside Inspector / Review Queue!), `applyRosterDiff(diff)`

#### Other Reusable Modules
- `src/services/database.types.ts`: `WARPED_SHEETS_BUCKET`, `StudentRow`, `ExamRow`, `AnswerKeyRow`, `SubmissionRow`, `SubmissionUpdate`, `SubmissionStatus`, `ExamSet`, `AnswerChoice`.
- `src/services/schemaValidators.ts`: `validateStudentInput`, `validateSubmissionInput`, `isExamSet`, `isAnswerChoice`, `isSubmissionStatus`.
- `src/services/postgrestError.ts`: `POSTGREST_AUTH_CODES`, `mergePostgrestError`, `readNumericStatus`, `readOwnStringProp`, `readErrorNameCrossRealm`.
- `src/services/timestamps.ts`: `isValidUtcTimestamp`, `toUtcDateKey`, `compareUtcTimestamps`, `toUtcIsoString`.
- `src/components/StudentsScreen.tsx`: inline Add Student form pattern (`validateStudentInput` + `createStudent` + `mergeStudentsIntoRoster` + `PausedDbBanner` retrying submit).
- `src/components/PausedDbBanner.tsx`, `src/components/Icons.tsx`.
- `src/styles/tokens.css`: `.overlay-backdrop` is already styled as a right-aligned backdrop (`z-index: 60`, `justify-content: flex-end`), ready for the Results Inspector Drawer; `.overlay-backdrop.center` + `.modal-panel` for centered modals.

#### Current Disabled/Stubbed Phase 5 Surfaces
- **`ExamsDashboardScreen.tsx`**:
  - Enable: `Open Review Queue` button (lines 617–628, currently `PHASE_HINTS.REVIEW_QUEUE`).
  - **Keep disabled (P5.3)**: `Clear Exam Photos` button (lines 630–641, `PHASE_HINTS.PHOTO_CLEANUP`).
  - Already wired: `onPendingReviewCountChange?.(kpis.needsReviewCount)` (lines 187–189).
- **`ExamDetailScreen.tsx`**:
  - Enable (P5.1): `"Results (Phase 5)"` tab (lines 284–294) and `"Results & Sheet Overlays"` button (lines 422–433), routing to `/exams/${exam.id}?tab=results`.
  - Enable (P5.2): `"Review Queue"` button (lines 435–446), routing to `/review` (optionally `?examId=${exam.id}` if `router.ts` supports it).
  - **Keep disabled (P5.3)**: `"Export Results CSV"` (lines 448–459), `"Export Marked PDFs"` (lines 461–472), `"Clear Exam Photos"` (lines 474–485).
  - Note: `ExamDetailScreenProps` currently lacks `studentsService`, `modalContainer`, and lifted modal/drawer `on*OpenChange` callbacks; thread them from `src/App.tsx`.
- **`src/App.tsx`**:
  - Replace `/review` placeholder card (`WORKSPACE_SECTIONS_MAP.get("review")`, lines 64–75 & 221–237) with desktop-only Review Queue screen; keep mobile fallback redirecting `"review"` → `"exams"` (lines 149–150, 154–157).
  - Keep `/settings` placeholder card (lines 80–90) for P5.3.
- **No new npm packages needed** (`package.json` already has React 19, `@supabase/supabase-js` 2.120.0; SVG overlay over `<img>` uses native platform primitives).

## Patterns to Follow
- **Single Visual Presenter (`AGENTS.md`, `SEED-002`)**: Build ONE pure presentational `MarkedSheetView` component shared across desktop Results Inspector Drawer, desktop Review Queue, desktop Duplicate Side-by-Side Resolver, and mobile read-only sheet view — never duplicate OMR overlay markup, and declare all React hooks unconditionally before any early return.
- **Modal/Drawer Portal + `inert` + Focus Containment (`BUG-006`, `BUG-007`, `BUG-008`, `BUG-015`)**:
  - Mount drawers/modals through `createPortal(..., modalContainer ?? document.body)` targeting `<div ref={setModalContainer} data-modal-portal-root="" />` in `src/App.tsx:282`.
  - Lift drawer/modal open boolean(s) to `WorkspaceView` in `src/App.tsx:242-248` so `[data-app-shell-wrapper]` becomes `inert`.
  - Key route-parameterized screens by `examId` (`src/App.tsx:184,198`) and call `on*ModalOpenChange?.(false)` in `useEffect` unmount cleanup (`AnswerKeyEditorScreen.tsx:454-463`).
  - Gate BOTH `useModalKeyboardGuard(open && isBusy && !isSessionPaused, dialogRef)` AND any idle capture-phase `window` `keydown` listener on `!useAuth().isSessionPaused` (`CsvImportModal.tsx:110-160`, `AnswerKeyImportModal.tsx:97-142`) so `SessionExpiredModal` retains keyboard ownership.
  - Batch `on*ModalOpenChange(false)` synchronously with `setIsOpen(false)` and restore trigger focus in a post-commit `useEffect` tracking `wasOpenRef` (`StudentsScreen.tsx:195-200`, `AnswerKeyEditorScreen.tsx:466-479`). In RTL tests, assert `!trigger.closest("[inert]")` inside `.focus()` spies.
- **Storage Error Handling & Auth Escalation (`BUG-003`, `BUG-009`)**:
  - In `src/services/submissionsService.ts:230-357` (`classifyStorageError`), read `statusCode` **before** `status` via `parseNumericCode` so inner `"401"`/`"403"`/`"404"` are not masked by outer HTTP `400`.
  - Call `useAuth().reportAuthError()` strictly for `AUTH_REQUIRED` (`401` / `PGRST301..303`). Handle `403` / `42501` (`RLS_DENIED`) and `CONFIG_ERROR` inline with `role="alert"`.
  - Parameterize `classifyStorageError` by `stage` (currently hardcoded to `"storage_upload"`) and user message when adding signed-URL (`createSignedUrl`) and Storage deletion (`remove`) operations.
- **Write Concurrency & Post-Mutation State (`BUG-010`, `BUG-012`, `BUG-013`, `BUG-017`)**:
  - Guard all mutating handlers (override save, resolve, delete duplicate loser, inline Add Student) with a synchronous `useRef` mutex (`inFlightRef`) plus monotonic `attemptIdRef`.
  - Wire `PausedDbBanner.onRetry` to re-execute the failed read/write operation while keeping the banner mounted (`isRetrying = true`).
  - Apply committed submission/student patches optimistically to local state and handle `!refreshed.ok` explicitly.
  - Mirror committed props/context booleans (e.g., `isSessionPaused`) into guard refs inside `useEffect`, never unconditionally in the render body (`BUG-018`).
- **Scoped Signed/Object URL Lifecycle (`SEED-004`)**:
  - Track fetched signed URLs per `(submissionId, warped_image_path)` with expiry timestamps and cancel stale fetches via `attemptIdRef`; never wipe unrelated active URLs globally when one sheet fails or closes.
- **Flaky Test Details (`src/components/ExamsFlow.test.tsx:534-563`)**:
  - `findByText("Total Exams")` (line 549) resolves immediately during `loadStatus === "loading"` (KPI labels render before `loadDashboard()` resolves, while `exams` is still `EMPTY_EXAMS`). Thus `screen.getByRole("button", { name: /scan \/ upload sheets/i }).not.toBeDisabled()` (lines 554–556) races against `Promise.all([loadDashboard(), listStudents()])` because `ExamsDashboardScreen.tsx:302` sets `disabled={exams.length === 0}`. Fix by awaiting the loaded state (e.g. `await waitFor(() => expect(...).not.toBeDisabled())` or waiting for `"Midterm Algebra"`).
- **Desktop vs Mobile Gating (`AGENTS.md`)**: Gate editing/resolving/deleting/Add Student via `useDeviceMode().mode === "desktop"` (`!isMobileDevice`), never viewport width. Mobile gets read-only Results + `MarkedSheetView` + read-only Inspector (no override/resolve/delete controls, `/review` redirected to `/exams`).
- **CSS Verification (`LESSON-017`)**: Grep `src/styles/tokens.css` and screen `.css` files before finishing any `.tsx` edit to confirm every class name exists.
- **Fast Refresh & Fallback Hoisting (`SEED-001`, `SEED-003`)**: Export only React components and TS types from `.tsx`; keep helpers/constants in `.ts`; hoist empty fallback arrays/maps to module scope.

## Anti-Patterns Flagged
- `src/services/postgresErrors.ts` line 114–116: `readStatusCode()` reads `status` before `statusCode`, which masks inner `"401"`/`"403"` `StorageApiError` codes behind outer HTTP `400` (`BUG-003`) — do not use `toDomainDbError()` for Storage errors; use `classifyStorageError()`'s `statusCode ?? outerStatus` order instead.
- `src/services/submissionsService.ts` line 230–357: `classifyStorageError()` hardcodes `stage: "storage_upload"` and upload-specific messages — do not reuse blindly for `createSignedUrl` / `remove` without parameterizing stage and message.
- `src/services/submissionsService.ts` line 504–557: `applyDuplicateFlags()` breaks out of the sequential loop on `AUTH_REQUIRED` / `PAUSED_OR_UNREACHABLE` without pushing unattempted trailing items (`updates.slice(i + 1)`) onto `failed[]` (`BUG-019`) — do not replicate this pattern in new duplicate-reconciliation batch loops.
- `src/services/examsService.ts` line 409–425 & 495–499: `loadDashboard()` and `getExamDetail()` issue unbounded `.select()` queries on `submissions` (silent 1,000-row PostgREST truncation per `LESSON-012`) — use `.range()` pagination for new Review Queue / cross-exam queries and document any kept shortcut.
- `src/components/ExamsFlow.test.tsx` line 549–556: asserting `Scan / Upload Sheets` is enabled immediately after `findByText("Total Exams")` races against async dashboard hydration — do not copy this test assertion pattern.

## MEMORY.md Notes
Exhaustive extraction of entries touching P5.1 / P5.2 (React/Vite, Browser/UI/Modals, Security, Supabase/Postgres/Storage, Testing/Verification):
- **SEED-001 (Fast Refresh):** Export only components and types from `.tsx`; put helpers/constants in `.ts`.
- **SEED-002 (Single Presentational Source & Rules of Hooks):** Share one pure presentational `MarkedSheetView` across desktop edit/review and mobile read-only views; declare all hooks unconditionally before early returns.
- **SEED-003 (Hoist Fallback Literals & Declaration Order):** Hoist empty `[]`/`{}`/`new Map()` fallbacks to module scope; declare helper callbacks above hooks that reference them.
- **SEED-004 (Scoped Blob/Object URL Cleanup):** Track created Object/Signed URLs per invocation/item; never call a global `revokeAll()` that breaks concurrent views.
- **SEED-005 (Secure Context Guard):** Guard browser secure-context APIs (`caches`, `crypto.randomUUID()`) for HTTP LAN mobile previews (`generateSubmissionId()` already handles this).
- **SEED-006 (Async Re-entrancy, Keyboard Guards & Scroll Lock):** Guard async handlers with monotonic `attemptIdRef`; suppress global shortcuts while modals/drawers are open; use `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`).
- **SEED-007 (Queue Drain & Parse Safety):** Slice only processed prefixes after async flushes; never fall back to `{}` on malformed JSON.
- **SEED-008 / BUG-004 (Prototype-Safe Lookups & Redirect Validation):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for untrusted keys (headers, QR values, `per_bubble_confidence`, flag maps); validate redirects after `new URL()` parsing.
- **SEED-010 (Postgres Constraints & UTC `timestamptz`):** Mirror UI locks with RLS + `CHECK`/`FK`; handle `23505`/`23503`/`23514` explicitly; parse/format/compare `timestamptz` strictly in UTC.
- **SEED-012 (Public Repo Path Hygiene):** Use repo-relative paths only inside tracked docs/`tasks/`; include `@live-verifier` evidence in pre-PR commit.
- **BUG-002 (Glass Stacking Context):** Explicit `z-index` for sibling overlays/drawers above `backdrop-filter` cards (`rail=30`, `tooltips=40`, `overlay-backdrop=60`).
- **BUG-003 (Storage `statusCode` vs `status`):** Always inspect `statusCode` before `status` for `StorageApiError` / `StorageError`.
- **BUG-005 (Async Race Guards):** Bump `attemptIdRef` before every `await` and validate `isMountedRef` + `attemptId` before committing state.
- **BUG-006 (`aria-modal` Focus Containment):** Background `inert` + initial focus (+ focus restore), not just Escape suppression.
- **BUG-007 (Modal Keyboard Guard vs `SessionExpiredModal`):** Gate BOTH `useModalKeyboardGuard` and idle capture-phase `keydown` listeners on `!useAuth().isSessionPaused`.
- **BUG-008 (Post-`inert` Focus Restoration):** Batch `onModalOpenChange(false)` with `setIsOpen(false)` and restore trigger focus in a post-commit `useEffect`; assert `!trigger.closest("[inert]")` in test spies.
- **BUG-009 (PostgREST Outer Status & 403/42501 Trap):** Merge finite numeric envelope `status` via `mergePostgrestError()`; route strictly `AUTH_REQUIRED` (`401`/`PGRST301..303`) to `reportAuthError()`, handling `403`/`42501` inline as `RLS_DENIED`.
- **BUG-010 (`PausedDbBanner` Retry):** Always wire `PausedDbBanner.onRetry` to re-run the failed read/write callback while keeping the banner mounted with `isRetrying`.
- **BUG-011 (Secondary Query Error Handling):** Never fall back to `EMPTY_*` arrays on `!result.ok` from secondary queries (e.g., `listStudents()` or signed-URL fetch); render inline `role="alert"` + Retry.
- **BUG-012 (Stale State After Failed Post-Mutation Refresh):** Apply committed patches to local state immediately and handle `!refreshed.ok` explicitly (`AUTH_REQUIRED` + warning).
- **BUG-013 (Sync Ref Mutex on Writes):** Guard mutating async handlers with a synchronous `useRef` mutex alongside React `disabled` state and `attemptIdRef`.
- **BUG-014 (File Input Rejection Cleanup):** Not directly triggered unless adding file upload; if any `<input type="file">` is added, clear stale preview and reset `value = ""`.
- **BUG-015 (Route-Param Screen Unmount `inert` Guard):** Key route-parameterized screens with `key={examId}` and reset `on*ModalOpenChange(false)` on unmount/param change.
- **BUG-016 (StrictMode Disposable Client Lifecycle):** Create, subscribe, and dispose owned clients inside the same `useEffect` and cover with `<StrictMode>` tests.
- **BUG-017 (Preserve Canonical Retry Payloads):** Never reconstruct hardcoded flag subsets (`["DUPLICATE_STUDENT"]`) on retries; forward full canonical `flags` and `status`.
- **BUG-018 (No Render-Body Ref Sync):** Mirror `isSessionPaused` into guard refs inside `useEffect`, never unconditionally in render body.
- **BUG-019 (Early-Break Batch Loop):** On early `break` in sequential batch updates, append unattempted trailing items (`updates.slice(i + 1)`) onto `failed[]`.
- **LESSON-007 (Cross-Realm Checks):** Use `ArrayBuffer.isView()` and avoid realm-sensitive `instanceof Error`/`TypeError` around Web APIs under `jsdom`.
- **LESSON-009 (No Speculative Vendor Heuristics):** Keep QR/flag/matching heuristics generic until P6.1 teacher samples arrive.
- **LESSON-012 (PostgREST 1,000-Row Cap):** Paginate queries expected to exceed 1,000 rows via `.range()` (critical for Review Queue and Results).
- **LESSON-013 (Fresh Vite Instance):** Restart or isolate Vite port before `@live-verifier` runs after subagent edits.
- **LESSON-014 (Package Approval):** Do not install packages without explicit approval (+ CVE/alternatives table); none are needed for P5.1/P5.2.
- **LESSON-015 (Local vs Remote Playwright):** Ask whether session is local (headed) or remote (headless) before expecting interactive `/login` in Playwright.
- **LESSON-017 (CSS Class Verification):** Grep `src/styles/tokens.css` and screen `.css` files to confirm every referenced class name exists.
- **Note on `BUG-020` / `LESSON-016`:** Relevant to Web Workers (`omr.worker.ts`, upcoming P5.3 `pdf.worker.ts`); P5.1/P5.2 do not modify workers.
