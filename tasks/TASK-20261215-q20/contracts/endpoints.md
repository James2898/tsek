<Endpoint Contracts — P1.1: Supabase Schema, RLS Policies & Storage Bucket>

---

## 1. PostgREST & Storage Endpoint Contracts

> **Authentication Header Contract (All Active Endpoints):**
> - **Authorized Teacher Session (`P1.1` live test & `P1.2+` app):** `apikey: <VITE_SUPABASE_ANON_KEY>` + `Authorization: Bearer <authenticated_user_jwt>`
> - **Unauthenticated (`anon`) Caller:** `apikey: <VITE_SUPABASE_ANON_KEY>` + `Authorization: Bearer <VITE_SUPABASE_ANON_KEY>` (or omitted `Authorization`) -> **MUST return 0 rows and fail with HTTP `401` / `403` (SQLSTATE `42501` on tables; Storage `400`/`401`/`403`/`404`)**

---

### 1.1 `public.students` — `IN_SCOPE_P1_1`

#### Read / List Students — `IN_SCOPE_P1_1` (Roster UI `DEFERRED` to P2.1)
- **Method:** `GET`
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at&order=section.asc,name.asc`
- **Request Payload:** None (PostgREST query params)
- **Success Response (`200 OK`):**
  ```json
  [
    {
      "id": "uuid",
      "name": "string (non-blank)",
      "section": "string (non-blank)",
      "qr_value": "string (unique, non-blank)",
      "created_at": "string (UTC timestamptz ISO-8601)",
      "updated_at": "string (UTC timestamptz ISO-8601)"
    }
  ]
  ```
- **Error Response:**
  | Status | Code / Condition | UI / Caller Behavior |
  |---|---|---|
  | 401 / 403 | `42501` (`anon` privilege revoked) / `PGRST301..303` | Map to `RLS_DENIED` or `AUTH_REQUIRED`; never return fabricated rows |
  | 500 | PostgREST / upstream error | Map to `UNKNOWN_DB_ERROR` without exposing raw SQL |
- **Gap Strategy:** Backend schema, indexes, and RLS provisioned in P1.1; Student Roster UI deferred to P2.1.

#### Create / Upsert Student — `IN_SCOPE_P1_1` (CSV Import UI `DEFERRED` to P2.1)
- **Method:** `POST`
- **Path:** `/rest/v1/students` (optional `on_conflict=qr_value` with `Prefer: resolution=merge-duplicates,return=representation` for idempotent CSV upserts; standard `Prefer: return=representation` for strict insert)
- **Request Payload:**
  ```json
  {
    "name": "string (trimmed length > 0)",
    "section": "string (trimmed length > 0)",
    "qr_value": "string (trimmed length > 0)"
  }
  ```
- **Success Response (`201 Created`):** `StudentRow[]` (`[{ id, name, section, qr_value, created_at, updated_at }]`)
- **Error Response:**
  | Status | Code / Condition | UI / Caller Behavior |
  |---|---|---|
  | 400 | `23514` (`CHECK` blank `name` / `section` / `qr_value`) or client `ValidationIssue` | Map to `CHECK_VIOLATION` (`400`) |
  | 401 / 403 | `42501` (`anon` denied) / `PGRST301..303` | Map to `RLS_DENIED` / `AUTH_REQUIRED` |
  | 409 | `23505` (`uq_students_qr_value` duplicate `qr_value` on non-upsert insert) | Map to `UNIQUE_VIOLATION` (`409`) |
  | 500 | Unexpected DB error | Map to `UNKNOWN_DB_ERROR` |
- **Gap Strategy:** Provisioned and `23505` / RLS verified in P1.1; Roster CSV UI deferred to P2.1.

#### Update Student — `IN_SCOPE_P1_1` (Roster Edit UI `DEFERRED` to P2.1)
- **Method:** `PATCH`
- **Path:** `/rest/v1/students?id=eq.<uuid>`
- **Request Payload:** `{ "name"?: "string", "section"?: "string", "qr_value"?: "string" }`
- **Success Response (`200 OK` with `Prefer: return=representation`):** `StudentRow[]` with trigger-refreshed `updated_at`
- **Error Response:** `400` (`23514`), `401/403` (`42501`), `409` (`23505` duplicate `qr_value`), `500`
- **Gap Strategy:** Provisioned with `trg_students_set_updated_at` in P1.1; UI deferred to P2.1.

#### Delete Student (`ON DELETE RESTRICT`) — `IN_SCOPE_P1_1` (Roster Delete UI `DEFERRED` to P2.1)
- **Method:** `DELETE`
- **Path:** `/rest/v1/students?id=eq.<uuid>`
- **Request Payload:** None
- **Success Response (`200 OK` / `204 No Content`):** Deleted when unreferenced by `submissions.student_id`
- **Error Response:**
  | Status | Code / Condition | UI / Caller Behavior |
  |---|---|---|
  | 401 / 403 | `42501` (`anon` denied) | Map to `RLS_DENIED` |
  | 409 | `23503` (`fk_submissions_student` `ON DELETE RESTRICT` when any submission references `student.id`) | Map to `FOREIGN_KEY_VIOLATION`; preserve `Student` row intact |
  | 500 | Unexpected DB error | Map to `UNKNOWN_DB_ERROR` |
- **Gap Strategy:** `ON DELETE RESTRICT` constraint + `23503` mapper delivered in P1.1 and verified live in RED-3; Delete UI deferred to P2.1.

---

### 1.2 `public.exams` — `IN_SCOPE_P1_1`

#### Read / List Exams — `IN_SCOPE_P1_1` (Dashboard UI `DEFERRED` to P3.2)
- **Method:** `GET`
- **Path:** `/rest/v1/exams?select=id,title,subject,layout,item_count,photos_cleared_at,created_at&order=created_at.desc`
- **Request Payload:** None
- **Success Response (`200 OK`):**
  ```json
  [
    {
      "id": "uuid",
      "title": "string (non-blank)",
      "subject": "string (defaults to '')",
      "layout": "zg60",
      "item_count": "integer (1..60)",
      "photos_cleared_at": "string | null (UTC timestamptz)",
      "created_at": "string (UTC timestamptz)"
    }
  ]
  ```
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; Exams Dashboard UI deferred to P3.2.

#### Create Exam — `IN_SCOPE_P1_1` (Create Exam Modal `DEFERRED` to P3.2)
- **Method:** `POST`
- **Path:** `/rest/v1/exams`
- **Request Payload:**
  ```json
  {
    "title": "string (trimmed length > 0)",
    "subject": "string (optional, default '')",
    "layout": "zg60 (optional, default 'zg60')",
    "item_count": "integer (1..60)"
  }
  ```
- **Success Response (`201 Created`):** `ExamRow[]`
- **Error Response:** `400` (`23514` blank `title`, `layout !== 'zg60'`, or `item_count` outside `1..60`), `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned + validated in P1.1; Create Exam UI deferred to P3.2.

