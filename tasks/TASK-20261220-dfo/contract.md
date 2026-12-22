# Integration Contract — Student Roster Screen & CSV Import Modal (P2.2)

> Locked FE/BE technical agreement for `P2.2` (`/students`, `CsvImportModal`, inline `+ Add Student`, and `src/services/studentsService.ts`).
> Companion Tier 2 artifacts: `tasks/pending/schema.md`, `tasks/pending/contracts/endpoints.md`.
> Upstream sources: `tasks/pending/spec.md`, `docs/api-discovery.md`, `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql`, `src/domain/rosterCsv.ts`, `src/services/database.types.ts`, `src/services/schemaValidators.ts`, `src/services/postgresErrors.ts`, `src/services/authErrors.ts`, `src/services/authService.ts`, `src/components/AuthProvider.tsx`, `src/components/AuthGuard.tsx`, `src/components/PausedDbBanner.tsx`, `src/hooks/useModalKeyboardGuard.ts`, `src/hooks/useDeviceMode.ts`, `src/App.tsx`, `src/components/AppShell.tsx`, `src/components/AppShell.css`, `src/styles/tokens.css`.

---

## 1. Endpoint Contract Table (`public.students` — Supabase PostgREST)

All `public.students` schema objects (table, `idx_students_section_name`, `trg_students_set_updated_at` / `public.set_updated_at()`, `uq_students_qr_value`, `students_*_not_blank` `CHECK` constraints, `REVOKE ALL FROM anon`, and `students_authenticated_*` RLS policies) are **ACTIVE** from `P1.1` (`supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql`). **Zero new migrations, Edge Functions, or npm dependencies are required.**

| UI Action | Method | PostgREST Path | SDK Operation | Status | Gap Strategy |
| --- | --- | --- | --- | --- | --- |
| Load / refresh / Retry global roster on `/students` | `GET` | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at&order=section.asc,name.asc` | `.from("students").select(STUDENT_COLUMNS).order("section", { ascending: true }).order("name", { ascending: true })` | **EXISTS** | N/A |
| Create single student (inline `+ Add Student`) | `POST` | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at` | `.from("students").insert(validatedInsert).select(STUDENT_COLUMNS).single()` | **EXISTS** | N/A |
| Update existing student by `entry.studentId` (`CsvImportModal` `toUpdate`) | `PATCH` | `/rest/v1/students?id=eq.<studentId>&select=id,name,section,qr_value,created_at,updated_at` | `.from("students").update(validatedUpdate).eq("id", entry.studentId).select(STUDENT_COLUMNS).single()` | **EXISTS** | N/A |
| Insert new student (`CsvImportModal` `toInsert`) | `POST` | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at` | `.from("students").insert(validatedInsert).select(STUDENT_COLUMNS).single()` | **EXISTS** | N/A |

- **Non-Destructive Guarantee:** `DELETE /rest/v1/students` is **prohibited** in P2.2. `src/services/studentsService.ts` exposes zero delete methods and MUST NEVER call `.delete()`. Existing students absent from an uploaded CSV remain untouched in Postgres and in roster state.
- **Explicit Column Projection:** Always select `STUDENT_COLUMNS = "id, name, section, qr_value, created_at, updated_at"` (exact `StudentRow` shape in `src/services/database.types.ts:24-50`).
- **Existing Endpoint / Error Test Signals:**
  - `src/services/postgresErrors.test.ts` — verifies `23505`, `23503`, `23514`, `42501`, `PGRST301..303`, HTTP `401`/`403`, and prototype-key safety.
  - `src/services/supabaseRls.integration.test.ts` — live-env gated verification of anon denial and authenticated `23505` / `23514`.
  - `src/services/supabaseStudentRestrict.integration.test.ts` — live-env gated verification of `submissions.student_id` `ON DELETE RESTRICT` (`23503`).

---

## 2. `src/services/studentsService.ts` TypeScript Contract

Follows the DI factory convention in `src/services/authService.ts` (`createAuthService(deps?)`). Reuses `StudentRow`, `StudentInsert`, `StudentUpdate` (`src/services/database.types.ts`), `validateStudentInput` / `ValidationIssue` (`src/services/schemaValidators.ts`), `toDomainDbError` / `DbErrorCode` (`src/services/postgresErrors.ts`), `isPausedOrUnreachableError` / `PAUSED_DB_USER_MESSAGE` (`src/services/authErrors.ts`), `TypedSupabaseClient` / `getSupabaseClient` (`src/services/supabaseClient.ts`), and `RosterDryRunDiff` / `RosterCsvError` (`src/domain/rosterCsv.ts`).

```ts
import type {
  RosterCsvError,
  RosterDryRunDiff,
} from "@/domain/rosterCsv";
import type {
  StudentInsert,
  StudentRow,
  StudentUpdate,
} from "@/services/database.types";
import type { DbErrorCode } from "@/services/postgresErrors";
import type { ValidationIssue } from "@/services/schemaValidators";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export const STUDENT_SELECT_COLUMNS =
  "id, name, section, qr_value, created_at, updated_at" as const;

