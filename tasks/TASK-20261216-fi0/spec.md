<Spec — P1.2 Login Screen, Session Lifecycle & Paused-DB Recovery>
## Feature Summary
Implement single-teacher authentication, route protection, mid-session token recovery, and Supabase Free 7-day paused-project recovery for Tsek Grade (`/login`, `AuthGuard`, workspace sign-out, and an inline re-login modal). Unauthenticated visitors are redirected via lightweight History API routing to `/login` (with open-redirect validation on post-login return targets) and never mount protected workspace components or execute data queries. Authenticated sessions preserve active workspace state across silent token refreshes, pause workspace actions behind an inline re-login modal without unmounting when a token expires or refresh fails mid-session, allow clean explicit sign-out without triggering the expiry modal, distinguish desktop full capability from mobile read-only mode via `!isMobileDevice` capability detection, and surface a friendly retryable banner when Supabase is sleeping (`503`/unreachable).

## User Flows & Auth State Machine

### States
1. **`checking` (Boot Hydration):** Initial state on app mount while reading/validating the initial Supabase session. Renders a minimal non-leaking loading gate (no protected workspace mount, no premature bounce to `/login`).
2. **`unauthenticated` (`/login`):** Renders the single-teacher Email/Password login screen over the Warm Sand / Burnt Amber gradient backdrop (`#fcfaf4` -> `#ebd999` / `#b85e00`) without the authenticated left icon rail.
3. **`submitting` (`/login` in-flight):** Email/password submission in progress (`aria-busy="true"`, submit disabled, monotonic attempt guard active).
4. **`paused_db` (Recoverable Banner State):** Triggered when Supabase returns `503` (or `502`/`504` paused/gateway errors) or a network/fetch/timeout failure during boot hydration, `/login` submit, or mid-session refresh/modal re-login. Displays `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with a **Retry** action.
5. **`authenticated` (Protected Workspace):** Active session verified (`!isMobileDevice` evaluated for full desktop vs. mobile read-only capability). Subscribed to `onAuthStateChange` for `TOKEN_REFRESHED` and `SIGNED_OUT`.
6. **`session_expired_modal` (Mid-Session Overlay):** Triggered when an authenticated session expires or fails token refresh unexpectedly (or receives an auth-expired `401` signal from workspace services) *without* an explicit user sign-out. Workspace stays mounted and in-memory state/queues remain intact; active actions are paused via auth context state while an inline re-login modal overlays the workspace.
7. **`reauthenticating` (Modal Submit in-flight):** Credentials submitted inside the inline re-login modal; workspace remains mounted underneath.
8. **`signing_out` (Intentional Sign-Out Transition):** Triggered by clicking **Sign out** in the workspace rail/header or the secondary **"Sign out to login screen"** action inside the expired-session modal. Suppresses `session_expired_modal` for the resulting `SIGNED_OUT` event, clears session state, and navigates to `/login`.

### Flow Transitions
- **Unauthenticated visit to protected route (e.g., `/exams`):** `checking` -> `unauthenticated` -> History `replaceState` to `/login` (retaining validated internal `redirectTo` if applicable).
- **Authenticated visit to `/login`:** `checking` -> `authenticated` -> History `replaceState` to validated `redirectTo` or `<default authenticated route — see context.md "Patterns to Follow">`.
- **Login failure (`400` invalid credentials / `429` rate limit):** `submitting` -> `unauthenticated` (stay on `/login`, render inline `role="alert"` error, preserve email field value).
- **Paused Supabase (`503` / unreachable) on boot or login:** -> `paused_db` (show sleeping-DB banner + Retry; preserve email input on `/login`). Clicking **Retry** re-probes Supabase reachability (or re-runs the paused auth/session call); on recovery, clears the banner and advances to `authenticated` or clean `unauthenticated` login form.
- **Silent refresh (`TOKEN_REFRESHED`):** `authenticated` -> `authenticated` (no modal, no unmount, session updated silently).
- **Unexpected expiry / failed refresh / `401` signal mid-session:** `authenticated` -> `session_expired_modal` (workspace stays mounted, actions paused, email pre-filled in modal). Valid re-login -> `authenticated` (modal closes, actions resume, route & in-memory state intact). Mid-session `503`/unreachable -> shows Paused-DB banner inside modal (or non-unmounting workspace overlay) with Retry.
- **Explicit Sign-Out:** `authenticated` or `session_expired_modal` -> `signing_out` -> `unauthenticated` (`/login`). Never triggers `session_expired_modal`.

## Acceptance Criteria

1. **AC-1 (Protected Route Gate & Initial Hydration):**
   - Visiting any protected route (including `/exams` and `<default authenticated route — see context.md "Patterns to Follow">`) without an active session redirects via lightweight History API (`replaceState`) to `/login` without mounting protected workspace views or executing authenticated data queries.
   - During initial session hydration (`checking` state), `AuthGuard` renders a minimal accessible loading indicator and neither flashes protected content nor prematurely redirects an authenticated session to `/login`.
   - Browser Back/Forward (`popstate`) navigation onto any protected route while unauthenticated is intercepted by `AuthGuard` and redirected to `/login`.

2. **AC-2 (Authenticated `/login` Redirect & Open-Redirect Safety):**
   - Visiting `/login` while authenticated redirects immediately to the validated `redirectTo` target or `<default authenticated route — see context.md "Patterns to Follow">`.
   - Any post-login `redirectTo` parameter MUST pass strict internal relative-path validation (`value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")` and must not target `/login`). External URLs (`https://...`), protocol-relative URLs (`//...`), or malformed paths are rejected and replaced with `<default authenticated route — see context.md "Patterns to Follow">`.

