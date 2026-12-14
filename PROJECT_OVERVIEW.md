# Tsek Grade — Project Overview

*Batch Photo Grader for ZipGrade Sheets*

> [!IMPORTANT]
> This document is the source of truth for every agent working on the project. If code disagrees with this document, the document wins until someone updates it on purpose. Anything still unresolved is listed under **Open Questions**. Do not guess the answers. Ask.

## 1. Problem
Teachers grade ZipGrade answer sheets by holding a phone camera over each sheet. This is slow, sensitive to lighting, and tiring for a whole class. With **Tsek Grade**, teachers **upload photos in batches** (taken in any order, at any time) and Tsek Grade scores every sheet automatically.

## 2. Goal (v1)
Tsek Grade v1 is a private, **\$0/mo hosted web app** for **one teacher** (single seeded Email/Password account; no public signup).
- **Desktop browser (full workflow):**
  1. Logs in with email and password.
  2. Uploads a global student roster (CSV).
  3. Creates an exam (`1–60` active items on the `zg60` sheet) with **up to 4 answer keys (Sets A–D)**.
  4. Uploads a batch of sheet photos (under ~50 at a time); all image processing runs **locally in the desktop browser** (Web Worker).
  5. Reviews any flagged sheets with live translucent answer overlays, resolves issues, and exports results to **UTF-8-BOM CSV** and a **compiled marked-sheet PDF**.
- **Mobile browser (read-only view):**
  - Can log in and view exams, student scores, and marked sheet images.
  - Batch uploading, scanning, and heavy PDF generation are restricted to desktop browsers.

### Non-goals (v1)
- Multiple teachers, self-serve signup, Google login, or schools (planned for v2).
- Password-reset email infrastructure (single teacher account is seeded via CLI/Supabase dashboard in v1).
- Sheet layouts other than the 60-item one (20/50/100/custom come later).
- Item analysis reports (planned for v1.1).
- Handwriting recognition: the handwritten subject line is ignored.
- Native `.xlsx` generation (UTF-8-BOM `.csv` opens cleanly in Excel).
- Any direct ZipGrade integration or API.

## 3. Sheet Anatomy (60-item, from the sample photo)
- **Header:** printed student name and section (e.g. "Santos, Alex Rivera / 11 - DIAMOND"), a handwritten subject line (ignored), and **Set A/B/C/D** boxes.
- **QR code** at the top right. The sample decodes to three dot-separated numbers (e.g. `12345.6789012.90001101`).
- **Answer grid:** 3 columns (1–20, 21–40, 41–60). Each column has 4 blocks of 5 questions. Each question has 4 choices, **A–D**.
- **Registration marks:** small solid black squares at the page corners, at the corners of the header, and **at the corners of every 5-question block**. These are the anchors for correcting perspective in each region.

## 4. Processing Pipeline (per photo, in Desktop Web Worker)
```mermaid
flowchart LR
  A["Upload photo (JPEG/PNG/WebP/HEIC)"] --> B["Decode & normalize: EXIF rotate, resize, grayscale, adaptive threshold"]
  B --> C["Detect page corner marks & warp to flat page"]
  C --> D["Decode QR & match to student"]
  C --> E["Find block marks & warp each 5-question block"]
  E --> F["Measure bubble fill (items 1..item_count)"]
  C --> G["Read Set box"]
  D & F & G --> H["Score against set key"]
  H --> I{"Confident?"}
  I -- yes --> J["Status: ok"]
  I -- no --> K["Status: flagged (Review queue)"]
  C --> L["Save compressed clean warped JPEG (~150-250 KB) to Storage"]
```

