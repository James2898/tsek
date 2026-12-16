# Context Bundle — P1.2: Login Screen, Session Lifecycle & Paused-DB Recovery

> **Task ID:** `pending` (branch: `feature/p1-2-auth-login-session`, created off `develop` at `2b68451`)
> **Tier:** `2` (Supabase Auth session lifecycle, `/login` <-> `/exams` routing & `AuthGuard`, paused-DB 503/unreachable detection, inline expired-JWT re-login modal)
> **Note:** `docs/structure.md` and `docs/coding-guidelines.md` do not exist in this repository; conventions below are grounded in `AGENTS.md`, `.ai-toolbox/profile.yml`, `PROJECT_OVERVIEW.md`, `docs/`, `MEMORY.md`, and P0.1–P1.1 code.

## Relevant Files

| File | Why It's Relevant |
|------|------------------|
| `package.json` | Installed deps: `react@^19.3.1`, `react-dom@^19.3.1`, `@supabase/supabase-js@2.120.0`. No router library (`react-router-dom`, etc.) is installed; new deps require explicit user approval (`AGENTS.md`, `LESSON-001`). |
| `tsconfig.app.json` | Strict TypeScript (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `@/*` -> `./src/*`, `include: ["src"]`). |
| `vite.config.ts` | Vite + Vitest config (`environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`, `@/` alias, `globals: false`). |
| `eslint.config.js` | ESLint flat config enforcing `react-hooks/recommended-latest` and `react-refresh/only-export-components` on `src/**/*.{ts,tsx}` (including tests). |
| `index.html` | Preserves `<link rel="icon" href="data:," />` (`BUG-001`) and loads `Plus Jakarta Sans` (`400;500;600;700`). |
| `src/main.tsx` | Imports `@/styles/tokens.css` before `App` and mounts `<StrictMode><App /></StrictMode>`. |
| `src/App.tsx` | Current root component: holds in-memory `useState<NavItemId>("exams")` (no URL routing or auth guard yet), calls `useDeviceMode()`, renders `AppShell` with `ready={appReady}` and a Phase 0 stub `onSignOut` handler. |
| `src/lib/navigation.ts` | Defines `PrimaryNavId`, `UtilityNavId`, `NavItemId`, `PRIMARY_NAV_ITEMS` (`exams`, `students`, `review` `desktopOnly: true`, `exam`), `UTILITY_NAV_ITEMS` (`settings`), and prototype-safe `NAV_ITEM_MAP` (`Map`) helpers. |
| `src/components/AppShell.tsx` | Shared desktop/mobile shell with slim left icon rail (mobile bottom pill bar), Sign Out trigger (`onSignOut`), mobile read-only notice banner, and `data-ready` on `<main>`. |
| `src/components/AppShell.css` | Full-viewport layout & stacking layers (`.app-shell__main` `z-index: 1`, `.app-shell__rail` `z-index: 30`, rail tooltips `z-index: 40`). Modals must layer above `z-index: 40`. |
| `src/components/Icons.tsx` | Inline 24x24 SVGs (`BrandCheckIcon` matches login prototype mark, `LogOutIcon`, `AlertTriangleIcon`, `PhoneIcon`, etc.), exporting components and `IconProps` type only (`SEED-001`). |
| `src/styles/tokens.css` | Option 3 Sand & Amber `:root` palette (`--olive`, `--slate`, `--sand`, `--amber`, `--danger`, `--canvas-bg`), `overflow-x: clip`, `:focus-visible`, `.glass-card`, `.btn*`, `.pill*`, `.alert-banner*`, `.mobile-banner`, `.status-dot`. Missing `.input`, `.modal-panel`/`.overlay-backdrop`, `.alert-danger`, and login layout classes. |
| `preview/ui-draft-login-home.html` | Locked visual reference for Login Screen (lines 254–270 `.input`, lines 296–329 login CSS, lines 636–655 `.overlay-backdrop`/`.modal-panel`, lines 747–788 `#screen-login` markup). |
| `src/hooks/useDeviceMode.ts` | React hook subscribing to `window.matchMedia` capability queries; guards missing `window.matchMedia` for `jsdom`/SSR. |
| `src/lib/deviceMode.ts` | Pure pointer/platform capability detection (`desktop` vs `mobile-readonly`), preserving desktop mode on narrow `768px` windows with fine pointer. |
| `src/services/supabaseClient.ts` | Singleton `getSupabaseClient()`, `createSupabaseClient()`, `resolveSupabaseConfig()`, `SupabaseConfigError`, `resetSupabaseClientForTests()`. Throws `SupabaseConfigError` if `VITE_SUPABASE_*` env vars are absent. |
| `src/services/postgresErrors.ts` | Prototype-safe `toDomainDbError()` (`Object.hasOwn()`, `ReadonlyMap`, `ReadonlySet`), mapping SQLSTATE `23505`/`23503`/`23514`/`42501`, `PGRST301..303`, `StorageApiError`, HTTP `401`/`403`. Does not yet classify `503`/network paused-DB errors or `@supabase/auth-js` errors. |
| `src/services/database.types.ts` | Typed `Database` interface (`students`, `exams`, `answer_keys`, `submissions`) consumed by `TypedSupabaseClient`. |
| `src/services/timestamps.ts` | Strict UTC `timestamptz` parsing/comparison (`parseUtcTimestamp`, `toUtcEpochMs`). |
| `src/vite-env.d.ts` | Declares `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` on `ImportMetaEnv`. |
| `src/test/setup.ts` | Imports `@testing-library/jest-dom/vitest` and runs `cleanup()` after each test. |
| `src/App.test.tsx` | Current root smoke tests mount `<App />` unauthenticated and assert `Exams Overview`, `data-ready="true"`, and desktop/mobile controls; will need auth-state setup once `AuthGuard` redirects `/exams` -> `/login`. |
| `src/components/AppShell.test.tsx` | Tests `AppShell` desktop (`768px`) vs `mobile-readonly` rail, banner, `onSignOut`, and `getNavItem()` prototype-key safety. |
| `src/services/supabaseClient.test.ts` | Tests `resolveSupabaseConfig()`, `createSupabaseClient()`, `SupabaseConfigError`, and `resetSupabaseClientForTests()`. |
| `src/services/postgresErrors.test.ts` | Tests SQLSTATE, `PGRST301..303`, Storage `statusCode`-before-`status`, and prototype-key safety. |
| `src/hooks/useDeviceMode.test.ts` | Reference pattern for `window.matchMedia` mocking and `afterEach` global restoration. |
| `docs/api-discovery.md` | Marks Supabase Auth (`P1.2`) as `PENDING (P1.2)`; update before `@integration-contract`. |
| `docs/implementation-plan.md` | Authoritative `P1.2` Tier 2 spec and 4 Fail-First RED test requirements (§P1.2). |
| `docs/workflow.md` | Defines auth/device flow (§1) and paused-DB + expired-JWT recovery matrix (§5). |
| `PROJECT_OVERVIEW.md` | Defines single seeded teacher account, no public signup/password-reset email infra in v1 (§2), and mobile read-only login allowance. |
| `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` | Confirms `anon` has zero table privileges and all tables/storage require `authenticated` JWT. |

