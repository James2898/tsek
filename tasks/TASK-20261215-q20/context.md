# Context Bundle: P1.1 — Supabase Schema, RLS Policies & Storage Bucket

> Task ID: `pending` (branch: `feature/p1-1-supabase-schema`, branched from `develop` at `3e08e5f`)
> Tier: `2` (DB schema, RLS, Storage bucket, client service layer)
> Note: `docs/structure.md` and `docs/coding-guidelines.md` do not exist in this repository; conventions below are derived from `AGENTS.md`, `.ai-toolbox/profile.yml`, `PROJECT_OVERVIEW.md`, `docs/`, `MEMORY.md`, and P0.1/P0.2 commits.

## Tech Stack, Build & Environment

- **Dependencies (`package.json`):**
  - `dependencies`: `react` (`^19.3.1`), `react-dom` (`^19.3.1`).
  - `devDependencies`: `@eslint/js` (`^9.27.0`), `@testing-library/jest-dom` (`^6.6.3`), `@testing-library/react` (`^16.3.0`), `@types/node` (`^22.15.0`), `@types/react` (`^19.1.2`), `@types/react-dom` (`^19.1.2`), `@vitejs/plugin-react` (`^6.3.1`), `eslint` (`^9.27.0`), `eslint-plugin-react-hooks` (`^5.2.0`), `eslint-plugin-react-refresh` (`^0.4.20`), `globals` (`^16.0.0`), `jsdom` (`^26.1.0`), `typescript` (`^5.8.3`), `typescript-eslint` (`^8.33.1`), `vite` (`^8.4.3`), `vitest` (`^5.1.2`).
  - **Missing Supabase packages:** `@supabase/supabase-js` (and `supabase` CLI if local dev/test is desired) is **not installed**. Installing any npm package requires explicit user approval first, followed immediately by `npm ls` and `npm audit` (`AGENTS.md`, `MEMORY.md` `LESSON-001`).
- **NPM Scripts (`package.json`):**
  - `dev`: `vite` (localhost-only by default)
  - `dev:host`: `vite --host` (opt-in LAN preview)
  - `build`: `npm run typecheck && vite build`
  - `test`: `vitest run`
  - `test:watch`: `vitest`
  - `lint`: `eslint .`
  - `typecheck`: `tsc --noEmit -p tsconfig.app.json && tsc --noEmit -p tsconfig.node.json`
- **TypeScript Strictness (`tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`):**
  - `tsconfig.json` delegates via project references to `tsconfig.app.json` (`include: ["src"]`) and `tsconfig.node.json` (`include: ["vite.config.ts"]`).
  - `tsconfig.app.json` enforces `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"noFallthroughCasesInSwitch": true`, `"isolatedModules": true`, `"moduleDetection": "force"`, `"noEmit": true`, `"target": "ES2022"`, `"moduleResolution": "bundler"`, `"jsx": "react-jsx"`, and path alias `"@/*": ["./src/*"]`.
  - Files placed outside `src/` (e.g., a root `tests/` or `supabase/` TS folder) are NOT typechecked by `tsconfig.app.json` unless included or placed under `src/`.
- **Vitest & ESLint Setup (`vite.config.ts`, `src/test/setup.ts`, `eslint.config.js`):**
  - `vite.config.ts` imports `defineConfig` from `"vitest/config"`, resolves `@` -> `./src`, and configures `test: { environment: "jsdom", setupFiles: ["./src/test/setup.ts"] }`. `globals` is NOT enabled (`false` default), so tests must import `describe`, `it`, `expect`, `expectTypeOf`, `vi`, `beforeEach`, `afterEach` explicitly from `"vitest"`.
  - `src/test/setup.ts` imports `"@testing-library/jest-dom/vitest"` and registers `afterEach(() => { cleanup(); })`.
  - `eslint.config.js` ignores `dist/**`, `coverage/**`; applies `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks` (`recommended-latest`), and `eslint-plugin-react-refresh` to `src/**/*.{ts,tsx}` (`globals.browser`), and lints `*.config.{js,ts}` with `globals.node`.
