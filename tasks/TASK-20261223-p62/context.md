# Context Bundle — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config

## Relevant Files
| File | Why It's Relevant |
|------|------------------|
| `vercel.json` | Current Vercel SPA rewrite and `.wasm` header config (only sets `Content-Type`/`Cache-Control` on `/assets/(.*)\.wasm`; missing baseline security headers and `/assets/*` rewrite exclusion). |
| `vite.config.ts` | Configures `worker: { format: "es" }`, `optimizeDeps.include: ["pdf-lib"]`, `@` alias, and Vitest `jsdom` environment + `src/test/setup.ts`. |
| `index.html` | Declares `<link rel="icon" href="data:," />` (`BUG-001`) and external Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`). |
| `package.json` | Scripts (`dev`, `dev:host`, `build`, `test`, `test:watch`, `lint`, `typecheck` — no `preview` script yet) and pinned dependencies (`vite@^8.4.3`, `vitest@^5.1.2`, `@techstark/opencv-js`, `zxing-wasm`, `libheif-js`, `pdf-lib`). |
| `.env.example` | Public client env template (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`); `.env.local` exists locally (keys only checked — no `SUPABASE_TEST_*` keys). |
| `src/vite-env.d.ts` | Types for `ImportMetaEnv` and `libheif-js/wasm-bundle`. |
| `src/workers/opencvLoader.ts` | Fetches `opencv.js` URL and runs `new Function("module", "exports", "define", scriptText)` (line 155) to avoid Vite 8 CJS interop infinite hang on Emscripten `.then` (`BUG-020`). |
| `src/workers/omr.worker.ts` | Lazy-loads `opencv.js?url`, `zxing_reader.wasm?url` (overriding `locateFile`), and dynamic `libheif-js/wasm-bundle`; warms `CacheStorage` (`"tsek-omr-wasm-v1"`) with `"caches" in self` guard (`SEED-005`). |
| `src/workers/pdf.worker.ts` | Pure `pdf-lib` marked PDF compiler Web Worker (no WASM, no `eval`/`new Function`, no `SharedArrayBuffer`, no external fetches). |
| `src/services/scannerClient.ts` | Spawns `new Worker(new URL("../workers/omr.worker.ts", import.meta.url), { type: "module" })`. |
| `src/services/pdfExportClient.ts` | Spawns `new Worker(new URL("../workers/pdf.worker.ts", import.meta.url), { type: "module" })`; downloads warped JPEGs from Supabase Storage. |
| `src/services/supabaseClient.ts` | Reads `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` and creates Supabase JS client (`https://` / `http://`). |
| `src/services/storageTtlService.ts` | Exports `STORAGE_QUOTA_BYTES = 1_000_000_000` (decimal 1 GB) and `PHOTO_TTL_DAYS = 30`. |
| `src/lib/deviceMode.ts` | Pure capability detector (`detectDeviceMode`, `isMobileDevice`) returning `"desktop"` or `"mobile-readonly"` using fine-pointer precedence over UA/viewport width. |
| `src/hooks/useDeviceMode.ts` | React hook subscribing to `DEVICE_MEDIA_QUERIES` `matchMedia` change events. |
| `src/lib/navigation.ts` | Marks only `"review"` as `desktopOnly: true` (`getVisiblePrimaryNavItems` filters it in `mobile-readonly`). |
| `src/lib/router.ts` | Native History API route parser (`/login`, `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/students`, `/review`, `/exam`, `/settings`, fallback -> `/exams`). |
| `src/App.tsx` | Connects `useDeviceMode()`, skips 30-day auto-purge on `!isDesktop`, maps `review` -> `exams` in `mobile-readonly`, mounts every screen component. |
| `src/components/AuthGuard.tsx` | Auth gating (`checking`, `paused_db`, `/login` redirect) and `mobile-readonly` redirect from `/review` to `/exams` (`replace: true`). |
| `src/components/AppShell.tsx` | Renders `MOBILE_READONLY_NOTICE` banner, hides `Review Queue` rail button, `+ New Exam` button, and header Review bell icon in `mobile-readonly`. |
| `src/components/LoginScreen.tsx` | Single teacher login form with mobile read-only informational footer note. |
| `src/components/ExamsDashboardScreen.tsx` | Hides Quick-Start scan banner, `+ New Exam`, and `Edit Keys` on mobile; disables `Open Review Queue`. |
| `src/components/ExamCreateScreen.tsx` | Returns desktop-only amber card in `mobile-readonly`. |
| `src/components/AnswerKeyEditorScreen.tsx` | Renders amber read-only banner, disables/readOnly inputs & grid, hides `Import Key`, `Add Set X Key`, and `Save Changes` on mobile. |
| `src/components/ExamDetailScreen.tsx` | Replaces desktop actions with `View Answer Keys (Read-Only)`; disables Overview `Scan / Upload Sheets`, `Review Queue`, `Export Marked PDFs`, and `Clear Exam Photos` on mobile; keeps all 4 tabs clickable. |
| `src/components/ExamResultsTab.tsx` | Disables `Export Marked PDFs` on mobile with `PHASE_HINTS.SCAN_DESKTOP_ONLY`; keeps `Export Results CSV`, absent toggle, and `MarkedSheetDrawer` enabled once `rosterStatus === "ready"`. |
| `src/components/ScanUploadTab.tsx` | Early-returns amber `PHASE_HINTS.SCAN_DESKTOP_ONLY` banner on mobile. |
| `src/components/ExamReviewTab.tsx` | Early-returns amber `PHASE_HINTS.REVIEW_DESKTOP_ONLY` banner with `View Results` button on mobile. |
| `src/components/ReviewOverviewScreen.tsx` | Early-returns amber `PHASE_HINTS.REVIEW_DESKTOP_ONLY` banner with `Back to Exams` button on mobile (also unreachable via `AuthGuard` redirect). |
| `src/components/MarkedSheetDrawer.tsx` | Allowed on mobile as read-only inspector; omits `Open in Review Queue` and adds mobile read-only hint text. |
| `src/components/StudentsScreen.tsx` | Hides `Import CSV` and `+ Add Student`, blocks add form & import modal on mobile; keeps search, section filter, and roster table enabled. |
| `src/components/SettingsScreen.tsx` | Disables `Finalize & Clear Photos` with `PHASE_HINTS.SCAN_DESKTOP_ONLY` on mobile; keeps 1 GB storage meter & per-exam table readable. |
| `src/domain/examViewHelpers.ts` | Shared `PHASE_HINTS` copy constants (`SCAN_DESKTOP_ONLY`, `REVIEW_DESKTOP_ONLY`, etc.). |
| `src/hooks/useWarpedSheetImage.ts` | Fetches private signed URLs (`createSignedUrl`) from Supabase Storage `warped-sheets` bucket (HTTPS external image origin). |
| `src/domain/csvExport.ts` | Uses `URL.createObjectURL(blob)` for CSV and PDF downloads (`blob:` downloads). |
| `src/workers/imageDecoder.ts` | Uses `URL.createObjectURL(blob)` during image decoding. |
| `src/components/AnswerKeyImportModal.tsx` | Uses `URL.createObjectURL(blob)` for template download. |
| `docs/api-discovery.md` | Needs `P5.3` flipped from `IN CONTRACT` -> `ACTIVE` (PR #10 `a3e072a`) at lines 3, 8, 115 (plus lines 117/123 stale notes), 143, and 149. |
| `docs/implementation-plan.md` | `P6.2` spec row at line 119; PR #11 bundle note at line 135. |

## 1. Production Build Output & WASM / Isolation Audit
- Existing `dist/` build (15 MB total, generated with Vite `8.4.3`, `worker.format: "es"`):
  - `dist/index.html` (720 B) -> loads `/assets/index-TKJTg6tL.js` and `/assets/index-BSuMUeKL.css`.
  - `dist/assets/index-TKJTg6tL.js` (715 KB) -> spawns `/assets/omr.worker-Du2PUhfr.js` and `/assets/pdf.worker-EqnpvobQ.js`.
  - `dist/assets/index-BSuMUeKL.css` (31 KB).
  - `dist/assets/omr.worker-Du2PUhfr.js` (41 KB) -> references `/assets/opencv-BarwkdDu.js` and `/assets/zxing_reader-xXr49bmf.wasm`.
  - `dist/assets/opencv-BarwkdDu.js` (11 MB) -> fetched and evaluated via `new Function` in `src/workers/opencvLoader.ts:155`.
  - `dist/assets/zxing_reader-xXr49bmf.wasm` (937 KB) -> loaded via `locateFile` override in `src/workers/omr.worker.ts:138-139`.
  - `dist/assets/reader-M6awrt_D.js` (42 KB) -> dynamic import `zxing-wasm/reader` (contains fallback URL `https://fastly.jsdelivr.net/npm/zxing-wasm@3.1.9/dist/...`, overridden at runtime by `locateFile`).
  - `dist/assets/wasm-bundle-BYBiany4.js` (2.0 MB) -> dynamic import `libheif-js/wasm-bundle` (contains `data:` + `base64` + `WebAssembly`, no `new Function`/`eval`, no `SharedArrayBuffer`).
  - `dist/assets/pdf.worker-EqnpvobQ.js` (424 KB) -> pure `pdf-lib` worker (no `new Function`/`eval`, no `SharedArrayBuffer`, no runtime fetches).
  - `dist/assets/full.esm-1XTELNsK.js` (73 KB) -> `exifr` dynamic/chunked bundle.
- `public/` directory does **not** exist (`MISSING`).
- `package.json` scripts: `dev` (localhost-only), `dev:host`, `build` (`typecheck && vite build`), `test` (`vitest run`), `test:watch`, `lint`, `typecheck`. No `preview` script yet (`npx vite preview` works without installing anything).
- **COOP / COEP NOT required:**
  - Zero occurrences of `SharedArrayBuffer` or `Atomics.` across all files in `dist/assets/*`.
  - `opencv-BarwkdDu.js` contains only no-op single-threaded Emscripten stubs (`_pthread_mutexattr_destroy(){}`, `_pthread_mutexattr_init(){}`, `_pthread_mutexattr_settype(){}`).
  - Enabling `Cross-Origin-Embedder-Policy: require-corp` is actively risky because it can block external resources lacking `CORP` headers (Google Fonts in `index.html:7-12` and Supabase Storage signed URL images in `useWarpedSheetImage.ts`). Leave COOP/COEP omitted and document why.
- **`new Function` & CSP interaction:**
  - Both `src/workers/opencvLoader.ts:155` AND Emscripten embind inside `dist/assets/opencv-BarwkdDu.js` invoke `new Function(...)` at runtime.
  - Any enforced CSP `script-src` MUST allow `'unsafe-eval'` and `'wasm-unsafe-eval'` (otherwise OMR initialization fails in production).
  - `index.html:6` uses `<link rel="icon" href="data:," />` (`BUG-001`), which requires `data:` in `img-src` (or replacing with a static favicon in `public/` served from `'self'`).
  - React inline `style={{ ... }}` is used in `MarkedSheetView.tsx:44,284`, `ExamsDashboardScreen.tsx:575`, and `SettingsScreen.tsx:375` (so CSP `style-src` would need `'unsafe-inline'`).
  - `index.html:7-12` loads Google Fonts (`style-src https://fonts.googleapis.com`, `font-src https://fonts.gstatic.com`).
  - Supabase API + Storage signed URLs use `https://*.supabase.co` (`connect-src`, `img-src`).
  - Downloads and image decode use `blob:` (`URL.createObjectURL` in `csvExport.ts:270`, `AnswerKeyImportModal.tsx:179`, `imageDecoder.ts:99`); `libheif-js` and `opencv.js` contain `data:` URIs (`connect-src` / `img-src` if enforced).
  - No `getUserMedia` camera/mic usage exists anywhere in `src/` (photo upload uses `<input type="file">`).

## 2. `vercel.json` Audit
- Current `.wasm` header pattern `/assets/(.*)\.wasm` **matches** the emitted Vite asset `dist/assets/zxing_reader-xXr49bmf.wasm` and sets `Content-Type: application/wasm` + `Cache-Control: public, max-age=31536000, immutable`.
- Current rewrite `/(.*) -> /index.html`: Vercel checks static filesystem assets before rewrites, **but** any *missing* hashed chunk or asset under `/assets/*` (e.g., stale tab after deploy) falls through to `index.html` (`200 text/html`), causing opaque JS/WASM MIME errors. Prefer negative lookahead `/((?!assets/).*)` (extend if adding `public/favicon.*`).
- Caching improvement candidate: hashed JS/CSS under `/assets/(.*)` (notably 11 MB `opencv-BarwkdDu.js` and 2 MB `wasm-bundle-BYBiany4.js`) currently have no explicit immutable cache rule in `vercel.json`.
- Safe baseline security headers on `/(.*)` (zero breakage to OpenCV `new Function`, WASM, `blob:`/`data:`, Google Fonts, or Supabase):
  - `X-Content-Type-Options: nosniff` (safe because `.wasm` explicitly declares `application/wasm`).
  - `Referrer-Policy: strict-origin-when-cross-origin`.
  - `X-Frame-Options: DENY`.
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()` (confirmed zero `getUserMedia` usage).
  - Omit COOP/COEP (single-threaded WASM; avoids blocking fonts/Storage signed URLs). If adding CSP, either keep it out of P6.2 or include `'unsafe-eval' 'wasm-unsafe-eval'`, `data:`, `blob:`, `https://fonts.googleapis.com`, `https://fonts.gstatic.com`, and `https://*.supabase.co` (and prefer report-only or explicit favicon fix per `BUG-001`).

## 3. Complete Route Inventory & Desktop vs. Mobile (`useDeviceMode`) Gating
All workspace routes render inside `AppShell`, which in `mobile-readonly` displays `MOBILE_READONLY_NOTICE` (`"Read-only mobile view — switch to a desktop browser to scan sheets, edit keys, or export PDFs."`), sets `data-device-mode="mobile-readonly"`, hides `Review Queue` rail button, hides header `+ New Exam`, and hides header Review bell icon.

| Route | Component(s) | Hidden / Blocked / Redirected on Mobile | Mobile Read-Only Notice | Allowed on Mobile |
|-------|-------------|-----------------------------------------|------------------------|-------------------|
| `/login` | `AuthGuard` -> `LoginScreen` | N/A (auth screen) | Footer note: mobile opens in read-only view | Email/password sign-in, paused-DB retry |
| `/exams` (and `/` / unknown fallback) | `ExamsDashboardScreen` | Quick-Start scan banner hidden; `+ New Exam` (header + card + empty state) hidden; `Edit Keys` button hidden; `Open Review Queue` disabled; 30-day auto-purge skipped (`App.tsx:161,243`) | AppShell banner + `PHASE_HINTS.REVIEW_DESKTOP_ONLY` under `Open Review Queue` | 4-KPI strip, search/filter exams, `View` / exam title link, Section Progress, Queue & Storage counts, `Manage Storage & Photos` |
| `/exams/new` | `ExamCreateScreen` | Entire create form omitted | `"Creating exams is available on desktop browsers..."` (`alert-amber`) | `Back to Exams` button |
| `/exams/:id` (Overview tab) | `ExamDetailScreen` | Header `Scan / Upload Sheets` & `Edit Exam / Answer Keys` replaced by `View Answer Keys (Read-Only)`; Overview `Scan / Upload Sheets`, `Review Queue`, `Export Marked PDFs`, `Clear Exam Photos` disabled | AppShell banner + `PHASE_HINTS.SCAN_DESKTOP_ONLY` / `PHASE_HINTS.REVIEW_DESKTOP_ONLY` | KPIs, Sets A–D breakdown, `Results & Sheet Overlays`, `Export Results CSV` (navigates to `?tab=results`), all 4 tabs clickable |
| `/exams/:id?tab=results` | `ExamDetailScreen` -> `ExamResultsTab` + `MarkedSheetDrawer` | `Go to Review Queue` button hidden in flagged warning banner; `Export Marked PDFs` disabled (`!isDesktop`); `MarkedSheetDrawer` omits `Open in Review Queue` | AppShell banner + `PHASE_HINTS.REVIEW_DESKTOP_ONLY` + `PHASE_HINTS.SCAN_DESKTOP_ONLY` + drawer hint | Results table, KPIs, `Include absent students` toggle (when roster ready), `Export Results CSV` (when roster ready), opening read-only `MarkedSheetDrawer` with live overlays & signed URL image |
| `/exams/:id?tab=scan` | `ExamDetailScreen` -> `ScanUploadTab` | Entire dropzone/file picker/worker init skipped & omitted | `PHASE_HINTS.SCAN_DESKTOP_ONLY` (`alert-amber`) | Tab navigation back to Overview / Results |
| `/exams/:id?tab=review` | `ExamDetailScreen` -> `ExamReviewTab` | Entire queue/resolver/roster fetch skipped & omitted (note: route does NOT redirect, unlike `/review`) | `PHASE_HINTS.REVIEW_DESKTOP_ONLY` (`alert-amber`) | `View Results` button |
| `/exams/:id/keys` | `AnswerKeyEditorScreen` | Inputs `readOnly`+`disabled`; grid `readOnly` (all bubble buttons disabled); `Import Key`, `Add Set X Key`, `Save Changes`, `Unsaved changes` pill hidden | `"Editing answer keys is available on desktop browsers. Showing read-only answer keys below."` (`alert-amber`) | Switch Sets A–D tabs, read exam metadata & configured key bubbles, `Back to Exam` |
| `/students` | `StudentsScreen` | `Import CSV`, `+ Add Student` hidden; add form & `CsvImportModal` closed/blocked | AppShell banner + `" Read-only view on mobile devices."` + empty-state desktop note | Search, section filter, roster table |
| `/review` | `AuthGuard` + `App` -> `ReviewOverviewScreen` | `AuthGuard.tsx:82-85` redirects to `/exams` (`replace: true`); `App.tsx:270-277` maps `effectiveNav` to `"exams"`; `ReviewOverviewScreen.tsx:167` also has defensive desktop-only card | AppShell banner (after redirect) | Redirected to `/exams` |
| `/exam` (bare) | `App` fallback workspace card (`App.tsx:365-381`) | None (static card) | `Mode: Mobile Read-Only` pill + AppShell banner | Static placeholder info card |
| `/settings` | `SettingsScreen` | `Finalize & Clear Photos` disabled (`!isDesktop`); inline confirm banner gated by `isDesktop`; `executeClearExam` guards `!isDesktop` | AppShell banner + `PHASE_HINTS.SCAN_DESKTOP_ONLY` | 1 GB storage meter, `Refresh`, per-exam storage breakdown table |

Note: `ExamDetailScreen.tsx:457-460` still has stale copy `"upcoming Phase 5 actions for this exam."` (flag only; do not change unless in scope).

## 4. Vitest Setup, Env & Existing Mobile/Device-Mode Coverage
- Test runner: Vitest `5.1.2`, `environment: "jsdom"`, `setupFiles: ["./src/test/setup.ts"]` (`@testing-library/jest-dom/vitest` + `afterEach(cleanup)`).
- Colocated tests: 37 `*.test.ts(x)` files under `src/` (including 2 integration tests: `supabaseRls.integration.test.ts`, `supabaseStudentRestrict.integration.test.ts`).
- `.env.local` status: **EXISTS** with keys `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (no `SUPABASE_TEST_*` keys; values not inspected).
- Existing device-mode / mobile-readonly coverage:
  - `src/lib/deviceMode.test.ts`: pure `detectDeviceMode` (iPhone, Android Mobile, `userAgentData.mobile`, iPadOS touch-only, narrow desktop).
  - `src/hooks/useDeviceMode.test.ts`: touch-only mobile UA, 768px/640px/480px fine-pointer resize stays desktop, `matchMedia` change listener cleanup, missing `matchMedia`.
  - `src/components/AppShell.test.tsx`: mobile banner rendered, `Review Queue` / `+ New Exam` / bell / `desktopActions` omitted.
  - `src/components/StudentsScreen.test.tsx` (`T-03`): hides `Import CSV` and `+ Add Student`, keeps search/filter/table.
  - `src/components/ExamsFlow.test.tsx`: `/exams/new` desktop-only notice, `/exams/:id/keys` read-only grid, hides `Import Key`.
  - `src/components/ReviewResultsFlow.test.tsx`: `mobile-readonly` review gating (even at `innerWidth: 1280`) and `RED-12a` (PDF disabled with hint, CSV stays enabled).
  - `src/components/SettingsScreen.test.tsx`: `Finalize & Clear Photos` disabled with desktop-only hint on mobile, enabled on 375px desktop.
  - `src/App.test.tsx` (`RED-11b`): desktop auto-purge runs once under StrictMode and is skipped on `mobile-readonly`.
- **No existing test yet** validates `vercel.json` rules, built `dist/` `.wasm` emission/MIME/SPA fallback, or Cloudflare/Vercel headers.

## 5. Docs Flip Targets
- `docs/api-discovery.md` (flip `P5.3` from `IN CONTRACT` -> `ACTIVE`, PR #10 `a3e072a`):
  - Line 3: header `> **Phase 5 Update (`P5.3`)** — ...`
  - Line 8: `## 1. Current Status (Phase 5 — \`P1.1\` + \`P1.2\` + \`P2.2\` + \`P3.2\` + \`P4.1\`–\`P4.3\` + \`P5.1\`–\`P5.2\` Active; \`P5.3\` In Contract)`
  - Line 115: `- **Phase 5 Exports, Marked PDF Web Worker & 30-Day Storage TTL / Settings Boundary (\`P5.3\` — IN CONTRACT ...` (also stale note on line 117 `pending explicit user approval before npm install` — `pdf-lib` `^1.17.1` is installed; line 123 quota note — locked constant is `1_000_000_000` in `src/services/storageTtlService.ts:30`)
  - Line 143: `Supabase Storage (warped-sheets)` row status `ACTIVE (Bucket/RLS/Upload/Signed URL/Delete) / IN CONTRACT (P5.3 Usage & TTL Purge)`
  - Line 149: `Client-Side Web Worker PDF Compiler & Storage TTL Service` row status `IN CONTRACT`
- `docs/implementation-plan.md`:
  - Line 119: `P6.2` row (`[ ]` -> deliverable, key spec, fail-first RED tests).
  - Line 135: `PR #11` bundle row (`P6.1 + P6.2`, note P6.2 is being shipped standalone on `feature/p6-2-e2e-deploy-config` while P6.1 remains blocked on P1/P2/P4).

## Reuse Candidates
- `src/lib/deviceMode.ts` & `src/hooks/useDeviceMode.ts` — reuse directly for capability detection and tests; no new device-check logic needed.
- `src/domain/examViewHelpers.ts` (`PHASE_HINTS`) — canonical mobile-restriction copy constants.
- `vercel.json` — extend existing config rather than replacing from scratch.
- Node built-in `node:http` / `node:fs` (standard library) or Vite's bundled `npx vite preview` — zero new npm packages needed for testing static serving of `dist/` (`.wasm` MIME + SPA fallback).
- Playwright MCP tools (already configured) — reuse for live desktop + mobile E2E checks (pre-auth + optional auth if local headed session).

## Patterns to Follow
- Capability-based mobile gating (`!isMobileDevice` / `mode === "desktop"`), never viewport width alone: See `src/lib/deviceMode.ts:91-112` and `src/components/AppShell.tsx:62-215`.
- Shared pure presentational view (`MarkedSheetView`) across Results Drawer, Review Queue, and Mobile Read-Only view: See `src/components/MarkedSheetDrawer.tsx:258-266`.
- Unconditional hook declarations before early returns: See `src/components/AnswerKeyEditorScreen.tsx:1070-1127`.
- `BUG-008`/`BUG-015` modal inert & focus hygiene across route-parameterized screens: See `src/App.tsx:314,328,386-396`.
- No machine paths in tracked docs/`tasks/` (`AGENTS.md`, `SEED-012`); keep `.env.local` and `MEMORY.md` untracked.

## Anti-Patterns Flagged
- `vercel.json` line 19-22: rewrite `/(.*) -> /index.html` lacks `/assets/` exclusion — a missing chunk/WASM asset returns `200 text/html` instead of `404` (do not replicate).
- `index.html` line 6: `<link rel="icon" href="data:," />` conflicts with strict CSP `img-src 'self'` if CSP is enforced without `data:` or a `public/` favicon (`BUG-001`).
- `src/components/ExamDetailScreen.tsx` line 458: stale subtitle text `"upcoming Phase 5 actions for this exam."` — flag only; do not alter unless requested.
- `docs/api-discovery.md` lines 117 & 123: stale contract text (`pdf-lib` approval pending; quota disjunction) — clean up during the `P5.3` -> `ACTIVE` flip.
- `src/components/ScanUploadTab.tsx` line 129: render-body ref sync `sessionPausedRef.current = isSessionPaused` (`BUG-018`) — already known deferred warning, do not replicate.
- Enabling `COEP: require-corp` in `vercel.json` — unnecessary for single-threaded WASM and risks blocking Google Fonts and Supabase Storage signed URLs.

## MEMORY.md Notes
- **BUG-001** (Favicon & CSP): `index.html` uses `<link rel="icon" href="data:," />`; before enforcing strict CSP headers in `vercel.json`, allow `data:` in `img-src` or replace with a static favicon under `public/` served from `'self'`.
- **BUG-004** (Post-Login Redirect Validator): Reject backslashes, parse with `new URL(raw, origin)`, verify same origin and normalized `pathname` does not start with `//`.
- **BUG-020** (Vite 8 CJS Interop on Emscripten OpenCV): Do not replace `opencvLoader.ts`'s `?url` + `fetch` + `new Function` + `stripThenable` loader with dynamic `import("@techstark/opencv-js")` — Vite 8 hangs permanently on Emscripten's `.then`.
- **SEED-005** (CacheStorage & Secure Context): Guard `caches.open()` with `"caches" in self` for non-secure HTTP LAN origins (already done in `omr.worker.ts:54`).
- **SEED-009** (Teacher Account Seeding): For the deployment smoke guide, document provisioning the v1 single teacher account via **Supabase Dashboard or Admin API** (NOT bare SQL `INSERT INTO auth.users`, which leaves token columns `NULL`, crashes GoTrue login with 500, misses `auth.identities`, and hits `42P10` on `ON CONFLICT (email)`).
- **SEED-011** (Vercel Env Redeploys & `gh` CLI): Vercel env-var edits require a fresh redeploy to take effect; use `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>` instead of `gh pr edit` (avoids deprecated `projectCards` error).
- **SEED-012** (Public Repo Path Hygiene & Task Evidence): Use repo-relative paths only in tracked docs and `tasks/TASK-*.md`; commit `@live-verifier`'s final task evidence update before opening the PR.
- **LESSON-001** (Dev Server Security): Keep `"dev": "vite"` localhost-only; use `"dev:host": "vite --host"` only for explicit LAN previews; run `npm ls` + `npm audit` after any dependency change.
- **LESSON-002** (Handover Prompt Timing): Only emit the project-tracker Handover Prompt *after* the PR is merged.
- **LESSON-005** (429 Subagent Fallback): On 429 from a pinned-model agent, fall back to `self` with the identical brief.
- **LESSON-006** (Live Verify Without `.env.local`): Confirm `.env.local` exists before live-verifying auth/error paths (confirmed present here with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`).
- **LESSON-008** (Post-PR Retro): Run or offer `/retro` immediately after opening a PR.
- **LESSON-010** (PR Plain Explanation): Include a concise jargon-free **Plain Explanation** section at the top of every PR description alongside the Before/After Mermaid diagram and evidence tables.
- **LESSON-013** (Stale Vite Transform Cache): Launch a fresh isolated-port Vite instance (or restart any existing Vite daemon) before `@live-verifier` runs after subagent edits.
- **LESSON-015** (Local vs. Remote Playwright Auth Wall): Ask whether the session is local (headed Playwright visible) or remote (headless) before expecting interactive login on `/login`; in remote/headless sessions, verify pre-auth boot/module/console/lazy-load + real-Worker smoke test and mark authenticated checks `SKIPPED: headless auth wall`.
- **LESSON-016** (Pre-Auth Real-Worker Smoke Test): Verify real `omr.worker.ts` (and `pdf.worker.ts` if touched) via Playwright `browser_evaluate` spawning `new Worker(..., { type: "module" })` against the live/built server pre-auth with zero DB writes.
- **LESSON-018** (Fail-First Test Matrix Audit): Cross-check every row in the task file's Fail-First TDD Test Matrix and map exact `test-file:test-name` evidence in `## Resolution`.
- **LESSON-019** (Manual Checklist Timing): Wait until the user explicitly confirms local manual verification before printing the prioritized P1/P2/P3 manual checklist and Local/LAN URLs.
- **LESSON-021** (Live-Verifier Vite Teardown): Stop `@live-verifier`'s temporary Vite process right after automated verification completes; ask plainly whether to run local manual verification or commit/push for Vercel Preview.
- **SEED-002 / BUG-008 / BUG-015 / BUG-016 / BUG-018 / BUG-023 / BUG-024 / BUG-025**: Relevant background regression invariants already implemented in workspace screens; preserve unchanged during any P6.2 edits or E2E verification.
