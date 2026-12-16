# Tsek Grade — API & Integration Discovery

> **Phase 1 Update (`P1.1`)** — Source of truth for active backend endpoints, Supabase Postgres tables/RLS, Storage bucket contracts, client service boundaries, and local WASM worker interfaces.
> Updated at the start of each Tier 2 phase before `@integration-contract` generates endpoint contracts.

---

## 1. Current Status (Phase 1 — `P1.1` Target Contract)

- **Backend-as-a-Service:** Supabase Free (PostgREST Data API + Postgres 17 + RLS + Private Storage).
- **Client SDK & Environment Contract:**
  - Package: `@supabase/supabase-js` (explicitly user-approved for `P1.1`; zero-dependency TypeScript validators — no `zod`).
  - Client env vars (declared in `src/vite-env.d.ts`, templated in `.env.example`, secrets kept in gitignored `.env.local`):
    - `VITE_SUPABASE_URL`
    - `VITE_SUPABASE_ANON_KEY` (publishable/anon key only — NEVER `service_role`).
  - Client service boundary: `src/services/` (`supabaseClient.ts`, `schemaValidators.ts`, `postgresErrors.ts`, `timestamps.ts`, `database.types.ts` — exact module layout locked in `@integration-contract` & `tasks/TASK-*.md`).
- **Postgres Tables (schema `public`, RLS enabled, `REVOKE ALL FROM anon`, `TO authenticated` policies):**
  - `public.students` (`id`, `name`, `section`, `qr_value UNIQUE`, `created_at`, `updated_at`) — `BEFORE UPDATE` `set_updated_at()` trigger; index `idx_students_section_name (section, name)`.
  - `public.exams` (`id`, `title`, `subject`, `layout = 'zg60'`, `item_count 1..60`, `photos_cleared_at`, `created_at`) — index `idx_exams_created_at_desc (created_at DESC)`.
  - `public.answer_keys` (`id`, `exam_id FK -> exams ON DELETE CASCADE`, `"set" IN ('A','B','C','D')`, `answers text[]` 1-D length `1..60` subset of `A..D`, `updated_at`) — `UNIQUE (exam_id, "set")`; index `idx_answer_keys_exam_id (exam_id)`.
  - `public.submissions` (`id`, `exam_id FK -> exams ON DELETE CASCADE`, `student_id FK -> students ON DELETE RESTRICT`, `"set" NULL | A..D`, `answers text[]` 1-D length `60`, `per_bubble_confidence jsonb`, `score_raw 0..60`, `score_pct 0..100`, `status IN ('ok','flagged','resolved','rejected')`, `flags text[]`, `warped_image_path`, `exif_captured_at`, `created_at`, `updated_at`) — non-unique `idx_submissions_exam_student` (allows duplicate scans until teacher resolves), `idx_submissions_student_id`, `idx_submissions_exam_status_created`, partial `idx_submissions_warped_image_not_null`.
- **Storage Bucket (`warped-sheets`):**
  - Private bucket (`public = false`, `file_size_limit = 2097152`, `allowed_mime_types = ['image/jpeg']`).
  - Object path convention: `<exam_id>/<submission_id>.jpg`.
  - `storage.objects` RLS: `SELECT`, `INSERT`, `UPDATE`, `DELETE` `TO authenticated` scoped to `bucket_id = 'warped-sheets'`; zero `anon` policies.
- **Error-Code & Timestamp Contract:**
  - Explicit Postgres SQLSTATE mapping (prototype-safe `Map` / `Object.create(null)` + `Object.hasOwn()`):
    - `23505` → `UNIQUE_VIOLATION` (e.g., duplicate `students.qr_value` or `(exam_id, set)` in `answer_keys`)
    - `23503` → `FOREIGN_KEY_VIOLATION` (e.g., hard-deleting a `Student` referenced by `submissions.student_id` via `ON DELETE RESTRICT`, or nonexistent `exam_id`)
    - `23514` → `CHECK_VIOLATION` (e.g., `item_count` outside `1..60`, `set` outside `A..D`, invalid `status` or `layout`)
    - `42501` → `RLS_DENIED` (unauthenticated/unauthorized `anon` access)
  - UTC `timestamptz` contract: all timestamps (`created_at`, `updated_at`, `photos_cleared_at`, `exif_captured_at`) parsed, formatted, and compared strictly in UTC (never local timezone shifts).

---

## 2. Planned Phase 1–5 Integration Boundaries

Derived from [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md) §6–§7 and [docs/implementation-plan.md](./implementation-plan.md):

| Boundary | Planned Phase | Target Layer / Technology | Status | Notes |
|---|---|---|---|---|
| **Supabase Postgres + RLS** (`students`, `exams`, `answer_keys`, `submissions`) | Phase 1 (`P1.1`) | `supabase/migrations/` + `src/services/` + Postgres RLS / `CHECK` / `FK` | `IN_PROGRESS (P1.1)` | Anon role receives 0 rows and `401/403` (`42501`); explicit handling for `23505`, `23503`, `23514`, `42501`; UTC `timestamptz`. |
| **Supabase Storage (`warped-sheets`)** (private bucket, ~150–250 KB clean warped JPEGs, 30-day TTL purge) | Phase 1 (`P1.1` bucket/RLS), Phase 4 (`P4.3` upload), Phase 5 (`P5.3` TTL) | `supabase/migrations/` + `src/services/` + Storage RLS | `IN_PROGRESS (P1.1)` | Bucket & `storage.objects` RLS delivered in `P1.1`; upload/signed-URL flows in `P4.3`; 30-day TTL in `P5.3`. |
| **Supabase Auth** (Email/Password single teacher session, JWT refresh, paused-DB detection) | Phase 1 (`P1.2`) | `src/services/` + `@supabase/supabase-js` | `PENDING (P1.2)` | No public signup in v1; single seeded teacher account; login UI & session modal in `P1.2`. |
| **Client-Side Web Worker OMR Engine** (`opencv.js` WASM, `zxing-wasm`, JS HEIC decoder, `layouts/zg60.json`) | Phase 4 (`P4.1`, `P4.2`) | `src/workers/omr.worker.ts` + `src/services/scannerClient.ts` | `PENDING` | Desktop browsers only (`!isMobileDevice`); per-sheet processing with `cv.Mat.delete()` cleanup. |
| **Client-Side Web Worker PDF Compiler** (`pdf-lib` on-demand marked sheet compilation) | Phase 5 (`P5.3`) | `src/workers/pdf.worker.ts` + `src/services/` | `PENDING` | Desktop browsers only; disabled with tooltip after manual Clear Photos or 30-day TTL. |

---

## 3. Missing-API UI Policy (Gap-Handling Default)

Whenever a UI feature depends on an endpoint, table, bucket, or worker boundary that is `MISSING` or `PENDING`:

1. **Disable the control:** Render the relevant UI trigger/action in an explicit disabled state.
2. **Explain clearly:** Display a concise, user-facing hint explaining why the action is unavailable (never fail silently).
3. **Never silently mock:** Do not fabricate fake backend responses or bypass missing contracts without explicitly documenting the gap in the phase's integration contract.
