# Integration Contract — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery

> **Task ID:** `pending` (branch: `feature/p1-2-auth-login-session`)
> **Tier:** `2`
> **Author:** `@integration-contract`
> **Inputs:** `tasks/pending/spec.md`, `tasks/pending/context.md`, `docs/api-discovery.md`, `src/services/supabaseClient.ts`, `src/services/postgresErrors.ts`, `src/lib/navigation.ts`, `src/components/AppShell.tsx`, `src/App.tsx`, `src/lib/deviceMode.ts`, `src/styles/tokens.css`, `preview/ui-draft-login-home.html`, `@supabase/supabase-js@2.120.0` (`@supabase/auth-js`)

---

## 1. Pending Reconciliation Resolution (`spec.md` vs. `context.md`)

All three `Pending Reconciliation` items in `tasks/pending/spec.md` are resolved from direct codebase inspection:

| Reconciliation Item (`spec.md`) | Verified Ground Truth in Codebase | Locked Contract Decision for P1.2 |
|---|---|---|
| **1. Default authenticated route (`/` vs `/exams`) & full route list** | `src/App.tsx` initializes `useState<NavItemId>("exams")` (`DEFAULT_SECTION_CONTENT` = `"Exams Overview"`). `src/lib/navigation.ts` defines `PRIMARY_NAV_ITEMS` (`"exams"`, `"students"`, `"review"` `desktopOnly: true`, `"exam"`) and `UTILITY_NAV_ITEMS` (`"settings"`), backed by `NAV_ITEM_MAP` (`Map`). `package.json` has no router package. | **Default authenticated route:** `"/exams"`. **Login route:** `"/login"`. **Supported routes:** `"/login"`, `"/exams"`, `"/students"`, `"/review"` (desktop-only; mobile coerces to `"/exams"`), `"/exam"`, `"/exams/:id"` (future detail view), `"/settings"`. Root `"/"` and unknown authenticated paths normalize via `history.replaceState` to `"/exams"`. Native History API router lives in `src/lib/router.ts` (zero new npm packages). |
| **2. Exact import paths & interfaces for Supabase client, `AppShell`, `isMobileDevice`, error utilities** | - Client: `src/services/supabaseClient.ts` (`TypedSupabaseClient`, `SupabaseConfigError`, `resolveSupabaseConfig`, `createSupabaseClient`, `getSupabaseClient`, `resetSupabaseClientForTests`).<br>- Shell: `src/components/AppShell.tsx` (`AppShell`, `AppShellProps` already exposes `onSignOut?: () => void` and rail button `aria-label="Sign Out"`).<br>- Capability: `src/lib/deviceMode.ts` (`DeviceMode`, `DeviceModeState`, `detectDeviceMode`, `isMobileDevice`) & `src/hooks/useDeviceMode.ts` (`useDeviceMode`).<br>- Errors: `src/services/postgresErrors.ts` (`toDomainDbError`, `DomainDbError`, `DbErrorCode` including `AUTH_REQUIRED` for `PGRST301..303`, `StorageApiError` `401`, HTTP `401`). | Reuse `getSupabaseClient()` via injectable `client?: TypedSupabaseClient` in a new `src/services/authService.ts` (never crash if env vars are absent during injected-client tests). Reuse `AppShell`'s existing `onSignOut` prop and `useDeviceMode()` at the root of `App`. Add `src/services/authErrors.ts` for Auth + Paused-DB error classification using the same `Object.hasOwn()` + `ReadonlySet`/`ReadonlyMap` safety pattern as `postgresErrors.ts` (`BUG-003` safe). |
| **3. Vitest + RTL setup, CSS theme tokens, and `401` service error hooks** | - Test stack: `vitest@^5.1.2`, `@testing-library/react@^16.3.0`, `@testing-library/jest-dom@^6.6.3`, `jsdom@^26.1.0` (`vite.config.ts`: `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`, `globals: false`, `@/` alias). ESLint enforces `react-refresh/only-export-components` and `react-hooks/recommended-latest`.<br>- Tokens in `src/styles/tokens.css`: `--olive`, `--olive-dark`, `--slate`, `--slate-muted`, `--sand`, `--amber`, `--danger`, `--danger-soft`, `--glass-bg`, `--canvas-bg`, `.glass-card`, `.btn*`, `.alert-banner`, `.alert-amber`, `.alert-olive`, `.mobile-banner`, `.status-dot`. Missing: `.input`, `.field`, `.alert-danger`, login classes, `.overlay-backdrop`, `.modal-panel`.<br>- `401` hooks: `postgresErrors.ts` maps `401`/`PGRST301..303` to `AUTH_REQUIRED`, but no AuthContext callback (`reportAuthError`) exists yet. | Port `.input`, `.field`, `.alert-danger`, login layout classes, and modal classes from `preview/ui-draft-login-home.html` into `src/styles/tokens.css` (using `position: fixed; inset: 0; z-index: 60;` for `.overlay-backdrop`, **omitting** `.app-stage`, keeping `overflow-x: clip`). Place non-component exports in `.ts` files (`SEED-001`). Expose `reportAuthError(error: unknown)` and `notifySessionExpired()` from `AuthContext` so `postgresErrors` `AUTH_REQUIRED` or `503` signals trigger mid-session recovery. Update `src/App.test.tsx` to supply authenticated vs unauthenticated test setup. |