#### Update Exam — `IN_SCOPE_P1_1` (Edit / Clear Photos UI `DEFERRED` to P3.2 / P5.3)
- **Method:** `PATCH`
- **Path:** `/rest/v1/exams?id=eq.<uuid>`
- **Request Payload:** `{ "title"?: "string", "subject"?: "string", "item_count"?: "integer (1..60)", "photos_cleared_at"?: "string | null" }`
- **Success Response (`200 OK`):** `ExamRow[]`
- **Error Response:** `400` (`23514`), `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; UI deferred to P3.2 / P5.3.

#### Delete Exam (`ON DELETE CASCADE`) — `IN_SCOPE_P1_1` (Delete Exam UI `DEFERRED` to P3.2)
- **Method:** `DELETE`
- **Path:** `/rest/v1/exams?id=eq.<uuid>`
- **Request Payload:** None
- **Success Response (`200 OK` / `204 No Content`):** Deletes exam and cascades to `answer_keys` and `submissions` (storage object purge remains explicit before/alongside exam deletion in P5.3)
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; UI deferred to P3.2.

---

### 1.3 `public.answer_keys` — `IN_SCOPE_P1_1`

#### Read Answer Keys by Exam — `IN_SCOPE_P1_1` (Key Editor UI `DEFERRED` to P3.2)
- **Method:** `GET`
- **Path:** `/rest/v1/answer_keys?exam_id=eq.<uuid>&select=id,exam_id,set,answers,updated_at`
- **Request Payload:** None
- **Success Response (`200 OK`):**
  ```json
  [
    {
      "id": "uuid",
      "exam_id": "uuid",
      "set": "A | B | C | D",
      "answers": ["A", "B", "C", "D"],
      "updated_at": "string (UTC timestamptz)"
    }
  ]
  ```
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; Key Editor UI deferred to P3.2.

#### Create / Upsert Answer Key — `IN_SCOPE_P1_1` (Key Editor UI `DEFERRED` to P3.2)
- **Method:** `POST`
- **Path:** `/rest/v1/answer_keys` (optional `on_conflict=exam_id,set` with `Prefer: resolution=merge-duplicates,return=representation`)
- **Request Payload:**
  ```json
  {
    "exam_id": "uuid",
    "set": "A | B | C | D",
    "answers": ["A | B | C | D (length 1..60 in SQL; exact exam.item_count in TS validator)"]
  }
  ```
- **Success Response (`201 Created`):** `AnswerKeyRow[]`
- **Error Response:**
  | Status | Code / Condition | UI / Caller Behavior |
  |---|---|---|
  | 400 | `23514` (`set` outside `A..D`, empty/2D/>60 `answers`, `NULL` element, or element outside `A..D`) | Map to `CHECK_VIOLATION` |
  | 401 / 403 | `42501` (`anon` denied) | Map to `RLS_DENIED` |
  | 409 | `23505` (`uq_answer_keys_exam_set`) / `23503` (missing `exam_id`) | Map to `UNIQUE_VIOLATION` / `FOREIGN_KEY_VIOLATION` |
  | 500 | Unexpected DB error | Map to `UNKNOWN_DB_ERROR` |
- **Gap Strategy:** Provisioned + validated in P1.1; Key Editor UI deferred to P3.2.

#### Update Answer Key — `IN_SCOPE_P1_1` (Key Editor UI `DEFERRED` to P3.2)
- **Method:** `PATCH`
- **Path:** `/rest/v1/answer_keys?id=eq.<uuid>`
- **Request Payload:** `{ "answers"?: ["A | B | C | D"], "set"?: "A | B | C | D" }`
- **Success Response (`200 OK`):** `AnswerKeyRow[]` with trigger-updated `updated_at`
- **Error Response:** `400` (`23514`), `401/403` (`42501`), `409` (`23505`), `500`
- **Gap Strategy:** Provisioned in P1.1; UI deferred to P3.2.

#### Delete Answer Key — `IN_SCOPE_P1_1` (Key Editor UI `DEFERRED` to P3.2)
- **Method:** `DELETE`
- **Path:** `/rest/v1/answer_keys?id=eq.<uuid>`
- **Success Response (`200 OK` / `204 No Content`):** Deleted
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; UI deferred to P3.2.

---

### 1.4 `public.submissions` — `IN_SCOPE_P1_1`

#### Read / Filter Submissions — `IN_SCOPE_P1_1` (Results & Review Queue UI `DEFERRED` to P5.1 / P5.2)
- **Method:** `GET`
- **Path:** `/rest/v1/submissions?exam_id=eq.<uuid>&order=created_at.desc`
- **Success Response (`200 OK`):**
  ```json
  [
    {
      "id": "uuid",
      "exam_id": "uuid",
      "student_id": "uuid | null",
      "set": "A | B | C | D | null",
      "answers": ["string x60"],
      "per_bubble_confidence": {},
      "score_raw": 0,
      "score_pct": 0,
      "status": "ok | flagged | resolved | rejected",
      "flags": [],
      "warped_image_path": "string | null",
      "exif_captured_at": "string | null",
      "created_at": "string (UTC timestamptz)",
      "updated_at": "string (UTC timestamptz)"
    }
  ]
  ```
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned + indexed in P1.1; UI deferred to P5.1 / P5.2.

#### Insert Submission — `IN_SCOPE_P1_1` (OMR Upload Pipeline `DEFERRED` to P4.3)
- **Method:** `POST`
- **Path:** `/rest/v1/submissions`
- **Request Payload:**
  ```json
  {
    "exam_id": "uuid",
    "student_id": "uuid | null (optional)",
    "set": "A | B | C | D | null (optional)",
    "answers": ["string (exact length 60, no null elements)"],
    "per_bubble_confidence": "object | array (jsonb, optional, default {})",
    "score_raw": "integer 0..60 (optional, default 0)",
    "score_pct": "number 0..100 (optional, default 0)",
    "status": "ok | flagged | resolved | rejected",
    "flags": "string[] (optional, default [])",
    "warped_image_path": "string | null (optional, non-blank when non-null)",
    "exif_captured_at": "string | null (optional UTC timestamptz)"
  }
  ```
- **Success Response (`201 Created`):** `SubmissionRow[]`
- **Error Response:**
  | Status | Code / Condition | UI / Caller Behavior |
  |---|---|---|
  | 400 | `23514` (`answers` length != 60, `NULL` in `answers`, invalid `set`, invalid `status`, `score_raw` / `score_pct` out of range, blank `warped_image_path`) | Map to `CHECK_VIOLATION` |
  | 401 / 403 | `42501` (`anon` denied) | Map to `RLS_DENIED` |
  | 409 | `23503` (nonexistent `exam_id` or `student_id`) | Map to `FOREIGN_KEY_VIOLATION` |
  | 500 | Unexpected DB error | Map to `UNKNOWN_DB_ERROR` |
- **Gap Strategy:** Provisioned + validated in P1.1; OMR capture/save deferred to P4.3.

#### Update Submission — `IN_SCOPE_P1_1` (Review Queue / Clear Photos UI `DEFERRED` to P5.2 / P5.3)
- **Method:** `PATCH`
- **Path:** `/rest/v1/submissions?id=eq.<uuid>`
- **Request Payload:** Partial `SubmissionUpdate` (`student_id`, `set`, `answers`, `score_raw`, `score_pct`, `status`, `flags`, `warped_image_path`, etc.)
- **Success Response (`200 OK`):** `SubmissionRow[]` with trigger-updated `updated_at`
- **Error Response:** `400` (`23514`), `401/403` (`42501`), `409` (`23503`), `500`
- **Gap Strategy:** Provisioned in P1.1; Review/Clear Photos UI deferred to P5.2 / P5.3.

#### Delete Submission — `IN_SCOPE_P1_1` (Duplicate Delete UI `DEFERRED` to P5.2)
- **Method:** `DELETE`
- **Path:** `/rest/v1/submissions?id=eq.<uuid>`
- **Success Response (`200 OK` / `204 No Content`):** Deleted
- **Error Response:** `401/403` (`42501`), `500`
- **Gap Strategy:** Provisioned in P1.1; Duplicate Resolution UI deferred to P5.2.

---

### 1.5 Storage Bucket `warped-sheets` — `IN_SCOPE_P1_1` (Upload UI `DEFERRED` P4.3; TTL `DEFERRED` P5.3)

#### Provision Private Bucket `warped-sheets` — `IN_SCOPE_P1_1`
- **Method / Mechanism:** SQL Migration (`INSERT INTO storage.buckets ... ON CONFLICT (id) DO UPDATE`)
- **Configuration:** `id = 'warped-sheets'`, `name = 'warped-sheets'`, `public = false`, `file_size_limit = 2097152`, `allowed_mime_types = ARRAY['image/jpeg']::text[]`
- **Object Key Convention:** `<exam_id>/<submission_id>.jpg`

#### Upload Warped Sheet JPEG — `IN_SCOPE_P1_1` (Storage `INSERT` RLS; UI `DEFERRED` to P4.3)
- **Method:** `POST` (via `supabase.storage.from("warped-sheets").upload(path, body, { contentType: "image/jpeg", upsert: false })`)
- **Path:** `/storage/v1/object/warped-sheets/<exam_id>/<submission_id>.jpg`
- **Request Payload:** Binary `image/jpeg` <= `2,097,152` bytes
- **Success Response (`200 OK`):** `{ "Key": "warped-sheets/<exam_id>/<submission_id>.jpg", "Id": "uuid" }`
- **Error Response:**
  | Status | Meaning | UI / Caller Behavior |
  |---|---|---|
  | 400 / 415 | Invalid MIME type (non-`image/jpeg`) or payload > 2 MiB (`2097152` bytes) | Reject upload; map to `UNKNOWN_DB_ERROR` / validation error |
  | 401 / 403 | `anon` caller or missing Storage `INSERT` policy (`StorageApiError`) | Map to `AUTH_REQUIRED` (`401`) or `STORAGE_FORBIDDEN` (`403` / RLS `400`) |
  | 409 | Duplicate object path without `upsert: true` | Map cleanly without overwriting silently |
- **Gap Strategy:** Bucket & Storage `INSERT` RLS provisioned and verified in P1.1; client OMR upload flow deferred to P4.3.

#### Download / Signed URL Warped Sheet JPEG — `IN_SCOPE_P1_1` (Storage `SELECT` RLS; UI `DEFERRED` to P5.1 / P5.2)
- **Method:** `GET` (`/storage/v1/object/authenticated/warped-sheets/<path>`) or `POST` (`/storage/v1/object/sign/warped-sheets/<path>`)
- **Success Response (`200 OK`):** Raw JPEG `Blob` (or `{ "signedURL": "..." }`)
- **Error Response:** `400` / `401` / `403` / `404` when `anon` calls or object missing; `anon` receives 0 bytes.
- **Gap Strategy:** Storage `SELECT` RLS provisioned and verified in P1.1; viewer UI deferred to P5.1 / P5.2.

#### List Warped Sheet Objects — `IN_SCOPE_P1_1` (Storage `SELECT` RLS; Listing UI `DEFERRED` to P5.3)
- **Method:** `POST` (`/storage/v1/object/list/warped-sheets`)
- **Request Payload:** `{ "prefix": "<exam_id>", "limit": 100, "offset": 0 }`
- **Success Response (`200 OK`):** `FileObject[]` for authenticated teacher; `anon` receives empty `[]` / error and exposes 0 objects.
- **Gap Strategy:** Storage `SELECT` RLS verified in P1.1.

#### Delete Warped Sheet Object(s) — `IN_SCOPE_P1_1` (Storage `DELETE` RLS; Clear Photos UI & 30-day TTL `DEFERRED` to P5.3)
- **Method:** `DELETE` (`/storage/v1/object/warped-sheets` via `.remove([path])`)
- **Success Response (`200 OK`):** Deleted file summary for authenticated teacher; `anon` fails with `400`/`401`/`403`/`404` and deletes 0 objects.
- **Gap Strategy:** Storage `DELETE` RLS verified in P1.1; manual Clear Photos UI and 30-day TTL Edge Function/cron deferred to P5.3.

---

### 1.6 Deferred Platform Boundaries — `DEFERRED`

#### Teacher Authentication & Single-Teacher Account Seeding — `DEFERRED` (`P1.2`)
- **Endpoints:** `POST /auth/v1/token?grant_type=password`, `POST /auth/v1/logout`, `GET /auth/v1/user`
- **Gap Strategy:** No Login/Logout UI or seeded production teacher user is shipped in P1.1. Public signups remain disabled in Supabase Auth settings. P1.1 live integration tests (RED-2, RED-3) provision and delete an ephemeral test auth user via Supabase Auth Admin API (never raw `INSERT INTO auth.users` SQL).

#### 30-Day TTL Photo Purge Job — `DEFERRED` (`P5.3`)
- **Gap Strategy:** P1.1 provisions `exams.photos_cleared_at`, `idx_submissions_warped_image_not_null`, and Storage `DELETE` RLS only; automated purge cron / Edge Function is deferred to P5.3.

---

## 2. TypeScript Service & Env Contracts

### 2.1 `.env.example` & `src/vite-env.d.ts`

- **`.env.example`:**
  ```env
  # Public Supabase project configuration (safe for Vite client bundle with RLS enabled)
  VITE_SUPABASE_URL=https://your-project-ref.supabase.co
  VITE_SUPABASE_ANON_KEY=your-supabase-anon-or-publishable-key

  # Integration tests ONLY (Node/Vitest via .env.local — NEVER prefix with VITE_ and NEVER commit secrets)
  # SUPABASE_SERVICE_ROLE_KEY=
  ```
- **`src/vite-env.d.ts`:**
  ```ts
  /// <reference types="vite/client" />

  interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL: string;
    readonly VITE_SUPABASE_ANON_KEY: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
  ```

### 2.2 `src/services/database.types.ts`

Must export:
- **Domain constants & literal types:**
  - `export const WARPED_SHEETS_BUCKET = "warped-sheets" as const;`
  - `export const WARPED_SHEET_MAX_BYTES = 2_097_152 as const;`
  - `export const WARPED_SHEET_MIME_TYPES = ["image/jpeg"] as const;`
  - `export const MIN_ITEM_COUNT = 1 as const;`
  - `export const MAX_ITEM_COUNT = 60 as const;`
  - `export const RAW_SUBMISSION_ANSWER_COUNT = 60 as const;`
  - `export type ExamLayout = "zg60";`
  - `export type AnswerChoice = "A" | "B" | "C" | "D";`
  - `export type ExamSet = "A" | "B" | "C" | "D";`
  - `export type SubmissionStatus = "ok" | "flagged" | "resolved" | "rejected";`
  - `export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];`
- **`Database` interface** structured for `@supabase/supabase-js` v2 (`public.Tables` with `Row`, `Insert`, `Update`, and `Relationships` on every table, plus `Views: Record<string, never>`, `Functions: Record<string, never>`, `Enums: Record<string, never>`, `CompositeTypes: Record<string, never>` so `.from(...).insert(...)` / `.update(...)` never collapse to `never`):
  - `students`:
    - `Row`: `{ id: string; name: string; section: string; qr_value: string; created_at: string; updated_at: string }`
    - `Insert`: `{ id?: string; name: string; section: string; qr_value: string; created_at?: string; updated_at?: string }`
    - `Update`: `{ id?: string; name?: string; section?: string; qr_value?: string; created_at?: string; updated_at?: string }`
    - `Relationships`: `[]`
  - `exams`:
    - `Row`: `{ id: string; title: string; subject: string; layout: ExamLayout; item_count: number; photos_cleared_at: string | null; created_at: string }`
    - `Insert`: `{ id?: string; title: string; subject?: string; layout?: ExamLayout; item_count: number; photos_cleared_at?: string | null; created_at?: string }`
    - `Update`: `{ id?: string; title?: string; subject?: string; layout?: ExamLayout; item_count?: number; photos_cleared_at?: string | null; created_at?: string }`
    - `Relationships`: `[]`
  - `answer_keys`:
    - `Row`: `{ id: string; exam_id: string; set: ExamSet; answers: AnswerChoice[]; updated_at: string }`
    - `Insert`: `{ id?: string; exam_id: string; set: ExamSet; answers: AnswerChoice[]; updated_at?: string }`
    - `Update`: `{ id?: string; exam_id?: string; set?: ExamSet; answers?: AnswerChoice[]; updated_at?: string }`
    - `Relationships`: `[{ foreignKeyName: "fk_answer_keys_exam"; columns: ["exam_id"]; isOneToOne: false; referencedRelation: "exams"; referencedColumns: ["id"] }]`
  - `submissions`:
    - `Row`: `{ id: string; exam_id: string; student_id: string | null; set: ExamSet | null; answers: string[]; per_bubble_confidence: Json; score_raw: number; score_pct: number; status: SubmissionStatus; flags: string[]; warped_image_path: string | null; exif_captured_at: string | null; created_at: string; updated_at: string }`
    - `Insert`: `{ id?: string; exam_id: string; student_id?: string | null; set?: ExamSet | null; answers: string[]; per_bubble_confidence?: Json; score_raw?: number; score_pct?: number; status: SubmissionStatus; flags?: string[]; warped_image_path?: string | null; exif_captured_at?: string | null; created_at?: string; updated_at?: string }`
    - `Update`: `{ id?: string; exam_id?: string; student_id?: string | null; set?: ExamSet | null; answers?: string[]; per_bubble_confidence?: Json; score_raw?: number; score_pct?: number; status?: SubmissionStatus; flags?: string[]; warped_image_path?: string | null; exif_captured_at?: string | null; created_at?: string; updated_at?: string }`
    - `Relationships`: `fk_submissions_exam` -> `exams.id`, `fk_submissions_student` -> `students.id`
- **Convenience aliases:** `StudentRow`, `StudentInsert`, `StudentUpdate`, `ExamRow`, `ExamInsert`, `ExamUpdate`, `AnswerKeyRow`, `AnswerKeyInsert`, `AnswerKeyUpdate`, `SubmissionRow`, `SubmissionInsert`, `SubmissionUpdate`.

### 2.3 `src/services/supabaseClient.ts`

Must export:
- `export interface SupabaseEnv { readonly VITE_SUPABASE_URL?: string; readonly VITE_SUPABASE_ANON_KEY?: string; }`
- `export type TypedSupabaseClient = SupabaseClient<Database>;`
- `export class SupabaseConfigError extends Error { readonly missingVars: readonly string[]; ... }`
- `export function resolveSupabaseConfig(env?: SupabaseEnv): { readonly url: string; readonly anonKey: string }`:
  - Reads `env` when supplied, otherwise `import.meta.env`.
  - Uses `Object.hasOwn(...)` when reading from injected `env`.
  - Collects any missing or whitespace-blank var names (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) and throws `SupabaseConfigError` naming the missing var(s) without printing any key value.
  - Validates `new URL(url)` has protocol `http:` or `https:`; throws `SupabaseConfigError` on malformed URL.
- `export function createSupabaseClient(env?: SupabaseEnv, options?: SupabaseClientOptions<"public">): TypedSupabaseClient`:
  - Calls `resolveSupabaseConfig(env)` and returns `createClient<Database>(url, anonKey, options)`.
- `export function getSupabaseClient(): TypedSupabaseClient`:
  - Lazy singleton initialized on first call (`createSupabaseClient()`), preventing module-import crashes during unit tests while failing fast on invocation if env is unconfigured.
- `export function resetSupabaseClientForTests(): void`:
  - Resets cached singleton for clean Vitest `afterEach` isolation.

### 2.4 `src/services/schemaValidators.ts`

Zero runtime dependencies; all enum/lookup checks use `ReadonlySet` / `Map` / `Object.create(null)` + `Object.hasOwn()` (never `key in obj` or `obj[untrustedKey]`).

Must export:
- Types:
  ```ts
  export type ValidationIssueCode =
    | "REQUIRED"
    | "BLANK"
    | "INVALID_TYPE"
    | "INVALID_FORMAT"
    | "OUT_OF_RANGE"
    | "INVALID_ENUM"
    | "LENGTH_MISMATCH";

  export interface ValidationIssue {
    readonly field: string;
    readonly code: ValidationIssueCode;
    readonly message: string;
  }

  export type ValidationResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly issues: readonly ValidationIssue[] };
  ```
- Prototype-safe type guards (`Set.has`):
  - `isExamLayout(value: unknown): value is ExamLayout` (`"zg60"`)
  - `isAnswerChoice(value: unknown): value is AnswerChoice` (`"A" | "B" | "C" | "D"`)
  - `isExamSet(value: unknown): value is ExamSet` (`"A" | "B" | "C" | "D"`)
  - `isSubmissionStatus(value: unknown): value is SubmissionStatus` (`"ok" | "flagged" | "resolved" | "rejected"`)
- Entity validators (reading props strictly via `Object.hasOwn(record, key)`):
  - `validateStudentInput(input: unknown): ValidationResult<StudentInsert>`:
    - Requires plain object; `name`, `section`, `qr_value` must be non-blank strings (trimmed on success); optional `id` must match UUID hex format; optional `created_at` / `updated_at` must pass `isValidUtcTimestamp`.
  - `validateExamInput(input: unknown): ValidationResult<ExamInsert>`:
    - Requires plain object; `title` must be non-blank string (trimmed); `subject` defaults to `""` when `undefined` and accepts `""` when string; `layout` defaults to `"zg60"` when `undefined` and must satisfy `isExamLayout`; `item_count` required integer in `1..60` (rejects `0`, `61`, `-1`, `10.5`, `NaN`, `Infinity`); optional `photos_cleared_at` nullable or valid UTC timestamp.
  - `validateAnswerKeyInput(input: unknown, options?: { readonly expectedItemCount?: number }): ValidationResult<AnswerKeyInsert>`:
    - Requires plain object; `exam_id` valid UUID string; `set` satisfies `isExamSet` (rejects `"E"`, `""`, `"constructor"`, `"__proto__"`, `"toString"`); `answers` array of length `1..60` with every element satisfying `isAnswerChoice`; when `options?.expectedItemCount !== undefined`, validates integer `1..60` and enforces `answers.length === options.expectedItemCount` (`LENGTH_MISMATCH`).
  - `validateSubmissionInput(input: unknown): ValidationResult<SubmissionInsert>`:
    - Requires plain object; `exam_id` valid UUID string; `student_id` optional/nullable valid UUID; `set` optional/nullable satisfying `isExamSet`; `answers` array of exact length `60` where every element is `typeof === "string"` (allows `""` and multi-fill raw strings); `per_bubble_confidence` optional valid JSON value (defaults `{}`); `score_raw` optional integer `0..60` (defaults `0`); `score_pct` optional finite number `0..100` (defaults `0`); `status` required satisfying `isSubmissionStatus`; `flags` optional `string[]` (defaults `[]`); `warped_image_path` optional/nullable (when string, trimmed length `> 0`); `exif_captured_at` optional/nullable valid UTC timestamp.

### 2.5 `src/services/postgresErrors.ts`

Zero raw SQL leakage; prototype-safe `Map` / `Set` / `Object.hasOwn()` lookup.

Must export:
- ```ts
  export type DbErrorCode =
    | "UNIQUE_VIOLATION"
    | "FOREIGN_KEY_VIOLATION"
    | "CHECK_VIOLATION"
    | "RLS_DENIED"
    | "AUTH_REQUIRED"
    | "STORAGE_FORBIDDEN"
    | "UNKNOWN_DB_ERROR";

  export interface DomainDbError {
    readonly code: DbErrorCode;
    readonly sqlState: string | null;
    readonly httpStatus: number | null;
    readonly userMessage: string;
    readonly retryable: boolean;
    readonly constraint: string | null;
  }
  ```
- Exact mappings inside `toDomainDbError(error: unknown): DomainDbError`:
  - SQLSTATE `Map`:
    - `"23505"` -> `{ code: "UNIQUE_VIOLATION", sqlState: "23505", httpStatus: 409, retryable: false, ... }`
    - `"23503"` -> `{ code: "FOREIGN_KEY_VIOLATION", sqlState: "23503", httpStatus: 409, retryable: false, ... }`
    - `"23514"` -> `{ code: "CHECK_VIOLATION", sqlState: "23514", httpStatus: 400, retryable: false, ... }`
    - `"42501"` -> `{ code: "RLS_DENIED", sqlState: "42501", httpStatus: 403, retryable: false, ... }`
  - PostgREST JWT/auth error codes (`Set(["PGRST301", "PGRST302", "PGRST303"])`) -> `{ code: "AUTH_REQUIRED", sqlState: null, httpStatus: 401, retryable: false, ... }`
  - Storage errors (`name === "StorageApiError"` or Storage HTTP status on error object):
    - `status` / `statusCode` `401` (or invalid JWT message) -> `AUTH_REQUIRED` (`401`)
    - `status` / `statusCode` `403`, or `400` when Storage message matches RLS/security policy denial -> `STORAGE_FORBIDDEN` (`403`)
  - Generic HTTP `401` / `403` fallback (e.g. PostgREST error carrying `status: 401` without SQLSTATE) -> `AUTH_REQUIRED` (`401`) / `RLS_DENIED` (`403`)
  - Prototype keys (`code: "constructor"`, `code: "__proto__"`, `code: "toString"`) or unrecognized errors -> `UNKNOWN_DB_ERROR` with sanitized static `userMessage` (never echoes `error.message` / `error.details` / `error.hint` raw SQL text).
  - `constraint`: extracted only when matching a known safe identifier regex (`^[a-z0-9_]+$`) from a whitelisted known constraint name or `null` otherwise — never raw SQL fragments.
- Convenience guard: `export function isForeignKeyDeleteRestricted(error: unknown): boolean` (`toDomainDbError(error).code === "FOREIGN_KEY_VIOLATION"`).

### 2.6 `src/services/timestamps.ts`

Strictly UTC-based parsing, formatting, and comparison; never relies on local timezone getters or naive local `Date` parsing.

Must export:
- `parseUtcTimestamp(input: string): Date`:
  - Trims input; rejects empty/non-ISO strings and **rejects timezone-naive strings lacking `Z`/`z` or explicit `±HH`, `±HHMM`, or `±HH:MM` offset** (throws `RangeError`).
  - Normalizes Postgres space separator (`YYYY-MM-DD HH:MM:SS...`) to `T`, normalizes 2-digit offsets (`+00` -> `+00:00`) and 4-digit offsets (`+0800` -> `+08:00`), truncates sub-millisecond fractional digits (>3 digits from Postgres microsecond precision) cleanly so JS `Date.parse` stays deterministic, validates calendar fields (preventing month/day rollover such as `2026-02-30`), and returns UTC `Date`.
- `isValidUtcTimestamp(input: unknown): input is string`:
  - Returns `true` iff `typeof input === "string"` and `parseUtcTimestamp(input)` succeeds without throwing.
- `toUtcEpochMs(input: string | Date): number`:
  - Validates `Date` (`!Number.isNaN(d.getTime())`) or parses `string` via `parseUtcTimestamp`, returning UTC epoch milliseconds.
- `toUtcIsoString(input: string | Date): string`:
  - Returns canonical UTC ISO-8601 string (`YYYY-MM-DDTHH:mm:ss.sssZ`).
- `toUtcDateKey(input: string | Date): string`:
  - Returns `"YYYY-MM-DD"` formatted strictly via `getUTCFullYear()`, `getUTCMonth() + 1`, `getUTCDate()`.
- `compareUtcTimestamps(a: string | Date, b: string | Date): -1 | 0 | 1`:
  - Compares `toUtcEpochMs(a)` and `toUtcEpochMs(b)`.

---

## 3. SQL Migration Contract (`supabase/migrations/20261215000001_p1_1_core_schema_rls_storage.sql`)

```sql
-- P1.1: Core schema, domain CHECK/UNIQUE/FK constraints, indexes,
-- updated_at trigger, strict authenticated-only RLS, and private warped-sheets bucket.

