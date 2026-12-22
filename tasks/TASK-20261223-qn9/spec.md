# Spec — P5.1 + P5.2: Dynamic Marked Sheet Overlay, Results Tab, Inspector Drawer, Review Queue & Duplicate Side-by-Side Resolver

> Task ID: pending (written to `tasks/pending/`; `@task-logger` must move to `tasks/TASK-NNN/` after assigning the ID).

## Feature Summary

Implement the Phase 5 Review vertical slice (P5.1 + P5.2, PR #9): a single pure presentational `MarkedSheetView` component that draws dynamic translucent grading overlays over clean warped JPEGs stored in `warped-sheets` without ever mutating them; the `/exams/:id` Results tab with KPIs, flagged warning banner, `"Include absent students"` roster toggle, and accessible read-only/inspection `MarkedSheetDrawer` (including mobile read-only mode); the desktop-gated `/exams/:id?tab=review` Review Queue with category filter pills, accessible click-to-override bubbles with live score recalculation and `flagged -> resolved` transitions, searchable student assignment with inline quick-add and duplicate re-detection, set picker for `AMBIGUOUS_SET` / `INVALID_SET` or manual overrides, side-by-side duplicate resolver with **Keep This Scan**, and rejected scan dismissal; enabling Phase 5 Review triggers on `/exams` and `/exams/:id` while keeping Phase 5.3 actions disabled; and fixing the flaky assertion race in `ExamsFlow.test.tsx:549-556`. Requires zero new npm packages and zero new SQL migrations.

## Acceptance Criteria

### P5.1 — Single Visual Presenter & Dynamic Marked Sheet Overlay

1. **AC-1 — Single Visual Presenter (`MarkedSheetView`)**: Exactly one pure presentational `MarkedSheetView` component (`MarkedSheetView` / `MarkedSheetCanvas` — exact export/file name `<must match codebase convention — see context.md "Patterns to Follow">`) renders the clean warped JPEG and live grading overlays across all three surfaces: (a) desktop Results `MarkedSheetDrawer`, (b) desktop Review Queue (including interactive bubble-click overrides and Side-by-Side Duplicate Resolver), and (c) mobile read-only Results `MarkedSheetDrawer`. No surface duplicates OMR overlay markup. All React hooks are declared unconditionally before any early returns (`SEED-002`), and non-component helper functions/constants live in `.ts` modules to satisfy `react-refresh/only-export-components` (`SEED-001`).

2. **AC-2 — Exact Visual Overlay States & Watermark**: Over the clean warped JPEG, `MarkedSheetView` renders live overlays derived from the submission's bubble readings/overrides and the resolved set's answer key for items `1..item_count`:
   - `correct` (exactly one bubble filled, matches key): +1, no flag, translucent green fill/ring on the shaded bubble.
   - `wrong` (exactly one bubble filled, does not match key): 0, no flag, translucent red ring/cross on the student's shaded bubble + green outline on the correct key bubble.
   - `blank` (no bubble filled, within `1..item_count`): 0, flagged, hollow red ring on the correct key bubble + subtle `BLANK` tag.
   - `multi` (two or more bubbles filled): 0, flagged, amber ring on all shaded bubbles + green outline on the correct key bubble.
   - `low-confidence` (fill too close to threshold to call): best guess, flagged, dashed amber border on the ambiguous bubble(s) layered with the item's state indicator.
   - Items `> item_count`: ignored completely — NO overlay drawn, NO score contribution, NO flag.
   - Submission `status === 'flagged'`: diagonal light `NEEDS REVIEW` watermark across the sheet. Watermark is NOT rendered when `status !== 'flagged'`.
   - *(Mandatory RED Test #1)*

3. **AC-3 — Clean Warped JPEG Immutability & Dynamic Key Re-render**: Updating an exam's answer key dynamically re-renders overlays (correct/wrong/blank/multi states and green key outlines) from stored bubble readings/overrides + the updated key without modifying, overwriting, or re-uploading the stored clean warped JPEG in `warped-sheets`. *(Mandatory RED Test #2)*

4. **AC-4 — Missing/Invalid Set or Missing Key Entry**: When a submission has `AMBIGUOUS_SET`, `INVALID_SET`, or no matching answer key entry for an item, `MarkedSheetView` renders detected filled bubbles without grading against an arbitrary/wrong answer key, without throwing, and without fabricating a score.

5. **AC-5 — Scoped Object URL Lifecycle & Storage Error Classification**: Any Blob/Object URLs created for loading `warped-sheets` JPEGs are tracked per invocation/item and revoked only for that invocation on unmount, item switch, or error (never via a global `revokeAll()`, per `SEED-004`). Storage error handling reads `statusCode` before `status` (`BUG-003`) so inner `401`/`403` auth/RLS failures are never masked as `400`.

### P5.1 — Results Tab (`/exams/:id`), Absent Students & Phase Boundaries

6. **AC-6 — Results Tab KPIs, Warning Banner & Table**: `/exams/:id` Results tab renders summary KPIs (exact metric list `<must match codebase convention — see context.md "Patterns to Follow">`), a flagged-items warning banner whenever flagged submissions exist (with Review Queue jump trigger enabled on desktop and a desktop-only notice on mobile), and the submissions table with a clean empty state when 0 submissions exist. Rows with `status = 'absent'` and rejected rows (`status = <must match codebase convention — see context.md "Patterns to Follow">`) MUST NOT skew numeric score KPIs (mean/average/min/max/graded count).

7. **AC-7 — `"Include absent students"` Toggle**: Toggle defaults to off. When toggled ON, unscanned active roster students (students with no matching non-rejected submission in the exam) are appended with `status = 'absent'` and empty scores (blank / `—`, never `0` or `NaN`); clicking an absent row does not open `MarkedSheetDrawer`. Toggling OFF removes those synthetic rows. If fetching the student roster fails with a non-auth, non-paused error (`RLS_DENIED` `403`, `CONFIG_ERROR`, `UNKNOWN_DB_ERROR`), render an inline `role="alert"` + Retry state rather than silently falling back to an empty roster (`BUG-011`). *(Mandatory RED Test #3)*

8. **AC-8 — Phase 5 Triggers & Phase 5.3 Disabled Controls**: Phase 5 Review triggers on `/exams` and `/exams/:id` are enabled. CSV Export, PDF Export, and Photo Cleanup controls remain cleanly disabled with clear explanatory Phase 5.3 hint text.

### P5.1 — Inspector Drawer (`MarkedSheetDrawer`) & Accessibility

9. **AC-9 — Inspector Drawer (Desktop & Mobile Read-Only)**: Clicking a submission row with an associated sheet in Results opens `MarkedSheetDrawer`, displaying the shared `MarkedSheetView`, student info, set, `score_raw` / `item_count`, `score_pct`, `status`, active flags, item breakdown, and capture timestamp parsed in UTC (`SEED-010`). On desktop, flagged submissions provide a trigger to jump to `?tab=review` (keeping mutation workflows scoped to Review Queue). On mobile (`mode !== 'desktop'`), `MarkedSheetDrawer` is strictly read-only with zero mutation controls.

10. **AC-10 — Modal `inert`, Focus Restore & Keyboard Guard Hygiene**: Any `aria-modal="true"` drawer/dialog sets `inert` on `[data-app-shell-wrapper]`, moves initial focus inside the drawer, restores focus to the triggering element inside a post-commit `useEffect` on the `true -> false` transition (never synchronously in the close handler; unit test asserts `!trigger.closest("[inert]")`, per `BUG-008`), gates `window` capture-phase `keydown` listeners / `useModalKeyboardGuard` on `!useAuth().isSessionPaused` so `SessionExpiredModal` retains keyboard ownership (`BUG-007`), and routes parameterized by `examId` use `key={examId}` with unmount/param-change cleanup calling `onModalOpenChange(false)` (`BUG-015`).

### P5.2 — Desktop Capability Gating & Review Queue (`/exams/:id?tab=review`)

11. **AC-11 — Desktop-Only Capability Gating**: `?tab=review` and all Review Queue mutations are gated strictly by desktop capability (`mode === 'desktop'` / `!isMobileDevice`), never viewport width alone. Navigating directly to `/exams/:id?tab=review` on mobile renders a clear desktop-only read-only notice with a link back to Results, renders zero mutation controls, and triggers zero mutation network requests.

12. **AC-12 — Filter Pills, Live Counts & Empty States**: Review Queue renders filter pills with live counts covering: `All`, `Unmatched QR`, `Duplicate`, `Bubble Issue`, `Ambiguous Set`, and `Rejected` (mapped to exact codebase flag/status literals `<must match codebase convention — see context.md "Patterns to Follow">`). Selecting a pill filters the queue; empty filtered and zero-pending states show clear guidance. Resolving or removing an item updates pill counts immediately and advances/clears selection cleanly without referencing a stale or deleted row.

### P5.2 — Interactive Bubble Override

13. **AC-13 — Click-to-Override Bubbles & Live Rescore**: On desktop Review Queue, each bubble choice on items `1..item_count` is interactive (pointer + keyboard accessible button semantics with `aria-label` identifying item number and choice). Clicking/activating a bubble explicitly **sets/confirms** that choice as the override for that item (clicking the already-highlighted best-guess bubble on a low-confidence item MUST confirm it rather than toggle it off to blank), persists the override and recalculated `score_raw` + `score_pct` (using the resolved set's active answer key; items `> item_count` ignored) without modifying the stored warped JPEG in `warped-sheets`, updates overlays live, clears that item's bubble flag, and transitions submission `status` from `'flagged'` to `'resolved'` if and only if no other flags remain on the submission. Overriding an unflagged item also recalculates `score_raw`, `score_pct`, and overlays while preserving unrelated flags. *(Mandatory RED Test #4)*

### P5.2 — Student Assignment, Inline Quick-Add & Duplicate Re-Detection

14. **AC-14 — Searchable Student Dropdown & Duplicate Re-Detection**: Desktop Review Queue provides a searchable student dropdown (case-insensitive match across roster name and student identifier — exact columns `<must match codebase convention — see context.md "Patterns to Follow">`). Assigning an existing student clears the unmatched QR/student flag (`<must match codebase convention — see context.md "Patterns to Follow">`) and re-runs duplicate detection across non-rejected submissions in the exam:
    - No collision: unmatched flag clears; transitions `'flagged' -> 'resolved'` iff no other flags remain.
    - Collision (student already has another non-rejected submission in the exam): applies `'DUPLICATE_STUDENT'` to **both** (all colliding) records while preserving all pre-existing flags on each record (`BUG-017`), keeping `status = 'flagged'`.
    - Reassigning away from a previously colliding student: if that previous student drops to exactly 1 remaining non-rejected submission, clears `'DUPLICATE_STUDENT'` on that remaining submission (and transitions `'flagged' -> 'resolved'` iff no other flags remain). If 2+ remain for the previous student, their `'DUPLICATE_STUDENT'` flags stay.
    - Rejected submissions do NOT trigger duplicate collisions.
    - *(Mandatory RED Test #5)*

15. **AC-15 — Inline Quick-Add Student**: Within the student assignment control, the teacher can create a new student inline (fields/validation matching `StudentInsert` / `schemaValidators.ts` — exact fields `<must match codebase convention — see context.md "Patterns to Follow">`). Postgres `23505` (duplicate student identifier) is caught and surfaced inline (guiding the teacher to select the existing student from the dropdown). On success, the new student is appended to local roster state, assigned to the submission, and runs the exact same duplicate detection flow as AC-14 (including triggering `'DUPLICATE_STUDENT'` on both records if a collision exists). *(Mandatory RED Test #5)*

### P5.2 — Set Picker

16. **AC-16 — Set Picker (`AMBIGUOUS_SET` / `INVALID_SET` & Manual Override)**: Desktop Review Queue provides a set picker listing the exam's configured sets using prototype-safe `Map` / `Object.hasOwn()` lookups (`SEED-008`). Selecting a valid set assigns it, clears `'AMBIGUOUS_SET'` and `'INVALID_SET'`, recalculates `score_raw`, `score_pct`, and live overlays/flags against the newly selected set's answer key (preserving manual bubble overrides and unrelated sheet-level flags), and transitions `'flagged' -> 'resolved'` iff no other flags remain.

### P5.2 — Side-by-Side Duplicate Resolver

17. **AC-17 — Side-by-Side Comparison & Pre-Selection**: Colliding submissions for the same student are rendered side-by-side (2-column comparison for pairs; horizontally scrollable multi-column view if 3+ collide) using the shared `MarkedSheetView` component (read-only overlays + metadata: student, set, score, flags, UTC capture/creation timestamp). The resolver visually pre-selects (marks as recommended without auto-deleting) the submission with the newer `exif_captured_at`, falling back to later `created_at` when either/both `exif_captured_at` values are null/invalid; exact timestamp ties break deterministically without error. All timestamps parse in UTC (`SEED-010`).

18. **AC-18 — **Keep This Scan** Execution & Deletion Order Safety**: Clicking **Keep This Scan** on the chosen winner executes in strict order:
    1. Delete the losing submission row(s) from Postgres first (so a failed DB delete never leaves an active submission referencing a deleted Storage image).
    2. Only after DB delete succeeds, remove each loser's `warped-sheets` Storage object if non-null/non-empty AND not equal to the winner's Storage path (shared-path safeguard).
    3. Re-check remaining non-rejected submissions for that student; clear `'DUPLICATE_STUDENT'` on the winner iff no other colliding submission remains (preserving all other pre-existing flags per `BUG-017`), transitioning `'flagged' -> 'resolved'` iff no other flags remain.
    - If DB delete fails: abort without deleting Storage objects and without clearing `'DUPLICATE_STUDENT'`; surface error inline (`BUG-009` / `BUG-010`).
    - If DB delete succeeds but Storage delete fails: update winner and local list, and surface a non-blocking inline warning naming the orphaned Storage cleanup failure (reading `statusCode` before `status`, per `BUG-003`) with retry option if applicable.
    - *(Mandatory RED Test #6)*

### P5.2 — Rejected Dismiss

19. **AC-19 — Rejected Submission Dismiss**: On rejected submissions in Review Queue, clicking Dismiss deletes the rejected submission row from Postgres first; only after DB delete succeeds and if the row references a non-null/non-empty `warped-sheets` path, deletes that Storage object. If no Storage path exists, skips Storage deletion cleanly with zero error. DB failure preserves the Storage object and surfaces an inline error; Storage cleanup failure after DB delete removes the row from local state and shows an explicit inline warning.

### Concurrency, Error Handling, Hygiene & Verification

20. **AC-20 — Write Concurrency & Optimistic Patch Safety**: Every mutating async handler in Review Queue (bubble override, student assign, quick-add, set override, **Keep This Scan**, Dismiss, retries) is guarded by a synchronous `useRef` in-flight mutex (`BUG-013`) in addition to disabled button state and a monotonic `attemptIdRef` (`SEED-006`, `BUG-005`). Committed patches apply to local state immediately, and post-mutation refresh failures (`!refreshed.ok`) are handled explicitly (`BUG-012`).

21. **AC-21 — Auth, Paused DB, RLS, Batch Partial-Failure & CSS Hygiene**:
    - `AUTH_REQUIRED` (`401` / `PGRST301..303`): invoke `useAuth().reportAuthError()`. Mirror `isSessionPaused` into synchronous guard refs via `useEffect`, never unconditionally in the render body (`BUG-018`).
    - `RLS_DENIED` (`403` / `42501`): display inline `role="alert"` — NEVER pass to `reportAuthError()` (`BUG-009`).
    - `PAUSED_OR_UNREACHABLE`: render `PausedDbBanner` with `onRetry` re-executing the failed read/write mutation while keeping the banner mounted with `isRetrying` (`BUG-010`).
    - Sequential batch updates (such as duplicate flag sync) that `break` early on auth/paused errors MUST append all unattempted trailing items (`updates.slice(i + 1)`) onto `failed[]` carrying full canonical `flags` and `status` (`BUG-017`, `BUG-019`).
    - Postgres `23505`, `23503`, and `23514` errors are handled explicitly (`SEED-010`).
    - All untrusted key lookups (QR values, set codes, enum maps) use `Map` or `Object.create(null)` + `Object.hasOwn()` (`SEED-008`).
    - Every CSS class referenced in added/modified `.tsx` files is confirmed to exist in `src/styles/tokens.css` or the component's `.css` file (`LESSON-017`).

22. **AC-22 — Flaky Test Fix**: Fix the flaky assertion race in `ExamsFlow.test.tsx:549-556` without weakening test coverage or assertion intent.

23. **AC-23 — Zero New Packages & Zero New Migrations**: No `package.json` / lockfile dependency additions and no new `supabase/migrations/*.sql` files.

24. **AC-24 — Fail-First RED -> GREEN Test Suite**: All 6 mandatory RED tests (AC-2, AC-3, AC-7, AC-13, AC-14/AC-15, AC-18) plus regression tests for `BUG-008` focus restore (`!trigger.closest("[inert]")`), AC-11 mobile capability gating, AC-19 rejected dismiss (with and without Storage path), AC-20 double-click/mutex protection, and AC-21 canonical-payload retry + trailing batch items are written failing first before production implementation.

25. **AC-25 — Privacy & Repo Hygiene**: All tracked test fixtures use fictional placeholder names and dummy QR strings (no real student PII), and tracked `tasks/` files use repository-relative paths only (`SEED-012`).

## Out of Scope

- **Phase 5.3 features**: CSV Export, PDF Export (annotated report / zip), and Photo Cleanup — controls remain disabled with Phase 5.3 hints.
- **Modifying or re-uploading clean warped JPEGs**: `warped-sheets` images are strictly read-only after P4 scan upload (only deleted on **Keep This Scan** loser removal or Rejected Dismiss).
- **Mobile Review Queue mutations**: No bubble override, student assign, quick-add, set override, duplicate resolution, or rejected dismiss on mobile (`mode !== 'desktop'`).
- **New npm dependencies or new Supabase SQL migrations**.
- **Phase 6 calibration gates / real vendor presets**: P1 QR mapping, P2 ZipGrade CSV columns, and P4 20+ real photos / blank 60-item PDF remain untouched (`LESSON-009`).
- **Unrelated refactoring** of Phase 1–4 code outside `ExamsFlow.test.tsx:549-556` and files required for P5.1 + P5.2.
- **Click-to-blank toggle** on already-selected bubble override (preventing accidental blanking when confirming a low-confidence best guess).

## Fallback Behaviors

- **Missing/unloaded `warped-sheets` JPEG** (null path, 404, or fetch failure): `MarkedSheetView` renders an inline fallback placeholder explaining the sheet image is unavailable; transient/non-auth errors expose a Retry control; `401` routes to `reportAuthError()` and `403` renders inline `RLS_DENIED` alert (`BUG-003`, `BUG-009`).
- **Missing answer key for a submission's set** (`AMBIGUOUS_SET`, `INVALID_SET`, or absent key entry): `MarkedSheetView` renders detected student bubbles without green/red key grading outlines and displays a prompt on desktop Review Queue to select a valid set.
- **Student roster fetch fails** on Results (`"Include absent students"`) or Review Queue dropdown: render inline `role="alert"` + Retry (never silently fall back to empty roster, `BUG-011`).
- **CSV Export, PDF Export, Photo Cleanup**: Disabled button/control + clear hint text (`"Available in Phase 5.3"`).
- **Mobile access to `?tab=review`**: Disabled/hidden mutation controls + hint text explaining that the Review Queue requires desktop, with a link back to the read-only Results tab.
- **Post-DB-delete Storage cleanup failure** (AC-18 / AC-19): DB state updates proceed (row already deleted, winner updated), accompanied by a clear inline warning naming the failed Storage cleanup with a Retry action if feasible (no silent swallow).
- **No answer keys configured for exam**: Set picker shows an inline disabled/empty state directing the teacher to configure answer keys first rather than crashing.
- **Zero matching items in filtered Review Queue / zero submissions in Results**: Clean empty state copy (no blank tables or broken layouts).

## Resolved Ambiguities

- **Single Visual Presenter across surfaces** → Reuse one pure presentational `MarkedSheetView` component for desktop Results drawer, desktop Review Queue (interactive + duplicate resolver), and mobile read-only drawer (`PROJECT_OVERVIEW.md`, `AGENTS.md`, `SEED-002`).
- **Clicking an already-selected bubble on a low-confidence item** → Confirms/sets that choice rather than toggling to blank, preventing accidental blanking when confirming the best guess.
- **3+ duplicate submissions for the same student** → Group and display colliding scans side-by-side (scrollable if 3+); **Keep This Scan** deletes the losing scan(s) in the group and clears `'DUPLICATE_STUDENT'` on the winner iff no other non-rejected submission remains for that student.
- **Reassigning a submission away from a previously duplicated student** → Re-run duplicate detection for both the old and new student so a solo remaining submission clears `'DUPLICATE_STUDENT'` (and transitions `'flagged' -> 'resolved'` iff no other flags remain).
- **Rejected submissions vs absent/duplicate calculations** → Rejected submissions do not skew score KPIs and do not trigger `'DUPLICATE_STUDENT'` collisions.
- **DB vs Storage deletion order (Keep This Scan & Dismiss)** → Delete the Postgres row first, then delete the non-shared `warped-sheets` Storage object, preventing live DB rows from ever pointing to deleted (404) images if the DB delete fails.
- **Shared Storage path safeguard** → Never delete a `warped-sheets` object path that equals the winner's Storage path.
- **Results drawer vs Review Queue edit scope** → Keep Review Queue edit mutations in `?tab=review`; desktop Results `MarkedSheetDrawer` provides inspection plus a jump link to `?tab=review` for flagged items.
- **Destructive DB actions & packages** → Zero new npm packages and zero new SQL migrations; confirmation rules in global guidelines apply to agent-run DB mutations, not the app's own teacher-triggered UI controls.

## Open Questions

- **Pending Reconciliation** — Exact codebase flag string literals for unmatched QR, blank item, multi-fill, and low-confidence bubble issues (prompt only names `'DUPLICATE_STUDENT'`, `'AMBIGUOUS_SET'`, `'INVALID_SET'`). (suggested resolution source: `src/domain/` scoring/OMR types via `context.md` "Patterns to Follow")
- **Pending Reconciliation** — Exact codebase `SubmissionRow.status` enum values beyond `'flagged'`, `'resolved'`, and synthetic `'absent'` (specifically exact strings for graded/ok and rejected submissions). (suggested resolution source: `src/services/database.types.ts` and `src/services/schemaValidators.ts` via `context.md`)
- **Pending Reconciliation** — Exact DB column names on `SubmissionRow`, `StudentRow`, `ExamRow`, and `AnswerKeyRow` (e.g., Storage path column name, bubble readings/overrides JSON structure, student name/identifier columns, `choice_count`, `item_count`). (suggested resolution source: `src/services/database.types.ts` via `context.md`)
- **Pending Reconciliation** — Exact normalized coordinate schema / bubble geometry metadata produced by P4 OMR worker for drawing overlays over warped JPEGs, and whether `MarkedSheetView` uses SVG overlay or `<canvas>` (`MarkedSheetView` vs `MarkedSheetCanvas`). (suggested resolution source: `src/domain/` OMR layout + `src/components/` via `context.md`)
- **Pending Reconciliation** — Existing Storage helper (`warped-sheets` download/signed URL/remove) and whether `submissionsService` already exposes update/delete/duplicate-sync methods (including `BUG-019` status in `applyDuplicateFlags`). (suggested resolution source: `src/services/submissionsService.ts` via `context.md`)
- **Pending Reconciliation** — Exact Results KPI definitions and whether existing Results/Exams tabs already render placeholder Phase 5.3 disabled controls and Review triggers (plus existing destructiveness confirmation UX convention: direct button vs inline confirm). (suggested resolution source: `src/components/ExamsScreens.tsx` / `src/App.tsx` via `context.md`)
- **Pending Reconciliation** — Whether `studentsService.listStudents()` and `examsService.loadExamDetail()` / `submissionsService` already handle active-student filtering and PostgREST 1,000-row limits (`LESSON-012`), plus whether a student whose only submission is `rejected` counts as absent when `"Include absent students"` is toggled ON. (suggested resolution source: `src/services/studentsService.ts`, `src/services/examsService.ts` via `context.md`)
- **Pending Reconciliation** — Exact existing `useModalKeyboardGuard`, `PausedDbBanner`, `isMobileDevice` / `mode === 'desktop'` prop wiring, and CSS classes in `src/styles/tokens.css` / `src/components/ExamsScreens.css`. (suggested resolution source: `src/components/` and `src/styles/` via `context.md`)
- **Pending Reconciliation** — Exact cause of the flaky test assertion race in `ExamsFlow.test.tsx:549-556`. (suggested resolution source: `src/components/ExamsFlow.test.tsx` via `context.md`)