Rules:
- **Supported formats:** JPEG, PNG, WebP, and iPhone HEIC/HEIF (decoded in the Web Worker before OpenCV). Corrupt or unreadable files fail individually without aborting the batch.
- **Bubble fill:** measured as the ratio of dark pixels inside the bubble's circle. Thresholds are **relative to the darkest and lightest bubbles on the same sheet**, so results hold up under uneven lighting.
- **Local warping:** use the block registration marks to compensate for local warping (paper curl). Do not depend on a single page-level transform.
- **Multi-stage QR decoding:** try the full image, cropped QR region, upscaling, and fallback passes via `zxing-wasm`.
- **Clean warped image retention (never bake marks permanently):** discard the raw camera photo immediately after warping. Store only the **clean, compressed warped JPEG** (~150–250 KB; ~10 MB per 50-sheet exam) in Supabase Storage with a **30-day auto-delete TTL** (plus a manual "Finalize / Clear Photos" action).
- **Dynamic overlays:** render colored bubble marks live in the UI (SVG/Canvas) over the clean warped image, and burn fresh marks on demand during PDF export so review overrides and answer-key edits are always reflected accurately.

## 5. Scoring, Marking & Flag Rules
| Situation | Score effect | Flag? | Visual overlay (translucent, preserves pencil mark) |
|---|---|---|---|
| Item > `item_count` | Ignored | No | None |
| Exactly one bubble filled (matches key) | Correct (+1) | No | Translucent **green** fill/ring on shaded bubble |
| Exactly one bubble filled (wrong) | Wrong (0) | No | Translucent **red** ring/cross on student's bubble + **green outline** on correct bubble |
| Blank (within `1..item_count`) | Wrong (0) | **Yes** | Hollow **red** ring on correct bubble + subtle `BLANK` tag |
| Two or more filled | Wrong (0) | **Yes** | **Amber** ring on all shaded bubbles + **green outline** on correct bubble |
| Fill too close to threshold to call | Best guess | **Yes** | Dashed **amber** border on ambiguous bubble(s) |
| Set box blank (single-key exam) | Auto-assign sole set | No | — |
| Set box blank/ambiguous (multi-key exam) or wrong set shaded | — | **Yes**: teacher picks set | — |
| QR unreadable or no matching student | — | **Yes**: teacher picks student from roster | — |
| Page or block marks not found | — | **Yes**: `rejected`, retake needed | — |
| Same student scanned twice | Keep both until resolved (default-select EXIF-latest, fallback: later upload) | **Yes** | Side-by-side comparison in Review Queue |

Additional behavioral rules:
- **Review screen:** displays the clean warped sheet with live translucent overlays; the teacher can override any answer, the set, or the student, or dismiss/delete a duplicate or rejected sheet.
- **Answer-key edits after grading:** saving changes to an `AnswerKey` automatically recalculates `score_raw` and `score_pct` for all existing submissions of that exam/set.

## 6. Data Model (v1 — Supabase Postgres with RLS)
- **Student** *(global roster, upserted by `qr_value`; never hard-deleted if referenced by submissions)*: `id`, `name`, `section`, `qr_value`, `created_at`, `updated_at`
- **Exam**: `id`, `title`, `subject`, `layout` (`zg60`), `item_count` (`1..60`), `photos_cleared_at?`, `created_at`
- **AnswerKey**: `id`, `exam_id`, `set` (`A`–`D`), `answers[]` (length = `item_count`), `updated_at`
- **Submission**: `id`, `exam_id`, `student_id?`, `set?`, `answers[]`, `per_bubble_confidence`, `score_raw`, `score_pct`, `status` (`ok` | `flagged` | `resolved` | `rejected`), `flags[]`, `warped_image_path?`, `exif_captured_at?`, `created_at`, `updated_at`

All tables and Storage buckets are protected by **Supabase Row-Level Security (RLS)** requiring an authenticated teacher session.

## 7. Tech Stack, UI & Hosting (\$0/mo)
- **Frontend & Client-Side CV Engine:** React (Vite) + TypeScript, running `opencv.js` (WASM), `zxing-wasm`, `pdf-lib`, and a JS HEIC decoder inside a **Web Worker** (desktop browsers only for scanning/exporting).
- **UI Direction:** Airy frosted-glass cards over a **Warm Sand & Burnt Amber** bottom atmospheric gradient (`#fcfaf4` → `#ebd999` / `#b85e00`), **Olive Green (`#58771e`)** as the main action color, **Deep Slate (`#1b3644`)** typography, and a slim left icon rail (no duplicate top pill nav). Home screen prioritizes a quick-start batch drop card + Recent Exams table. Reference prototype: `preview/ui-draft-login-home.html`.
- **Frontend Hosting:** Vercel or Cloudflare Pages (Free tier, HTTPS).
- **Backend-as-a-Service:** Supabase Free (Postgres + RLS, Email/Password Auth, 1 GB Storage for 30-day warped JPEGs).
- **Layout definition:** stored as data in `layouts/zg60.json`, holding mark positions, bubble centers, and QR/Set regions so new layouts can be added without changing pipeline code.

