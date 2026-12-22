# Context Bundle — P3.1 + P3.2 (PR #7: Pure Scoring Engine + Exams Dashboard & Exam/Answer Key Editor)

## Relevant Files

| File | Why It's Relevant |
|------|------------------|
| `src/services/database.types.ts` | Canonical `Database`, constants (`MIN_ITEM_COUNT=1`, `MAX_ITEM_COUNT=60`, `RAW_SUBMISSION_ANSWER_COUNT=60`), union types (`ExamLayout`, `AnswerChoice`, `ExamSet`, `SubmissionStatus`, `Json`), and `*Row`/`*Insert`/`*Update` aliases for `students`, `exams`, `answer_keys`, and `submissions`. |
| `src/services/schemaValidators.ts` | Zero-dependency prototype-safe type guards (`isExamLayout`, `isAnswerChoice`, `isExamSet`, `isSubmissionStatus`) and input validators (`validateStudentInput`, `validateExamInput`, `validateAnswerKeyInput` with `expectedItemCount`, `validateSubmissionInput`). |
| `src/services/postgresErrors.ts` | Prototype-safe `toDomainDbError()` mapping SQLSTATE `23505`/`23503`/`23514`/`42501`, `PGRST301..303`, HTTP `401`/`403`, and `KNOWN_CONSTRAINTS` (already lists all `exams_*`, `answer_keys_*`, `submissions_*` constraints). |
| `src/services/authErrors.ts` | `isPausedOrUnreachableError()`, `PAUSED_DB_USER_MESSAGE`, and `classifyAuthError()` (note: maps HTTP `403` to `INVALID_CREDENTIALS`, motivating `BUG-009`). |
| `src/services/timestamps.ts` | Strict UTC `timestamptz` utilities (`parseUtcTimestamp`, `isValidUtcTimestamp`, `toUtcEpochMs`, `toUtcIsoString`, `toUtcDateKey`, `compareUtcTimestamps`) for deterministic `exif_captured_at` / `created_at` tie-breaking and 30-day TTL display. |
| `src/services/supabaseClient.ts` | Exports `TypedSupabaseClient`, `SupabaseConfigError`, `resolveSupabaseConfig`, `createSupabaseClient`, `getSupabaseClient`, `resetSupabaseClientForTests`. |
| `src/services/studentsService.ts` | Reference DI PostgREST service pattern (`createStudentsService`), `mergePostgrestError()`, `classifyStudentsError()`, `AUTH_REQUIRED` vs `RLS_DENIED` boundary, and sequential partial-failure batch loop (`applyRosterDiff()`). |
| `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` | Source-of-truth DDL constraints, FKs (`ON DELETE CASCADE` on `answer_keys`/`submissions`→`exams`; `ON DELETE RESTRICT` on `submissions`→`students`), indexes, `set_updated_at()` triggers, and authenticated-only RLS policies. |
| `src/domain/rosterCsv.ts` | Domain module style reference (pure TS, zero UI/IO imports, typed error codes, `readonly` output interfaces, zero vendor speculation per `LESSON-009`). |
| `src/domain/rosterHelpers.ts` | Pure sorting/filtering/empty-constant patterns (`EMPTY_STUDENTS`, `compareCodePointAsc`, `Map`-based merge). |
| `src/lib/router.ts` | Native History API router; `DYNAMIC_EXAM_ROUTE_REGEX` currently matches `/exams/new` as `examId: "new"`, does not match `/exams/:id/keys`, and does not parse `?tab=` for workspace routes. |
| `src/lib/navigation.ts` | `PRIMARY_NAV_ITEMS`, `UTILITY_NAV_ITEMS`, `getNavItem()`, `getVisiblePrimaryNavItems(mode)` (Map-based, prototype-safe). |
| `src/App.tsx` | `WorkspaceView` shell, stubbed `exams`/`exam`/`review`/`settings` cards, DI service props (`authService`, `client`, `studentsService`), Quick-Start banner gating, `data-app-shell-wrapper` `inert` wiring, and `[data-modal-portal-root]`. |
| `src/components/AuthGuard.tsx` | Session gating, `[data-workspace-shell]` `inert` wrapper for `SessionExpiredModal`/mid-session paused overlay, and mobile read-only redirect (currently only redirects `navId === "review"`). |
| `src/components/AuthProvider.tsx` | Exposes `useAuth()` (`isSessionPaused`, `reportAuthError`, `signOut`). |
| `src/components/AppShell.tsx` | Capability-gated left icon rail (desktop) / sticky bottom pill bar (mobile), topbar `+ New Exam` button, `pendingReviewCount` badge, `desktopActions` slot, `ready` flag. |
| `src/components/AppShell.css` | Explicit sibling `z-index` stacking (`rail: 30`, `main: 1`, `tooltip: 40`) and `.app-shell--mobile-readonly` layout. |
| `src/components/StudentsScreen.tsx` | Reference screen pattern: `attemptIdRef` stale-response guard, `isMountedRef`, `inFlightRef`, `PausedDbBanner`, inline `RLS_DENIED` vs `AUTH_REQUIRED` escalation, batched `inert` clear + post-commit focus restore (`BUG-008`). |
| `src/components/StudentsScreen.css` | Reusable Sand/Amber table, toolbar, state-box, form-grid, and field-error styling conventions. |
| `src/components/CsvImportModal.tsx` | Reference modal pattern: `useModalKeyboardGuard(open && isSubmitting && !isSessionPaused, dialogRef)` + idle capture-phase `keydown` listener gated on `!isSessionPaused` (`BUG-007`), `createPortal` target. |
| `src/components/PausedDbBanner.tsx` | Reusable amber sleeping-database banner with `isRetrying` disabled `Retry` button (`BUG-005`). |
| `src/components/Icons.tsx` | Existing SVG icon components (`BrandCheckIcon`, `DashboardGridIcon`, `UsersIcon`, `AlertTriangleIcon`, `FileTextIcon`, `SettingsGearIcon`, `LogOutIcon`, `BellIcon`, `ScanFrameIcon`, `PhoneIcon`, `UploadIcon`, `SearchIcon`, `PlusIcon`, `XIcon`). |
| `src/hooks/useDeviceMode.ts` | Pointer/platform capability hook (`{ mode, isDesktop }`); never gates features on viewport width alone. |
| `src/hooks/useModalKeyboardGuard.ts` | Capture-phase `keydown` guard suppressing `Escape` and outside shortcuts while preserving `Ctrl/Cmd+A/C/V/X/Z` inside dialog. |
| `src/styles/tokens.css` | Option 3 (Sand & Amber) design tokens and frosted primitives (`.glass-card`, `.btn*`, `.pill*`, `.alert-*`, `.input`, `.select`, `.field`, `.overlay-backdrop`, `.modal-panel`, `.status-dot`, `overflow-x: clip`). |
| `preview/ui-draft-login-home.html` | Locked visual prototype for Screen 2 (`/exams` lines 840–1057), Screen 4 (`/exams/new` & `/exams/:id/keys` lines 1139–1191), and Screen 5 (`/exams/:id` lines 1196–1304); CSS lines 418–593. |
| `docs/api-discovery.md` | Currently at **Phase 2 (`P2.2`)** — must be updated for Phase 3 (`P3.2`) before `@integration-contract` writes endpoint contracts. |
| `docs/implementation-plan.md` | Authoritative P3.1 + P3.2 PR #7 spec matrix and fail-first RED test expectations. |
| `PROJECT_OVERVIEW.md` | Source of truth for scoring/flagging/overlay rules (§5), data model (§6), and v1 acceptance criteria (§8). |
| `docs/workflow.md` | State machine (§3), key-edit auto-rescore & `item_count` change rules (§4B, §5), duplicate detection rules (§5). |
| `src/test/authTestHelpers.ts` | Exports `TEST_TEACHER_EMAIL`, `createMockSession()`, `createMockAuthService()`. |
| `src/test/setup.ts` | Imports `@testing-library/jest-dom/vitest` and runs `cleanup()` in `afterEach`. |
| `src/App.test.tsx` | Existing assertions expecting `heading /exams overview/i`, `upload batch`, and `export pdf` on `/exams` — will need updates when `/exams` stub is replaced. |
| `src/lib/router.test.ts` | Unit tests for `validateRedirectTo`, `buildLoginUrl`, `parseLocationRoute`, `getRoutePathForNav` — extend for `/exams/new` and `/exams/:id/keys` (and `?tab=` if added). |
| `src/components/StudentsScreen.test.tsx` | Reference UI test harness (`stubDeviceEnvironment`, DI mock service, `history.replaceState`, `afterEach` global restoration, `!trigger.closest("[inert]")` focus spy pattern). |
| `src/services/studentsService.test.ts` | Reference PostgREST service unit-test harness (chainable mock client, outer `status` merge tests, `PGRST301..303`, `42501`, `23505`, `23514`, `delete()` throws). |
| `package.json`, `vite.config.ts`, `tsconfig.app.json`, `eslint.config.js` | Tooling config: `vitest@^5.1.2`, `react@^19.3.1`, `@supabase/supabase-js@2.120.0`, `@/*` alias, `jsdom`, strict TS (`noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`), `react-refresh/only-export-components`. |