- **Vite Env Handling (`src/vite-env.d.ts`):**
  - Currently contains only `/// <reference types="vite/client" />`.
  - No `.env`, `.env.*`, or `.env.example` exists yet in the repository root. `ImportMetaEnv` in `src/vite-env.d.ts` has no `VITE_SUPABASE_*` declarations yet. Only public client env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` / publishable key) may use `VITE_`; never expose `service_role` keys to `VITE_*`.

## Repository Layout & Conventions

- **Current `src/` Structure:**
  - Root: `src/App.tsx`, `src/App.test.tsx`, `src/main.tsx`, `src/vite-env.d.ts`
  - `src/components/`: `AppShell.tsx`, `AppShell.css`, `AppShell.test.tsx`, `Icons.tsx`
  - `src/hooks/`: `useDeviceMode.ts`, `useDeviceMode.test.ts`
  - `src/lib/`: `appReady.ts`, `appReady.test.ts`, `deviceMode.ts`, `deviceMode.test.ts`, `navigation.ts`
  - `src/styles/`: `tokens.css`
  - `src/test/`: `setup.ts`
  - **Reserved / Not Yet Created Directories:**
    - `src/services/` — Reserved in `docs/api-discovery.md` §1 and `.ai-toolbox/profile.yml` (`api.client_layer: src/services/`) as the Supabase client & API service boundary. Empty/absent today.
    - `src/domain/` — Planned in `docs/implementation-plan.md` for pure domain logic (`P2.1` `rosterCsv.ts`, `P3.1` `scoring.ts`, `P5.3` `csvExport.ts`) and suitable for pure schema/domain type validators. Absent today.
    - `supabase/migrations/` — Configured in `.ai-toolbox/profile.yml` (`database.migrations_dir: supabase/migrations/`) for versioned Postgres/RLS/storage SQL migrations. Absent today.
- **`.gitignore` Rules:**
  - Ignores build/test outputs: `node_modules/`, `dist/`, `dist-ssr/`, `coverage/`, `*.tsbuildinfo`, `*.local`.
  - Ignores env & secrets while permitting example template: `.env`, `.env.*`, `!.env.example`.
  - Ignores private agent/QA/PII assets: `MEMORY.md`, `.ai-toolbox/`, `.qa/`, `test-data/`, `samples/`, `*.heic`, `*.HEIC`, `logs/`, `*.log`, `.DS_Store`, `Thumbs.db`, `.vscode/*` (`!.vscode/extensions.json`), `.idea/`.
- **Existing `tasks/` Convention:**
  - Completed tasks use both a root ledger `tasks/TASK-YYYYMMDD-<3char>.md` and an artifact directory `tasks/TASK-YYYYMMDD-<3char>/` containing `context.md`, `research.md`, and `spec.md` (`TASK-20261215-nmw` for P0.1, `TASK-20261215-jqm` for P0.2).
  - `AGENTS.md` reserves `tasks/pending/` before `@task-logger` mints a `TASK-YYYYMMDD-<3char>` ID (e.g., `tasks/pending/context.md` -> consolidated into `tasks/TASK-YYYYMMDD-<3char>/`).
  - Task ledgers capture `Feature Summary`, `Acceptance Criteria`, `Fail-First RED Test Matrix`, `Out of Scope`, `Fallback Behaviors`, `Relevant Files`, `Technical Schema`, `Planning Artifacts`, `Implementation Notes` (including inlined `MEMORY.md` rules), `Amendments (from Context Bundle)`, `Resolved Open Questions`, `Resolution` (exact RED + GREEN outputs), and `Live Verification`.

## Relevant Files

| File | Why It's Relevant |
|------|------------------|
| `package.json` | Defines installed deps (`react`, `react-dom`, `vitest`, `typescript`, `eslint`), scripts (`test`, `typecheck`, `lint`, `build`), and shows `@supabase/supabase-js` is not yet installed |
| `tsconfig.app.json` | Enforces `strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `@/*` -> `./src/*`, `include: ["src"]` |
| `tsconfig.node.json` | Strict TS config for `vite.config.ts` |
| `vite.config.ts` | Configures `jsdom`, `setupFiles: ["./src/test/setup.ts"]`, `@/` alias, and `globals: false` |
| `eslint.config.js` | Enforces `@eslint/js`, `typescript-eslint`, `react-hooks`, and `react-refresh` across `src/**/*.{ts,tsx}` |
| `src/vite-env.d.ts` | Holds `/// <reference types="vite/client" />`; place to declare `ImportMetaEnv` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) |
| `src/test/setup.ts` | Global `@testing-library/jest-dom/vitest` + `cleanup()` setup for Vitest |
| `.gitignore` | Already blocks `.env`, `.env.*`, `*.local`, `MEMORY.md`, `.ai-toolbox/`, `.qa/`, and allows `!.env.example` |
| `docs/api-discovery.md` | Currently Phase 0 baseline (`0` active endpoints); must be updated for Phase 1 Supabase tables, RLS, storage bucket, and `src/services/` boundary |
| `docs/implementation-plan.md` | Defines `P1.1` deliverable, Tier 2 classification, SQL approval gate, and the 3 mandatory Fail-First RED test areas (§P1.1) |
| `PROJECT_OVERVIEW.md` | Source of truth for v1 Data Model (§6), scoring/key/duplicate/storage retention rules (§4–§8), and single-teacher auth model (§2) |
| `docs/workflow.md` | Details submission lifecycle state machine (§3), 30-day TTL cleanup (§4E), and DB/storage edge cases (§5, including storing 60 readings when `item_count` changes) |
| `src/lib/navigation.ts` | Reference pattern for prototype-safe `Map` lookups (`NAV_ITEM_MAP`) and `Object.freeze` constants |
| `src/lib/deviceMode.ts` | Reference pattern for pure `.ts` module design, dependency-injected environment testing (`detectDeviceMode(env?)`), and `Object.hasOwn()` checks |
| `src/lib/appReady.test.ts` | Reference pattern for explicit `vitest` imports, `expectTypeOf` type tests, and `Object.hasOwn()` assertions |
| `AGENTS.md` | Repo guardrails: branch/commit/push/package/SQL approvals, no machine paths, prototype-safe lookups, explicit Postgres error handling (`23505`, `23503`, `23514`), UTC `timestamptz` parsing |
| `tasks/TASK-20261215-jqm.md` | Reference Tier 1 task ledger format (`P0.2`) showing spec/test/evidence layout |
| `tasks/TASK-20261215-jqm/context.md` | Reference Context Bundle format from `P0.2` |