## 8. Acceptance Criteria (v1)
- **Accuracy:** ≥99% per *question* (60/sheet) read correctly on unflagged predictions, with ≤5% of questions flagged for manual review, on a test set of 20+ real phone photos (angled, dim, crumpled).
- **Safety:** Every sheet ends up either **scored** (`ok`/`resolved`) or **flagged**/`rejected`. A wrong answer is never recorded silently.
- **Performance:** A batch of 50 photos finishes processing in under 2 minutes on a standard desktop browser without freezing the UI.
- **CSV Export:** UTF-8-BOM `.csv` with columns: `student`, `section`, `set`, `raw_score`, `percentage`, `status`, and the active answers (`1..item_count`). Includes scanned submissions by default with a toggle to include absent roster students; shows a warning banner if unresolved `flagged` rows remain; excludes `rejected` sheets.
- **PDF Compilation Export:** Generated on demand (~150–250 KB/page, A4/Letter, ~8–12 MB per 50-sheet class) using the latest answers and key. Sorted by **Section → Student Name (A–Z)**. Each page stamps a top header banner (`Student Name · Section · Set · Raw Score · Percentage`), overlays translucent marks, watermarks unresolved `flagged` sheets (`NEEDS REVIEW`), and excludes `rejected` sheets.
- **Privacy & Device Gating:** Unauthenticated users cannot read or write any data. Mobile browsers are restricted to read-only viewing.

## 9. Open Questions (Pending Teacher Inputs)
1. **QR format (P1):** What do the three dot-separated numbers in the ZipGrade QR (e.g. `12345.6789012.90001101`) represent, and which segment matches the ZipGrade student CSV? *(Needs more sample sheets or the CSV export.)*
2. **Student CSV format (P2):** Exact column names and encoding of the ZipGrade student export. *(Assumption: support flexible column mapping until confirmed.)*
3. **Calibration & test data (P4):** At least 20 real phone photos (good, angled, dim, crumpled) plus the blank 60-item PDF to calibrate `layouts/zg60.json` and verify the ≥99% accuracy AC *(plus 5–10 real 2-sheet / 4-sheet photos later for v1.1 multi-sheet validation)*.

## 10. Roadmap
- **v1:** Everything above (single teacher Email/Password auth, desktop-only 1-sheet-per-photo client-side scanning, mobile read-only view, CSV + compiled marked-sheet PDF export, \$0/mo stack).
- **v1.1:**
  - **Item analysis:** percent correct per question, most-chosen wrong answer.
  - **Multi-sheet-per-photo scanning (`max_sheets` 1–4):**
    - Per-batch segmented selector (`1` · `2` · `3` · `4` max sheets, defaulting to `1`) above the Scan & Upload dropzone.
    - **Registration-mark-first segmentation** (never QR-first, so unreadable QRs still create `flagged` submissions rather than disappearing).
    - Treated as "up to N": shows `detected / max N` per photo and highlights photos where `detected < max_sheets` with a one-click *"Confirm count"* dismiss.
    - **Minimum resolution gate** (e.g. ≥ 900 × 1200 px per sheet crop; smaller crops rejected upfront as `LOW_RESOLUTION`).
    - Requires non-overlapping sheets with visible table gaps (supports individual 0°/90°/180°/270° rotation).
    - Partial failures keep a temporary ~150 KB annotated overview thumbnail of the full source photo (green boxes on detected sheets) until dismissed; adds `source_filename` + `sheet_index` (`1..N`) to `Submission`.
    - Keeps ≥99% per-question accuracy on unflagged predictions (allowing a higher review flag rate of ≤10–15%) and targets `< 2 min` per 50 sheets processed 1 crop at a time.
- **v2:** Multiple teachers with Google OAuth login, more layouts (20/50/100/custom), class management.
