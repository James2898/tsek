<Spec — P0.1 Repo Bootstrap & TDD Harness>

## Feature Summary
Bootstrap the greenfield Tsek Grade frontend repository at the repository root on branch `feature/p0-1-bootstrap` (branched off `develop`) with a minimal Vite + React + TypeScript scaffold, strict TypeScript configuration, `@/` path alias resolution, a Vitest + React Testing Library TDD harness, an ESLint v9 flat configuration enforcing React Hooks and React Fast Refresh rules, baseline documentation (`docs/api-discovery.md` and `CHANGELOG.md`), and a minimal `App` shell + `appReady` module. Package installation is gated behind explicit user approval of the exact npm package list, and implementation follows strict Fail-First TDD (`RED` assertion/typecheck failures logged before production exports/UI exist, followed by minimal `GREEN` implementation).

## Package Approval Gate (Exact npm Package List)
Per `docs/implementation-plan.md` §1.4 and the user Package Approval Guard, `npm install` MUST NOT run until the user explicitly confirms this exact package list:

### Runtime `dependencies` (2 packages)
- `react` (`^19.1.0`) — React UI runtime
- `react-dom` (`^19.1.0`) — React DOM renderer

### Development `devDependencies` (16 packages)
- `vite` (`^6.3.5`) — Dev server (`--host`) and production bundler
- `@vitejs/plugin-react` (`^4.5.0`) — Vite React JSX transform and Fast Refresh integration
- `typescript` (`^5.8.3`) — TypeScript compiler for strict typechecking
- `@types/node` (`^22.15.0`) — Node built-in types (`node:url`) for `vite.config.ts`
- `@types/react` (`^19.1.2`) — TypeScript definitions for `react`
- `@types/react-dom` (`^19.1.2`) — TypeScript definitions for `react-dom`
- `vitest` (`^3.1.3`) — Unit and component test runner (`test`, `test:watch`)
- `jsdom` (`^26.1.0`) — DOM environment for Vitest component tests
- `@testing-library/react` (`^16.3.0`) — React component testing utilities (`render`, `screen`, `cleanup`)
- `@testing-library/jest-dom` (`^6.6.3`) — DOM assertion matchers (`@testing-library/jest-dom/vitest`)
- `eslint` (`^9.27.0`) — Linter CLI (`lint`)
- `@eslint/js` (`^9.27.0`) — ESLint core JavaScript recommended ruleset
- `globals` (`^26.1.0`) — Browser and Node global definitions for ESLint flat config
- `typescript-eslint` (`^8.33.1`) — TypeScript ESLint parser and recommended ruleset
- `eslint-plugin-react-hooks` (`^5.2.0`) — Enforces React Rules of Hooks (`MEMORY.md` SEED-002)
- `eslint-plugin-react-refresh` (`^0.4.20`) — Enforces `react-refresh/only-export-components` (`MEMORY.md` SEED-001)

> Excluded intentionally for P0.1: `@supabase/supabase-js`, `opencv.js`, `zxing-wasm`, `pdf-lib`, HEIC decoders, CSS frameworks, icon libraries, and routing packages (deferred to P0.2 and Phases 1-6).

## Acceptance Criteria
1. **AC-1 (Git Branch & Scope Hygiene):** Work runs on branch `feature/p0-1-bootstrap` branched off `develop`. Existing repository files (`PROJECT_OVERVIEW.md`, `AGENTS.md`, `docs/implementation-plan.md`, `preview/ui-draft-login-home.html`, `MEMORY.md`, `.ai-toolbox/`) remain intact and unmodified. No `git push` is executed without explicit user confirmation, and commit author email is `46589755+James2898@users.noreply.github.com`.
2. **AC-2 (Package Approval Gate & Lean Manifest):** `package.json` is created at the repository root with `"private": true`, `"type": "module"`, and only the approved P0.1 `dependencies` and `devDependencies` listed above. `npm install` executes only after explicit user confirmation, generating `package-lock.json`.
3. **AC-3 (Required npm Scripts):** `package.json` defines these exact scripts:
   - `"dev": "vite --host"` (binds `0.0.0.0` so both Local and LAN Network preview URLs work)
   - `"build": "npm run typecheck && vite build"` (typechecks before emitting `dist/`)
   - `"test": "vitest run"` (single non-interactive test run)
   - `"test:watch": "vitest"` (watch mode)
   - `"lint": "eslint ."` (lints repository files)
   - `"typecheck": "tsc --noEmit -p tsconfig.app.json && tsc --noEmit -p tsconfig.node.json"` (checks both app and Node/Vite configs with strict mode and zero emitted artifacts)
