# Research Notes: P0.2 — Sand/Amber Frosted Design System & Device Capability Guard

## Open Questions
- **Blocking**: None — all product behavior, color tokens, rail layout, banner wording, and capability gating rules are resolved from the PM-inlined specs (`docs/implementation-plan.md §P0.2`, `PROJECT_OVERVIEW.md §2 & §7`, `docs/workflow.md §1 & §5`, `preview/ui-draft-login-home.html`) and `MEMORY.md`.
- **Pending Reconciliation (to resolve via `tasks/TASK-NNN/context.md` during `@task-logger`)**:
  - Exact repository-relative paths under `src/` for `tokens.css`, `useDeviceMode.ts`, `AppShell.tsx`, icon rail component, and test files → Pending reconciliation against `context.md` "File Map".
  - Installed test utilities and DOM environment in `package.json` / Vitest config (`jsdom` / `happy-dom` / `@testing-library/react`) → Pending reconciliation against `context.md` "Tech Stack".
  - Current `index.html` head tags (`Plus Jakarta Sans` link and favicon tag from `BUG-001`) and `src/main.tsx` stylesheet import order → Pending reconciliation against `context.md` "Patterns to Follow".
  - Installed icon package availability vs. zero-dependency inline SVGs matching `preview/ui-draft-login-home.html` → Pending reconciliation against `context.md` `package.json`.
  - Exact package scripts for unit tests, lint (`react-refresh/only-export-components`), typecheck, and build → Pending reconciliation against `context.md` "Verification Commands".

## Memory & Guardrail Findings (`MEMORY.md` & Repo Rules)
- **SEED-001 (`Vite React Fast Refresh Exports`)**: Put `useDeviceMode`, `detectDeviceMode`, and shared constants in `.ts` modules; keep `.tsx` exports strictly limited to React components and TypeScript types.
- **SEED-002 (`Single Presentational Source of Truth & Rules of Hooks`)**: Declare all React hooks unconditionally at the top of `AppShell` and child components before any conditional rendering or early returns.
- **SEED-003 (`Hoist Fallback Literals & Declaration Order`)**: Hoist fallback array/object literals to module scope and declare callbacks before hooks referencing them.
- **SEED-006 (`Scroll Lock`)**: Use `overflow-x: clip` on `html`/`body` (never `overflow-x: hidden` paired with `overscroll-behavior: none`) so vertical scrolling never locks.
- **SEED-008 (`Prototype-Safe Map Lookups`)**: Use `Map` or `Object.create(null)` + `Object.hasOwn()` for rail navigation item lookups and badge/button variant maps.
- **BUG-001 (`Favicon & CSP`)**: Preserve `<link rel="icon">` in `index.html` to prevent dev-mode 404 console errors.
- **SEED-012 (`Public Repo Path Hygiene`)**: Use repository-relative paths only inside tracked files, `tasks/`, and test files—never `/home/...` or `/Users/...`.
- **LESSON-001 & Package Guard**: Do not install new dependencies without explicit user permission; keep `"dev"` localhost-only (`"dev:host"` used only for opt-in LAN previews).
- **SDD + Fail-First TDD Discipline**: Author and run failing tests covering all P0.2 capability and gating assertions (RED) prior to writing implementation code (GREEN), recording exact outputs in the task log.