export type StudentsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR";

export interface StudentsServiceError {
  readonly code: StudentsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly issues?: readonly ValidationIssue[];
}

export type StudentsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: StudentsServiceError };

export interface StudentImportEntryFailure {
  readonly operation: "insert" | "update";
  readonly lineNumber: number;
  readonly studentId?: StudentRow["id"];
  readonly qrValue: string;
  readonly error: StudentsServiceError;
}

export type StudentImportBatchStatus =
  | "success"
  | "partial_failure"
  | "failed"
  | "blocked";

export interface StudentImportBatchResult {
  readonly status: StudentImportBatchStatus;
  readonly inserted: readonly StudentRow[];
  readonly updated: readonly StudentRow[];
  readonly failed: readonly StudentImportEntryFailure[];
  readonly notAttemptedCount: number;
  readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  readonly error: StudentsServiceError | null;
}

export type StudentImportDiffInput = Pick<
  RosterDryRunDiff,
  "toInsert" | "toUpdate"
> & {
  readonly errors?: readonly RosterCsvError[];
};

export interface StudentsServiceDependencies {
  readonly client?: TypedSupabaseClient;
}

export interface StudentsService {
  listStudents(): Promise<StudentsServiceResult<readonly StudentRow[]>>;
  createStudent(
    input: StudentInsert,
  ): Promise<StudentsServiceResult<StudentRow>>;
  applyRosterDiff(
    diff: StudentImportDiffInput,
  ): Promise<StudentImportBatchResult>;
}

