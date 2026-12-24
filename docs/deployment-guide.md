# Tsek Grade — Free-Tier Deployment & Operations Guide

> Zero-secret operations runbook for deploying Tsek Grade (`React + Vite + TypeScript + Web Worker WASM + Supabase Free`) on **$0/mo Vercel Free + Supabase Free**.
> Source of truth for hosting rules: [`vercel.json`](../vercel.json) · Env template: [`.env.example`](../.env.example).

> [!CAUTION]
> **P6.1 Real-Data Calibration Gate Still Pending:** Do **not** use this deployment for live real-class grading until **P6.1** passes against the teacher's real **P1** (QR mapping), **P2** (ZipGrade CSV preset), and **P4** (blank 60-item PDF + 20+ real labeled phone photos, `>= 99.0%` accuracy / `<= 5.0%` flagged rate). See [`docs/implementation-plan.md`](./implementation-plan.md).

---

## 1. Vercel Free Setup & Environment Variables

1. Import the repository into Vercel (Framework Preset: **Vite**).
2. Confirm build settings:
   - **Build Command:** `npm run build` (runs `npm run typecheck && vite build`)
   - **Output Directory:** `dist`
   - **Install Command:** default (`npm install`)
3. Configure **Environment Variables** in Vercel Project Settings (Production & Preview) using values from your Supabase project's **Settings → API**:
   - `VITE_SUPABASE_URL` — project HTTPS URL (`https://<project-ref>.supabase.co`)
   - `VITE_SUPABASE_PUBLISHABLE_KEY` — Supabase publishable/anon client key only (**NEVER** set or expose `service_role` in `VITE_*` variables)
4. **Build-Time Baking & Mandatory Fresh Redeploy:**
   - Vite bakes `VITE_*` variables into the static `dist/assets/` JS bundle at build time.
   - Any edit to `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` in Vercel Settings requires triggering a **fresh redeploy** (with build cache cleared if needed) before the live bundle picks up the updated values.

---

## 2. Hosting Headers, SPA Rewrites & CSP Rationale

[`vercel.json`](../vercel.json) is the sole primary hosting configuration. Speculative Cloudflare Pages `_headers` / `_redirects` files are intentionally omitted until a secondary host is adopted.

