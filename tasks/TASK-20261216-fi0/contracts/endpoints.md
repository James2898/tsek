<Endpoint Contracts — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery>

## Boot Session Hydration (`getSession`) — EXISTS

- **Method:** `GET` (local storage read) / `POST` (`refresh_token` grant if within `EXPIRY_MARGIN_MS = 90_000` ms)
- **Path:** `supabase.auth.getSession()` -> `/auth/v1/token?grant_type=refresh_token`
- **Request Payload:** `{}` (no parameters; reads browser storage key, sends `{"refresh_token": "string"}` only when near expiry)
- **Success Response (2xx):**
  ```json
  {
    "data": {
      "session": {
        "access_token": "jwt-string",
        "refresh_token": "token-string",
        "expires_in": 3600,
        "expires_at": 1765846800,
        "token_type": "bearer",
        "user": { "id": "uuid", "email": "teacher@example.test", "role": "authenticated" }
      }
    },
    "error": null
  }
  ```
  (Or `{ "data": { "session": null }, "error": null }` when unauthenticated.)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |---|---|---|
  | `400` / `401` | Stale/revoked refresh token on boot (`refresh_token_not_found`, `session_expired`) | Treat as unauthenticated; `replaceState` to `/login` without opening mid-session expiry modal. |
  | `502` / `503` / `504` / `0` | `AuthRetryableFetchError` or network/timeout failure (paused Supabase project) | Transition to `paused_db` (`pauseOrigin: "boot"`); render `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with **Retry** button; do not mount workspace. |
  | Config error | `SupabaseConfigError` (`VITE_SUPABASE_*` missing) | Render safe config error without leaking env secret values or mounting workspace. |
- **Gap Strategy:** N/A (backend SDK `EXISTS`; client wrapper `src/services/authService.ts` created in P1.2).

---

## Email/Password Sign-In (`/login` & Modal Re-Login) — EXISTS

- **Method:** `POST`
- **Path:** `supabase.auth.signInWithPassword({ email, password })` -> `/auth/v1/token?grant_type=password`
- **Request Payload:**
  ```json
  {
    "email": "teacher@example.test",
    "password": "string"
  }
  ```
  *(Client trims `email` before call; rejects empty/whitespace-only `email` or empty `password` locally before calling SDK.)*
- **Success Response (2xx):**
  ```json
  {
    "data": {
      "user": { "id": "uuid", "email": "teacher@example.test", "role": "authenticated" },
      "session": {
        "access_token": "jwt-string",
        "refresh_token": "token-string",
        "expires_in": 3600,
        "expires_at": 1765846800,
        "token_type": "bearer"
      }
    },
    "error": null
  }
  ```
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |---|---|---|
  | `400` | `invalid_credentials` / `AuthInvalidCredentialsError` | Render inline `role="alert"` error; re-enable submit; **preserve entered `email`**; stay on `/login` or keep modal open. Never show Paused-DB banner. |
  | `401` | Unauthorized / expired JWT | Render inline `role="alert"` error; preserve `email`. Never show Paused-DB banner. |
  | `422` | `validation_failed` / `email_address_invalid` | Render inline `role="alert"` validation message; preserve `email`. Never show Paused-DB banner. |
  | `429` | `over_request_rate_limit` | Render inline `role="alert"` rate-limit message; preserve `email`. Never show Paused-DB banner. |
  | `502` / `503` / `504` / `520..530` / `540` / `0` | `AuthRetryableFetchError` / sleeping project / network or timeout `TypeError` | Enter `paused_db` (`pauseOrigin: "login"` or `"reauth"`); display `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with **Retry** button; preserve `email` and mounted workspace (if modal). |
- **Gap Strategy:** N/A (backend SDK `EXISTS`; UI & `authService` built in P1.2).

---

## Reactive Auth Lifecycle & Token Refresh (`onAuthStateChange` / `refreshSession`) — EXISTS

