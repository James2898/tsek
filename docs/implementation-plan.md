# Tsek Grade v1 — SDD + Fail-First TDD Implementation Plan

> [!IMPORTANT]
> **Source of Truth:** [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md) · **Workflow & Edge Cases:** [workflow.md](./workflow.md) · **Locked UI Prototype (Sand/Amber):** [ui-draft-login-home.html](../preview/ui-draft-login-home.html).
> Every implementation item below is designed to be executed through **`/project-manager`** with strict **Spec-Driven Development (SDD)** and **Fail-First Test-Driven Development (TDD)** so no agent assumes behavior.

---

## 1. How SDD + Fail-First TDD Maps to `@project-manager` Orchestration

Each phase item (`P0.1` – `P6.2`) keeps its own explicit Spec + Fail-First RED tests, and from **PR #6 onward** related sub-items are bundled into **browser-verifiable vertical-slice PRs** (see §4) so every PR lands an interactive UI flow that can be manually verified in the live browser — no logic-only PRs. No production code is written until both the **spec contract** and a **failing RED test** exist.

```mermaid
flowchart TD
  PM["/project-manager receives Phase Item (e.g. P3.1)"] --> PF["0. Pre-flight Already-Done Check (git log + files)"]
  PF --> P1["1. Parallel: @codebase-explorer || @requirements-engineer"]
  P1 --> T2{"Tier 2? (DB / Auth / WASM / Exports / 5+ states)"}
  T2 -- Yes --> IC["2. PM Discover (docs/api-discovery.md) -> @integration-contract"]
  T2 -- No --> TL["3. @task-logger -> tasks/TASK-YYYYMMDD-xxx.md (Spec + ACs + Fail-First Tests)"]
  IC --> TL
  TL --> RED["4a. @fullstack-developer: WRITE FAILING TESTS FIRST (RED) -> run npm test -> log failure"]
  RED --> GRN["4b. @fullstack-developer: Minimal Implementation (GREEN) -> Refactor -> npm test + build"]
  GRN --> P2["5. Parallel: @release-manager || @validator-agent (Consolidated fix-loop, max 2 retries)"]
  P2 --> LV["6. @live-verifier (if UI changed; skipped for pure domain/worker logic)"]
  LV --> DM["7. Conditional @debug-memory -> MEMORY.md"]
  DM --> MV["8. Optional Manual Verification (Local + LAN URLs) -> Mark item done"]
```

### Mandatory Anti-Assumption Rules (Enforced in Every Task File)
1. **Spec Before Code (SDD):** `@task-logger` must copy the exact Acceptance Criteria (`AC-1..N`) and the **Fail-First Test Matrix** into `tasks/TASK-<date>-<id>.md`. `@fullstack-developer` implements from that file alone.
2. **Prove RED Before GREEN (TDD):** Every task's `Resolution` section must record:
   - **RED Evidence:** Exact test command + failing assertion output *before* production code exists (proving the test fails for the right reason, not a missing import or false positive).
   - **GREEN Evidence:** Exact passing test output + `npm run build` / typecheck pass after implementation.
3. **Never Mock Away Unknowns (P1, P2, P4 Gate):**
   - Pure logic (scoring, duplicates, CSV/PDF formatting, geometry math) uses deterministic unit fixtures.
   - Any code depending on **P1 (QR segment mapping)**, **P2 (real ZipGrade CSV columns)**, or **P4 (20+ real photos + blank 60-item PDF)** is isolated behind typed adapter configs and gated by **Phase 6 Calibration Red Tests** that intentionally stay RED until real teacher files arrive.
4. **Database & Package Safety Guards:**
   - Before installing npm packages or applying Supabase SQL migrations (`P0.1`, `P1.1`), stop and get explicit user approval with exact package lists / SQL statements.

---

## 2. Phase Roadmap & Dependencies

```mermaid
flowchart LR
  P0["Phase 0: Foundation, TDD Harness & Sand/Amber UI Shell"] --> P1["Phase 1: Supabase Schema, RLS, Storage & Auth"]
  P1 --> P2["Phase 2: Global Roster & CSV Upsert"]
  P1 --> P3["Phase 3: Exam CRUD, Keys & Pure Scoring Engine"]
  P2 & P3 --> P4["Phase 4: Desktop Web Worker OMR & Batch Upload"]
  P4 --> P5["Phase 5: Live Overlays, Review Queue, CSV/PDF & 30d TTL"]
  P5 --> P6["Phase 6: Real-Photo Calibration (P1/P2/P4) & Launch"]
```

