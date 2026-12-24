</Role: Requirements Engineer (@requirements-engineer)>
<Spec — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config>
## Feature Summary
Complete Phase 6 deliverable **P6.2 (Mobile Read-Only E2E Check & Free-Tier Deployment Config)** to verify that Tsek Grade builds cleanly for $0/mo Vercel Free hosting, serves `.wasm` assets with `application/wasm` MIME and immutable caching, resolves SPA deep routes cleanly without eager WASM boot, enforces pointer/platform-based desktop vs. mobile read-only gating end-to-end (including narrow 768px split-screen desktop), and ships a concise zero-secret operations runbook (`docs/deployment-guide.md`). Zero new npm packages, zero Supabase schema/data mutations, and zero fabricated P1/P2/P4 calibration data are permitted; **P6.1** remains intentionally gated and unchecked (`[ ]`).

## Acceptance Criteria
1. **AC-1 (`vercel.json` `.wasm` MIME & Caching):** `vercel.json` defines a header rule matching `/assets/(.*)\.wasm` setting `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable`.
2. **AC-2 (`vercel.json` SPA Deep-Route Fallback):** `vercel.json` defines an SPA rewrite `/(.*) -> /index.html` without overriding static files under `/assets/`, so direct loads and refreshes on deep routes (`/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/students`, `/review`, `/settings`, `/login`) resolve to `index.html`.
3. **AC-3 (Lean Hosting Config — No Speculative CF Pages or COOP/COEP):** Keep `vercel.json` as the sole primary hosting config (do not add speculative Cloudflare Pages `_headers`/`_redirects`). Do **not** add `Cross-Origin-Opener-Policy` (`COOP`) or `Cross-Origin-Embedder-Policy` (`COEP`) headers for the current single-threaded WASM builds; document why in `docs/deployment-guide.md` so Supabase and third-party requests remain unaffected.
4. **AC-4 (Non-Breaking Baseline Security Headers & CSP Safety):** Any security headers retained or added in `vercel.json` (only safe non-breaking baseline headers if needed, e.g., `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`) MUST NOT break:
   - OpenCV UMD evaluation (`new Function` in `opencvLoader.ts` — `BUG-020`),
   - WASM instantiation (`zxing_reader.wasm`),
   - Web Worker module creation (`omr.worker`, `pdf.worker`),
   - Supabase HTTPS API/Auth/Storage requests, or
   - Favicon `<link rel="icon" href="data:," />` in `index.html` (`BUG-001`).
   Do **not** enable a restrictive `Content-Security-Policy` header in P6.2; document CSP prerequisites (`data:` favicon or static `public/` favicon, `'unsafe-eval'`/`wasm-unsafe-eval`, `worker-src`, Supabase `connect-src`) in `docs/deployment-guide.md`.
