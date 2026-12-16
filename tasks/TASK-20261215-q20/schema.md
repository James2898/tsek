<Technical Schema — P1.1: Supabase Schema, RLS Policies & Storage Bucket>

## Scope & Provisioning Policy

P1.1 **is** the backend database schema, Row-Level Security (RLS), private Storage bucket, and client service-boundary deliverable. None of the Postgres tables or `src/services/` modules exist in the repository prior to P1.1:
- Operations marked **`IN_SCOPE_P1_1`** are provisioned by `supabase/migrations/20261215000001_p1_1_core_schema_rls_storage.sql` and exposed via `src/services/` during P1.1 (with live RLS / FK / constraint verification in RED-2 and RED-3).
- Downstream UI/worker/auth operations marked **`DEFERRED`** remain gated until their respective phases (`P1.2`, `P2.1`, `P3.2`, `P4.1–P4.3`, `P5.1–P5.3`) per `docs/api-discovery.md` §3.
- **All-MISSING escalation:** **No** (P1.1 provisions the core schema, RLS, and bucket contracts itself).

---

## Endpoint Contract Table

| UI Action / Backend Operation | Method | Path | Status | Gap Strategy |
|---|---|---|---|---|
| Read / List Students (incl. `anon` denial check) | `GET` | `/rest/v1/students` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Roster UI `DEFERRED` to P2.1) | Schema + RLS + types delivered in P1.1; no UI rendered in P1.1 |
| Create / Upsert Student (`qr_value` `UNIQUE` / `23505`) | `POST` | `/rest/v1/students` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; CSV Import UI `DEFERRED` to P2.1) | Schema + RLS + `23505` mapper delivered in P1.1; no UI rendered in P1.1 |
| Update Student (`set_updated_at()` trigger) | `PATCH` | `/rest/v1/students?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Roster Edit UI `DEFERRED` to P2.1) | Schema + RLS + trigger delivered in P1.1; no UI rendered in P1.1 |
| Delete Student (`ON DELETE RESTRICT` -> `23503`) | `DELETE` | `/rest/v1/students?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Delete UI `DEFERRED` to P2.1) | Schema + RLS + `23503` mapper delivered in P1.1; verified in RED-3 |
| Read / List Exams (`created_at DESC`) | `GET` | `/rest/v1/exams` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Dashboard UI `DEFERRED` to P3.2) | Schema + RLS + types delivered in P1.1; no UI rendered in P1.1 |
| Create Exam (`layout='zg60'`, `item_count 1..60`) | `POST` | `/rest/v1/exams` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Create Exam UI `DEFERRED` to P3.2) | Schema + RLS + `23514` CHECK + validator delivered in P1.1 |
| Update Exam (`title`, `subject`, `item_count`, `photos_cleared_at`) | `PATCH` | `/rest/v1/exams?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Edit / Clear Photos UI `DEFERRED` to P3.2 / P5.3) | Schema + RLS delivered in P1.1; no UI rendered in P1.1 |
| Delete Exam (`ON DELETE CASCADE` to keys & submissions) | `DELETE` | `/rest/v1/exams?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Delete Exam UI `DEFERRED` to P3.2) | Schema + RLS + cascade delivered in P1.1; verified in RED-2 cleanup |
| Read Answer Keys by Exam | `GET` | `/rest/v1/answer_keys?exam_id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Key Editor UI `DEFERRED` to P3.2) | Schema + RLS + types delivered in P1.1; no UI rendered in P1.1 |
| Create / Upsert Answer Key (`UNIQUE (exam_id, "set")`, `A..D`) | `POST` | `/rest/v1/answer_keys` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Key Editor UI `DEFERRED` to P3.2) | Schema + RLS + validator (`answers.length === exam.item_count`) delivered in P1.1 |
| Update Answer Key (`set_updated_at()` trigger) | `PATCH` | `/rest/v1/answer_keys?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Key Editor UI `DEFERRED` to P3.2) | Schema + RLS + trigger delivered in P1.1 |
| Delete Answer Key | `DELETE` | `/rest/v1/answer_keys?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Key Editor UI `DEFERRED` to P3.2) | Schema + RLS delivered in P1.1 |
| Read / Filter Submissions (`exam_id`, `status`, `created_at DESC`) | `GET` | `/rest/v1/submissions` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Results/Review UI `DEFERRED` to P5.1 / P5.2) | Schema + RLS + indexes delivered in P1.1 |
| Insert Submission (`answers` length `60`, `student_id` `ON DELETE RESTRICT`) | `POST` | `/rest/v1/submissions` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; OMR Scan & Save `DEFERRED` to P4.3) | Schema + RLS + validator delivered in P1.1 |
| Update Submission (`set_updated_at()` trigger) | `PATCH` | `/rest/v1/submissions?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Review Queue / Clear Photos `DEFERRED` to P5.2 / P5.3) | Schema + RLS + trigger delivered in P1.1 |
| Delete Submission | `DELETE` | `/rest/v1/submissions?id=eq.<uuid>` | `IN_SCOPE_P1_1` (provisioned by P1.1 migration; Duplicate Delete UI `DEFERRED` to P5.2) | Schema + RLS delivered in P1.1 |
| Provision Private Bucket `warped-sheets` (`public=false`, `2097152`, `image/jpeg`) | `SQL` | `storage.buckets` (`warped-sheets`) | `IN_SCOPE_P1_1` | Provisioned idempotently via `ON CONFLICT (id) DO UPDATE` in P1.1 migration |
| Upload Warped Sheet JPEG (`<exam_id>/<submission_id>.jpg`) | `POST` | `/storage/v1/object/warped-sheets/<exam_id>/<submission_id>.jpg` | `IN_SCOPE_P1_1` (Storage `INSERT` RLS + MIME/size bounds; OMR Upload UI `DEFERRED` to P4.3) | `TO authenticated` Storage RLS verified in RED-2; UI disabled until P4.3 |
| Download / Sign Warped Sheet JPEG | `GET` / `POST` | `/storage/v1/object/authenticated/warped-sheets/...` & `/storage/v1/object/sign/warped-sheets/...` | `IN_SCOPE_P1_1` (Storage `SELECT` RLS; Results/Review image viewer `DEFERRED` to P5.1 / P5.2) | `TO authenticated` Storage RLS verified in RED-2; `anon` denied |
| List Warped Sheet Objects | `POST` | `/storage/v1/object/list/warped-sheets` | `IN_SCOPE_P1_1` (Storage `SELECT` RLS; Photo cleanup listing `DEFERRED` to P5.3) | `TO authenticated` Storage RLS verified in RED-2; `anon` denied (`0` objects) |
| Delete Warped Sheet Object(s) | `DELETE` | `/storage/v1/object/warped-sheets` | `IN_SCOPE_P1_1` (Storage `DELETE` RLS; Clear Photos UI & 30-day TTL `DEFERRED` to P5.3) | `TO authenticated` Storage RLS verified in RED-2; TTL Edge Function/cron deferred to P5.3 |
| Teacher Email/Password Sign-In, Session Guard & Seeded Account | `POST` / `GET` | `/auth/v1/token`, `/auth/v1/logout`, `/auth/v1/user` | `DEFERRED` (`P1.2`) | P1.1 has no Auth UI; live RED-2/RED-3 tests use an ephemeral Admin-API test user cleaned up in `afterAll` |
| 30-Day TTL Photo Purge Cron / Edge Function | `POST` | `/functions/v1/...` (or `pg_cron`) | `DEFERRED` (`P5.3`) | P1.1 provides `exams.photos_cleared_at`, `idx_submissions_warped_image_not_null`, and Storage `DELETE` RLS only |

