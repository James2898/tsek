<Spec — P1.1: Supabase Schema, RLS Policies & Storage Bucket>

## Feature Summary
P1.1 establishes the Supabase Postgres database schema (`students`, `exams`, `answer_keys`, `submissions`), strict `authenticated`-only Row-Level Security (RLS) policies with `anon` privileges revoked, the private `warped-sheets` Storage bucket and object policies, client-side zero-dependency TypeScript schema/contract validators and Postgres error-mapping utilities (`23505`, `23503`, `23514`, `42501` plus UTC `timestamptz` parsing) under `src/services/`, typed Vite env declarations in `src/vite-env.d.ts`, `.env.example`, `supabase/migrations/`, and `docs/api-discovery.md` for Tsek Grade v1. Because v1 serves a single teacher account with public signup disabled, all tables and warped-sheet storage objects deny unauthenticated (`anon`) access and enforce domain and referential invariants at both the Postgres boundary and the TypeScript contract boundary.

## Schema Specification (Postgres — `supabase/migrations/`)

### Trigger Function
- `public.set_updated_at()`: `BEFORE UPDATE` trigger function setting `NEW.updated_at = now()`, attached to `students`, `answer_keys`, and `submissions`.

### 1. `public.students`
| Column | Type | Nullability / Default | Constraints |
|---|---|---|---|
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | `PRIMARY KEY` |
| `name` | `text` | `NOT NULL` | `CHECK (char_length(btrim(name)) > 0)` |
| `section` | `text` | `NOT NULL` | `CHECK (char_length(btrim(section)) > 0)` |
| `qr_value` | `text` | `NOT NULL` | `UNIQUE`, `CHECK (char_length(btrim(qr_value)) > 0)` |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | — |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `set_updated_at()` trigger |

- **Indexes:**
  - Unique index on `(qr_value)` (from `UNIQUE (qr_value)`, supporting global roster upserts)
  - `idx_students_section_name` on `(section, name)`

### 2. `public.exams`
| Column | Type | Nullability / Default | Constraints |
|---|---|---|---|
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | `PRIMARY KEY` |
| `title` | `text` | `NOT NULL` | `CHECK (char_length(btrim(title)) > 0)` |
| `subject` | `text` | `NOT NULL DEFAULT ''` | Blank `''` permitted when omitted |
| `layout` | `text` | `NOT NULL DEFAULT 'zg60'` | `CHECK (layout IN ('zg60'))` |
| `item_count` | `smallint` | `NOT NULL` | `CHECK (item_count BETWEEN 1 AND 60)` |
| `photos_cleared_at` | `timestamptz` | `NULL` | — |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | — |

- **Indexes:**
  - `idx_exams_created_at_desc` on `(created_at DESC)`

### 3. `public.answer_keys`
| Column | Type | Nullability / Default | Constraints |
|---|---|---|---|
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | `PRIMARY KEY` |
| `exam_id` | `uuid` | `NOT NULL` | `REFERENCES public.exams(id) ON DELETE CASCADE` |
| `"set"` | `text` | `NOT NULL` | `CHECK ("set" IN ('A', 'B', 'C', 'D'))` |
| `answers` | `text[]` | `NOT NULL` | `CHECK (array_ndims(answers) = 1 AND array_length(answers, 1) BETWEEN 1 AND 60 AND array_position(answers, NULL) IS NULL AND answers <@ ARRAY['A', 'B', 'C', 'D']::text[])` |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `set_updated_at()` trigger |

- **Constraints & Indexes:**
  - `uq_answer_keys_exam_set`: `UNIQUE (exam_id, "set")`
  - `idx_answer_keys_exam_id` on `(exam_id)`
  - *Cross-table length note:* Exact length match (`answers.length === exam.item_count`) is enforced in the TypeScript contract validator (and later P3.2 key editor) so `exams.item_count` updates never deadlock existing `answer_keys` rows in SQL.

### 4. `public.submissions`
| Column | Type | Nullability / Default | Constraints |
|---|---|---|---|
| `id` | `uuid` | `NOT NULL DEFAULT gen_random_uuid()` | `PRIMARY KEY` |
| `exam_id` | `uuid` | `NOT NULL` | `REFERENCES public.exams(id) ON DELETE CASCADE` |
| `student_id` | `uuid` | `NULL` | `REFERENCES public.students(id) ON DELETE RESTRICT` |
| `"set"` | `text` | `NULL` | `CHECK ("set" IS NULL OR "set" IN ('A', 'B', 'C', 'D'))` |
| `answers` | `text[]` | `NOT NULL` | `CHECK (array_ndims(answers) = 1 AND array_length(answers, 1) = 60)` *(all 60 raw readings stored so `item_count` edits stay non-destructive)* |
| `per_bubble_confidence` | `jsonb` | `NOT NULL DEFAULT '{}'::jsonb` | — |
| `score_raw` | `smallint` | `NOT NULL DEFAULT 0` | `CHECK (score_raw BETWEEN 0 AND 60)` |
| `score_pct` | `numeric(5, 2)` | `NOT NULL DEFAULT 0` | `CHECK (score_pct BETWEEN 0 AND 100)` |
| `status` | `text` | `NOT NULL` | `CHECK (status IN ('ok', 'flagged', 'resolved', 'rejected'))` |
| `flags` | `text[]` | `NOT NULL DEFAULT '{}'` | — |
| `warped_image_path` | `text` | `NULL` | `CHECK (warped_image_path IS NULL OR char_length(btrim(warped_image_path)) > 0)` |
| `exif_captured_at` | `timestamptz` | `NULL` | — |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()` | — |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()` | Maintained by `set_updated_at()` trigger |