5. **AC-5 (Production Build Artifact & Lazy-Load Contract):** `npm run build` succeeds with zero errors, emits built `.wasm` assets under `dist/assets/` matching `/assets/(.*)\.wasm`, emits worker/OpenCV chunks lazily, and produces `dist/index.html` containing zero eager `<script>`, `<link rel="preload">`, or `<link rel="modulepreload">` tags referencing `omr.worker`, `pdf.worker`, `opencv`, or `.wasm`.
6. **AC-6 (Automated Deployment Config & Build-Artifact Verification Tests):** A Vitest suite (zero new packages; location `<must match codebase convention — see context.md>`) asserts:
   - `vercel.json` parses cleanly and contains the exact `.wasm` MIME + immutable caching headers and `/(.*) -> /index.html` rewrite.
   - `vercel.json` contains no `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers and no restrictive CSP directive incompatible with `BUG-001` (`data:` favicon) or `BUG-020` (`new Function` / WASM).
   - Built `dist/` output contains `dist/index.html` with zero eager WASM/worker/OpenCV references and at least one emitted `.wasm` asset under `dist/assets/`.
7. **AC-7 (Automated Desktop vs. Narrow 768px vs. Mobile Read-Only Capability Tests):** Automated Vitest integration test(s) (reusing existing suites and adding only uncovered route/gating assertions) verify:
   - Desktop capability (`!isMobileDevice`, fine pointer) at both wide viewport and narrow 768px split-screen viewport grants full access across `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/exams/:id?tab=scan`, `/exams/:id?tab=review`, `/students`, and `/settings` with no mobile read-only banner.
   - Mobile capability (`isMobileDevice`, touch-only/coarse pointer) shows the exact banner *"Switch to a desktop browser to scan sheets or export PDFs."*, permits viewing `/exams`, `/students`, and `/exams/:id` Results + `MarkedSheetDrawer` + CSV export, and strictly hides or blocks Upload/Scan, Review Queue, PDF build, Create Exam, Key Edit, Import CSV, `+ Add Student`, and Clear Photos (including direct navigation to desktop-only routes `/exams/new`, `/exams/:id/keys`, `/exams/:id?tab=scan`, `/exams/:id?tab=review`, and `/review`).
8. **AC-8 (Live Playwright Pre-Auth Production-Build Check):** Against a fresh `vite preview` server serving production `dist/` on an isolated port (never reusing a stale dev server per `LESSON-013`; torn down immediately after run per `LESSON-021`):
   - Unauthenticated deep-link navigation to `/exams`, `/exams/new`, `/exams/<dummy-uuid>`, `/exams/<dummy-uuid>/keys`, `/students`, `/review`, and `/settings` returns HTTP 200 (SPA fallback), redirects to `/login` (preserving same-origin safe redirect semantics per `BUG-004`), and emits zero console errors or page errors (including zero `/favicon.ico` 404 per `BUG-001`).
   - Initial `/login` boot emits zero network requests matching `.wasm`, `opencv`, `omr.worker`, or `pdf.worker`.
   - Direct fetch of the built `.wasm` asset under `/assets/` returns HTTP 200 with `Content-Type: application/wasm`.
9. **AC-9 (Live Playwright Pre-Auth Real Worker Smoke Check — `LESSON-016`):** Via Playwright `browser_evaluate` against the live production `vite preview` build (zero login, zero DB writes, zero fabricated P1/P2/P4 data), confirm the bundled `omr.worker` initializes OpenCV (`opencvLoader.ts` `new Function` path per `BUG-020`) and `zxing_reader.wasm` without hanging, MIME errors, or CSP blocks, and confirm the bundled `pdf.worker` chunk loads cleanly.
10. **AC-10 (Live Playwright Desktop, Narrow 768px & Mobile Read-Only E2E Check):** Execute Playwright checks across three capability/viewport profiles using fictional placeholder data only (zero real student PII, zero real DB mutations, zero `src/` auth bypasses):
    - **Desktop Wide** (`1440×900`, `hasTouch: false`, fine pointer): full access across `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/exams/:id?tab=scan`, `/exams/:id?tab=review`, `/students`, `/settings`; no mobile read-only banner.
    - **Desktop Narrow Split-Screen** (`768×900`, `hasTouch: false`, fine pointer): full desktop capability preserved (capability gating is NOT viewport-width-only); no mobile read-only banner.
    - **Mobile Touch-Only** (`390×844`, `hasTouch: true`, coarse pointer): banner *"Switch to a desktop browser to scan sheets or export PDFs."* visible; `/exams`, `/students`, `/exams/:id` Results + `MarkedSheetDrawer` + CSV export accessible; Upload/Scan, Review Queue, PDF build, Create Exam, Key Edit, Import CSV, `+ Add Student`, and Clear Photos strictly hidden/blocked (including direct navigation to desktop-only routes).
    - Record exact per-profile/per-route status (`PASS`, `PASS (route-mocked fictional fixture)`, or `SKIPPED: headless auth wall / env offline` per `LESSON-006`/`LESSON-015`) inside `tasks/TASK-*.md` before opening the PR (`SEED-012`), close the browser, and tear down the temporary `vite preview` server (`LESSON-021`). Do **not** print a Local/LAN manual checklist in the initial completion summary (`LESSON-019`).
11. **AC-11 (Deployment & Operations Runbook — `docs/deployment-guide.md`):** Create a concise, zero-secret `docs/deployment-guide.md` (repo-relative paths only per `SEED-012`) covering:
    - Vercel setup (`npm run build`, output `dist`), required env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`), build-time baking and mandatory fresh redeploy after env edits (`SEED-011`).
    - Hosting header decisions: why COOP/COEP are omitted, why `vercel.json` is primary (no speculative CF Pages files), and CSP prerequisites (`BUG-001` favicon + `BUG-020` `new Function` / WASM / worker / Supabase).
    - Disabling public **User Signups** in Supabase Dashboard (`Authentication` settings) and keeping RLS enabled.
    - 1-time teacher Email/Password seeding via **Supabase Dashboard or Admin API** — explicitly prohibiting raw SQL inserts into `auth.users` (`SEED-009`: GoTrue NULL-token crash and `42P10` partial unique index).
    - Supabase Free 7-day inactivity wake-up steps matching in-app copy (*"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."*).
    - `develop -> main` release smoke checklist including live edge-header `curl -I` checks (`Content-Type: application/wasm`, `Cache-Control`, deep-route HTTP 200 SPA fallback) and a prominent pointer to the pending **P6.1 real-data calibration gate** before real-class grading (`LESSON-009`).