## Reuse Candidates

- `src/services/database.types.ts` — Reuse `ExamRow`, `ExamInsert`, `ExamUpdate`, `AnswerKeyRow`, `AnswerKeyInsert`, `AnswerKeyUpdate`, `SubmissionRow`, `SubmissionInsert`, `SubmissionUpdate`, `StudentRow`, `AnswerChoice`, `ExamSet`, `SubmissionStatus`, `MIN_ITEM_COUNT`, `MAX_ITEM_COUNT`, `RAW_SUBMISSION_ANSWER_COUNT` directly; never redefine entity interfaces.
- `src/services/schemaValidators.ts` — Reuse `validateExamInput`, `validateAnswerKeyInput` (note `expectedItemCount` option), `validateSubmissionInput`, `isAnswerChoice`, `isExamSet`, `isSubmissionStatus`, `ValidationIssue`, `ValidationResult`.
- `src/services/postgresErrors.ts` — Reuse `toDomainDbError()` directly; `KNOWN_CONSTRAINTS` already covers `exams_title_not_blank`, `exams_layout_valid`, `exams_item_count_range`, `fk_answer_keys_exam`, `uq_answer_keys_exam_set`, `answer_keys_set_valid`, `answer_keys_answers_valid`, `fk_submissions_exam`, `fk_submissions_student`, `submissions_set_valid`, `submissions_answers_len_60`, `submissions_score_raw_range`, `submissions_score_pct_range`, `submissions_status_valid`, `submissions_warped_image_path_not_blank`.
- `src/services/authErrors.ts` — Reuse `isPausedOrUnreachableError()` and `PAUSED_DB_USER_MESSAGE` in the new exams/keys/submissions client service.
- `src/services/timestamps.ts` — Reuse `compareUtcTimestamps()` and `toUtcEpochMs()` / `toUtcDateKey()` for deterministic `exif_captured_at` vs `created_at` duplicate tie-breaking and 30-day photo TTL countdowns (never split ISO strings or call raw `Date.parse()` on Postgres `timestamptz`).
- `src/services/studentsService.ts` — Extract the file-private `mergePostgrestError()` + cross-realm `readErrorNameCrossRealm()` + numeric status helper into a small shared module (e.g. `src/services/postgrestErrorHelpers.ts` — now justified by **2 real callers**: `studentsService.ts` and the new exams/keys/submissions service). Reuse `createStudentsService` from `App.tsx` to supply Roster Students KPI / section totals on `/exams` without duplicating student queries.
- `src/components/PausedDbBanner.tsx` — Reuse verbatim for paused-DB recovery on `/exams`, `/exams/new`, `/exams/:id`, and `/exams/:id/keys`.
- `src/components/AppShell.tsx` + `src/components/Icons.tsx` — Reuse `AppShell` (`onNewExam`, `pendingReviewCount`, `desktopActions`) and existing icons (`ScanFrameIcon`, `PlusIcon`, `AlertTriangleIcon`, `FileTextIcon`, `XIcon`, `SearchIcon`); add only genuinely missing icons (e.g., `ArrowLeftIcon` if needed, or reuse simple SVG matching `Icons.tsx` conventions).
- `src/hooks/useDeviceMode.ts` — Reuse `{ mode, isDesktop }` for capability gating across `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`.
- `src/hooks/useModalKeyboardGuard.ts` — Reuse inside any confirmation modal (e.g., `item_count` change confirmation after submissions exist), gated with `!isSessionPaused`.
- `src/styles/tokens.css` — Reuse `.glass-card`, `.btn`, `.btn-primary`, `.btn-white`, `.btn-amber`, `.btn-sm`, `.pill-*`, `.alert-*`, `.input`, `.select`, `.field`, `.overlay-backdrop`, `.modal-panel`, `.status-dot`.
- `src/test/authTestHelpers.ts` — Reuse `createMockSession()` and `createMockAuthService()` in all new screen/route tests.
- Standard library / installed dependencies: native History API (`URL`, `URLSearchParams`), `Map` / `Set` / `ReadonlyMap` / `ReadonlySet`, `Math.round` / integer arithmetic for `score_pct`, `Intl` if needed (prefer UTC helpers in `timestamps.ts`). No new npm packages needed (`@supabase/supabase-js` `2.120.0`, `react` `19.3.1`, `vitest` `5.1.2` cover everything).