3. **AC-3 (Single-Teacher Login Screen & Scope Boundaries):**
   - `/login` renders an accessible Email + Password sign-in form (`type="email"`, `type="password"`, associated `<label>` elements, submit button) styled per Tsek Grade's UI direction: airy frosted-glass card over Warm Sand to Burnt Amber bottom atmospheric gradient (`#fcfaf4` -> `#ebd999` / `#b85e00`), Olive Green (`#58771e`) primary CTA, Deep Slate (`#1b3644`) typography, full-viewport layout without prototype `.app-stage` centering wrappers, and without rendering the authenticated left icon rail.
   - `/login` MUST NOT include any public sign-up / registration link, OAuth / social sign-in button, or password-reset email flow.
   - Submitting empty/whitespace-only email or empty password shows inline validation feedback and does not call Supabase Auth.
   - Submitting non-empty credentials trims email whitespace, disables the submit button with loading feedback (`aria-busy="true"`), guards against duplicate overlapping async requests with a monotonic attempt guard, and navigates into the authenticated workspace upon valid response.

4. **AC-4 (Invalid Credentials & Auth Error Handling):**
   - When Supabase Auth returns invalid credentials (`400` / auth failure) or rate-limiting (`429`), `/login` remains active, renders a clear inline error (`role="alert"`), re-enables form submission, and **MUST NOT clear the entered email address**.

5. **AC-5 (Paused-DB Detection & Retry Recovery):**
   - When Supabase returns HTTP `503` (or `502`/`504` gateway/paused responses) or fails with a network/fetch/timeout error during boot session check, `/login` submission, or mid-session auth refresh/re-login:
     - The failure is classified as a sleeping/unreachable backend (not invalid credentials).
     - The UI renders the friendly recovery banner containing the exact text: `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` alongside an accessible **Retry** button.
     - On `/login`, the entered email input value remains preserved.
     - Clicking **Retry** disables the Retry button while checking (monotonic attempt guard prevents overlapping retries), re-probes Supabase reachability (or re-attempts the paused login/session check), and upon a healthy response clears the paused banner and resumes the flow; if still sleeping, the banner remains visible and Retry re-enables.
   - Standard `400` invalid-credential, `401` unauthorized/expired-JWT, `422` validation, and `429` rate-limit responses MUST NOT trigger the Paused-DB banner.

6. **AC-6 (Mid-Session Token Lifecycle & Inline Re-Login Modal):**
   - Authenticated sessions subscribe to `<existing Supabase client import path — see context.md "Patterns to Follow">` `onAuthStateChange`; successful `TOKEN_REFRESHED` events update the session silently without interrupting or unmounting the workspace.
   - When an unexpected mid-session token expiry occurs (`SIGNED_OUT` without intentional sign-out, failed `refreshSession()` auth error, or a reported `401` / expired-JWT failure from workspace services):
     - Auth context marks workspace actions as paused (`isSessionPaused` / `<must match codebase convention — see context.md "Patterns to Follow">`).
     - An **Inline Re-Login Modal** (`role="dialog"`, `aria-modal="true"`, accessible heading) renders over the active workspace **without unmounting the workspace component tree or losing in-memory state** (such as unsaved form drafts or in-memory queue items).
     - While the modal is open, global workspace keyboard shortcuts are suppressed and pressing `Escape` does NOT dismiss the modal.
     - The modal pre-fills the authenticated teacher's email, contains no signup/OAuth/password-reset links, displays inline errors without clearing email on invalid password, and renders the `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` banner inside the recovery flow if Supabase returns `503`/unreachable.
     - Valid re-authentication inside the modal closes the modal, clears the paused flag, updates the active session, and leaves the active route and in-memory workspace state intact.