12. **AC-12 (Docs & Phase Status Sync):**
    - Update `docs/api-discovery.md` to mark `P5.3` as `ACTIVE`.
    - Update `docs/implementation-plan.md` to tick `[x]` on `P6.2` while leaving **`P6.1` unchecked (`[ ]`)**.
    - Leave `CHANGELOG.md` updates to `@release-manager`.
13. **AC-13 (Hygiene, Zero Unapproved Deps/DB Changes & Baseline Integrity):**
    - Zero changes to `package.json`, `package-lock.json`, or `supabase/` (zero installs per `LESSON-001`, zero DB mutations).
    - Zero fabrication/mocking of P1/P2/P4 calibration data (`LESSON-009`).
    - Repo-relative paths only in all tracked docs/tasks; zero real PII; private files (`MEMORY.md`, `.env*`, `.ai-toolbox/`, `.qa/`) remain untracked (`SEED-012`).
    - Existing unit/component test baseline (35 suites / 276 tests; 2 env-gated live Supabase suites untouched), lint, typecheck, and `npm run build` all pass.

## Fail-First TDD Test Matrix
| ID | AC | Layer | Scenario (RED before config/fix edits) | Expected Result (GREEN) |
| --- | --- | --- | --- | --- |
| T-1 | AC-1 | Vitest (config) | `vercel.json` header rule for `/assets/(.*)\.wasm` | Contains `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable`. |
| T-2 | AC-2 | Vitest (config) | `vercel.json` SPA rewrite for deep routes (`/exams/:id`, `/exams/:id/keys`, `/students`, `/review`, `/settings`, `/login`) | Rewrite `/(.*) -> /index.html` present; does not shadow static `/assets/*` files via `routes`. |
| T-3 | AC-3, AC-4 | Vitest (config) | Header safety audit on `vercel.json` | Zero `COOP`/`COEP` headers; zero CSP directive blocking `data:` favicon (`BUG-001`), `new Function` (`BUG-020`), WASM, or Supabase. |
| T-4 | AC-5, AC-6 | Vitest (build artifact) | Inspect `dist/index.html` and `dist/assets/` after `npm run build` | Zero eager references to `omr.worker`, `pdf.worker`, `opencv`, or `.wasm` in `dist/index.html`; `dist/assets/` contains built `.wasm` asset(s). |
| T-5 | AC-7 | Vitest (component/app) | Desktop wide & narrow 768px split-screen (`!isMobileDevice`, fine pointer) | Full access across all 8 routes; no mobile read-only banner rendered. |
| T-6 | AC-7 | Vitest (component/app) | Mobile read-only (`isMobileDevice`, touch-only) | Read-only banner visible; `/exams`, `/students`, `/exams/:id` Results + `MarkedSheetDrawer` + CSV export work; Upload/Scan, Review Queue, PDF build, Create Exam, Key Edit, Import CSV, `+ Add Student`, and Clear Photos hidden/blocked (incl. direct route navigation). |
| T-7 | AC-8 | Playwright (`vite preview`) | Unauthenticated deep-link checks (`/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/students`, `/review`, `/settings`) | HTTP 200 SPA fallback, redirects to `/login`, zero console/page errors, zero `/favicon.ico` 404. |
| T-8 | AC-8 | Playwright (`vite preview`) | Initial `/login` network audit + direct `.wasm` fetch | Zero `.wasm`/`opencv`/`omr.worker`/`pdf.worker` requests at boot; direct `.wasm` fetch returns 200 + `Content-Type: application/wasm`. |
| T-9 | AC-9 | Playwright (`vite preview`) | Pre-auth real Worker smoke (`browser_evaluate`) | Bundled `omr.worker` initializes OpenCV + `zxing_reader.wasm` cleanly without hang/CSP/MIME error; `pdf.worker` module loads cleanly. |
| T-10 | AC-10 | Playwright (`vite preview`) | Desktop Wide (1440×900) + Desktop Narrow (768×900) + Mobile Touch-Only (390×844) E2E | Wide & 768px desktop keep full controls with no banner; Mobile shows banner, allows read-only view/drawer/CSV export, blocks all 8 restricted actions. Recorded honestly in `tasks/TASK-*.md` (`PASS`, `route-mocked fictional fixture`, or `SKIPPED: headless auth wall / env offline`). |