---

## 3. Detailed Implementation Phases

### Phase 0 — Foundation, TDD Harness & Design System Shell

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P0.1** | [x] | **Repo Bootstrap & TDD Harness** (`Vite + React + TS`, `Vitest + Testing Library`, `ESLint`, `docs/api-discovery.md`, `CHANGELOG.md`) | **Tier 1** | Clean greenfield scaffold at repository root; npm scripts `test`, `test:watch`, `build`, `dev --host`. *(Requires user approval before `npm install`.)* | 1. Canary assertion test (`expect(appReady).toBe(true)`) fails RED before scaffold export exists.<br>2. Path/alias + TypeScript strict compile check fails on invalid types. |
| **P0.2** | [x] | **Sand/Amber Frosted Design System & Device Capability Guard** (`tokens.css`, `AppShell`, slim left icon rail, `useDeviceMode`) | **Tier 1** | Locks **Option 3 (Sand & Amber)** gradient (`#fcfaf4` → `#ebd999` / `#b85e00`), `#58771e` Olive main, `#1b3644` Slate text, no top pill nav. Gates scanning by pointer/platform capability (`!isMobileDevice`), NOT viewport width alone. | 1. Touch-only mobile UA returns `mode = 'mobile-readonly'` and renders read-only banner.<br>2. Narrow split-screen desktop (`768px` width, fine pointer) still returns `mode = 'desktop'`.<br>3. Mobile mode hides desktop-only action controls. |

---

### Phase 1 — Supabase Schema, RLS, Storage & Teacher Auth

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P1.1** | [x] | **Supabase Schema, RLS Policies & Storage Bucket** (`students`, `exams`, `answer_keys`, `submissions`, private `warped-sheets` bucket + `docs/api-discovery.md`) | **Tier 2** | Exact v1 tables from [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md) §6 (`item_count` 1–60, `photos_cleared_at`, `exif_captured_at`, `warped_image_path`). Strict RLS: anon role gets 0 rows and 401/403 on all tables & storage. *(Present exact SQL to user before running.)* | 1. Contract/schema validation test fails when `item_count` is `0` or `61`, or `set` is outside `A–D`.<br>2. RLS integration check fails if unauthenticated client can `SELECT`/`INSERT` any table or read `warped-sheets`.<br>3. Delete constraint test fails if a referenced `Student` can be hard-deleted. |
| **P1.2** | [x] | **Login Screen, Session Lifecycle & Paused-DB Recovery** (`/login`, `AuthGuard`, session refresh modal) | **Tier 2** | Single seeded Email/Password teacher login (no public signup link). Detects expired JWT mid-session (inline re-login modal preserving in-memory queue) and detects Supabase Free 7-day pause (friendly unpause banner). | 1. Unauthenticated visit to `/exams` redirects to `/login`.<br>2. Invalid credentials render inline error without clearing email.<br>3. Simulated 503/unreachable Supabase response renders the *"Database is sleeping (free tier)"* banner.<br>4. Expired token event opens inline re-login modal without unmounting active workspace state. |

---

### Phase 2 — Global Student Roster & ZipGrade CSV Import

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P2.1** | [x] | **Pure CSV Parser, Encoding Fallback & Dry-Run Diff Engine** (`src/domain/rosterCsv.ts`) | **Tier 1** | Parses UTF-8 and Windows-1252 fallback (`Peña` / `Ñ` preserved), supports flexible column mapping (for P2), blocks duplicate `qr_value` within the same CSV with line numbers, computes `{ newCount, updatedCount, skipped }`. | 1. Windows-1252 encoded buffer with `Peña, Mateo` decodes without mojibake (`PeÃ±a`).<br>2. CSV with duplicate `qr_value` on rows 3 and 7 returns validation errors citing lines 3 & 7.<br>3. Dry-run diff against existing roster accurately separates inserts vs section-transfer updates.<br>4. Quoted commas (`"Santos, Alex Rivera"`) parse as one field. |
| **P2.2** | [x] | **Student Roster Screen & CSV Import Modal** (`/students`, `CsvImportModal`, inline `+ Add Student`) | **Tier 2** | Searchable/section-filterable global roster. Desktop: CSV upload → 5-row preview + column mapping → dry-run summary → upsert on `qr_value`. Mobile: read-only table (import/add hidden). | 1. Confirm button stays disabled when CSV has duplicate `qr_value` errors.<br>2. Upserting an updated CSV updates section without removing existing students absent from the new file.<br>3. Mobile read-only mode hides `Import CSV` and `+ Add Student`. |

