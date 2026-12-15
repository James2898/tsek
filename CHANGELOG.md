# Changelog

All notable changes to **Tsek Grade** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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
