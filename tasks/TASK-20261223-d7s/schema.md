# Technical Schema — P5.3: CSV Export, On-Demand Marked PDF Builder & 30-Day Storage TTL / Settings

## Endpoint Contract Table

### Backend Boundaries (Supabase Postgres + Storage — Zero New SQL Migrations)

| UI Action | Method / SDK Call | Path / Target | Status | Gap Strategy |
| --- | --- | --- | --- | --- |
| Read exams for Settings / Auto-Purge | `SELECT` (`.range()` paginated) | `public.exams` | EXISTS | N/A |
| Read active photo paths per exam / global | `SELECT` (`.range()` paginated) | `public.submissions` (`warped_image_path IS NOT NULL`) | EXISTS | N/A |
| Read full exam submissions for CSV / PDF | `SELECT` (`.range()` paginated) | `public.submissions` (`exam_id = ?`) | EXISTS | N/A |
| Read answer keys for PDF overlays | `SELECT` | `public.answer_keys` (`exam_id = ?`) | EXISTS | N/A |
| Read student roster for CSV / PDF | `SELECT` (`.range()` paginated) | `public.students` | EXISTS | N/A |
| List warped JPEGs & byte sizes per exam | `storage.list(examId, { limit: 100, offset, sortBy })` | Bucket `warped-sheets` (`SELECT` RLS) | EXISTS | N/A (fallback `"Size unavailable"` if `metadata.size` missing) |
| Download clean warped JPEG for PDF | `storage.download(path)` | Bucket `warped-sheets` (`SELECT` RLS) | EXISTS | N/A (per-sheet `404`/corrupt emits placeholder page) |
| Chunked delete warped JPEGs (Manual / TTL) | `storage.remove(chunk<=100)` | Bucket `warped-sheets` (`DELETE` RLS) | EXISTS | N/A (abort DB steps on real error; `404` idempotent) |
| Clear `warped_image_path` after Storage delete | `UPDATE` (`SET warped_image_path = NULL`) | `public.submissions` (`WHERE exam_id = ? AND warped_image_path IS NOT NULL`) | EXISTS | N/A |
| Stamp `photos_cleared_at` after DB clear | `UPDATE` (`SET photos_cleared_at = nowUtcIso`) | `public.exams` (`WHERE id = ? AND photos_cleared_at IS NULL`) | EXISTS | N/A |

### Client-Side / Worker / UI Boundaries (P5.3 Deliverables)

| UI Action | Layer | Module Path | Status | Gap Strategy |
| --- | --- | --- | --- | --- |
| Route `/settings` & Rail Icon | Router / Shell | `src/lib/router.ts`, `src/lib/navigation.ts`, `src/components/AppShell.tsx` | EXISTS | N/A (`App.tsx` renders placeholder card until `SettingsScreen` mounts) |
| Shared Zero-DOM Bubble Overlay Geometry | Domain | `src/domain/markedSheetOverlay.ts` | EXISTS | N/A (extract hardcoded visual style constants from `MarkedSheetView.tsx`) |
| Export Results CSV (RFC 4180 UTF-8-BOM) | Domain | `src/domain/csvExport.ts` | MISSING | New pure module in P5.3; currently disabled via `PHASE_HINTS.CSV_EXPORT` |
| WinAnsi Header Sanitizer & PDF Helpers | Domain | `src/domain/pdfExportHelpers.ts` | MISSING | New pure zero-DOM module in P5.3 |
| On-Demand Marked PDF Web Worker | Web Worker | `src/workers/pdf.worker.ts` | MISSING | New ES module worker in P5.3; gated by explicit user approval of `pdf-lib` |
| PDF Export Client (StrictMode-Safe) | Client Service | `src/services/pdfExportClient.ts` | MISSING | New client wrapper in P5.3; lazy worker spawn on first build |
| Storage Usage Metering & TTL Purge Service | Client Service | `src/services/storageTtlService.ts` | MISSING | New DI service in P5.3 over active P1.1 tables/bucket |
| Settings & Storage Screen (`/settings`) | UI Component | `src/components/SettingsScreen.tsx` | MISSING | New screen replacing `App.tsx` placeholder card |

## Summary

- Total backend boundaries: 10
- Backend EXISTS: 10
- Backend MISSING: 0
- Total client/worker/UI boundaries: 8 (2 EXISTS, 6 MISSING greenfield P5.3 deliverables)
- All-MISSING escalation: No (0% backend missing; zero new SQL migrations required)
- Pre-implementation gate: Explicit user approval required before `npm install pdf-lib` (exact version, bundle size, license, CVE status, rationale, Pros/Cons)