## Reuse Candidates

- **Browser History API + Pure `.ts` Router Helpers (Zero New Dependencies):** No router dependency is installed in `package.json`. Per `lean-change` ladder step 3–4 and `AGENTS.md` package guard, implement lightweight pathname routing (`/login`, `/exams`, `/students`, `/exams/:id`, `/settings`, etc.) using standard `window.location.pathname` + `window.history.pushState`/`replaceState` + `popstate` in a pure `.ts` module instead of adding `react-router-dom`.
- **`src/lib/navigation.ts` (`NAV_ITEM_MAP`, `getVisiblePrimaryNavItems`):** Extend or map `NavItemId` <-> route pathnames using the existing `Map`-based prototype-safe lookup convention (`"exams"` <-> `"/exams"`, `"students"` <-> `"/students"`, `"settings"` <-> `"/settings"`, etc.).
- **`src/services/supabaseClient.ts` (`TypedSupabaseClient`, `getSupabaseClient`, `createSupabaseClient`, `SupabaseConfigError`):** Reuse as the single Supabase client boundary. Add optional `client?: TypedSupabaseClient` dependency injection (or safe client resolver) on auth services/components so tests run offline without real `VITE_SUPABASE_URL` env vars and without `SupabaseConfigError` crashing unconfigured renders.
- **`@supabase/supabase-js@2.120.0` Built-in Auth Primitives & Error Guards:** Verified in `node_modules/@supabase/auth-js/src/lib/errors.ts`: `@supabase/supabase-js` already exports `AuthError`, `AuthApiError`, `AuthRetryableFetchError` (used for `503`/transient fetch failures), `AuthInvalidCredentialsError`, `AuthSessionMissingError`, `isAuthError`, `isAuthApiError`, `isAuthRetryableFetchError`, `isAuthSessionMissingError`, plus `supabase.auth.getSession()`, `signInWithPassword()`, `signOut()`, `refreshSession()`, and `onAuthStateChange()`.
- **`src/services/postgresErrors.ts` (`getOwnProp`, `readStringProp`, `parseNumericStatus`, `readStatusCode`, `toDomainDbError`):** Reuse its `Object.hasOwn()` + `ReadonlyMap`/`ReadonlySet` error-inspection helpers when classifying paused-DB `503`/network errors, invalid credentials, and expired-JWT `401` responses (both for Auth calls and PostgREST/Storage calls during active sessions).
- **`src/styles/tokens.css` & `src/components/Icons.tsx`:** Reuse `.glass-card`, `.btn`, `.btn-primary`, `.btn-white`, `.btn-amber`, `.btn-danger-soft`, `.alert-banner`, `.alert-amber`, `.status-dot`, `:focus-visible`, and `BrandCheckIcon` (`size={22}` on Login matches `preview/ui-draft-login-home.html` line 752). Port only the missing form/modal/login CSS primitives (`.input`, `.field`, `.login-wrap`, `.login-card`, `.brand-lockup`, `.brand-mark`, `.login-meta`, `.login-footer-note`, `.overlay-backdrop`, `.modal-panel`) from `preview/ui-draft-login-home.html`.
- **`src/hooks/useDeviceMode.ts` & `src/components/AppShell.tsx`:** Reuse directly for authenticated views (`mobile-readonly` users can log in and browse `/exams` / `/students` / `/settings` read-only with `.mobile-banner`, while desktop users get full controls). Wire `AppShell`'s existing `onSignOut` prop to real `signOut()` + redirect to `/login`.