---

### Phase 3 — Exam CRUD, Variable Answer Keys & Pure Scoring Engine

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P3.1** | [x] | **Pure Scoring, Flagging, Auto-Rescore & Duplicate Engine** (`src/domain/scoring.ts`) | **Tier 1** | Implements every rule in Overview §5: `1..item_count` active items (items > `item_count` ignored & never flagged); single bubble match/mismatch; blank → wrong + flag; 2+ filled → wrong + flag; low-confidence → best guess + flag; single-key exam auto-assigns blank Set box; multi-key invalid/blank Set → flag; duplicate detection by `student_id` (both on scan and on manual assignment) with EXIF-latest default (fallback: later `created_at`). | 1. 40-item exam ignores a shaded bubble on Q41 (`score_pct` uses `/40`, zero flags).<br>2. Single-key exam (Set A only) with blank Set box auto-assigns `A` with no flag; shading `B` triggers `INVALID_SET`.<br>3. Blank, multi-fill, and low-confidence items each return exact expected flag codes and score effects.<br>4. Duplicate tie-breaker picks newer `exif_captured_at` even when uploaded earlier; falls back to `created_at` when EXIF missing.<br>5. Editing Set B key recalculates `score_raw`/`score_pct` for Set B submissions only, preserving manual teacher overrides. |
| **P3.2** | [x] | **Exams Dashboard & Exam/Answer Key Editor** (`/exams`, `/exams/new`, `/exams/:id/keys`) | **Tier 2** | Home dashboard (4-KPI strip, Quick-Start scan banner, filterable Recent Exams table, Section Progress, Queue & Storage). Key Editor with `item_count` (1–60), Sets A–D tabs, interactive 3-column 60-item grid, and batch auto-rescore on save after grading. | 1. Changing `item_count` from 60 to 40 dims Q41–Q60 and validates only 1–40.<br>2. Saving an edited key on an exam with existing submissions triggers batch rescore and shows updated averages on `/exams/:id`.<br>3. Changing `item_count` after submissions exist is safely guarded per workflow rules. |

---