## Out of Scope
- **P6.1** Real-Data Calibration & 99% Benchmark (teacher P1/P2/P4 files, locked `RosterCsvPreset`, QR mapping, 20+ real photos, blank 60-item PDF).
- Cloudflare Pages `_headers`/`_redirects` files (keep `vercel.json` as single lean primary config).
- `COOP` / `COEP` headers (unnecessary for single-threaded WASM).
- Strict `Content-Security-Policy` enforcement (would conflict with `BUG-001` `data:,` favicon or `BUG-020` `opencvLoader.ts` `new Function`; document prerequisites only).
- New npm packages (`@playwright/test`, `serve`, etc.) or dependency upgrades.
- Supabase schema migrations, RLS edits, Edge Functions, live DB writes, or executing teacher account seeding.
- Changes to production auth logic or adding auth bypasses in `src/` (only fix production code if Fail-First RED uncovers a genuine defect).
- Updating `CHANGELOG.md` (owned by `@release-manager`).
- `git push`, PR creation, or `develop -> main` merge.

## Fallback Behaviors
- **Missing `.env.local` during live Playwright verification (`LESSON-006`):** Pre-auth SPA fallback, `/login` lazy-load audit, `.wasm` MIME check, and worker smoke checks still run; authenticated Supabase E2E checks report `SKIPPED: env offline` rather than modifying `src/` auth or silently faking success.
- **Headless / remote Playwright auth wall (`LESSON-015`):** Run authenticated Desktop/768px/Mobile UI flows via Playwright `page.route` interception with fictional fixtures if outbound Supabase requests are configured, or mark live Supabase auth `SKIPPED: headless auth wall` alongside automated Vitest coverage (`T-5`, `T-6`). Close browser and stop temporary `vite preview` server (`LESSON-021`). Do not print manual checklist until user asks (`LESSON-019`).
- **Vercel edge headers vs. `vite preview`:** `vite preview` does not read `vercel.json` headers; `T-1`/`T-2`/`T-3` validate `vercel.json` statically, `T-8` checks local preview MIME serving, and `docs/deployment-guide.md` includes post-deploy `curl -I` verification on the real Vercel URL.
- **Supabase Free 7-day inactivity pause:** App renders *"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."*; `docs/deployment-guide.md` documents Dashboard unpause and retry steps.
- **Pending P6.1 calibration gate:** `P6.1` stays `[ ]`; `docs/deployment-guide.md` prominently warns against real-class grading until P1/P2/P4 calibration passes.