## Patterns to Follow

1. **Routing & Navigation (`src/lib/navigation.ts`, `src/App.tsx`, `src/components/AppShell.tsx`):**
   - Current state: `package.json` has zero router dependencies; `App.tsx` manages screen state purely via `useState<NavItemId>("exams")` and coerces `!isDesktop && activeNav === "review" ? "exams" : activeNav`.
   - Pattern to follow: Keep `navigation.ts` as the single source of truth for nav items (`PRIMARY_NAV_ITEMS`, `UTILITY_NAV_ITEMS`, `NAV_ITEM_MAP`) and add bidirectional path mapping (`/login`, `/exams`, `/students`, `/review` or `/exams/:id`, `/settings`) using `Map` / `Object.hasOwn`. Validate any post-login redirect path strictly (`redirectTo.startsWith("/") && !redirectTo.startsWith("//")` per `SEED-008`). Keep `data-ready` on `<main>` / root landmark consistent for live verification.

2. **Supabase Auth & Error Handling (`src/services/supabaseClient.ts`, `src/services/postgresErrors.ts`):**
   - Preserve singleton `getSupabaseClient()` + `resetSupabaseClientForTests()`, and follow `resolveSupabaseConfig(env?)` / `detectDeviceMode(env?)` by accepting optional injected dependencies (`client?: TypedSupabaseClient`) so unit tests never rely on live Supabase or global env mutation.
   - Use `Object.hasOwn()`, `Map`, and `Set` exclusively for error-code / status lookups (never raw `obj[key]` or `key in obj`), and never leak raw SQL/tokens/keys in `userMessage`.
   - For paused-DB detection (`docs/workflow.md` §5, `docs/implementation-plan.md` §P1.2): inspect `isAuthRetryableFetchError(err)`, HTTP `status === 503` (and `502`/`504`/`status === 0` or network `TypeError` / `Failed to fetch` / `NetworkError`), across both `supabase.auth.*` and Data API calls, mapping to a dedicated paused-DB / unreachable state rendering *"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."*
   - For expired JWT mid-session: listen to `supabase.auth.onAuthStateChange()` (`TOKEN_REFRESHED` vs `SIGNED_OUT`) AND detect `AUTH_REQUIRED` (`401` / `PGRST301..303`) from `toDomainDbError()` when a previously authenticated workspace session loses validity, opening an inline re-login modal **over** the mounted workspace (without unmounting `App` / `AppShell` children or clearing in-memory queue/draft state).