## Reuse Candidates

- `src/lib/navigation.ts` (`NAV_ITEM_MAP`) & `src/lib/deviceMode.ts` (`Object.hasOwn`, `Object.freeze`, typed `DeviceEnvironment` injection) — Follow the same pure `.ts` module, immutable config, and prototype-safe `Map` / `Object.create(null)` + `Object.hasOwn()` patterns when building Supabase error-code translators (`23505`, `23503`, `23514`), schema constraint validators (`item_count` 1–60, `set` `A`–`D`, `status` enum), and `src/services/` wrappers.
- `src/test/setup.ts` + `src/lib/appReady.test.ts` + `src/lib/deviceMode.test.ts` — Reuse the existing Vitest harness (`jsdom`, `@testing-library/jest-dom/vitest`, explicit `vitest` imports, `expectTypeOf`, and injectable dependency/env stubs) for P1.1 Fail-First RED contract, constraint, delete-protection, and RLS integration tests.
- `.gitignore` — `.env*` / `!.env.example` rules are already configured; add `.env.example` without modifying `.gitignore` env rules.
- Standard Web / TypeScript / Postgres primitives — Prefer built-in Postgres `CHECK`, `UNIQUE`, `FOREIGN KEY ... ON DELETE RESTRICT`, `auth.uid()` / `auth.role()` RLS predicates, and `Map` / `Object.hasOwn` over custom runtime validation libraries (avoid requesting extra npm packages beyond `@supabase/supabase-js` unless genuinely required).

## Patterns to Follow