### Active Rules in `vercel.json`
- **SPA Deep-Route Rewrite:** `/((?!assets/).*) -> /index.html` resolves direct loads and browser refreshes on `/login`, `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `/students`, `/review`, and `/settings` without swallowing missing `/assets/*` hashed chunks into `200 text/html`.
- **WASM MIME & Caching:** `/assets/(.*)\.wasm` sets `Content-Type: application/wasm` and `Cache-Control: public, max-age=31536000, immutable` so `zxing_reader-*.wasm` streams cleanly.
- **Hashed Asset Caching:** `/assets/(.*)` sets `Cache-Control: public, max-age=31536000, immutable` for Vite-hashed bundles (including the lazy-loaded `opencv-*.js`, `omr.worker-*.js`, `pdf.worker-*.js`, and `wasm-bundle-*.js` chunks).
- **Safe Baseline Security Headers (`/(.*)`):**
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `X-Frame-Options: DENY`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()` (photo scanning uses `<input type="file">`, never `getUserMedia`).

### Why `COOP` / `COEP` Are Omitted
- Current builds of `@techstark/opencv-js`, `zxing-wasm`, `libheif-js`, and `pdf-lib` are **single-threaded** and contain zero `SharedArrayBuffer` or `Atomics` usage.
- Adding `Cross-Origin-Embedder-Policy: require-corp` risks blocking external resources that do not emit `Cross-Origin-Resource-Policy` headers — specifically Google Fonts (`index.html`) and private Supabase Storage signed URL images (`src/hooks/useWarpedSheetImage.ts`). Only revisit `COOP`/`COEP` if migrating to a multi-threaded WASM build.

### CSP Prerequisites (Not Enforced Yet)
Do **not** enable a strict `Content-Security-Policy` header until all runtime requirements below are explicitly allowed (or replaced) and tested in `Content-Security-Policy-Report-Only` mode first:
- **`script-src`:** Must include `'self' 'unsafe-eval' 'wasm-unsafe-eval'` because both `src/workers/opencvLoader.ts` (`new Function` loader avoiding Vite 8 Emscripten CJS `.then` hang) and Emscripten embind inside `opencv-*.js` require runtime function evaluation and WASM compilation.
- **`worker-src`:** Must allow `'self'` (for `omr.worker-*.js` and `pdf.worker-*.js`).
- **`img-src`:** Must allow `'self' data: blob: https://*.supabase.co` — `index.html` uses `<link rel="icon" href="data:," />` (or replace with a static favicon under `public/` served from `'self'`), `useWarpedSheetImage.ts` loads private Supabase Storage signed URLs, and image decoding uses `blob:` URLs.
- **`style-src` & `font-src`:** Must allow `'self' 'unsafe-inline' https://fonts.googleapis.com` (React inline styles in `MarkedSheetView.tsx`, `ExamsDashboardScreen.tsx`, `SettingsScreen.tsx` plus Google Fonts stylesheet) and `font-src 'self' https://fonts.gstatic.com`.
- **`connect-src`:** Must allow `'self' data: blob: https://*.supabase.co` (Supabase Auth/PostgREST/Storage calls plus worker asset/WASM fetches).

---

## 3. Supabase Auth, RLS & 1-Time Teacher Account Seeding

1. **Disable Public User Signups:**
   - Open **Supabase Dashboard → Authentication → Providers → Email** (and **Sign In / Providers** settings) and turn **OFF** *"Allow new users to sign up"*.
   - Confirm **Row Level Security (RLS)** stays enabled on `public.students`, `public.exams`, `public.answer_keys`, `public.submissions`, and `storage.objects` (`warped-sheets` bucket remains private, `public = false`).
2. **Provision the Single v1 Teacher Account (1-Time):**
   - Create the teacher Email/Password account using **Supabase Dashboard → Authentication → Users → Add user → Create new user** (with **Auto Confirm User** enabled), **or** via the **Supabase Auth Admin API** (`supabase.auth.admin.createUser(...)`).
   - **NEVER insert directly into `auth.users` via raw SQL (`INSERT INTO auth.users ...`):**
     - Raw SQL inserts leave GoTrue token columns (`confirmation_token`, `recovery_token`, `email_change`, `email_change_token_new`, etc.) as `NULL`, causing GoTrue login to crash with HTTP 500 (`Scan error ... converting NULL to string`).
     - Raw SQL also skips the matching `auth.identities` row and fails on `ON CONFLICT (email)` (`42P10`) because `auth.users.email` uses a partial unique index.

---

## 4. Supabase Free 7-Day Inactivity Wake-Up

Supabase Free projects automatically pause after 7 days of inactivity. When paused, Tsek Grade detects the unreachable/503 response and displays:

> *"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."*

**Recovery Steps:**
1. Open the project in **Supabase Dashboard** and click **Restore project / Unpause**.
2. Wait 1–2 minutes until the project status shows **Active** (Healthy).
3. Return to Tsek Grade and click **Retry** on the banner (no data is lost; queued in-memory UI state stays intact).

---

## 5. `develop -> main` Release Smoke Checklist

Run these checks locally and against the deployed Vercel URL before promoting `develop -> main`:

### Local Pre-Release Checks
- [ ] `npm run build` succeeds with zero TypeScript or bundler errors.
- [ ] `npm test` and `npm run lint` pass with zero failures.
- [ ] Local production preview (`npm run preview`) serves `/login` with zero console errors, zero `/favicon.ico` 404s, and zero eager `.wasm` / `opencv` / worker requests on boot.

### Live Vercel Edge-Header & Routing Checks (`curl -I` / DevTools `HEAD`)
Replace `<DEPLOY_URL>` with your Vercel Preview or Production URL (with **no** trailing `/`) and `<WASM_FILE>` with the built filename under `dist/assets/` (e.g., `zxing_reader-*.wasm`):

> [!NOTE]
> Omit any trailing `/` on `<DEPLOY_URL>` (a double slash like `//assets/...` triggers `HTTP/2 308`). If Vercel Deployment Protection (SSO) is enabled on Preview deployments, raw `curl` receives `HTTP/2 302` to `vercel.com/sso-api`; verify headers instead via `vc curl -I "<DEPLOY_URL>/..."` or from a signed-in browser's DevTools Console:
> ```js
> for (const path of ["/assets/<WASM_FILE>", "/assets/does-not-exist-check.js", "/exams/test-id"]) {
>   const r = await fetch(path, { method: "HEAD" });
>   console.log(path, r.status, Object.fromEntries(r.headers));
> }
> ```

```bash
# 1. Verify SPA deep-route fallback returns HTTP 200 text/html + baseline security headers
curl -sSI "<DEPLOY_URL>/exams/11111111-1111-4111-8111-111111111111/keys"
# Expect: HTTP/2 200, content-type: text/html, x-content-type-options: nosniff,
#         referrer-policy: strict-origin-when-cross-origin, x-frame-options: DENY,
#         permissions-policy: camera=(), microphone=(), geolocation=()
# Expect ABSENT: cross-origin-opener-policy, cross-origin-embedder-policy

# 2. Verify emitted .wasm asset serves application/wasm + immutable 1-year cache
curl -sSI "<DEPLOY_URL>/assets/<WASM_FILE>"
# Expect: HTTP/2 200, content-type: application/wasm,
#         cache-control: public, max-age=31536000, immutable

# 3. Verify missing /assets/* path returns 404 (NOT 200 text/html SPA fallback)
curl -sSI "<DEPLOY_URL>/assets/does-not-exist-check.js"
# Expect: HTTP/2 404
```

### Live Functional Smoke Checks
- [ ] Unauthenticated deep link `/exams` redirects to `/login` with zero console errors and zero `.wasm` / `opencv` / worker network requests.
- [ ] Authenticated desktop (wide and `768px` narrow split-screen) can access `/exams`, `/exams/new`, `/exams/:id`, `/exams/:id/keys`, `?tab=scan`, `?tab=review`, `/students`, and `/settings`.
- [ ] Authenticated mobile touch-only device shows the read-only mobile notice, allows inspecting results / `MarkedSheetDrawer` / CSV export, and blocks Upload/Scan, Review Queue, Marked PDF export, Create Exam, Key Edit, Import CSV, `+ Add Student`, and Clear Photos.
- [ ] **Real-class launch blocker:** Verify **P6.1** (`docs/implementation-plan.md`) is completed (`[x]`) with real teacher P1/P2/P4 calibration data before grading real student answer sheets.