3. **Sand/Amber Login Visual Structure (`src/styles/tokens.css`, `preview/ui-draft-login-home.html`):**
   - Follow `preview/ui-draft-login-home.html` lines 747–788: full-viewport centered `.login-wrap` (`max-width: 430px`) over `body`'s `--canvas-bg` gradient -> `.glass-card.login-card` (`border-radius: 26px`, `padding: 34px 32px 30px`, `background: rgba(255, 255, 255, 0.78)`), `.brand-lockup` (`BrandCheckIcon` in 44x44 `--olive` rounded-14px `.brand-mark` + `"Tsek Grade"` / `"Batch Photo Grader for ZipGrade"`), `<h1>Welcome back</h1>`, concise teacher workspace subtitle, Email (`type="email"`) + Password (`type="password"`) fields, full-width primary pill button `"Sign in to Workspace →"`, `.login-meta` footer with `.status-chip` + `"Private v1 · Single teacher"`, and `.login-footer-note` below card.
   - Omit public signup / forgot-password links (`PROJECT_OVERVIEW.md` §2). Keep initial email/password inputs empty (do NOT copy prototype demo values `ms.santos@school.edu.ph` / `••••••••••••`). On invalid credentials, show inline error and **preserve the entered email** (`P1.2` RED #2).

4. **Capability-Gated Mobile Read-Only Integration (`src/hooks/useDeviceMode.ts`, `src/components/AppShell.tsx`):**
   - Login is allowed on both `desktop` and `mobile-readonly` (`PROJECT_OVERVIEW.md` §2, `docs/workflow.md` §1). `useDeviceMode()` stays unconditional at the top of the component tree (`SEED-002`) so switching/authenticating never triggers React Rules-of-Hooks violations.
   - Keep `AuthGuard` wrapping authenticated routes around `AppShell` (or separate `<LoginScreen />` vs `<AuthenticatedWorkspace />` components) so workspace hooks inside `AppShell` children do not run before authentication while the inline session-expiry modal renders above `AppShell` (`z-index: 60`) without unmounting the workspace.

5. **Vitest + Testing Library Patterns (`src/test/setup.ts`, `App.test.tsx`, `supabaseClient.test.ts`):**
   - `vite.config.ts` has `globals: false` — explicitly import `{ describe, it, expect, vi, beforeEach, afterEach }` from `"vitest"`.
   - Restore any `navigator` / `window.matchMedia` / `window.history` / `window.location` / singleton client overrides (`resetSupabaseClientForTests()`) in `afterEach`.
   - Keep `.tsx` files exporting components/types only (`SEED-001`) so `eslint .` passes cleanly.
   - Note that `src/App.test.tsx` currently renders `<App />` without a session and expects authenticated workspace text (`Exams Overview`, `+ New Exam`, `Upload Batch`); coordinate updating/extending `App.test.tsx` with explicit authenticated vs unauthenticated test cases.

## Anti-Patterns Flagged

- **Do NOT port `.app-stage` centering frame (`preview/ui-draft-login-home.html` lines 83–95) into production:** `BUG-002` warns against wrapping full-viewport production screens in a `max-width: 1320px` prototype stage box.
- **Do NOT render modals with `position: absolute` or `z-index <= 40`:** `AppShell` glass cards create stacking contexts and `.app-shell__rail` uses `z-index: 30` with tooltips at `z-index: 40`. The inline expired-JWT re-login modal must use `position: fixed; inset: 0; z-index: 60;` (and suppress global workspace shortcuts while open per `SEED-006`).
- **Do NOT copy prototype hardcoded credentials/PII (`ms.santos@school.edu.ph`, `Ms. Santos`) into production JSX or fixtures** (`AGENTS.md` PII hygiene).
- **Do NOT unmount the authenticated workspace when an active session expires mid-session:** `AuthGuard` must distinguish initial unauthenticated state (redirect to `/login`) from mid-session token expiry (keep mounted workspace + in-memory state intact and show inline re-login modal per `docs/implementation-plan.md` §P1.2 RED #4 & `docs/workflow.md` §5).
- **Do NOT call `getSupabaseClient()` unguarded during module import or render without handling missing env vars / injecting a test client:** In unit tests or misconfigured environments, unguarded calls throw `SupabaseConfigError`.
- **Do NOT export non-component functions/constants from `.tsx` files (`SEED-001`), do NOT put hooks after conditional returns (`SEED-002`), and do NOT use raw `obj[key]` / `key in obj` (`SEED-008`).**
- **Do NOT install packages (`react-router-dom`, etc.) or touch `MEMORY.md` / `.env*` without explicit approval** (`AGENTS.md`, `LESSON-001`).

## MEMORY.md Notes

- **SEED-001 (`Vite React Fast Refresh Exports`):** Export only React components and TS types from `.tsx` files; place auth client helpers, paused-DB/error classifiers, and route/path utilities in `.ts` modules.
- **SEED-002 (`Single Presentational Source of Truth & Rules of Hooks`):** Declare all React hooks unconditionally at the top of every component before any early `return` (such as `if (!session) return ...`).
- **SEED-003 (`Hoist Fallback Literals & Declaration Order`):** Hoist fallback collections (`[]`, `{}`) to module scope and declare callbacks before hooks that reference them.
- **SEED-005 (`CacheStorage & Secure Context Guard`):** Guard `window.caches` / browser storage APIs when running on HTTP LAN preview origins (`npm run dev:host`).
- **SEED-006 (`Async Event Re-entrancy, Keyboard Modal Guards & Scroll Lock`):** Use a monotonic `attemptIdRef` (or in-flight guard) in async auth submit/refresh handlers; suppress workspace keyboard shortcuts while the re-login modal is open; keep `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`).
- **SEED-007 (`Queue Drain Re-entrancy & Parse Failure Safety`):** Never wipe in-memory queues/state when a token refresh fails; pause operations and preserve state until re-authenticated.
- **BUG-002 (`AppShell Frosted Glass Stacking Context & Mockup Stage Wrapper`):** Never port `.app-stage` centering wrappers; assign explicit `z-index` layers above `.app-shell__rail` (`30`) and tooltips (`40`) for modals/overlays.
- **SEED-008 (`Prototype-Safe Map Lookups & Open Redirects`):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for route/error lookups; validate post-login `redirectTo` targets (`url.startsWith("/") && !url.startsWith("//")`).
- **BUG-001 (`Favicon & CSP`):** Preserve `<link rel="icon" href="data:," />` in `index.html`.
- **SEED-009 (`Direct auth.users Seeding & GoTrue NULL Scanner`):** Seed the v1 teacher account via Supabase Dashboard or Admin API (never raw SQL with `NULL` token columns).
- **SEED-010 (`Postgres Constraints, Server Guards & timestamptz Parsing`):** Mirror UI guards with RLS; parse any `timestamptz` values strictly in UTC (`src/services/timestamps.ts`).
- **BUG-003 (`Supabase Storage Error Mapping`):** Preserve `statusCode`-before-`status` ordering for `StorageApiError` in `src/services/postgresErrors.ts`.
- **SEED-011 & SEED-012 (`Env/Path Hygiene & Task Evidence Commits`):** Never commit `/home/...` or `/Users/...` machine paths in tracked files or `tasks/TASK-*.md`; commit `@live-verifier` task updates before PR.
- **LESSON-001 (`Dependency & Dev-Server Security`):** No new npm dependencies without explicit approval + `npm ls` + `npm audit`; keep `"dev"` localhost-only.
- **LESSON-002 (`Project-Tracker Handover Prompt Timing`):** Defer project-tracker handover prompt generation until after PR merge.
- **LESSON-003 & LESSON-004 (`Supabase MCP Migrations`):** Keep migration timestamps aligned and avoid unnecessary `DROP` clauses if any migration is ever added.