- **Method:** Internal SDK subscription + `POST` (`/auth/v1/token?grant_type=refresh_token`)
- **Path:** `supabase.auth.onAuthStateChange(...)`, `supabase.auth.refreshSession()`
- **Request Payload:** `{}` (uses active stored `refresh_token`)
- **Success Response (2xx):** Emits `("TOKEN_REFRESHED", Session)` or `("SIGNED_IN", Session)`
- **Error Response:**
  | Status / Event | Meaning | UI Behavior |
  |---|---|---|
  | `TOKEN_REFRESHED` (`session !== null`) | Silent access token rotation succeeded | Update `session` & `user` in context silently; workspace stays mounted and uninterrupted. |
  | Unexpected `SIGNED_OUT` (`intentionalSignOutRef === false` while authenticated) or `400`/`401` failed `refreshSession()` | Mid-session JWT expiry / revoked refresh token | Set `isSessionPaused = true`; open `SessionExpiredModal` (`role="dialog"`, `aria-modal="true"`, `z-index: 60`) without unmounting workspace or losing in-memory state. |
  | `503` / `502` / `504` / `AuthRetryableFetchError` during refresh | Sleeping Supabase project mid-session | Surface `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` inside non-unmounting recovery overlay / modal; keep workspace mounted. |
- **Gap Strategy:** N/A (backend SDK `EXISTS`; lifecycle coordination built in `AuthProvider.tsx` in P1.2).

---

## Explicit Sign-Out (`signOut`) — EXISTS

- **Method:** `POST`
- **Path:** `supabase.auth.signOut()` -> `/auth/v1/logout?scope=global` (fallback: `supabase.auth.signOut({ scope: "local" })`)
- **Request Payload:** `{ "scope": "global" }` (or `{ "scope": "local" }` on fallback)
- **Success Response (2xx):** `{ "error": null }` (204 No Content from GoTrue)
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |---|---|---|
  | `401` / `403` / `404` | Session already missing/expired on server | `GoTrueClient` clears local storage; transition to `unauthenticated` and redirect to `/login` without opening expiry modal. |
  | `503` / network failure | Remote logout unreachable | Fall back to `signOut({ scope: "local" })`, clear local state, redirect cleanly to `/login` without opening expiry modal. |
- **Gap Strategy:** N/A (backend SDK `EXISTS`; intentional sign-out guard wired in `AuthProvider.tsx` in P1.2).

---

## Paused-DB Health Probe (`/auth/v1/health`) — EXISTS

- **Method:** `GET`
- **Path:** `/auth/v1/health` (header: `apikey: <VITE_SUPABASE_ANON_KEY>`)
- **Request Payload:** None (GET with `AbortSignal` 8000ms timeout)
- **Success Response (2xx):** HTTP `200` (or any non-5xx gateway response proving project is awake) -> clears `paused_db` banner.
- **Error Response:**
  | Status | Meaning | UI Behavior |
  |---|---|---|
  | `502` / `503` / `504` / `520..530` / `540` / network error | Project still paused or unreachable | Keep `PausedDbBanner` visible; re-enable **Retry** button after attempt completes. |
- **Gap Strategy:** Backend endpoint `EXISTS` on GoTrue gateway; client `probeReachability()` helper built in `src/services/authService.ts` (falling back to `getSession()` when a test injects a mock client without env config).

---

## Public Sign-Up, OAuth & Password Reset — MISSING (Intentionally Omitted in v1)

- **Method:** `POST` / `GET`
- **Path:** `/auth/v1/signup`, `/auth/v1/authorize`, `/auth/v1/recover`
- **Request Payload:** N/A
- **Success Response (2xx):** N/A
- **Error Response:** N/A
- **Gap Strategy:** Intentionally out of scope for v1 (`PROJECT_OVERVIEW.md` §2, `spec.md` AC-3 & Out of Scope). Do NOT render any signup link, OAuth button, or forgot-password flow; single teacher account is provisioned via Supabase Dashboard / Admin API (`SEED-009`).

</Endpoint Contracts — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery>