4. **AC-4 (TypeScript Strict Mode & `@/` Path Alias):** `tsconfig.json`, `tsconfig.app.json`, and `tsconfig.node.json` are configured at the repository root with `"strict": true`, `"noUnusedLocals": true`, `"noUnusedParameters": true`, `"noFallthroughCasesInSwitch": true`, `"noEmit": true`, and `"paths": { "@/*": ["./src/*"] }` in `tsconfig.app.json`. `vite.config.ts` resolves `@` via cross-platform `fileURLToPath(new URL("./src", import.meta.url))` so Vite builds and Vitest tests share the identical `@/` -> `src/` alias.
5. **AC-5 (Vitest + React Testing Library Harness):** `vite.config.ts` configures Vitest with `environment: "jsdom"` and `setupFiles: ["./src/test/setup.ts"]`. `src/test/setup.ts` imports `@testing-library/jest-dom/vitest` and registers `afterEach(() => { cleanup(); })` using `vitest` and `@testing-library/react` for isolated DOM tests without requiring Vitest `globals: true`. `src/vite-env.d.ts` contains `/// <reference types="vite/client" />`.
6. **AC-6 (ESLint Flat Config & React Guardrails):** `eslint.config.js` uses ESLint v9 flat config ignoring `dist/` and `coverage/`, extending `@eslint/js` recommended and `typescript-eslint` recommended rules, enabling `eslint-plugin-react-hooks` recommended rules and `eslint-plugin-react-refresh` `react-refresh/only-export-components`, with browser globals for `src/**/*.{ts,tsx}` and Node globals for config files. `npm run lint` exits `0` with zero errors or warnings.
7. **AC-7 (`appReady` Non-TSX Module & Minimal App Shell):**
   - `src/lib/appReady.ts` exports `export const appReady: boolean = true;` (kept in `.ts` per `MEMORY.md` SEED-001 so `.tsx` files export only React components and types).
   - `index.html` defines a valid HTML5 document with `<title>Tsek Grade</title>`, `<div id="root"></div>`, and `<script type="module" src="/src/main.tsx"></script>`.
   - `src/main.tsx` mounts `<StrictMode><App /></StrictMode>` into `#root` with an explicit null guard on `document.getElementById("root")` (throwing a descriptive `Error` if absent).
   - `src/App.tsx` exports only the `App` component, imports `appReady` from `@/lib/appReady`, and renders `<main data-ready={appReady}>` with `<h1>Tsek Grade</h1>` and a minimal bootstrap status message (zero P0.2 design tokens, AppShell, icon rail, or routing).
8. **AC-8 (Fail-First RED -> GREEN Evidence):** Before writing the production `appReady` export and `App` heading content, `npm test` and `npm run typecheck` execute and fail RED on genuine assertion and TypeScript diagnostics (not broken runner or missing files), logged in the task file. After minimal implementation, `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` all pass GREEN with exit code `0`.
9. **AC-9 (API Discovery Baseline):** `docs/api-discovery.md` documents the Phase 0 baseline: zero backend endpoints or Supabase clients are shipped yet, `src/services/` is reserved as the client API layer (aligned with `.ai-toolbox/profile.yml`), planned boundaries from `PROJECT_OVERVIEW.md` §7 (Supabase Auth/Postgres/Storage, Web Worker WASM engines) are marked `PENDING` for Phases 1-4, and missing-API UI policy is recorded (disabled controls + explanatory hint; never silent mocks).
10. **AC-10 (`CHANGELOG.md` Baseline):** `CHANGELOG.md` exists at the repository root in Keep a Changelog format with an `[Unreleased]` section recording the P0.1 bootstrap, TDD harness, lint/typecheck setup, and `docs/api-discovery.md`.
11. **AC-11 (Repo & Public Privacy Hygiene):** `.gitignore` ignores `node_modules/`, `dist/`, `coverage/`, `*.tsbuildinfo`, `.env*` (preserving `!.env.example` if present), `MEMORY.md`, `.ai-toolbox/`, and `.qa/`. Zero absolute local paths (`/home/...`, `/Users/...`), zero student PII, and zero secrets appear in any tracked file or `tasks/TASK-*.md` entry (`MEMORY.md` SEED-012).
12. **AC-12 (Live Dev Server & Post-Task Profile Reminder):** `npm run dev` starts Vite bound to `0.0.0.0` (`--host`) and prints Local (`http://localhost:<port>`) and Network (`http://<LAN-IP>:<port>`) URLs. After P0.1 completes, remind the user to run `/setup-profile --update` to populate `commands.*` and `environments.local_url`.