-- 1. Trigger helper (immutable search_path for Supabase security advisor compliance)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

-- 2. public.students
CREATE TABLE public.students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  section text NOT NULL,
  qr_value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT students_name_not_blank CHECK (char_length(btrim(name)) > 0),
  CONSTRAINT students_section_not_blank CHECK (char_length(btrim(section)) > 0),
  CONSTRAINT students_qr_value_not_blank CHECK (char_length(btrim(qr_value)) > 0),
  CONSTRAINT uq_students_qr_value UNIQUE (qr_value)
);

CREATE INDEX idx_students_section_name
  ON public.students (section, name);

CREATE TRIGGER trg_students_set_updated_at
  BEFORE UPDATE ON public.students
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3. public.exams
CREATE TABLE public.exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  subject text NOT NULL DEFAULT '',
  layout text NOT NULL DEFAULT 'zg60',
  item_count smallint NOT NULL,
  photos_cleared_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT exams_title_not_blank CHECK (char_length(btrim(title)) > 0),
  CONSTRAINT exams_layout_valid CHECK (layout IN ('zg60')),
  CONSTRAINT exams_item_count_range CHECK (item_count BETWEEN 1 AND 60)
);

CREATE INDEX idx_exams_created_at_desc
  ON public.exams (created_at DESC);

