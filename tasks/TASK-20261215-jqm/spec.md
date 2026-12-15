# Feature Specification: P0.2 — Sand/Amber Frosted Design System & Device Capability Guard

## Feature Summary
Establish Tsek Grade's locked **Option 3 (Sand & Amber)** frosted-glass visual design system (`tokens.css` and shared UI primitives), responsive `AppShell` with slim left icon rail (without any duplicate top pill navigation), and pointer/platform-based `useDeviceMode` capability guard (`desktop` vs. `mobile-readonly`). Desktop browsers—including narrow split-screen windows such as `768px` width with a fine pointer—retain full access to desktop-only workspace controls, while touch-only mobile devices are locked into read-only mode with a clear notice banner and desktop-only action controls hidden from the DOM.

## Acceptance Criteria
1. **Design Tokens (`tokens.css`)**: Defines all locked Option 3 Sand & Amber CSS custom properties on `:root` matching `preview/ui-draft-login-home.html`:
   - Brand & semantic colors: `--olive: #58771e`, `--olive-dark: #476117`, `--olive-soft: rgba(88, 119, 30, 0.13)`, `--slate: #1b3644`, `--slate-muted: #526773`, `--slate-light: #7c8f99`, `--sand: #ebd999`, `--sand-soft: rgba(235, 217, 153, 0.36)`, `--amber: #b85e00`, `--amber-soft: rgba(184, 94, 0, 0.13)`, `--danger: #c0392b`, `--danger-soft: rgba(192, 57, 43, 0.12)`.
   - Frosted-glass & surface tokens: `--glass-bg: rgba(255, 255, 255, 0.72)`, `--glass-bg-strong: rgba(255, 255, 255, 0.88)`, `--glass-border: rgba(255, 255, 255, 0.88)`, `--glass-shadow: 0 12px 34px rgba(27, 54, 68, 0.06)`, `--pill-shadow: 0 6px 18px rgba(27, 54, 68, 0.07)`, `--divider: rgba(27, 54, 68, 0.08)`, `--table-head-bg: rgba(27, 54, 68, 0.045)`.
   - Canvas background applies the 4-layer Sand & Amber radial + linear gradient (`#fcfaf4` -> `#f7f3e7` -> `#efe4cc` with `--sand` and `--amber` radial glows).
   - Typography applies `'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` with `--slate` default text color.
2. **Shared Frosted Primitives & Safe Scroll Lock**: Provides reusable CSS primitives matching the locked prototype: `.glass-card` (`backdrop-filter: blur(18px)`, `border-radius: 22px`), `.btn` with variants (`.btn-primary`, `.btn-white`, `.btn-amber`, `.btn-danger-soft`, `.btn-sm`, `.btn-icon-circle`), `.pill` status badges (`.pill-olive`, `.pill-amber`, `.pill-sand`, `.pill-slate`, `.pill-danger`), `.alert-banner` (`.alert-amber`, `.alert-olive`), `.mobile-banner`, and visible `:focus-visible` keyboard focus rings. Document `html, body` MUST use `overflow-x: clip` and MUST NOT pair `overflow-x: hidden` with `overscroll-behavior: none` (`MEMORY.md` SEED-006).
3. **Touch-Only Mobile Detection (`detectDeviceMode` / `useDeviceMode`)**:
   - Returns `{ mode: 'mobile-readonly', isMobileDevice: true, isDesktop: false }` when evaluated with a touch-only mobile user agent (e.g., iPhone, iPod, Android `Mobile`, Windows Phone, BlackBerry, Opera Mini, IEMobile, or `navigator.userAgentData?.mobile === true`) unless a fine pointer is explicitly present (`(pointer: fine)` or `(any-pointer: fine)`).
   - Also returns `mode = 'mobile-readonly'` when primary pointer capability is touch-only (`(pointer: coarse)` and `(hover: none)` matching, without `(any-pointer: fine)` matching), covering ambiguous tablet UAs such as iPadOS (`Macintosh` + `maxTouchPoints > 1` without fine pointer).
