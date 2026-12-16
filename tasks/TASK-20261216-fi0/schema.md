<Technical Schema — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery>

## Scope & Integration Policy

P1.2 wires single-teacher authentication, native History API route protection, mid-session JWT recovery, and Supabase Free 7-day paused-project recovery over `@supabase/supabase-js@2.120.0` (`@supabase/auth-js`) and `src/services/supabaseClient.ts`:
- Backend Supabase Auth endpoints (`getSession`, `signInWithPassword`, `onAuthStateChange`, `refreshSession`, `signOut`, `/auth/v1/health`) **EXIST** in `@supabase/supabase-js@2.120.0` and Supabase GoTrue.
- Client-side wrappers, route guard, login screen, paused-DB banner, and inline re-login modal (`src/lib/router.ts`, `src/services/authErrors.ts`, `src/services/authService.ts`, `src/context/authContextObject.ts`, `src/hooks/useAuth.ts`, `src/components/AuthProvider.tsx`, `src/components/AuthGuard.tsx`, `src/components/LoginScreen.tsx`, `src/components/PausedDbBanner.tsx`, `src/components/SessionExpiredModal.tsx`) are **`IN_SCOPE_P1_2`** deliverables.
- Public signup (`signUp`), OAuth (`signInWithOAuth`), and password reset (`resetPasswordForEmail`) are **`MISSING` (Intentionally Omitted in v1)** and MUST NOT appear in UI.

---

## Endpoint Contract Table

| UI Action | Method | Path / SDK Boundary | Status | Gap Strategy |
|---|---|---|---|---|
| Boot session hydration (`checking` gate) | `GET` (local) / `POST` (near-expiry refresh) | `supabase.auth.getSession()` (`/auth/v1/token?grant_type=refresh_token`) | `EXISTS` | Client `authService.getSession()` wraps `SupabaseConfigError`; `503`/network enters `paused_db`. |
| Teacher email/password login (`/login` submit) | `POST` | `supabase.auth.signInWithPassword()` (`/auth/v1/token?grant_type=password`) | `EXISTS` | Client validates non-empty fields first (`noValidate`); `400`/`429` inline alert preserving email; `503`/network -> `paused_db`. |
| Mid-session auth lifecycle subscription | Event listener | `supabase.auth.onAuthStateChange()` (`INITIAL_SESSION`, `SIGNED_IN`, `TOKEN_REFRESHED`, `SIGNED_OUT`) | `EXISTS` | `TOKEN_REFRESHED` updates session silently; unexpected `SIGNED_OUT` while authenticated opens `SessionExpiredModal` without unmounting workspace. |
| Inline expired-JWT modal re-login | `POST` | `supabase.auth.signInWithPassword()` (`/auth/v1/token?grant_type=password`) | `EXISTS` | Overlays mounted workspace at `z-index: 60`; preserves route & in-memory state; shows `PausedDbBanner` inside modal on `503`. |
| Explicit/manual token refresh | `POST` | `supabase.auth.refreshSession()` (`/auth/v1/token?grant_type=refresh_token`) | `EXISTS` | `503`/network enters `paused_db`; non-retryable auth failure while authenticated opens `SessionExpiredModal`. |
| Explicit workspace & modal sign-out | `POST` | `supabase.auth.signOut()` (`/auth/v1/logout?scope=global`, fallback `scope: "local"`) | `EXISTS` | Marks `intentionalSignOutRef` + `status = "signing_out"` before call; falls back to `scope: "local"` on network error; redirects to `/login`. |
| Paused-DB reachability probe (Retry without credentials) | `GET` | `GET /auth/v1/health` (`apikey: VITE_SUPABASE_ANON_KEY`) | `EXISTS` | Re-runs pending `getSession` / `signInWithPassword` when applicable, or probes `/auth/v1/health` (test-client fallback to `getSession`). |
| Mid-session `401` / `503` service error signal | Client hook | `toDomainDbError()` (`PGRST301..303`, Storage `401`) + `classifyAuthError()` | `EXISTS` (`postgresErrors.ts`) / `IN_SCOPE_P1_2` (`AuthContext.reportAuthError`) | `AUTH_REQUIRED` (`401`) triggers `SessionExpiredModal`; `PAUSED_OR_UNREACHABLE` triggers non-unmounting `paused_db` recovery overlay. |
| Public registration (`signUp`) / OAuth / Password Reset | `POST` / `GET` | `/auth/v1/signup`, `/auth/v1/authorize`, `/auth/v1/recover` | `MISSING` (Out of Scope v1) | Do NOT render sign-up links, OAuth buttons, or forgot-password links; teacher provisioned via Dashboard/Admin API. |
| Protected workspace data queries (`exams`, `students`, `submissions`, `warped-sheets`) | `GET`/`POST`/`PATCH`/`DELETE` | `/rest/v1/*`, `/storage/v1/*` | `EXISTS` (P1.1 schema/RLS) / UI `DEFERRED` (P2–P5) | `AuthGuard` prevents mounting workspace before authentication so zero protected queries execute unauthenticated. |

---

## Summary

- Total endpoints / boundaries evaluated: 10
- EXISTS: 7 (6 Supabase Auth SDK/GoTrue boundaries + `postgresErrors.ts` `401`/`PGRST301..303` + P1.1 RLS data endpoints)
- MISSING (Out of Scope v1): 1 grouped entry (`signUp` / OAuth / `resetPasswordForEmail` — intentionally omitted per `PROJECT_OVERVIEW.md` §2)
- Client P1.2 integration deliverables (`IN_SCOPE_P1_2`): `src/lib/router.ts`, `src/services/authErrors.ts`, `src/services/authService.ts`, `src/context/authContextObject.ts`, `src/hooks/useAuth.ts`, `src/components/AuthProvider.tsx`, `src/components/AuthGuard.tsx`, `src/components/LoginScreen.tsx`, `src/components/PausedDbBanner.tsx`, `src/components/SessionExpiredModal.tsx`
- All-MISSING escalation: **No** (see full contracts in `tasks/pending/contract.md` and `tasks/pending/contracts/endpoints.md`)

</Technical Schema — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery>