-- 4. public.answer_keys
CREATE TABLE public.answer_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL,
  "set" text NOT NULL,
  answers text[] NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_answer_keys_exam
    FOREIGN KEY (exam_id) REFERENCES public.exams (id) ON DELETE CASCADE,
  CONSTRAINT uq_answer_keys_exam_set UNIQUE (exam_id, "set"),
  CONSTRAINT answer_keys_set_valid CHECK ("set" IN ('A', 'B', 'C', 'D')),
  CONSTRAINT answer_keys_answers_valid CHECK (
    COALESCE(array_ndims(answers), 0) = 1
    AND COALESCE(array_length(answers, 1), 0) BETWEEN 1 AND 60
    AND array_position(answers, NULL) IS NULL
    AND answers <@ ARRAY['A', 'B', 'C', 'D']::text[]
  )
);

CREATE INDEX idx_answer_keys_exam_id
  ON public.answer_keys (exam_id);

CREATE TRIGGER trg_answer_keys_set_updated_at
  BEFORE UPDATE ON public.answer_keys
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 5. public.submissions
CREATE TABLE public.submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id uuid NOT NULL,
  student_id uuid NULL,
  "set" text NULL,
  answers text[] NOT NULL,
  per_bubble_confidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_raw smallint NOT NULL DEFAULT 0,
  score_pct numeric(5, 2) NOT NULL DEFAULT 0,
  status text NOT NULL,
  flags text[] NOT NULL DEFAULT '{}'::text[],
  warped_image_path text NULL,
  exif_captured_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_submissions_exam
    FOREIGN KEY (exam_id) REFERENCES public.exams (id) ON DELETE CASCADE,
  CONSTRAINT fk_submissions_student
    FOREIGN KEY (student_id) REFERENCES public.students (id) ON DELETE RESTRICT,
  CONSTRAINT submissions_set_valid CHECK ("set" IS NULL OR "set" IN ('A', 'B', 'C', 'D')),
  CONSTRAINT submissions_answers_len_60 CHECK (
    COALESCE(array_ndims(answers), 0) = 1
    AND COALESCE(array_length(answers, 1), 0) = 60
    AND array_position(answers, NULL) IS NULL
  ),
  CONSTRAINT submissions_score_raw_range CHECK (score_raw BETWEEN 0 AND 60),
  CONSTRAINT submissions_score_pct_range CHECK (score_pct BETWEEN 0 AND 100),
  CONSTRAINT submissions_status_valid CHECK (status IN ('ok', 'flagged', 'resolved', 'rejected')),
  CONSTRAINT submissions_warped_image_path_not_blank CHECK (
    warped_image_path IS NULL OR char_length(btrim(warped_image_path)) > 0
  )
);

