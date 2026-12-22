# Spec — Student Roster Screen & CSV Import Modal (P2.2)

## Feature Summary

Build the P2.2 Student Roster screen (`/students`), the desktop-only `CsvImportModal`, and the desktop-only inline `+ Add Student` flow for Tsek Grade. Teachers can view, search (by name, section, or QR value), and section-filter the global roster ordered by `section ASC, name ASC`, with distinct loading, empty-roster, zero-match, paused-DB recovery, and session-expiry states. On desktop devices (`useDeviceMode().mode === 'desktop'`), teachers can add single students inline or import/update students from a `.csv` file featuring a pre-parse client-side byte-size cap, automatic UTF-8 vs Windows-1252 decoding notice, 5-row preview (`ROSTER_CSV_PREVIEW_LIMIT`), flexible column mapping (`name`, `section`, `qr_value` with no unverified vendor presets), dynamic dry-run diffing, strict blocking on any validation/duplicate `qr_value` error, and non-destructive upsert (`toUpdate` by `entry.studentId`, `toInsert` for new rows, never deleting absent students). On mobile devices (`useDeviceMode().mode === 'mobile-readonly'`), `Import CSV` and `+ Add Student` are hidden while the searchable, section-filterable read-only roster remains fully functional — gated strictly on device capability via `useDeviceMode()`, never viewport width alone.

## Acceptance Criteria

### Routing, Layout & Device Gating

1. **AC-1 (`/students` Route & Auth Gate):** Authenticated users navigating to `/students` render the Student Roster screen within the application shell (`<must match codebase convention — see context.md "Patterns to Follow">`), keeping the slim left icon rail anchored to the viewport edge with explicit `z-index` layering above frosted-glass cards (`backdrop-filter`) so tooltips, dropdowns, and modals are never occluded (`BUG-002`). Unauthenticated users cannot read or write student data (existing auth guard + Supabase RLS).
2. **AC-2 (Desktop Capability Gating — Narrow Window Included):** When `useDeviceMode().mode === 'desktop'`, both `Import CSV` and `+ Add Student` are rendered and operable regardless of viewport width (including narrow desktop split-screen windows).
3. **AC-3 (Mobile Read-Only Gating):** When `useDeviceMode().mode === 'mobile-readonly'`, neither `Import CSV` nor `+ Add Student` is rendered in the DOM, neither `CsvImportModal` nor the inline add-student form can be opened, and the searchable, section-filterable read-only roster table remains fully functional. Device gating uses `useDeviceMode()` strictly — never viewport-width media queries alone.

### Global Roster Display, Search, Filter & States

4. **AC-4 (Ordering, Columns & Count Summary):** Roster reads request rows ordered by `section ASC, name ASC` using existing `StudentRow` types (`src/services/database.types.ts`) and display `name`, `section`, and `qr_value` for each student alongside a count summary showing total count when unfiltered and filtered-vs-total count when search or section filtering is active.
5. **AC-5 (Case-Insensitive Search):** Entering text in the search input filters visible rows case-insensitively (substring match) across `name`, `section`, and `qr_value`. Clearing the search restores matching rows. Empty fallback arrays/objects are hoisted to module scope (`SEED-003`).
6. **AC-6 (Prototype-Safe Section Filter):** A section filter control defaults to `"All sections"` and lists distinct section values from the loaded roster in deterministic ascending order, composed with the search filter (logical AND). Section grouping/deduplication uses `Map`/`Set` or `Object.create(null)` + `Object.hasOwn()` (never raw `key in obj` or `obj[untrustedKey]`, per `SEED-008`) so strings like `constructor`, `toString`, or `__proto__` behave as ordinary section labels without error. If the currently selected section no longer exists after a roster refresh, the filter resets cleanly to `"All sections"`.
7. **AC-7 (Loading State & Race Guard):** While the initial roster fetch is in flight, a visible loading state is rendered (never a premature "no students" empty state). Fetch/refresh handlers guard against stale overlapping responses and unmount updates with a monotonic `attemptId` ref (`SEED-006`, `BUG-005`).
8. **AC-8 (Distinct Empty States):**
   - When the loaded roster contains `0` students total, display a clear empty-roster state (on desktop: actionable guidance/entry to `Import CSV` or `+ Add Student`; on mobile read-only: read-only empty message without mutating CTAs).
   - When the loaded roster contains `>= 1` student but active search/section filters match `0` rows, display a distinct zero-match state with a control to clear search/filters (never showing the "no students exist" copy).