- **Indexes:**
  - `idx_submissions_exam_status_created` on `(exam_id, status, created_at DESC)`
  - `idx_submissions_student_id` on `(student_id)` *(indexes restricted FK for fast delete checks)*
  - `idx_submissions_exam_student` on `(exam_id, student_id)` *(non-unique: duplicate student scans in an exam are allowed until teacher resolves them)*
  - `idx_submissions_warped_image_not_null` on `(exam_id) WHERE warped_image_path IS NOT NULL`

### 5. Private Storage Bucket: `warped-sheets`
- Bucket ID / Name: `warped-sheets`
- Settings: `public = false`, `file_size_limit = 2097152` (2 MB cap for ~150–250 KB compressed JPEGs), `allowed_mime_types = ARRAY['image/jpeg']`
- Object path convention: `<exam_id>/<submission_id>.jpg`
- `storage.objects` RLS policies (`TO authenticated` only, scoped to `bucket_id = 'warped-sheets'`): `SELECT`, `INSERT`, `UPDATE`, `DELETE`; zero `anon` policies.

## Acceptance Criteria
1. **AC-1 (Database Tables & Triggers):** A versioned SQL migration in `supabase/migrations/` creates `public.students`, `public.exams`, `public.answer_keys`, and `public.submissions` with exact v1 columns, `uuid` primary keys (`DEFAULT gen_random_uuid()`), `timestamptz` timestamps (`DEFAULT now()`), and `BEFORE UPDATE` triggers maintaining `updated_at` on `students`, `answer_keys`, and `submissions`.
2. **AC-2 (Domain & Bounds Constraints — `23514`):** Postgres `CHECK` constraints reject `exams.layout` other than `'zg60'`, `exams.item_count` outside `1..60` (including `0`, `61`, negative), `answer_keys."set"` outside `'A'..'D'`, non-null `submissions."set"` outside `'A'..'D'`, `answer_keys.answers` lengths outside `1..60` or elements outside `'A'..'D'` (including `NULL`), `submissions.answers` lengths other than `60`, `submissions.status` outside `('ok', 'flagged', 'resolved', 'rejected')`, `submissions.score_raw` outside `0..60`, `submissions.score_pct` outside `0..100`, and blank trimmed strings on `students.name`, `students.section`, `students.qr_value`, `exams.title`, and non-null `submissions.warped_image_path`. `exams.subject` defaults to `''` and allows empty strings.
3. **AC-3 (Uniqueness & Referential Integrity — `23505` / `23503`):**
   - `students.qr_value` enforces `UNIQUE` (supporting idempotent roster upserts and raising `23505` on duplicate inserts).
   - `answer_keys` enforces `UNIQUE (exam_id, "set")`.
   - `submissions.student_id` uses `ON DELETE RESTRICT` so hard-deleting any `Student` referenced by a `Submission` fails with SQLSTATE `23503` and leaves the student row intact.
   - `answer_keys.exam_id` and `submissions.exam_id` use `ON DELETE CASCADE` so deleting a test/draft exam cleans up child keys and submissions; `(exam_id, student_id)` remains non-unique to permit duplicate-scan detection and Review Queue resolution.