---

## Summary

- **Total contract operations:** 23 (21 `IN_SCOPE_P1_1` Postgres/Storage operations + 2 `DEFERRED` downstream platform boundaries)
- **IN_SCOPE_P1_1 (provisioned & contract-verified in P1.1):** 21 (4 tables x 4 CRUD operations + `storage.buckets` provisioning + 4 `storage.objects` operations)
- **DEFERRED (explicitly out of scope for P1.1):** 2 major backend boundaries (`P1.2` Auth UI/session/teacher seeding; `P5.3` 30-day TTL purge job), plus UI consumers across `P2.1`, `P3.2`, `P4.3`, `P5.1–P5.3`
- **All-MISSING escalation:** **No** (P1.1 is the backend schema, RLS, and storage migration deliverable itself)

---

## TypeScript Service & Environment Contracts (`src/`)

| File | Responsibility | Key Exports |
|---|---|---|
| `.env.example` | Public client env template (zero real secrets) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, commented test-only `SUPABASE_SERVICE_ROLE_KEY` warning |
| `src/vite-env.d.ts` | Strict Vite `ImportMetaEnv` augmentation | `ImportMetaEnv.VITE_SUPABASE_URL`, `ImportMetaEnv.VITE_SUPABASE_ANON_KEY` |
| `src/services/database.types.ts` | Supabase `Database` type map + domain literals/constants | `Database`, `Json`, `ExamLayout`, `AnswerChoice`, `ExamSet`, `SubmissionStatus`, `StudentRow`/`Insert`/`Update`, `ExamRow`/`Insert`/`Update`, `AnswerKeyRow`/`Insert`/`Update`, `SubmissionRow`/`Insert`/`Update`, `WARPED_SHEETS_BUCKET`, `WARPED_SHEET_MAX_BYTES`, `WARPED_SHEET_MIME_TYPES`, `MIN_ITEM_COUNT`, `MAX_ITEM_COUNT`, `RAW_SUBMISSION_ANSWER_COUNT` |
| `src/services/supabaseClient.ts` | Fail-fast Supabase client factory & lazy singleton | `SupabaseEnv`, `TypedSupabaseClient`, `SupabaseConfigError`, `resolveSupabaseConfig`, `createSupabaseClient`, `getSupabaseClient`, `resetSupabaseClientForTests` |
| `src/services/schemaValidators.ts` | Zero-dep, prototype-safe payload & domain validators | `ValidationIssue`, `ValidationResult<T>`, `isExamLayout`, `isAnswerChoice`, `isExamSet`, `isSubmissionStatus`, `validateStudentInput`, `validateExamInput`, `validateAnswerKeyInput`, `validateSubmissionInput` |
| `src/services/postgresErrors.ts` | Explicit SQLSTATE (`23505`, `23503`, `23514`, `42501`) + PostgREST/Storage auth mapper | `DbErrorCode`, `DomainDbError`, `toDomainDbError`, `isForeignKeyDeleteRestricted` |
| `src/services/timestamps.ts` | UTC-strict `timestamptz` parse/format/compare utilities | `parseUtcTimestamp`, `isValidUtcTimestamp`, `toUtcEpochMs`, `toUtcIsoString`, `toUtcDateKey`, `compareUtcTimestamps` |

