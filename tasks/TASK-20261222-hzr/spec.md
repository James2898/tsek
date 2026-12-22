# Feature Specification — Desktop Web Worker OMR Engine & Batch Upload (P4.1 + P4.2 + P4.3)

## Feature Summary

Build the Phase 4 vertical slice enabling teachers on desktop browsers to drag-and-drop batches of up to ~50 student answer-sheet photos (`JPEG`, `PNG`, `WebP`, `HEIC`), decode and process them safely inside an isolated Web Worker powered by lazy-loaded `opencv.js` and `zxing-wasm`, extract 60 raw bubble readings + Set A–D + QR identity using data-driven geometry from `layouts/zg60.json`, and immediately persist each completed sheet's clean compressed warped JPEG (`warped-sheets` bucket) and `submissions` row to Supabase. The slice isolates P1 (QR segment mapping) and P4 (real-PDF layout calibration) behind typed adapters/metadata so placeholder geometry and exact-trim matching remain testable without fabricating teacher-gated rules. Zero new Supabase migrations are included; Phase 5 UI surfaces (Results overlay drawer, Review Queue, CSV/PDF export, Clear Photos) remain disabled with clear Phase 5 hints.

## Acceptance Criteria

### P4.1 — Web Worker Runtime, Image/HEIC Decoder & Crash Recovery (`src/workers/omr.worker.ts`, `src/services/scannerClient.ts`)

1. **AC-1 (Lazy WASM Initialization & Loading Indicator):** `scannerClient` spawns the Web Worker and lazy-loads `opencv.js` + `zxing-wasm` only when scanning is triggered (never at app boot or on unrelated routes), exposing an observable loading state/indicator until initialized. Any `CacheStorage` caching for WASM assets guards access with `typeof window !== "undefined" && "caches" in window` (and `typeof self !== "undefined" && "caches" in self` inside the Worker) and degrades gracefully to direct network fetch on insecure HTTP LAN origins.
2. **AC-2 (Magic-Byte Image Format Detection):** Image format detection inspects raw binary header bytes (via `DataView` / `ArrayBuffer.isView()`, never relying solely on file extension, MIME `file.type`, or realm-sensitive `instanceof Uint8Array` checks):
   - JPEG: `FF D8 FF`
   - PNG: `89 50 4E 47 0D 0A 1A 0A`
   - WebP: `RIFF` (bytes 0–3) + `WEBP` (bytes 8–11)
   - HEIC/HEIF: ISO BMFF `ftyp` box (bytes 4–7) with brand matching `heic`, `heix`, `hevc`, `hevx`, `heim`, `heis`, `hevm`, `hevs`, `mif1`, or `msf1`
   - Zero-byte, truncated, or unrecognized buffers return `status: 'rejected'` with flag `'UNREADABLE_FILE'`.
3. **AC-3 (HEIC Magic-Byte Routing — RED-3):** Buffers detected as HEIC/HEIF by magic bytes are routed through the approved JS HEIC decoder adapter before being passed to OpenCV decoding (even if renamed with another extension or MIME type), yielding decoded pixel data usable by the pipeline.
4. **AC-4 (EXIF Orientation & Capture Timestamp):** Before OMR geometry detection, the decoder applies EXIF Orientation (values 1–8) to orient pixel data upright and extracts `exif_captured_at` formatted as a UTC ISO-8601 `timestamptz` string (or `null` when absent or malformed). Malformed EXIF metadata never throws or rejects an otherwise readable image; date parsing uses UTC getters.
5. **AC-5 (Bounded Concurrency):** `scannerClient` processes 1–2 files concurrently at a time (bounded concurrency clamped to 1–2), preventing an entire ~50-photo batch from decoding simultaneously in memory.
6. **AC-6 (Per-File Fault Isolation — RED-1):** A corrupt, truncated, or zero-byte file returns `status: 'rejected'` with flag `'UNREADABLE_FILE'` without aborting the batch; all subsequent valid files in the same batch still process and succeed.
7. **AC-7 (Worker Crash Recovery — RED-2):** When the Worker emits `onerror` (or unrecoverable crash / `onmessageerror`), `scannerClient` marks only the currently active in-flight file(s) with `status: 'rejected'` and flag `'WORKER_ERROR'`, terminates the crashed Worker, spawns a fresh Worker instance (lazy-reloading WASM), and completes all remaining queued items. Catch blocks avoid realm-sensitive `instanceof Error` / `instanceof TypeError` narrowing around Worker/WASM APIs.
8. **AC-8 (Memory & Object URL Hygiene — RED-4):** Every allocated OpenCV `cv.Mat` wrapper in a scan invocation is tracked and explicitly released via `.delete()` inside a `finally` block (including on early returns and thrown errors). Every `URL.createObjectURL()` call is tracked per invocation/item and revoked via `URL.revokeObjectURL()` only for that invocation's URLs on completion, error, or unmount (never via a global `revokeAll()`).