9. **AC-9 (Error State, Paused-DB Recovery & Session Expiry):**
   - When loading fails due to a paused/unreachable database or network failure, render a recovery banner with a Retry action. Keep the recovery banner mounted while a retry is in flight (never gate the banner on a status the retry itself clears, per `BUG-005`), re-checking `attemptId` after `await`.
   - When any roster read or write returns HTTP `401` or PostgREST `PGRST301`, `PGRST302`, or `PGRST303`, invoke the app's existing session-expiry handler (`<must match codebase convention — see context.md "Patterns to Follow">`).
   - Other load errors display a non-crashing inline error message with Retry.

### `CsvImportModal` (Desktop-Only)

10. **AC-10 (Accessible Modal, Focus Containment & Keyboard Guard):** Opening `CsvImportModal` renders an `aria-modal="true"` dialog with an accessible title/label, sets `inert` on background content while open (`BUG-006`), moves initial focus inside the dialog, restores focus to the `Import CSV` trigger on close, integrates `useModalKeyboardGuard` (suppressing global keyboard shortcuts and closing on `Escape` only when not submitting), and layers above frosted-glass cards with explicit `z-index` (`BUG-002`). Close, Cancel, backdrop click, and `Escape` are disabled while import submission is in flight.
11. **AC-11 (File Input & Pre-Parse Byte-Size Cap):** The file input accepts `.csv` and `text/csv`. Before reading bytes into memory or invoking `parseRosterCsvBytes`, check `file.size` against the client-side CSV byte-size cap constant (defined in a `.ts` module; exact symbol/limit `<must match codebase convention — see context.md "Patterns to Follow">`). Files strictly exceeding the cap are rejected immediately with a clear inline error stating the limit, `parseRosterCsvBytes` is NOT called, no stale preview/diff remains visible, and Confirm Import stays disabled. Empty (`0`-byte) or unreadable/malformed files display a clear inline error without crashing; error/buffer checks avoid realm-sensitive `instanceof Uint8Array` / `instanceof Error` narrowing (`LESSON-007`).
12. **AC-12 (Parsing & Flexible Column Mapping — No Speculative Presets):** Valid files within the byte-size cap are parsed via `parseRosterCsvBytes`, initial mapping is suggested via `suggestRosterColumnMapping`, and dry-run diff is computed via `computeRosterDryRunDiff` against the currently loaded roster. Mapping selectors allow mapping any CSV header (or unmapped/none) to `name`, `section`, and `qr_value` flexibly, using prototype-safe header lookups (`SEED-008`). No hardcoded unverified ZipGrade column names or vendor presets are added (`LESSON-009`).
13. **AC-13 (5-Row Preview Table):** Once a CSV is parsed, display a preview table of up to `ROSTER_CSV_PREVIEW_LIMIT` (`5`) parsed data rows with headers clearly indicating the uploaded columns (and current mapping assignments).
14. **AC-14 (Windows-1252 Encoding Fallback Notice):** When `parseRosterCsvBytes` returns `encoding === "windows-1252"`, display a clear, visible warning notice instructing the teacher to verify accented names (e.g. `Ñ` / `Peña`) in the 5-row preview before confirming import. When a file is decoded without Windows-1252 fallback (e.g. UTF-8), do not render this warning (including after re-uploading a UTF-8 file following a Windows-1252 file).
15. **AC-15 (Dynamic Dry-Run Diff & Summary):** Changing any column mapping selector (`name`, `section`, `qr_value`) immediately recomputes `computeRosterDryRunDiff` against the currently loaded roster and updates the dry-run summary showing counts for:
    - New (`toInsert.length`)
    - Updated (`toUpdate.length`)
    - Unchanged/skipped (`<exact property name: unchangedCount vs skipped — see context.md "Patterns to Follow">`)
    - Validation errors (`diff.errors.length`), displaying each error with its exact CSV line number(s) and reason (including duplicate `qr_value` errors and missing required fields).
    Selecting a new file clears previous parse/mapping/diff/submit errors; a monotonic `attemptId` guard ensures a slower earlier file read never overwrites a newer selection.