---

## SQL Migration Contract

- **File:** `supabase/migrations/20261215000001_p1_1_core_schema_rls_storage.sql`
- **Trigger function:** `public.set_updated_at()` (`LANGUAGE plpgsql`, `SET search_path = ''`, `NEW.updated_at = pg_catalog.now()`) attached `BEFORE UPDATE` on `students`, `answer_keys`, `submissions`.
- **Tables & Constraints:**
  - `public.students` (`id`, `name`, `section`, `qr_value` `UNIQUE`, `created_at`, `updated_at`) + non-blank `CHECK`s + `idx_students_section_name (section, name)`.
  - `public.exams` (`id`, `title`, `subject` `DEFAULT ''`, `layout` `DEFAULT 'zg60'` `IN ('zg60')`, `item_count` `1..60`, `photos_cleared_at`, `created_at`) + `idx_exams_created_at_desc (created_at DESC)`.
  - `public.answer_keys` (`id`, `exam_id` `ON DELETE CASCADE`, `"set"` `IN ('A','B','C','D')`, `answers` `text[]` 1-D `1..60` no `NULL` subset of `A..D`, `updated_at`) + `UNIQUE (exam_id, "set")` + `idx_answer_keys_exam_id (exam_id)`.
  - `public.submissions` (`id`, `exam_id` `ON DELETE CASCADE`, `student_id` `NULL` `ON DELETE RESTRICT`, `"set"` `NULL | A..D`, `answers` `text[]` 1-D exact length `60` no `NULL`, `per_bubble_confidence` `DEFAULT '{}'`, `score_raw` `0..60`, `score_pct` `0..100`, `status` `IN ('ok','flagged','resolved','rejected')`, `flags` `DEFAULT '{}'`, `warped_image_path` `NULL | non-blank`, `exif_captured_at`, `created_at`, `updated_at`) + 4 indexes (`idx_submissions_exam_status_created`, `idx_submissions_student_id`, `idx_submissions_exam_student`, `idx_submissions_warped_image_not_null`).