### P4.2 — Data-Driven OMR Geometry, Block Warp & QR Pipeline (`layouts/zg60.json`, `src/workers/omrPipeline.ts`)

9. **AC-9 (Data-Driven Layout Geometry):** `src/workers/omrPipeline.ts` reads all normalized `[0..1]` geometry coordinates from `layouts/zg60.json` with zero hardcoded coordinate magic numbers inside pipeline code. `layouts/zg60.json` defines:
   - 4 page corner registration marks
   - Header region and Set A–D bubble boxes
   - Top-right QR region
   - 3 columns × 4 blocks of 5 questions (60 questions total), each block carrying 4 corner registration marks (12 blocks total)
   - Explicit metadata marking coordinates as placeholder geometry pending P4 real-PDF calibration (choices per question `<must match codebase convention — see context.md "Patterns to Follow">`).
10. **AC-10 (Corner-Mark Warp & Missing-Mark Rejection — RED-8):** The pipeline detects the 4 page corner marks and warps the image to canonical sheet dimensions. If any required page corner mark (or required block corner mark) cannot be detected reliably, processing rejects cleanly with `status: 'rejected'` and flag `'MARKS_NOT_FOUND'` (never silently guessing coordinates or fabricating readings).
11. **AC-11 (Auto-Orientation — RED-6):** The pipeline detects rotation across 0°, 90°, 180°, and 270° and normalizes the sheet upright before block warping and QR cropping. Synthetic `zg60` sheets rotated 90° and 180° (and 270°) auto-orient and produce identical 60-item readings and scores as the 0° sheet.
12. **AC-12 (12 Block-Level Homographies & 60-Item Decode — RED-5):** For each of the 12 blocks (3 columns × 4 blocks × 5 questions), the pipeline locates the block's 4 corner marks and computes an independent perspective homography before sampling bubbles. A synthetic cleanly shaded `zg60` sheet decodes all 60 items at 100% accuracy and stores all 60 raw readings in `submissions.answers[]` (`<element shape must match codebase convention — see context.md "Patterns to Follow">`).
13. **AC-13 (Relative Per-Sheet Thresholding — RED-7):** Bubble fill thresholds normalize against the sheet's own light/dark distribution (relative per-sheet contrast/baseline rather than a brittle fixed global pixel cutoff). A synthetic `zg60` sheet with an uneven linear lighting gradient across the sheet still reads all 60 bubbles accurately.
14. **AC-14 (Borderline / Smudged Bubble Flagging — RED-9):** A smudged or borderline bubble falling within the ambiguous fill band (or lacking clear separation between top candidates) emits flag `'LOW_CONFIDENCE'` and sets `status = 'flagged'` instead of silently misreading the item. Blank and multi-marked items emit `<must match codebase convention — see context.md "Patterns to Follow">` without fabricating a single choice.
15. **AC-15 (Set A–D Header Detection):** The pipeline reads Set A–D header bubble boxes from `layouts/zg60.json`. Unreadable or ambiguous Set marks emit `<must match codebase convention — see context.md "Patterns to Follow">` (or `'LOW_CONFIDENCE'`) and flag the submission rather than silently guessing.
16. **AC-16 (Multi-Stage QR Decode & Unreadable Fallback — RED-12):** QR decoding runs in up to 3 ordered stages with `zxing-wasm`: (1) full warped sheet image, (2) cropped top-right QR region from `layouts/zg60.json`, (3) upscaled (and optionally contrast-enhanced) crop of the top-right QR region. If all stages fail, the pipeline still returns the clean warped JPEG with `status = 'flagged'` and flag `'QR_UNREADABLE'`.
17. **AC-17 (Typed QR-to-Student Matcher Adapter):** QR-to-student matching is isolated behind a typed adapter config whose default behavior is an exact trimmed string match to `students.qr_value` via a prototype-safe `Map` lookup, plus an optional configurable segment extractor slot ready for P1 confirmation in P6.1. Zero speculative vendor prefixes, delimiters, or ZipGrade heuristics are hardcoded. Decoded QR values that do not match a student preserve the raw decoded string and flag the submission with `<must match codebase convention — see context.md "Patterns to Follow">`.
18. **AC-18 (Clean Compressed Warped JPEG Output):** Each `OK` or `Flagged` sheet outputs a compressed **clean** warped JPEG targeting ~150–250 KB with zero permanent grading marks, circles, highlights, or text baked onto the image (overlays remain dynamic for Phase 5 `MarkedSheetView`).
19. **AC-19 (Prototype-Safe Lookups & Raw Readings Preservation):** All dynamic lookups (QR values, ISO BMFF brands, enum maps, status/flag labels, Set labels) use `Map` or `Object.create(null)` + `Object.hasOwn()` (never raw `key in obj` or `obj[untrustedKey]`). All 60 raw readings are preserved in `submissions.answers[]` regardless of QR match or answer-key state; scoring uses `<must match codebase convention — see context.md "Patterns to Follow">` when a matching answer key exists.

