# Changelog

All notable changes to **Tsek Grade** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] — 2026-12-15

### Added
- **P0.1 Repo Bootstrap & TDD Harness** (`TASK-20261215-nmw`)
  - Initialized Vite 8 (`vite@^8.4.3`) + React 19 (`react@^19.3.1`, `react-dom@^19.3.1`) + TypeScript 5.8 (`strict: true`) project scaffold (`package.json`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `index.html`, `src/main.tsx`, `src/vite-env.d.ts`).
  - Configured `@/` -> `src/` path alias consistently across TypeScript (`tsconfig.app.json`) and Vite/Vitest (`vite.config.ts`).
  - Set up Vitest 5 (`vitest@^5.1.2`) + `jsdom` + React Testing Library + `@testing-library/jest-dom` TDD harness (`src/test/setup.ts`) with fail-first canary tests (`src/lib/appReady.test.ts`, `src/App.test.tsx`).
  - Configured ESLint v9 flat config (`eslint.config.js`) with `@eslint/js`, `typescript-eslint`, `eslint-plugin-react-hooks`, and `eslint-plugin-react-refresh`.
  - Added minimal `src/lib/appReady.ts` module and `src/App.tsx` readiness shell.
  - Added secure default `"dev": "vite"` (localhost) alongside opt-in `"dev:host": "vite --host"` for LAN/mobile device previews, plus `build`, `test`, `test:watch`, `lint`, and `typecheck` scripts.
  - Added Phase 0 API discovery baseline (`docs/api-discovery.md`) and appended `coverage/` and `*.tsbuildinfo` to `.gitignore`.
  - Affected files: `.gitignore`, `CHANGELOG.md`, `docs/api-discovery.md`, `eslint.config.js`, `index.html`, `package.json`, `package-lock.json`, `src/App.tsx`, `src/App.test.tsx`, `src/lib/appReady.ts`, `src/lib/appReady.test.ts`, `src/main.tsx`, `src/test/setup.ts`, `src/vite-env.d.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `vite.config.ts`