16. **AC-16 (Confirm Import Disable Conditions):** The Confirm Import button MUST be disabled whenever any of the following is true:
    - No valid CSV is parsed/loaded
    - Column mapping is incomplete (any of `name`, `section`, or `qr_value` is unmapped)
    - `diff.errors.length > 0` (including duplicate `qr_value` errors within the uploaded CSV)
    - `toInsert.length === 0 && toUpdate.length === 0` (zero actionable changes, e.g. header-only CSV or all rows unchanged)
    - Import submission is currently in flight
17. **AC-17 (Non-Destructive Upsert Execution — Update by `entry.studentId`):** On Confirm Import:
    - Execute every `toUpdate` entry strictly by `entry.studentId` (`.update(entry.update).eq("id", entry.studentId)` or service wrapper enforcing that predicate) so untrimmed legacy DB rows still match and update cleanly.
    - Execute every `toInsert` entry as an insert.
    - NEVER issue any `DELETE` against `students` — existing students absent from the newly uploaded CSV remain intact in both the database and the roster UI.
    - Re-uploading a CSV where an existing `qr_value` has a new `section` updates that student's `section` without creating a duplicate or removing absent students.
18. **AC-18 (Import Write Error Handling & Partial-Failure Reporting):** During Confirm Import:
    - Explicitly handle Postgres errors `23505` (duplicate `qr_value`), `23514` (check constraint violation), `42501` (permission/RLS denied), HTTP `401` / `PGRST301..303` (session expiry handler triggered), and paused-DB/unreachable failures.
    - On partial failure (some writes succeed, one or more fail), NEVER report full success and NEVER silently drop errors: keep the modal open, display succeeded count vs failed count plus per-row/reason failure details, and refresh/sync roster state so committed rows are reflected.
    - On full success, refresh/update roster state (sorted `section ASC, name ASC`), close the modal cleanly (restoring focus), and surface a confirmation notice summarizing inserted and updated counts.

### Inline `+ Add Student` (Desktop-Only)

19. **AC-19 (Form Toggle, Labels & Client Validation):** On desktop mode, clicking `+ Add Student` opens an inline form with labeled fields for `name`, `section`, and `qr_value`, plus Save and Cancel controls. Submitting runs `validateStudentInput`; validation errors render inline without calling the backend and without clearing user inputs.
20. **AC-20 (Single-Student Submit & Explicit Error Handling):**
    - While submitting, the submit control is disabled and guarded by a monotonic `attemptId` ref to prevent double submits.
    - On `23505` (duplicate `qr_value`), display a clear inline duplicate-QR error message and preserve all entered form values (`name`, `section`, `qr_value`).
    - On `23514` (check violation) or `42501` (RLS/permission denied), display an explicit inline error message while preserving form values.
    - On paused-DB/unreachable errors, display recovery feedback with retry capability while preserving form values.
    - On HTTP `401` or `PGRST301..303`, invoke the session-expiry handler.
21. **AC-21 (Add Student Success):** On successful insert, clear and collapse the inline form (restoring focus to `+ Add Student`), immediately reflect the new student in the roster ordered by `section ASC, name ASC`, update the section filter options, and update the student count summary.

### Cross-Cutting Code Quality, Reuse & Privacy Hygiene

22. **AC-22 (React Hook & Module Hygiene):** All React hooks are declared unconditionally before any early returns (`SEED-002`); empty fallback collections are hoisted to module scope (`SEED-003`); `.tsx` files export only React components and TypeScript types (`SEED-001`), placing shared constants/helpers (such as CSV file-size cap and error-message formatters) in `.ts` modules.
23. **AC-23 (Reuse & Zero New Dependencies):** Reuse `StudentRow` / `StudentInsert` / `StudentUpdate` (`src/services/database.types.ts`), `src/services/schemaValidators.ts`, `src/domain/rosterCsv.ts`, `src/services/postgresErrors.ts`, `useDeviceMode`, and `useModalKeyboardGuard`. Add zero new npm dependencies and run zero autonomous Supabase schema or data mutations.
24. **AC-24 (Design Tokens & Fixture Privacy):** Follow the Warm Sand & Burnt Amber frosted-glass direction (`#fcfaf4`, `#ebd999`, `#b85e00`, Olive Green `#58771e` primary action, Deep Slate `#1b3644` typography). Use only fictional placeholder student names and dummy QR strings in all tests and fixtures, and only repository-relative paths in tracked docs and task files (`SEED-012`).