## Current State Details (6 Inspection Areas)

### 1. DB Types, Constraints & Validators
- **`public.exams`:** `id`, `title` (non-blank check `exams_title_not_blank`), `subject` (`DEFAULT ''`), `layout` (`'zg60'`, `exams_layout_valid`), `item_count` (`smallint 1..60`, `exams_item_count_range`), `photos_cleared_at` (`timestamptz NULL`), `created_at` (`timestamptz`). **No `updated_at` column** on `exams`. Indexed by `idx_exams_created_at_desc (created_at DESC)`.
- **`public.answer_keys`:** `id`, `exam_id` (`FK -> exams ON DELETE CASCADE`), `set` (quoted `"set"` in Postgres SQL, `set` in PostgREST/TS; `'A'|'B'|'C'|'D'`), `answers` (`AnswerChoice[]`, 1-D, length `1..60`, no NULLs, `<@ ARRAY['A','B','C','D']`), `updated_at` (trigger `trg_answer_keys_set_updated_at`). `UNIQUE (exam_id, "set")` (`uq_answer_keys_exam_set`). Indexed by `idx_answer_keys_exam_id`.
- **`public.submissions`:** `id`, `exam_id` (`FK -> exams ON DELETE CASCADE`), `student_id` (`uuid NULL`, `FK -> students ON DELETE RESTRICT`), `set` (`ExamSet | null`), `answers` (`string[]`, 1-D, exact length `60`, no NULLs), `per_bubble_confidence` (`Json`, default `{}`), `score_raw` (`0..60`), `score_pct` (`numeric(5,2)`, `0..100`), `status` (`'ok' | 'flagged' | 'resolved' | 'rejected'`), `flags` (`string[]`, default `{}`), `warped_image_path` (`string | null`, non-blank if non-null), `exif_captured_at` (`timestamptz | null`), `created_at`, `updated_at` (trigger `trg_submissions_set_updated_at`). Non-unique `idx_submissions_exam_student` (allows duplicate scans until resolved), `idx_submissions_exam_status_created`, `idx_submissions_student_id`, partial `idx_submissions_warped_image_not_null`.
- **No client service exists yet** for `exams`, `answer_keys`, or `submissions` — only `authService.ts` and `studentsService.ts`.
- **Validator nuances (`src/services/schemaValidators.ts`):**
  - `validateExamInput()` trims `title`, allows explicit `subject: ""` (does **not** trim `subject`), defaults `subject` to `""` and `layout` to `"zg60"`.
  - `validateAnswerKeyInput(input, { expectedItemCount })` enforces `answers.length` in `1..60` and emits `LENGTH_MISMATCH` if `expectedItemCount` is supplied and differs. Consider this carefully when the teacher edits `item_count` (growing from 40→60 requires filling Q41–Q60 before saving; shrinking 60→40 trims/saves only 1..40).
  - `validateSubmissionInput()` enforces exact `answers.length === 60`, finite `score_pct` in `0..100`, integer `score_raw` in `0..60`, rejects sparse arrays and non-plain objects (`Date`, `Map`, `Set`) in `per_bubble_confidence`.