- **Pure `.ts` vs `.tsx` boundary (`SEED-001`, `eslint.config.js`):** Keep Supabase client initialization, Postgres error mapping, domain schema validators, and `src/services/*` functions in `.ts` files; reserve `.tsx` strictly for React components and TypeScript types (`react-refresh/only-export-components`).
- **Prototype-safe lookups (`SEED-008`, `AGENTS.md`):** See `src/lib/navigation.ts` (`NAV_ITEM_MAP.get(id)`) and `src/lib/deviceMode.ts` (`Object.hasOwn(...)`). Use `Map` or `Object.create(null)` + `Object.hasOwn()` for Postgres error code maps (`23505`, `23503`, `23514`), enum validation (`set`, `status`), and header/QR maps — never `key in obj` or `obj[untrustedKey]`.
- **Fail-First TDD & Explicit `vitest` Imports (`docs/implementation-plan.md`, `src/lib/*.test.ts`):** Import `{ describe, it, expect, expectTypeOf, vi, beforeEach, afterEach }` explicitly from `"vitest"`, restore any stubbed env/globals in `afterEach`, and prove RED failure output before writing implementation code.
- **Database & Package Safety Gates (`AGENTS.md`, `docs/implementation-plan.md`):** Never run `npm install` or execute Supabase SQL migrations/mutations autonomously. Present the exact package list (`@supabase/supabase-js`, etc.) and exact SQL statements (`supabase/migrations/...`) for explicit user confirmation first.
- **Schema vs Workflow Alignment Note for Spec/Contract:** `PROJECT_OVERVIEW.md` §6 lists `students`, `exams`, `answer_keys` (`answers[]` length = `item_count`), and `submissions` (`student_id` nullable with `ON DELETE RESTRICT` to prevent hard-deleting referenced students, `set` `A–D` nullable, `answers[]`, `per_bubble_confidence`, `score_raw`, `score_pct`, `status` in `ok | flagged | resolved | rejected`, `flags[]`, `warped_image_path?`, `exif_captured_at?`), while `docs/workflow.md` line 172 notes storing all 60 raw readings so changing `item_count` later stays safe. `@requirements-engineer` and `@integration-contract` should reconcile exact column types/constraints explicitly in the Phase 1 spec & contract.
- **Strict RLS & Storage Isolation (`PROJECT_OVERVIEW.md` §6, `docs/implementation-plan.md` §P1.1):** Require `authenticated` role on all 4 tables (`students`, `exams`, `answer_keys`, `submissions`) and private `warped-sheets` bucket policies on `storage.objects`; verify `anon` receives 0 rows and `401`/`403` on all operations.

## Current State of `docs/api-discovery.md` & Phase 1 Update Needs

- **Current State (Phase 0 Baseline):**
  - `docs/api-discovery.md` §1 reports `0` active backend endpoints, Supabase Client/Auth/Storage not yet installed/configured, `src/services/` reserved as the client API boundary, and `src/App.tsx` rendering a Phase 0 shell only.
  - `docs/api-discovery.md` §2 lists 5 `PENDING` boundaries (`Supabase Auth`, `Supabase Postgres + RLS`, `Supabase Storage (warped-sheets)`, `Client-Side Web Worker OMR Engine`, `Client-Side Web Worker PDF Compiler`).
  - `docs/api-discovery.md` §3 defines the Missing-API UI Policy (disable control, display clear hint, never silently mock).
- **Required Updates for Phase 1 (`P1.1`):**
  1. Update §1 from Phase 0 baseline to Phase 1 (`P1.1`) active Postgres schema, RLS policies, private `warped-sheets` Storage bucket, and `src/services/` Supabase client/data boundary (noting `P1.2` Auth UI/session flows and `P2+` features remain `PENDING` until their phases).
  2. Document exact Phase 1 schema/table contracts (`students`, `exams`, `answer_keys`, `submissions`), `CHECK`/`UNIQUE`/`FK` (`ON DELETE RESTRICT`) constraints, `warped-sheets` storage bucket configuration & `storage.objects` RLS policies, expected `anon` denial behavior (`0` rows / `401`/`403`), and Postgres error code mappings (`23505`, `23503`, `23514`).
  3. Record client environment contract (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `.env.example`, `src/vite-env.d.ts`) and typed service module boundaries in `src/services/` for `@integration-contract` to consume.

