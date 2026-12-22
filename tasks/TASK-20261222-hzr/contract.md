# Integration Contract — Desktop Web Worker OMR Engine & Batch Upload (P4.1 + P4.2 + P4.3)

> **Tier 2 / Large — PR #8 Vertical Slice** · **Zero new Supabase SQL migrations** (all tables, RLS, indexes, and `warped-sheets` bucket are live from `P1.1`).
> **Contract status:** Locked for `@task-logger` (user approval still required before `npm install` of Phase 4 WASM/HEIC packages).
> **Companion files:** `tasks/pending/schema.md` (summary table), `tasks/pending/contracts/endpoints.md` (per-endpoint HTTP/Storage/Worker details).

---

## 1. Endpoint Contract Table

| # | UI / Runtime Action | Method / Transport | Path / Target | Status | Gap Strategy |
| --- | --- | --- | --- | --- | --- |
| 1 | Load exam metadata & Sets A–D answer keys (`/exams/:id?tab=scan`) | `GET` (PostgREST) | `/rest/v1/exams`, `/rest/v1/answer_keys` | **EXISTS** (`P1.1` + `P3.2` `examsService.getExamDetail`) | N/A — Scan setup uses #2 for paginated submissions instead of unbounded `getExamDetail().submissions`. |
| 2 | Load existing exam submissions (paginated duplicate check) | `GET` (PostgREST) | `/rest/v1/submissions?exam_id=eq.<id>` (`.range()` paginated) | **EXISTS** (`P1.1` table/RLS; new client wrapper in `submissionsService`) | N/A — zero DB migration; paginated `.range()` ordered `(created_at ASC, id ASC)` eliminates silent 1,000-row cap (`LESSON-012`). |
| 3 | Load student roster for QR matching | `GET` (PostgREST) | `/rest/v1/students` (`.range()` paginated) | **EXISTS** (`P1.1` + `P2.2`; paginated loader for Scan) | N/A — zero DB migration; client builds prototype-safe `Map<string, StudentRow>` keyed by trimmed `qr_value`. |
| 4 | Upload clean compressed warped JPEG | `POST` (Supabase Storage) | `/storage/v1/object/warped-sheets/<exam_id>/<submission_id>.jpg` | **EXISTS** (`P1.1` bucket/RLS live; upload client in `submissionsService`) | N/A — `image/jpeg`, `<= 2_097_152` bytes, `upsert: false`, `statusCode`-first error classification (`BUG-003`). |
| 5 | Delete orphan warped JPEG on DB-insert failure | `DELETE` (Supabase Storage) | `/storage/v1/object/warped-sheets` (`.remove([path])`) | **EXISTS** (`P1.1` `warped_sheets_authenticated_delete` RLS live) | N/A — best-effort rollback; never masks primary DB insert error. |
| 6 | Insert scanned submission (`ok` / `flagged` / `rejected`) | `POST` (PostgREST) | `/rest/v1/submissions` | **EXISTS** (`P1.1` table/RLS live; insert client in `submissionsService`) | N/A — validated via `validateSubmissionInput()`; `rejected` skips Storage upload (`warped_image_path: null`). |
| 7 | Update prior duplicate submission(s) with `DUPLICATE_STUDENT` | `PATCH` (PostgREST) | `/rest/v1/submissions?id=eq.<priorId>&exam_id=eq.<examId>` | **EXISTS** (`P1.1` `submissions_authenticated_update` RLS live) | N/A — updates `{ flags, status: "flagged" }` on prior non-rejected duplicate row(s). |
| 8 | Client-side OMR Web Worker (`init`, `scan`, `cancel`, `dispose`) | `Worker.postMessage` | `src/workers/omr.worker.ts` ↔ `src/services/scannerClient.ts` | **MISSING** (new in P4.1 / P4.2) | Client-only; implement in P4.1/P4.2 after explicit user approval of npm packages (§7). |
| 9 | Data-driven `zg60` layout geometry asset | Static JSON | `layouts/zg60.json` | **MISSING** (placeholder new in P4.2; calibrated in P6.1) | Ship placeholder geometry (`calibrated: false`, `calibrationStatus: "placeholder_pending_p4"`) in P4.2; real-PDF calibration deferred to P6.1. |
| 10 | Phase 5 Results overlay, Review Queue, CSV/PDF export, Clear Photos | UI / Storage / Worker | `/exams/:id` tabs, `/review`, `pdf.worker.ts`, Storage bulk delete | **MISSING** (deferred to Phase 5) | Render visibly disabled controls with `PHASE_HINTS` text (§6). |