### 2. PostgREST Service Pattern (`studentsService.ts`), Errors & Timestamps
- DI factory `create<Name>Service(deps?: { client?: TypedSupabaseClient })` with lazy `resolveClient()` catching `SupabaseConfigError` cross-realm by `record.name === "SupabaseConfigError"`.
- Returns `{ ok: true, data: T } | { ok: false, error: <Service>Error }`.
- `mergePostgrestError(error, outerStatus)` (`src/services/studentsService.ts:136-162`) copies enumerable fields, explicitly preserves non-enumerable `Error` `name` and `message`, and attaches finite integer `outerStatus` when `readNumericStatus(record) === null` (covering `{ status: undefined }` envelopes).
- Error classification order:
  1. `CONFIG_ERROR` (`SupabaseConfigError` name check)
  2. `AUTH_REQUIRED` (`PGRST301..303` or merged HTTP `401`) — **only** this code calls `useAuth().reportAuthError(result.error.rawError)`
  3. `PAUSED_OR_UNREACHABLE` (`isPausedOrUnreachableError(rawError) || isPausedOrUnreachableError(mergedError)`) — renders `PausedDbBanner` inline
  4. `toDomainDbError(mergedError)` (`RLS_DENIED` on `42501`/HTTP `403`, `UNIQUE_VIOLATION` on `23505`, `FOREIGN_KEY_VIOLATION` on `23503`, `CHECK_VIOLATION` on `23514`) — **`RLS_DENIED` stays inline, never passed to `reportAuthError()` (`BUG-009`)**
  5. `NOT_FOUND` (`PGRST116` on `.single()`)
  6. `UNKNOWN_DB_ERROR`