CREATE INDEX idx_submissions_exam_status_created
  ON public.submissions (exam_id, status, created_at DESC);

CREATE INDEX idx_submissions_student_id
  ON public.submissions (student_id);

CREATE INDEX idx_submissions_exam_student
  ON public.submissions (exam_id, student_id);

CREATE INDEX idx_submissions_warped_image_not_null
  ON public.submissions (exam_id)
  WHERE warped_image_path IS NOT NULL;

CREATE TRIGGER trg_submissions_set_updated_at
  BEFORE UPDATE ON public.submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 6. Table Row-Level Security & Privileges (Single-Teacher Model; Zero anon Access)
ALTER TABLE public.students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.answer_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.submissions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.students,
  public.exams,
  public.answer_keys,
  public.submissions
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.students,
  public.exams,
  public.answer_keys,
  public.submissions
TO authenticated;

CREATE POLICY "students_authenticated_select"
  ON public.students FOR SELECT TO authenticated USING (true);
CREATE POLICY "students_authenticated_insert"
  ON public.students FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "students_authenticated_update"
  ON public.students FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "students_authenticated_delete"
  ON public.students FOR DELETE TO authenticated USING (true);

CREATE POLICY "exams_authenticated_select"
  ON public.exams FOR SELECT TO authenticated USING (true);