### P4.3 — Scan & Upload Tab & Per-Sheet Persistence (`/exams/:id?tab=scan`)

20. **AC-20 (Route, Enabled Triggers & Phase 5 Gates):**
    - `/exams/:id?tab=scan` renders the Scan & Upload tab.
    - Phase 4 Scan triggers are enabled on `/exams` dashboard quick-start and on `/exams/:id`.
    - Phase 5 controls (Results overlay drawer, Review Queue, CSV export, PDF export, Clear Photos) remain visibly disabled with clear Phase 5 hints.
    - All React hooks are declared unconditionally before any early returns, and any route-parameterized screen owning lifted modal `inert` state is keyed by `examId` with unmount/param-change cleanup.
21. **AC-21 (Desktop-Only Capability Gating):** Scanning, drag-and-drop intake, and file-picker controls are gated strictly by `useDeviceMode().mode === 'desktop'` (never viewport width alone, keeping split-screen desktop windows functional). When `mode === 'mobile-readonly'` (or non-desktop), the view renders the desktop-only read-only notice and omits/disables scan upload controls.
22. **AC-22 (Batch Dropzone, ~50-Photo Cap & File Input Reset):** The Scan tab provides a drag-and-drop dropzone and accessible multi-file picker accepting JPEG, PNG, WebP, and HEIC/HEIF up to a ~50-photo batch cap. Drops exceeding 50 files accept up to the cap and show an inline notice for overflow files without discarding accepted items; empty drops are ignored cleanly. On `<input type="file">` rejection, clear stale selection/error context and reset `event.target.value = ""` in `onChange` so re-selecting the same filename after fixing it triggers a fresh upload.
23. **AC-23 (Live Per-File Queue & Re-entrancy Safety):** Each file in the queue displays live transitions `Queued → Scanning → OK / Flagged / Rejected` (plus WASM initialization indicator and persistence error state if upload/DB fails), surfacing item flags clearly. Appending new files while a queue drain is in flight preserves both active and newly queued items without overwriting the active queue.
24. **AC-24 (Immediate Per-Sheet Persistence & Unreadable QR — RED-10, RED-12):**
    - Dropping 5 files uploads and inserts each completed `OK` or `Flagged` sheet to Supabase immediately as it finishes processing (never waiting for file #5).
    - Clean warped JPEG uploads to private Storage bucket `warped-sheets` at path `<exam_id>/<submission_id>.jpg`, followed by inserting into `submissions` (`<status/column values must match codebase convention — see context.md "Patterns to Follow">`).
    - Unreadable QR sheets still upload the clean warped JPEG and insert `status = 'flagged'` with flag `'QR_UNREADABLE'`.
    - Rejected sheets (`UNREADABLE_FILE`, `WORKER_ERROR`, `MARKS_NOT_FOUND`) do NOT upload an invalid JPEG or insert a broken `submissions` row; they stay visible as `Rejected` in the queue with their flag code.
    - If Storage upload succeeds and DB insert fails, best-effort cleanup deletes `<exam_id>/<submission_id>.jpg` without masking the primary DB error, and marks the queue item failed with a retryable error.
25. **AC-25 (Duplicate Detection):** Scanned student matches are checked for duplicates against both existing exam submissions (loaded with pagination via `.range()`, never unbounded `.select()` that silently truncates at 1,000 rows) and earlier sheets persisted in the same active batch. Duplicate matches are flagged with `<must match codebase convention — see context.md "Patterns to Follow">` (exact insert vs unique-constraint handling reconciled against `context.md`).
26. **AC-26 (`beforeunload` Warning Lifecycle — RED-11):** A `window` `beforeunload` handler activates whenever at least one queue item is `Queued`, `Scanning`, or uploading/persisting (`event.preventDefault()`, `event.returnValue = ''`), and clears immediately once the queue reaches idle (empty or all items terminal) and on unmount.
27. **AC-27 (Supabase Error Classification, Auth & Retry Discipline):**
    - `StorageApiError` / `StorageError` checks `statusCode` before falling back to `status`.
    - PostgREST calls merge finite numeric envelope `status` onto `error` without stripping `Error` `name`/`message`.
    - `useAuth().reportAuthError()` is called strictly for `AUTH_REQUIRED` (`401` / `PGRST301..303`); `RLS_DENIED` (`403` / `42501`) is displayed inline and never triggers `SessionExpiredModal`.
    - Paused-DB errors mount `PausedDbBanner` whose `onRetry` re-executes the failed read/write while staying mounted with `isRetrying = true`.
    - Secondary query failures (students roster, existing submissions, answer keys) render an inline `role="alert"` + Retry state — never silently falling back to `EMPTY_*` arrays.
    - Postgres error codes `23505`, `23503`, `23514` are handled explicitly.
    - Mutating/retry handlers guard against double-submit and cross-trigger re-entrancy with a synchronous `useRef` in-flight mutex plus monotonic `attemptIdRef`.
    - Database types reuse `StudentRow`, `ExamRow`, `AnswerKeyRow`, and `SubmissionRow` from `src/services/database.types.ts` and validators from `src/services/schemaValidators.ts` (never redefining entity interfaces).

### Cross-Cutting Guardrails

28. **AC-28 (Scope, Install Guard & Repo Hygiene):**
    - Zero new Supabase SQL migrations (`submissions` + `warped-sheets` + RLS are already live from P1.1).
    - No `npm install` runs without explicit user approval of exact packages (`opencv.js`, `zxing-wasm`, JS HEIC decoder; pure-TS EXIF parser preferred over an extra package), followed by `npm ls` and `npm audit`.
    - `.tsx` files export only React components and TypeScript types; shared helpers live in `.ts` modules.
    - Tracked tests, fixtures, and docs use fictional placeholder names/QRs and repository-relative paths only.

### Mandatory Fail-First RED Tests Summary

| # | Area | Test Requirement | Linked AC |
| --- | --- | --- | --- |
| RED-1 | P4.1 | Corrupt/zero-byte file returns `status: 'rejected'`, flag `'UNREADABLE_FILE'` while subsequent valid files in the same batch still succeed. | AC-6 |
| RED-2 | P4.1 | Simulated Worker `onerror` marks only the active file `'WORKER_ERROR'`, spawns a fresh Worker, and completes remaining queue items. | AC-7 |
| RED-3 | P4.1 | HEIC magic-byte detector routes `.heic` buffers through the JS HEIC decoder before OpenCV. | AC-3 |
| RED-4 | P4.1 | Memory hygiene test verifies every allocated `Mat` wrapper calls `.delete()` in `finally` (plus scoped `URL.revokeObjectURL` cleanup). | AC-8 |
| RED-5 | P4.2 | Synthetic cleanly shaded `zg60` image decodes all 60 items at 100% accuracy. | AC-12 |
| RED-6 | P4.2 | 90° and 180° rotated synthetic sheet auto-orients and scores identically. | AC-11 |
| RED-7 | P4.2 | Uneven linear lighting gradient across the sheet still reads all bubbles accurately via relative per-sheet thresholding. | AC-13 |
| RED-8 | P4.2 | Missing corner mark rejects cleanly with `'MARKS_NOT_FOUND'` (never silently guesses). | AC-10 |
| RED-9 | P4.2 | Smudged borderline bubble emits `'LOW_CONFIDENCE'` flag instead of silent misread. | AC-14 |
| RED-10 | P4.3 | Dropping 5 files saves each completed sheet to Supabase immediately (not waiting for file #5). | AC-24 |
| RED-11 | P4.3 | `beforeunload` handler activates while scanning and clears when queue reaches idle. | AC-26 |
| RED-12 | P4.3 | Unreadable QR still uploads clean warped JPEG and inserts `status = 'flagged'` (`'QR_UNREADABLE'`). | AC-16, AC-24 |

## Out of Scope

- Real PDF/photo calibration of `layouts/zg60.json` (deferred to Phase 6 P6.1 once teacher's blank 60-item PDF and 20+ real photos arrive).
- Confirmed ZipGrade / school QR segment mapping preset (deferred to Phase 6 P6.1 once teacher's P1 QR sample arrives).
- Phase 5 Results overlay drawer and `MarkedSheetView` rendering.
- Phase 5 Review Queue, manual bubble editing, QR reassignment, and duplicate resolution UI.
- Phase 5 CSV export, PDF marked-sheet export, and Clear Photos retention workflow.
- Supabase SQL migrations, RLS policy changes, or Storage bucket edits (live from P1.1).
- Mobile camera scanning or live viewfinder (v1 mobile is strictly read-only).
- Permanently baking grading marks/overlays onto stored warped JPEGs.
- Autonomous `npm install` without explicit user confirmation.

## Fallback Behaviors

- **Supabase env missing / unconfigured:** Disable Scan upload controls and display an inline configuration notice (never silently mock uploads or `submissions` inserts).
- **Storage bucket (`warped-sheets`) upload failure:** Do not insert a `submissions` row pointing to a missing object; mark the queue item failed with a classified error (`statusCode` checked before `status`) + Retry action.
- **Database `submissions` insert failure after Storage upload:** Attempt best-effort removal of `<exam_id>/<submission_id>.jpg` without masking the primary DB error; mark item failed with Postgres-aware error messaging (`23505`/`23503`/`23514`) + Retry.
- **Paused Supabase project:** Display `PausedDbBanner` with `onRetry` re-running the failed read/write while staying mounted with `isRetrying = true`.
- **Auth / RLS failure:** `401` / `PGRST301..303` escalates to `useAuth().reportAuthError()`; `403` / `42501` renders inline as `RLS_DENIED` without opening `SessionExpiredModal`.
- **Secondary query failure (roster / existing submissions / answer key):** Show inline `role="alert"` + Retry button and block premature scanning/upload against missing state (never fall back silently to `EMPTY_*` arrays).
- **WASM (`opencv.js` / `zxing-wasm`) load failure:** Exit loading indicator cleanly, show inline initialization error + Retry button, and never hang indefinitely.
- **`CacheStorage` unavailable (HTTP LAN origin):** Skip asset caching without throwing and fetch WASM assets directly over HTTP.
- **Non-desktop device (`mode !== 'desktop'`):** Show the desktop-only read-only notice and omit/disable scan dropzone and file picker controls.
- **Phase 5 actions (Results overlay, Review Queue, CSV/PDF export, Clear Photos):** Render visibly disabled controls with Phase 5 hint text.

## Resolved Ambiguities

- Batch fault isolation → Corrupt files reject individually (`UNREADABLE_FILE`) and Worker crashes mark only the active file (`WORKER_ERROR`), respawn a fresh Worker, and complete the remaining queue (PM handoff / P4.1).
- Unreadable QR persistence → Still upload clean warped JPEG and insert `status = 'flagged'` with `'QR_UNREADABLE'` (PM handoff / P4.3 RED-12).
- Device gating criterion → Strictly `useDeviceMode().mode === 'desktop'`, never viewport width alone (`AGENTS.md` + PM handoff).
- Warped JPEG contents → Clean compressed JPEG (~150–250 KB) with no permanently baked marks (`AGENTS.md` + PM handoff).
- QR-to-student default heuristic → Exact trimmed match to `students.qr_value` via typed adapter config; zero speculative vendor/ZipGrade heuristics (`MEMORY.md` LESSON-009).
- Storage/PostgREST 403 handling → Check `statusCode` before `status` on `StorageApiError`; handle `403`/`42501` inline as `RLS_DENIED`, never passing to `reportAuthError()` (`MEMORY.md` BUG-003, BUG-009).
- Large roster/submission queries → Paginate with `.range()` rather than unbounded `.select()` to prevent silent 1,000-row PostgREST truncation (`MEMORY.md` LESSON-012).
- Cross-realm binary/error checks → Use `ArrayBuffer.isView()` instead of `instanceof Uint8Array` and avoid realm-sensitive `instanceof Error`/`TypeError` narrowing (`MEMORY.md` LESSON-007).
- Blob URL & Mat cleanup → Per-invocation scoped `URL.revokeObjectURL()` and per-job `cv.Mat.delete()` inside `finally` (`MEMORY.md` SEED-004 + `AGENTS.md`).
- Queue mutation safety → Append/drain without overwriting in-flight additions (`MEMORY.md` SEED-007) and guard retry/write actions with synchronous `useRef` mutex + `attemptIdRef` (`MEMORY.md` BUG-013).
