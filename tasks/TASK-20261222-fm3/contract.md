# Technical Schema & Integration Contract — P3.1 + P3.2 (PR #7)

> **Task ID:** `pending` (consolidates into `tasks/TASK-NNN.md` via `@task-logger`)
> **Branch:** `feature/p3-exams-keys-scoring`
> **Scope:** Pure Scoring Engine (`src/domain/scoring.ts`, P3.1) + Shared PostgREST Error Helper (`src/services/postgrestError.ts`) + Exams/Keys/Submissions Service (`src/services/examsService.ts`) + Exams Dashboard & Exam/Answer Key Editor UI (`/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, P3.2).
> **Migrations:** None (0 new SQL migrations; reuses P1.1 `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` as-is).
> **New npm packages:** None (0 new dependencies).

---

## 1. Summary & Escalation Check

- **Total distinct UI/backend actions:** 15 (8 disabled control placements across `/exams` and `/exams/:id`)
- **EXISTS:** 10 (66.7%) — all Phase 3 reads, exam create/update, key upsert, and submission rescore updates over P1.1 Supabase Postgres + RLS tables
- **MISSING:** 5 (33.3%) — deferred Phase 4/5 triggers (Scan/Upload, Review Queue, CSV Export, Marked PDF Export, Clear Exam Photos)
- **All-MISSING escalation (>= 50% MISSING):** **No** (33.3% < 50% — proceed to `@task-logger`)
- **Even counting all 8 disabled button placements separately:** 10 EXISTS / 18 total (55.6% EXISTS, 44.4% MISSING) — still below 50%.

---

## 2. Endpoint Contract Table

All `EXISTS` endpoints are served by Supabase PostgREST (`@supabase/supabase-js` `2.120.0`) with authenticated teacher JWT + RLS (`REVOKE ALL FROM anon`, `TO authenticated` policies active from P1.1).

| # | UI Action | Method | Path / Operation | Status | Gap Strategy |
|---|-----------|--------|------------------|--------|--------------|
| 1 | Load Exams Dashboard (`exams`) | GET | `/rest/v1/exams` (`examsService.loadDashboard`) | EXISTS | N/A |
| 2 | Load Answer Keys (Dashboard / Detail / Editor) | GET | `/rest/v1/answer_keys` (`examsService.loadDashboard` / `getExamDetail`) | EXISTS | N/A |
| 3 | Load Submissions Summary (Dashboard KPIs & Queue/Storage counts) | GET | `/rest/v1/submissions` (`examsService.loadDashboard`) | EXISTS | N/A |
| 4 | Load Students Roster (Dashboard Section Progress) | GET | `/rest/v1/students` (`studentsService.listStudents` — reused, no duplicate query) | EXISTS | N/A |
| 5 | Load Single Exam Detail | GET | `/rest/v1/exams?id=eq.<examId>` (`examsService.getExamDetail`) | EXISTS | N/A |
| 6 | Load Exam Full Submissions (60 raw `answers` + `per_bubble_confidence`) | GET | `/rest/v1/submissions?exam_id=eq.<examId>` (`examsService.getExamDetail`) | EXISTS | N/A |
| 7 | Create Exam (`/exams/new`) | POST | `/rest/v1/exams` (`examsService.createExam`) | EXISTS | N/A |
| 8 | Update Exam Metadata / `item_count` (`/exams/:id/keys`) | PATCH | `/rest/v1/exams?id=eq.<examId>` (`examsService.updateExam`) | EXISTS | N/A |
| 9 | Upsert Answer Key(s) Sets A–D (`/exams/:id/keys`) | POST | `/rest/v1/answer_keys?on_conflict=exam_id,set` (`examsService.upsertAnswerKeys`) | EXISTS | N/A |
| 10 | Batch Auto-Rescore Submissions (key edit / `item_count` change / Retry Rescore) | PATCH | `/rest/v1/submissions?id=eq.<id>&exam_id=eq.<examId>` (`examsService.rescoreSubmissions`) | EXISTS | N/A |
| 11 | Scan / Upload Sheets (`/exams` Quick-Start & `/exams/:id`) | LOCAL/POST | `src/workers/omr.worker.ts` + `POST /storage/v1/object/warped-sheets/<exam>/<subId>.jpg` + `POST /rest/v1/submissions` | MISSING (Phase 4) | Disabled (`disabled` + `aria-disabled="true"`), non-interactive drop zone; hint: `"Sheet scanning & upload available in Phase 4."` |
| 12 | Open Review Queue (`/exams`, `/exams/:id`) | UI/ROUTE | `/exams/:id?tab=review` (Review Queue UI, P5.2 per plan; hint locked to spec) | MISSING (Phase 4/5) | Disabled (`disabled` + `aria-disabled="true"`); hint: `"Review Queue available in Phase 4."` |
| 13 | Export Results CSV (`/exams/:id`) | LOCAL | `src/domain/csvExport.ts` (UTF-8-BOM `.csv`) | MISSING (Phase 5) | Disabled (`disabled` + `aria-disabled="true"`); hint: `"CSV export available in Phase 5."` |
| 14 | Export Marked PDFs (`/exams/:id`) | LOCAL | `src/workers/pdf.worker.ts` (`pdf-lib`) | MISSING (Phase 5) | Disabled (`disabled` + `aria-disabled="true"`); hint: `"PDF export available in Phase 5."` |
| 15 | Clear Exam Photos (`/exams`, `/exams/:id`) | DELETE/PATCH | `DELETE /storage/v1/object/warped-sheets/*` + `PATCH /rest/v1/exams` (`photos_cleared_at`) *(bucket/RLS exist; purge flow is P5.3)* | MISSING (Phase 5) | Disabled (`disabled` + `aria-disabled="true"`); hint: `"Photo cleanup available in Phase 5."` |

> **Reconciliation note on Action #12 (`Review Queue` hint text):** `docs/implementation-plan.md` schedules Review Queue UI under `P5.2` (Phase 5) and the current `src/App.tsx` stub says `"Connects in Phase 5"`, whereas `tasks/pending/spec.md` Fallback Behaviors explicitly specifies `"Review Queue available in Phase 4."`. Implementations follow `tasks/pending/spec.md` verbatim unless product updates the spec text.

---

## 3. Reconciliation of All 10 Pending Items (`tasks/pending/research.md` / `spec.md`)

| # | Pending Item | Verified Codebase Fact (Source) | Locked Contract Decision for PR #7 |
|---|---|---|---|
| 1 | `Submission.flags[]` shape & literal flag codes | `public.submissions.flags` is `text[] NOT NULL DEFAULT '{}'::text[]` (`supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql:93`); `SubmissionRow.flags: string[]` (`src/services/database.types.ts:124`). `schemaValidators.ts:559-580` validates dense `string[]`. `docs/workflow.md:41,142,148,151,159,161,167,169,170` & `docs/implementation-plan.md:89,98-100,109` use `SCREAMING_SNAKE_CASE` (`BLANK_ITEM`, `MULTI_FILL`, `LOW_CONFIDENCE`, `INVALID_SET`, `DUPLICATE_STUDENT`, `QR_UNREADABLE`, `QR_NO_MATCH`, `MARKS_NOT_FOUND`, `UNREADABLE_FILE`, `WORKER_ERROR`). `docs/workflow.md:109` loosely says `DUPLICATE`; line 167 & plan say `DUPLICATE_STUDENT`. `schemaValidators.test.ts:268,353` used casual test strings (`missing_qr`, `multi_fill`, `BLANK`). | `string[]` only (no object array). Canonical uppercase codes locked in `SUBMISSION_FLAG_CODES` (`src/domain/scoring.ts`). Standardize strictly on **`DUPLICATE_STUDENT`** (not `DUPLICATE`). Item-level flags encode question number as **`<CODE>:<itemNumber>`** (`1..60`, e.g., `"BLANK_ITEM:12"`, `"MULTI_FILL:5"`, `"LOW_CONFIDENCE:19"`) so `item_count` shrinking deterministically strips flags `> newItemCount` and P5.2 can clear a single item's flag. Sheet-level flags remain bare codes (`"INVALID_SET"`, `"DUPLICATE_STUDENT"`, etc.). Unknown pre-existing flag strings are preserved verbatim. |
| 2 | `Submission.answers[]` encoding, `per_bubble_confidence` shape, and manual override representation | DB enforces `array_ndims = 1`, `array_length = 60`, no NULLs (`migration SQL:103-107`) with **no element regex/enum CHECK**. `schemaValidators.test.ts:258-260` uses `""`, `"A"`, `"AB"`. `per_bubble_confidence` is `jsonb NOT NULL DEFAULT '{}'::jsonb` (`migration SQL:89`), validated as strict JSON (`schemaValidators.ts:80-107`). No `overrides` column exists in `submissions` (`database.types.ts:113-161`). | `answers[]` length strictly `60`: `""` = blank, `"A"|"B"|"C"|"D"` = single fill, sorted distinct uppercase combination (e.g. `"AB"`, `"BCD"`) = multi-fill. Unexpected non-`[A-D]` tokens score `0` + `LOW_CONFIDENCE:<n>` without mutating raw `answers[]`. `per_bubble_confidence` accepts plain JSON map keyed `"1".."60"` → `number` or `{ A?, B?, C?, D? }`, checked **only** when caller passes explicit `lowConfidenceThreshold` (zero hardcoded CV thresholds per `LESSON-009`). Manual overrides live solely in `answers[]`, `student_id`, `set`, `status: "resolved"`, and `flags[]`; `rescoreForAnswerKeyEdit` never overwrites them. |
| 3 | `score_pct` precision & DB `CHECK` constraints (`answer_keys.answers`, `submissions.set`) | `score_raw smallint CHECK (BETWEEN 0 AND 60)`, `score_pct numeric(5,2) CHECK (BETWEEN 0 AND 100)` (`migration SQL:90-91,108-109`). `answer_keys.answers` allows 1-D length `1..60`, no NULLs, `<@ ARRAY['A','B','C','D']::text[]` (`migration SQL:66-71`). `submissions.set` allows `NULL` or `'A'|'B'|'C'|'D'` (`migration SQL:102`). | `computeScorePct(scoreRaw, itemCount) = Math.round((scoreRaw / itemCount) * 10000) / 100` (bounded `[0, 100]`, max 2 decimals matching `numeric(5,2)`; `0` when unscorable/invalid, never `NaN`/`-0`). Exact `answer_keys.answers.length === exam.item_count` enforced via `validateAnswerKeyInput(..., { expectedItemCount })` + `validateAnswerKeyDomain()`. Shading an unconfigured set (e.g. `"B"` on Set-A-only) keeps `resolvedSet: "B"` (valid nullable/A..D DB value), emits `INVALID_SET`, sets `score_raw = 0`, `score_pct = 0`, `status = "flagged"`. |
| 4 | `exams.updated_at` & trigger behavior | `public.exams` has **no `updated_at` column** — only `created_at` and `photos_cleared_at` (`migration SQL:39-50`, `database.types.ts:51-80`). `trg_answer_keys_set_updated_at`, `trg_submissions_set_updated_at`, and `trg_students_set_updated_at` call `public.set_updated_at()` `BEFORE UPDATE` (`migration SQL:33-36,77-80,129-132`). | Omit `updated_at` from all `exams` `SELECT`/`UPDATE` column lists. Rely on DB triggers for `answer_keys.updated_at` and `submissions.updated_at` (do not spoof client timestamps on update). |
| 5 | Exported DB type aliases & validator signatures | `src/services/database.types.ts:187-201` exports `StudentRow/Insert/Update`, `ExamRow/Insert/Update`, `AnswerKeyRow/Insert/Update`, `SubmissionRow/Insert/Update` (never bare entity names), constants `MIN_ITEM_COUNT=1`, `MAX_ITEM_COUNT=60`, `RAW_SUBMISSION_ANSWER_COUNT=60`, unions `ExamLayout`, `AnswerChoice`, `ExamSet`, `SubmissionStatus`, `Json`. `src/services/schemaValidators.ts` exports `isExamLayout`, `isAnswerChoice`, `isExamSet`, `isSubmissionStatus`, `validateStudentInput`, `validateExamInput`, `validateAnswerKeyInput(input, { expectedItemCount? })`, `validateSubmissionInput`. | Reuse all `*Row`/`*Insert`/`*Update` aliases directly. **Key nuance:** `validateExamInput()` allows explicit `subject: ""` without trimming (`schemaValidators.ts:227-239`), whereas `spec.md` AC-11 requires `subject` to be a trimmed non-empty string. Leave `validateExamInput()` unchanged (preserves existing P1.1 unit tests) and enforce trimmed non-empty `subject` in `validateExamDomainFields()` (`src/domain/scoring.ts`) and `examsService.createExam`/`updateExam`. |
| 6 | Routing (`router.ts`), `App.tsx`, `AppShell` props & default route | `DEFAULT_AUTHENTICATED_ROUTE = "/exams"` (`src/lib/router.ts:4`). `DYNAMIC_EXAM_ROUTE_REGEX = /^\/exams\/([^/]+)$/` (`src/lib/router.ts:23`) currently mis-matches `/exams/new` as `examId: "new"` and drops `/exams/:id/keys`. `AuthGuard.tsx:82` redirects `mobile-readonly` only for `navId === "review"`. `AppShell` props: `mode`, `activeNav`, `onNavigate`, `title`, `subtitle?`, `pendingReviewCount?`, `onNewExam?`, `onOpenReview?`, `onSignOut?`, `desktopActions?`, `ready?`, `children`. | Update `src/lib/router.ts` match order: (1) `/login`, (2) static routes, (3) `/exams/new` (`examView: "new"`, `examId: null`), (4) `/exams/:id/keys` (`examView: "keys"`), (5) `/exams/:id` (`examView: "detail"`), (6) fallback `/exams`. Do **not** redirect `/exams/new` or `/exams/:id/keys` away in `AuthGuard` on `mobile-readonly` — `spec.md` AC-19 requires inline desktop-only notice on `/exams/new` and read-only shared grid on `/exams/:id/keys`. Wire `AppShell.onNewExam` to `navigateTo("/exams/new")`. |
| 7 | Hook import paths & return shapes | `useDeviceMode()` (`src/hooks/useDeviceMode.ts`) → `DeviceModeState` (`{ mode, isMobileDevice, isDesktop }`, `src/lib/deviceMode.ts`). `useAuth()` (`src/hooks/useAuth.ts`) → `AuthContextValue` (`isSessionPaused`, `reportAuthError(error)`, `signOut`, etc., `src/context/authContextObject.ts`). `useModalKeyboardGuard(open, dialogRef)` (`src/hooks/useModalKeyboardGuard.ts`). | Gate mutations strictly on `mode === "desktop"` (never viewport width). Pass `open && !isSessionPaused` to `useModalKeyboardGuard` and idle capture-phase `keydown` listeners (`BUG-007`). Call `reportAuthError(error.rawError)` **only** for `AUTH_REQUIRED` (`BUG-009`). |
| 8 | `studentsService.ts`, `postgresErrors.ts`, `supabaseClient.ts` & `mergePostgrestError()` | `mergePostgrestError()`, `readErrorNameCrossRealm()`, `readNumericStatus()`, `readOwnStringProp()`, and `POSTGREST_AUTH_CODES` are currently file-private in `src/services/studentsService.ts:91-162`. `postgresErrors.ts` exports `toDomainDbError()`, `isForeignKeyDeleteRestricted()`, `DbErrorCode`, `DomainDbError` (`KNOWN_CONSTRAINTS` already includes all `exams_*`, `answer_keys_*`, `submissions_*` constraints). `supabaseClient.ts` exports `TypedSupabaseClient`, `SupabaseConfigError`, `getSupabaseClient()`. | Extract **`src/services/postgrestError.ts`** (2 real callers: `studentsService.ts` and `examsService.ts`) exporting `POSTGREST_AUTH_CODES`, `readOwnStringProp`, `readErrorNameCrossRealm`, `readNumericStatus`, and `mergePostgrestError`. Update `studentsService.ts` to import from it with zero behavioral change. Reuse `studentsService.listStudents()` on `/exams` instead of duplicating `students` queries in `examsService.ts`. |
| 9 | CSS tokens, classes & existing dashboard stub / KPI labels | `src/styles/tokens.css` defines `--olive`, `--olive-dark`, `--olive-soft`, `--slate`, `--slate-muted`, `--slate-light`, `--sand`, `--sand-soft`, `--amber`, `--danger`, `--danger-soft`, `--glass-bg*`, `--glass-border`, `--glass-shadow`, `--pill-shadow`, `--divider`, `--table-head-bg`, `--canvas-bg`, `--font-sans` and classes `.glass-card`, `.btn*`, `.pill*`, `.alert-*`, `.input`, `.select`, `.field`, `.overlay-backdrop`, `.modal-panel*`, `.status-dot`. `src/App.tsx:40-47,217-241` stub renders heading `"Exams Overview"`, `"Upload Batch"`, `"Export PDF"`. | Follow `spec.md` AC-13 exact 4-KPI labels: **`Total Exams`**, **`Graded Sheets`**, **`Average Score`**, **`Needs Review`** (never prototype hardcoded numbers like `48 MB of 1 GB`). Update `src/App.test.tsx:87,114,117,140,143,146` when replacing the `/exams` stub. |
| 10 | Modal `inert` + focus-restoration test conventions & Vitest scripts | Portal root `[data-modal-portal-root]` (`src/App.tsx:290`) sits outside `[data-app-shell-wrapper]` (`src/App.tsx:146`) and inside `AuthGuard`'s `[data-workspace-shell]` (`src/components/AuthGuard.tsx:147`). `StudentsScreen.test.tsx:923-1025` records `inertWrapper?.hasAttribute("inert") ?? false` inside trigger `.focus()` spy and asserts `[false]`. `package.json` scripts: `test` (`vitest run`), `test:watch`, `typecheck`, `lint`, `build` (`npm run typecheck && vite build`), `dev`, `dev:host`. | Extend `App.tsx` `[data-app-shell-wrapper]` `inert` condition to cover the `item_count` confirmation dialog open state (`BUG-006`). Batch `onModalOpenChange(false)` with `setIsModalOpen(false)` and restore trigger focus in a post-commit `useEffect` (`BUG-008`). Assert `!trigger.closest("[inert]")` inside `.focus()` spies in tests. |

---

## 4. Pure Domain Contract — `src/domain/scoring.ts` (P3.1)

**Invariants:** Zero React, Supabase, DOM, or browser-global imports; never mutates caller inputs; `Map` / `Set` / `Object.hasOwn()` for all dynamic keys (safe for `__proto__`, `constructor`, `toString`); UTC-only `timestamptz` comparison via `src/services/timestamps.ts`; no realm-sensitive `instanceof` checks; no hardcoded uncalibrated CV thresholds (`LESSON-009`).

### 4.1 Flag Codes & Helpers

```ts
export const ITEM_FLAG_CODES = {
  BLANK_ITEM: "BLANK_ITEM",
  MULTI_FILL: "MULTI_FILL",
  LOW_CONFIDENCE: "LOW_CONFIDENCE",
} as const;

export const SHEET_FLAG_CODES = {
  INVALID_SET: "INVALID_SET",
  DUPLICATE_STUDENT: "DUPLICATE_STUDENT",
  QR_UNREADABLE: "QR_UNREADABLE",
  QR_NO_MATCH: "QR_NO_MATCH",
  MARKS_NOT_FOUND: "MARKS_NOT_FOUND",
  UNREADABLE_FILE: "UNREADABLE_FILE",
  WORKER_ERROR: "WORKER_ERROR",
} as const;

export const SUBMISSION_FLAG_CODES = {
  ...ITEM_FLAG_CODES,
  ...SHEET_FLAG_CODES,
} as const;

export type ItemFlagCode = (typeof ITEM_FLAG_CODES)[keyof typeof ITEM_FLAG_CODES];
export type SheetFlagCode = (typeof SHEET_FLAG_CODES)[keyof typeof SHEET_FLAG_CODES];
export type SubmissionFlagCode =
  (typeof SUBMISSION_FLAG_CODES)[keyof typeof SUBMISSION_FLAG_CODES];

export interface ItemFlag {
  readonly itemNumber: number; // 1..60
  readonly code: ItemFlagCode;
}

export function formatItemFlag(code: ItemFlagCode, itemNumber: number): string;
export function parseItemFlag(flag: string): ItemFlag | null;
// Regex: /^(BLANK_ITEM|MULTI_FILL|LOW_CONFIDENCE):([1-9]|[1-5][0-9]|60)$/
export function computeScorePct(scoreRaw: number, itemCount: number): number;
// Math.round((scoreRaw / itemCount) * 10000) / 100; 0 if invalid/unscorable
```

**Canonical flag ordering & dedupe:** Sheet-level flags first (code-point asc), then item-level flags ordered by `itemNumber ASC` then `BLANK_ITEM` < `MULTI_FILL` < `LOW_CONFIDENCE`, then any unknown preserved flags (code-point asc). No duplicate strings.

### 4.2 Domain Error & Validation Types

```ts
export type ScoringErrorCode =
  | "INVALID_ITEM_COUNT"
  | "INVALID_ANSWERS_LENGTH"
  | "INVALID_ANSWER_KEY_LENGTH"
  | "INVALID_ANSWER_KEY_CHOICE"
  | "INVALID_SET"
  | "INVALID_EXAM_TITLE"
  | "INVALID_EXAM_SUBJECT"
  | "INVALID_LAYOUT";

export interface ScoringError {
  readonly code: ScoringErrorCode;
  readonly message: string;
}

export type ScoringResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ScoringError };

export function validateExamDomainFields(input: {
  readonly title: string;
  readonly subject: string;
  readonly layout: string;
  readonly item_count: number;
}): ScoringResult<{
  readonly title: string;
  readonly subject: string;
  readonly layout: ExamLayout;
  readonly item_count: number;
}>;
// title: trimmed non-empty; subject: trimmed non-empty (AC-11); layout: "zg60"; item_count: int 1..60

export function validateAnswerKeyDomain(
  answers: readonly string[],
  itemCount: number,
): ScoringResult<readonly AnswerChoice[]>;
// answers.length === itemCount; every element strictly in {"A","B","C","D"}
```

### 4.3 `Submission.answers` & `per_bubble_confidence` Reading Contract

- `Submission.answers`: `readonly string[]` of length strictly `RAW_SUBMISSION_ANSWER_COUNT` (`60`). Never truncated or mutated.
  - `""` (after trim) → `blank` (`0` pts + `BLANK_ITEM:<n>`).
  - Single `"A"|"B"|"C"|"D"` (case-insensitive trim/uppercase) → `single` (`+1` if matches key, `0` otherwise).
  - 2–4 distinct choices from `A..D` (e.g. `"AB"`, `"BA"` normalized to `"AB"`, `"ACD"`) → `multi` (`0` pts + `MULTI_FILL:<n>`).
  - Any other token containing non-`[A-D]` chars → `invalid` (`0` pts + `LOW_CONFIDENCE:<n>`).
- `per_bubble_confidence`: `Json` plain object keyed `"1".."60"`. Entry value may be:
  - finite `number` (item confidence), or
  - plain object `{ A?: number, B?: number, C?: number, D?: number }` (effective confidence = max finite own value across `A..D`).
  - Only compared when caller passes an explicit finite `lowConfidenceThreshold` in `(0, 1]`. When omitted, no threshold cutoff is assumed.
- `lowConfidenceItems?: readonly number[]`: explicit 1-based item numbers marked borderline; values `> itemCount` are ignored.

### 4.4 `scoreSubmission`

```ts
export interface AnswerKeySlice {
  readonly set: ExamSet;
  readonly answers: readonly AnswerChoice[];
}

export interface ScoreSubmissionInput {
  readonly itemCount: number;
  readonly answers: readonly string[]; // length must be 60
  readonly set: ExamSet | string | null;
  readonly answerKeys: readonly AnswerKeySlice[]; // 0..4 configured keys
  readonly status?: SubmissionStatus;
  readonly existingFlags?: readonly string[];
  readonly perBubbleConfidence?: Json;
  readonly lowConfidenceItems?: readonly number[];
  readonly lowConfidenceThreshold?: number;
}

export interface ScoredSubmission {
  readonly resolvedSet: ExamSet | null;
  readonly answers: readonly string[]; // shallow copy of all 60 raw readings
  readonly score_raw: number; // integer 0..itemCount
  readonly score_pct: number; // 0..100 rounded to 2 decimals
  readonly status: SubmissionStatus;
  readonly flags: readonly string[];
  readonly itemFlags: readonly ItemFlag[];
  readonly setAutoAssigned: boolean;
}

export function scoreSubmission(
  input: ScoreSubmissionInput,
): ScoringResult<ScoredSubmission>;
```

Behavior matrix:
- Invalid `itemCount` → `INVALID_ITEM_COUNT`; `answers.length !== 60` → `INVALID_ANSWERS_LENGTH`.
- `status === "rejected"` → preserves `status: "rejected"`, `existingFlags` (deduped/sorted), `score_raw: 0`, `score_pct: 0`, `itemFlags: []`, `setAutoAssigned: false`.
- **0 configured keys** → `INVALID_SET`, `score_raw: 0`, `score_pct: 0`, `status: "flagged"`.
- **1 configured key (`[soleSet]`):**
  - Blank Set box (`null` / `""`) → `resolvedSet: soleSet`, `setAutoAssigned: true`, zero Set flags, score `1..itemCount`.
  - Shaded `soleSet` → `resolvedSet: soleSet`, `setAutoAssigned: false`, zero Set flags, score `1..itemCount`.
  - Unconfigured set (e.g. `"B"` when only `"A"` exists) or ambiguous/multi-fill Set box → `resolvedSet: isExamSet(raw) ? raw : null`, `INVALID_SET`, `score_raw: 0`, `score_pct: 0`, `status: "flagged"` (never auto-assigns `soleSet`).
- **2–4 configured keys:**
  - Matching configured set → score `1..itemCount`, zero Set flags.
  - Blank, ambiguous/multi-fill, or unconfigured set → `resolvedSet: isExamSet(raw) ? raw : null`, `INVALID_SET`, `score_raw: 0`, `score_pct: 0`, `status: "flagged"`.
- Items at index `>= itemCount` are completely ignored (0 pts, excluded from denominator, zero flags).
- `LOW_CONFIDENCE` on single-bubble reading retains best-guess score (`+1` if matches key, `0` otherwise); `LOW_CONFIDENCE` combined with `blank`/`multi` still scores `0` and emits both deterministic flags.
- Derived `status`: `"rejected"` preserved; `"resolved"` preserved if explicitly passed with 0 flags (or `"flagged"` if active flags > 0); otherwise `flags.length > 0 ? "flagged" : "ok"`.

### 4.5 `detectDuplicates` & `pickPreferredDuplicate`

```ts
export interface DuplicateCandidate {
  readonly id: string;
  readonly exam_id: string;
  readonly student_id: string | null;
  readonly status: SubmissionStatus;
  readonly flags: readonly string[];
  readonly exif_captured_at: string | null;
  readonly created_at: string;
}

export interface DuplicateGroup {
  readonly exam_id: string;
  readonly student_id: string;
  readonly submissionIds: readonly string[]; // preferredSubmissionId first
  readonly preferredSubmissionId: string;
}

export interface DuplicateReconciliationChange {
  readonly id: string;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
  readonly addedDuplicateFlag: boolean;
  readonly removedDuplicateFlag: boolean;
  readonly changed: boolean;
}

export interface DuplicateDetectionResult {
  readonly groups: readonly DuplicateGroup[];
  readonly updates: readonly DuplicateReconciliationChange[];
  readonly all: readonly DuplicateReconciliationChange[];
}

export function pickPreferredDuplicate(
  candidates: readonly DuplicateCandidate[],
): DuplicateCandidate | null;

export function detectDuplicates(
  submissions: readonly DuplicateCandidate[],
): DuplicateDetectionResult;
```

Rules:
- Nested `Map<exam_id, Map<student_id, DuplicateCandidate[]>>` (prototype-safe).
- Excludes `status === "rejected"`, `student_id === null`, and `student_id.trim() === ""` from collision groups (null/empty rows never collide with each other).
- **Transitive group-level tie-breaker (UTC only via `src/services/timestamps.ts`):**
  - If **every** candidate in the group has a valid UTC `exif_captured_at` (`isValidUtcTimestamp`), sort by `exif_captured_at DESC`, then `created_at DESC`, then `id` code-point ASC.
  - If **any** candidate in the group has missing or unparseable `exif_captured_at`, fall back for the group to `created_at DESC` (valid preferred over invalid, never `NaN`, never mixing camera clock against upload clock), then `id` code-point ASC.
- Group size `>= 2` → adds `DUPLICATE_STUDENT` (deduped) to every member and sets non-`rejected` status to `"flagged"`.
- Group size `=== 1` or stale flag on unmatched/solo row → removes `DUPLICATE_STUDENT`; if `status === "flagged"` and remaining `flags.length === 0`, transitions `status` to `"ok"` (preserves `"resolved"` and `"rejected"`).
- Same pure function runs for both scan ingestion (Phase 4) and manual `student_id` assignment (Phase 5).

### 4.6 `rescoreForAnswerKeyEdit` & `rescoreForItemCountChange`

```ts
export interface SubmissionRescorePatch {
  readonly id: string;
  readonly exam_id: string;
  readonly score_raw: number;
  readonly score_pct: number;
  readonly flags: readonly string[];
  readonly status: SubmissionStatus;
  readonly changed: boolean;
  readonly previousScoreRaw: number;
  readonly previousScorePct: number;
}

export interface RescoreBatchPlan {
  readonly all: readonly SubmissionRescorePatch[];
  readonly changed: readonly SubmissionRescorePatch[];
  readonly skippedRejectedCount: number;
  readonly unchangedCount: number;
}

export interface AnswerKeyEditRescoreInput {
  readonly examId: string;
  readonly itemCount: number;
  readonly editedKey: AnswerKeySlice;
  readonly submissions: readonly SubmissionRow[];
}

export interface ItemCountChangeRescoreInput {
  readonly examId: string;
  readonly newItemCount: number;
  readonly answerKeys: readonly AnswerKeySlice[];
  readonly submissions: readonly SubmissionRow[];
  readonly lowConfidenceThreshold?: number;
}

export function rescoreForAnswerKeyEdit(
  input: AnswerKeyEditRescoreInput,
): ScoringResult<RescoreBatchPlan>;

export function rescoreForItemCountChange(
  input: ItemCountChangeRescoreInput,
): ScoringResult<RescoreBatchPlan>;
```

- **`rescoreForAnswerKeyEdit`:** Validates `itemCount` (`1..60`) and `editedKey.answers.length === itemCount`. Evaluates preserved `sub.answers[0..itemCount - 1]` **strictly** for rows matching `sub.exam_id === examId && sub.set === editedKey.set && sub.status !== "rejected"`. Preserves `answers[]`, `student_id`, `set`, `status` (including `"resolved"`), and `flags[]` verbatim. Marks `changed = true` only when `score_raw` or `score_pct` changes.
- **`rescoreForItemCountChange`:** Validates `newItemCount` (`1..60`) and every key in `answerKeys` has `answers.length === newItemCount`. Rescores **all** non-`rejected` submissions for `examId` from their stored 60 raw readings sliced to `1..newItemCount`. Drops all item-level flags for `itemNumber > newItemCount`; preserves existing `LOW_CONFIDENCE:<n>` for `n <= newItemCount` and all sheet-level flags; evaluates newly active items (`oldItemCount + 1 .. newItemCount`). Status becomes `"flagged"` if `nextFlags.length > 0`; `"resolved"` preserved if `nextFlags.length === 0 && prev === "resolved"`; `"ok"` otherwise. Rejected rows are skipped verbatim.

---

## 5. Shared Helper Contract — `src/services/postgrestError.ts`

Extracted from `src/services/studentsService.ts:91-162` (2 real callers: `studentsService.ts` and `examsService.ts`):

```ts
export const POSTGREST_AUTH_CODES: ReadonlySet<string>; // "PGRST301", "PGRST302", "PGRST303"
export function readOwnStringProp(record: Record<string, unknown>, key: string): string | null;
export function readErrorNameCrossRealm(error: unknown): string | null;
export function readNumericStatus(record: Record<string, unknown>): number | null;
export function mergePostgrestError(error: unknown, status?: number): unknown;
```

- `mergePostgrestError` preserves non-enumerable `Error.name` / `Error.message` via cross-realm string checks and attaches finite integer outer HTTP `status` only when inner `readNumericStatus(record) === null` (prevents `{ status: undefined }` envelope masking per `BUG-009`).

---

## 6. Service Contract — `src/services/examsService.ts`

DI factory matching `studentsService.ts`: `createExamsService(deps?: { readonly client?: TypedSupabaseClient }): ExamsService`. Never exposes `.delete()` on `exams`, `answer_keys`, or `submissions`.

### 6.1 Column Lists & Types

```ts
export const EXAM_SELECT_COLUMNS =
  "id, title, subject, layout, item_count, photos_cleared_at, created_at" as const;
export const ANSWER_KEY_SELECT_COLUMNS =
  "id, exam_id, set, answers, updated_at" as const;
export const SUBMISSION_SUMMARY_SELECT_COLUMNS =
  "id, exam_id, student_id, set, score_raw, score_pct, status, flags, warped_image_path, exif_captured_at, created_at, updated_at" as const;
export const SUBMISSION_FULL_SELECT_COLUMNS =
  "id, exam_id, student_id, set, answers, per_bubble_confidence, score_raw, score_pct, status, flags, warped_image_path, exif_captured_at, created_at, updated_at" as const;

export type SubmissionSummaryRow = Omit<
  SubmissionRow,
  "answers" | "per_bubble_confidence"
>;

export type ExamsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR";

export interface ExamsServiceError {
  readonly code: ExamsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly issues?: readonly ValidationIssue[];
}

export type ExamsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ExamsServiceError };

export interface ExamsDashboardSnapshot {
  readonly exams: readonly ExamRow[];
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionSummaryRow[];
}

export interface ExamDetailSnapshot {
  readonly exam: ExamRow;
  readonly answerKeys: readonly AnswerKeyRow[];
  readonly submissions: readonly SubmissionRow[];
}

export interface SubmissionRescoreFailure {
  readonly submissionId: string;
  readonly error: ExamsServiceError;
}

export type RescoreBatchStatus = "success" | "partial_failure" | "failed";

export interface RescoreBatchResult {
  readonly status: RescoreBatchStatus;
  readonly updatedCount: number;
  readonly unchangedCount: number;
  readonly failed: readonly SubmissionRescoreFailure[];
  readonly notAttemptedCount: number;
  readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  readonly error: ExamsServiceError | null;
}

export interface ExamsService {
  loadDashboard(): Promise<ExamsServiceResult<ExamsDashboardSnapshot>>;
  getExamDetail(examId: string): Promise<ExamsServiceResult<ExamDetailSnapshot>>;
  createExam(input: {
    readonly title: string;
    readonly subject: string;
    readonly item_count: number;
    readonly layout?: ExamLayout;
  }): Promise<ExamsServiceResult<ExamRow>>;
  updateExam(
    examId: string,
    update: {
      readonly title: string;
      readonly subject: string;
      readonly item_count: number;
    },
  ): Promise<ExamsServiceResult<ExamRow>>;
  upsertAnswerKeys(
    examId: string,
    expectedItemCount: number,
    keys: readonly {
      readonly set: ExamSet;
      readonly answers: readonly AnswerChoice[];
    }[],
  ): Promise<ExamsServiceResult<readonly AnswerKeyRow[]>>;
  rescoreSubmissions(
    examId: string,
    mode: "key_edit" | "item_count_change",
    patches: readonly SubmissionRescorePatch[],
  ): Promise<RescoreBatchResult>;
}
```

### 6.2 `BUG-009` Error Classification & Escalation Order

Exact classification order (every method):
1. `CONFIG_ERROR` (`readErrorNameCrossRealm(rawError) === "SupabaseConfigError"`) → inline config alert.
2. `AUTH_REQUIRED` (`PGRST301..303` or merged finite integer HTTP `401`) → **ONLY** this error calls `useAuth().reportAuthError(error.rawError)` (opens `SessionExpiredModal` without unmounting workspace).
3. `PAUSED_OR_UNREACHABLE` (`isPausedOrUnreachableError(rawError) || isPausedOrUnreachableError(mergedError)`) → inline `PausedDbBanner` (`PAUSED_DB_USER_MESSAGE`).
4. `RLS_DENIED` (`42501` or merged HTTP `403`) → **inline only** (`"You do not have permission to perform this action."`). **Never** routed to `reportAuthError()` or `classifyAuthError()`.
5. `UNIQUE_VIOLATION` (`23505`) → `"An answer key for this set already exists."` for `uq_answer_keys_exam_set`.
6. `FOREIGN_KEY_VIOLATION` (`23503`) → exam/student FK-specific message.
7. `CHECK_VIOLATION` (`23514`) → `ReadonlyMap` messages for all `exams_*`, `answer_keys_*`, `submissions_*` constraints in `src/services/postgresErrors.ts:76-90`.
8. `NOT_FOUND` (`PGRST116` on `.single()`, `null` from `.maybeSingle()`, or non-UUID `examId` guard before Postgres query avoiding `22P02`).
9. `UNKNOWN_DB_ERROR` (retryable inline alert with Retry).

---

## 7. Endpoint Details

### 7.1 Load Exams Dashboard — EXISTS
- **Queries:**
  - `GET /rest/v1/exams?select=id,title,subject,layout,item_count,photos_cleared_at,created_at&order=created_at.desc`
  - `GET /rest/v1/answer_keys?select=id,exam_id,set,answers,updated_at`
  - `GET /rest/v1/submissions?select=id,exam_id,student_id,set,score_raw,score_pct,status,flags,warped_image_path,exif_captured_at,created_at,updated_at`
  - `GET /rest/v1/students?select=id,name,section,qr_value,created_at,updated_at&order=section.asc,name.asc` (reused via `studentsService.listStudents()`)
- **Request Payload:** None.
- **Success Response (200):** `ExamsDashboardSnapshot` + `readonly StudentRow[]`.
- **Error Response:**
  | Status / Code | Meaning | UI Behavior |
  |---|---|---|
  | `401` / `PGRST301..303` | `AUTH_REQUIRED` | Call `useAuth().reportAuthError(rawError)` |
  | `403` / `42501` | `RLS_DENIED` | Inline permission alert + Retry (never `reportAuthError`) |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | Render `PausedDbBanner` with Retry |
  | `500`/other | `UNKNOWN_DB_ERROR` | Inline error alert + Retry |

### 7.2 Load Exam Detail & Full Submissions — EXISTS
- **Validation:** Pre-check `examId` matches UUID regex (non-UUID → `NOT_FOUND` without hitting Postgres `22P02`).
- **Queries:**
  - `GET /rest/v1/exams?select=id,title,subject,layout,item_count,photos_cleared_at,created_at&id=eq.<examId>` (`.maybeSingle()`)
  - `GET /rest/v1/answer_keys?select=id,exam_id,set,answers,updated_at&exam_id=eq.<examId>&order=set.asc`
  - `GET /rest/v1/submissions?select=id,exam_id,student_id,set,answers,per_bubble_confidence,score_raw,score_pct,status,flags,warped_image_path,exif_captured_at,created_at,updated_at&exam_id=eq.<examId>&order=created_at.desc`
- **Success Response (200):** `ExamDetailSnapshot` (or `NOT_FOUND` when `exam === null`).
- **Error Response:** Same table as 7.1 plus `NOT_FOUND` → renders Not Found state with link back to `/exams`.

### 7.3 Create Exam (`/exams/new`) — EXISTS
- **Method & Path:** `POST /rest/v1/exams?select=id,title,subject,layout,item_count,photos_cleared_at,created_at` (`.single()`)
- **Validation:** `validateExamInput()` + trimmed non-empty `subject` check (AC-11).
- **Request Payload:**
  ```json
  { "title": "Midterm Exam", "subject": "Mathematics", "layout": "zg60", "item_count": 60 }
  ```
- **Success Response (201):** `ExamRow` (redirects to `/exams/:id/keys`).
- **Error Response:**
  | Status / Code | Meaning | UI Behavior |
  |---|---|---|
  | client validation | `VALIDATION_ERROR` | Inline field messages; submit aborted |
  | `400` / `23514` | `CHECK_VIOLATION` | Inline constraint message |
  | `401` / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | `403` / `42501` | `RLS_DENIED` | Inline permission alert |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |
  | `500`/other | `UNKNOWN_DB_ERROR` | Inline error + Retry |

### 7.4 Update Exam Metadata / `item_count` (`/exams/:id/keys`) — EXISTS
- **Method & Path:** `PATCH /rest/v1/exams?id=eq.<examId>&select=id,title,subject,layout,item_count,photos_cleared_at,created_at` (`.single()`)
- **Validation:** UUID `examId`, trimmed non-empty `title` & `subject`, integer `item_count` `1..60`.
- **Request Payload:**
  ```json
  { "title": "Midterm Exam", "subject": "Mathematics", "item_count": 40 }
  ```
  *(Omits `layout` (immutable) and `updated_at` (column does not exist on `exams`).)*
- **Success Response (200):** `ExamRow`.
- **Error Response:** Same table as 7.3 plus `406` / `PGRST116` → `NOT_FOUND` inline alert.

### 7.5 Upsert Answer Key(s) (`/exams/:id/keys`) — EXISTS
- **Method & Path:** `POST /rest/v1/answer_keys?on_conflict=exam_id,set&select=id,exam_id,set,answers,updated_at` (`Prefer: resolution=merge-duplicates,return=representation`)
- **Validation:** UUID `examId`; each key validated via `validateAnswerKeyInput(row, { expectedItemCount })` (strictly `length === expectedItemCount`, every element in `A..D`); rejects duplicate `set` entries inside the same request batch; non-empty array.
- **Request Payload:**
  ```json
  [
    { "exam_id": "<uuid>", "set": "A", "answers": ["A", "B", "C", "..."] }
  ]
  ```
- **Success Response (200/201):** `AnswerKeyRow[]` (`updated_at` populated by `trg_answer_keys_set_updated_at`).
- **Error Response:**
  | Status / Code | Meaning | UI Behavior |
  |---|---|---|
  | client validation | `VALIDATION_ERROR` | List missing/invalid item numbers inside `1..item_count`; block Save |
  | `400` / `23514` | `CHECK_VIOLATION` | Inline constraint message |
  | `409` / `23505` | `UNIQUE_VIOLATION` | Inline `"An answer key for this set already exists."` |
  | `409` / `23503` | `FOREIGN_KEY_VIOLATION` | Inline `"This exam no longer exists. Refresh and try again."` |
  | `401` / `PGRST301..303` | `AUTH_REQUIRED` | Call `reportAuthError()` |
  | `403` / `42501` | `RLS_DENIED` | Inline permission alert |
  | `502`/`503`/`504`/network | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` + Retry |

### 7.6 Batch Auto-Rescore Submissions (`/exams/:id/keys` + Retry Rescore) — EXISTS
- **Method & Path:** Sequential `PATCH /rest/v1/submissions?id=eq.<patch.id>&exam_id=eq.<examId>&select=id,exam_id,student_id,set,score_raw,score_pct,status,flags,warped_image_path,exif_captured_at,created_at,updated_at` (`.single()`) for each patch with `changed === true`.
- **Request Payload:**
  - `mode === "key_edit"` (never touches `answers`, `student_id`, `set`, `flags`, `status`, or `per_bubble_confidence`):
    ```json
    { "score_raw": 36, "score_pct": 90 }
    ```
  - `mode === "item_count_change"` (never touches `answers`, `student_id`, `set`, or `per_bubble_confidence`):
    ```json
    { "score_raw": 32, "score_pct": 80, "flags": ["DUPLICATE_STUDENT"], "status": "flagged" }
    ```
- **Success Response (200):** `RescoreBatchResult` (`status: "success"`, `updatedCount`, `unchangedCount`, `failed: []`, `notAttemptedCount: 0`, `abortedReason: null`, `error: null`).
- **Partial / Aborted Failure Response:**
  - Breaks loop immediately on `AUTH_REQUIRED` or `PAUSED_OR_UNREACHABLE` (`abortedReason` set, `notAttemptedCount > 0`).
  - Continues across row-level failures (`RLS_DENIED`, `CHECK_VIOLATION`, `NOT_FOUND`, `UNKNOWN_DB_ERROR`) pushing into `failed[]`.
  - **UI Behavior (AC-22):** Because `answer_keys`/`exams` save and `submissions` rescore are separate PostgREST calls (no multi-statement SQL RPC), any `status !== "success"` keeps a persistent inline warning visible stating scores may be out of date (showing updated/failed/unattempted counts) with an explicit **Retry Rescore** button — never reporting silent success. Clicking **Retry Rescore** re-fetches/re-runs `rescoreSubmissions` without re-opening the `item_count` confirmation modal.

### 7.7 Deferred Phase 4/5 Actions — MISSING (UI Disabled + Phase Hints)

| Screen | Control / Action | Phase | Disabled Behavior & Exact Hint Text |
|---|---|---|---|
| `/exams` | Quick-Start batch scan drop card & "Scan / Upload Sheets" CTA | Phase 4 | Disabled button & non-interactive drop zone (`aria-disabled="true"` / `disabled`): `"Sheet scanning & upload available in Phase 4."` |
| `/exams` | "Open Review Queue" (Queue & Storage card) | Phase 4 | Disabled (`aria-disabled="true"` / `disabled`): `"Review Queue available in Phase 4."` |
| `/exams` | "Clear Exam Photos" (Queue & Storage card) | Phase 5 | Disabled (`aria-disabled="true"` / `disabled`): `"Photo cleanup available in Phase 5."` |
| `/exams/:id` | "Scan / Upload Sheets" | Phase 4 | Disabled (`aria-disabled="true"` / `disabled`): `"Sheet scanning & upload available in Phase 4."` |
| `/exams/:id` | "Review Queue" | Phase 4 | Disabled (`aria-disabled="true"` / `disabled`): `"Review Queue available in Phase 4."` |
| `/exams/:id` | "Export Results CSV" | Phase 5 | Disabled (`aria-disabled="true"` / `disabled`): `"CSV export available in Phase 5."` |
| `/exams/:id` | "Export Marked PDFs" | Phase 5 | Disabled (`aria-disabled="true"` / `disabled`): `"PDF export available in Phase 5."` |
| `/exams/:id` | "Clear Exam Photos" | Phase 5 | Disabled (`aria-disabled="true"` / `disabled`): `"Photo cleanup available in Phase 5."` |