---

## 2. Endpoint & SDK Contract Summary

- **Backend Platform:** Supabase Auth (GoTrue REST API `/auth/v1/*`) accessed via `@supabase/supabase-js@2.120.0` (`@supabase/auth-js`).
- **Total Auth / Integration Boundaries Evaluated:** 10 (6 `EXISTS` backend endpoints / SDK operations, 3 intentionally omitted v1 auth endpoints, 1 client-only History routing boundary; plus P1.1 `DEFERRED` workspace data queries that remain unmounted pre-auth).
- **All-MISSING Escalation:** **No** — Every backend endpoint required for P1.2 (`getSession`, `signInWithPassword`, `refreshSession`, `signOut`, `onAuthStateChange`, `/auth/v1/health`) **EXISTS** in `@supabase/supabase-js@2.120.0` and Supabase GoTrue. Only client-side P1.2 wrappers/UI components are being added in this phase.

### Endpoint Contract Table

| UI Action / Lifecycle Event | Method | HTTP Path / SDK Call | Backend Status | Client Module (`IN_SCOPE_P1_2`) | Gap Strategy |
|---|---|---|---|---|---|
| Boot Session Hydration (`checking`) | `GET` (local) / `POST` (if within 90s expiry margin) | `supabase.auth.getSession()` (`POST /auth/v1/token?grant_type=refresh_token` on near-expiry) | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.getSession()` + `AuthProvider` | Wrap in `authService` with `SupabaseConfigError` safety; on `503`/network error enter `paused_db`. |
| Teacher Email/Password Sign-In (`/login` Submit) | `POST` | `supabase.auth.signInWithPassword({ email, password })` -> `/auth/v1/token?grant_type=password` | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.signInWithPassword()` + `LoginScreen` | Client validates non-empty fields first (`noValidate` form); maps `400`/`429` inline preserving email; maps `503`/network to `paused_db`. |
| Mid-Session Auth Event Subscription | `WebSocket/Timer/BroadcastChannel` (SDK internal) | `supabase.auth.onAuthStateChange((event, session) => ...)` | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.onAuthStateChange()` + `AuthProvider` | `TOKEN_REFRESHED` updates session silently; unexpected `SIGNED_OUT` while authenticated opens `SessionExpiredModal` without unmounting workspace. |
| Mid-Session / Modal Re-Login Submit | `POST` | `supabase.auth.signInWithPassword({ email, password })` -> `/auth/v1/token?grant_type=password` | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.signInWithPassword()` + `SessionExpiredModal` | Re-authenticates over mounted workspace (`z-index: 60`); preserves workspace DOM/state; shows `PausedDbBanner` inside modal on `503`. |
| Manual / Recovery Token Refresh | `POST` | `supabase.auth.refreshSession()` -> `/auth/v1/token?grant_type=refresh_token` | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.refreshSession()` | Cooldown/single-flight handled by `GoTrueClient`; `503`/network enters `paused_db`; non-retryable auth error while authenticated opens `SessionExpiredModal`. |
| Explicit Sign-Out (Workspace Rail & Modal Secondary Action) | `POST` | `supabase.auth.signOut()` -> `/auth/v1/logout?scope=global` (fallback `{ scope: "local" }`) | `EXISTS` (`@supabase/supabase-js@2.120.0`) | `authService.signOut()` + `AuthProvider` | Sets `intentionalSignOutRef.current = true` and `status = "signing_out"` **before** call; falls back to `scope: "local"` on network/`503` error; redirects cleanly to `/login`. |
| Paused-DB Reachability Retry Probe (when no pending credentials) | `GET` | `fetch("${VITE_SUPABASE_URL}/auth/v1/health", { headers: { apikey } })` | `EXISTS` (Supabase GoTrue Gateway) | `authService.probeReachability()` + `PausedDbBanner` | If pause occurred on boot, Retry re-runs `getSession()`; if on login/reauth with non-empty credentials, Retry re-runs `signInWithPassword()`; otherwise calls `probeReachability()`. |
| Data/Storage `401` or `503` Mid-Session Signal | Client Hook | `toDomainDbError(err)` (`PGRST301..303`, Storage `401`, HTTP `401`) / `classifyAuthError(err)` | `EXISTS` (`postgresErrors.ts` mapper) / `MISSING` (context callback) | `AuthContext.reportAuthError(err)` | `AUTH_REQUIRED` (`401`/`PGRST301..303`) opens `SessionExpiredModal`; `PAUSED_OR_UNREACHABLE` enters non-unmounting `paused_db` recovery overlay. |
| Public Teacher Sign-Up (`signUp`) | `POST` | `/auth/v1/signup` | `MISSING` / Disabled in Dashboard (Out of Scope) | N/A | **Do NOT render** any sign-up link or registration UI (`AC-3`, `PROJECT_OVERVIEW.md` §2). |
| OAuth / Social Login (`signInWithOAuth`) & Password Reset (`resetPasswordForEmail`) | `GET` / `POST` | `/auth/v1/authorize`, `/auth/v1/recover` | `MISSING` / Out of Scope in v1 | N/A | **Do NOT render** any OAuth buttons or forgot-password links (`AC-3`, `Out of Scope`). |
| Workspace Data Queries (`exams`, `students`, `answer_keys`, `submissions`, `warped-sheets`) | `GET`/`POST`/`PATCH`/`DELETE` | `/rest/v1/*`, `/storage/v1/*` | `EXISTS` (P1.1 schema/RLS) / UI `DEFERRED` (P2–P5) | `App.tsx` phase placeholders | `AuthGuard` blocks mounting protected workspace when unauthenticated so zero protected queries can fire pre-auth (`AC-1`). |

---

## 3. Exact SDK & Service Payloads / Error Matrices

### 3.1 `authService.getSession()` (`supabase.auth.getSession()`)

- **Request:** No arguments.
- **Internal SDK Behavior (`@supabase/auth-js@2.120.0` `GoTrueClient.ts:2874, 3014`):**
  - Reads stored session from `localStorage`. If none, immediately resolves `{ data: { session: null }, error: null }` with zero HTTP calls.
  - If stored session exists and `(expires_at * 1000 - Date.now()) < 90_000` (`EXPIRY_MARGIN_MS`), calls `_callRefreshToken(refresh_token)` (`POST /auth/v1/token?grant_type=refresh_token`).
  - On `503` / network failure during that refresh, `GoTrueClient` returns `{ data: { session: null }, error: AuthRetryableFetchError }` and **preserves** the session in storage.
  - On invalid/revoked refresh token (`400` `refresh_token_not_found`, etc.) after access token expiry, `GoTrueClient` clears storage and returns `{ data: { session: null }, error: AuthApiError }`.
- **Service Return (`AuthServiceResult<AuthSessionSnapshot>`):**
  - Success with session: `{ ok: true, data: { session: Session, user: session.user } }` -> `AuthProvider` transitions `checking` -> `authenticated`.
  - Success without session: `{ ok: true, data: { session: null, user: null } }` -> `AuthProvider` transitions `checking` -> `unauthenticated`.
  - Error: `{ ok: false, error: AuthDomainError }`:
    - `PAUSED_OR_UNREACHABLE`: transition `checking` -> `paused_db` (`pauseOrigin: "boot"`). Do NOT redirect away or mount workspace.
    - `AUTH_CONFIG_ERROR`: stay blocked in non-leaking error banner (`checking` fallback error, never mounts protected workspace).
    - `SESSION_EXPIRED` / `INVALID_CREDENTIALS` / `400` / `401` on boot: treat stale local token as signed-out -> transition `checking` -> `unauthenticated` (`/login`). Do NOT open `SessionExpiredModal` during initial boot.

### 3.2 `authService.signInWithPassword(email, password)` (`supabase.auth.signInWithPassword`)

- **Client Pre-Validation (runs before SDK call):**
  - `const trimmedEmail = email.trim();`
  - Do **not** trim `password` (leading/trailing spaces may be part of the credential).
  - If `trimmedEmail.length === 0 || password.length === 0`: return `{ ok: false, error: { code: "AUTH_VALIDATION_ERROR", httpStatus: null, authCode: null, userMessage: "Please enter both your email address and password.", retryable: false } }` without calling Supabase.
- **SDK Call:**
  ```ts
  client.auth.signInWithPassword({ email: trimmedEmail, password })
  ```
- **HTTP Wire Request:** `POST ${VITE_SUPABASE_URL}/auth/v1/token?grant_type=password`
  ```json
  {
    "email": "teacher@example.test",
    "password": "string"
  }
  ```
- **Success Response (`200 OK`):**
  ```ts
  {
    data: {
      user: User,
      session: Session
    },
    error: null
  }
  ```
  Service returns `{ ok: true, data: { session: data.session, user: data.user } }`.
- **Error Response Matrix:**

| Condition / HTTP Status | `@supabase/auth-js` Error Shape | `AuthDomainErrorCode` | UI Behavior (`/login` & `SessionExpiredModal`) |
|---|---|---|---|
| `400` invalid login | `AuthApiError` (`status: 400`, `code: "invalid_credentials"`) or `AuthInvalidCredentialsError` | `INVALID_CREDENTIALS` | Render inline `role="alert"` (`"Invalid email or password. Please check your credentials and try again."`); re-enable submit; **preserve `email`**; stay on `/login` or keep modal open. Never trigger Paused-DB banner. |
| `400` / `403` disabled/banned | `AuthApiError` (`status: 400 \| 403`) | `INVALID_CREDENTIALS` (or `UNKNOWN_AUTH_ERROR`) | Render inline `role="alert"`; **preserve `email`**. Never trigger Paused-DB banner. |
| `422` unprocessable | `AuthApiError` (`status: 422`) | `AUTH_VALIDATION_ERROR` | Render inline `role="alert"` (`"Please enter a valid email address and password."`); **preserve `email`**. Never trigger Paused-DB banner. |
| `429` rate limit | `AuthApiError` (`status: 429`, `code: "over_request_rate_limit"`) | `RATE_LIMITED` | Render inline `role="alert"` (`"Too many sign-in attempts. Please wait a moment and try again."`); **preserve `email`**. Never trigger Paused-DB banner. |
| `502` / `503` / `504` / `520..530` / `540` | `AuthRetryableFetchError` (`status: 503 \| 502 \| 504 \| ...`) or raw `{ status: 503 }` | `PAUSED_OR_UNREACHABLE` | Enter `paused_db` (`pauseOrigin: "login"` or `"reauth"`); render `PausedDbBanner` with exact text `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` and **Retry** button; **preserve `email`**; keep workspace mounted if in modal. |
| Network / CORS / Timeout | `AuthRetryableFetchError` (`status: 0`), `TypeError` (`"Failed to fetch"` / `"NetworkError"`), `DOMException` (`AbortError` / `TimeoutError`) | `PAUSED_OR_UNREACHABLE` | Same `PausedDbBanner` recovery flow as `503`; **preserve `email`**. |
| Missing `VITE_SUPABASE_*` | `SupabaseConfigError` | `AUTH_CONFIG_ERROR` | Render inline `role="alert"` without crashing React tree or leaking secret fragments. |

### 3.3 `authService.onAuthStateChange(listener)`

- **SDK Subscription:** `const { data: { subscription } } = client.auth.onAuthStateChange((event, session) => listener(event, session));`
- **Cleanup:** Returned `() => void` calls `subscription.unsubscribe()`.
- **Event Mapping Contract inside `AuthProvider`:**
  - `INITIAL_SESSION`: Ignored if boot `getSession()` hydration is already authoritative, unless boot hasn't resolved yet (hydration resolves via `getSession()` result so errors such as `503` are never swallowed by `_emitInitialSession`'s `null` callback).
  - `SIGNED_IN`: Sets `session`, `user`, `teacherEmail = session.user.email ?? teacherEmail`, clears `authError`, transitions to `authenticated`.
  - `TOKEN_REFRESHED`: If `session !== null`, updates `session` and `user` silently (`status` stays `authenticated`). Workspace stays mounted; no modal opens.
  - `USER_UPDATED`: If `session !== null`, updates `session` and `user` in place.
  - `SIGNED_OUT`:
    - **If `intentionalSignOutRef.current === true` or `status === "signing_out"` or `status === "unauthenticated"` or `status === "checking"` or (`status === "paused_db"` && `pauseOrigin !== "mid_session"` && `pauseOrigin !== "reauth"`):** Do **NOT** open `SessionExpiredModal`. Reset to `unauthenticated` (once sign-out finishes).
    - **If `intentionalSignOutRef.current === false` AND `(status === "authenticated" || status === "reauthenticating")`:** Transition immediately to `session_expired_modal` (`isWorkspaceMounted = true`, `isSessionPaused = true`, `pauseOrigin = null`). Keep mounted workspace, active route, and in-memory state intact.

### 3.4 `authService.signOut()` (`supabase.auth.signOut()`)

- **SDK Request:** `await client.auth.signOut()` (default `{ scope: "global" }` -> `POST /auth/v1/logout?scope=global`).
- **Offline / `503` Fallback:** If remote `signOut()` returns `{ error }` or throws, immediately invoke `await client.auth.signOut({ scope: "local" })` (wrapped in `try/catch`) to purge local token storage.
- **Provider Transition Sequence (Atomic Guard):**
  1. If already `status === "signing_out"`, return early.
  2. Set `intentionalSignOutRef.current = true` and `status = "signing_out"`.
  3. Await `authService.signOut()`.
  4. Clear `session = null`, `user = null`, `teacherEmail = null`, `authError = null`, `pauseOrigin = null`.
  5. Navigate via `navigate(LOGIN_ROUTE, { replace: true })` (clean `"/login"` with no `redirectTo`).
  6. Set `status = "unauthenticated"`.
  7. Set `intentionalSignOutRef.current = false`.

### 3.5 `authService.probeReachability()` (`GET /auth/v1/health`)

- **HTTP Request (default when `resolveSupabaseConfig()` succeeds):**
  ```http
  GET ${VITE_SUPABASE_URL}/auth/v1/health
  apikey: ${VITE_SUPABASE_ANON_KEY}
  ```
  (with 8000 ms `AbortController` timeout).
- **Success:** Any non-5xx HTTP status (`200`, or non-5xx gateway response like `401`/`404`) -> `{ ok: true, data: undefined }`.
- **Failure:** `502`/`503`/`504`/`520..530`/`540`, `TypeError` (`Failed to fetch`), `TimeoutError`/`AbortError` -> `{ ok: false, error: PAUSED_OR_UNREACHABLE }`.
- **Test-Client Fallback:** If an injected mock `client` is used without `probeHealth` and without `VITE_SUPABASE_*` env vars, falls back to `getSession()` so tests never crash with `SupabaseConfigError`.

---

## 4. Paused-DB Classification Precedence (`src/services/authErrors.ts`)

1. **Prototype-Safe Inspection (`SEED-008`, `BUG-003`):**
   - Never use `key in obj` or `obj[key]` on unknown error objects; use `Object.hasOwn(obj, key)` and `ReadonlySet` / `ReadonlyMap`.
   - For `StorageApiError` / `StorageError`, read `statusCode` before `status` (`BUG-003`).
2. **Strict Non-Paused Status Exclusion (`AC-5`):**
   - `NON_PAUSED_HTTP_STATUSES = new Set([400, 401, 403, 404, 409, 422, 429])`.
   - These HTTP statuses (and `AuthApiError` / PostgREST `PGRST301..303` / `AuthInvalidCredentialsError` / `AuthSessionMissingError`) MUST be classified **before** paused-DB checks and MUST NEVER return `"PAUSED_OR_UNREACHABLE"`.
3. **Paused-DB / Unreachable Heuristic (`isPausedOrUnreachableError(error)`):**
   - Returns `true` if and only if NOT excluded by Step 2 AND any of:
     - Numeric `status` is in `PAUSED_HTTP_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 528, 529, 530, 540])`
     - `isAuthRetryableFetchError(error)` (from `@supabase/supabase-js`) or `readStringProp(record, "name") === "AuthRetryableFetchError"`
     - `status === 0`
     - `error instanceof TypeError` or `name === "AbortError"` or `name === "TimeoutError"`
     - `message` matches `/failed to fetch|networkerror|network request failed|fetch failed|econnrefused|enotfound|etimedout|timed out|service unavailable|project.*paused|database.*sleeping/i` (when `status === null || status === 0 || status >= 500`).
4. **Canonical Paused-DB Banner Message (`PAUSED_DB_USER_MESSAGE`):**
   `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."`

---

## 5. Auth State Machine & Non-Unmounting Invariants

```
[checking]
  ├── getSession() -> session !== null ──────────────────────────► [authenticated]
  ├── getSession() -> session === null or 400/401 stale ─────────► [unauthenticated] (/login)
  └── getSession() -> 503 / network / AuthRetryableFetchError ─────► [paused_db (origin: boot)]
                                                                       └── Retry -> [checking]

[unauthenticated] (/login)
  └── submit valid-format credentials ───────────────────────────► [submitting]
        ├── 200 session ─────────────────────────────────────────► [authenticated] (redirectTo || /exams)
        ├── 400 / 422 / 429 ─────────────────────────────────────► [unauthenticated] (inline alert, keep email)
        └── 503 / network / AuthRetryableFetchError ─────────────► [paused_db (origin: login)] (keep email)
                                                                     └── Retry -> re-submit or probeReachability

[authenticated] (workspace mounted)
  ├── TOKEN_REFRESHED (session !== null) ────────────────────────► [authenticated] (silent update)
  ├── unexpected SIGNED_OUT / failed refresh / 401 report ───────► [session_expired_modal] (workspace MOUNTED, paused)
  ├── mid-session 503 reportAuthError ───────────────────────────► [paused_db (origin: mid_session)] (workspace MOUNTED, paused)
  └── click Sign out ────────────────────────────────────────────► [signing_out] -> [unauthenticated] (/login)

[session_expired_modal] (workspace MOUNTED underneath at z-index < 60)
  ├── submit credentials ────────────────────────────────────────► [reauthenticating]
  │     ├── 200 session ─────────────────────────────────────────► [authenticated] (modal closes, state intact)
  │     ├── 400 / 422 / 429 ─────────────────────────────────────► [session_expired_modal] (inline alert, keep email)
  │     └── 503 / network / AuthRetryableFetchError ─────────────► [paused_db (origin: reauth)] (banner inside modal)
  │                                                                  └── Retry -> re-submit or probe -> clear paused banner
  └── click "Sign out to login screen" ──────────────────────────► [signing_out] -> [unauthenticated] (/login)
```

### Critical Invariants
1. **Unauthenticated Query Prevention (`AC-1`):** `AuthGuard` renders `<LoginScreen />` (for `unauthenticated` / `submitting` / `paused_db(login)`) or minimal accessible checking/paused boot gate (for `checking` / `paused_db(boot)`). Children (`<AppShell />` and future data-fetching screens) are mounted **only** when `isWorkspaceMounted === true`.
2. **Non-Unmounting Mid-Session Recovery (`AC-6`, `RED-04`):** When `status` moves from `authenticated` to `session_expired_modal`, `reauthenticating`, or `paused_db` (`origin: "mid_session" | "reauth"`), `isWorkspaceMounted` remains `true`. React keeps the exact `<AppShell>` and child component subtree mounted without resetting state or unmounting forms/queues.
3. **Device Capability Hook Order (`AC-8`, `SEED-002`):** `useDeviceMode()` is called unconditionally at the top of `App` (before `AuthGuard` returns or switches views), so transitioning between `/login` and `/exams` never violates React Rules of Hooks.

---

## 6. Locked TypeScript Module Interfaces

### 6.1 `src/lib/router.ts` (Pure `.ts`)

```ts
import type { NavItemId } from "@/lib/navigation";

export const LOGIN_ROUTE = "/login" as const;
export const DEFAULT_AUTHENTICATED_ROUTE = "/exams" as const;

export type RouteLocationTarget =
  | {
      readonly kind: "login";
      readonly pathname: typeof LOGIN_ROUTE;
      readonly redirectTo: string;
    }
  | {
      readonly kind: "workspace";
      readonly pathname: string;
      readonly navId: NavItemId;
      readonly examId: string | null;
      readonly needsCanonicalReplace: boolean;
    };

export function validateRedirectTo(
  raw: string | null | undefined,
  fallback?: string,
): string;

export function buildLoginUrl(targetPathWithSearch?: string): string;

export function getRoutePathForNav(navId: NavItemId): string;

export function parseLocationRoute(
  pathname: string,
  search?: string,
): RouteLocationTarget;

export function readCurrentLocation(): {
  readonly pathname: string;
  readonly search: string;
};

export function navigateTo(
  path: string,
  options?: { readonly replace?: boolean },
): void;

export function subscribeNavigation(listener: () => void): () => void;
```

- **Canonical `NavItemId` <-> Path Map (`Map`):**
  - `"exams"` <-> `"/exams"`
  - `"students"` <-> `"/students"`
  - `"review"` <-> `"/review"`
  - `"exam"` <-> `"/exam"` (and dynamic `"/exams/:id"` -> `navId: "exam"`, `examId: id`)
  - `"settings"` <-> `"/settings"`
- **`validateRedirectTo` rules:**
  - Accepts only single-leading-slash relative paths (`trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.startsWith("/\\")`).
  - Rejects control chars (`[\u0000-\u001f\u007f]`), embedded schemes, protocol-relative URLs, external origins, or targets whose normalized pathname equals `"/login"`.
  - Strips trailing slashes on non-root paths (preserving valid query/hash via `URL` against synthetic origin `"https://tsek.invalid"`).

### 6.2 `src/services/authErrors.ts` (Pure `.ts`)

```ts
export type AuthDomainErrorCode =
  | "PAUSED_OR_UNREACHABLE"
  | "INVALID_CREDENTIALS"
  | "RATE_LIMITED"
  | "SESSION_EXPIRED"
  | "AUTH_VALIDATION_ERROR"
  | "AUTH_CONFIG_ERROR"
  | "UNKNOWN_AUTH_ERROR";

export interface AuthDomainError {
  readonly code: AuthDomainErrorCode;
  readonly httpStatus: number | null;
  readonly authCode: string | null;
  readonly userMessage: string;
  readonly retryable: boolean;
}

export const PAUSED_DB_USER_MESSAGE =
  "Database is sleeping (free tier). Unpause in Supabase Dashboard and retry." as const;

export function isPausedOrUnreachableError(error: unknown): boolean;
export function classifyAuthError(error: unknown): AuthDomainError;
```

### 6.3 `src/services/authService.ts` (Pure `.ts`)

```ts
import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";
import type { AuthDomainError } from "@/services/authErrors";
import type { TypedSupabaseClient } from "@/services/supabaseClient";

export interface AuthSessionSnapshot {
  readonly session: Session | null;
  readonly user: User | null;
}

export type AuthServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: AuthDomainError };

export interface AuthServiceDependencies {
  readonly client?: TypedSupabaseClient;
  readonly probeHealth?: () => Promise<AuthServiceResult<void>>;
  readonly fetchFn?: typeof fetch;
  readonly healthCheckTimeoutMs?: number;
}

export interface AuthService {
  getSession(): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  signInWithPassword(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  refreshSession(): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  signOut(): Promise<AuthServiceResult<void>>;
  probeReachability(): Promise<AuthServiceResult<void>>;
  onAuthStateChange(
    listener: (event: AuthChangeEvent, session: Session | null) => void,
  ): () => void;
}

export function createAuthService(deps?: AuthServiceDependencies): AuthService;
```

### 6.4 `src/context/authContextObject.ts` (`.ts`) & `src/hooks/useAuth.ts` (`.ts`)

```ts
export type AuthStatus =
  | "checking"
  | "unauthenticated"
  | "submitting"
  | "paused_db"
  | "authenticated"
  | "session_expired_modal"
  | "reauthenticating"
  | "signing_out";

export type AuthPauseOrigin = "boot" | "login" | "mid_session" | "reauth";

export interface PendingCredentials {
  readonly email: string;
  readonly password: string;
}

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly session: Session | null;
  readonly user: User | null;
  readonly teacherEmail: string | null;
  readonly isAuthenticated: boolean;
  readonly isWorkspaceMounted: boolean;
  readonly isSessionPaused: boolean;
  readonly pauseOrigin: AuthPauseOrigin | null;
  readonly authError: AuthDomainError | null;
  readonly isRetryingConnection: boolean;
  signIn(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  reauthenticate(
    email: string,
    password: string,
  ): Promise<AuthServiceResult<AuthSessionSnapshot>>;
  retryPausedConnection(pendingCredentials?: PendingCredentials): Promise<void>;
  signOut(): Promise<void>;
  notifySessionExpired(): void;
  reportAuthError(error: unknown): void;
  clearAuthError(): void;
}
```

### 6.5 Components (`.tsx` — export ONLY components & `type` props per `SEED-001`)

- `src/components/AuthProvider.tsx`:
  - `export interface AuthProviderProps { readonly authService?: AuthService; readonly children: ReactNode; }`
  - `export function AuthProvider({ authService, children }: AuthProviderProps)`
- `src/components/AuthGuard.tsx`:
  - `export interface AuthGuardProps { readonly mode: DeviceMode; readonly children: ReactNode; }`
  - Handles route <-> auth synchronization (`replaceState`), renders boot loading card (`checking`), `<PausedDbBanner />` boot state (`paused_db` on `boot`), `<LoginScreen />` (`unauthenticated` / `submitting` / `paused_db` on `login`), or mounted `{children}` + `<SessionExpiredModal />` (`session_expired_modal` / `reauthenticating` / `paused_db` on `reauth`) or non-unmounting `<PausedDbBanner />` modal (`paused_db` on `mid_session`).
- `src/components/LoginScreen.tsx`:
  - `export interface LoginScreenProps { readonly onSuccessRedirect?: string; }` (reads/consumes `AuthContext` directly, or accepts optional callback props for isolated tests).
  - Controlled `email` & `password` initialized empty `""` (zero hardcoded credentials).
  - `<form onSubmit={handleSubmit} noValidate>`: inline validation error (`role="alert"`) when `email.trim().length === 0` or `password.length === 0`; `aria-busy={status === "submitting"}`; submit disabled while submitting or retrying; **never clears `email`** on error or `paused_db`.
  - Contains **zero** signup, OAuth, or forgot-password links/buttons.
- `src/components/PausedDbBanner.tsx`:
  - `export interface PausedDbBannerProps { readonly isRetrying: boolean; readonly onRetry: () => void; readonly className?: string; }`
  - Renders `role="alert"` banner with exact text `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` and `<button type="button" disabled={isRetrying} aria-busy={isRetrying} onClick={onRetry}>Retry</button>`.
- `src/components/SessionExpiredModal.tsx`:
  - `export interface SessionExpiredModalProps { readonly open: boolean; readonly initialEmail: string; readonly isSubmitting: boolean; readonly isPausedDb: boolean; readonly isRetryingConnection: boolean; readonly error: AuthDomainError | null; readonly onSubmit: (email: string, password: string) => void; readonly onRetryConnection: (pendingCredentials?: PendingCredentials) => void; readonly onSignOut: () => void; }`
  - Renders `role="dialog"`, `aria-modal="true"`, `aria-labelledby="session-expired-title"` inside fixed `.overlay-backdrop.center` (`position: fixed; inset: 0; z-index: 60;`).
  - Suppresses `Escape` dismissal and global workspace shortcuts via capturing `window` `keydown` listener while `open === true`.
  - Pre-fills `email` with `initialEmail`; renders inline `role="alert"` on invalid password without clearing `email`; renders `<PausedDbBanner />` inside modal when `isPausedDb === true`; secondary button `"Sign out to login screen"`.

---

## 7. Stacking Context, CSS & Accessibility Contract (`src/styles/tokens.css`)

| Surface / Class | Required CSS Rule | Compliance Rationale |
|---|---|---|
| `html, body` | `overflow-x: clip` (NO `overflow-x: hidden` or `overscroll-behavior: none`) | `SEED-006`, `AC-9` |
| `.app-shell__main` | `position: relative; z-index: 1;` | Existing (`AppShell.css:131`) |
| `.app-shell__rail` | `position: relative; z-index: 30;` (`sticky` on mobile) | Existing (`AppShell.css:16, 211`) |
| `.rail-btn::after` tooltips | `z-index: 40` | Existing (`AppShell.css:120`) |
| `.overlay-backdrop` | `position: fixed; inset: 0; z-index: 60; background: rgba(27, 54, 68, 0.34); backdrop-filter: blur(4px);` | `BUG-002` (escapes `.glass-card` stacking contexts & sits above `z-index: 40` tooltips) |
| `.login-wrap`, `.login-card` | Full-viewport flex centering (`min-height: 100vh`) over `body` `--canvas-bg`; **NO `.app-stage` wrapper** | `BUG-002`, `AC-3` |
| `.alert-danger` | `background: var(--danger-soft); border: 1px solid rgba(192, 57, 43, 0.25); color: var(--slate);` | Matches `--danger` / `--danger-soft` tokens in `tokens.css` |
| `.input`, `.field` | Ported from `preview/ui-draft-login-home.html` lines 254–270, 317–319 | Matches Option 3 Sand & Amber visual spec |

---

## 8. Existing Test Compatibility & Fail-First RED Mapping

- `src/App.test.tsx` currently mounts `<App />` unauthenticated and expects `Exams Overview` (`data-ready="true"`). Once `AuthGuard` gates `/exams` behind authentication (`RED-01`), `App.test.tsx` must inject an authenticated mock `AuthService` for the desktop/mobile workspace tests AND include/pair with unauthenticated redirect assertions (`RED-01`..`RED-10` in `spec.md`).
- All tests use synthetic non-PII addresses (`teacher@example.test`), import `{ describe, it, expect, vi, beforeEach, afterEach }` explicitly from `"vitest"`, restore `window.history` / `window.location` / `window.matchMedia` / `navigator` / `resetSupabaseClientForTests()` in `afterEach`, and place non-component test helpers in `.ts` files (`SEED-001`, `SEED-012`).