- Batch write pattern (`applyRosterDiff`, `studentsService.ts:460-685`): sequential per-row updates, immediately breaks on `AUTH_REQUIRED` or `PAUSED_OR_UNREACHABLE` reporting `abortedReason` + `notAttemptedCount`, continues on row-level errors returning `status: "partial_failure"`. Ideal reference for batch auto-rescore of submissions (`.update({...}).eq("id", sub.id)` — and never `.delete()` exams/submissions during key edits).
- Note on `answer_keys` upsert: Postgres has `UNIQUE (exam_id, "set")`, so `.upsert(payload, { onConflict: "exam_id,set" })` or explicit insert/update by `(exam_id, set)` works (verify exact PostgREST behavior with quoted `"set"` column name in contract/tests).
- `timestamps.ts`: handles Postgres microsecond fractions and space separators safely (unlike naive `new Date(str)` or `.slice()`).

### 3. Routing, Modal Portals & Keyboard/Focus Guards
- `src/lib/router.ts`:
  - `DYNAMIC_EXAM_ROUTE_REGEX = /^\/exams\/([^/]+)$/` currently captures `/exams/new` as `{ kind: "workspace", pathname: "/exams/new", navId: "exam", examId: "new" }`.
  - `/exams/:id/keys` is **not matched** and currently redirects to `/exams` (`needsCanonicalReplace: true`).
  - Route matching order needed: check `/exams/new` **before** `/exams/:id/keys` and `/exams/:id` (and reject URL-encoded/invalid segments as needed).
  - Query string `search` is only parsed on `/login` today; `/exams/:id?tab=results|scan|review` needs `search` or parsed `tab` propagated to `WorkspaceView`.
  - `validateRedirectTo` already safely accepts `/exams/new`, `/exams/:id`, `/exams/:id/keys` (normalizes via `new URL(trimmed, SYNTHETIC_ORIGIN)`, rejects backslashes, control chars, `//`, `/login`).
- `src/components/AuthGuard.tsx:81-89`: currently redirects `mobile-readonly` only when `route.navId === "review"`. Extend to also guard `/exams/new` and `/exams/:id/keys` in mobile read-only mode (redirect to `/exams` or `/exams/:id` so mobile users can never land on editor routes via direct URL/bookmark).
- `src/App.tsx:145-148, 290`:
  - `[data-app-shell-wrapper]` sets `inert={isImportModalOpen ? true : undefined}` — generalize/OR with any new modal state (`isConfirmModalOpen`, etc.) so `aria-modal` dialogs contain focus (`BUG-006`).
  - `[data-modal-portal-root]` renders portals as a sibling outside `[data-app-shell-wrapper]` but **inside** `AuthGuard`'s `[data-workspace-shell]`, so `SessionExpiredModal` overlays and inerts workspace modals too.
  - Follow `CsvImportModal.tsx:109-160` (`!isSessionPaused` on both `useModalKeyboardGuard` and idle capture-phase `keydown` listener — `BUG-007`) and `StudentsScreen.tsx:188-200, 250-253` (batch `onModalOpenChange(false)` with `setIsModalOpen(false)` and restore trigger focus in post-commit `useEffect` — `BUG-008`).