**Summary:** Supabase backend endpoints: **7 / 7 EXISTS (0% MISSING, zero SQL migrations)**. Including in-scope P4 client targets (#8–#9) and out-of-scope P5 UI (#10): **7 EXISTS / 3 MISSING (30%)**. **All-MISSING escalation: No.**

**Existing Contract Test Stability Signals:**
- `src/services/supabaseRls.integration.test.ts` (covers `warped-sheets` & `submissions` RLS)
- `src/services/supabaseStudentRestrict.integration.test.ts` (covers `fk_submissions_student ON DELETE RESTRICT`)
- `src/services/schemaValidators.test.ts` (covers `validateSubmissionInput()`)
- `src/domain/scoring.test.ts` (covers `scoreSubmission()`, `detectDuplicates()`, flag canonicalization)
- `src/services/examsService.test.ts`, `src/services/studentsService.test.ts`, `src/services/postgresErrors.test.ts`, `src/services/authErrors.test.ts`, `src/services/timestamps.test.ts`

---

## 2. Resolution of All 7 Research Reconciliation Items (`tasks/pending/research.md`)

| # | Reconciliation Topic | Locked Contract Resolution | Evidence |
| --- | --- | --- | --- |
| 1 | `submissions` columns, `status` CHECK, `UNIQUE` constraints, & rejected-sheet persistence | Exact columns match `SubmissionRow`/`SubmissionInsert` (`id`, `exam_id`, `student_id`, `set`, `answers`, `per_bubble_confidence`, `score_raw`, `score_pct`, `status`, `flags`, `warped_image_path`, `exif_captured_at`, `created_at`, `updated_at`). `status IN ('ok','flagged','resolved','rejected')`. **No `UNIQUE(exam_id, student_id)` constraint** (`idx_submissions_exam_student` is non-unique, permitting flagged duplicates). **No `original_filename` or `raw_qr_value` columns** — both stay in UI queue memory only (zero migrations). **Rejected-sheet persistence (Option A — locked default):** skip Storage upload (`warped_image_path: null`), persist valid `status: "rejected"` row (`answers: Array(60).fill("")`, `per_bubble_confidence: {}`, `score_raw: 0`, `score_pct: 0`, `student_id: null`, `set: null`, `flags: [reason]`, `exif_captured_at`). See §4.3 for the AC-24 wording alignment note for `@task-logger`. | `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql:83-128`, `src/services/schemaValidators.ts:415-631`, `src/domain/scoring.ts:531-546`, `docs/workflow.md:49,75,102`, `src/components/ExamDetailScreen.tsx:249`, `src/components/ExamsDashboardScreen.tsx:538` |
| 2 | Exact allowed flag code strings in `submissions.flags` | Reuse `ITEM_FLAG_CODES` & `SHEET_FLAG_CODES` verbatim from `src/domain/scoring.ts`. **Item flags** (`<CODE>:<1..60>` via `formatItemFlag()`): `BLANK_ITEM`, `MULTI_FILL`, `LOW_CONFIDENCE`. **Sheet flags** (bare strings): `INVALID_SET`, `DUPLICATE_STUDENT`, `QR_UNREADABLE`, `QR_NO_MATCH`, `MARKS_NOT_FOUND`, `UNREADABLE_FILE`, `WORKER_ERROR`. Blank/unreadable Set on multi-key exam or missing key → `INVALID_SET`; ambiguous/double-shaded Set passes token `"AMBIGUOUS"` into `scoreSubmission()` so single-key auto-assign never silently swallows it. Unmatched QR → `QR_NO_MATCH` (`student_id: null`, raw QR retained in UI queue state). | `src/domain/scoring.ts:22-48, 168-169, 203-205, 484-501, 572-622` |
| 3 | `submissions.answers[]` element shape & choices per item | Length **exactly 60** (`RAW_SUBMISSION_ANSWER_COUNT = 60`), 1-D `text[]`, zero `null`s. **4 choices per item (`A`, `B`, `C`, `D`)** — not `A–E`. Single mark: `"A" \| "B" \| "C" \| "D"`; blank: `""`; multi-fill: sorted unique uppercase letters (e.g. `"AC"`, `"BCD"`); rejected row: 60 `""` strings. Items `> exam.item_count` are always preserved untouched in `answers[]` and ignored by scoring/flags. `per_bubble_confidence` uses `{ "1": { "A": number, "B": number, "C": number, "D": number }, ... }` (all finite `0..1` numbers) for parsed sheets and `{}` for rejected sheets. | `src/services/database.types.ts:6,9,119-120`, `src/services/schemaValidators.ts:37,458-503`, `src/domain/scoring.ts:397-458` |
| 4 | Existing scoring & service signatures + scan-time scoring | Reuse `scoreSubmission()` **at scan time** with live `exam.item_count` + `answerKeys[]` (`AnswerKeySlice[]`). Single-key exam + blank Set (`set: null`) auto-assigns sole key with zero flag; zero keys / mismatched key / `"AMBIGUOUS"` Set sets `score_raw: 0`, `score_pct: 0`, `status: "flagged"`, flag `INVALID_SET`. Reuse `detectDuplicates()` across paginated existing exam submissions + active batch + newly persisted row. Reuse `SUBMISSION_FULL_SELECT_COLUMNS` (`src/services/examsService.ts`) and `STUDENT_SELECT_COLUMNS` (`src/services/studentsService.ts`). Existing `examsService.getExamDetail()` and `studentsService.listStudents()` remain unchanged for callers; `submissionsService` adds paginated `.range()` loaders for Scan. | `src/domain/scoring.ts:503-725, 778-893`, `src/services/examsService.ts:41-42, 459-526`, `src/services/studentsService.ts:28-29, 337-358` |
| 5 | `warped-sheets` bucket limits, RLS, object path, & UUID helper | Bucket `WARPED_SHEETS_BUCKET = "warped-sheets"`, `public = false`, `WARPED_SHEET_MAX_BYTES = 2_097_152` (2 MB), `WARPED_SHEET_MIME_TYPES = ["image/jpeg"]`. Path: `<exam_id>/<submission_id>.jpg` (lowercase UUIDs, no leading slash). `storage.objects` RLS allows `SELECT`/`INSERT`/`UPDATE`/`DELETE` `TO authenticated` scoped to `bucket_id = 'warped-sheets'`; zero `anon`. **UUID helper:** no existing helper in `src/`; add `generateSubmissionId()` in `src/services/submissionsService.ts` using `globalThis.crypto.randomUUID()` with `globalThis.crypto.getRandomValues()` RFC 4122 v4 fallback for non-secure HTTP LAN origins (`SEED-005`). | `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql:191-220`, `src/services/database.types.ts:1-3`, `src/services/schemaValidators.ts:46` |
| 6 | `useDeviceMode()`, `useAuth()`, `PausedDbBanner`, routing, & Phase 4/5 triggers | `useDeviceMode()` returns `{ mode: "desktop" \| "mobile-readonly", isMobileDevice, isDesktop }`; gate strictly on `mode === "desktop"`. `useAuth()` exposes `isSessionPaused` and `reportAuthError(error)` (called strictly on `AUTH_REQUIRED`, never `403`/`42501`). `PausedDbBanner` takes `{ isRetrying, onRetry, className? }`. `parseLocationRoute()` already parses `/exams/:id?tab=scan` into `parsedRoute.tab`. Key `<ExamDetailScreen key={parsedRoute.examId} ...>` in `src/App.tsx` (`BUG-015`). Exact enabled triggers vs disabled `PHASE_HINTS` locked in §6. | `src/hooks/useDeviceMode.ts`, `src/lib/deviceMode.ts:1-7`, `src/context/authContextObject.ts:26-50`, `src/components/PausedDbBanner.tsx:4-36`, `src/lib/router.ts:189-203`, `src/App.tsx:177-185`, `src/domain/examViewHelpers.ts:25-31` |
| 7 | Approved npm packages & Worker compatibility | `package.json` currently has **zero** CV/QR/HEIC/EXIF packages. **No `npm install` until user explicitly approves exact packages/versions** (§7). `zxing-wasm` (single-threaded ESM + `?url` WASM path), single-threaded `opencv.js` wrapper (no COOP/COEP forced), lazy HEIC decoder with explicit `HEIC_MAIN_THREAD_REQUIRED` fallback message if chosen package requires DOM `canvas`/`Image`, and pure-TS EXIF parser preferred (zero extra dep) vs optional `exifr`/`exifreader`. Add `worker: { format: "es" }` in `vite.config.ts` and `tsconfig.worker.json` wired into `npm run typecheck`. | `package.json:15-37`, `vite.config.ts:1-16`, `tsconfig.app.json:1-29`, `tasks/pending/spec.md:76` |

---

## 3. Web Worker Message Protocol (`src/workers/omr.worker.ts` ↔ `src/services/scannerClient.ts`)

### 3.1 Worker Instantiation & Config

- Instantiated lazily only when scanning starts (never at app boot or unrelated routes):
  `new Worker(new URL("../workers/omr.worker.ts", import.meta.url), { type: "module" })`
- **Bounded concurrency:** `DEFAULT_SCAN_CONCURRENCY = 1`, `MAX_SCAN_CONCURRENCY = 2` (`clampConcurrency(n)` clamps to `1 | 2`).
- **One active job per Worker slot:** When concurrency is `2`, spawn up to `2` dedicated Worker instances (1 job in flight per Worker). A crash in `Worker[i]` affects **only** that Worker's single active `jobId` — zero cross-job collateral damage.
- **Protocol version:** `OMR_PROTOCOL_VERSION = 1 as const`. Messages with mismatched `protocolVersion` or unexpected shapes are ignored/rejected safely (`SEED-007`).

### 3.2 Inbound Messages (`scannerClient` → `omr.worker.ts`)

```ts
export const OMR_PROTOCOL_VERSION = 1 as const;

export interface ExifMetadata {
  readonly orientation: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly capturedAtUtc: string | null; // ISO-8601 with explicit Z or ±HH:MM, or null
}

export interface PredecodedImagePayload {
  readonly width: number;
  readonly height: number;
  readonly rgbaBuffer: ArrayBuffer; // Transferred; length === width * height * 4
}

export interface WorkerWasmAssetUrls {
  readonly opencvJsUrl?: string;
  readonly opencvWasmUrl?: string;
  readonly zxingWasmUrl?: string;
}

export type WorkerInboundMessage =
  | {
      readonly type: "init";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly layout: Zg60Layout;
      readonly wasmAssets?: WorkerWasmAssetUrls;
    }
  | {
      readonly type: "scan";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly fileName: string; // Diagnostics only; never persisted to DB
      readonly declaredMimeType: string; // Informational only; magic bytes win
      readonly byteLength: number;
      readonly buffer: ArrayBuffer; // Transferred ownership
      readonly predecodedImage?: PredecodedImagePayload; // Present only after main-thread HEIC fallback
      readonly exifOverride?: ExifMetadata;
      readonly examItemCount: number; // 1..60
      readonly layout: Zg60Layout;
    }
  | {
      readonly type: "cancel";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
    }
  | {
      readonly type: "dispose";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
    };
```

### 3.3 Outbound Messages (`omr.worker.ts` → `scannerClient`)

```ts
export type DetectedSetToken = ExamSet | "AMBIGUOUS" | null;
export type PerBubbleConfidenceMap = Record<
  string, // "1".."60"
  { readonly A: number; readonly B: number; readonly C: number; readonly D: number }
>;

export type ParsedSheetFlag = "QR_UNREADABLE";
export type RejectedSheetFlag = "UNREADABLE_FILE" | "MARKS_NOT_FOUND";

export type WorkerOutboundMessage =
  | {
      readonly type: "engine:loading";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly stage: "opencv" | "zxing" | "layout";
      readonly progressPct: number | null; // 0..100 when Content-Length known, else null
      readonly message: string;
    }
  | {
      readonly type: "engine:ready";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly opencvReady: true;
      readonly zxingReady: true;
      readonly cacheUsed: boolean;
      readonly loadMs: number;
    }
  | {
      readonly type: "engine:error";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly requestId: string;
      readonly code: "WASM_LOAD_FAILED" | "LAYOUT_INVALID" | "WORKER_INIT_FAILED";
      readonly message: string;
      readonly retryable: boolean;
    }
  | {
      readonly type: "scan:result";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly outcome: "parsed";
      readonly answers: string[]; // Length exactly 60: "A"|"B"|"C"|"D"|""|sorted multi e.g. "AC"
      readonly perBubbleConfidence: PerBubbleConfidenceMap; // Keys "1".."60", finite 0..1
      readonly lowConfidenceItems: number[]; // 1-based item numbers 1..60
      readonly detectedSet: DetectedSetToken; // null=blank (single-key auto-assign); "AMBIGUOUS"=unclear/double
      readonly rawQrValue: string | null; // Trimmed non-empty string if decoded, else null
      readonly qrDecodeStage: 1 | 2 | 3 | null;
      readonly sheetFlags: ParsedSheetFlag[]; // Includes "QR_UNREADABLE" when rawQrValue === null
      readonly exifCapturedAt: string | null; // Valid UTC ISO-8601 string or null
      readonly detectedRotationDeg: 0 | 90 | 180 | 270;
      readonly warpedJpegBuffer: ArrayBuffer; // Transferred; clean JPEG (~150–250 KB, zero baked overlays)
      readonly warpedJpegMimeType: "image/jpeg";
      readonly warpedJpegByteLength: number;
      readonly warpedWidth: number;
      readonly warpedHeight: number;
      readonly durationMs: number;
    }
  | {
      readonly type: "scan:result";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly outcome: "rejected";
      readonly rejectionFlag: RejectedSheetFlag; // "UNREADABLE_FILE" | "MARKS_NOT_FOUND"
      readonly message: string;
      readonly exifCapturedAt: string | null;
      readonly durationMs: number;
    }
  | {
      readonly type: "scan:error";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly code:
        | "UNREADABLE_FILE"
        | "MARKS_NOT_FOUND"
        | "WORKER_ERROR"
        | "HEIC_MAIN_THREAD_REQUIRED";
      readonly message: string;
      readonly rawBuffer?: ArrayBuffer; // Transferred back only on HEIC_MAIN_THREAD_REQUIRED
    };
```

### 3.4 Transferable `ArrayBuffer` Rules

1. **Zero-byte rejection pre-transfer:** If `file.size === 0` or `buffer.byteLength === 0`, `scannerClient` rejects the item immediately as `status: "rejected"`, `flag: "UNREADABLE_FILE"` without transferring an empty buffer.
2. **Ownership transfer list:**
   - Inbound `scan`: pass `[msg.buffer]` (plus `msg.predecodedImage.rgbaBuffer` when present and distinct from `msg.buffer`).
   - Outbound `scan:result` (`outcome: "parsed"`): Worker passes `[msg.warpedJpegBuffer]`.
   - Outbound `scan:error` (`code: "HEIC_MAIN_THREAD_REQUIRED"`): Worker passes `[msg.rawBuffer]` so the main-thread HEIC adapter decodes without re-reading the `File` or duplicating bytes.
3. **Detached-buffer invariant:** Neither sender nor receiver reads a buffer after placing it in its transfer list.
4. **Cross-realm binary checks (`LESSON-007`):** Use `ArrayBuffer.isView(x)` + `DataView` (never `instanceof Uint8Array`).

### 3.5 Crash Recovery, `init` Failure & Resource Hygiene

1. **`worker.onerror` & `worker.onmessageerror`:**
   - Guard against stale callbacks using a monotonic `workerGeneration` counter per slot.
   - Read error details cross-realm (`typeof event?.message === "string"` — never `instanceof Error` / `instanceof TypeError`).
   - Mark **only** the active `jobId` assigned to that Worker slot as `status: "rejected"`, `flag: "WORKER_ERROR"`.
   - Call `worker.terminate()`, clear the slot reference, spawn a fresh Worker instance (lazy-reloading WASM on the next queued job), and continue draining remaining queued items.
   - **Init crash circuit breaker:** If `onerror` fires while initializing (`phase === "initializing"`) with no completed `engine:ready`, resolve the `init` promise with `engine:error` (`code: "WORKER_INIT_FAILED"`, `retryable: true`) and exit loading UI cleanly (never infinite-loop respawn).
2. **`cancel` semantics:** Marks `jobId` canceled in Worker and client; in-flight pipeline exits at safe checkpoints and frees all `cv.Mat` instances inside `finally`. Any late `scan:result` for a canceled `jobId` is discarded without persisting to Supabase.
3. **OpenCV `Mat` cleanup (`AC-8`):** Every scan wraps allocations in a `MatScope` helper that tracks each `cv.Mat` and calls `mat.delete()` in reverse order inside `finally` (guarded per handle with `try/catch` and `typeof mat?.delete === "function"`).
4. **Scoped Object URL cleanup (`SEED-004`):** Any `URL.createObjectURL()` created during decoding/preview is registered in a per-invocation `ObjectUrlScope` and revoked via `URL.revokeObjectURL()` only for that invocation on completion, error, or unmount (never a global `revokeAll()`).
5. **`CacheStorage` guard (`SEED-005`):** Inside the Worker, guard WASM asset caching with `typeof self !== "undefined" && "caches" in self`; on main thread, guard with `typeof window !== "undefined" && "caches" in window`. Wrap `caches.open()`/`match()`/`put()` in `try/catch` and degrade silently to direct network fetch on HTTP LAN origins.
6. **HEIC routing (`AC-3`):** Magic-byte detection inspects header bytes:
   - JPEG: `FF D8 FF`
   - PNG: `89 50 4E 47 0D 0A 1A 0A`
   - WebP: `RIFF` (0–3) + `WEBP` (8–11)
   - HEIC/HEIF: `ftyp` (4–7) + brand in `Set(["heic","heix","hevc","hevx","heim","heis","hevm","hevs","mif1","msf1"])`
   - Unrecognized / truncated → `UNREADABLE_FILE`.
   - HEIC/HEIF routes to the HEIC decoder adapter before OpenCV regardless of file extension or `file.type`. If the approved package is DOM-bound, the Worker emits `scan:error` (`HEIC_MAIN_THREAD_REQUIRED`, transferring `rawBuffer` back); `scannerClient` decodes on main thread (max 1 concurrent decode) and re-submits with `predecodedImage`.

### 3.6 `scannerClient` Public Interface (`src/services/scannerClient.ts`)

```ts
export type EngineState =
  | { readonly status: "idle" }
  | { readonly status: "loading"; readonly stage: "opencv" | "zxing" | "layout"; readonly progressPct: number | null; readonly message: string }
  | { readonly status: "ready"; readonly cacheUsed: boolean; readonly loadMs: number }
  | { readonly status: "error"; readonly code: "WASM_LOAD_FAILED" | "LAYOUT_INVALID" | "WORKER_INIT_FAILED"; readonly message: string; readonly retryable: boolean };

export interface ScanJobInput {
  readonly jobId: string;
  readonly file: File;
  readonly examItemCount: number;
}

export type ScanJobResult =
  | Extract<WorkerOutboundMessage, { readonly type: "scan:result" }>
  | {
      readonly type: "scan:result";
      readonly protocolVersion: typeof OMR_PROTOCOL_VERSION;
      readonly jobId: string;
      readonly outcome: "rejected";
      readonly rejectionFlag: "UNREADABLE_FILE" | "WORKER_ERROR" | "MARKS_NOT_FOUND";
      readonly message: string;
      readonly exifCapturedAt: string | null;
      readonly durationMs: number;
    };

export interface ScannerClient {
  getEngineState(): EngineState;
  subscribeEngineState(listener: (state: EngineState) => void): () => void;
  ensureReady(): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  scanFile(input: ScanJobInput): Promise<ScanJobResult>;
  cancelJob(jobId: string): void;
  dispose(): void;
}
```

Injectable factory: `createScannerClient(deps?: { workerFactory?: () => Worker; concurrency?: number; layout?: Zg60Layout; heicMainThreadDecoder?: MainThreadHeicDecoder }): ScannerClient` — keeps RED-1..RED-4 unit tests deterministic under `jsdom` with zero real WASM required!

---

## 4. `layouts/zg60.json` Schema & Typed Adapters

### 4.1 `layouts/zg60.json` Contract (`src/domain/zg60Layout.ts`)

```ts
export interface Point2D {
  readonly x: number; // Normalized [0..1]
  readonly y: number; // Normalized [0..1]
}

export interface NormalizedRect {
  readonly x: number;      // Left [0..1]
  readonly y: number;      // Top [0..1]
  readonly width: number;  // > 0, x + width <= 1
  readonly height: number; // > 0, y + height <= 1
}

export interface CornerMarkSpec extends NormalizedRect {}

export interface BubbleSpec {
  readonly cx: number; // Center X [0..1]
  readonly cy: number; // Center Y [0..1]
  readonly rx: number; // Horizontal radius > 0
  readonly ry: number; // Vertical radius > 0
}

export interface BlockBubbleSpec {
  readonly cx: number; // Block-local normalized X [0..1]
  readonly cy: number; // Block-local normalized Y [0..1]
  readonly r: number;  // Block-local normalized sampling radius > 0
}

export interface Zg60QuestionSpec {
  readonly itemNumber: number; // 1..60, unique across all 12 blocks
  readonly bubbles: Readonly<Record<AnswerChoice, BlockBubbleSpec>>;
}

export interface Zg60BlockSpec {
  readonly blockId: string; // e.g. "c0-b0" .. "c2-b3"
  readonly column: 0 | 1 | 2;
  readonly row: 0 | 1 | 2 | 3;
  readonly questionStart: number; // 1,6,11,...,56
  readonly questionEnd: number;   // 5,10,15,...,60
  readonly cornerMarks: {
    readonly topLeft: Point2D;     // Page-normalized [0..1]
    readonly topRight: Point2D;
    readonly bottomRight: Point2D;
    readonly bottomLeft: Point2D;
  };
  readonly canonicalSize: {
    readonly widthPx: number;
    readonly heightPx: number;
  };
  readonly questions: readonly Zg60QuestionSpec[]; // Length exactly 5
}

export interface Zg60Thresholds {
  readonly blankFillMaxRatio: number;       // Relative fill <= max -> blank
  readonly shadedFillMinRatio: number;      // Relative fill >= min -> clearly shaded
  readonly multiFillSecondMinRatio: number; // Second bubble >= min -> multi-fill
  readonly lowConfidenceMarginMin: number;  // Top1 - top2 below margin -> LOW_CONFIDENCE
  readonly minMarkContrast: number;         // Min darkest-minus-lightest contrast on sheet
  readonly jpegTargetMinBytes: number;      // 153600 (~150 KB)
  readonly jpegTargetMaxBytes: number;      // 256000 (~250 KB)
  readonly jpegQualitySteps: readonly number[]; // e.g. [0.82, 0.72, 0.62, 0.52, 0.40]
}

export interface Zg60Layout {
  readonly schemaVersion: 1;
  readonly layoutId: "zg60";
  readonly displayName: string;
  readonly calibrated: boolean; // false until P6.1
  readonly calibrationStatus: "placeholder_pending_p4" | "calibrated";
  readonly calibrationNotes: string;
  readonly choices: readonly ["A", "B", "C", "D"];
  readonly sets: readonly ["A", "B", "C", "D"];
  readonly itemCountMax: 60;
  readonly canonicalSize: {
    readonly widthPx: number;  // Placeholder: 1200
    readonly heightPx: number; // Placeholder: 1553 (US Letter aspect)
  };
  readonly pageCornerMarks: {
    readonly topLeft: CornerMarkSpec;
    readonly topRight: CornerMarkSpec;
    readonly bottomRight: CornerMarkSpec;
    readonly bottomLeft: CornerMarkSpec;
  };
  readonly headerRegion: NormalizedRect;
  readonly setBoxes: Readonly<Record<ExamSet, BubbleSpec>>;
  readonly qrRegion: NormalizedRect; // Top-right quadrant
  readonly grid: {
    readonly columns: 3;
    readonly blocksPerColumn: 4;
    readonly questionsPerBlock: 5;
    readonly totalBlocks: 12;
    readonly totalQuestions: 60;
  };
  readonly blocks: readonly Zg60BlockSpec[]; // Length exactly 12 (matches GRID_COLUMNS)
  readonly thresholds: Zg60Thresholds;
}
```

**Mandatory invariants (enforced by `validateZg60Layout()`):**
- `layoutId === "zg60"`, `schemaVersion === 1`, `calibrated === false` + `calibrationStatus === "placeholder_pending_p4"` until P6.1 real-PDF calibration updates it.
- `blocks.length === 12` (3 cols × 4 rows), column-major matching `GRID_COLUMNS` (`src/domain/examViewHelpers.ts:412-431`).
- Every question `1..60` appears **exactly once**; every question defines `A`, `B`, `C`, `D` via `Object.hasOwn()` checks.
- All coordinates finite within `[0..1]`; `width`/`height`/`rx`/`ry`/`r > 0`.
- Zero hardcoded layout coordinate magic numbers inside `src/workers/omrPipeline.ts`.
- Note on JSON import in TypeScript: `tsconfig.app.json` uses `"moduleResolution": "bundler"`, which supports JSON imports; ensure `tsconfig.worker.json` also permits JSON imports and includes `layouts/zg60.json`.

### 4.2 Typed QR-to-Student Matcher Adapter (`src/domain/qrMatcher.ts`)

```ts
export type QrSegmentExtractor = (rawQr: string) => string | null;

export interface QrMatcherConfig {
  readonly id: string;
  readonly description: string;
  readonly extractStudentKey?: QrSegmentExtractor; // Reserved for P1 confirmation in P6.1
}

export const DEFAULT_QR_MATCHER_CONFIG: QrMatcherConfig = Object.freeze({
  id: "exact-trim",
  description:
    "Exact trimmed match against students.qr_value (pending P1 teacher QR sample in P6.1).",
});

export type QrMatchResult =
  | {
      readonly kind: "unreadable";
      readonly rawQr: null;
      readonly extractedKey: null;
      readonly student: null;
      readonly flag: "QR_UNREADABLE";
    }
  | {
      readonly kind: "no_match";
      readonly rawQr: string;
      readonly extractedKey: string | null;
      readonly student: null;
      readonly flag: "QR_NO_MATCH";
    }
  | {
      readonly kind: "matched";
      readonly rawQr: string;
      readonly extractedKey: string;
      readonly student: StudentRow;
      readonly flag: null;
    };
```

- Builds a prototype-safe `ReadonlyMap<string, StudentRow>` keyed by `student.qr_value.trim()`.
- Default (`extractStudentKey` undefined): `extractedKey = rawQr.trim()`.
- If `rawQr === null` or `rawQr.trim().length === 0` → `kind: "unreadable"`, `flag: "QR_UNREADABLE"`.
- If `extractStudentKey` returns `null`/blank or lookup misses in `Map` → `kind: "no_match"`, `flag: "QR_NO_MATCH"`, preserving `rawQr` for UI queue display (never stored in a nonexistent DB column).
- Zero hardcoded ZipGrade prefixes, delimiters, or segment indices (`LESSON-009`).

### 4.3 Rejected-Sheet Persistence & AC-24 Alignment Note

- **Locked Default — Option A (Persist `status: "rejected"`, Zero Storage Upload):**
  - `UNREADABLE_FILE`, `WORKER_ERROR`, and `MARKS_NOT_FOUND` **never** upload anything to `warped-sheets` (`warped_image_path: null`).
  - Persist a valid `public.submissions` row matching `P1.1` DDL (`submissions_status_valid`, `submissions_answers_len_60`, `submissions_warped_image_path_not_blank`), `validateSubmissionInput()`, `scoreSubmission()`, `docs/workflow.md` §2/§3/§4C, and Phase 3 `Rejected` KPIs on `/exams` and `/exams/:id`:
    ```json
    {
      "id": "<uuid>",
      "exam_id": "<exam_id>",
      "student_id": null,
      "set": null,
      "answers": ["", "", "... (60 empty strings) ..."],
      "per_bubble_confidence": {},
      "score_raw": 0,
      "score_pct": 0,
      "status": "rejected",
      "flags": ["MARKS_NOT_FOUND"],
      "warped_image_path": null,
      "exif_captured_at": null
    }
    ```
  - Session UI queue additionally holds `fileName` (in memory only — `public.submissions` has no `original_filename` column).
- **Spec Alignment Action for `@task-logger`:** Update AC-24 bullet 4 in the final `tasks/TASK-*.md` from *"or insert a broken `submissions` row"* to *"never uploads an invalid JPEG (`warped_image_path: null`); inserts a valid `status = 'rejected'` row (`answers: Array(60).fill("")`, `score_raw: 0`, `score_pct: 0`, `flags: [reason]`) so live Rejected KPIs and Phase 5 Review Queue `Rejected` filter stay accurate."*
- *(Alternative Option B — documented transparently only if the user explicitly overrides before coding: skip DB insert and keep rejected rows queue-only. Not selected by default because it breaks `docs/workflow.md` §2/§3/§4C, `ExamDetailScreen` Rejected KPI, and Phase 5.2 `Rejected` filter.)*

### 4.4 Pure-TS EXIF Metadata Contract

```ts
export function parseExifMetadata(bytes: ArrayBuffer | ArrayBufferView): ExifMetadata;
```

- Parses EXIF Orientation (`1..8`, default `1`) and `DateTimeOriginal` (+ optional `OffsetTimeOriginal`) without throwing on malformed headers.
- Formats raw EXIF `"YYYY:MM:DD HH:MM:SS"` into a valid UTC ISO-8601 `timestamptz` string (explicit `Z` when no offset tag is present, using `Date.UTC(...)` — never local timezone getters), verified via `isValidUtcTimestamp()` (`src/services/timestamps.ts`). Returns `null` when absent or invalid.

---

## 5. Supabase Persistence Contract (`src/services/submissionsService.ts`)

### 5.1 Service Interface & Error Codes

DI factory mirroring `examsService.ts` / `studentsService.ts`:
`createSubmissionsService(deps?: { readonly client?: TypedSupabaseClient }): SubmissionsService`

```ts
export type SubmissionsServiceErrorCode =
  | DbErrorCode
  | "PAUSED_OR_UNREACHABLE"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFIG_ERROR"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE";

export interface SubmissionsServiceError {
  readonly code: SubmissionsServiceErrorCode;
  readonly sqlState: string | null;
  readonly httpStatus: number | null;
  readonly userMessage: string;
  readonly retryable: boolean;
  readonly constraint: string | null;
  readonly rawError: unknown;
  readonly stage: "preflight" | "read" | "storage_upload" | "db_insert" | "duplicate_update";
  readonly orphanStoragePath: string | null; // Non-null only if upload succeeded, DB insert failed, AND rollback .remove() failed
  readonly issues?: readonly ValidationIssue[];
}

export type SubmissionsServiceResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: SubmissionsServiceError };

export interface DuplicateSyncFailure {
  readonly submissionId: string;
  readonly error: SubmissionsServiceError;
}

export interface PersistScannedSheetOutput {
  readonly submission: SubmissionRow;
  readonly updatedDuplicates: readonly SubmissionRow[];
  readonly duplicateSyncFailures: readonly DuplicateSyncFailure[];
  readonly abortedDuplicateReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
}

export interface SubmissionsService {
  listExamSubmissionsPaginated(
    examId: string,
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly SubmissionRow[]>>;
  listStudentsPaginated(
    pageSize?: number,
  ): Promise<SubmissionsServiceResult<readonly StudentRow[]>>;
  persistScannedSheet(
    input: PersistScannedSheetInput,
  ): Promise<SubmissionsServiceResult<PersistScannedSheetOutput>>;
  applyDuplicateFlags(
    examId: string,
    updates: readonly {
      readonly id: string;
      readonly flags: readonly string[];
      readonly status: SubmissionStatus;
    }[],
  ): Promise<{
    readonly updated: readonly SubmissionRow[];
    readonly failed: readonly DuplicateSyncFailure[];
    readonly abortedReason: "AUTH_REQUIRED" | "PAUSED_OR_UNREACHABLE" | null;
  }>;
}
```

### 5.2 Per-Sheet Persistence Sequence (`persistScannedSheet`)

1. **Generate `submissionId`:** `generateSubmissionId()` (`crypto.randomUUID()`, fallback `crypto.getRandomValues()` RFC 4122 v4). Caller passes `submissionId` so retries preserve idempotency when retrying upload/insert.
2. **If `outcome === "parsed"`:**
   - Run `scoreSubmission()` (`src/domain/scoring.ts`) with `itemCount: exam.item_count`, `answers`, `set: detectedSet`, `answerKeys`, `existingFlags` (containing `"QR_UNREADABLE"` or `"QR_NO_MATCH"`, plus `"DUPLICATE_STUDENT"` pre-included if `studentMatch.kind === "matched"` already appears among non-rejected `existingCandidates` so the new row inserts already flagged in 1 write).
   - Build `storagePath = "${exam.id}/${submissionId}.jpg"`.
   - **Client preflight:** verify `warpedJpeg.size > 0 && warpedJpeg.size <= WARPED_SHEET_MAX_BYTES` (`2_097_152`) and JPEG MIME/magic bytes (`FF D8 FF`).
   - Run `validateSubmissionInput(payload)` **before** Storage upload so invalid payloads never create orphan blobs.
   - **Upload:** `client.storage.from(WARPED_SHEETS_BUCKET).upload(storagePath, warpedJpeg, { contentType: "image/jpeg", upsert: false })`. On failure, classify reading `statusCode` **before** `status` (`BUG-003`) and abort (zero DB insert).
   - **Insert:** `client.from("submissions").insert(validated.value).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`.
     - On failure: run best-effort `client.storage.from(WARPED_SHEETS_BUCKET).remove([storagePath])` inside `try/catch` (errors swallowed; set `orphanStoragePath: storagePath` only if remove fails). Return the **primary** classified DB error unmasked.
   - **Duplicate update on prior rows:** Run `detectDuplicates([...existingCandidates, insertedRow])`. For every `update` in `updates` where `update.id !== insertedRow.id`, run `.update({ flags: [...update.flags], status: update.status }).eq("id", update.id).eq("exam_id", exam.id).select(SUBMISSION_FULL_SELECT_COLUMNS).single()`.
     - Never roll back `insertedRow` if a prior duplicate update fails; return `duplicateSyncFailures[]` so UI shows a non-silent warning + **Retry Duplicate Sync**.
     - Stop updating remaining prior rows on `AUTH_REQUIRED` / `PAUSED_OR_UNREACHABLE`.
3. **If `outcome === "rejected"`:**
   - Zero Storage upload (`warped_image_path: null`).
   - Validate via `validateSubmissionInput()` and insert `status: "rejected"` row (§4.3).
4. **Pagination rule (`LESSON-012`):**
   - `listExamSubmissionsPaginated(examId, pageSize = 500)` and `listStudentsPaginated(pageSize = 500)` use `.select(..., { count: "exact" })`, deterministic ordering (`created_at ASC, id ASC` for submissions; `section ASC, name ASC, id ASC` for students), and `.range(offset, offset + pageSize - 1)`.
   - Stop when `rows.length === 0`, or `(count !== null && loaded.length >= count)`, or `(count === null && rows.length < pageSize)`.
5. **Re-entrancy & Retry Discipline (`BUG-013`, `SEED-007`):**
   - Queue drain appends newly dropped files without overwriting active/queued items (never reset queue to `[]` after awaiting; slice/update by `jobId`).
   - Retry handlers and scan start guard with synchronous `useRef` mutex + monotonic `attemptIdRef` + `isMountedRef` checks after every `await`.
   - When `useAuth().isSessionPaused === true`, pause dispatching new jobs/writes while keeping queue state mounted in memory.

### 5.3 Storage & PostgREST Error Classification Matrix

| Source / Raw Error | `statusCode` / `status` / SQLSTATE | Mapped `code` | Retryable | UI Behavior |
| --- | --- | --- | --- | --- |
| Missing `VITE_SUPABASE_URL` / key | `SupabaseConfigError` | `CONFIG_ERROR` | No | Disable Scan upload controls + inline configuration notice (no mocks). |
| Storage `StorageApiError` / `StorageError` (`statusCode` checked **first**, `BUG-003`) | `statusCode === "401"` (even if outer `status === 400`) or JWT expired | `AUTH_REQUIRED` | No (post-reauth) | Call `useAuth().reportAuthError(rawError)` → `SessionExpiredModal`; keep queue mounted. |
| Storage `StorageApiError` / `StorageError` | `statusCode === "403"` or `400` + RLS/forbidden message | `RLS_DENIED` | No | Inline `role="alert"` permission error on item/banner; **never** call `reportAuthError()`. |
| Storage `StorageApiError` / `StorageError` | `statusCode === "409"` or duplicate object | `UNIQUE_VIOLATION` | No (retry with fresh UUID if needed) | Inline error `"Sheet image already exists in storage."` |
| Storage `StorageApiError` / `StorageError` | `statusCode === "413"` or size exceeded | `PAYLOAD_TOO_LARGE` | No | Inline error `"Warped sheet image exceeds the 2 MB limit."` |
| Storage `StorageApiError` / `StorageError` | `statusCode === "415"` or mime invalid | `UNSUPPORTED_MEDIA_TYPE` | No | Inline error `"Only JPEG warped sheets are accepted."` |
| PostgREST JWT / Auth error (`mergePostgrestError()`) | `status === 401` or `PGRST301..303` | `AUTH_REQUIRED` | No (post-reauth) | Call `useAuth().reportAuthError(rawError)` → `SessionExpiredModal`. |
| PostgREST RLS denial | `status === 403` or `42501` | `RLS_DENIED` | No | Inline `role="alert"` error; **never** call `reportAuthError()`. |
| Postgres unique violation | `23505` (e.g. duplicate `id` retry) | `UNIQUE_VIOLATION` | No | Inline error `"Submission already saved for this scan ID."` |
| Postgres FK violation | `23503` (`fk_submissions_exam` / `fk_submissions_student`) | `FOREIGN_KEY_VIOLATION` | No | Inline error naming deleted exam or student. |
| Postgres CHECK violation | `23514` (`submissions_*` CHECKs) | `CHECK_VIOLATION` | No | Constraint-specific message (`CHECK_CONSTRAINT_MESSAGES`). |
| PostgREST single-row miss | `PGRST116` | `NOT_FOUND` | No | Inline error `"Submission record was not found. Refresh and try again."` |
| Paused DB / network / timeout (Storage or PostgREST) | `502`/`503`/`504`/`520–530`/`540`, `status === 0`, `AbortError`, `TimeoutError`, fetch error | `PAUSED_OR_UNREACHABLE` | Yes | Mount `PausedDbBanner` (`isRetrying = true` during retry, `onRetry` re-runs failed read/write, never dismisses). |
| Secondary query failure (roster, keys, existing submissions) | Any non-auth/non-paused error | Mapped code | Yes | Inline `role="alert"` + Retry button; block scanning until loaded (**never** fall back silently to `EMPTY_*`). |

> **Cross-realm safety note:** Always read `name`/`message`/`statusCode`/`status` via cross-realm helpers (`readErrorNameCrossRealm`, `readOwnStringProp`, `mergePostgrestError`) rather than relying solely on `instanceof Error` / `instanceof TypeError`. Do **not** call `postgresErrors.ts`'s `readStatusCode()` directly on Storage errors because line 115 checks `status` before `statusCode` (`BUG-003`).

---

## 6. Phase 4 Enabled vs Phase 5 Disabled UI Policy (`PHASE_HINTS`)

### 6.1 Enabled Controls in Phase 4 (`useDeviceMode().mode === "desktop"` only)

| Surface | Control / Route | Behavior |
| --- | --- | --- |
| `/exams` Dashboard Quick-Start | Exam selector (`<select>`, defaults to most recent `exams[0].id`) + `"Scan / Upload Sheets"` button | Navigates to `/exams/${selectedExamId}?tab=scan`. *(If `exams.length === 0`, disabled with `PHASE_HINTS.SCAN_NO_EXAMS`.)* |
| `/exams` Dashboard Quick-Start | Drop strip (accepts up to 50 files) | Stores files in a short-lived single-consume in-memory handoff for `selectedExamId` and navigates to `/exams/${selectedExamId}?tab=scan` where the Scan tab consumes them once. *(Disabled if `exams.length === 0` or Supabase unconfigured.)* |
| `/exams/:id` | `"Scan / Upload Sheets"` button + Tab bar (`Overview` \| `Scan & Upload`) | Switches between `/exams/:id` and `/exams/:id?tab=scan`. (`<ExamDetailScreen>` keyed by `examId` in `src/App.tsx`, `BUG-015`.) |
| `/exams/:id?tab=scan` | Drag-and-drop dropzone + multi-file `<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif">` | Caps batch at **50** files (accepts first 50, inline overflow notice for extras, ignores empty drops). On rejection, clears stale error/selection and resets `event.target.value = ""` (`BUG-014`). |
| `/exams/:id?tab=scan` | Live Queue (`Queued → Scanning → OK / Flagged / Rejected`) + WASM loading bar + Retry buttons + `beforeunload` warning | Activates `beforeunload` whenever any item is `Queued`, `Scanning`, or persisting; clears when idle and on unmount. |

### 6.2 Disabled Controls & Exact Hint Strings (`src/domain/examViewHelpers.ts` `PHASE_HINTS`)

| Control / Surface | Disabled Condition | Exact Hint Text |
| --- | --- | --- |
| `Results` tab / overlay drawer (`/exams/:id`) | Always in Phase 4 | `PHASE_HINTS.RESULTS_VIEW`: `"Results & sheet overlays available in Phase 5."` *(new key)* |
| `Review Queue` (`/exams/:id`) & `Open Review Queue` (`/exams`) | Always in Phase 4 | `PHASE_HINTS.REVIEW_QUEUE`: `"Review Queue available in Phase 5."` |
| `Export Results CSV` (`/exams/:id`) | Always in Phase 4 | `PHASE_HINTS.CSV_EXPORT`: `"CSV export available in Phase 5."` |
| `Export Marked PDFs` (`/exams/:id`) | Always in Phase 4 | `PHASE_HINTS.PDF_EXPORT`: `"PDF export available in Phase 5."` |
| `Clear Exam Photos` (`/exams/:id` & `/exams`) | Always in Phase 4 | `PHASE_HINTS.PHOTO_CLEANUP`: `"Photo cleanup available in Phase 5."` |
| Scan tab dropzone / file picker / Quick-Start | `mode !== "desktop"` (`mobile-readonly`) | `PHASE_HINTS.SCAN_DESKTOP_ONLY`: `"Switch to a desktop browser to scan sheets or export PDFs."` *(new key, matches `docs/workflow.md:133`)* |
| Scan tab dropzone / file picker / Quick-Start | Supabase env missing (`CONFIG_ERROR`) | `PHASE_HINTS.SCAN_SUPABASE_UNCONFIGURED`: `"Configure Supabase environment variables to enable sheet scanning and uploads."` *(new key)* |
| Dashboard Quick-Start button & drop strip | `exams.length === 0` | `PHASE_HINTS.SCAN_NO_EXAMS`: `"Create an exam first to scan sheets."` *(new key)* |

*(Note: `PHASE_HINTS.SCAN_UPLOAD` is superseded on enabled desktop routes by live P4 Scan controls; remove unused references only after verifying no Phase 3 test asserts the old hint text, or keep `SCAN_UPLOAD` exported only if referenced.)*

---

## 7. Package Approval & Build Config Gate (No Autonomous `npm install`)

Before `@fullstack-developer` runs any `npm install`, the user must explicitly approve the exact package list and versions:

| Capability | Candidate Package(s) | Worker Compatibility Note |
| --- | --- | --- |
| QR decoding | `zxing-wasm` (single-threaded ESM) | Worker-compatible; load `.wasm` via Vite `?url` asset import or explicit `locateFile` override (never assume `self.location.href` on nested `/exams/:id` routes). |
| Computer vision | Single-threaded Emscripten `opencv.js` wrapper (e.g. `@techstark/opencv-js`) | Choose **non-pthread** build so `SharedArrayBuffer` / COOP / COEP headers are **not** required. Verify Vite 8 / Rolldown bundling inside ES module Worker. |
| HEIC decoding (lazy) | `heic-to` (newer `libheif` 1.18+) or `heic2any` / `libheif-js` | Only invoked when magic bytes detect HEIC/HEIF and native `createImageBitmap()` fails. If the approved package touches DOM `document`/`canvas`, Worker emits `HEIC_MAIN_THREAD_REQUIRED` and `scannerClient` decodes on main thread (§3.3/§3.5). |
| EXIF (`Orientation` + `DateTimeOriginal`) | **Preferred:** zero-dep pure-TS parser (`parseExifMetadata`). Optional fallback: `exifr` or `exifreader`. | Pure-TS keeps bundle lean and avoids an extra dependency; optional package only if iOS HEIC/EXIF edge cases warrant it. |

**Build/TS changes paired with P4 implementation:**
- `vite.config.ts`: add `worker: { format: "es" }` (no COOP/COEP headers unless a pthreaded WASM build is approved).
- `tsconfig.worker.json` (new): targets `["ES2022", "WebWorker"]` for `src/workers/**` so `WebWorker` globals never collide with `DOM` in `tsconfig.app.json`; wire into `package.json` `"typecheck"` script.
- After any approved `npm install`: run `npm ls` and `npm audit` (`LESSON-001`).