CREATE POLICY "exams_authenticated_insert"
  ON public.exams FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "exams_authenticated_update"
  ON public.exams FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "exams_authenticated_delete"
  ON public.exams FOR DELETE TO authenticated USING (true);

CREATE POLICY "answer_keys_authenticated_select"
  ON public.answer_keys FOR SELECT TO authenticated USING (true);
CREATE POLICY "answer_keys_authenticated_insert"
  ON public.answer_keys FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "answer_keys_authenticated_update"
  ON public.answer_keys FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "answer_keys_authenticated_delete"
  ON public.answer_keys FOR DELETE TO authenticated USING (true);

CREATE POLICY "submissions_authenticated_select"
  ON public.submissions FOR SELECT TO authenticated USING (true);
CREATE POLICY "submissions_authenticated_insert"
  ON public.submissions FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "submissions_authenticated_update"
  ON public.submissions FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "submissions_authenticated_delete"
  ON public.submissions FOR DELETE TO authenticated USING (true);

-- 7. Private Storage Bucket & storage.objects RLS (warped-sheets)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'warped-sheets',
  'warped-sheets',
  false,
  2097152,
  ARRAY['image/jpeg']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "warped_sheets_authenticated_select" ON storage.objects;
DROP POLICY IF EXISTS "warped_sheets_authenticated_insert" ON storage.objects;
DROP POLICY IF EXISTS "warped_sheets_authenticated_update" ON storage.objects;
DROP POLICY IF EXISTS "warped_sheets_authenticated_delete" ON storage.objects;