## Resolved Ambiguities
- Primary hosting config → Keep `vercel.json` only; skip speculative Cloudflare Pages `_headers`/`_redirects` (prompt + lean scope).
- `COOP`/`COEP` headers → Omit for single-threaded WASM builds so Supabase/third-party requests stay unaffected; document rationale in `docs/deployment-guide.md` (prompt + lean scope).
- Strict CSP header → Omit in P6.2 to avoid breaking `opencvLoader.ts` `new Function` (`BUG-020`) and `index.html` `data:,` favicon (`BUG-001`); document CSP prerequisites instead (prompt + `MEMORY.md`).
- Teacher account seeding → Supabase Dashboard or Admin API only; never raw SQL `auth.users` insert (`MEMORY.md` `SEED-009`).
- `CHANGELOG.md` ownership → Deferred to `@release-manager` (prompt).
- Manual verification checklist timing → Withhold Local/LAN URLs and P1/P2/P3 checklist from initial completion summary until user explicitly confirms local manual testing (`MEMORY.md` `LESSON-019`, `LESSON-021`).
- P6.1 calibration status → Remains `[ ]` blocked on teacher P1/P2/P4 files; zero fabricated presets/heuristics (`MEMORY.md` `LESSON-009`, prompt).
- Auth-wall E2E testing → Never bypass auth in `src/`; use pre-auth live Playwright checks + Vitest integration tests + optional route-mocked fictional fixtures in Playwright when `.env.local` defines a Supabase URL (`MEMORY.md` `LESSON-006`, `LESSON-015`, `LESSON-016`).

## Open Questions
- **Pending Reconciliation** — Exact file path and test convention for the new deployment-config/build-artifact Vitest file (suggested resolution source: `context.md` / existing `*.test.ts` layout under `src/` or root).
- **Pending Reconciliation** — Exact current contents of `vercel.json` (confirm whether any security headers already exist beyond `/assets/(.*)\.wasm` and `/(.*) -> /index.html`, and verify exact JSON key shape) (suggested resolution source: `context.md` / `vercel.json`).
- **Pending Reconciliation** — Exact `isMobileDevice` detection implementation and exact UI behavior when a mobile browser navigates directly to `/exams/new`, `/exams/:id/keys`, `/exams/:id?tab=scan`, `/exams/:id?tab=review`, or `/review` (redirect vs. blocked read-only view) (suggested resolution source: `context.md` / `src/App.tsx` and device-gating helper).
- **Pending Reconciliation** — Exact built chunk filenames emitted under `dist/assets/` for `omr.worker`, `pdf.worker`, `opencv-*.js`, and `zxing_reader.wasm`, and exact `package.json` scripts (`build`, `test`, `lint`, `typecheck`, `preview`) (suggested resolution source: `context.md` / `package.json`, `vite.config.*`, `npm run build` output).
- **Pending Reconciliation** — Exact UI labels/selectors for `Upload/Scan`, `Review Queue`, `PDF build`, `Create Exam`, `Key Edit`, `Import CSV`, `+ Add Student`, `Clear Photos`, and `MarkedSheetDrawer` trigger (`<must match codebase convention — see context.md>`) (suggested resolution source: `context.md` / screen component tests).
- **Pending Reconciliation** — Exact status row wording for `P5.3` inside `docs/api-discovery.md` and whether `.env.local` exists locally for Playwright `page.route` interception (suggested resolution source: `context.md` / `docs/api-discovery.md`).
</Spec — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config>