4. **Narrow Split-Screen Desktop & Touchscreen Laptop Preservation**:
   - Returns `{ mode: 'desktop', isMobileDevice: false, isDesktop: true }` when evaluated on a desktop UA with a fine pointer (`(pointer: fine)` or `(any-pointer: fine)` matching) at narrow viewport widths—specifically including `768px` split-screen desktop (`window.innerWidth = 768`) as well as `640px` and `480px`.
   - Window `resize` events alone MUST NOT transition `mode` from `'desktop'` to `'mobile-readonly'`.
   - Touchscreen desktop/laptop environments (desktop UA + `maxTouchPoints > 0` + fine pointer matching) remain `mode = 'desktop'`.
5. **Hook Lifecycle, Environment Safety & Fast Refresh Boundary**:
   - `useDeviceMode` and pure detection helpers/constants are exported from a `.ts` module (never a `.tsx` file) so `.tsx` files export strictly React components and TypeScript types (`MEMORY.md` SEED-001).
   - `useDeviceMode` subscribes to `window.matchMedia` `'change'` events on relevant pointer/hover queries and cleans up all listeners on unmount.
   - Missing globals (`window`, `navigator`, `navigator.userAgentData`, or `window.matchMedia`) never throw `ReferenceError` and safely default to `'desktop'` when no mobile indicators exist.
6. **`AppShell` Layout & Slim Left Icon Rail (No Duplicate Top Pill Nav)**:
   - `AppShell` renders the Sand/Amber atmospheric canvas, a slim `56px` left icon rail in desktop mode (converting to a horizontal bottom pill bar when `mode === 'mobile-readonly'`), a minimal topbar, and the main workspace content slot.
   - The icon rail contains:
     - Top `44x44` rounded olive brand mark (`Tsek Grade` check icon).
     - 4 primary navigation buttons: `Exams Dashboard` (`exams`), `Student Roster` (`students`), `Review Queue` (`review`, desktop-only with amber indicator dot when `pendingReviewCount > 0`), and `Active Exam Workspace` (`exam`).
     - 2 bottom utility buttons: `Settings & Storage` (`settings`) and `Sign Out` (`signout`, danger hover state).
   - No duplicate top pill navigation bar is rendered anywhere in the topbar or header.
7. **Rail Accessibility, Active State & Prototype-Safe Lookups**:
   - Every rail navigation and utility control is a semantic `<button type="button">` with an accessible label (`aria-label` + tooltip text via `title` / `data-tip`).
   - The currently selected navigation item sets `aria-current="page"`.
   - All dynamic key/variant/section lookups inside `AppShell` and rail helpers use `Map` or `Object.create(null)` + `Object.hasOwn()` rather than `key in obj` or `obj[untrustedKey]` (`MEMORY.md` SEED-008).
   - All React hooks in `AppShell` and page components are called unconditionally at the top of components before any early returns, and empty fallback literals are hoisted to module scope (`MEMORY.md` SEED-002, SEED-003).
8. **Mobile Read-Only Notice Banner**:
   - When `mode === 'mobile-readonly'`, `AppShell` renders a visible read-only notice banner (`role="status"` or `role="region"` with clear alert label) displaying: `"Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs."`
   - When `mode === 'desktop'` (including at `768px` width), the mobile read-only notice banner is NOT rendered in the DOM.
9. **Desktop-Only Action Control Gating**:
   - Desktop-only controls—including the topbar primary action controls (`+ New Exam`, Review Queue button), the `Review Queue` icon rail item, and desktop-only workspace surfaces/triggers (such as the Quick-Start Batch Scan drop card / Upload / Export PDF controls or custom `desktopActions` slot)—are rendered and visible when `mode === 'desktop'` (including at `768px` width) and omitted from the DOM (`not.toBeInTheDocument()`) when `mode === 'mobile-readonly'`.
   - Desktop-only control visibility MUST be gated by `mode === 'desktop'` (`!isMobileDevice`) in component logic, NEVER hidden by viewport-width CSS `@media (max-width: ...)` rules.
