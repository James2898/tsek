# Changelog

All notable changes to **Tsek Grade** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] — 2026-12-16

### Added
- **P1.1 Supabase Schema, RLS Policies & Storage Bucket** (`TASK-20261215-q20`)
  - Added versioned Postgres migration `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` creating `public.students`, `public.exams`, `public.answer_keys`, and `public.submissions` with UUID primary keys, `timestamptz` defaults, hardened `public.set_updated_at()` (`SET search_path = ''`, `pg_catalog.now()`) `BEFORE UPDATE` triggers, `CHECK` bounds (`layout='zg60'`, `item_count 1..60`, `set A..D`, `answer_keys.answers` 1-D `1..60` subset of `A..D`, `submissions.answers` 1-D length `60`, `score_raw 0..60`, `score_pct 0..100`, non-blank text checks), `UNIQUE` constraints (`students.qr_value`, `answer_keys (exam_id, "set")`), `ON DELETE RESTRICT` (`submissions.student_id`), `ON DELETE CASCADE` (`exam_id`), and 7 performance/partial indexes.
  - Enabled RLS on all 4 core tables, revoked all `anon` table privileges, provisioned `TO authenticated` CRUD policies, and created the private `warped-sheets` Storage bucket (`public = false`, `2097152` byte limit, `image/jpeg` only) with `TO authenticated` `storage.objects` policies.
  - Installed `@supabase/supabase-js@2.120.0` (0 audit vulnerabilities) and implemented zero-dependency client service modules in `src/services/`: typed `Database` schema map (`database.types.ts`), fail-fast Supabase client factory (`supabaseClient.ts` + `ImportMetaEnv` in `src/vite-env.d.ts`), prototype-safe entity validators (`schemaValidators.ts`), SQLSTATE (`23505`, `23503`, `23514`, `42501`) / PostgREST / Storage error mapper (`postgresErrors.ts`), and strict UTC `timestamptz` utilities (`timestamps.ts`).
  - Added fail-first Vitest unit and live Supabase integration test suites (`src/services/*.test.ts`), `.env.example`, updated `docs/api-discovery.md` for Phase 1 `P1.1`, and marked `P1.1` complete in `docs/implementation-plan.md`.
  - Affected files: `.env.example`, `CHANGELOG.md`, `docs/api-discovery.md`, `docs/implementation-plan.md`, `package.json`, `package-lock.json`, `src/services/database.types.ts`, `src/services/postgresErrors.ts`, `src/services/postgresErrors.test.ts`, `src/services/schemaValidators.ts`, `src/services/schemaValidators.test.ts`, `src/services/supabaseClient.ts`, `src/services/supabaseClient.test.ts`, `src/services/supabaseRls.integration.test.ts`, `src/services/supabaseStudentRestrict.integration.test.ts`, `src/services/timestamps.ts`, `src/services/timestamps.test.ts`, `src/vite-env.d.ts`, `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql`

## [Unreleased] — 2026-12-15

### Added
- **P0.2 Sand/Amber Frosted Design System & Device Capability Guard** (`TASK-20261215-jqm`)
  - Added Option 3 Sand & Amber frosted-glass CSS tokens, 4-layer canvas gradient, `Plus Jakarta Sans` typography (with system font fallback and preserved `data:,` favicon in `index.html`), `:focus-visible` focus rings, `overflow-x: clip` scroll hygiene, and shared UI primitives (`.glass-card`, `.btn*`, `.pill*`, `.alert-banner*`, `.mobile-banner`) in `src/styles/tokens.css`, imported in `src/main.tsx`.
  - Implemented pointer/platform capability detection (`detectDeviceMode`, `isMobileDevice` in `src/lib/deviceMode.ts`) and React hook (`useDeviceMode` in `src/hooks/useDeviceMode.ts`) subscribing to `window.matchMedia` `'change'` events with unmount cleanup and missing-global safety, preserving desktop mode on narrow split-screen windows (`768px`) and touchscreen laptops with fine pointers while locking touch-only mobile/tablet browsers to `mobile-readonly`.
  - Built `AppShell` (`src/components/AppShell.tsx`, `src/components/AppShell.css`), typed prototype-safe navigation (`src/lib/navigation.ts`), and inline 24x24 SVG icons (`src/components/Icons.tsx`) featuring a `56px` left icon rail on desktop (converting to a bottom pill bar in `mobile-readonly`), zero duplicate top pill nav, mobile read-only notice banner, and capability-gated desktop controls.
  - Integrated `AppShell` and `useDeviceMode` into `src/App.tsx` with Phase 0 placeholder sections, non-blocking Phase 1–5 action hints, `data-ready` continuity, and zero fabricated student PII.
  - Added fail-first Vitest & Testing Library unit/component/integration tests (`src/lib/deviceMode.test.ts`, `src/hooks/useDeviceMode.test.ts`, `src/components/AppShell.test.tsx`, `src/App.test.tsx`) and marked P0.1 and P0.2 complete in `docs/implementation-plan.md`.
  - Affected files: `CHANGELOG.md`, `docs/implementation-plan.md`, `index.html`, `src/App.tsx`, `src/App.test.tsx`, `src/components/AppShell.css`, `src/components/AppShell.tsx`, `src/components/AppShell.test.tsx`, `src/components/Icons.tsx`, `src/hooks/useDeviceMode.ts`, `src/hooks/useDeviceMode.test.ts`, `src/lib/deviceMode.ts`, `src/lib/deviceMode.test.ts`, `src/lib/navigation.ts`, `src/main.tsx`, `src/styles/tokens.css`
- **P0.1 Repo Bootstrap & TDD Harness** (`TASK-20261215-nmw`)
  - Initialized Vite 8 (`vite@^8.4.3`) + React 19 (`react@^19.3.1`, `react-dom@^19.3.1`) + TypeScript 5.8 (`strict: true`) project scaffold (`package.json`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `index.html`, `src/main.tsx`, `src/vite-env.d.ts`).
  - Configured `@/` -> `src/` path alias consistently across TypeScript (`tsconfig.app.json`) and Vite/Vitest (`vite.config.ts`).
  - Set up Vitest 5 (`vitest@^5.1.2`) + `jsdom` + React Testing Library + `@testing-library/jest-dom` TDD harness (`src/test/setup.ts`) with fail-first canary tests (`src/lib/appReady.test.ts`, `src/App.test.tsx`).
  - Configured ESLint v9 flat config (`eslint.config.js`) with `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, and `eslint-plugin-react-refresh`.
  - Added minimal `src/lib/appReady.ts` module and `src/App.tsx` readiness shell.
  - Added secure default `"dev": "vite"` (localhost) alongside opt-in `"dev:host": "vite --host"` for LAN/mobile device previews, plus `build`, `test`, `test:watch`, `lint`, and `typecheck` scripts.
  - Added Phase 0 API discovery baseline (`docs/api-discovery.md`) and appended `coverage/` and `*.tsbuildinfo` to `.gitignore`.
  - Affected files: `.gitignore`, `CHANGELOG.md`, `docs/api-discovery.md`, `eslint.config.js`, `index.html`, `package.json`, `package-lock.json`, `src/App.tsx`, `src/App.test.tsx`, `src/lib/appReady.ts`, `src/lib/appReady.test.ts`, `src/main.tsx`, `src/test/setup.ts`, `src/vite-env.d.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `vite.config.ts`
