# Tsek Grade — API & Integration Discovery

> **Phase 1 Update (`P1.2`)** — Source of truth for active backend endpoints, Supabase Postgres tables/RLS, Storage bucket contracts, Supabase Auth session lifecycle, client service boundaries, and local WASM worker interfaces.
> Updated at the start of each Tier 2 phase before `@integration-contract` generates endpoint contracts.

---

## 1. Current Status (Phase 1 — `P1.1` Active + `P1.2` Target Contract)

- **Backend-as-a-Service:** Supabase Free (PostgREST Data API + Postgres 17 + RLS + Private Storage + GoTrue Email/Password Auth).
- **Client SDK & Environment Contract:**
  - Package: `@supabase/supabase-js` (`2.120.0`, explicitly user-approved in `P1.1`; zero-dependency TypeScript validators — no `zod`; native History API routing — no router package).
  - Client env vars (declared in `src/vite-env.d.ts`, templated in `.env.example`, secrets kept in gitignored `.env.local`):
    - `VITE_SUPABASE_URL`
    - `VITE_SUPABASE_ANON_KEY` (publishable/anon key only — NEVER `service_role`).
  - Active `P1.1` client service modules: `src/services/supabaseClient.ts`, `src/services/schemaValidators.ts`, `src/services/postgresErrors.ts`, `src/services/timestamps.ts`, `src/services/database.types.ts`.
- **Supabase Auth & Session Lifecycle (`P1.2` Target Contract):**
  - **Auth mode:** Single seeded teacher Email/Password account (Supabase Dashboard: **User Signups** disabled; no public signup, no OAuth, no password-reset email flow in v1).
  - **SDK Auth Operations (`@supabase/supabase-js` GoTrue client):**
    - `supabase.auth.getSession()` — initial session hydration on boot (`checking` gate before mounting protected views).
    - `supabase.auth.signInWithPassword({ email, password })` — `/login` submit and inline expired-session re-login modal submit.
    - `supabase.auth.onAuthStateChange((event, session) => ...)` — reactive session lifecycle listener (`INITIAL_SESSION`, `SIGNED_IN`, `TOKEN_REFRESHED`, `SIGNED_OUT`).
    - `supabase.auth.signOut()` (with `{ scope: 'local' }` fallback if remote call fails) — explicit workspace Sign Out (sets intentional-sign-out flag before invoking so the inline expired-session modal is NOT triggered).
  - **Paused-DB / Unreachable Detection Heuristic (Supabase Free 7-day inactivity pause):**
    - Triggers on HTTP `503` / `502` / `504`, `AuthRetryableFetchError` (status `0` or `502`/`503`/`504`), or network/fetch/Abort/timeout errors during boot hydration, login, or re-login.
    - Never triggers on auth/client errors (`400`, `401`, `422`, `429`).
    - Renders retryable banner: `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."`
  - **Mid-Session Expired JWT Recovery:**
    - Silent `TOKEN_REFRESHED` updates session in place without unmounting or interrupting work.
    - Unexpected `SIGNED_OUT` (when intentional-sign-out flag is false), failed token refresh, or reported `401` / `PGRST301..303` pauses active workspace actions and opens an inline re-login modal (`role="dialog"`, `aria-modal="true"`) over the still-mounted workspace, preserving in-memory state/queue.
- **Postgres Tables (`P1.1` ACTIVE — schema `public`, RLS enabled, `REVOKE ALL FROM anon`, `TO authenticated` policies):**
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
| **Supabase Postgres + RLS** (`students`, `exams`, `answer_keys`, `submissions`) | Phase 1 (`P1.1`) | `supabase/migrations/` + `src/services/` + Postgres RLS / `CHECK` / `FK` | `ACTIVE` | Live via PR #3 (`2b68451`). Anon role receives 0 rows and `401/403` (`42501`); explicit handling for `23505`, `23503`, `23514`, `42501`; UTC `timestamptz`. |
| **Supabase Storage (`warped-sheets`)** (private bucket, ~150–250 KB clean warped JPEGs, 30-day TTL purge) | Phase 1 (`P1.1` bucket/RLS), Phase 4 (`P4.3` upload), Phase 5 (`P5.3` TTL) | `supabase/migrations/` + `src/services/` + Storage RLS | `ACTIVE (Bucket/RLS)` | Bucket & `storage.objects` RLS live via PR #3 (`2b68451`); upload/signed-URL flows in `P4.3`; 30-day TTL in `P5.3`. |
| **Supabase Auth** (Email/Password single teacher session, JWT refresh, paused-DB detection) | Phase 1 (`P1.2`) | `src/services/` + `@supabase/supabase-js` | `IN_PROGRESS (P1.2)` | No public signup or password-reset flow in v1; single seeded teacher account; `/login`, `AuthGuard`, paused-DB banner, and inline re-login modal in `P1.2`. |
| **Client-Side Web Worker OMR Engine** (`opencv.js` WASM, `zxing-wasm`, JS HEIC decoder, `layouts/zg60.json`) | Phase 4 (`P4.1`, `P4.2`) | `src/workers/omr.worker.ts` + `src/services/scannerClient.ts` | `PENDING` | Desktop browsers only (`!isMobileDevice`); per-sheet processing with `cv.Mat.delete()` cleanup. |
| **Client-Side Web Worker PDF Compiler** (`pdf-lib` on-demand marked sheet compilation) | Phase 5 (`P5.3`) | `src/workers/pdf.worker.ts` + `src/services/` | `PENDING` | Desktop browsers only; disabled with tooltip after manual Clear Photos or 30-day TTL. |

---

## 3. Missing-API UI Policy (Gap-Handling Default)

Whenever a UI feature depends on an endpoint, table, bucket, or worker boundary that is `MISSING` or `PENDING`:

1. **Disable the control:** Render the relevant UI trigger/action in an explicit disabled state.
2. **Explain clearly:** Display a concise, user-facing hint explaining why the action is unavailable (never fail silently).
3. **Never silently mock:** Do not fabricate fake backend responses or bypass missing contracts without explicitly documenting the gap in the phase's integration contract.