10. **Shared Read-Only Workspace Shell Continuity**:
    - In both `desktop` and `mobile-readonly` modes, shared read-only workspace surfaces (e.g., Exams Overview glass card and read-only view switching across non-desktop-only tabs) render cleanly with zero fabricated student PII (`MEMORY.md` / `AGENTS.md`).
11. **Build, Lint & Page Hygiene**:
    - Existing `<link rel="icon">` favicon setup in `index.html` is preserved (`MEMORY.md` BUG-001).
    - No absolute local machine paths appear in any tracked source, test, or task file (`MEMORY.md` SEED-012).
    - No new npm dependencies are installed without explicit user approval.
    - Existing lint (`react-refresh/only-export-components`), TypeScript typecheck, and Vite production build pass cleanly.
12. **Strict Fail-First TDD Execution Evidence**:
    - Failing unit/component tests covering the RED Test Matrix below are written and executed FIRST before creating/updating production implementation files (capturing exact failing RED output), followed by minimal implementation turning the entire suite GREEN and recording both RED and GREEN outputs in `tasks/TASK-NNN/`.

## Fail-First RED Test Matrix
Write and run these failing tests BEFORE implementing production modules:
1. **Touch-only mobile UA -> `mobile-readonly` + banner**:
   - Mock touch-only mobile UA (e.g., iPhone / Android Mobile, no fine pointer) -> `useDeviceMode()` returns `mode === 'mobile-readonly'`, `isMobileDevice === true`, `isDesktop === false`, and `<AppShell>` renders the mobile read-only notice banner containing `"Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs."`
2. **Touch-only pointer capability -> `mobile-readonly` (even without mobile UA)**:
   - Mock `matchMedia` with `(pointer: coarse)` = `true`, `(hover: none)` = `true`, `(any-pointer: fine)` = `false` (e.g., iPadOS / tablet touch-only) -> returns `mode === 'mobile-readonly'`.
3. **Narrow split-screen desktop (`768px` width, fine pointer) -> `desktop`**:
   - Set `window.innerWidth = 768`, desktop UA, `(pointer: fine)` = `true` -> `useDeviceMode()` returns `mode === 'desktop'`, `isMobileDevice === false`; `<AppShell>` does NOT render the mobile read-only banner and DOES keep desktop-only controls (`+ New Exam`, `Review Queue` rail item, batch scan card/actions) rendered in the DOM.
4. **Touchscreen desktop/laptop -> `desktop`**:
   - Desktop UA with `navigator.maxTouchPoints = 10` and `(pointer: fine)` = `true` -> `useDeviceMode()` returns `mode === 'desktop'`.
5. **Viewport resize alone does not demote desktop**:
   - Start at desktop `1280px` (`(pointer: fine)` = `true`), resize `window.innerWidth` to `768px` and `500px` -> `mode` remains `'desktop'`.
6. **Mobile mode hides desktop-only action controls**:
   - In `mode === 'mobile-readonly'`, `<AppShell>` omits desktop-only topbar controls (`+ New Exam`, Review Queue button), omits the `Review Queue` rail nav button, omits any `desktopActions` slot and Quick-Start Batch Scan workspace actions, while preserving shared read-only content (Exams Overview card, `Exams Dashboard` and `Student Roster` rail items) and no duplicate top pill nav.
7. **Defensive capability & listener cleanup**:
   - Missing `window.matchMedia` / `userAgentData` does not throw; `matchMedia` `'change'` listeners are unsubscribed on unmount.

## Out of Scope
- Phase 1 Supabase Auth / Teacher Email-Password Login page, session persistence, `signIn`/`signOut` network calls, and auth route protection.
- Phases 2–3 Student Roster CSV upload/parsing, Supabase CRUD tables, Exam creation/editing modals, and Answer Key (Sets A–D) editors.
- Phases 4–5 OpenCV.js Web Worker, camera/file batch sheet scanning, OMR bubble evaluation, `MarkedSheetView`, Review Queue dispute resolution, UTF-8-BOM CSV export, and jsPDF marked-sheet export.
- Phase 6 real-device OMR calibration, strict CSP deployment headers (`vercel.json`), and production deploy.
- Installing external npm UI/icon/CSS libraries not already present in `package.json`.