### 4. UI Shell, Tokens, Device Gating & Prototype Layouts (`preview/ui-draft-login-home.html`)
- **Theme/Tokens (`src/styles/tokens.css`):** Locked Option 3 Sand & Amber (`#fcfaf4` → `#ebd999` / `#b85e00`), `--olive: #58771e`, `--slate: #1b3644`, `--amber: #b85e00`, `--danger: #c0392b`, frosted `.glass-card` (`blur(18px)`), pill buttons/badges, `z-index: 60` on `.overlay-backdrop`. Uses `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`).
- **Device Gating (`useDeviceMode()`):** Gates features by pointer/platform capability (`!isMobileDevice`), never viewport width alone. Desktop gets `+ New Exam`, Quick-Start Scan Banner, `Edit Keys`, `/exams/new`, `/exams/:id/keys`, `Scan & Upload` / `Review Queue` tabs. Mobile read-only keeps `/exams`, `/exams/:id` (Results shell only), and `/students`.
- **Prototype Screen 2 (`/exams` Home Dashboard, lines 840–1057):**
  - 4-KPI strip (`.kpi-strip` — 4 cols desktop, 2×2 narrow/mobile): `Total Exams`, `Sheets Graded`, `Needs Review`, `Roster Students`.
  - `.dashboard-grid` (`minmax(0, 1fr) 300px`, collapses ≤1040px):
    - Left: Desktop Quick-Start Scan Banner (`.quickstart-card`, `.drop-strip` — honest disabled/Phase 4–5 hint since OMR/Review/PDF aren't built yet per `docs/api-discovery.md` §3!), plus Recent Exams Table (`.table-card`) with filter chips (`All`, `Needs Review`, `Finalized`), columns `Exam & Subject`, `Format` (`<N> items · Sets ...`), `Status`, `Sheet Photos` (`Active · <N>d left` vs `Cleared`), `Open →`.
    - Right: `Section Progress` card (`.side-card`, `.progress-list`, `.sec-tag`, `.bar-track`, `.bar-fill`/`.amber`) + `Queue & Storage` card (`.side-card`, `.attention-list`; storage byte usage calculation is P5.3 so avoid fabricating sample MB numbers!).
- **Prototype Screen 4 (`/exams/new` & `/exams/:id/keys`, lines 1139–1191):**
  - Back link `← Back to Exams`, title, `Cancel` + `Save Exam` / `Save & Auto-Rescore`.
  - `.alert-banner.alert-amber` auto-rescore notice (when submissions exist).
  - `.form-grid` (`2fr 1.5fr 1fr 1fr`): `Exam Title`, `Subject`, `Active Items (1–60)`, `Sheet Layout` (`zg60 (60-item)`, disabled).
  - `.key-editor-card`: `Set A` / `Set B` / `Set C` / `Set D` `.set-pill` tabs showing filled counts, `.key-grid-3` (`Items 1–20`, `21–40`, `41–60`), `.key-row` (`.inactive` for `> item_count` — also set `disabled` / `aria-disabled` on buttons for keyboard a11y, unlike prototype CSS-only `pointer-events: none`), `.key-bubble` (`.selected` in `--olive`).
- **Prototype Screen 5 (`/exams/:id` Exam Detail shell, lines 1196–1304):**
  - Back link `← All Exams`, title, metadata subtitle, desktop actions (`Edit Keys`, disabled/hinted `Export CSV` + `Export Marked PDF` for P5.3).
  - `.workspace-tabs`: `Results`, desktop-only `Scan & Upload` (P4.3 placeholder), desktop-only `Review Queue` with `.tab-count` (P5.2 placeholder).
  - Results tab shell: amber warning banner when flagged sheets exist, 4-KPI strip (`Class Average`, `Highest Score`, `Scored Sheets`, `Needs Review`), Student Submissions table shell (empty state / real rows; live overlay drawer & absent toggle land in P5.1).

### 5. Test Setup & Impacted Existing Tests
- Runner: `vitest@^5.1.2` (`npm test`), `jsdom`, `@testing-library/react@^16.3.0`, `@testing-library/jest-dom@^6.6.3`.
- Typecheck/lint/build: `npm run typecheck`, `npm run lint`, `npm run build`.
- Patterns: `stubDeviceEnvironment({ mode, innerWidth })`, `createMockAuthService({ initialSession: createMockSession() })`, chainable PostgREST mock client with outer `status`, `afterEach` restoring `window`/`navigator`/`history`, `!trigger.closest("[inert]")` inside `.focus()` spies.
- Existing tests to update if `/exams` stub & routing change:
  - `src/App.test.tsx:87, 117, 146` — currently assert `heading /exams overview/i` on `/exams`.
  - `src/App.test.tsx:113-115, 140-144` — assert `upload batch` and `export pdf` buttons exist on desktop `/exams` and are hidden on mobile read-only.
  - `src/lib/router.test.ts:73-128` — update/add cases for `/exams/new`, `/exams/:id/keys`, and `?tab=` (if parsed in `router.ts`).
  - `src/components/AppShell.test.tsx` — passes custom children, unaffected.
  - `src/components/AuthFlow.test.tsx` — asserts `pathname === "/exams"` and `+ new exam` button, unaffected unless `/exams` topbar button label changes.

### 6. `docs/api-discovery.md` State
- Still tagged **`Phase 2 Update (P2.2)`** (`docs/api-discovery.md:3, 72` marks `P2.2` as `IN_PROGRESS` though PR #6 merged).
- Needs a **Phase 3 (`P3.2`)** update documenting `exams`, `answer_keys`, `submissions` client service operations, `item_count` change + batch auto-rescore contract, `AUTH_REQUIRED` vs `RLS_DENIED` escalation, and `PENDING` status of P4 (`omr.worker.ts`) and P5 (`MarkedSheetDrawer`, Review Queue, CSV/PDF export, storage usage/purge) before `@integration-contract` writes `tasks/TASK-NNN/contracts/endpoints.md`.

## Patterns to Follow

- **Pure domain engine (`src/domain/scoring.ts`):** See `src/domain/rosterCsv.ts` — pure TypeScript, zero React/Supabase/DOM imports, immutable `readonly` return objects, explicit typed error/flag codes, `Map`/`ReadonlySet` prototype-safe lookups, no unverified vendor assumptions (`LESSON-009`).
- **DI Supabase service (`src/services/examsService.ts` or split per table):** See `src/services/studentsService.ts` — `create*Service(deps?: { client?: TypedSupabaseClient })`, `{ ok: true, data } | { ok: false, error }`, `mergePostgrestError()`, explicit constraint message `ReadonlyMap`, sequential partial-failure batch loop for rescore writes.
- **Route & capability gating:** See `src/App.tsx:129-141` and `src/components/AuthGuard.tsx:81-89` — gate mutations and editor routes (`/exams/new`, `/exams/:id/keys`) on `mode === "desktop"` in BOTH `AuthGuard` and component render, never viewport width alone.
- **Async race safety:** See `src/components/StudentsScreen.tsx:122-186, 313-390` — monotonic `attemptIdRef`, `isMountedRef`, `inFlightRef`, keep `PausedDbBanner` mounted while retry is in flight (`BUG-005`).
- **Modal portal & focus hygiene:** See `src/components/CsvImportModal.tsx:109-160` and `src/components/StudentsScreen.tsx:188-200, 250-253` — portal into `[data-modal-portal-root]`, set `inert` on `[data-app-shell-wrapper]`, gate keyboard guards on `!isSessionPaused`, restore focus in post-commit `useEffect`, assert `!trigger.closest("[inert]")` in tests.
- **Non-destructive DB & Missing-API policy:** See `docs/api-discovery.md` §3 — disable/explain unavailable P4/P5 triggers (`Upload Batch`, `Review Queue`, `Export CSV`, `Export PDF`, storage meter bytes); never silently mock backend data or fabricate fake metrics.
- **Fast Refresh & hook stability:** `.tsx` files export components/types only (`SEED-001`), hooks declared unconditionally before early returns (`SEED-002`), empty fallback arrays/maps hoisted to module scope (`SEED-003`).

## Anti-Patterns Flagged

- `src/services/postgresErrors.ts` line 114 (`readStatusCode`): reads `status` before `statusCode`, which masks inner `"401"`/`"403"` behind outer `400` on `StorageApiError` (handled separately in Storage branch lines 179–206, flagged by `BUG-003` — do not copy `status ?? statusCode` for future Storage code).
- `src/services/authErrors.ts` lines 91, 104, 124, 130, 177: uses `instanceof Error` / `instanceof DOMException` / `instanceof TypeError` / `instanceof SupabaseConfigError` (realm-sensitive per `LESSON-007` — prefer cross-realm `name` checks in new service code like `studentsService.ts:114`).
- `src/services/authErrors.ts` line 266 (`classifyAuthError`): maps HTTP `403` to `INVALID_CREDENTIALS` — do NOT route `RLS_DENIED` (`403`/`42501`) errors into `useAuth().reportAuthError()` (`BUG-009`).
- `src/lib/router.ts` line 23 (`DYNAMIC_EXAM_ROUTE_REGEX`): matches `/exams/new` as `examId: "new"` and drops `/exams/:id/keys` — must fix route precedence before wiring P3.2 views.
- `preview/ui-draft-login-home.html` lines 83–95, 132, 556: prototype uses `.app-stage` centering frame, `.hide-mobile` viewport hacks, and CSS-only `pointer-events: none` on inactive key rows — do NOT port those into production (`BUG-002`, capability gating, keyboard a11y).
- `preview/ui-draft-login-home.html` lines 866–1053: prototype displays hardcoded KPI/exam/storage numbers (e.g., `48 MB of 1 GB`) — do NOT copy fake numbers into production components.
- `src/services/studentsService.ts` lines 136–162: `mergePostgrestError()` is currently duplicated/private; extract shared helper instead of copy-pasting into a second PostgREST service.
- `src/services/timestamps.ts` line 82 (`toUtcEpochMs`): uses `input instanceof Date` (safe for strings; note `LESSON-007` if cross-realm `Date` values ever appear).

## MEMORY.md Notes

- **SEED-001 (Vite React Fast Refresh Exports):** Keep `.tsx` exports limited to React components and TypeScript types; put scoring/format/helper functions and constants in `.ts` modules.
- **SEED-002 (Single Presentational Source of Truth & Rules of Hooks):** Reuse pure presentational components across edit/read-only views; declare all React hooks unconditionally at the top of components before any early returns.
- **SEED-003 (Hoist Fallback Literals & Declaration Order):** Hoist empty fallback collections (`const EMPTY_EXAMS = []`) to module scope and declare helper callbacks above hooks that reference them.
- **SEED-004 (Scoped Blob/Object URL Cleanup):** Track created Object URLs per invocation (relevant in P4/P5; avoid global `revokeAll()`).
- **SEED-005 (CacheStorage & Secure Context Guard):** Guard any `CacheStorage`/SW usage for HTTP LAN previews (P4/P6).
- **SEED-006 (Async Re-entrancy, Keyboard Modal Guards & Scroll Lock):** Guard async handlers with monotonic `attemptIdRef`; suppress global shortcuts while modals are open; keep `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`) on `html`/`body`.
- **SEED-007 (Queue Drain Re-entrancy & Parse Failure Safety):** Slice processed prefix after async flushes; abort without writing on malformed JSON/payload shapes.
- **SEED-008 & BUG-004 (Prototype-Safe Map Lookups & Post-Normalization Redirects):** Use `Map`/`Set` or `Object.create(null)` + `Object.hasOwn()` for sets, answers, flags, CSV headers, and enum maps; validate redirects after `new URL()` normalization.
- **SEED-009 (Direct `auth.users` Seeding):** Don't seed `auth.users` with NULL token columns (infra note).
- **SEED-010 (Postgres Constraints, Server Guards & `timestamptz`):** Mirror UI guards with RLS + `CHECK`/`FK`; handle `23505`, `23503`, `23514` explicitly; parse `timestamptz` strictly in UTC (`src/services/timestamps.ts`).
- **SEED-012 (Public Repo Path Hygiene & Task Evidence Commits):** Use repo-relative paths only in tracked files and `tasks/`; commit `@live-verifier`'s final `tasks/TASK-*.md` evidence before opening a PR.
- **BUG-001 (Favicon & CSP):** Keep `<link rel="icon" href="data:," />` note in mind for Phase 6 CSP.
- **BUG-002 (AppShell Stacking Context & No `.app-stage`):** Never port `.app-stage` centering wrappers; preserve explicit `z-index` layering (`rail: 30`, `main: 1`, `tooltip: 40`, `overlay: 60`) next to `backdrop-filter` glass cards.
- **BUG-003 (StorageApiError `statusCode` vs `status`):** Check `statusCode` before `status` for `StorageApiError`/`StorageError` (relevant if Storage calls are added later).
- **BUG-005 (Async Retry/Probe Race Guards):** Re-validate `attemptIdRef` + status + origin after every `await`; keep `PausedDbBanner` mounted while retry is in flight.
- **BUG-006 (`aria-modal` Focus Containment):** Every `aria-modal` dialog needs background `inert`, initial focus, and focus restoration.
- **BUG-007 (Modal Keyboard Guard Over Auth Overlay):** Gate both `useModalKeyboardGuard` and capture-phase `window` `keydown` listeners on `!useAuth().isSessionPaused` so `SessionExpiredModal` owns keyboard events when session is paused.
- **BUG-008 (Post-`inert` Focus Restoration Timing & jsdom Testing):** Batch parent `onModalOpenChange(false)` with `setIsModalOpen(false)`, restore trigger focus inside a post-commit `useEffect` on `true -> false`, and assert `!trigger.closest("[inert]")` inside `.focus()` spies in tests.
- **BUG-009 (PostgREST Outer Status Merge & `403`/`42501` Auth Trap):** Always merge finite integer PostgREST envelope `status` onto `error` preserving non-enumerable `Error` `name`/`message`; never pass `403`/`42501` (`RLS_DENIED`) to `useAuth().reportAuthError()` (only `401`/`PGRST301..303`).
- **LESSON-001 (Dependency Security):** No new packages without approval; run `npm ls` + `npm audit` after installs; keep `"dev"` localhost-only.
- **LESSON-002 (Handover Prompt Timing):** Emit project-tracker Handover Prompt only after PR merge.
- **LESSON-003 & LESSON-004 (Supabase MCP Migrations):** Not applicable unless a migration is added (P3.1/P3.2 reuse existing P1.1 tables with zero new SQL migrations).
- **LESSON-005 (Pinned-Model Subagent Quota Fallback):** On 429 from a pinned-model agent, re-run via `self` with identical brief.
- **LESSON-006 (Live Verify Without `.env.local`):** Confirm `.env.local` exists before live-verifying Supabase routes/auth error paths.
- **LESSON-007 (Cross-Realm Checks):** Avoid `instanceof Uint8Array` / `instanceof Error` / `instanceof TypeError` around Web APIs/workers tested in `jsdom`.
- **LESSON-008 (Always Retro After PR):** Run/offer `/retro` immediately after opening PR #7.
- **LESSON-009 (No Speculative Vendor Heuristics):** Keep generic code strictly free of unverified ZipGrade QR segment positions or CSV column names until P1/P2/P4 files arrive in Phase 6.
- **LESSON-010 (Plain Explanation in PR Descriptions):** Include a jargon-free **Plain Explanation** section at the top of the PR body.
- **LESSON-011 (Auto-Create Feature Branch):** Already done (`feature/p3-exams-keys-scoring` branched from `develop` at `045aae1`).