7. **AC-7 (Explicit Sign-Out Flow):**
   - Authenticated workspace (<existing AppShell / icon rail component path — see context.md "Patterns to Follow">) exposes an accessible **Sign out** control.
   - Activating **Sign out** marks the transition as an intentional sign-out *before* invoking `supabase.auth.signOut()`, redirects cleanly to `/login`, clears active session state, and **MUST NOT trigger the expired-session re-login modal**.
   - If the remote `signOut()` request fails (e.g., offline or `503`), local session state is still cleared (local sign-out fallback) and the user is redirected cleanly to `/login`.
   - The inline re-login modal also provides a secondary **"Sign out to login screen"** action that cleanly exits to `/login` and clears modal state.

8. **AC-8 (Device Capability Gating & Lightweight Routing):**
   - Authenticated workspace evaluates `<existing capability helper path (`isMobileDevice`) — see context.md "Patterns to Follow">` using pointer/platform capability detection (never viewport width alone, so narrow desktop windows remain full-capability).
   - Desktop capability (`!isMobileDevice === true`) unlocks full workspace capability; mobile capability (`!isMobileDevice === false`) enters authenticated read-only mode and exposes read-only context state for shell indicators and desktop-only action gating.
   - Routing between `/login` and protected routes uses native browser History API (`pushState`/`replaceState` + `popstate`) with zero new npm router packages installed.

9. **AC-9 (Architecture, Stacking, & Security Hygiene):**
   - All React hooks in auth components are declared unconditionally before early returns; non-component helpers/constants reside in `.ts` modules (never exported from `.tsx` files); empty fallback collections are hoisted to module scope.
   - Glass surfaces (`backdrop-filter`) and siblings (rail tooltips, paused-DB banner, inline re-login modal) define explicit `z-index` stacking layers so no control or modal is occluded, and layout wrappers use `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`).
   - Route/error lookup maps avoid unsafe prototype lookups (`Map` or `Object.create(null)` + `Object.hasOwn()`), and all tracked files/tests use repo-relative paths and synthetic non-PII fixtures (`teacher@example.test`).

## Fail-First RED Test Matrix

| Test ID | Mandatory? | Linked AC | Scenario & Preconditions | Action | Expected Observable Assertion |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RED-01` | **Mandatory** | AC-1 | Unauthenticated user; no active Supabase session | Navigate to `/exams` | URL updates to `/login`; `/login` form renders; protected workspace / exams view does NOT mount; no protected queries run. |
| `RED-02` | **Mandatory** | AC-4 | User on `/login`; Supabase `signInWithPassword` returns invalid credentials (`400`) | Fill `teacher@example.test` + wrong password and submit | Inline error alert (`role="alert"`) renders on `/login`; email input retains `"teacher@example.test"`; user stays on `/login`. |
| `RED-03` | **Mandatory** | AC-5 | Supabase auth/session endpoint returns simulated `503` or network fetch error | Visit `/login` and submit (or boot with 503 session check) | Banner renders exact text `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with Retry control; email input stays preserved. |
| `RED-04` | **Mandatory** | AC-6 | Authenticated user on workspace route holding unsaved in-memory state (e.g., input/counter/queue state) | Emit expired token / unexpected `SIGNED_OUT` or failed refresh event | Inline re-login modal (`role="dialog"`, `aria-modal="true"`) opens; workspace DOM & in-memory state remain mounted and intact; actions report paused; valid re-login closes modal with state preserved. |
| `RED-05` | Recommended | AC-2 | Authenticated session OR post-login with `redirectTo` query param (`//evil.example`, `https://evil.example`, `/exams`) | Visit `/login?redirectTo=...` or sign in | External/protocol-relative `redirectTo` values are rejected and fall back to default route; safe `/exams` target is honored. |
| `RED-06` | Recommended | AC-3 | User on `/login` | Inspect rendered links/buttons; submit empty fields; double-click submit while pending | Zero signup/OAuth/reset-password links exist; empty submit shows inline validation without calling `signInWithPassword`; concurrent submit fires only once. |
| `RED-07` | Recommended | AC-5 | Paused-DB banner active after `503`; mock recovers to healthy `200` on next call | Click **Retry** on paused banner | Retry disables while checking; clears banner on healthy response and completes sign-in / session hydration; `400`/`401`/`429` never trigger paused banner. |
| `RED-08` | Recommended | AC-7 | Authenticated user in workspace (including when remote `signOut` throws network error) | Click **Sign out** in workspace rail/header | Redirects cleanly to `/login`; expired-session modal does NOT open; active session clears even if remote `signOut` rejects. |
| `RED-09` | Recommended | AC-6 | Re-login modal open over mounted workspace | Press `Escape`; enter wrong password; trigger `503`; dispatch workspace shortcut | `Escape` does not close modal; background keyboard shortcuts are suppressed; wrong password keeps email & workspace mounted; `503` shows sleeping-DB banner inside modal. |
| `RED-10` | Recommended | AC-8, AC-1 | Narrow desktop viewport (`390px` width) with fine pointer vs. mobile capability (`isMobileDevice === true`); browser `popstate` after sign-out | Render authenticated shell; navigate back via `popstate` while unauthenticated | Narrow desktop stays full-capability (gated by `!isMobileDevice`, not width); mobile enters read-only mode; `popstate` to `/exams` while signed out redirects to `/login`. |