## Anti-Patterns Flagged

- **Unapproved package installs or DB mutations (`AGENTS.md`, `docs/implementation-plan.md`):** Never install `@supabase/supabase-js` or execute `CREATE TABLE` / `ALTER TABLE` / `INSERT` / `UPDATE` / `DELETE` / migrations against Supabase without explicit user confirmation of the exact packages/SQL.
- **Exposing `service_role` keys to Vite (`VITE_*`):** Never prefix Supabase admin/service-role keys with `VITE_` or embed them in `src/` or `.env.example`.
- **Direct `auth.users` SQL seeding pitfalls (`MEMORY.md` `SEED-009`):** Never seed teacher users via raw `INSERT INTO auth.users` with `NULL` token columns or bare `ON CONFLICT (email)`.
- **Silent DB errors or client-only guards (`MEMORY.md` `SEED-010`, `AGENTS.md`):** Never rely solely on UI validation for `item_count`, `set`, `status`, `qr_value` uniqueness, or student deletion; enforce Postgres `CHECK` / `UNIQUE` / `ON DELETE RESTRICT` + RLS and handle `23505`, `23503`, `23514` explicitly.
- **Timezone-skewed `timestamptz` parsing (`MEMORY.md` `SEED-010`, `AGENTS.md`):** Never slice/parse `timestamptz` in local timezone for date comparisons or TTL checks; use UTC getters or `.slice(0, 10)` on ISO UTC strings.
- **Raw prototype-chain lookups (`MEMORY.md` `SEED-008`, `AGENTS.md`):** Never use `key in obj` or `obj[untrustedKey]` on error code maps, enums, or dynamic keys.
- **Absolute machine paths or PII in tracked files (`MEMORY.md` `SEED-012`, `AGENTS.md`):** Never commit `/home/...`, `/Users/...`, secrets, or real student data in tracked files, fixtures, or `tasks/TASK-*.md`.
- **Vitest implicit globals (`vite.config.ts`):** Never omit explicit `vitest` imports in test files (`globals` is `false`).
- **Missing `@` path resolution / `tsconfig.app.json` scope:** Keep TypeScript modules and tests inside `src/` so `npm run typecheck` and `eslint .` cover them automatically.

## MEMORY.md Notes

> Exhaustive extraction from `MEMORY.md` for all downstream agents (`@requirements-engineer`, `@integration-contract`, `@task-logger`, `@fullstack-developer`, `@release-manager`, `@validator-agent`). Downstream agents MUST NOT re-open `MEMORY.md`.