## Out of Scope

- Vendor-specific ZipGrade CSV column presets or auto-remembered column mappings (blocked on P2 teacher sample CSV; reserved for P6.1 per `LESSON-009`).
- Duplicate `qr_value` "keep first / keep last" conflict-resolution overrides inside `CsvImportModal` (P2.2 strictly blocks Confirm Import when `diff.errors.length > 0`; teacher fixes CSV and re-uploads).
- Deleting or archiving individual students (students are never hard-deleted per `PROJECT_OVERVIEW.md §6`).
- Editing an existing student row inline on the roster table (updates occur via CSV re-upload upsert on `qr_value`).
- Exporting the roster to CSV, printing QR sheets, or linking students to exam results/submissions (separate phases).
- Server-side Edge Functions, Supabase schema migrations, or new npm dependencies.
- Mobile roster creation/editing/import flows (explicitly desktop-only per `PROJECT_OVERVIEW.md §8`).
- Bulk pagination / virtualized scrolling (keep roster rendering simple for v1; revisit only if roster sizes warrant it).

## Fallback Behaviors

- **Supabase env missing / unconfigured:** Reuse the app's existing unconfigured-auth/client boundary — never crash or silently mock student records.
- **Database paused / unreachable during roster load:** Show the recovery banner with a Retry action; keep the banner visible during retry; disable import/add mutations while no verified roster state is loaded (or explain clearly why roster import requires the current roster to diff against).
- **Database paused / unreachable during `+ Add Student` or CSV Confirm Import:** Keep the form/modal open with entered values / preview intact, display a clear unreachable-DB error message with retry option, and never silently discard or fake a successful save.
- **Session expired (`401` / `PGRST301..303`) during load, add, or import:** Trigger the app's existing session-expiry handler immediately instead of leaving the user stuck on a broken mutation screen.
- **Permission denied (`42501`):** Show an explicit permission error message (no raw Postgres internals) and keep form/modal inputs intact.
- **Legacy untrimmed DB `qr_value` rows:** Update strictly by `entry.studentId` (`.eq("id", entry.studentId)`), never assuming the stored `qr_value` string matches trimmed CSV input.

## Resolved Ambiguities

- **Duplicate `qr_value` policy (`workflow.md §5` "fix or keep first/last" vs `implementation-plan.md §P2.2`):** Resolved by PM handoff decision — P2.2 strictly disables Confirm Import whenever `diff.errors.length > 0` (including duplicate `qr_value` errors citing exact line numbers). The teacher fixes the CSV and re-uploads; "keep first/last" mutation is Out of Scope.
- **ZipGrade CSV presets & auto-remembering (`workflow.md §4A` vs P2 gate / `LESSON-009`):** Resolved — P2 teacher sample CSV has not arrived yet, so P2.2 uses flexible manual/generic column mapping only with zero hardcoded vendor column names; locked preset & auto-remembering wait for P6.1.
- **Narrow desktop browser window (`workflow.md §5` vs viewport queries):** Resolved — Gate `Import CSV` and `+ Add Student` strictly on `useDeviceMode().mode === 'desktop'`, never viewport width.
- **Partial update strategy for untrimmed DB rows:** Resolved — Execute `toUpdate` rows by `entry.studentId` (`.update(entry.update).eq("id", entry.studentId)`) rather than matching on `qr_value`.
- **Client-side file-size cap enforcement point:** Resolved — Enforce against `file.size` at the file-input boundary BEFORE calling `parseRosterCsvBytes`.
- **Modal accessibility & focus containment (`BUG-006`):** Resolved — `aria-modal="true"`, background `inert`, initial focus moved inside dialog, focus restored on close, plus `useModalKeyboardGuard`.
- **Paused-DB retry banner visibility (`BUG-005`):** Resolved — Keep recovery banner mounted while retry is in flight and guard every async branch with monotonic `attemptId`.
- **Cross-realm Web API checks (`LESSON-007`):** Resolved — Avoid `instanceof Uint8Array` / `instanceof Error` narrowing around `File` / buffer / decoding boundaries tested under `jsdom`.

