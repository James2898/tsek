# Technical Schema — Desktop Web Worker OMR Engine & Batch Upload (P4.1 + P4.2 + P4.3)

## Endpoint Contract Table

| UI Action | Method | Path | Status | Gap Strategy |
| --- | --- | --- | --- | --- |
| Load exam metadata & answer keys | GET | `/rest/v1/exams`, `/rest/v1/answer_keys` | EXISTS | N/A |
| Load existing exam submissions (paginated) | GET | `/rest/v1/submissions?exam_id=eq.<id>` (`.range()`) | EXISTS | N/A (new paginated wrapper in `submissionsService.ts`) |
| Load student roster for QR match (paginated) | GET | `/rest/v1/students` (`.range()`) | EXISTS | N/A (new paginated wrapper in `submissionsService.ts`) |
| Upload clean warped JPEG | POST | `/storage/v1/object/warped-sheets/<exam_id>/<submission_id>.jpg` | EXISTS | N/A (`image/jpeg`, `<= 2_097_152` B, `statusCode`-first error map) |
| Rollback orphan warped JPEG | DELETE | `/storage/v1/object/warped-sheets` (`.remove([path])`) | EXISTS | N/A (best-effort cleanup; never masks primary DB error) |
| Insert scanned submission (`ok` / `flagged` / `rejected`) | POST | `/rest/v1/submissions` | EXISTS | N/A (`rejected` uses `warped_image_path: null`, zero Storage upload) |
| Flag prior duplicate submission(s) | PATCH | `/rest/v1/submissions?id=eq.<priorId>&exam_id=eq.<examId>` | EXISTS | N/A (sets `DUPLICATE_STUDENT` + `status: "flagged"`) |
| Client-side OMR Web Worker (`init`/`scan`/`cancel`/`dispose`) | Worker | `src/workers/omr.worker.ts` ↔ `src/services/scannerClient.ts` | MISSING | New client module in P4.1/P4.2 (requires user approval for npm deps) |
| Data-driven `zg60` layout geometry | Static JSON | `layouts/zg60.json` | MISSING | Placeholder JSON (`calibrated: false`) in P4.2; real calibration in P6.1 |
| Phase 5 Results / Review Queue / CSV / PDF / Clear Photos | UI / Worker / Storage | `/exams/:id` tabs, `/review`, `pdf.worker.ts` | MISSING | Disabled UI controls with `PHASE_HINTS` text |

## Summary
- Total endpoints / boundaries: 10 (7 Supabase backend, 2 P4 client-side, 1 deferred P5 UI)
- EXISTS: 7 (100% of backend/Supabase endpoints live from `P1.1`; 0 new SQL migrations)
- MISSING: 3 (2 in-scope P4 client artifacts + 1 deferred P5 UI group)
- All-MISSING escalation: No

Full locked specification: `tasks/pending/contract.md`. Per-endpoint payloads & errors: `tasks/pending/contracts/endpoints.md`.
