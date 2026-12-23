# Integration Contract — P5.3 (PR #10): CSV Export, On-Demand Marked PDF Builder & 30-Day Storage TTL / Settings

> Locked frontend/backend, Storage, Worker, and domain schema contracts derived strictly from the repository codebase (`database.types.ts`, `supabase/migrations/`, `submissionsService.ts`, `examsService.ts`, `markedSheetOverlay.ts`, `MarkedSheetView.tsx`, `examViewHelpers.ts`, `AppShell.tsx`, `router.ts`, `navigation.ts`, `tokens.css`, `ExamsScreens.css`, `tsconfig.worker.json`, and `@supabase/storage-js` `2.120.0` types). Zero new SQL migrations required.

---

## 1. Endpoint & Boundary Inventory

### 1.1 Backend Boundaries (Supabase Postgres + Storage — Zero New SQL Migrations)

| # | UI Action | Method / SDK Call | Target | Status | RLS Policy (Active P1.1) |
| --- | --- | --- | --- | --- | --- |
| 1 | List exams (Settings / Auto-Purge) | `SELECT` (`.range()`) | `public.exams` | **EXISTS** | `exams_authenticated_select` |
| 2 | List exam submissions for CSV / PDF | `SELECT` (`.range()`) | `public.submissions` | **EXISTS** | `submissions_authenticated_select` |
| 3 | List non-null `warped_image_path` rows | `SELECT` (`.range()`) | `public.submissions` | **EXISTS** | `submissions_authenticated_select` (`idx_submissions_warped_image_not_null`) |
| 4 | List answer keys for PDF overlay | `SELECT` | `public.answer_keys` | **EXISTS** | `answer_keys_authenticated_select` |
| 5 | List student roster for CSV / PDF | `SELECT` (`.range()`) | `public.students` | **EXISTS** | `students_authenticated_select` |
| 6 | Meter Storage byte sizes & find orphans | `storage.list(examId, { limit: 100, offset, sortBy })` | Bucket `warped-sheets` | **EXISTS** | `warped_sheets_authenticated_select` |
| 7 | Fetch clean warped JPEG for PDF | `storage.download(path)` | Bucket `warped-sheets` | **EXISTS** | `warped_sheets_authenticated_select` |
| 8 | Chunked purge of warped JPEGs | `storage.remove(chunk <= 100)` | Bucket `warped-sheets` | **EXISTS** | `warped_sheets_authenticated_delete` |
| 9 | Nullify `warped_image_path` post-delete | `UPDATE` (`SET warped_image_path = NULL`) | `public.submissions` | **EXISTS** | `submissions_authenticated_update` |
| 10 | Stamp `photos_cleared_at` post-clear | `UPDATE` (`SET photos_cleared_at = nowUtcIso`) | `public.exams` | **EXISTS** | `exams_authenticated_update` |

- **Backend summary:** **10 / 10 EXISTS**, **0 MISSING** (All-MISSING escalation: **No**).
- **Migrations verified:**
  - `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` — tables, constraints, partial index `idx_submissions_warped_image_not_null`, strict `authenticated`-only RLS (`REVOKE ALL FROM anon`), private `warped-sheets` bucket (`file_size_limit = 2097152`, `allowed_mime_types = ['image/jpeg']`), all 4 `storage.objects` policies (`SELECT`, `INSERT`, `UPDATE`, `DELETE`).
  - `supabase/migrations/20261223001000_p5_2_submissions_source_filename.sql` — adds `public.submissions.source_filename text NULL`.
- **Zero new SQL migrations required.**

### 1.2 Client, Worker & UI Boundaries (P5.3 Deliverables)

| # | Boundary | Path | Status | Notes |
| --- | --- | --- | --- | --- |
| 1 | `/settings` route & rail button | `src/lib/router.ts`, `src/lib/navigation.ts`, `src/components/AppShell.tsx` | **EXISTS** | Wired on both `desktop` left rail and `mobile-readonly` bottom pill bar; `App.tsx` currently renders placeholder card |
| 2 | Zero-DOM overlay projector & model | `src/domain/markedSheetOverlay.ts` | **EXISTS** | `projectZg60BubbleGeometry` & `computeMarkedSheetOverlayModel` |
| 3 | CSV exporter | `src/domain/csvExport.ts` | **MISSING** | New pure domain module (no CSV writer exists; `rosterCsv.ts` is import-only) |
| 4 | WinAnsi sanitizer & PDF helpers | `src/domain/pdfExportHelpers.ts` | **MISSING** | New pure zero-DOM module (header formatting, WinAnsi safety, sorting, filename sanitizer) |
| 5 | PDF Web Worker | `src/workers/pdf.worker.ts` | **MISSING** | New lazy ES module Worker; **requires user approval of `pdf-lib` before install**; add to `tsconfig.worker.json` `include` |
| 6 | PDF Export client wrapper | `src/services/pdfExportClient.ts` | **MISSING** | StrictMode-safe `useEffect`-scoped create/subscribe/dispose wrapper |
| 7 | Storage metering & TTL purge service | `src/services/storageTtlService.ts` | **MISSING** | New DI service reusing `classifyStorageError`, `mergePostgrestError`, `timestamps.ts` |
| 8 | Settings & Storage screen | `src/components/SettingsScreen.tsx` | **MISSING** | Replaces `App.tsx` `"settings"` placeholder card |

---

## 2. Reconciliation of All 12 Pending Items (`tasks/pending/research.md`)