## Fail-First RED Test Matrix

> Mandatory P2.2 spec cases from `docs/implementation-plan.md` are marked **[MANDATORY]** first. All fixtures use fictional placeholder names and dummy QR strings (`STU-QR-*`).

| ID | Category | Test Case | Expected RED → GREEN Assertion | Covers |
| --- | --- | --- | --- | --- |
| T-01 | **[MANDATORY]** Modal / Duplicate QR | CSV containing duplicate `qr_value` across rows | Exact line numbers listed in error summary; Confirm Import button stays `disabled`. | AC-15, AC-16 |
| T-02 | **[MANDATORY]** Import / Upsert Non-Destructive | Re-uploading CSV with existing `qr_value` and updated `section`, omitting another existing student | Calls update by `entry.studentId` with new `section`; inserts any new rows; issues **0** `delete` calls; absent existing student remains in roster. | AC-17, AC-18 |
| T-03 | **[MANDATORY]** Device Gating / Mobile | Render `/students` with `useDeviceMode().mode === 'mobile-readonly'` | `Import CSV` and `+ Add Student` are absent from DOM; search input, section filter, and roster table remain rendered and interactive. | AC-3 |
| T-04 | Device Gating / Narrow Desktop | Render `/students` with `useDeviceMode().mode === 'desktop'` at narrow viewport width (e.g. `375px`) | `Import CSV` and `+ Add Student` remain visible and clickable. | AC-2 |
| T-05 | Roster / Ordering & Summary | Load mock students in unsorted order | Query requests `section ASC, name ASC` (and rendered rows follow `section ASC, name ASC`); count summary displays total count (and filtered-of-total when filtered). | AC-4 |
| T-06 | Roster / Search & Section Filter | Filter by name, section, QR substring (case-insensitive) + combine with section dropdown (incl. prototype key `"constructor"` / `"__proto__"`) | AND composition returns expected subset; clearing restores full list; prototype-like section names render safely with no crash; disappeared selected section resets to `"All sections"`. | AC-5, AC-6 |
| T-07 | Roster / Loading & Empty States | Pending promise → 0 rows → >=1 row with 0 filter matches | Loading indicator shown while pending; empty-roster state shown when total=0 (mutating hint on desktop only); distinct zero-match state + Clear button shown when total>0 and filtered=0. | AC-7, AC-8 |
| T-08 | Roster / Paused-DB Recovery & Race | Initial fetch fails with paused/unreachable error; user clicks Retry (slow/pending); stale fetch resolves after newer fetch | Recovery banner stays mounted while Retry is in flight; stale `attemptId` response is ignored; succeeding retry renders roster. | AC-7, AC-9 |
| T-09 | Roster / Session Expiry | Roster load, `+ Add Student`, or CSV import receives `401` / `PGRST301` / `PGRST302` / `PGRST303` | App session-expiry handler is invoked once for each trigger path. | AC-9, AC-18, AC-20 |
| T-10 | Modal / Accessibility & Guard | Open `CsvImportModal`, verify DOM attributes/focus, press `Escape` idle vs submitting | `aria-modal="true"` present, background container has `inert`, initial focus lands inside modal, `Escape` closes and restores focus when idle, `Escape`/Close/backdrop disabled while submitting. | AC-10 |
| T-11 | Modal / File-Size Cap | Upload CSV with `file.size === cap + 1` (and boundary `file.size === cap`) | Oversized file shows inline error, does NOT invoke `parseRosterCsvBytes`, clears prior preview/diff, keeps Confirm disabled; file at exact `cap` parses normally. | AC-11 |
| T-12 | Modal / Empty & Malformed File | Upload 0-byte CSV or unreadable file | Inline error rendered; no unhandled rejection; Confirm stays disabled. | AC-11 |
| T-13 | Modal / 5-Row Preview & Mapping | Upload 8-row CSV with non-default header labels; change `name`/`section`/`qr_value` mapping dropdowns; unset a required mapping | Preview table renders at most `ROSTER_CSV_PREVIEW_LIMIT` (`5`) rows; changing mappings dynamically recomputes diff counts; unmapping any required field disables Confirm Import. | AC-12, AC-13, AC-15, AC-16 |
| T-14 | Modal / Windows-1252 Notice | Upload Windows-1252 encoded CSV containing `Peña` (`Ñ`), then upload UTF-8 CSV | Notice banner visible warning to verify accented names when `encoding === "windows-1252"`; banner disappears after re-uploading UTF-8 file. | AC-14 |
| T-15 | Modal / Zero Actionable Changes | Upload header-only CSV or CSV identical to current roster | `toInsert.length === 0 && toUpdate.length === 0`; Confirm Import stays disabled. | AC-16 |
| T-16 | Modal / Legacy Untrimmed Update & Partial Failure | Upload update matching an untrimmed DB row (`" STU-QR-001 "`); simulate row 1 success + row 2 `23505`/`23514`/`42501` failure | Update targets `.eq("id", entry.studentId)`; partial failure keeps modal open, shows succeeded vs failed counts + error detail, does NOT claim full success, and refreshes roster state. | AC-17, AC-18 |
| T-17 | Inline Add / Client Validation | Submit empty/invalid `name`, `section`, or `qr_value` via `+ Add Student` | `validateStudentInput` errors display inline; backend insert NOT called; user inputs preserved. | AC-19 |
| T-18 | Inline Add / `23505`, `23514`, `42501` Errors | Valid submit returns `23505`, then `23514`, then `42501` | Inline contextual error rendered for each code; `name`, `section`, `qr_value` input values remain intact for correction. | AC-20 |
| T-19 | Inline Add / Success & Double-Submit | Valid submit succeeds (slow promise) | Button disabled while in flight (double click sends only 1 insert); on success form clears/collapses, focus returns to `+ Add Student`, roster updates in `section ASC, name ASC` order, section dropdown & count update. | AC-20, AC-21 |
| T-20 | Service Layer / Roster CRUD & Errors | Unit tests for student list/create/update service wrapper | Orders by `section ASC, name ASC`; updates by `id`; inserts via validated `StudentInsert`; maps `23505`/`23514`/`42501`, paused-DB, and `401`/`PGRST301..303` explicitly without throwing raw DB shapes. | AC-4, AC-9, AC-17, AC-18, AC-20 |

