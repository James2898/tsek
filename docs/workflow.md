# Tsek Grade v1 — Workflow & Edge Cases

> [!NOTE]
> Grounded in [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md). Architecture: React (Vite) + Web Worker (`opencv.js` WASM, `zxing-wasm`, `pdf-lib`, HEIC decoder) on Vercel/Cloudflare Pages + Supabase Free (Auth, Postgres + RLS, 1 GB Storage).

---

## 1. Device & Access Flow

```mermaid
flowchart TD
  U["Teacher opens Tsek Grade URL"] --> A{"Authenticated session?"}
  A -- No --> L["Email/Password Login Screen"]
  L --> S["Supabase Auth verify"]
  S -- Invalid / Rate limited --> L
  S -- Valid --> D{"Device viewport / capability check"}
  A -- Yes --> D
  D -- "Desktop (full mode)" --> DF["Full Workspace: Roster, Exams, Keys, Batch Scan, Review Queue, CSV/PDF Export"]
  D -- "Mobile (read-only mode)" --> MR["Read-Only View: Exams, Student Scores, Marked Sheets (Scan/Upload/Edit/PDF Build disabled with desktop notice)"]
```

---

## 2. End-to-End Batch Scanning & Export Sequence (Desktop)

```mermaid
sequenceDiagram
  actor Teacher
  participant UI as React UI (Main Thread)
  participant Worker as OMR Web Worker (WASM)
  participant Storage as Supabase Storage (30d TTL)
  participant DB as Supabase Postgres (RLS)

  Teacher->>UI: Drop batch of up to 50 photos
  UI->>UI: Filter unsupported types & queue files
  loop For each photo (1..N sequentially or pool of 2)
    UI->>Worker: Post file buffer + exam item_count + keys + zg60.json
    Worker->>Worker: Decode (HEIC/JPEG/PNG/WebP) + EXIF rotate + extract EXIF timestamp
    Worker->>Worker: Detect page corners -> warp clean sheet
    alt Corner or block marks missing
      Worker-->>UI: Result: status=rejected, flags=[MARKS_NOT_FOUND]
    else Marks found
      Worker->>Worker: Multi-stage QR decode (full -> crop -> upscale)
      Worker->>Worker: Block-level warp -> relative bubble fill (1..item_count) -> Set box
      Worker->>Worker: Compress clean warped JPEG (~150-250 KB)
      Worker-->>UI: Result: answers, confidences, set, qr_value, flags, warpedJpegBlob
      UI->>Storage: Upload clean warped JPEG (exam_id/submission_id.jpg)
    end
    UI->>DB: Insert Submission (status: ok | flagged | rejected)
    UI-->>Teacher: Update per-file progress bar (X / N done)
  end

  Teacher->>UI: Open Review Queue for flagged sheets
  UI->>Storage: Fetch clean warped JPEG
  UI-->>Teacher: Render live SVG/Canvas translucent overlays
  Teacher->>UI: Override answer / set / student or pick duplicate winner
  UI->>DB: Update Submission (status=resolved, recalculated score)

  Teacher->>UI: Click "Export Marked PDF"
  UI->>DB: Fetch latest submissions + answer keys + students (sorted Section -> Name)
  UI->>Storage: Fetch clean warped JPEGs for ok/resolved/flagged
  UI->>Worker: Burn header stamp + translucent overlays + watermark flagged -> build PDF (pdf-lib)
  Worker-->>UI: Compiled PDF Blob (~8-12 MB for 50 sheets)
  UI-->>Teacher: Browser downloads PDF
```

---

## 3. Submission Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> queued : File dropped
  queued --> processing : Worker picks up file
  processing --> rejected : Corrupt file OR corner/block marks missing
  processing --> ok : QR matched, Set resolved, all items 1..N confident, no duplicate
  processing --> flagged : Any flag (blank, multi-fill, low-conf, unknown QR, ambiguous Set, duplicate)
  flagged --> resolved : Teacher resolves all flags in Review Queue
  resolved --> resolved : Answer key edited (auto-rescore)
  ok --> ok : Answer key edited (auto-rescore)
  ok --> flagged : Later scan matches same student (duplicate flag)
  rejected --> [*] : Dismissed / deleted by teacher
  flagged --> [*] : Dismissed / deleted (e.g. losing duplicate)