- **SEED-001 (`Vite React Fast Refresh Exports`):** Exporting non-component runtime functions or constants from `.tsx` files violates ESLint `react-refresh/only-export-components`. Keep `.tsx` exports limited to React components and TypeScript types; put shared helpers/constants/clients/services in `.ts` modules.
- **SEED-002 (`Single Presentational Source of Truth & Rules of Hooks`):** Never duplicate JSX between editor and read-only views (share one pure presentational renderer like `MarkedSheetView`), and always declare all React hooks unconditionally at the top of components before any early returns.
- **SEED-003 (`Hoist Fallback Literals & Declaration Order`):** Hoist empty fallback collections (`const EMPTY_ITEMS = []`) to module scope instead of inline `?? []` / `?? {}` in render bodies, and declare helper callbacks above hooks that reference them.
- **SEED-004 (`Scoped Blob/Object URL Cleanup`):** Track `URL.createObjectURL()` references per invocation/item and revoke only that invocation's URLs on unmount/error (never call a global `revokeAll()` inside concurrent error/abort handlers).
- **SEED-005 (`CacheStorage & Secure Context Guard`):** Guard any `CacheStorage` or Service Worker usage with `typeof window !== "undefined" && "caches" in window` and degrade gracefully on HTTP LAN origins (`http://<LAN-IP>:<port>`).
- **SEED-006 (`Async Event Re-entrancy, Keyboard Modal Guards & Scroll Lock`):** Guard overlapping async event handlers with a monotonic `attemptIdRef`; suppress global keyboard shortcuts when modals/drawers are open; use `overflow-x: clip` (never `overflow-x: hidden` + `overscroll-behavior: none`) on `html`/`body`.
- **SEED-007 (`Queue Drain Re-entrancy & Parse Failure Safety`):** Slice only the processed prefix (`queue.slice(snapshotCount)`) after async flushes; abort without writing on malformed JSON or unexpected payload shapes (never fall back to `{}` and overwrite remote state).
- **BUG-002 (`AppShell Frosted Glass Stacking Context & Mockup Stage Wrapper`):** Never port prototype `.app-stage` centering wrappers into production layout shells; assign explicit stacking-context `z-index` layers when sibling containers hold tooltips/dropdowns/drawers next to `backdrop-filter` `.glass-card` layers, and verify on >=1440px viewports.
- **SEED-008 (`Prototype-Safe Map Lookups & Open Redirects`):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for CSV headers, QR values, and enum/error-code maps (never `key in obj` or `obj[untrustedKey]`); validate post-login redirects (`url.startsWith("/") && !url.startsWith("//")`).
- **BUG-001 (`Repo Bootstrap / Favicon & CSP`):** Preserve `<link rel="icon" href="data:," />` in `index.html` to prevent dev 404 console errors; before enabling strict CSP headers (e.g. Phase 6 `vercel.json`), either allow `data:` in `img-src` or replace with a static favicon under `public/` served from `'self'`.
- **SEED-009 (`Direct auth.users Seeding & GoTrue NULL Scanner` — CRITICAL for Phase 1):** Inserting directly into `auth.users` via SQL left token columns (`confirmation_token`, `recovery_token`, etc.) as `NULL`, crashing GoTrue login with 500 (`converting NULL to string is unsupported`), missed `auth.identities`, and `ON CONFLICT (email)` failed with Postgres `42P10` due to Supabase's partial unique index (`WHERE is_sso_user = false`). Provision the v1 single teacher account via Supabase Dashboard or Admin API; if ever scripted in SQL, set all token columns to `''`, insert matching `auth.identities`, and use explicit existence checks instead of bare `ON CONFLICT (email)`.
- **SEED-010 (`Postgres Constraints, Server Guards & timestamptz Parsing` — CRITICAL for P1.1):** Unhandled `UNIQUE` (`23505`) errors surface raw DB failures, client-only UI locks can be bypassed, and splitting `timestamptz` strings causes local timezone off-by-one dates. Mirror UI guards with Supabase RLS + `CHECK`/`FK` constraints; catch Postgres `23505` (unique), `23503` (foreign key / delete guard), `23514` (check constraint) explicitly; enforce optimistic updates atomically in `.eq()` predicates; parse `timestamptz` using UTC getters or `.slice(0, 10)`.
- **SEED-011 (`Vercel Env Redeploys, Public API Protection & GH Actions Secret Safety`):** Redeploy after Vercel env edits; bind GitHub Actions secrets via step `env:` and reference `"$VAR"` (never `${{ secrets.* }}` inline in bash `run:`); use `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>` for PR body updates.
- **SEED-012 (`Public Repo Path Hygiene & Task Evidence Commits`):** Always use repository-relative paths inside tracked docs, code, tests, and `tasks/` artifacts (never `/home/...` or `/Users/...`); include `@live-verifier`'s final `tasks/TASK-*.md` update in the pre-PR commit.
- **LESSON-001 (`Dependency & Dev-Server Security` — CRITICAL for P1.1):** Run `npm ls` and `npm audit` immediately after installing or upgrading any dependency, and keep `"dev"` localhost-only (use `"dev:host"` only for explicit LAN device previews).
- **LESSON-002 (`Project-Tracker Handover Prompt Timing`):** Only emit the project-tracker Handover Prompt *after* the PR has been merged into `develop`/`main` so it includes the final merged commit SHA and confirmed merge status.
