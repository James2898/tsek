# Research — P3.1 + P3.2: Pure Scoring Engine, Exams Dashboard & Answer Key Editor (PR #7)

## Open Questions

### Pending Reconciliation (for `@task-logger` against `context.md`)

- **Pending Reconciliation** — Exact `Submission.flags[]` element shape (string array vs structured object array) and literal flag code strings for: blank item, multi-fill item, low-confidence item, blank/ambiguous Set box on multi-key exam, unreadable QR / unmatched student, and rejected sheet (suggested resolution source: `src/services/database.types.ts`, `src/services/schemaValidators.ts`, `supabase/migrations/`).
- **Pending Reconciliation** — Exact representation of blank, multi-fill, and unshaded readings in `Submission.answers[]` (length 60), `per_bubble_confidence` jsonb structure, and whether manual teacher overrides have a dedicated field or are represented solely via `answers[]` + `status === 'resolved'` (suggested resolution source: `src/services/database.types.ts`, `src/services/schemaValidators.ts`, `supabase/migrations/`).
- **Pending Reconciliation** — Exact numeric precision / DB `CHECK` constraint for `score_pct` (e.g., `numeric(5,2)` vs integer) and exact DB `CHECK` constraints on `answer_keys.answers` length and `submissions.set` nullability when a student shades an unconfigured set such as `B` on a Set-A-only exam (suggested resolution source: `supabase/migrations/`, `src/services/database.types.ts`, `src/services/schemaValidators.ts`).
- **Pending Reconciliation** — Whether `exams` table has an `updated_at` column or only `created_at` (and trigger behavior for `answer_keys.updated_at` / `submissions.updated_at`) (suggested resolution source: `supabase/migrations/`, `src/services/database.types.ts`).
- **Pending Reconciliation** — Exact exported type aliases and validator helper signatures (`ExamRow`, `ExamInsert`, `ExamUpdate`, `AnswerKeyRow`, `AnswerKeyInsert`, `AnswerKeyUpdate`, `SubmissionRow`, `SubmissionUpdate`, `StudentRow`) (suggested resolution source: `src/services/database.types.ts`, `src/services/schemaValidators.ts`).
- **Pending Reconciliation** — Existing `App.tsx` routing mechanism, `AppShell` navigation rail items/labels/props, and default authenticated home route (suggested resolution source: `src/App.tsx`, `src/components/AppShell.tsx`).
- **Pending Reconciliation** — Exact import paths and return shapes for `useDeviceMode()`, `useAuth()` (`isSessionPaused`, `reportAuthError`), and `useModalKeyboardGuard` (suggested resolution source: `src/hooks/`, `src/contexts/`, `src/components/`).
- **Pending Reconciliation** — Existing `studentsService.ts`, `postgresErrors.ts`, and `supabaseClient.ts` exports — specifically whether `mergePostgrestError()` is exported from a shared helper or local to `studentsService.ts` (suggested resolution source: `src/services/studentsService.ts`, `src/services/postgresErrors.ts`, `src/services/supabaseClient.ts`).
- **Pending Reconciliation** — Existing CSS tokens/classes (`.glass-card`, color variables) and any existing dashboard stub or KPI card labels (suggested resolution source: `src/index.css`, `src/styles/`, `src/components/`).
- **Pending Reconciliation** — Existing `inert` + focus-restoration modal test conventions (`BUG-008`) and Vitest test scripts/config (suggested resolution source: `src/components/StudentsScreen.test.tsx`, `package.json`).

### Blocking (User Input Required)

- None.