```

---

## 4. Core Workflows (Step-by-Step)

### A. Roster CSV Import
1. Teacher uploads ZipGrade student CSV on desktop.
2. App parses CSV locally, previews first 5 rows, and lets teacher confirm/map columns (`name`, `section`, `qr_value`) — auto-remembered once ZipGrade format (P2) is confirmed.
3. App validates rows (missing `qr_value`, duplicate `qr_value` within the same CSV) and shows a dry-run summary: `X new, Y updated, Z skipped/invalid`.
4. On confirm, upserts into `students` on `qr_value`. Existing students referenced by past submissions are never deleted.

### B. Exam & Answer Key Setup (and Post-Grading Edits)
1. Teacher creates Exam (`title`, `subject`, `item_count` 1–60, `layout = zg60`).
2. Teacher enters 1–4 Answer Keys (Sets A–D), length = `item_count`.
3. **Post-grading edit:** If the teacher edits a key after scanning, the app immediately recalculates `score_raw` and `score_pct` for every submission in that exam/set and updates DB rows in a single batch. Because bubble marks are rendered dynamically from clean warped images + current key, UI overlays and future PDF exports update automatically.

### C. Review Queue & Duplicate Resolution
1. Lists all `flagged` and `rejected` submissions with filter pills (`All`, `Unmatched QR`, `Duplicate`, `Bubble Issue`, `Ambiguous Set`, `Rejected`).
2. Clicking a `flagged` sheet displays the clean warped JPEG with translucent overlays:
   - **Green:** correct shaded bubble
   - **Red + Green outline:** student's wrong bubble + correct bubble
   - **Hollow red + `BLANK`:** unanswered item
   - **Amber + Green outline:** multi-fill or low-confidence bubble
3. Teacher clicks any bubble to toggle/override, selects a student from searchable roster dropdown, or picks the Set.
4. **Duplicate scan view:** Displays both submissions side-by-side (pre-selecting the newer EXIF timestamp, fallback: later upload). Teacher clicks **Keep This Scan** — the loser is removed (and its Storage image deleted) and the winner clears its `DUPLICATE` flag.

### D. Export (CSV & Compiled Marked PDF)
- **Pre-export check:** If unresolved `flagged` submissions exist, show a non-blocking warning banner (*"3 sheets still need review — unresolved sheets will be marked in the export"*). `rejected` sheets are always excluded.
- **CSV Export:** UTF-8 with BOM (`\uFEFF`), columns: `student, section, set, raw_score, percentage, status, q1..qN`. Toggle: *"Include absent roster students"* (adds unscanned students with empty scores and `status = absent`).
- **PDF Compilation Export:** Generated on demand in the Web Worker (`pdf-lib`). Sorted by `section ASC, student_name ASC` (unmatched students placed at the end under `Unassigned`). Each A4/Letter page renders:
  1. Top header banner: `Student Name · Section · Set X · 48/60 (80.0%)`
  2. Clean warped JPEG with freshly burned translucent overlays
  3. Diagonal light watermark `NEEDS REVIEW` if `status === flagged`

### E. 30-Day Photo Retention & Cleanup
- Every exam tracks `created_at` and `photos_cleared_at`.
- Teacher can click **Finalize & Clear Photos** on any exam to immediately delete all warped JPEGs for that exam from Supabase Storage (scores and answers remain intact forever).
- On desktop login, a lightweight client-side housekeeping check (or scheduled Supabase cron if enabled) purges warped JPEGs older than 30 days and sets `photos_cleared_at`.

---

## 5. Edge Cases & Recovery Matrix

### Auth, Hosting & Device Gating
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **Supabase Free 7-day inactivity pause** | API requests fail with connection/503 errors after a quiet week. | Detect paused/unreachable project on login and show a friendly banner: *"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."* |
| **Session expires mid-batch or mid-review** | Supabase JWT expires while teacher is uploading/resolving. | Auto-refresh token via Supabase client; if refresh fails, pause uploads, show inline re-login modal without losing unsaved queue state in memory. |
| **Teacher opens scanning URL on mobile phone** | Mobile browser has strict memory limits (~250–500 MB per tab). | Detect narrow viewport / touch-only mobile UA → lock into **Read-Only Mode** (view exams, scores, marked sheets) with a clear banner: *"Switch to a desktop browser to scan sheets or export PDFs."* |
| **Desktop browser resized to narrow window** | Responsive check might misclassify a split-screen laptop as mobile. | Gate scanning on pointer/platform capability (`!isMobileDevice`) rather than viewport width alone, so split-screen desktop still works. |

### Roster CSV Import
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **Non-UTF-8 CSV (Excel Windows-1252 / accented names like `Ñ`)** | Garbled characters (`PeÃ±a`). | Auto-detect UTF-8 vs Windows-1252 fallback during preview so teacher verifies names before importing. |
| **Duplicate `qr_value` inside the uploaded CSV** | Upsert conflict or silent overwrite. | Block import of duplicate rows, highlight exact line numbers, and ask teacher to fix or keep first/last. |
| **Student transfers section mid-semester** | Re-uploaded CSV has same `qr_value` with new `section`. | Upsert updates `section` on `students`. Historical exports reflect current roster unless snapshot is needed (acceptable for v1). |
| **CSV missing some students who took the exam** | Scanned QR has no match in `students`. | Sheet is marked `flagged` (`QR_NO_MATCH`); teacher can either pick an existing student or quick-add the missing student inline. |

### Batch Upload & Web Worker (WASM)
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **iPhone `.heic` / `.heif` photos dropped on Windows Chrome** | Native `<canvas>` cannot decode HEIC. | Detect `.heic`/`.heif` magic bytes and decode via JS HEIC decoder inside the Web Worker before passing to `opencv.js`. |
| **Corrupt, zero-byte, or non-image file in a 50-file batch** | Decoder throws an error. | Catch per file; record as `rejected` (`UNREADABLE_FILE`) with filename shown; continue processing the remaining 49 files. |
| **Huge 48 MP camera photos (10–15 MB each)** | Loading all 50 into RAM simultaneously crashes the browser tab. | Process **1–2 files at a time** in the Web Worker, explicitly call `.delete()` on every OpenCV `cv.Mat`, and revoke object URLs (`URL.revokeObjectURL`) immediately after each photo. |
| **Teacher closes tab or refreshes mid-batch** | Remaining unprocessed files in browser memory are lost. | Save each finished sheet to Supabase **immediately as it finishes** (not at the end of the batch). Warn with `beforeunload` while a batch is active; if closed, completed sheets are already saved and teacher only re-drops the remaining ones (duplicate detection catches any overlap). |
| **Web Worker crashes / OOMs on a malformed image** | Worker terminates unexpectedly. | Listen to `worker.onerror`; mark the active file as `rejected` (`WORKER_ERROR`), respawn a fresh Worker, and continue the rest of the queue. |
| **First visit slow WASM load (`opencv.js` ~8–10 MB)** | Teacher sees blank screen or thinks scan is frozen. | Lazy-load WASM when entering an exam, show a one-time *"Loading scanner engine…"* progress bar, and cache via HTTP/Service Worker (guarded by `window.caches`) so subsequent visits are instant. |

### OMR / Computer Vision & QR
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **Photo taken upside down (180°) or sideways (90°/270°)** | EXIF orientation tag missing (e.g. stripped by Messenger/Viber) or sheet rotated physically. | Apply EXIF rotation first; if QR/header marks aren't at the expected top region, test 90°/180°/270° rotations using the asymmetric header/QR anchor positions. |
| **Severe shadow, glare, or wrinkled paper** | Global thresholding fails; half the sheet turns black or white. | Use adaptive thresholding + **block-level homography** (4 corner marks per 5-question block) + **per-sheet relative bubble thresholds** (darkest vs lightest bubbles on the same sheet). |
| **Partially erased bubble (smudge)** | Fill ratio lands between clear blank and clear shaded. | Flag the item (`LOW_CONFIDENCE`) with best guess and dashed amber overlay so teacher confirms visually. |
| **Student used a checkmark / X instead of full shading** | Lower fill ratio than solid pencil fill. | Relative per-sheet thresholding handles consistent light marks; borderline ratios trigger `LOW_CONFIDENCE` flag rather than silent misread. |
| **Sheet photographed on a dark desk with clutter / second sheet visible in background** | Contour detector picks wrong rectangle. | Filter corner-mark candidates by expected square aspect ratio, relative area, and geometric grid layout from `layouts/zg60.json`; if confidence is low, mark `rejected` (`MARKS_NOT_FOUND`). |
| **Exam has `< 60` items (e.g. 40 items) and student accidentally shades Q41** | Extra mark outside active exam range. | Ignore all items `> item_count` completely (never scored, never flagged, never overlaid). |

### Scoring, Duplicates & Key Edits
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **Same student scanned twice (e.g. blurry first photo, clearer retake)** | Two submissions match the same `student_id` in the same exam. | Flag **both** with `DUPLICATE_STUDENT`. Default-select newer `exif_captured_at` (fallback: later `created_at`). Teacher compares side-by-side and keeps the better scan. |
| **Same student scanned twice, but first scan had an unreadable QR** | Duplicate isn't detected until teacher manually assigns the student in Review Queue. | Run duplicate check **both** on initial scan AND whenever `student_id` is manually assigned in Review Queue. |
| **Single-set exam (only Set A configured), student leaves Set box blank** | Would otherwise flag all 50 sheets. | Auto-assign Set A with no flag. If student mistakenly shades Set B (which has no key), flag as `INVALID_SET`. |
| **Multi-set exam (Sets A & B), student shades Set C (no key exists)** | Cannot score against a nonexistent key. | Flag as `INVALID_SET`; teacher picks Set A or B in Review Queue. |
| **Teacher edits Answer Key after resolving flags** | Previously calculated scores become stale. | Trigger automatic batch recalculation of `score_raw` and `score_pct` for all submissions matching `(exam_id, set)` — preserving any manual bubble overrides made by the teacher. |
| **Teacher changes `item_count` after sheets are already scanned** | Denominator and active answers change. | Store all 60 raw readings on scan, slice to `1..item_count` when scoring so changing `item_count` is safe with confirmation + full rescore. |

### Exports & Storage Limits
| Edge Case | What Happens | Handling / Recovery |
|---|---|---|
| **Exporting PDF after 30-day TTL or manual "Clear Photos"** | Warped JPEGs no longer exist in Supabase Storage. | Disable "Export Marked PDF" button with tooltip *"Sheet photos were cleared on [date]. CSV export is still available."* CSV export remains available permanently. |
| **Supabase Free 1 GB Storage approaches capacity** | After ~100 exams (~5,000 sheets) within 30 days, uploads could hit quota. | Show storage usage indicator in Settings + 30-day auto-purge + one-click "Clear Photos" per finalized exam. |
| **Student names with commas or quotes in CSV export** | `"Last, First"` breaks naive comma-splitting in Excel. | RFC 4180 CSV quoting for all fields + UTF-8 BOM (`\uFEFF`) header. |
| **50-page PDF generation takes a few seconds** | Teacher clicks Export repeatedly or thinks button broke. | Run `pdf-lib` assembly in Web Worker, disable button with live progress (`Building PDF: 24 / 50 pages…`), then trigger download. |