CREATE POLICY "warped_sheets_authenticated_select"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'warped-sheets')
  WITH CHECK (bucket_id = 'warped-sheets');

CREATE POLICY "warped_sheets_authenticated_delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'warped-sheets');
```

> **SQL Constraint Note:** Wrapping `array_ndims(answers)` and `array_length(answers, 1)` in `COALESCE(..., 0)` is mandatory in Postgres `CHECK` constraints because SQL evaluates `CHECK` constraints to passing whenever an expression yields `NULL` (as `array_ndims('{}'::text[])` does for empty arrays). Without `COALESCE`, an empty `'{}'` array would silently bypass `CHECK`.

---

## 4. Fail-First RED Test Contract (`src/services/*.test.ts`)

> All Vitest files live inside `src/services/` (covered by `tsconfig.app.json` and `eslint.config.js`), import `{ describe, it, expect, expectTypeOf, vi, beforeEach, afterEach, beforeAll, afterAll }` explicitly from `"vitest"` (`globals: false`), and contain only fictional placeholder names and dummy QR strings (`SEED-012`).

### 4.1 `RED-1` — `src/services/schemaValidators.test.ts` (Unit)
- **Exam validation:**
  - Rejects `item_count`: `0`, `61`, `-1`, `10.5`, `NaN`.
  - Rejects blank `title`: `""`, `"   "`.
  - Rejects invalid `layout`: `"zg100"`, `""`, `"constructor"`, `"__proto__"`.
  - Accepts `title: "Midterm Q1"`, `item_count: 60`, omitted `subject` (normalized `""`), explicit `subject: ""`, omitted `layout` (normalized `"zg60"`).
- **AnswerKey validation:**
  - Rejects `set` outside `'A'..'D'`: `"E"`, `""`, `"a"`, `"constructor"`, `"__proto__"`, `"toString"`.
  - Rejects `answers` with `"E"`, `""`, `null`, `"constructor"`, `[]`, or length `61`.
  - Rejects `answers.length !== expectedItemCount` with `code: "LENGTH_MISMATCH"`.
  - Accepts valid `set` + `answers` of length `expectedItemCount`.
- **Submission validation:**
  - Rejects invalid non-null `set` (`"E"`, `"constructor"`).
  - Rejects invalid `status` (`"pending"`, `""`, `"__proto__"`, `"toString"`).
  - Rejects `answers.length !== 60` (`0`, `59`, `61`) or non-string elements (`null`).
  - Rejects `score_raw` outside `0..60`, `score_pct` outside `0..100`, blank non-null `warped_image_path`.
  - Accepts 60 raw strings (including `""` and `"AB"`), nullable `student_id`, nullable `set`, valid `status`.
- **Student validation:**
  - Rejects blank `name`, `section`, or `qr_value` (`""`, `"   "`).
  - Accepts valid trimmed strings.
- **Type checks (`expectTypeOf`):** Verifies `StudentRow`, `ExamRow`, `AnswerKeyRow`, `SubmissionRow` align with `Database["public"]["Tables"]`.

### 4.2 `RED-2` — `src/services/supabaseRls.integration.test.ts` (Live Cloud Integration)
- **Test Harness & Env Resolution:**
  - Reads `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (via Vite/local env) plus `SUPABASE_SERVICE_ROLE_KEY` (Node `process.env` / `.env.local` parser inside test helper — **never** `VITE_` prefixed and **never** leaked into `src/services/supabaseClient.ts`). Fails explicitly if required live env vars are missing so unconfigured runs cannot report false passes.
  - Uses isolated clients (`auth: { persistSession: false, autoRefreshToken: false }`):
    - `anonClient = createSupabaseClient(env, { auth: { persistSession: false, autoRefreshToken: false } })`
    - `adminClient` (service role, test-harness only) to create/delete an ephemeral test teacher via `adminClient.auth.admin.createUser` / `deleteUser` (never raw SQL `auth.users` insert) and seed/cleanup fixtures deterministically.
    - `teacherClient` signed in via `signInWithPassword` as the ephemeral test user.
- **Assertions:**
  - **Tables `anon` denial (`students`, `exams`, `answer_keys`, `submissions`):**
    - Even with seeded rows present (inserted via `teacherClient`), `anonClient.from(table).select("*")` returns `data: null`, `error !== null` (HTTP `401`/`403`), and `toDomainDbError(error).code === "RLS_DENIED"` (`sqlState: "42501"` or HTTP `401`/`403`).
    - `anonClient` `insert`, `update`, and `delete` on each of the 4 tables all return `error !== null` and mutate 0 rows.
  - **Storage `anon` denial (`warped-sheets`):**
    - With an uploaded JPEG present, `anonClient.storage.from("warped-sheets").list()`, `.upload(...)`, `.download(path)`, and `.remove([path])` all fail (`error !== null`, HTTP `400`/`401`/`403`/`404`) and expose 0 objects/bytes.
  - **Authenticated teacher round-trip & DB constraints:**
    - `teacherClient` creates/reads/updates `exam`, `answer_key`, `student`, `submission`; verifies `updated_at` changes on `UPDATE`.
    - Duplicate `students.qr_value` insert fails with `toDomainDbError(err).code === "UNIQUE_VIOLATION"` (`23505`).
    - Out-of-range `exams.item_count = 61` or `submissions.answers` length `59` fails with `toDomainDbError(err).code === "CHECK_VIOLATION"` (`23514`).
    - `teacherClient.storage.from("warped-sheets").upload("<exam_id>/<submission_id>.jpg", jpegBytes, { contentType: "image/jpeg" })` succeeds -> `.download(...)` matches uploaded bytes -> `.remove([...])` deletes object; non-JPEG (`image/png`) upload fails.
    - Deleting `exam` cascades to child `answer_keys` and `submissions`.
  - **`afterAll` Cleanup:** Removes storage objects, submissions, answer keys, exams, students (child-before-parent), and deletes the ephemeral auth user via `adminClient.auth.admin.deleteUser(...)`.

### 4.3 `RED-3` — `src/services/supabaseStudentRestrict.integration.test.ts` (Live Cloud Integration)
- **Assertions:**
  - Authenticated session (`teacherClient`) inserts a fictional `Student`, an `Exam`, and a `Submission` referencing `student_id`.
  - Executes `teacherClient.from("students").delete().eq("id", student.id)`.
  - Asserts `error !== null`, `isForeignKeyDeleteRestricted(error) === true`, and `toDomainDbError(error)` returns `{ code: "FOREIGN_KEY_VIOLATION", sqlState: "23503", httpStatus: 409, ... }`.
  - Queries `teacherClient.from("students").select("id").eq("id", student.id).single()` and verifies the `Student` row remains intact.
  - `afterAll` Cleanup: deletes `submission` -> `exam` -> `student` -> ephemeral auth user.

### 4.4 `RED-4` — `src/services/supabaseClient.test.ts`, `postgresErrors.test.ts`, `timestamps.test.ts` (Unit)
- **`src/services/supabaseClient.test.ts`:**
  - `resolveSupabaseConfig({})`, blank `"   "`, missing `VITE_SUPABASE_ANON_KEY`, or invalid URL `"not-a-url"` throw `SupabaseConfigError` naming missing/invalid var(s) without echoing secret values.
  - Valid `SupabaseEnv` returns `{ url, anonKey }` and `createSupabaseClient` instantiates a typed `SupabaseClient<Database>`.
- **`src/services/postgresErrors.test.ts`:**
  - Maps `'23505'`, `'23503'`, `'23514'`, `'42501'` explicitly to `UNIQUE_VIOLATION`, `FOREIGN_KEY_VIOLATION`, `CHECK_VIOLATION`, `RLS_DENIED`.
  - Maps PostgREST `PGRST301`/`PGRST302`/`PGRST303` and Storage `401`/`403` (including Storage RLS `400` policy errors) to `AUTH_REQUIRED` / `STORAGE_FORBIDDEN`.
  - Safely maps `"constructor"`, `"__proto__"`, `"toString"` codes to `UNKNOWN_DB_ERROR` and verifies `userMessage` never contains raw SQL tokens (`"SELECT"`, `"INSERT"`, `"violates check constraint"`).
- **`src/services/timestamps.test.ts`:**
  - `toUtcDateKey("2026-12-16T00:30:00+08:00") === "2026-12-15"`
  - `toUtcDateKey("2026-12-15T23:30:00-05:00") === "2026-12-16"`
  - `toUtcIsoString("2026-12-15 16:30:00+00") === "2026-12-15T16:30:00.000Z"`
  - `compareUtcTimestamps("2026-12-16T00:30:00+08:00", "2026-12-15T16:30:00Z") === 0`
  - Rejects naive timezone-less strings (`"2026-12-15T16:30:00"`, `"2026-12-15"`) and invalid calendar dates (`"2026-02-30T00:00:00Z"`) with `RangeError`.

</Endpoint Contracts — P1.1: Supabase Schema, RLS Policies & Storage Bucket>