## Fail-First TDD Test Matrix
| Case ID | Target & Command | Pre-Implementation Setup (RED State) | Expected RED Failure (Exact Reason) | Minimal Implementation (GREEN State) | Expected GREEN Outcome |
|---|---|---|---|---|---|
| TDD-1 | `src/lib/appReady.test.ts` via `npm test` | `src/lib/appReady.ts` starts as `export {};` (no `appReady` export yet). Test imports `* as appModule from "@/lib/appReady"` and asserts `expect(Object.hasOwn(appModule, "appReady") ? (appModule as { appReady?: unknown }).appReady : undefined).toBe(true)`. | Vitest boots, resolves `@/lib/appReady`, runs test, and fails with `AssertionError: expected undefined to be true`. | `src/lib/appReady.ts` exports `export const appReady: boolean = true;`. | `npm test` passes canary assertion (`1 passed`). |
| TDD-2 | `src/App.test.tsx` via `npm test` | `src/App.tsx` starts as `export function App() { return <main />; }`. Test renders `<App />` and asserts `screen.getByRole("heading", { name: /tsek grade/i })` is in document and `screen.getByRole("main")` has `data-ready="true"`. | Vitest + `jsdom` + RTL + `jest-dom` execute and fail with `TestingLibraryElementError: Unable to find an accessible element with the role "heading"`. | `src/App.tsx` imports `appReady` from `@/lib/appReady` and renders `<main data-ready={appReady}><h1>Tsek Grade</h1>...</main>`. | `npm test` passes all `App` component assertions. |
| TDD-3 | `npm run typecheck` (`tsc --noEmit`) | Run typecheck while `src/lib/appReady.ts` is `export {};` with a consumer/probe importing `{ appReady } from "@/lib/appReady"` and passing a string to a `(flag: boolean) => boolean` signature. | `tsc` exits non-zero with `TS2305` (missing `appReady` member on `@/lib/appReady`) and `TS2345` (strict mode rejects `string` for `boolean`). | Export `appReady: boolean = true`, remove invalid probe, and verify compile types in `src/lib/appReady.test.ts` via `expectTypeOf(appReady).toEqualTypeOf<boolean>()` and `expectTypeOf<"bad">().not.toEqualTypeOf<boolean>()`. | `npm run typecheck` exits `0` across both `tsconfig.app.json` and `tsconfig.node.json`. |
| TDD-4 | `npm run lint` | Verify ESLint flat config catches hooks/refresh rules (`MEMORY.md` SEED-001/SEED-002). | Non-component exports in `.tsx` or lint violations fail `npm run lint`. | Keep `appReady` in `.ts` and only `App` in `src/App.tsx`. | `npm run lint` exits `0` with zero warnings or errors. |
| TDD-5 | `npm run build` & `npm run dev` | Run production build and dev server check after GREEN unit/type/lint checks. | Fails if `@/` alias, strict TS, or Vite entry fails. | Complete `index.html`, `src/main.tsx`, `src/App.tsx`, `src/lib/appReady.ts`. | `npm run build` emits `dist/` cleanly; `npm run dev` binds `0.0.0.0` and prints Local + Network URLs. |

## Out of Scope
- P0.2 UI design system tokens, Warm Sand & Burnt Amber frosted-glass backgrounds, `AppShell`, left icon rail, `useDeviceMode`, and Login/Home screen styling (`preview/ui-draft-login-home.html`).
- Supabase client setup (`@supabase/supabase-js`), authentication flows, Postgres migrations/RLS, Storage buckets, and `.env.local` values.
- Client-side CV/PDF/QR engines (`opencv.js`, `zxing-wasm`, `pdf-lib`, HEIC decoder, Web Worker setup) and `layouts/zg60.json`.
- Domain API service modules inside `src/services/` (folder reserved and documented in `docs/api-discovery.md` only).
- Running `npm install` before explicit user approval of the Package Approval Gate.
- Running `git push` or executing `/setup-profile --update` automatically (user reminder only after completion).

## Fallback Behaviors
- Zero backend endpoints or WASM engines are shipped in P0.1 (`docs/api-discovery.md` marks all Phase 1-4 boundaries as `PENDING`).
- P0.1 renders only a minimal readiness shell (`App` + `appReady`) with no API-dependent actions; any future UI action whose backend/WASM boundary is `MISSING` or `PENDING` must render disabled with an explanatory hint rather than silently mocking responses.

## Resolved Ambiguities
- `appReady` module placement -> Place in `src/lib/appReady.ts` (not `src/App.tsx`) per `MEMORY.md` SEED-001 (`react-refresh/only-export-components` forbids non-component exports in `.tsx`).
- Dev server host binding -> `"dev": "vite --host"` per `docs/implementation-plan.md` §3 and `AGENTS.md` (exposes Local and Network LAN preview URLs).
- Per-test DOM cleanup without Vitest globals -> `src/test/setup.ts` imports `@testing-library/jest-dom/vitest` and calls `afterEach(() => { cleanup(); })` explicitly so tests stay isolated without enabling `globals: true`.
- TypeScript checking without `.tsbuildinfo` drift -> `"typecheck": "tsc --noEmit -p tsconfig.app.json && tsc --noEmit -p tsconfig.node.json"` works uniformly across TS 5.x versions and matches `npm run build`.
- Scaffold in non-empty repo -> Write P0.1 root files cleanly (or stage via `/tmp/`) without overwriting existing repo docs, `preview/`, `MEMORY.md`, or `.ai-toolbox/`.
- Package Approval Gate vs Fail-First TDD order -> Obtain user confirmation on the exact npm package list first, install packages + test harness configs next, capture RED failures against stubbed `appReady`/`App`, then implement minimally to turn GREEN.
</Spec — P0.1 Repo Bootstrap & TDD Harness>