4. **AC-4 (Query & FK Performance Indexes):** Indexes exist for `students (section, name)`, `exams (created_at DESC)`, `answer_keys (exam_id)`, `submissions (exam_id, status, created_at DESC)`, `submissions (student_id)`, `submissions (exam_id, student_id)`, and `submissions (exam_id) WHERE warped_image_path IS NOT NULL`.
5. **AC-5 (Strict Table RLS — Single-Teacher Model & Zero `anon` Access):**
   - RLS is enabled on all 4 tables (`students`, `exams`, `answer_keys`, `submissions`).
   - `REVOKE ALL ON TABLE public.students, public.exams, public.answer_keys, public.submissions FROM anon;` plus zero permissive `anon` policies guarantee unauthenticated `SELECT`, `INSERT`, `UPDATE`, and `DELETE` calls return 0 rows and fail with HTTP `401`/`403` (`42501`).
   - Explicit `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies use `TO authenticated USING (true) WITH CHECK (true)` (never deprecated `auth.role()`), matching v1's single-teacher model without `owner_id` and requiring Supabase Auth public signups to remain disabled.
6. **AC-6 (Private Storage Bucket `warped-sheets` & Storage RLS):**
   - Storage bucket `warped-sheets` is provisioned with `public = false`, `file_size_limit = 2097152`, and `allowed_mime_types = ARRAY['image/jpeg']`.
   - `storage.objects` defines `SELECT`, `INSERT`, `UPDATE`, and `DELETE` policies `TO authenticated` scoped strictly to `bucket_id = 'warped-sheets'`, with zero `anon` policies.
   - Unauthenticated (`anon`) requests to read, list, download, upload, or delete in `warped-sheets` expose 0 objects/bytes and fail with HTTP `400`/`401`/`403`/`404`.
7. **AC-7 (Zero-Dependency TypeScript Contract & Schema Validators):**
   - Client/contract validation modules in `src/services/` use pure zero-dependency TypeScript (no `zod`) to mirror DB bounds before issuing Supabase requests: rejecting `item_count` `0`, `61`, negative, or non-integer; rejecting `layout !== 'zg60'`; rejecting `set` outside `'A'..'D'`; rejecting invalid `status`; validating `AnswerKey.answers` contains `'A'..'D'` with length matching `exam.item_count` (and `1..60`); validating `Submission.answers` has length `60`; rejecting blank `students.name`, `students.section`, `students.qr_value`, and `exams.title`; and protecting enum/code lookups against prototype keys (`constructor`, `__proto__`, `toString`) via `Map` or `Object.create(null)` + `Object.hasOwn()`.
8. **AC-8 (Supabase Client, Postgres Error Mapper & UTC Timestamp Utilities):**
   - `@supabase/supabase-js` is installed in `package.json` (verified clean with `npm ls` and `npm audit`); client initialization in `src/services/` reads `import.meta.env.VITE_SUPABASE_URL` and `import.meta.env.VITE_SUPABASE_ANON_KEY` (declared in `src/vite-env.d.ts`) and throws a clear configuration error if unset.
   - A dedicated Postgres error mapper in `src/services/` explicitly catches and maps SQLSTATE `'23505'`, `'23503'`, `'23514'`, and `'42501'` into structured domain error objects without leaking raw SQL errors.
   - Timestamp helpers parse and compare `timestamptz` fields strictly in UTC (never local-timezone string splitting).
9. **AC-9 (`.env.example` & `docs/api-discovery.md`):**
   - `.env.example` documents `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (and test-only env placeholder docs if needed) with zero real secrets; `.env*` stays gitignored.
   - `docs/api-discovery.md` documents all 4 tables, columns, constraints, indexes, RLS policies, `warped-sheets` bucket settings/policies, Postgres error mappings (`23505`, `23503`, `23514`, `42501`), and UTC `timestamptz` conventions.
10. **AC-10 (Live Cloud Verification & Human Approval Gates):**
   - Exact Supabase cloud project creation/linking and the exact SQL migration statements are presented to and explicitly confirmed by the user before any cloud mutation runs.
   - Integration tests execute against the live cloud Supabase project using Vitest (`globals: false`, explicit imports from `'vitest'`), verifying `anon` denial on all 4 tables + `warped-sheets`, authenticated teacher CRUD + storage round-trip (using an ephemeral authenticated test session cleaned up afterward, never raw SQL `auth.users` insert), and `23503` student delete restriction.

## Fail-First RED Test Matrix
1. **RED-1 (Unit — Zero-Dep Contract/Schema Validators):**
   - Fails when `Exam` validator receives `item_count: 0`, `item_count: 61`, `item_count: -1`, `item_count: 10.5`, blank `title`, or `layout !== 'zg60'`.
   - Fails when `AnswerKey` validator receives `set` outside `'A'..'D'` (including `'E'`, `''`, `'constructor'`, `'__proto__'`), answers outside `'A'..'D'`, or `answers.length !== exam.item_count`.
   - Fails when `Submission` validator receives invalid non-null `set`, invalid `status`, or `answers.length !== 60`.
   - Fails when `Student` validator receives blank `name`, `section`, or `qr_value`.
2. **RED-2 (Live Integration — Table & Storage RLS):**
   - Unauthenticated (`anon`) client `SELECT` and `INSERT` (and `UPDATE`/`DELETE`) on `students`, `exams`, `answer_keys`, and `submissions` return 0 rows and fail with HTTP `401`/`403` (`42501`).
   - Unauthenticated (`anon`) client `download`, `list`, `upload`, and `remove` on `warped-sheets` fail (`400`/`401`/`403`/`404`) and expose 0 objects/bytes.
   - Authenticated session succeeds on authorized table writes/reads and `warped-sheets` object upload/download/delete (with test data and ephemeral auth user cleaned up after the run).