## Fallback Behaviors
- **Missing Browser Capability APIs (`window.matchMedia`, `navigator.userAgentData`)**: `detectDeviceMode` / `useDeviceMode` guard against undefined APIs without throwing, still inspect `navigator.userAgent` for mobile UAs when `matchMedia` is absent, and default safely to `'desktop'` when no browser/mobile signals exist.
- **Unbuilt Phase 1–5 Action Triggers (`Sign Out`, `Settings`, `+ New Exam`, `Upload / Batch Scan`, `Export PDF`)**: In P0.2, `AppShell` exposes structured props/slots (`desktopActions`, `onNavigate`, `onSignOut`, etc.) and renders desktop-only controls visibly in `desktop` mode (omitted completely in `mobile-readonly` mode). Default P0.2 shell triggers that correspond to unbuilt Phase 1–5 features show an explicit non-blocking placeholder hint or disabled explanation (`"Connects in Phase 1+"` / `"Available once scan pipeline is wired"`) instead of silently failing or fabricating DB/worker operations.
- **Offline / Restricted External Font Loading**: If `Plus Jakarta Sans` cannot load, CSS typography cleanly falls back through `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`.

## Resolved Ambiguities
- **Design System Palette & Canvas Gradient**: Resolved from `preview/ui-draft-login-home.html` and `docs/implementation-plan.md §P0.2` — Option 3 (Sand & Amber) is locked with exact hex/rgba values, `backdrop-filter: blur(18px)`, and `'Plus Jakarta Sans'` font stack.
- **Navigation Architecture**: Resolved from `PROJECT_OVERVIEW.md §7` and `preview/ui-draft-login-home.html` — slim `56px` left icon rail (4 primary + 2 bottom items) on desktop, horizontal bottom pill bar on `mobile-readonly`, with zero duplicate top pill nav.
- **Mobile vs. Narrow Desktop Classification**: Resolved from `docs/workflow.md §1 & §5` and `docs/implementation-plan.md §P0.2` — capability-based gating (`!isMobileDevice` via pointer/hover + mobile UA/touch-only check), never viewport width alone, so `768px` split-screen desktop stays in `'desktop'` mode.
- **Module Export & Hook Hygiene**: Resolved from `MEMORY.md` SEED-001, SEED-002, SEED-003 — `useDeviceMode` and helpers reside in a `.ts` file; `.tsx` files export only React components/types; all hooks are called unconditionally before early returns; fallback literals are hoisted.
- **Scroll Lock & Prototype Safety**: Resolved from `MEMORY.md` SEED-006, SEED-008 — `overflow-x: clip` on `html, body`; `Map` or `Object.create(null)` + `Object.hasOwn()` for dynamic key lookups.

## Open Questions
- **Blocking**: None.
- **Pending Reconciliation** (for `@task-logger` to resolve against `tasks/TASK-NNN/context.md`):
  - **PR-1**: Exact target paths for `tokens.css`, `useDeviceMode.ts`, `AppShell.tsx`, `LeftIconRail.tsx`, and test files inside `src/` (suggested resolution source: `context.md` "File Map" / existing P0.1 directory layout).
  - **PR-2**: Installed test runner & DOM testing packages in `package.json` (e.g., whether `@testing-library/react`, `jsdom`, or `happy-dom` are already installed or if tests should use existing Vitest + installed DOM utils) (suggested resolution source: `context.md` "Tech Stack" / `package.json`).
  - **PR-3**: Whether `index.html` already includes a `Plus Jakarta Sans` font link and `<link rel="icon">` from P0.1, and how CSS is imported in `main.tsx` (suggested resolution source: `context.md` `index.html` & `src/main.tsx`).
  - **PR-4**: Whether an icon package (e.g. `lucide-react`) is already installed in `package.json` or whether inline SVGs matching `preview/ui-draft-login-home.html` should be used to avoid adding dependencies (suggested resolution source: `context.md` `package.json`).
  - **PR-5**: Exact verification scripts (`npm test`, `npm run lint`, `npm run build`, typecheck) configured in `package.json` (suggested resolution source: `context.md` "Verification Commands").
