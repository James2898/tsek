# Endpoint Contracts — Student Roster Screen & CSV Import Modal (P2.2)

> All four operations target the active `public.students` Supabase PostgREST resource from `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` through `src/services/studentsService.ts`. Zero new migrations or Edge Functions are required. Full TypeScript interface, error-classification precedence, and UI reconciliation live in `tasks/pending/contract.md`.

## Load Global Student Roster — EXISTS

- **Method:** GET
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at&order=section.asc,name.asc`
- **Supabase SDK Call:** `client.from("students").select("id, name, section, qr_value, created_at, updated_at").order("section", { ascending: true }).order("name", { ascending: true })`
- **Headers:** `apikey: <VITE_SUPABASE_ANON_KEY>`, `Authorization: Bearer <teacher_jwt>`
- **Request Payload:** None (query parameters only)
- **Success Response (200):**
  ```json
  [
    {
      "id": "uuid",
      "name": "string",
      "section": "string",
      "qr_value": "string",
      "created_at": "2026-12-20T00:00:00.000Z",
      "updated_at": "2026-12-20T00:00:00.000Z"
    }
  ]
  ```
  (Ordered by `section ASC, name ASC`. Returns `[]` when no students exist.)
- **Error Response:**
  | Status | Code / Condition | Domain Code | UI Behavior |
  | --- | --- | --- | --- |
  | 401 | `PGRST301`, `PGRST302`, `PGRST303`, or HTTP `401` | `AUTH_REQUIRED` | Invoke `useAuth().reportAuthError(mergedError)` to open `SessionExpiredModal` without unmounting workspace. |
  | 403 | SQLSTATE `42501` or HTTP `403` | `RLS_DENIED` | Show inline permission error with Retry. Never call `reportAuthError()`. |
  | 502 / 503 / 504 / 0 / network | `isPausedOrUnreachableError(mergedError)` (incl. `520..530`, `540`, `TypeError`, `AbortError`, `TimeoutError`) | `PAUSED_OR_UNREACHABLE` | Render local `PausedDbBanner` (`PAUSED_DB_USER_MESSAGE`) with Retry; keep banner mounted while retry is in flight (`BUG-005`). Disable mutating CTAs while no verified roster is loaded. |
  | 500 / other | Unmapped DB error | `UNKNOWN_DB_ERROR` | Show generic inline error with Retry (no raw SQL/Postgres details). |
- **Gap Strategy:** N/A (EXISTS).

## Create Single Student (`+ Add Student`) — EXISTS

- **Method:** POST
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at`
- **Supabase SDK Call:** `client.from("students").insert(validatedInsert).select("id, name, section, qr_value, created_at, updated_at").single()`
- **Headers:** `apikey: <VITE_SUPABASE_ANON_KEY>`, `Authorization: Bearer <teacher_jwt>`, `Prefer: return=representation`, `Accept: application/vnd.pgrst.object+json`
- **Pre-Request Validation:** `validateStudentInput(input)` trims `name`, `section`, and `qr_value` and rejects missing/blank/non-string values locally (`VALIDATION_ERROR`) without sending a request.
- **Request Payload (`StudentInsert`):**
  ```json
  {
    "name": "string (trimmed, non-blank)",
    "section": "string (trimmed, non-blank)",
    "qr_value": "string (trimmed, non-blank)"
  }
  ```
- **Success Response (201):**
  ```json
  {
    "id": "uuid",
    "name": "string",
    "section": "string",
    "qr_value": "string",
    "created_at": "2026-12-20T00:00:00.000Z",
    "updated_at": "2026-12-20T00:00:00.000Z"
  }
  ```
- **Error Response:**
  | Status | Code / Condition | Domain Code | UI Behavior |
  | --- | --- | --- | --- |
  | Client-side | `validateStudentInput()` issues | `VALIDATION_ERROR` | Show inline field errors; keep form open with inputs preserved; do not call Supabase. |
  | 400 | SQLSTATE `23514` (`students_name_not_blank`, `students_section_not_blank`, `students_qr_value_not_blank`) | `CHECK_VIOLATION` | Show contextual inline validation error; preserve all form inputs. |
  | 401 | `PGRST301..303` or HTTP `401` | `AUTH_REQUIRED` | Invoke `useAuth().reportAuthError(mergedError)`; preserve form inputs underneath `SessionExpiredModal`. |
  | 403 | SQLSTATE `42501` or HTTP `403` | `RLS_DENIED` | Show inline permission error; preserve all form inputs; never call `reportAuthError()`. |
  | 409 | SQLSTATE `23505` (`uq_students_qr_value`) | `UNIQUE_VIOLATION` | Show inline duplicate QR error (`"A student with this QR value already exists."`); preserve all form inputs; do not leak raw Postgres details. |
  | 502 / 503 / 504 / 0 / network | `isPausedOrUnreachableError(mergedError)` | `PAUSED_OR_UNREACHABLE` | Render local `PausedDbBanner` with Retry; preserve all form inputs. |
  | 500 / other | Unmapped DB error | `UNKNOWN_DB_ERROR` | Show generic inline error; preserve all form inputs. |