## Open Questions

### Open Questions (Pending Reconciliation)

- **Pending Reconciliation** — Exact exported signatures and return shapes of `parseRosterCsvBytes`, `suggestRosterColumnMapping`, `computeRosterDryRunDiff` (specifically the unchanged/skipped count field name — `unchangedCount` vs `skipped` — error item shape, `toInsert`/`toUpdate` entry types, and whether a byte-size cap constant already exists) (suggested resolution source: `src/domain/rosterCsv.ts`, `context.md`).
- **Pending Reconciliation** — Exact exported names and signatures of existing student service helpers (or whether P2.2 introduces them), `validateStudentInput`, `postgresErrors` helpers, paused-DB detection/banner component, and session-expiry (`401`/`PGRST301..303`) trigger callback (suggested resolution source: `src/services/`, `src/components/`, `context.md`).
- **Pending Reconciliation** — Exact API of `useDeviceMode`, `useModalKeyboardGuard`, app shell / left icon rail route registration for `/students`, and shared CSS glass-card/button/banner tokens (suggested resolution source: `src/`, `context.md`).
- **Pending Reconciliation** — Exact CSV byte-size cap value if not already exported in the repo (confirm constant name/value in a `.ts` module during `@integration-contract` / `@task-logger`, tested at `cap` and `cap + 1`).
- **Pending Reconciliation** — Import batch execution strategy (sequential vs bounded concurrency per row) for `toUpdate` and `toInsert` so partial failure reporting (AC-18) matches `@integration-contract`.

### Open Questions (Blocking)

- None. All product/scope decisions are resolved; no chain pause required.
