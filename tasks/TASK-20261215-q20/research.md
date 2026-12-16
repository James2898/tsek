<Research — P1.1: Supabase Schema, RLS Policies & Storage Bucket>

## Open Questions

### Resolved User Decisions (Blocking Questions 1–3)
- **Supabase Target Project & Live Execution Strategy:** Create/link a cloud Supabase project for Tsek Grade (`tsek`) and execute approved SQL migrations + live RLS/FK integration checks (PM confirms exact project creation & exact SQL with user before running). → *Resolved by user (Option A).*
- **Single-Teacher RLS Policy Model & `anon` Table Grants:** Keep exact `PROJECT_OVERVIEW.md §6` columns (no `owner_id`), use `TO authenticated USING (true) WITH CHECK (true)` on all 4 tables + `warped-sheets`, `REVOKE ALL ... FROM anon` so `anon` receives 0 rows and `401/403` on every operation, and keep public Auth signups disabled. → *Resolved by user (Option A).*
- **Package Installation Approval:** Approved installing `@supabase/supabase-js` only (verify with `npm ls` + `npm audit`); use zero-dependency TypeScript validators (no `zod`). → *Resolved by user (Option A).*

### Resolved Context Reconciliations (Items 1–8)
- **Answer choice domain & raw scan array:** `PROJECT_OVERVIEW.md §3` defines 4 choices (`A–D`). `answer_keys.answers` elements are `'A'..'D'` (`CHECK` enforces `1..60`, no `NULL`, subset of `A–D`); `submissions.answers` enforces exact `length = 60` (`docs/workflow.md` line 172) without over-constraining raw scan token strings defined by P3.1/P4.2. → *Resolved from context (`PROJECT_OVERVIEW.md §3`, `docs/workflow.md`, PM reconciliation).*
- **`answer_keys.answers` vs `exams.item_count` edits:** Cross-table length matching against `exams.item_count` is validated in the TypeScript contract validator (and P3.2 key editor) while SQL enforces `1..60` so updating `exams.item_count` after scans/keys exist does not deadlock SQL writes. → *Resolved from context (`docs/workflow.md`, PM reconciliation).*
- **`submissions` score defaults & JSON/array defaults:** `score_raw smallint NOT NULL DEFAULT 0 (0..60)`, `score_pct numeric(5, 2) NOT NULL DEFAULT 0 (0..100)`, `per_bubble_confidence jsonb NOT NULL DEFAULT '{}'::jsonb`, `flags text[] NOT NULL DEFAULT '{}'`. → *Resolved from context (`PROJECT_OVERVIEW.md §6`, PM reconciliation).*
- **`submissions.exam_id` delete action & duplicate scans:** `submissions.exam_id` uses `ON DELETE CASCADE`; `submissions.student_id` uses `ON DELETE RESTRICT`; `(exam_id, student_id)` index is non-unique because `PROJECT_OVERVIEW.md §5` allows duplicate student scans in an exam until teacher resolution. → *Resolved from context (`PROJECT_OVERVIEW.md §5–§6`, PM reconciliation).*
- **`students.section` & `exams.subject` non-empty rules:** `students.section` requires non-blank trimmed text; `exams.subject` uses `NOT NULL DEFAULT ''` (blank allowed if omitted). → *Resolved from context (`PROJECT_OVERVIEW.md §6`, PM reconciliation).*
- **Repo structure, packages & test config:** `package.json` includes `react`, `react-dom`, `vite`, `vitest` (`globals: false`), `typescript` (strict), `eslint`; `src/services/` holds client API/Supabase modules; `src/vite-env.d.ts` declares `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`; `supabase/migrations/` holds SQL migrations. → *Resolved from context (`tasks/pending/context.md`).*
- **`warped-sheets` bucket limits & TTL scope:** `public = false`, `file_size_limit = 2097152` (2 MB), `allowed_mime_types = ARRAY['image/jpeg']`; 30-day TTL cleanup belongs to P5.3. → *Resolved from context (`PROJECT_OVERVIEW.md §6`, PM reconciliation).*
- **Teacher Auth seeding phase:** Teacher Auth UI and seeded single-teacher account creation belong to P1.2; P1.1 live RLS/FK integration checks use an ephemeral authenticated test session cleaned up after the run (avoiding direct SQL `auth.users` inserts per `MEMORY.md` SEED-009). → *Resolved from context (`docs/implementation-plan.md`, `MEMORY.md`, PM reconciliation).*

### Remaining Open Questions
- None.