## Out of Scope
- Public teacher/student registration or sign-up UI
- OAuth / Google / SSO authentication providers
- Password reset / forgot-password email flow in v1
- Direct SQL seeding of `auth.users` (single teacher account is provisioned out-of-band via Supabase Dashboard / Admin API)
- Installing third-party client-side routing packages (`react-router-dom`, etc.) without explicit user approval
- Exam CRUD, Answer Key editor, OMR WASM scanning, Results Drawer, Review Queue, and Student Roster screens (subsequent phases)
- Multi-teacher or role-based permission hierarchies

## Fallback Behaviors
- **Supabase Free 7-Day Pause / Unreachable Backend (`503`/`502`/`504` or network error):** Render the friendly banner `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with a guarded **Retry** button. On `/login`, disable submission while retry runs and preserve entered email. Mid-session, display the banner inside the non-unmounting recovery overlay without dropping in-memory state.
- **Initial Session Hydration Pending (`checking`):** Display a lightweight loading card/spinner inside `AuthGuard`; do not mount protected workspace views or fire workspace queries until resolved.
- **Remote `signOut()` Network Failure:** Fall back to local session cleanup (`scope: 'local'` / state reset) and redirect cleanly to `/login` so sign-out never fails closed inside the workspace.
- **Mobile Device Capability (`!isMobileDevice === false`):** Allow authenticated login into read-only workspace mode and expose read-only capability state so desktop-only scan/upload/PDF actions stay disabled with clear read-only status.
- **Invalid or Missing `redirectTo` Target:** Ignore unsafe or malformed targets and route to `<default authenticated route — see context.md "Patterns to Follow">`.

## Resolved Ambiguities
- **Routing implementation without new packages:** Use lightweight native History API routing (`pushState`/`replaceState` + `popstate`) rather than adding a third-party router dependency (PM Constraint #3, `AGENTS.md` package guard).
- **Single-teacher onboarding & no auth self-service:** No public signup, OAuth, or forgot-password flow in v1; teacher account is provisioned via Supabase Dashboard / Admin API (`PROJECT_OVERVIEW.md` §2, PM Constraint #4, `MEMORY.md` SEED-009).
- **Sign-out vs. mid-session expiry disambiguation:** Explicit sign-out sets an intentional-sign-out guard before `signOut()` so the resulting `SIGNED_OUT` event redirects directly to `/login` instead of opening the inline re-login modal (PM Constraint #2, `docs/workflow.md` §5).
- **Mobile capability detection:** Gate full vs. read-only mode via pointer/platform capability (`!isMobileDevice`), never viewport width alone (`PROJECT_OVERVIEW.md` §8, `AGENTS.md`).
- **Prototype layout separation & modal keyboard safety:** Use full-viewport layout without `.app-stage` centering wrappers (`MEMORY.md` BUG-002), explicit `z-index` layers above `backdrop-filter` glass cards, `overflow-x: clip`, monotonic async request guards, and background shortcut suppression while modals are open (`MEMORY.md` SEED-006).

## Open Questions

### Blocking
- None.

### Pending Reconciliation
- **Pending Reconciliation** — Confirm exact default authenticated landing route (`/` vs `/exams`) and full list of existing routes in the codebase (suggested resolution source: `src/` router/app entry in `context.md`).
- **Pending Reconciliation** — Confirm exact import paths and interfaces for the Supabase client (P1.1), `AppShell` / icon rail component, `isMobileDevice` capability helper, and error mapping utilities such as `postgresErrors.ts` (suggested resolution source: `src/services/`, `src/components/`, `src/utils/` in `context.md`).
- **Pending Reconciliation** — Confirm Vitest + React Testing Library setup, existing CSS theme token names from P1.1 / `preview/ui-draft-login-home.html`, and whether `401` service error hooks already exist (suggested resolution source: `package.json`, `src/styles/`, `tests/` in `context.md`).
</Spec — P1.2 Login Screen, Session Lifecycle & Paused-DB Recovery>
