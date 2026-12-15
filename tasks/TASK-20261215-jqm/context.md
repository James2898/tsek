# Context Bundle: TASK-20261215-jqm — P0.2 Sand/Amber Frosted Design System & Device Capability Guard

## Tech Stack & Environment
- **Framework / Build:** React + Vite + TypeScript (`tsconfig.app.json`, `vite.config.ts` with `@` -> `./src` alias)
- **Test Runner:** `vitest@^5.1.2`, `@testing-library/react`, `@testing-library/jest-dom/vitest`, `jsdom@^26.1.0` (`vite.config.ts` sets `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]`, `globals: false` — tests must use explicit `vitest` imports)
- **Linting:** ESLint (`eslint.config.js` with `react-refresh/only-export-components`)
- **Packages:** Zero new npm packages approved for this task — implement with native CSS custom properties/primitives and lightweight inline 24x24 SVGs matching `preview/ui-draft-login-home.html`
- **Backend / API:** N/A (Tier 1; `docs/api-discovery.md` confirms 0 active backend endpoints in Phase 0)

## Relevant Files

| File | Purpose |
|------|---------|
| `index.html` | Preserve `<link rel="icon" href="data:," />` (BUG-001); add Google Fonts preconnect + stylesheet `<link>` for `Plus Jakarta Sans` (`400;500;600;700`) with system fallback |
| `src/main.tsx` | Import `./styles/tokens.css` before `App` |
| `src/lib/appReady.ts` | Existing P0.1 app readiness helper (`data-ready={appReady}` continuity) |
| `src/App.tsx` | Wrap workspace shell with `AppShell` + `useDeviceMode`, retain `data-ready={appReady}` and accessible heading `Tsek Grade`, render clean Phase 0 placeholder workspace cards with desktop-only vs shared read-only gating and zero fabricated student PII |
| `src/App.test.tsx` | Existing P0.1 smoke test; extend/maintain alongside new P0.2 test suites |
| `src/styles/tokens.css` | New: Option 3 Sand & Amber `:root` custom properties, 4-layer canvas gradient, base typography, `overflow-x: clip`, shared frosted primitives (`.glass-card`, `.btn` variants, `.pill` variants, `.alert-banner`, `.mobile-banner`, `:focus-visible`) |
| `src/lib/deviceMode.ts` | New: pure capability detection (`detectDeviceMode`, `isMobileDevice`, `DeviceMode = 'desktop' | 'mobile-readonly'`, `DeviceModeState`) in a `.ts` module |
| `src/hooks/useDeviceMode.ts` | New: React hook subscribing to `window.matchMedia` pointer/hover `'change'` events with unmount cleanup and `jsdom`/SSR guards in a `.ts` module |
| `src/lib/navigation.ts` | New: typed rail navigation definitions (`NavItemId`) and prototype-safe `Map` / `Object.create(null)` lookup helpers |
| `src/components/Icons.tsx` | New: lightweight inline 24x24 SVG icon components matching `preview/ui-draft-login-home.html` (`aria-hidden="true"`, exporting components/types only) |
| `src/components/AppShell.tsx` | New: shared single-presenter shell (slim 56px left icon rail on desktop -> horizontal bottom pill bar on `mobile-readonly`, no duplicate top pill nav, mobile read-only notice banner, desktop-only control gating by `mode === 'desktop'`, `aria-label` + `aria-current="page"`) |
| `src/components/AppShell.css` | New: styles for `AppShell` rail, bottom pill bar, topbar, and layout slots |
| `src/lib/deviceMode.test.ts` | New: fail-first RED -> GREEN unit tests for `detectDeviceMode` / `isMobileDevice` |
| `src/hooks/useDeviceMode.test.ts` | New: fail-first RED -> GREEN tests for `useDeviceMode` `matchMedia` subscriptions, resize stability, and cleanup |
| `src/components/AppShell.test.tsx` | New: fail-first RED -> GREEN component tests for desktop (`768px`) vs `mobile-readonly` rail, banner, and desktop-only DOM omission |
| `preview/ui-draft-login-home.html` | Locked Option 3 (Sand & Amber) palette, frosted-glass styling, and inline SVG icon reference |
| `docs/implementation-plan.md` | Roadmap checklist (tick off `[x]` for P0.1 and P0.2 upon P0.2 completion) |
| `docs/workflow.md` | Capability-gating & device-mode workflow reference |
| `docs/api-discovery.md` | Confirms 0 active backend endpoints in Phase 0 |
| `PROJECT_OVERVIEW.md` | Product scope & Option 3 navigation architecture |
| `AGENTS.md` | Repo-level rules (fail-first TDD, no machine paths, no unapproved commits/pushes/packages) |

