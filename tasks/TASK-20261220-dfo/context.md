# Context Bundle — P2.2 Student Roster Screen & CSV Import Modal

## Relevant Files
| File | Why It's Relevant |
|------|------------------|
| `src/domain/rosterCsv.ts` | Pure CSV decoder (`UTF-8` / `Windows-1252`), RFC-style parser, header suggestion, and dry-run diff engine (`newCount`, `updatedCount`, `skipped`, `toInsert`, `toUpdate`, `unchanged`, `invalid`, `errors`) — reuse directly, do not duplicate. |
| `src/domain/rosterCsv.test.ts` | Unit test conventions for CSV import logic and `encodeWindows1252` helper pattern. |
| `src/services/database.types.ts` | Exports `StudentRow`, `StudentInsert`, `StudentUpdate` aliases and `Database` generic type. |
| `src/services/schemaValidators.ts` | Exports `validateStudentInput()` (`ValidationResult<StudentInsert>`) matching DB `NOT BLANK` checks and trimming fields. |
| `src/services/postgresErrors.ts` | Maps SQLSTATE `23505`, `23503`, `23514`, `42501`, and `PGRST301..303` to `DomainDbError`; lists `students_*` constraint names and `isForeignKeyDeleteRestricted()`. |
| `src/services/authErrors.ts` | Exports `PAUSED_DB_USER_MESSAGE`, `isPausedOrUnreachableError()`, and `classifyAuthError()` (handles `401`, `PGRST301..303`, `502..504`, `520..530`, `540`, `AuthRetryableFetchError`, network/abort/timeout errors). |
| `src/services/authService.ts` | Reference factory/DI service pattern (`createAuthService(deps?)` with optional `client?: TypedSupabaseClient` and `{ ok: true, data } \| { ok: false, error }` discriminated results). |
| `src/services/supabaseClient.ts` | Exports `TypedSupabaseClient`, `SupabaseConfigError`, `getSupabaseClient()`, `createSupabaseClient()`, `resetSupabaseClientForTests()`. |
| `src/services/timestamps.ts` | UTC `timestamptz` parsing/formatting helpers (`parseUtcTimestamp`, `toUtcDateKey`, `compareUtcTimestamps`). |
| `src/services/supabaseStudentRestrict.integration.test.ts` | Live integration test confirming `public.students` delete restriction (`23503`) and typed query shape. |
| `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` | Authoritative DDL for `public.students` (columns, `CHECK`/`UNIQUE` constraints, `idx_students_section_name`, `trg_students_set_updated_at`, `authenticated`-only RLS, `fk_submissions_student ON DELETE RESTRICT`). |
| `src/context/authContextObject.ts` | Defines `AuthContextValue`, `AuthStatus`, `AuthPauseOrigin`, `AuthContext`. |
| `src/hooks/useAuth.ts` | Exposes `useAuth()` (`reportAuthError`, `notifySessionExpired`, `isSessionPaused`, `status`, `signOut`). |
| `src/components/AuthProvider.tsx` | Implements `reportAuthError()` (routes `PAUSED_OR_UNREACHABLE` → mid-session paused overlay; `SESSION_EXPIRED` → `SessionExpiredModal` while keeping workspace mounted). |
| `src/components/AuthGuard.tsx` | Protects `/students`, handles `/login?redirectTo=%2Fstudents`, allows `mobile-readonly` on `/students`, and wraps workspace in `<div data-workspace-shell="" inert={...}>`. |
| `src/components/AppShell.tsx` | Shared layout shell with `desktopActions` slot (hidden in `mobile-readonly`), left icon rail / mobile bottom pill bar, and `data-device-mode` attribute. |
| `src/components/AppShell.css` | Explicit stacking context (`rail z-index: 30`, tooltips `40`, `main z-index: 1`) and capability-gated mobile layout styles. |
| `src/components/SessionExpiredModal.tsx` | Existing modal structure (`overlay-backdrop center`, `modal-panel`, `role="dialog"`, `aria-modal="true"`, initial focus, hooks declared before early return). |
| `src/components/PausedDbBanner.tsx` | Reusable amber alert banner with Retry button (`PAUSED_DB_USER_MESSAGE`). |
| `src/components/Icons.tsx` | Shared SVG icon components (`IconProps`: `{ size?, className? }`); add any new roster icons here. |
| `src/hooks/useDeviceMode.ts` | Reactive hook returning `{ mode, isMobileDevice, isDesktop }` gated by pointer/platform capability. |
| `src/lib/deviceMode.ts` | Pure `detectDeviceMode()` / `isMobileDevice()` logic (fine pointer stays desktop even at narrow widths). |
| `src/hooks/useModalKeyboardGuard.ts` | Blocking recovery modal keyboard guard — **suppresses `Escape` unconditionally** (see Patterns & Anti-Patterns). |
| `src/lib/router.ts` | Native History API router; `/students` is already mapped to `navId: "students"`. |
| `src/lib/navigation.ts` | Defines `PRIMARY_NAV_ITEMS` (`students` has `desktopOnly: false`). |
| `src/App.tsx` | Wires `AuthProvider` → `AuthGuard` → `WorkspaceView`; currently renders a placeholder card for `/students` and unconditional desktop Quick-Start card. |
| `src/styles/tokens.css` | Frosted-glass design tokens and shared UI primitives (`.glass-card`, `.btn-*`, `.pill-*`, `.alert-*`, `.input`, `.select`, `.field`, `.overlay-backdrop`, `.modal-panel`). |
| `preview/ui-draft-login-home.html` | Approved Sand & Amber mockup containing `.table-card`, `.filter-row`, `.filter-chip`, `.data-table`, roster view (`lines 1074-1134`), and `#modal-csv` (`lines 1606-1631`) reference styles (not yet moved to `tokens.css`). |
| `docs/api-discovery.md` | Active Phase 1 contract for `public.students`, Auth/paused-DB heuristics, RLS, and Postgres error codes. |
| `src/test/setup.ts` | Vitest + jsdom setup (`@testing-library/jest-dom/vitest`, `afterEach(cleanup)`). |
| `src/test/authTestHelpers.ts` | `createMockAuthService()`, `createMockSession()`, `TEST_TEACHER_EMAIL`. |
| `src/App.test.tsx` | Route/device-mode integration test pattern (`stubEnvironment` for `matchMedia`/`userAgent`/`innerWidth`). |
| `src/components/AuthFlow.test.tsx` | Modal `aria-modal`, `inert`, initial focus, keyboard guard, and `reportAuthError(503)` test patterns. |
| `src/services/authService.test.ts` | Fake Supabase client DI mock pattern (`as unknown as TypedSupabaseClient`). |
| `package.json` | Zero extra UI/CSV/icon/router packages; scripts: `dev`, `dev:host`, `build`, `test`, `test:watch`, `lint`, `typecheck`. |
| `tsconfig.app.json` | `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `@/*` → `./src/*`. |
| `eslint.config.js` | `react-hooks/recommended-latest` + `react-refresh/recommended`. |
| `vite.config.ts` | Vitest `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`. |
| `MEMORY.md` | Local untracked bug/lesson prevention rules extracted exhaustively below. |

## Reuse Candidates

### Pure CSV Engine (`src/domain/rosterCsv.ts`)
- `ROSTER_CSV_PREVIEW_LIMIT = 5`
- `decodeRosterCsvBytes(input: Uint8Array | ArrayBuffer): DecodedCsvResult` (`{ text, encoding: "utf-8" | "windows-1252", hadBom }`) — uses `ArrayBuffer.isView()` (cross-realm safe) and strips UTF-8 BOM before Windows-1252 fallback.
- `parseRosterCsvText(rawText: string): ParsedCsvResult` (`{ headers, rows, previewRows, errors, encoding?, hadBom? }`)
- `parseRosterCsvBytes(input: Uint8Array | ArrayBuffer): ParsedCsvBytesResult`
- `suggestRosterColumnMapping(headers: readonly string[]): Partial<RosterColumnMapping>` — generic aliases only (no vendor/ZipGrade heuristics per `LESSON-009`).
- `computeRosterDryRunDiff(parsed: ParsedCsvResult, mapping: RosterColumnMapping, existingRoster: readonly StudentRow[]): RosterDryRunDiff`
- `dryRunRosterCsvImport(input: Uint8Array | ArrayBuffer | string, mapping: RosterColumnMapping, existingRoster: readonly StudentRow[]): RosterDryRunDiff`
- Key exported types: `RosterCsvEncoding`, `RosterTargetField` (`"name" | "section" | "qr_value"`), `RosterChangedField` (`"name" | "section"`), `RosterCsvErrorCode`, `RosterCsvError` (includes `lineNumber?`, `field?`, `header?`, `qrValue?`, `conflictingLineNumbers?`), `ParsedCsvRow` (`{ lineNumber, cells }`), `RosterColumnMapping` (`{ name, section, qr_value }`), `RosterCsvPreset` (reserved unlocked until P6.1), `RosterInsertEntry`, `RosterUpdateEntry`, `RosterUnchangedEntry`, `RosterInvalidEntry`, `RosterDiffSummary`, `RosterDryRunDiff` (`newCount`, `updatedCount`, `skipped = unchanged.length + invalid.length`, `toInsert`, `toUpdate`, `unchanged`, `invalid`, `errors`, `previewRows`, `encoding`, `hadBom`, `totalNonBlankDataRows`).
- Duplicate `qr_value` detection: pushes every conflicting row into `invalid` and emits `DUPLICATE_QR_VALUE` errors with `conflictingLineNumbers`; `existingRoster` entries absent from the CSV are untouched (never deleted).

### Database Types, Validation & Errors (`src/services/`)
- `database.types.ts`: `StudentRow` (`id`, `name`, `section`, `qr_value`, `created_at`, `updated_at`), `StudentInsert`, `StudentUpdate`.
- `schemaValidators.ts`: `validateStudentInput(input: unknown): ValidationResult<StudentInsert>` — trims `name`, `section`, `qr_value`; rejects blank/missing/non-string; returns `{ ok: true, value }` or `{ ok: false, issues: readonly ValidationIssue[] }`.
- `postgresErrors.ts`: `toDomainDbError(error: unknown): DomainDbError` (`{ code, sqlState, httpStatus, userMessage, retryable, constraint }`) and `isForeignKeyDeleteRestricted(error: unknown): boolean`. Known constraints: `students_name_not_blank`, `students_section_not_blank`, `students_qr_value_not_blank`, `uq_students_qr_value`, `fk_submissions_student`.
- `authErrors.ts`: `classifyAuthError(error: unknown): AuthDomainError`, `isPausedOrUnreachableError(error: unknown): boolean`, `PAUSED_DB_USER_MESSAGE`.
- `supabaseClient.ts`: `TypedSupabaseClient`, `getSupabaseClient()`, `SupabaseConfigError`.
- `timestamps.ts`: UTC `timestamptz` parsing/comparison (`parseUtcTimestamp`, `toUtcDateKey`, `compareUtcTimestamps`) if rendering `updated_at`/`created_at`.

### Existing Schema (`supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql`)
- Table `public.students` already exists with no migration needed:
  - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
  - `name text NOT NULL` (`students_name_not_blank`: `char_length(btrim(name)) > 0`)
  - `section text NOT NULL` (`students_section_not_blank`: `char_length(btrim(section)) > 0`)
  - `qr_value text NOT NULL` (`students_qr_value_not_blank` + `uq_students_qr_value UNIQUE (qr_value)`)
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `updated_at timestamptz NOT NULL DEFAULT now()` (`trg_students_set_updated_at`)
  - Index `idx_students_section_name (section, name)`
  - FK from `submissions.student_id` uses `ON DELETE RESTRICT` (`fk_submissions_student` → `23503`)
  - RLS: `TO authenticated` CRUD `USING (true)`/`WITH CHECK (true)`; `REVOKE ALL FROM anon`.
- Upsert target: `.from("students").upsert(rows, { onConflict: "qr_value" }).select()` (note: confirm PostgREST `updated_at` trigger behavior and payload shape when creating `studentsService`).

### Auth, Device Gating, Routing & UI Primitives
- `useAuth()` (`src/hooks/useAuth.ts`):
  - `reportAuthError(error: unknown): void` — if `classifyAuthError(error)` yields `PAUSED_OR_UNREACHABLE`, transitions `authenticated` → `paused_db` (`pauseOrigin: "mid_session"`) or `session_expired_modal` → `paused_db` (`pauseOrigin: "reauth"`). If `SESSION_EXPIRED` (`401`, `PGRST301..303`, JWT errors), opens `SessionExpiredModal` over the still-mounted workspace. `403` maps to `INVALID_CREDENTIALS` in `classifyAuthError` so RLS denials are NOT turned into session-expiry modals.
  - `isSessionPaused: boolean` — already used in `App.tsx` to disable interactive buttons while re-auth or paused-DB overlay is active.
- `useDeviceMode()` (`src/hooks/useDeviceMode.ts`): returns `{ mode, isMobileDevice, isDesktop }` gated on pointer/platform capability (`!isMobileDevice` keeps narrow desktop windows unlocked).
- `AppShell` (`src/components/AppShell.tsx`): `desktopActions?: ReactNode` renders inside the topbar only when `mode === "desktop"` (omitted from DOM on `mobile-readonly`).
- `src/lib/router.ts`: `/students` is already registered (`NAV_TO_PATH_MAP` / `PATH_TO_NAV_MAP`); `AuthGuard` redirects unauthenticated users to `/login?redirectTo=%2Fstudents` and permits `mobile-readonly` users on `/students`.
- `src/styles/tokens.css`: reuse `.glass-card`, `.btn`, `.btn-sm`, `.btn-primary`, `.btn-white`, `.btn-amber`, `.btn-danger-soft`, `.btn-icon-circle`, `.pill`, `.pill-olive`, `.pill-amber`, `.pill-sand`, `.pill-slate`, `.pill-danger`, `.alert-banner`, `.alert-amber`, `.alert-olive`, `.alert-danger`, `.input`, `.select`, `.field`, `.overlay-backdrop`, `.overlay-backdrop.center`, `.modal-panel`, `.modal-panel__title`, `.modal-panel__desc`, `.modal-panel__actions`, `.status-dot`.
- `src/components/Icons.tsx`: reuse `UsersIcon`, `AlertTriangleIcon`; add any needed icons (e.g., upload, search, plus, close) following `IconProps`.
- `src/components/PausedDbBanner.tsx`: reusable if inline paused-DB notice is ever shown outside `AuthGuard`.
- Platform / stdlib APIs (no new packages): `File.arrayBuffer()`, `TextDecoder` (already wrapped by `decodeRosterCsvBytes`), `new Map()`, `Set`, `Intl` / `localeCompare` for client sorting, `<input type="file" accept=".csv,text/csv">`, HTML `inert` attribute. Zero new dependencies are needed.

## Patterns to Follow
- **Service Factory & DI (`src/services/authService.ts`):** Create `src/services/studentsService.ts` exporting `createStudentsService(deps?: { client?: TypedSupabaseClient })` returning discriminated results (`{ ok: true, data } | { ok: false, error }`). **Important PostgREST detail:** Supabase JS returns `{ data, error, status, statusText }` where HTTP `status` sits on the response envelope rather than always on `error`; merge `{ ...error, status }` (or inspect `status` directly) before passing into `toDomainDbError()` and `onAuthError` / `reportAuthError()` so HTTP `401` and `503` are never missed!
- **Optional Service/Client Injection on `App` (`src/App.tsx` lines 21-24):** `App` currently passes `client` only to `AuthProvider`, not `WorkspaceView`. Add optional `studentsService?: StudentsService` (or pass `client` through) so `App.test.tsx` / roster tests can inject a fake service cleanly.
- **Route-Specific Workspace Content (`src/App.tsx` lines 91-244):** `WorkspaceView` currently renders the `Quick-Start Batch Scan` card on desktop for every route including `/students`. Render the dedicated Student Roster screen when `effectiveNav === "students"` and keep `Quick-Start Batch Scan` scoped to `exams` (or confirm during requirements/spec).
- **Single Shared Roster Table (`SEED-002`):** Share one presentational roster table component between desktop and `mobile-readonly`; gate `Import CSV` and `+ Add Student` controls strictly with `isDesktop` / `!isMobileDevice` (omitted from DOM on mobile, never hidden via viewport `@media` CSS).
- **Modal Accessibility & Keyboard Handling (`BUG-006`, `SessionExpiredModal.tsx`):**
  - Declare all React hooks unconditionally before `if (!open) return null;` (`SEED-002`).
  - Render with `overlay-backdrop center`, `modal-panel`, `role="dialog"`, `aria-modal="true"`, `aria-labelledby`.
  - Apply `inert` to background content while open (note: `AuthGuard` only sets `inert` on `[data-workspace-shell]` for auth recovery overlays, so workspace modals like `CsvImportModal` / Add Student must manage `inert` on their background sibling wrapper — or hoist a modal-open flag).
  - Move initial focus into the dialog on open and **restore focus to the trigger element on close**.
  - Do **not** blindly reuse `useModalKeyboardGuard` for dismissible modals — it suppresses `Escape` unconditionally. Allow `Escape` to close when idle (and suppress it only while an import/submit mutation is in flight).
- **Async Race Guards (`BUG-005`, `SEED-006`):** Track monotonic `attemptIdRef` on roster loads, CSV reads (`file.arrayBuffer()`), and mutations; ignore stale completions after unmount, modal close, or a newer file selection.
- **Mockup CSS Alignment (`preview/ui-draft-login-home.html` lines 453-493, 1074-1134, 1606-1631):** Port needed `.table-card`, `.card-header`, `.filter-row`, `.filter-chip`, `.data-table`, `.cell-main`, `.cell-sub`, `.mono` rules into `src/styles/tokens.css` or a dedicated component stylesheet (`StudentsScreen.css`), matching the `AppShell.css` convention. Do **not** port `.hide-mobile` viewport-width hiding for gated features — use capability gating if behavior differs.
- **Test Patterns (`src/test/authTestHelpers.ts`, `src/services/authService.test.ts`, `src/App.test.tsx`, `src/components/AuthFlow.test.tsx`):**
  - Vitest + `@testing-library/react` + `@testing-library/jest-dom/vitest` under `jsdom`.
  - Fake `TypedSupabaseClient` built with `vi.fn()` cast `as unknown as TypedSupabaseClient` for service tests.
  - Shared `createMockAuthService({ initialSession: createMockSession() })` for UI tests.
  - `stubEnvironment` overriding `navigator.userAgent`, `window.innerWidth`, and `window.matchMedia` (restore in `afterEach`).
  - Verify `reportAuthError` integration using `503` / `401` / `PGRST301` mock responses.
- **Spec-note for `@requirements-engineer`:** `docs/workflow.md` §5 mentions "ask teacher to fix or keep first/last" on duplicate `qr_value`, whereas `docs/implementation-plan.md` §P2.2 AC #1 specifies "Confirm button stays disabled when CSV has duplicate `qr_value` errors." Confirm whether P2.2 ships strictly blocking confirm on duplicates (recommended minimal v1 matching AC #1) or adds keep-first/last resolution. Also note `preview/ui-draft-login-home.html` shows an "Exams Graded" column — `public.students` alone does not include an exam count; keep the table grounded in `StudentRow` unless an aggregate query is explicitly scoped.

## Anti-Patterns Flagged
- `src/services/postgresErrors.ts` lines 114-116: `readStatusCode()` checks `status` before `statusCode` (BUG-003). Safe for `students` table/PostgREST errors, and Storage errors have a separate `innerStatusCode` branch on lines 178-207, but do not copy `status ?? statusCode` ordering for any Storage code — do not replicate this.
- `src/services/authErrors.ts` lines 91, 104, 177: Uses `instanceof Error`, `instanceof DOMException`, and `instanceof TypeError` (partially mitigated by `readStringProp` fallback and `PAUSED_MESSAGE_PATTERN`). Under cross-realm `jsdom`/Worker tests (`LESSON-007`), avoid `instanceof Error`/`TypeError`/`Uint8Array` narrowing — do not replicate this.
- `src/hooks/useModalKeyboardGuard.ts` lines 18-22: Unconditionally calls `event.preventDefault()` / `stopImmediatePropagation()` on `Escape` — correct for non-dismissible auth recovery modals, wrong for user-opened dismissible modals (`CsvImportModal`, Add Student) while idle.
- `preview/ui-draft-login-home.html` lines 1090-1091, 1606, 1619: Uses `.hide-mobile` width-based hiding, click-only backdrop close without focus containment/`inert`/Escape handling, and a speculative `"ZipGrade ID"` label/column assumption — do not replicate viewport-width gating or hardcoded vendor header aliases (`LESSON-009`).
- `src/services/authErrors.ts` lines 266-275: `classifyAuthError` maps HTTP `403` to `INVALID_CREDENTIALS`; handle `42501`/`403` via `toDomainDbError()` (`RLS_DENIED`) so a permission error is not treated as session expiry or paused DB.

## MEMORY.md Notes
- **SEED-001** (`Vite React Fast Refresh Exports`): Keep `.tsx` exports limited to React components and TypeScript types; put shared helpers/constants (e.g., section grouping, diff helpers, empty arrays) in `.ts` modules.
- **SEED-002** (`Single Presentational Source of Truth & Rules of Hooks`): Reuse one presentational roster table component for desktop and mobile read-only views; declare all React hooks unconditionally at the top of components before any early return (`if (!open) return null`, `if (loading)`, etc.).
- **SEED-003** (`Hoist Fallback Literals & Declaration Order`): Hoist empty fallback collections (e.g., `const EMPTY_STUDENTS: readonly StudentRow[] = []`) to module scope; declare helper callbacks above hooks that reference them.
- **SEED-004** (`Scoped Blob/Object URL Cleanup`): If creating any Object URLs, track per invocation and revoke only that invocation's URLs on unmount/error.
- **SEED-005** (`CacheStorage & Secure Context Guard`): Guard any `CacheStorage`/SW usage with `typeof window !== "undefined" && "caches" in window` (unlikely needed in P2.2).
- **SEED-006** (`Async Event Re-entrancy, Keyboard Modal Guards & Scroll Lock`): Guard async handlers with a monotonic `attemptIdRef`; suppress global keyboard shortcuts while modals are open; keep `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`) on `html`/`body`.
- **SEED-007** (`Queue Drain Re-entrancy & Parse Failure Safety`): Abort without writing on malformed CSV or unexpected payload shapes; never overwrite active collections blindly after async operations.
- **BUG-002** (`AppShell Frosted Glass Stacking Context & Mockup Stage Wrapper`): Never port prototype `.app-stage` centering wrappers; set explicit `z-index` layers when siblings hold popovers/modals/tooltips next to `backdrop-filter` `.glass-card` (`.overlay-backdrop` is `z-index: 60` above rail `30` and tooltips `40`).
- **BUG-005** (`Auth Retry/Probe Race Guards`): Every async auth/service branch must re-validate monotonic `attemptId` + current state after `await`; never gate a retry banner on a status the retry itself clears.
- **BUG-006** (`aria-modal Dialog Focus Containment`): Every `aria-modal` dialog needs background `inert` + initial focus inside the dialog + focus restoration on close, not just keyboard/Escape handling.
- **LESSON-007** (`Cross-Realm TypedArray & Error Checks`): Prefer `ArrayBuffer.isView()` over `instanceof Uint8Array` and avoid realm-sensitive `instanceof Error`/`TypeError` narrowing around Web APIs (`TextDecoder`, `File`, buffers) tested under `jsdom`.
- **SEED-008** (`Prototype-Safe Map Lookups & Open Redirects`): Use `Map` or `Object.create(null)` + `Object.hasOwn()` for CSV headers, QR values, section counts/filters, and enum maps (never raw `key in obj` or `obj[untrustedKey]`).
- **BUG-001** (`Favicon & CSP`): No `index.html` change expected in P2.2; remember `href="data:,"` before Phase 6 strict CSP.
- **BUG-004** (`Post-Login Redirect Validator Bypass`): Already fixed in `src/lib/router.ts`; keep redirect checks post-URL-normalization.
- **SEED-009** (`Direct auth.users Seeding`): Never insert directly into `auth.users` with NULL tokens or bare `ON CONFLICT (email)`.
- **SEED-010** (`Postgres Constraints, Server Guards & timestamptz Parsing`): Mirror UI guards with RLS + `CHECK`/`FK`; catch `23505`, `23503`, `23514` explicitly; parse `timestamptz` in UTC (`src/services/timestamps.ts`).
- **BUG-003** (`Supabase Storage Error Mapping`): Read `statusCode` before `status` for `StorageApiError` / `StorageError`.
- **LESSON-003** / **LESSON-004** (`Supabase MCP Migrations`): No migration expected for P2.2 (`public.students` already exists); if one is ever added, sync local timestamp and omit redundant `DROP POLICY IF EXISTS`.
- **SEED-011** (`Vercel Env, GH Secrets & gh pr edit`): Use `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>` when updating PR descriptions.
- **SEED-012** (`Public Repo Path Hygiene & Task Evidence Commits`): Keep all paths in tracked docs and `tasks/` repo-relative; commit `@live-verifier` updates to `tasks/TASK-*.md` before opening a PR.
- **LESSON-001** (`Dependency & Dev-Server Security`): Keep `"dev"` localhost-only (`"dev:host"` for LAN previews); run `npm ls` + `npm audit` after any dependency change (none expected for P2.2).
- **LESSON-002** (`Handover Prompt Timing`): Only emit the project-tracker Handover Prompt after PR merge.
- **LESSON-005** (`Pinned-Model Subagent Quota Fallback`): Orchestrator note — fall back to `self` on 429 from pinned-model agents.
- **LESSON-006** (`Live Verify Without .env.local`): Verify `.env.local` exists before live-verifying Supabase/auth flows (else record SKIPPED: env offline).
- **LESSON-008** (`Always Retro After Creating a PR`): Proactively run/offer `/retro` right after creating the PR.
- **LESSON-009** (`No Speculative Vendor Heuristics Behind P1/P2/P4 Gates`): Never hardcode unverified ZipGrade column names/aliases or lock a ZipGrade preset before the teacher's P2 CSV sample arrives; keep column suggestion generic and reserve presets for P6.1.
- **LESSON-010** (`Plain-Language Explanation in PR Descriptions`): Include a short plain-language explanation at the top of the PR body.
- **LESSON-011** (`Auto-Create Feature Branch After /project-manager`): Already satisfied on `feature/p2-2-student-roster-ui`.