- **Gap Strategy:** N/A (EXISTS).

## Update Existing Student by `studentId` (`CsvImportModal` `toUpdate`) — EXISTS

- **Method:** PATCH
- **Path:** `/rest/v1/students?id=eq.<studentId>&select=id,name,section,qr_value,created_at,updated_at`
- **Supabase SDK Call:** `client.from("students").update(validatedUpdate).eq("id", entry.studentId).select("id, name, section, qr_value, created_at, updated_at").single()`
- **Headers:** `apikey: <VITE_SUPABASE_ANON_KEY>`, `Authorization: Bearer <teacher_jwt>`, `Prefer: return=representation`, `Accept: application/vnd.pgrst.object+json`
- **Request Payload (`StudentUpdate`):**
  ```json
  {
    "name": "string (optional, trimmed, non-blank when present)",
    "section": "string (optional, trimmed, non-blank when present)",
    "qr_value": "string (optional, trimmed, non-blank when present)"
  }
  ```
  (Note: `computeRosterDryRunDiff` populates `{ name, section, qr_value }` with trimmed values and predicates strictly on `entry.studentId`, so untrimmed legacy DB rows still match and update cleanly.)
- **Success Response (200):**
  ```json
  {
    "id": "uuid",
    "name": "string",
    "section": "string",
    "qr_value": "string",
    "created_at": "2026-12-20T00:00:00.000Z",
    "updated_at": "2026-12-20T00:00:00.000Z"
  }
  ```
  (`updated_at` is automatically stamped by trigger `trg_students_set_updated_at`.)
- **Error Response:**
  | Status | Code / Condition | Domain Code | UI Behavior |
  | --- | --- | --- | --- |
  | Client-side | Blank `studentId` or blank field in `entry.update` | `VALIDATION_ERROR` | Record in `failed[]` with `lineNumber` & `qrValue`; continue remaining row-level entries. |
  | 400 | SQLSTATE `23514` (`students_*_not_blank`) | `CHECK_VIOLATION` | Record in `failed[]`; keep modal open on partial failure; continue remaining entries. |
  | 401 | `PGRST301..303` or HTTP `401` | `AUTH_REQUIRED` | Record failing entry, abort remaining entries (`abortedReason: "AUTH_REQUIRED"`), invoke `useAuth().reportAuthError(mergedError)`, keep modal open. |
  | 403 | SQLSTATE `42501` or HTTP `403` | `RLS_DENIED` | Record in `failed[]`; keep modal open; never call `reportAuthError()`. |
  | 406 | `PGRST116` (0 rows matched `id=eq.<studentId>`) | `NOT_FOUND` | Record in `failed[]` (`"Student record was not found. Refresh the roster and try again."`); continue remaining entries. |
  | 409 | SQLSTATE `23505` (`uq_students_qr_value`) | `UNIQUE_VIOLATION` | Record in `failed[]`; keep modal open; continue remaining entries. |
  | 502 / 503 / 504 / 0 / network | `isPausedOrUnreachableError(mergedError)` | `PAUSED_OR_UNREACHABLE` | Record failing entry, abort remaining entries (`abortedReason: "PAUSED_OR_UNREACHABLE"`), render local `PausedDbBanner` with Retry, keep modal open. |
  | 500 / other | Unmapped DB error | `UNKNOWN_DB_ERROR` | Record in `failed[]`; keep modal open; continue remaining entries. |
- **Gap Strategy:** N/A (EXISTS).

## Insert New Student (`CsvImportModal` `toInsert`) — EXISTS

- **Method:** POST
- **Path:** `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at`
- **Supabase SDK Call:** `client.from("students").insert(validatedInsert).select("id, name, section, qr_value, created_at, updated_at").single()`
- **Headers:** `apikey: <VITE_SUPABASE_ANON_KEY>`, `Authorization: Bearer <teacher_jwt>`, `Prefer: return=representation`, `Accept: application/vnd.pgrst.object+json`
- **Request Payload (`StudentInsert`):**
  ```json
  {
    "name": "string (trimmed, non-blank)",
    "section": "string (trimmed, non-blank)",
    "qr_value": "string (trimmed, non-blank)"
  }
  ```
- **Success Response (201):**
  ```json
  {
    "id": "uuid",
    "name": "string",
    "section": "string",
    "qr_value": "string",
    "created_at": "2026-12-20T00:00:00.000Z",
    "updated_at": "2026-12-20T00:00:00.000Z"
  }
  ```
- **Error Response:** Identical row-level vs aborting error rules as `PATCH /rest/v1/students` above (except `PGRST116` is unexpected on single-row insert and falls through to `UNKNOWN_DB_ERROR` if ever returned).
- **Gap Strategy:** N/A (EXISTS).