3. **RED-3 (Live Integration — Student Delete Constraint):**
   - Attempting to hard-delete a `Student` referenced by a `Submission` fails with SQLSTATE `23503` (`foreign_key_violation`), leaves the `Student` row intact, and maps through the Postgres error mapper.
4. **RED-4 (Unit — Error Mapper & UTC Timestamp Utilities):**
   - Maps `'23505'`, `'23503'`, `'23514'`, and `'42501'` explicitly to deterministic domain errors; UTC parser normalizes offset `timestamptz` strings (e.g. `+08:00` near midnight) to exact UTC calendar dates and epoch milliseconds without local-timezone drift.

## Out of Scope
- Frontend UI pages/components (login screen, exam creation UI, roster CSV import UI, OMR scanner, results drawer, review queue).
- Teacher Email/Password Auth UI, login route guards, session context, and production single-teacher account seeding (P1.2).
- Automated 30-day TTL photo deletion Edge Function / cron job and "Clear Photos" UI workflow (P5.3; P1.1 provides only `exams.photos_cleared_at`, the partial index, and `DELETE` RLS on `warped-sheets`).
- OpenCV/WASM OMR image processing, scoring engine, ZipGrade CSV parser, PDF sheet generator, and client offline sync queue.
- Multi-teacher / multi-tenant isolation (`schools`, `owner_id`, cross-teacher sharing).

## Fallback Behaviors
- No frontend UI controls exist in P1.1.
- Missing `VITE_SUPABASE_URL` or `VITE_SUPABASE_ANON_KEY` fails fast with an explicit configuration error rather than silently mocking responses or fabricating rows.
- Mapped Postgres errors (`23505`, `23503`, `23514`, `42501`) return structured domain error objects and never silently succeed or fall back to `{}`.

## Resolved Ambiguities
- **Supabase target & live execution:** Create/link a cloud Supabase project (`tsek`), confirm exact SQL with the user before applying, and run live RLS/FK integration checks *(User decision, Option A)*.
- **Single-teacher RLS & `anon` revocation:** Keep exact §6 schema without `owner_id`, use `TO authenticated USING (true) WITH CHECK (true)` + `REVOKE ALL FROM anon` on all 4 tables + `warped-sheets` policies `TO authenticated`, with public signup disabled *(User decision, Option A; `AGENTS.md`)*.
- **Package & validator policy:** Install `@supabase/supabase-js` only; write zero-dependency TypeScript validators (no `zod`); run `npm ls` + `npm audit` after install *(User decision, Option A; `MEMORY.md` LESSON-001)*.
- **Choices, lengths & defaults (`PROJECT_OVERVIEW.md §3, §5, §6`; `docs/workflow.md`):**
  - Answer choices are `A–D`; `answer_keys.answers` elements are `'A'..'D'` (`1..60` in SQL; matched to `exams.item_count` in TS validator so `item_count` edits never deadlock DB rows).
  - `submissions.answers` stores all `60` raw readings (`text[]` length = `60` in SQL) without restricting raw encoding so P3.1/P4.2 can store blank/multi-fill strings cleanly.
  - `submissions.exam_id` uses `ON DELETE CASCADE`; `submissions.student_id` uses `ON DELETE RESTRICT`; `(exam_id, student_id)` has a non-unique index so duplicate scans can be flagged and resolved in Review Queue.
  - `students.section` requires non-blank text; `exams.subject` defaults to `''` and permits empty strings.
  - `score_raw` defaults `0` (`0..60`), `score_pct` defaults `0` (`0..100`), `per_bubble_confidence` defaults `'{}'::jsonb`, `flags` defaults `'{}'`.
  - `warped-sheets` bucket sets `public = false`, `file_size_limit = 2097152`, `allowed_mime_types = ARRAY['image/jpeg']`; 30-day TTL cleanup belongs to P5.3.
  - Teacher Auth UI & account seeding belong to P1.2; P1.1 live RLS tests use an ephemeral authenticated session cleaned up after tests (never raw SQL `auth.users` insert per `MEMORY.md` SEED-009).
- **Codebase paths & testing conventions (`tasks/pending/context.md`, `MEMORY.md`):** Services/validators/error-mapper belong in `src/services/`, env types in `src/vite-env.d.ts`, migrations in `supabase/migrations/`, Vitest tests use `globals: false`, lookups use `Map`/`Object.create(null)` + `Object.hasOwn()` (`SEED-008`), `timestamptz` uses UTC (`SEED-010`), and tracked docs use repo-relative paths (`SEED-012`).

## Open Questions
- None.