| # | Pending Item | Verified Codebase Evidence | Locked Resolution |
| --- | --- | --- | --- |
| 1 | `/settings` route, router, rail, mobile nav | `src/lib/navigation.ts:41-48` (`UTILITY_NAV_ITEMS`, `desktopOnly: false`), `src/lib/router.ts:39,50` (`"/settings"` <-> `"settings"`), `src/components/AppShell.tsx:42,124-142` (`SettingsGearIcon` on both desktop rail & mobile bottom bar), `src/App.tsx:82-91,237-253` (placeholder card). Stacking: `AppShell.css:14-16` rail `z-index: 30`, tooltip `z-index: 40` (`:120`), main `z-index: 1` (`:131`), modal backdrop `z-index: 60` (`tokens.css:428`). | Keep existing route & nav unchanged; mount `<SettingsScreen />` in `App.tsx` when `effectiveNav === "settings"` and remove `"settings"` placeholder entry from `WORKSPACE_SECTIONS_MAP`. Preserve `AppShell` sibling stacking layers. |
| 2 | Placeholder constants & locations for `CSV_EXPORT`, `PDF_EXPORT`, `PHOTO_CLEANUP` | `src/domain/examViewHelpers.ts:29-35` (`PHASE_HINTS.CSV_EXPORT`, `PDF_EXPORT`, `PHOTO_CLEANUP` = `"Available in Phase 5.3"`). Consumers: `src/components/ExamResultsTab.tsx:272-295`, `src/components/ExamDetailScreen.tsx:525-563`, `src/components/ExamsDashboardScreen.tsx:643-654`. | Replace disabled placeholder buttons with live controls/navigation; remove the three `"Available in Phase 5.3"` keys from `PHASE_HINTS` (or update consumers so zero `"Available in Phase 5.3"` stubs remain). Keep `PHASE_HINTS.SCAN_DESKTOP_ONLY` (`"Switch to a desktop browser to scan sheets or export PDFs."`). |
| 3 | Zero-DOM overlay geometry, coords, colors, shared helpers | `src/domain/markedSheetOverlay.ts:105-303` exports zero-DOM `projectZg60BubbleGeometry()` (maps block-local `[0..1]` -> page-normalized `[0..1]` + canonical px) and `computeMarkedSheetOverlayModel()` (returns `canonicalSize`, `showNeedsReviewWatermark = status === "flagged"`, `items[].bubbles[].visualRole`, `isKeyChoice`, `isLowConfidenceBorder`). Colors/strokes currently live inside `src/components/MarkedSheetView.tsx:83-245`. | Extract visual style spec constants (RGB hex, opacity, stroke width, dasharray, radius clamp `>= 8`, watermark `-32°`, `BLANK` label offset) into `src/domain/markedSheetOverlay.ts` (zero DOM) and reuse them in BOTH `MarkedSheetView.tsx` and `src/workers/pdf.worker.ts`. |
| 4 | `pdf-lib` vector primitives vs `OffscreenCanvas` | `docs/workflow.md:114-117` mandates `pdf-lib` in Web Worker with translucent marks; `PROJECT_OVERVIEW.md:101` targets `~150–250 KB/page`. No `OffscreenCanvas` usage exists in `src/`. | **Locked: `pdf-lib` vector primitives** (`drawEllipse`, `drawLine`, `drawText`, `degrees`) directly over embedded JPEG bytes. Zero `OffscreenCanvas` dependency, crisp vectors, zero JPEG re-encoding bloat. |
| 5 | Default PDF page size (`A4` vs `Letter`) | `docs/workflow.md:114` & `PROJECT_OVERVIEW.md:101` say `"A4/Letter"`. `layouts/zg60.json:21-24` has `canonicalSize = 1200 × 1553` (ratio `0.7727` = US Letter `612 × 792 pt`). `tasks/pending/spec.md` AC-7 specifies default A4. | **Locked default: `A4` (`595.28 × 841.89 pt`)** (PH/DepEd print standard). Image scales proportionally inside printable area below header banner (`scale = Math.min(availW / imgW, availH / imgH)`), horizontally centered; zero stretching or clipping. |
| 6 | Exact DB column names & 30-day TTL timestamp source | `src/services/database.types.ts:51-130` & migrations: `exams` has `created_at` and `photos_cleared_at` (NO `exam_date`, NO `updated_at`). `submissions` has `score_raw`, `score_pct`, `status IN ('ok','flagged','resolved','rejected')` (NO `'scored'`), `answers` (len 60), `flags`, `set`, `student_id`, `warped_image_path`, `source_filename`, `exif_captured_at` (NO `byte_size`). `answer_keys` has `exam_id`, `set`, `answers` (len `1..60`). | Map spec prose terms strictly to real columns (`raw_score` CSV header <- `score_raw`; `percentage` CSV header <- `score_pct`; non-rejected = `"ok" \| "resolved" \| "flagged"`). **30-day UTC auto-purge uses `exam.created_at`.** |
| 7 | `warped-sheets` prefix convention & Storage RLS | `src/services/submissionsService.ts:1211` stores `${exam.id}/${submissionId}.jpg` (no `userId` prefix). `20261215234141_p1_1_core_schema_rls_storage.sql:205-220` grants `SELECT`, `INSERT`, `UPDATE`, `DELETE` `TO authenticated` scoped to `bucket_id = 'warped-sheets'`; zero `anon` policies. | Use prefix `examId` (no leading/trailing slash) for `list(examId, ...)`; validate paths with existing `isValidWarpedStoragePath()` rule (reject blank, leading `/`, `..`, `\`). Zero new migrations. |
| 8 | Storage meter denominator & `storage.list()` pagination | `node_modules/@supabase/storage-js/dist/index.d.mts:401-411,1864-1870` & `index.mjs:1555-1565`: `DEFAULT_SEARCH_OPTIONS.limit = 100`; `list(path, { limit, offset, sortBy })` returns `FileObject[]` (`id: null` for folders, `metadata.size?: number`). | **Locked denominator: `STORAGE_QUOTA_BYTES = 1_000_000_000`** (decimal 1 GB — conservative warning aligned with Supabase Free 1 GB quota; warns earlier than GiB `1_073_741_824`). Paginate `list(examId, { limit: 100, offset, sortBy: { column: "name", order: "asc" } })` until `rows.length < 100`. |
| 9 | CSV formatting conventions & banner copy | `src/domain/rosterCsv.ts` is import-only (no writer exists). `src/domain/examViewHelpers.ts:122` uses `pct.toFixed(1)%`. `src/components/ExamResultsTab.tsx:53` defaults `includeAbsent` to `false`. `ExamResultsTab.tsx:208-210` currently says `"X submission(s) have flagged items pending review."` and UI table line `:335` shows `"Unmatched Student"` / `"—"`. `docs/workflow.md:112-115` specifies `"Unassigned"` for CSV/PDF and `"80.0%"` format. `AnswerKeyImportModal.tsx:178-190` revokes Blob URL in `finally`. | See §3 below for exact locked CSV schema, `toFixed(1)` percentage, `"Unassigned"` unmatched token, `includeAbsent = false`, no formula-injection escaping in v1, AC-1 banner copy update, and sanitized filenames. |
| 10 | `CSV_EXPORT` on `mobile-readonly` & disabled control pattern | `src/components/ExamDetailScreen.tsx:464-487,500-523` uses `disabled`, `aria-disabled="true"`, `title={hint}`, and visible `<p className="phase-hint-text">{hint}</p>` for desktop-only buttons. | `CSV_EXPORT`: **ENABLED** on both `desktop` and `mobile-readonly`. `PDF_EXPORT` & `PHOTO_CLEANUP`: **DISABLED** on `mobile-readonly` with `disabled`, `aria-disabled="true"`, `title`, and visible `.phase-hint-text`. Auto-purge never runs on `mobile-readonly`. |
| 11 | Error / Auth / `PausedDbBanner` / StorageApiError helpers & CSS classes | `src/services/postgrestError.ts`, `src/services/postgresErrors.ts` (**caveat:** `:114-116` `readStatusCode()` checks `status` before `statusCode`, so Storage errors MUST use `submissionsService.classifyStorageError()` `:340-508`), `src/services/authErrors.ts:76-81` (checks `statusCode` before `status`), `src/components/PausedDbBanner.tsx`. CSS verified in `tokens.css` & `ExamsScreens.css` (note: no amber/danger progress-bar fill classes yet). | Extend `StorageErrorStage` in `submissionsService.ts:67-70` with `"storage_list" \| "storage_download"`. Reuse `PausedDbBanner`, `.alert-banner`, `.review-inline-confirm`, `.section-progress-bar`, `.exams-table*`, `.kpi-*`, `.pill-*`. Add minimal `.storage-meter-bar__fill--amber` / `--danger` & PDF progress CSS using `--olive`, `--amber`, `--danger` tokens. |
| 12 | `storage.remove()` idempotency & `byte_size` column | `node_modules/@supabase/storage-js/dist/index.mjs:1405-1410`: `remove(paths)` calls `DELETE /object/warped-sheets` with `{ prefixes: paths }`; missing objects are ignored idempotently on HTTP 200. `database.types.ts` confirms NO `byte_size` column on `submissions`. | Skip empty chunks (`chunk.length === 0`); treat `404`/`NOT_FOUND` on `storage_remove` idempotently while halting on `401`/`403`/`5xx`/network. Read byte sizes exclusively from paginated `storage.list()` `FileObject.metadata.size`. |

### Additional Discovery Caveats (Non-Blocking)
- **`src/services/examsService.ts:408`:** `loadDashboard()` carries a `shortcut:` comment assuming `<= 1000` submissions. P5.3 export, Settings metering, and cleanup MUST NOT rely on `loadDashboard()` — they must use `.range()` paginated reads (`submissionsService.listExamSubmissionsFullPaginated()`, `submissionsService.listStudentsPaginated()`, and new paginated helpers in `storageTtlService.ts`).
- **`tsconfig.worker.json:28`:** Currently `"include": ["src/workers/omr.worker.ts", "layouts/zg60.json", "src/vite-env.d.ts"]`. Add `"src/workers/pdf.worker.ts"` so `npm run typecheck` checks the new worker under `WebWorker` libs.
- **`src/components/ExamResultsTab.tsx:208-210`:** Current banner text is `"X submission(s) have flagged items pending review."`. Update to AC-1 copy:
  - `flaggedCount === 1`: `"1 sheet still needs review — unresolved sheets will be marked in the export"`
  - `flaggedCount > 1`: `"${flaggedCount} sheets still need review — unresolved sheets will be marked in the export"`

---

## 3. Locked Contract — CSV Export (`src/domain/csvExport.ts`)

Pure synchronous zero-DOM module. No backend calls, no Web Worker.

### 3.1 Input / Output Signatures

```ts
export interface ExamCsvExportInput {
  readonly exam: Pick<ExamRow, "title" | "item_count" | "created_at">;
  readonly students: readonly StudentRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly includeAbsent: boolean; // UI default: false (OFF)
}

export interface ExamCsvExportResult {
  readonly csvText: string;      // Prefixed with "\uFEFF", CRLF "\r\n", no trailing empty row
  readonly filename: string;     // Sanitized "${slug}-results-${utcDateKey}.csv"
  readonly exportedRowCount: number;
  readonly absentRowCount: number;
  readonly unresolvedFlaggedCount: number; // status === "flagged" (excludes "rejected")
}

export function buildExamResultsCsv(input: ExamCsvExportInput): ExamCsvExportResult;
export function sanitizeExportFilename(
  title: string,
  ext: "csv" | "pdf",
  utcDateSource?: string | null,
): string;
export function downloadBlobWithScopedUrl(blob: Blob, filename: string): void;
```

### 3.2 Exact Format Rules

| Rule | Locked Contract |
| --- | --- |
| BOM | Always prepend `"\uFEFF"` (`0xEF 0xBB 0xBF` when UTF-8 encoded). |
| Line endings | Strict RFC 4180 `"\r\n"` joining rows (`rows.join("\r\n")`); no trailing blank line after final record. |
| Quoting | Enclose field in `"..."` iff value contains `,`, `"`, `\r`, or `\n`; escape internal `"` as `""`. |
| Formula-injection escaping | **None in v1** (not requested by AC-2/AC-3; avoids corrupting exact names/tokens). Flagged as known trade-off if untrusted inputs are introduced later. |
| Header row | Strictly `student,section,set,raw_score,percentage,status,q1,...,q{item_count}` (`6 + item_count` columns). |
| Filtering | Always exclude `status === "rejected"`. Never count `rejected` in `unresolvedFlaggedCount`. |
| Unmatched student token | Both `student` and `section` emit `"Unassigned"` (`student_id === null` OR missing from roster `Map`). |
| `set` | `sub.set ?? ""` (absent rows: `""`). |
| `raw_score` | `String(sub.score_raw)` (absent rows: `""`). |
| `percentage` | `Number.isFinite(sub.score_pct) ? sub.score_pct.toFixed(1) : "0.0"` (no `%` symbol; absent rows: `""`). Matches `formatScorePct` precision (`examViewHelpers.ts:122`). |
| `status` | Scanned non-rejected: `"ok" \| "flagged" \| "resolved"`. Synthetic absent: `"absent"`. |
| `q1..q{item_count}` | Slice strictly indices `0..item_count - 1`; extra keys/items beyond `item_count` ignored; missing/undefined/blank -> `""`; single choice -> trimmed uppercase (`"A"\|"B"\|"C"\|"D"`); multi-mark -> sorted unique uppercase choices joined (e.g. `"AB"`, `"BCD"`); ambiguous/low-confidence -> emit best-guess trimmed uppercase reading (`status = "flagged"` signals review). Absent rows: `""`. |
| Prototype safety | All lookups (`studentById`, `answers`, section/status maps) use `Map` or `Object.hasOwn()` on plain records — never raw `key in obj` or `obj[untrustedKey]`. |
| Sort order | Matched non-rejected rows first (`section ASC`, `student ASC` via `localeCompare(other, undefined, { sensitivity: "base" })`, tie-break `created_at ASC` UTC via `compareUtcTimestamps`, then `id ASC` code-point); unmatched non-rejected rows next under `"Unassigned"` (`created_at ASC, id ASC`); if `includeAbsent === true`, append `computeAbsentStudents(students, submissions)` (excludes `rejected`-only students from present set; never duplicates `DUPLICATE_STUDENT` students) sorted by `section ASC, name ASC, id ASC`. |
| Empty exam | Still emits `\uFEFF` + header row (plus absent rows if `includeAbsent === true`). |
| Filename sanitization | Strip `/ \ : * ? " < > |` and `[\u0000-\u001f\u007f]`, collapse whitespace/underscores to `-`, trim leading/trailing `-` and `.`, lowercase or preserve clean ASCII slug (max 80 chars, empty fallback `"exam-results"`). Append `-results-${toUtcDateKey(created_at)}.csv` (fallback `"export"` if timestamp invalid). |
| Download cleanup | Mirror `AnswerKeyImportModal.tsx:178-190`: `new Blob(["\uFEFF", csvBody], { type: "text/csv;charset=utf-8" })`, create Object URL, trigger `<a download>`, remove anchor, `URL.revokeObjectURL(url)` in `finally`. Never call global `revokeAll()`. |
| Post-purge & mobile availability | **Permanently enabled** after `exams.photos_cleared_at` is set AND enabled on both `desktop` and `mobile-readonly`. |

---

## 4. Locked Contract — On-Demand Marked PDF Builder (`src/workers/pdf.worker.ts` + `src/services/pdfExportClient.ts` + `src/domain/pdfExportHelpers.ts`)

### 4.1 Capability, Empty & Cleared Guards

- **Capability gate:** `mode === "desktop"` (`!isMobileDevice`, never viewport width alone). On `mobile-readonly`, button is `disabled`, `aria-disabled="true"`, `title={PHASE_HINTS.SCAN_DESKTOP_ONLY}`, with visible `.phase-hint-text`.
- **Cleared guard (takes precedence on desktop):** When `exam.photos_cleared_at !== null`, button is `disabled`, `aria-disabled="true"`, exact tooltip:
  `"Sheet photos were cleared on ${toUtcDateKey(exam.photos_cleared_at)}. CSV export is still available."`
  Export handler also checks and refuses direct invocation.
- **Empty guard:** When zero non-rejected submissions exist (`eligibleSubmissions.length === 0`), button is `disabled`, `aria-disabled="true"`, tooltip/hint `"No scanned sheets available to export."`. No 0-page PDF may ever be generated.
- **Sorting:** Identical to CSV non-rejected sort (matched `section ASC, student_name ASC, created_at ASC, id ASC`; unmatched last under `"Unassigned"`). `rejected` always excluded.

### 4.2 JPEG Fetch Strategy (Locked: `storage.download()`)

- Main thread fetches each eligible submission's clean warped JPEG sequentially (or bounded small concurrency `<= 4`) via `supabase.storage.from("warped-sheets").download(sub.warped_image_path)` — **1 round trip per sheet**, returns native `StorageError` compatible with `classifyStorageError(err, "storage_download")`, avoids expiring signed URLs mid-batch, avoids extra token exposure in worker messages (proven in `src/services/supabaseRls.integration.test.ts:259,297`).
- Convert `Blob` -> `ArrayBuffer` (via `blob.arrayBuffer()` with `FileReader` fallback matching `scannerClient.ts:91-109`). Validate JPEG magic bytes (`0xFF 0xD8 0xFF`).
- **Error routing per sheet:**
  - `401` (`AUTH_REQUIRED`) → abort entire build immediately, call `reportAuthError()`, do NOT download PDF.
  - `403` (`RLS_DENIED`) → abort entire build immediately, inline `role="alert"`, do NOT call `reportAuthError()`.
  - `502`/`503`/`504`/network (`PAUSED_OR_UNREACHABLE`) → abort entire build immediately, render `PausedDbBanner` with `onRetry`.
  - `404` (`NOT_FOUND`), null `warped_image_path` while `photos_cleared_at === null`, invalid magic bytes, or worker `embedJpg()` decode failure → set `jpegBuffer: null` + `photoUnavailableReason`, render placeholder page (`"Photo unavailable — see CSV export"` with header banner + optional `NEEDS REVIEW` watermark), increment `missingPhotoCount`, and surface non-blocking warning banner with exact missing count after download.
  - **All-failed abort:** If `missingPhotoCount === eligibleSubmissions.length`, abort without downloading a broken PDF and surface inline `role="alert"`.
- Cross-realm buffer check: use `ArrayBuffer.isView()` / `Object.prototype.toString.call(val) === "[object ArrayBuffer]"` (never `instanceof Uint8Array`).

### 4.3 Worker Message Protocol (`PDF_PROTOCOL_VERSION = 1`)

```ts
export const PDF_PROTOCOL_VERSION = 1 as const;
export const PDF_PAGE_SIZE_A4 = Object.freeze({ widthPt: 595.28, heightPt: 841.89 });
export const PDF_BUILD_TIMEOUT_MS = 120_000 as const;

export interface PdfBuildPageInput {
  readonly submissionId: string;
  readonly studentName: string;      // Already resolved; "Unassigned" if unmatched
  readonly section: string;          // Already resolved; "Unassigned" if unmatched
  readonly set: ExamSet | null;
  readonly scoreRaw: number;
  readonly scorePct: number;
  readonly status: Exclude<SubmissionStatus, "rejected">;
  readonly flags: readonly string[];
  readonly answers: readonly string[];
  readonly jpegBuffer: ArrayBuffer | null; // null => render placeholder page
  readonly photoUnavailableReason?: string | null;
}

export type PdfWorkerInboundMessage =
  | {
      readonly type: "build";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly examTitle: string;
      readonly itemCount: number;
      readonly pageSize: "A4";
      readonly layout: Zg60Layout;
      readonly answerKeys: readonly AnswerKeySlice[];
      readonly pages: readonly PdfBuildPageInput[];
    }
  | {
      readonly type: "cancel";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
    };

export type PdfWorkerOutboundMessage =
  | {
      readonly type: "progress";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly completedPages: number;
      readonly totalPages: number;
      readonly message: string; // "Building PDF: X / N pages…"
    }
  | {
      readonly type: "done";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly pdfBuffer: ArrayBuffer; // Transferred
      readonly pageCount: number;
      readonly missingPhotoCount: number;
      readonly byteLength: number;
    }
  | {
      readonly type: "error";
      readonly protocolVersion: typeof PDF_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly code: "EMPTY_PAGES" | "PDF_BUILD_FAILED" | "WORKER_ERROR" | "TIMEOUT";
      readonly message: string;
    };
```

### 4.4 Page Layout, WinAnsi Sanitizer & Vector Overlay Geometry

- **Page size:** `A4` (`595.28 × 841.89 pt`). Margins: `left = 24`, `right = 24`, `bottom = 24`, `top = 20`.
- **Reserved top header banner (never overlaps image):**
  - Banner box: `x = 24`, `y = 841.89 - 20 - 36 = 785.89`, `width = 547.28`, `height = 36`, fill `#f7f3e7`, bottom border `#1b3644` (opacity `0.2`).
  - Gap below banner: `8 pt`.
  - Banner text (`StandardFonts.HelveticaBold`, `10.5 pt`, auto-fit down to `8 pt` if width exceeds `527 pt`, truncated with `"..."` if still wider):
    `${studentName} · ${section} · Set ${set ?? "—"} · ${scoreRaw}/${itemCount} (${scorePct.toFixed(1)}%)`
- **WinAnsi sanitizer (`sanitizeForWinAnsi(input: string): string`):**
  - Preserves all printable ASCII (`0x20..0x7E`), Latin-1 Supplement (`0xA0..0xFF`, including `Ñ`, `ñ`, `À..ÿ`, `·`), and Windows-1252 `0x80..0x9F` printable symbols (`€`, `‚`, `ƒ`, `„`, `…`, `†`, `‡`, `ˆ`, `‰`, `Š`, `‹`, `Œ`, `Ž`, `‘`, `’`, `“`, `”`, `•`, `–`, `—`, `˜`, `™`, `š`, `›`, `œ`, `ž`, `Ÿ`).
  - Strips ASCII control characters (`0x00..0x1F`, `0x7F`; replaces `\r`/`\n`/`\t` with single space).
  - Replaces `₱` (U+20B1) with `"PHP"`; for other non-WinAnsi Latin-extended letters (e.g. `Ā`), applies `ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")` and keeps resulting WinAnsi characters; any remaining unsupported code point (CJK, emoji) emits `"?"`. Never throws in `pdf-lib` `StandardFonts.Helvetica` / `HelveticaBold`.
- **Printable image area:** `availX = 24`, `availY = 24`, `availW = 547.28`, `availH = 753.89`.
  - Embed JPEG directly via `pdfDoc.embedJpg(jpegBuffer)` (no PNG re-encode; stays ~150–250 KB/page).
  - Compute `scale = Math.min(availW / img.width, availH / img.height)`; `imgW = img.width * scale`; `imgH = img.height * scale`; `imgX = availX + (availW - imgW) / 2`; `imgY = availY + (availH - imgH) / 2`.
- **Overlay coordinate mapping (bottom-left PDF origin from zero-DOM `computeMarkedSheetOverlayModel`):**
  - `pdfCx = imgX + b.pageCx * imgW`
  - `pdfCy = imgY + (1 - b.pageCy) * imgH`
  - `pdfRx = (Math.max(8, b.rxPx) / canonicalSize.widthPx) * imgW`
  - `pdfRy = (Math.max(8, b.ryPx) / canonicalSize.heightPx) * imgH`
  - `strokeScale = imgW / canonicalSize.widthPx`
- **Shared visual style constants (extracted from `src/components/MarkedSheetView.tsx:83-245` into `src/domain/markedSheetOverlay.ts`):**
  - `correct_fill`: fill `#58771e` @ `0.34`, stroke `#476117` width `3.5`
  - `wrong_mark`: fill `#c0392b` @ `0.28`, stroke `#c0392b` width `3.5` + X diagonal lines (`±0.55 * rx/ry`, width `3.2`)
  - `key_outline`: no fill, stroke `#476117` width `3.5`, radius `(rx + 2, ry + 2)`
  - `blank_key_ring`: no fill, stroke `#c0392b` width `3.5`, radius `(rx + 2, ry + 2)`
  - `multi_amber`: fill `#b85e00` @ `0.24`, stroke `#b85e00` width `3.5`; if `isKeyChoice`, outer ring `#476117` width `2.5`, radius `(rx + 4, ry + 4)`
  - `detected_ungraded`: fill `#1b3644` @ `0.22`, stroke `#1b3644` width `3`
  - `isLowConfidenceBorder`: no fill, dashed stroke `#b85e00` width `3.5`, dash `[6, 4]`, radius `(rx + 5, ry + 5)`
  - `BLANK` item tag: text `"BLANK"` in `#c0392b`, HelveticaBold size `13 * strokeScale`, at `imgX + (Math.max(4, firstBubble.cxPx - firstBubble.rxPx - 46) / widthPx) * imgW`, `imgY + (1 - (firstBubble.cyPx + 4) / heightPx) * imgH`
  - `NEEDS REVIEW` watermark (`overlay.showNeedsReviewWatermark === true`, i.e., `status === "flagged"` ONLY): `#b85e00` @ `0.16`, HelveticaBold, diagonal `degrees(32)` centered across image stage (matches SVG `rotate(-32)` visual tilt bottom-left to top-right).
- **Placeholder page (`jpegBuffer === null`):** Draw header banner + subtle bordered card in image area with centered text `"Photo unavailable — see CSV export"` (+ watermark if `flagged`).

### 4.5 StrictMode-Safe Lifecycle, Cancellation & Mutex

- `createPdfExportClient(deps?: { workerFactory?: () => Worker; timeoutMs?: number })` is instantiated and disposed inside the **same `useEffect`** (`return () => client.dispose()`), never `useMemo` + `useEffect` cleanup (React 19 `<StrictMode>` safe).
- Actual `new Worker(new URL("../workers/pdf.worker.ts", import.meta.url), { type: "module" })` is **lazily** constructed on first `buildPdf()` call (never loaded on `/login`, dashboard, `mobile-readonly`, or idle Results mount).
- Component holds a synchronous `useRef<boolean>` in-flight mutex (blocks double-click/overlap) + monotonic `attemptIdRef`.
- Cancelling or unmounting increments `attemptIdRef`, posts `cancel` then immediately calls `worker.terminate()`, clears timeout, unlocks mutex, and revokes only that invocation's Blob/Object URL.
- `worker.onerror` and `worker.onmessageerror` terminate worker, unlock mutex, emit inline `role="alert"` with zero unhandled rejections.
- Progress UI text strictly matches: `"Building PDF: X / N pages…"`.
- Output filename: `sanitizeExportFilename(exam.title, "pdf", exam.created_at)` → `${slug}-marked-sheets-${utcDateKey}.pdf`.

---

## 5. Locked Contract — Storage Usage Metering (`/settings`) & `src/services/storageTtlService.ts`

### 5.1 Constants & Quota Formula

```ts
export const STORAGE_QUOTA_BYTES = 1_000_000_000 as const; // Decimal 1 GB (Supabase Free conservative limit)
export const STORAGE_LIST_PAGE_SIZE = 100 as const;      // Matches @supabase/storage-js default
export const STORAGE_REMOVE_CHUNK_SIZE = 100 as const;
export const DB_PAGE_SIZE = 500 as const;                // Clamped 1..1000
export const PHOTO_TTL_DAYS = 30 as const;
export const PHOTO_TTL_MS = 30 * 86_400_000;             // 2_592_000_000 ms
```

- **Percentage:** `usedPct = Math.min(100, Math.max(0, (totalBytes / STORAGE_QUOTA_BYTES) * 100))`.
- **`role="progressbar"`:** `aria-valuemin={0}`, `aria-valuemax={100}`, `aria-valuenow={Math.min(100, Math.max(0, Number(usedPct.toFixed(1))))}`.
- **Visual tone thresholds:**
  - `< 80%` → olive (`--olive`)
  - `>= 80% && < 95%` → warning amber (`--amber`)
  - `>= 95%` → critical danger (`--danger`)
- **Quota denominator rationale:** `1_000_000_000` (SI 1 GB) chosen over `1_073_741_824` (1 GiB) so the warning thresholds trigger conservatively at 800 MB / 950 MB before Supabase Free's 1 GB ceiling.

### 5.2 Paginated Reads & Breakdown Shape

1. Paginate `public.exams` via `.range()` (`created_at DESC, id ASC`).
2. Paginate `public.submissions` where `warped_image_path IS NOT NULL` via `.range()` (`exam_id ASC, id ASC`).
3. For each exam, paginate `supabase.storage.from("warped-sheets").list(exam.id, { limit: 100, offset, sortBy: { column: "name", order: "asc" } })` until `rows.length < 100`:
   - Skip folder entries (`entry.id === null`).
   - Check `entry.metadata !== null && typeof entry.metadata === "object" && Object.hasOwn(entry.metadata, "size") && typeof entry.metadata.size === "number" && Number.isFinite(entry.metadata.size) && entry.metadata.size >= 0`.
   - If valid: accumulate `knownBytes += entry.metadata.size`. Else: `sizeUnavailableCount += 1`.
   - Track `storageObjectPaths` (union with DB `warped_image_path` rows for display count & cleanup).
4. Per-exam status badge:
   - `photos_cleared_at !== null` → `"Cleared ${toUtcDateKey(exam.photos_cleared_at)}"` (`pill-slate`)
   - Else if `isEligibleForAutoPurge(exam, nowUtcMs)` → `"Eligible for auto-purge"` (`pill-amber`)
   - Else → `"Active"` (`pill-olive`)
5. **Graceful missing metadata:** When `sizeUnavailableCount > 0`:
   - If `knownBytes === 0`: render `"Size unavailable"` (never `0 B` fabricated).
   - If `knownBytes > 0`: render `"${formatBytes(knownBytes)}+ (Size unavailable)"` (or partial meter note).
6. **UI states:** Loading state, genuine empty state (`"No exams yet."` only on `ok: true` with 0 exams), inline `role="alert"` + Retry, `PausedDbBanner` with `onRetry` keeping banner mounted with `isRetrying = true` (never falling back to `EMPTY_*` on `!result.ok`).

---

## 6. Locked Contract — Manual Finalize & Clear Photos + 30-Day UTC Auto-Purge

### 6.1 Safe Per-Exam Deletion Order (`clearExamPhotos`)

```ts
export interface ClearExamPhotosPartialResult {
  readonly examId: string;
  readonly deletedPathsCount: number;
  readonly clearedSubmissionRows: number;
  readonly failedPaths: readonly string[];
  readonly storageCleared: boolean;
  readonly photosClearedAt: string | null;
}

export type ClearExamPhotosResult =
  | {
      readonly ok: true;
      readonly data: ClearExamPhotosPartialResult & { readonly photosClearedAt: string };
    }
  | {
      readonly ok: false;
      readonly error: StorageTtlServiceError;
      readonly partialResult: ClearExamPhotosPartialResult;
    };
```

**Strict step sequence per exam:**
1. **Collect paths:** Union paginated `public.submissions.warped_image_path` (`WHERE exam_id = ? AND warped_image_path IS NOT NULL`) AND paginated `storage.from("warped-sheets").list(examId, { limit: 100, offset, sortBy: { column: "name", order: "asc" } })` (skipping `id === null`). Deduplicate and validate with `isValidWarpedStoragePath()`.
2. **Chunked Storage delete:** For each chunk of `<= 100` paths:
   - Skip if chunk empty.
   - Call `supabase.storage.from("warped-sheets").remove(chunk)`.
   - Classify errors via `classifyStorageError(err, "storage_remove")` (`statusCode` before `status`).
   - Treat `404` / `NOT_FOUND` idempotently as already deleted.
   - On any real error (`AUTH_REQUIRED`, `RLS_DENIED`, `PAUSED_OR_UNREACHABLE`, `UNKNOWN_DB_ERROR`):
     - Append current chunk + **all unattempted trailing chunks** to `failedPaths[]`.
     - **HALT immediately** — do NOT run Step 3 or Step 4.
     - Return `{ ok: false, error, partialResult: { examId, deletedPathsCount, clearedSubmissionRows: 0, failedPaths, storageCleared: false, photosClearedAt: null } }`.
3. **Clear `submissions.warped_image_path` (ONLY when Step 2 completes with `failedPaths.length === 0`):**
   - `UPDATE public.submissions SET warped_image_path = NULL WHERE exam_id = ? AND warped_image_path IS NOT NULL` (`.select("id", { count: "exact" })`).
   - Preserves `score_raw`, `score_pct`, `answers`, `per_bubble_confidence`, `flags`, `status`, `student_id`, `set`, `source_filename`, `exif_captured_at`.
   - On error: return `{ ok: false, error, partialResult: { examId, deletedPathsCount, clearedSubmissionRows: 0, failedPaths: [], storageCleared: true, photosClearedAt: null } }`.
4. **Stamp `exams.photos_cleared_at` (ONLY when Step 3 succeeds; also runs for 0-photo exams):**
   - `UPDATE public.exams SET photos_cleared_at = nowUtcIso WHERE id = ? AND photos_cleared_at IS NULL` (`.select(EXAM_SELECT_COLUMNS).maybeSingle()`).
   - If `data === null`, perform idempotent read `.select(EXAM_SELECT_COLUMNS).eq("id", examId).maybeSingle()` to pick up concurrent stamp (return `NOT_FOUND` only if row no longer exists).
   - On error: return `{ ok: false, error, partialResult: { examId, deletedPathsCount, clearedSubmissionRows, failedPaths: [], storageCleared: true, photosClearedAt: null } }`.

### 6.2 Inline Two-Step Confirmation UX (`SettingsScreen` / `ExamDetailScreen`)

- Desktop only (`mode === "desktop"`). On `mobile-readonly`, button is `disabled`, `aria-disabled="true"`, with visible `.phase-hint-text`.
- Reuse `.alert-banner.alert-amber.review-inline-confirm` and `.review-inline-confirm__actions` (`ExamsScreens.css:1019-1029`) — **never `window.confirm()`**.
- Displays: exam title, active photo count, approximate storage to reclaim (or `"Size unavailable"`), explicit note that scores, answers, and CSV export remain preserved while PDF export will be disabled for that exam, and `Confirm Clear Photos` / `Cancel` buttons.
- Resets pending confirmation when selecting another exam row or navigating away.
- Synchronous `useRef` mutex blocks double-submit and concurrent clears.
- On success, immediately reconciles local exam/submission/meter state so `Cleared [YYYY-MM-DD]` and disabled PDF tooltip appear without page reload.

### 6.3 Non-Blocking 30-Day UTC Auto-Purge (`runAutoPurgeEligibleExams`)

- **Trigger:** Once per authenticated desktop workspace entry (`mode === "desktop"` inside `WorkspaceView` `useEffect`, never on `mobile-readonly`), guarded by `useRef(false)` mutex so React 19 `<StrictMode>` double-mounts never run twice.
- **Eligibility formula (strictly UTC, timezone-independent):**
  ```ts
  export function isEligibleForAutoPurge(
    exam: Pick<ExamRow, "photos_cleared_at" | "created_at">,
    nowUtcMs: number,
  ): boolean {
    if (exam.photos_cleared_at !== null || !isValidUtcTimestamp(exam.created_at)) {
      return false;
    }
    return nowUtcMs - toUtcEpochMs(exam.created_at) > PHOTO_TTL_MS; // strict > 30 * 86_400_000
  }
  ```
  - `29d 23h 59m 59s` → `false`
  - `30d 00h 00m 00s` (exact `2_592_000_000` ms) → `false`
  - `30d 00h 00m 01s` (`2_592_001_000` ms) → `true`
  - 0-photo expired exam → `true` (sets `photos_cleared_at` cleanly and idempotently).
- **Return shape & shared recursive handler:**
  ```ts
  export interface AutoPurgeExamFailure {
    readonly examId: string;
    readonly examTitle: string;
    readonly error: StorageTtlServiceError;
    readonly partialResult?: ClearExamPhotosPartialResult;
  }
  export interface AutoPurgeBatchResult {
    readonly purgedExams: readonly ClearExamPhotosPartialResult[];
    readonly failedExams: readonly AutoPurgeExamFailure[];
    readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  }
  ```
  - On early abort (`AUTH_REQUIRED` or `PAUSED_OR_UNREACHABLE`), append all unattempted trailing eligible exams to `failedExams[]` and `break`.
  - Both initial run and Retry route through **one shared recursive result-handler**:
    - `AUTH_REQUIRED` (`401` / `PGRST301..303`) → `reportAuthError()`.
    - `RLS_DENIED` (`403` / `42501`), `PAUSED_OR_UNREACHABLE`, partial errors → non-blocking dismissible notice banner with Retry (re-running only `failedExams`).
    - When `failedExams` shrinks to `0`, notice dismisses cleanly.

---

## 7. Shared Error Classification Contract

| Error Source / Code | Domain Code | Routing / UI Behavior |
| --- | --- | --- |
| PostgREST `401` / `PGRST301..303` | `AUTH_REQUIRED` | `reportAuthError()` -> `SessionExpiredModal` (preserve workspace state) |
| PostgREST `403` / `42501` | `RLS_DENIED` | Inline `role="alert"` (NEVER `reportAuthError()`) |
| PostgREST `502`/`503`/`504`/network/abort | `PAUSED_OR_UNREACHABLE` | `PausedDbBanner` with `onRetry` re-running failed op (`isRetrying = true`) |
| Storage `statusCode: "401"` (even if outer `status: 400`) | `AUTH_REQUIRED` | `classifyStorageError(err, stage)` -> `reportAuthError()` |
| Storage `statusCode: "403"` (even if outer `status: 400`) | `RLS_DENIED` | `classifyStorageError(err, stage)` -> inline `role="alert"` (NEVER `reportAuthError()`) |
| Storage `statusCode: "404"` on `storage_download` | `NOT_FOUND` | Placeholder PDF page + non-blocking count warning (abort if ALL fail) |
| Storage `statusCode: "404"` on `storage_remove` | `NOT_FOUND` | Idempotent success (already removed) |
| Storage `statusCode: "404"` on `storage_list` | `NOT_FOUND` | Empty folder (`0` objects) |
| `SupabaseConfigError` | `CONFIG_ERROR` | Inline configuration notice |

- **Reminder:** Always merge PostgREST outer HTTP `status` via `mergePostgrestError()` (`src/services/postgrestError.ts`) without stripping non-enumerable `Error` properties, and NEVER pass `StorageApiError`/`StorageError` solely to `postgresErrors.ts:114-116` (`status` before `statusCode`); always call `classifyStorageError(err, stage)`.
- **Cross-realm safety:** Use `ArrayBuffer.isView()`, `readErrorNameCrossRealm()`, and un-narrowed `catch (err)` blocks.

---

## 8. Pre-Implementation Gates & Verification References

1. **Package Approval Gate (Mandatory Before Coding):** `pdf-lib` is NOT installed in `package.json`. Before running `npm install`, `@project-manager` must obtain explicit user approval with exact version, bundle size, license, CVE status, rationale, and Pros/Cons.
2. **TypeScript Config Update:** Add `"src/workers/pdf.worker.ts"` to `tsconfig.worker.json` `"include"` array.
3. **Live Worker Smoke-Test (`RED-14` / AC-15):** Post-build pre-auth headless Playwright `browser_evaluate` against a fresh Vite server verifying real `new Worker(..., { type: "module" })` initialization of `src/workers/pdf.worker.ts` and 1 synthetic PDF build fixture.
4. **Placeholder Removal Checklist (`RED-13` / AC-14):** Remove all `"Available in Phase 5.3"` stubs in `src/domain/examViewHelpers.ts`, `src/components/ExamResultsTab.tsx`, `src/components/ExamDetailScreen.tsx`, `src/components/ExamsDashboardScreen.tsx`, and `src/App.tsx`.