## Reuse Candidates
- `src/lib/appReady.ts`: Existing readiness utility already wired to `src/App.tsx` (`data-ready={appReady}`).
- `preview/ui-draft-login-home.html`: Canonical Option 3 Sand & Amber CSS tokens, frosted card/pill/button classes, 4-layer canvas gradient, and 24x24 inline SVG paths.
- `src/test/setup.ts`: Existing `@testing-library/jest-dom/vitest` test setup file referenced by `vite.config.ts`.

## Patterns to Follow
- **File layout & Fast Refresh (`SEED-001`):** Place `detectDeviceMode`, `isMobileDevice`, `useDeviceMode`, and `navigation` constants/helpers in `.ts` files (`src/lib/deviceMode.ts`, `src/hooks/useDeviceMode.ts`, `src/lib/navigation.ts`). Keep `.tsx` files (`Icons.tsx`, `AppShell.tsx`, `App.tsx`) exporting React components and TypeScript types only.
- **Capability gating over viewport width:** Gate desktop-only controls in React logic via `mode === 'desktop'` (`!isMobileDevice`), never via CSS `@media (max-width: ...)`.
- **Safe `jsdom`/SSR guards:** Always guard `typeof window.matchMedia === "function"` (since `jsdom` omits `window.matchMedia` by default) and `navigator.userAgentData`.
- **Prototype-safe lookups (`SEED-008`):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for navigation items, active states, and variant class mappings.
- **Fail-first TDD & explicit `vitest` imports:** `vite.config.ts` sets `globals: false`; import `{ describe, it, expect, vi, beforeEach, afterEach }` explicitly from `"vitest"`, stub `window.matchMedia` cleanly in tests, run RED tests before implementing production code, and record exact RED + GREEN outputs.

## Anti-Patterns Flagged
- **Viewport-width gating:** Hiding desktop controls with CSS `@media (max-width: ...)` breaks `768px` narrow split-screen desktop browsers.
- **Unsafe scroll lock (`SEED-006`):** Pairing `overflow-x: hidden` with `overscroll-behavior: none` on `html, body` locks vertical scrolling — use `overflow-x: clip` only.
- **Duplicate top pill nav:** Do not render a top pill navigation bar in addition to the 56px left icon rail / mobile bottom pill bar.
- **Raw prototype-chain property lookups (`SEED-008`):** Avoid `key in obj` or `obj[untrustedKey]` on dynamic lookup maps.
- **Absolute machine paths (`SEED-012`):** Never write `/home/...` or `/Users/...` in any tracked file, test, or `tasks/TASK-*.md`.
- **Fabricated student PII:** Never include real or fake student names/emails/scores in placeholder workspace cards beyond neutral Phase 0 structural copy.

## MEMORY.md Notes
- **SEED-001 (Vite React Fast Refresh Exports):** `.tsx` files must export React components and types only; keep `useDeviceMode`, `detectDeviceMode`, and shared constants in `.ts` files.
- **SEED-002 (Single Presentational Source of Truth & Rules of Hooks):** Call all React hooks unconditionally at the top of components before any conditional rendering or early returns.
- **SEED-003 (Hoist Fallback Literals & Declaration Order):** Hoist empty fallback array/object literals to module scope and declare callbacks before hooks that reference them.
- **SEED-006 (Scroll Lock):** Use `overflow-x: clip` on `html, body`; never pair `overflow-x: hidden` with `overscroll-behavior: none`.
- **SEED-008 (Prototype-Safe Map Lookups):** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for dynamic key/variant/nav lookups.
- **BUG-001 (Favicon & CSP):** Preserve `<link rel="icon" href="data:," />` in `index.html`.
- **SEED-012 (Public Repo Path Hygiene):** Use repository-relative paths only in all tracked files, tests, and `tasks/` artifacts.
- **LESSON-001 & Package Guard:** Do not install new npm packages without explicit user permission; keep `"dev"` localhost-only and use `"dev:host"` (`vite --host`) for opt-in LAN previews.

## Verification Commands
- `npm test` (`vitest run`)
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- `npm run dev:host` (`vite --host` for opt-in LAN preview)