export function createStudentsService(
  deps?: StudentsServiceDependencies,
): StudentsService;
```

### Method Semantics

1. **`listStudents()`**
   - Resolves `deps?.client ?? getSupabaseClient()` inside `try/catch` (mapping `SupabaseConfigError` / config failure via `name === "SupabaseConfigError"` to `CONFIG_ERROR`, avoiding cross-realm `instanceof` issues per `LESSON-007`).
   - Runs `.from("students").select(STUDENT_SELECT_COLUMNS).order("section", { ascending: true }).order("name", { ascending: true })`.
   - Returns `{ ok: true, data: data ?? [] }` on success, or `{ ok: false, error: classifyStudentsError(error, status) }`.

2. **`createStudent(input)`**
   - Calls `validateStudentInput(input)` first. If `!validation.ok`, returns `{ ok: false, error: { code: "VALIDATION_ERROR", sqlState: null, httpStatus: null, userMessage: validation.issues[0]?.message ?? "Please check the student fields and try again.", retryable: false, constraint: null, rawError: null, issues: validation.issues } }` with **zero** Supabase calls.
   - Runs `.from("students").insert(validation.value).select(STUDENT_SELECT_COLUMNS).single()`.
   - Returns `{ ok: true, data }` on success, or `{ ok: false, error: classifyStudentsError(error, status) }`.
   - Never mutates caller `input`.

3. **`applyRosterDiff(diff)`**
   - **Defense-in-depth block:** If `Array.isArray(diff.errors) && diff.errors.length > 0`, returns immediately with **zero** DB calls:
     `{ status: "blocked", inserted: [], updated: [], failed: [], notAttemptedCount: diff.toUpdate.length + diff.toInsert.length, abortedReason: null, error: { code: "VALIDATION_ERROR", ... userMessage: "Fix all CSV validation and duplicate QR errors before importing." } }`.
   - **Execution strategy:** **Sequential** (`for...of`), **updates first (`diff.toUpdate`), then inserts (`diff.toInsert`)**. Rationale: avoids spiking Supabase Free Postgres connections, yields deterministic execution order, and stops immediately on session expiry or DB pause.
   - **Per-entry update predicate:** Validate `entry.studentId` is a non-blank string and validate every own property in `entry.update` (`Object.hasOwn(entry.update, key)` for `"name" | "section" | "qr_value"` — trims strings and rejects blank/non-string values so partial `StudentUpdate` objects work cleanly while blank fields fail before hitting Postgres). Call `.from("students").update(validatedUpdate).eq("id", entry.studentId).select(STUDENT_SELECT_COLUMNS).single()`.
   - **Per-entry insert:** Validate `entry.student` via `validateStudentInput(entry.student)`. Call `.from("students").insert(validation.value).select(STUDENT_SELECT_COLUMNS).single()`.
   - **Zero deletes:** Never calls `.delete()`.
   - **Abort vs continue rules:**
     - `AUTH_REQUIRED` (`401` / `PGRST301..303`) → push failing entry to `failed`, set `abortedReason = "AUTH_REQUIRED"`, `error = classified`, compute `notAttemptedCount` for remaining untouched entries, **break immediately** (do not fire doomed follow-up requests).
     - `PAUSED_OR_UNREACHABLE` → push failing entry to `failed`, set `abortedReason = "PAUSED_OR_UNREACHABLE"`, `error = classified`, compute `notAttemptedCount` for remaining untouched entries, **break immediately**.
     - Row-level errors (`VALIDATION_ERROR`, `UNIQUE_VIOLATION` / `23505`, `CHECK_VIOLATION` / `23514`, `RLS_DENIED` / `42501`, `NOT_FOUND` / `PGRST116`, `UNKNOWN_DB_ERROR`) → push failing entry to `failed` and **continue** processing remaining entries so partial commits and every row failure are accurately reported.
   - **Status derivation (impossible to misreport partial failure as full success):**
     - `failed.length === 0 && notAttemptedCount === 0 && abortedReason === null` → `"success"`, `error: null`.
     - `(inserted.length > 0 || updated.length > 0)` (with `failed.length > 0 || notAttemptedCount > 0`) → `"partial_failure"`, `error: abortedError ?? failed[0].error`.
     - Otherwise → `"failed"`, `error: abortedError ?? failed[0].error`.
   - **Zero-row no-op:** `{ toInsert: [], toUpdate: [] }` returns `{ status: "success", inserted: [], updated: [], failed: [], notAttemptedCount: 0, abortedReason: null, error: null }` with zero DB calls (UI disables Confirm Import when both arrays are empty per AC-16).

---

## 3. Error Classification & Auth-Escalation Contract

### Step 1 — PostgREST Response Envelope Merge

`@supabase/supabase-js` places HTTP `status` on the **outer** response object `{ data, error, status, statusText }`, NOT inside `error`. Always merge before classifying:

```ts
function mergePostgrestError(error: unknown, status?: number): unknown {
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...record };
    if (
      typeof status === "number" &&
      Number.isInteger(status) &&
      !Object.hasOwn(record, "status")
    ) {
      merged.status = status;
    }
    return merged;
  }
  if (typeof status === "number" && Number.isInteger(status)) {
    return { message: typeof error === "string" ? error : "", status };
  }
  return error;
}
```

### Step 2 — Mandatory Classification Precedence

Order matters because `toDomainDbError()` does **not** recognize `502`/`503`/`504` or `PGRST116`, and `classifyAuthError()` maps HTTP `403` to `INVALID_CREDENTIALS`:

| Priority | Match Condition (against `mergedError`) | `StudentsServiceError.code` | `userMessage` | Escalation / UI Action |
| --- | --- | --- | --- | --- |
| 1 | `rawName === "SupabaseConfigError"` | `CONFIG_ERROR` | `"Supabase is not configured for this environment."` | Inline config error; never mock students. |
| 2 | `code` in `{"PGRST301","PGRST302","PGRST303"}` or `status === 401` | `AUTH_REQUIRED` | `"Your session has expired. Please sign in again to continue."` | **Call `useAuth().reportAuthError(error.rawError)`** → triggers `SessionExpiredModal` without unmounting workspace. Preserve inputs underneath. |
| 3 | `isPausedOrUnreachableError(mergedError)` (HTTP `502`/`503`/`504`, `520..530`, `540`, `status === 0`, `TypeError`, `AbortError`, `TimeoutError`, or paused message pattern) | `PAUSED_OR_UNREACHABLE` | `PAUSED_DB_USER_MESSAGE` (`"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."`) | **Render local `PausedDbBanner`** with Retry (kept mounted while retry is in flight per `BUG-005`). Preserve form/modal inputs. **Do NOT call `reportAuthError()`** (otherwise `AuthGuard` covers the workspace in `inert` with its global modal, hiding the local Retry banner and form recovery state). |
| 4 | `toDomainDbError(mergedError).code === "RLS_DENIED"` (SQLSTATE `42501` or HTTP `403`) | `RLS_DENIED` | `"You do not have permission to perform this action."` | Inline permission error; preserve form/modal inputs. **NEVER call `reportAuthError()`** (see `src/services/authErrors.ts:266-275`, which maps HTTP `403` to `INVALID_CREDENTIALS`). |
| 5 | `toDomainDbError(mergedError).code === "UNIQUE_VIOLATION"` (SQLSTATE `23505`) | `UNIQUE_VIOLATION` | When `constraint === "uq_students_qr_value"`: `"A student with this QR value already exists."` (else `domainErr.userMessage`). | Inline duplicate QR error; preserve form inputs; never echo raw Postgres `details`. |
| 6 | `toDomainDbError(mergedError).code === "CHECK_VIOLATION"` (SQLSTATE `23514`) | `CHECK_VIOLATION` | Prototype-safe `Map` lookup on `domainErr.constraint`: `students_name_not_blank` → `"Student name must not be blank."`, `students_section_not_blank` → `"Section must not be blank."`, `students_qr_value_not_blank` → `"QR value must not be blank."`, else `domainErr.userMessage`. | Inline validation error; preserve form inputs. |
| 7 | `code === "PGRST116"` (0 rows on `.update().eq("id", studentId).select(...).single()`) | `NOT_FOUND` | `"Student record was not found. Refresh the roster and try again."` | Record in `failed[]` on batch update; keep modal open. |
| 8 | Fallback | `UNKNOWN_DB_ERROR` | `"An unexpected database error occurred. Please try again."` (`retryable: true`) | Inline error with no raw SQL/Postgres details. |

- **Cross-realm safety (`LESSON-007`):** `studentsService.ts` and UI file/error handlers avoid `instanceof Error` and `instanceof Uint8Array` narrowing; use `typeof`, `ArrayBuffer.isView()`, `Object.hasOwn()`, and `Map`/`Set`.
- **Single-check helper for `error.rawError`:** Always retain `mergedError` in `StudentsServiceError.rawError` so callers passing `error.rawError` into `useAuth().reportAuthError(error.rawError)` preserve both `code` (`PGRST301..303`) and merged HTTP `status` (`401`).

---

## 4. Pending Reconciliation Closures (from `tasks/pending/spec.md`)

### 4.1 Exact `src/domain/rosterCsv.ts` Exports & `RosterDryRunDiff` Shape

Confirmed directly against `src/domain/rosterCsv.ts`:

- `ROSTER_CSV_PREVIEW_LIMIT = 5 as const`
- `parseRosterCsvBytes(input: Uint8Array | ArrayBuffer): ParsedCsvBytesResult`
- `suggestRosterColumnMapping(headers: readonly string[]): Partial<RosterColumnMapping>`
- `computeRosterDryRunDiff(parsed: ParsedCsvResult, mapping: RosterColumnMapping, existingRoster: readonly StudentRow[]): RosterDryRunDiff`
- **`RosterDryRunDiff` exact fields:**
  - `headers: readonly string[]`
  - `previewRows: readonly ParsedCsvRow[]` (capped at `ROSTER_CSV_PREVIEW_LIMIT` = `5`)
  - `encoding: "utf-8" | "windows-1252"`
  - `hadBom: boolean`
  - `totalNonBlankDataRows: number`
  - `newCount: number` (`=== toInsert.length`)
  - `updatedCount: number` (`=== toUpdate.length`)
  - **`skipped: number`** (`=== unchanged.length + invalid.length` — confirmed: **NOT** `unchangedCount`)
  - `toInsert: readonly RosterInsertEntry[]` (`{ lineNumber, student: StudentInsert }`)
  - `toUpdate: readonly RosterUpdateEntry[]` (`{ lineNumber, studentId, qr_value, name, section, previousName, previousSection, changedFields, update: StudentUpdate }`)
  - `unchanged: readonly RosterUnchangedEntry[]` (`{ lineNumber, studentId, student }`)
  - `invalid: readonly RosterInvalidEntry[]` (`{ lineNumber, rawCells, errors }`)
  - `errors: readonly RosterCsvError[]` (`{ code, message, lineNumber?, field?, header?, qrValue?, conflictingLineNumbers? }`)

### 4.2 Client-Side CSV Byte-Size Cap Constant

No CSV byte-size cap constant exists yet in `src/` (only `WARPED_SHEET_MAX_BYTES = 2_097_152 as const` in `src/services/database.types.ts:2`).

- **Locked Constant:** `export const ROSTER_CSV_MAX_BYTES = 2_097_152 as const;` (2 MiB, matching repo numeric-separator convention; comfortably fits 20,000+ roster rows while blocking giant uploads before reading into memory).
- **Module Location:** `src/domain/rosterCsv.ts` (alongside `ROSTER_CSV_PREVIEW_LIMIT`, keeping shared constants in `.ts` modules per `SEED-001` / `AC-22`).
- **Pre-Parse Enforcement Boundary:** In `CsvImportModal`'s file-input handler:
  1. Check `file.size > ROSTER_CSV_MAX_BYTES` **before** calling `file.arrayBuffer()` or `parseRosterCsvBytes()`.
     - On `file.size > ROSTER_CSV_MAX_BYTES`: show inline error stating the `2 MB` limit, clear any prior `parsedCsv` / `mapping` / `diff` / `encoding` notice / submit errors, keep Confirm Import disabled, and **do NOT call `parseRosterCsvBytes`**.
     - On `file.size === ROSTER_CSV_MAX_BYTES`: allowed; proceeds to `file.arrayBuffer()` and `parseRosterCsvBytes()`.
  2. Check `file.size === 0` before calling `file.arrayBuffer()` / `parseRosterCsvBytes()` and display a clear empty-file inline error.
  3. Wrap `file.arrayBuffer()` in `try/catch` (no `instanceof Error` / `instanceof Uint8Array` narrowing per `LESSON-007`).
  4. Increment and re-check a monotonic `fileAttemptIdRef` after `await file.arrayBuffer()` (and on unmount) so a slower earlier read never overwrites a newer selection.

### 4.3 `CsvImportModal` Accessibility, Focus Containment & Keyboard Guard Contract

`useModalKeyboardGuard(open, dialogRef)` (`src/hooks/useModalKeyboardGuard.ts:8-57`) **unconditionally suppresses `Escape`** because it was built for non-dismissible recovery overlays (`SessionExpiredModal`, `AuthGuard`).

- **Do NOT modify `useModalKeyboardGuard.ts`** and **do NOT pass `open` while idle**.
- **Locked Dual-State Keyboard Contract:**
  - **When `open && isSubmitting`:** invoke `useModalKeyboardGuard(open && isSubmitting, dialogRef)` so `Escape` and global shortcuts are suppressed while DB writes are in flight. Disable Close (`X`), Cancel, and backdrop click.
  - **When `open && !isSubmitting`:** attach a capture-phase `keydown` listener inside `CsvImportModal` that:
    - Handles `Escape` with `event.preventDefault()`, `event.stopImmediatePropagation()`, and calls `onClose()`.
    - Suppresses global workspace shortcuts outside the dialog (`stopImmediatePropagation()`) while allowing standard text-editing shortcuts (`Ctrl/Cmd/Alt + A/C/V/X/Z`) inside the dialog.
- **Background `inert` Containment (`BUG-006`):** Mirror `src/components/AuthGuard.tsx:146-151`. The `inert` attribute MUST sit on a sibling wrapper enclosing `<AppShell>` (rail + topbar + roster content) — NEVER on an ancestor of `CsvImportModal` — so Tab/pointer interaction cannot reach behind the modal.
- **Focus Management:**
  - On open: move initial focus inside the dialog (e.g., dialog close button or file input).
  - On close (idle `Escape`, Cancel, Close button, backdrop click, or full import success): restore focus to the `Import CSV` trigger button (guarded so missing/unmounted trigger refs fail safely).
- **Layering (`BUG-002`):** Reuse `.overlay-backdrop.center` (`z-index: 60` > `.app-shell__rail` `z-index: 30` and desktop tooltips `z-index: 40`) and `.modal-panel` from `src/styles/tokens.css:425-455`.
- **Encoding Warning:** Render Windows-1252 notice (warning to verify accented characters like `Ñ` / `Peña` in the 5-row preview) **iff** `parsed.encoding === "windows-1252"`. Clear/hide on UTF-8 upload or file error.

### 4.4 `/students` Table Columns, Controls & State Contracts

- **Table Columns:** Strictly `StudentRow` fields only — `Name` (`student.name`), `Section` (`student.section`), `QR Value` (`student.qr_value`). No unrequested "Exams Graded" aggregate column, no inline edit button, no delete button.
- **Sort Invariant:** Ordered by `section ASC, name ASC` on initial load, refresh, single-student insert merge, and CSV import refresh (use `localeCompare` or deterministic code-point comparator consistent with Postgres ascending order; preserve DB order directly on load/refresh).
- **Search & Section Filter:**
  - Case-insensitive substring search across `name`, `section`, and `qr_value`.
  - Section dropdown defaults to `"All sections"`, built via `Set<string>` (prototype-safe per `SEED-008`), sorted deterministically ascending, composed with search via logical AND.
  - Prototype-like section labels (`"constructor"`, `"toString"`, `"__proto__"`) MUST render and filter cleanly without error.
  - If the selected section disappears after a roster refresh, reset filter state to `"All sections"`.
  - Hoist empty fallback arrays (`const EMPTY_STUDENTS: readonly StudentRow[] = [];`) to module scope (`SEED-003`).
- **Count Summary:** Unfiltered: `"{total} students"` (singular `"1 student"`). Filtered: `"{filtered} of {total} students"`.
- **Distinct Screen States:**
  - `loading`: visible loading indicator (never empty-roster copy); `attemptId` ref guards stale responses.
  - `paused_db`: local `PausedDbBanner` (`PAUSED_DB_USER_MESSAGE`) with Retry; **stays mounted while Retry is in flight** (`isRetrying={true}` per `BUG-005`). Mutating CTAs disabled while no verified roster is loaded.
  - `error`: inline error message with Retry (for `RLS_DENIED`, `CONFIG_ERROR`, `UNKNOWN_DB_ERROR`).
  - `ready` with `students.length === 0`: empty-roster state (desktop: actionable hint pointing to `Import CSV` / `+ Add Student`; mobile read-only: read-only empty copy, no mutating CTAs).
  - `ready` with `students.length > 0 && filteredStudents.length === 0`: zero-match state with `Clear filters` button (never empty-roster copy).
  - `ready` with `filteredStudents.length > 0`: roster table (`name`, `section`, `qr_value`).
- **Device Capability Gating (`useDeviceMode()`):**
  - `mode === "desktop"`: render `Import CSV`, `+ Add Student`, `CsvImportModal`, and inline add form regardless of viewport width (including narrow `375px` desktop windows).
  - `mode === "mobile-readonly"`: do **NOT** render `Import CSV`, `+ Add Student`, `CsvImportModal`, or inline add form in the DOM; search, section filter, and read-only roster remain active.
- **Session-Paused Gating (`useAuth().isSessionPaused`):**
  - While `isSessionPaused === true`, disable `+ Add Student`, `Import CSV`, inline Save, and `Confirm Import`.
- **Confirm Import Disable Predicate:**
  Disabled whenever ANY is true:
  - `!parsedCsv || parsedCsv.errors.length > 0`
  - Any of `mapping.name`, `mapping.section`, or `mapping.qr_value` is blank/unmapped
  - `!diff || diff.errors.length > 0`
  - `diff.toInsert.length === 0 && diff.toUpdate.length === 0`
  - `isSubmitting || isSessionPaused`
- **Import Completion Rules:**
  - `status === "success"`: refresh roster (or merge & sort `section ASC, name ASC`), close modal, restore focus to `Import CSV`, surface confirmation notice with `inserted.length` and `updated.length`.
  - `status === "partial_failure"` or `status === "failed"`: keep modal open, display succeeded counts (`inserted.length`, `updated.length`), failed count (`failed.length`), `notAttemptedCount` (when aborted), and per-entry line/QR/reason list; trigger roster refresh when `inserted.length > 0 || updated.length > 0` so committed rows appear immediately; escalate `AUTH_REQUIRED` via `reportAuthError()` or render local `PausedDbBanner` when `abortedReason === "PAUSED_OR_UNREACHABLE"`.
  - `status === "blocked"`: keep modal open, show `error.userMessage` (no DB writes occurred).
- **Inline `+ Add Student` Rules:**
  - Labeled fields: `name`, `section`, `qr_value` + `Save Student` and `Cancel`.
  - Monotonic `addAttemptIdRef` + `disabled={isAdding || isSessionPaused}` prevents double submit.
  - Client/DB errors (`VALIDATION_ERROR`, `UNIQUE_VIOLATION`, `CHECK_VIOLATION`, `RLS_DENIED`, `PAUSED_OR_UNREACHABLE`, `UNKNOWN_DB_ERROR`) preserve all three input values.
  - `AUTH_REQUIRED` calls `reportAuthError(error.rawError)` and preserves input values underneath `SessionExpiredModal`.
  - Success clears and collapses form, restores focus to `+ Add Student`, inserts returned `StudentRow` in `section ASC, name ASC` order, updates section dropdown & count summary.

### 4.5 `App.tsx` Wiring & `Quick-Start Batch Scan` Scoping

- Extend `AppProps` in `src/App.tsx`:
  ```ts
  export interface AppProps {
    readonly authService?: AuthService;
    readonly client?: TypedSupabaseClient;
    readonly studentsService?: StudentsService;
  }
  ```
- Pass optional `studentsService` and `client` into `WorkspaceView`. Inside `WorkspaceView`, memoize:
  ```ts
  const resolvedStudentsService = useMemo<StudentsService>(
    () => studentsService ?? createStudentsService(client ? { client } : undefined),
    [studentsService, client],
  );
  ```
- Scope the `Quick-Start Batch Scan` `<section>` (`src/App.tsx:166`) strictly to `isDesktop && effectiveNav === "exams"` so `/students` renders the Student Roster screen without the unrelated batch-scan drop strip.
- Render `StudentRosterScreen` when `effectiveNav === "students"`, keeping `AppShell` rail (`z-index: 30`) and tooltips (`z-index: 40`) intact.
- Coordinate `isImportModalOpen` so `<AppShell>` sits inside the sibling `inert={isImportModalOpen ? true : undefined}` wrapper while `CsvImportModal` mounts outside it (matching `AuthGuard.tsx:146-151`).
- Keep `src/lib/router.ts` (`/students` ↔ `"students"`) and `src/lib/navigation.ts` (`desktopOnly: false`) unchanged — both are already wired.
- Reuse design tokens from `src/styles/tokens.css` (`.glass-card`, `.btn`, `.btn-primary`, `.btn-white`, `.btn-amber`, `.btn-sm`, `.pill-*`, `.alert-banner`, `.alert-amber`, `.alert-olive`, `.alert-danger`, `.input`, `.select`, `.field`, `.overlay-backdrop.center`, `.modal-panel`).