### Phase 4 — Desktop Web Worker OMR Engine & Batch Upload

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P4.1** | [x] | **Web Worker Runtime, Image/HEIC Decoder & Crash Recovery** (`src/workers/omr.worker.ts`, `src/services/scannerClient.ts`) | **Tier 2** | Lazy-loads `opencv.js` + `zxing-wasm` with loading indicator, detects JPEG/PNG/WebP/HEIC via magic bytes, applies EXIF orientation + extracts `exif_captured_at`, processes 1–2 files at a time with explicit `cv.Mat.delete()`, catches corrupt files per-file, and auto-respawns Worker on crash. | 1. Corrupt/zero-byte file returns `status: 'rejected', flag: 'UNREADABLE_FILE'` while subsequent valid files in the same batch still succeed.<br>2. Simulated Worker `onerror` marks only the active file `WORKER_ERROR`, spawns a fresh Worker, and completes remaining queue items.<br>3. HEIC magic-byte detector routes `.heic` buffers through the JS HEIC decoder before OpenCV.<br>4. Memory hygiene test verifies every allocated `Mat` wrapper calls `.delete()` in `finally`. |
| **P4.2** | [x] | **Data-Driven OMR Geometry, Block Warp & QR Pipeline** (`layouts/zg60.json`, `src/workers/omrPipeline.ts`) | **Tier 2** | Loads coordinates from `layouts/zg60.json` (placeholder normalized geometry until P4). Corner-mark warp, 0°/90°/180°/270° rotation detection, 12 block-level homographies (4 blocks × 3 cols), per-sheet relative bubble fill thresholds, multi-stage QR decode (full → crop → upscale), and compressed clean warped JPEG output (~150–250 KB). | 1. Synthetic cleanly shaded `zg60` image decodes all 60 items at 100% accuracy.<br>2. 90° and 180° rotated synthetic sheet auto-orients and scores identically.<br>3. Uneven linear lighting gradient across the sheet still reads all bubbles accurately via relative per-sheet thresholding.<br>4. Missing corner mark rejects cleanly with `MARKS_NOT_FOUND` (never silently guesses).<br>5. Smudged borderline bubble emits `LOW_CONFIDENCE` flag instead of silent misread. |
| **P4.3** | [x] | **Scan & Upload Tab & Per-Sheet Persistence** (`/exams/:id?tab=scan`) | **Tier 2** | Desktop-only drag-and-drop (up to ~50 photos), live per-file status queue (`Queued → Scanning → OK / Flagged / Rejected`), immediate per-sheet upload of clean warped JPEG to `warped-sheets` + insert into `submissions`, `beforeunload` warning while active. | 1. Dropping 5 files saves each completed sheet to Supabase immediately (not waiting for file #5).<br>2. `beforeunload` handler activates while scanning and clears when queue reaches idle.<br>3. Unreadable QR still uploads warped JPEG and inserts `status = 'flagged'` (`QR_UNREADABLE`). |

---

### Phase 5 — Live Overlays, Review Queue, Exports (CSV + PDF) & Storage TTL

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P5.1** | [x] | **Dynamic Marked Sheet Overlay, Results Tab & Inspector Drawer** (`/exams/:id`, `MarkedSheetCanvas`, `MarkedSheetDrawer`) | **Tier 2** | Translucent overlays drawn live over clean warped JPEG (green correct, red wrong + green key outline, hollow red + `BLANK`, amber multi-fill + green outline, `NEEDS REVIEW` watermark on `flagged`). Results tab with KPIs, warning banner for flags, absent-student toggle, and read-only mobile drawer support. | 1. Overlay renderer produces exact expected visual state for `correct`, `wrong`, `blank`, `multi`, and `flagged` items.<br>2. Updating answer key re-renders overlays dynamically without modifying the stored warped JPEG.<br>3. Toggling *"Include absent students"* adds unscanned roster rows with `status = 'absent'` and empty scores. |
| **P5.2** | [x] | **Review Queue & Duplicate Side-by-Side Resolver** (`/exams/:id?tab=review`) | **Tier 2** | Filter pills (`Bubble/QR`, `Duplicate`, `Rejected`), interactive click-to-override bubbles with live score update, searchable student dropdown + inline quick-add (re-running duplicate detection on manual assignment!), Set picker, Side-by-Side duplicate resolver (deletes losing scan + its Storage JPEG), and Rejected dismiss. | 1. Clicking a bubble override updates `score_raw`, `score_pct`, clears that item's flag, and transitions `flagged → resolved` once all flags clear.<br>2. Manually assigning a student who already has a submission triggers `DUPLICATE_STUDENT` on both records.<br>3. Picking a duplicate winner removes the loser row + Storage path and clears `DUPLICATE_STUDENT` on the winner. |
| **P5.3** | [x] | **CSV Export, On-Demand Marked PDF Builder & 30-Day Storage TTL** (`src/domain/csvExport.ts`, `src/workers/pdf.worker.ts`, `/settings`) | **Tier 2** | RFC 4180 UTF-8-BOM `.csv` (excludes `rejected`, includes `status` + `1..item_count`, optional absent rows). On-demand Web Worker PDF (`pdf-lib`, Section → Name A–Z, printed header score banner, burnt fresh translucent marks, `NEEDS REVIEW` watermark, ~150–250 KB/page). Settings screen with 1 GB meter, 30-day auto-purge on desktop login, and manual **Clear Photos** (disables PDF button with tooltip; CSV stays enabled). | 1. CSV output starts with UTF-8 BOM (`\uFEFF`), properly quotes `"Santos, Alex Rivera"`, excludes `rejected` rows, and matches `item_count` columns.<br>2. PDF builder sorts pages by `section ASC, name ASC`, places unmatched students last under `Unassigned`, excludes `rejected`, and stamps header banner.<br>3. After **Clear Photos** (or 30-day TTL), `photos_cleared_at` is set, PDF button is disabled with tooltip, and CSV export still succeeds. |

---

### Phase 6 — Real-Photo Calibration Gate (P1 / P2 / P4) & Launch

| ID | Status | Deliverable | PM Tier | Key Spec / Contract | Fail-First RED Tests (Write Before Code) |
|---|---|---|---|---|---|
| **P6.1** | [ ] | **Real-Data Calibration & 99% Accuracy Benchmark** (`layouts/zg60.json`, ZipGrade QR/CSV presets) | **Tier 2 (Blocked on P1, P2, P4)** | Calibrates `layouts/zg60.json` from blank 60-item PDF (**P4**), locks QR segment extractor (**P1**) and default ZipGrade CSV mapping (**P2**), and runs automated benchmark against 20+ real labeled phone photos. | **Hard Release Gate (intentionally RED until P1/P2/P4 arrive):**<br>1. Per-question accuracy on unflagged predictions across 20+ real photos **≥ 99.0%**.<br>2. Flagged question rate **≤ 5.0%**.<br>3. Zero silent misreads across ground-truth labeled set.<br>4. 50-photo batch runtime on desktop **< 120 seconds**. |
| **P6.2** | [x] | **Mobile Read-Only E2E Check & Free-Tier Deployment Config** (`vercel.json`, `docs/deployment-guide.md`, automated config & capability E2E tests) | **Tier 1** | Verifies mobile read-only flow end-to-end, configures static SPA rewrites & WASM MIME/caching headers, and documents 1-time teacher account seeding + Supabase Free wake-up steps. | 1. Production build serves `.wasm` assets with `application/wasm` and clean SPA fallback on `/exams/:id`.<br>2. Live Playwright check confirms desktop full flow + mobile read-only restriction. |

---

## 4. Vertical-Slice PR Bundles & How to Execute with `/project-manager`

To avoid review overhead on logic-only PRs, remaining sub-items (`P2.2` – `P6.2`) are grouped into **browser-verifiable vertical-slice PRs**. Pure domain/worker sub-items (`P3.1`, `P4.1`, `P4.2`) still run full SDD + Fail-First TDD, but stay on the feature branch until their UI counterpart is wired and runnable. For large bundles (such as Phase 4), work may span 1–2 sessions on the **same feature branch**, opening **one PR** once the end-to-end UI flow is ready for manual verification.

| PR Bundle | Included Items | Branch Name (Suggested) | Browser-Verifiable Deliverable |
|---|---|---|---|
| **PR #1 – #5** *(Done)* | `P0.1`, `P0.2`, `P1.1`, `P1.2`, `P2.1` | *(merged)* | Foundation, Sand/Amber Shell, Supabase Schema/RLS/Storage, Auth/Login, Pure CSV Engine |
| **PR #6** | **`P2.2`** *(completes Phase 2)* | `feature/p2-2-student-roster-ui` | `/students` roster table, `CsvImportModal` (5-row preview, mapping, duplicate-line block), `+ Add Student`, mobile read-only |
| **PR #7** | **`P3.1` + `P3.2`** *(Phase 3)* | `feature/p3-exams-keys-scoring` | Pure scoring/flagging/rescore engine (`src/domain/scoring.ts`) + `/exams`, `/exams/new`, `/exams/:id/keys` (`item_count` 1–60, Sets A–D, live auto-rescore) |
| **PR #8** | **`P4.1` + `P4.2` + `P4.3`** *(Phase 4)* | `feature/p4-omr-worker-scan` | Web Worker OMR (`opencv.js`, `zxing-wasm`, HEIC, `zg60.json`) + `/exams/:id?tab=scan` live batch upload & per-sheet Supabase persistence |
| **PR #9** | **`P5.1` + `P5.2`** *(Phase 5 — Review)* | `feature/p5-overlays-review-queue` | `/exams/:id` Results + `MarkedSheetDrawer` live overlays + `?tab=review` bubble overrides & side-by-side Duplicate Resolver |
| **PR #10** | **`P5.3`** *(Phase 5 — Export & TTL)* | `feature/p5-3-exports-storage-ttl` | UTF-8-BOM CSV export, Web Worker compiled Marked PDF, `/settings` 1 GB meter, 30-day TTL & manual Clear Photos |
| **PR #11** | **`P6.2`** *(Phase 6 — Deploy Config & E2E; `P6.1` remains blocked on P1/P2/P4)* | `feature/p6-2-e2e-deploy-config` | Mobile read-only E2E & Vercel Free deployment config (`P6.1` real-photo calibration benchmark follows once P1/P2/P4 arrive) |

Invoke `/project-manager` with an explicit citation to the active PR bundle and sub-item(s) so the PM inlines the exact specs and enforces the fail-first TDD gate:

```text
/project-manager Implement P3.1 + P3.2 from docs/implementation-plan.md (PR #7 vertical slice: Pure Scoring Engine + Exams Dashboard & Answer Key Editor).
Enforce strict SDD + Fail-First TDD: write failing RED tests first, record RED output, then implement minimally to GREEN.
```

Execution order: **PR #6 (`P2.2`)** → **PR #7 (`P3.1 + P3.2`)** → **PR #8 (`P4.1 + P4.2 + P4.3`)** → **PR #9 (`P5.1 + P5.2`)** → **PR #10 (`P5.3`)** → **PR #11 (`P6.2`)** → *(once teacher provides P1/P2/P4)* → **PR #12 (`P6.1`)**.