- **RLS & Privileges:** `ENABLE ROW LEVEL SECURITY` on all 4 tables; `REVOKE ALL ON TABLE ... FROM anon`; `GRANT SELECT, INSERT, UPDATE, DELETE ... TO authenticated`; explicit `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies `TO authenticated` (`USING (true)` / `WITH CHECK (true)`).
- **Storage:** `warped-sheets` bucket (`public = false`, `file_size_limit = 2097152`, `allowed_mime_types = ARRAY['image/jpeg']::text[]`) + `storage.objects` `SELECT`/`INSERT`/`UPDATE`/`DELETE` policies `TO authenticated` scoped to `bucket_id = 'warped-sheets'`, zero `anon` policies.

---

## Fail-First RED Test Contract (`src/services/*.test.ts`)

| ID | Test File | Kind | Target Verification |
|---|---|---|---|
| **RED-1** | `src/services/schemaValidators.test.ts` | Unit | Bounds (`item_count`, `answers.length`), enums (`layout`, `set`, `status`, `answers` elements), blank fields, `answers.length === exam.item_count`, prototype-key safety (`constructor`, `__proto__`, `toString`) |
| **RED-2** | `src/services/supabaseRls.integration.test.ts` | Live Integration | `anon` `SELECT`/`INSERT`/`UPDATE`/`DELETE` denied (`0` rows + `401`/`403`/`42501`) on all 4 tables; `anon` `list`/`upload`/`download`/`remove` denied on `warped-sheets`; authenticated ephemeral teacher CRUD + Storage JPEG round-trip + MIME limit + `23505`/`23514` checks + cleanup |
| **RED-3** | `src/services/supabaseStudentRestrict.integration.test.ts` | Live Integration | Hard-deleting a `Student` referenced by `submissions.student_id` fails with SQLSTATE `23503`, leaves `Student` row intact, maps to `FOREIGN_KEY_VIOLATION`, then cleans up child-before-parent + ephemeral user |
| **RED-4** | `src/services/supabaseClient.test.ts`, `src/services/postgresErrors.test.ts`, `src/services/timestamps.test.ts` | Unit | Missing/blank env fail-fast (`SupabaseConfigError`); SQLSTATE `23505`/`23503`/`23514`/`42501` + PostgREST/Storage auth mapping with zero SQL leakage; UTC `timestamptz` normalization across `+08:00`/`-05:00`/Postgres `+00` without local-timezone drift |

</Technical Schema — P1.1: Supabase Schema, RLS Policies & Storage Bucket>
