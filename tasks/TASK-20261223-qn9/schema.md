# Technical Schema — P5.1 + P5.2 (Dynamic Marked Sheet Overlay, Results Tab, Inspector Drawer, Review Queue & Duplicate Side-by-Side Resolver)

> Full per-endpoint contracts and reconciled domain/geometry specifications: see `tasks/pending/contract.md` and `tasks/pending/contracts/endpoints.md`.

## Endpoint Contract Table

| UI Action | Method / SDK Call | Path / Table / Bucket | Status | Gap Strategy |
|-----------|-------------------|-----------------------|--------|--------------|
| Load Exams Dashboard | `GET` (`.select()`) | `public.exams`, `public.answer_keys`, `public.submissions`, `public.students` | EXISTS | N/A |
| Load Exam Detail Metadata & Keys | `GET` (`.select().eq()`) | `public.exams`, `public.answer_keys` | EXISTS | N/A |
| Load Exam Submissions (Paginated Full Rows) | `GET` (`.range()`) | `public.submissions` | EXISTS | N/A — add `listExamSubmissionsFullPaginated()` (`LESSON-012`) |
| Load Exam Submissions (Paginated Duplicate Candidates) | `GET` (`.range()`) | `public.submissions` | EXISTS | N/A (existing `listExamSubmissionsPaginated()`) |
| Load Student Roster (Paginated) | `GET` (`.range()`) | `public.students` | EXISTS | N/A (existing `listStudentsPaginated()`; `BUG-011` inline alert + Retry) |
| Retrieve Private Warped Sheet Signed URL | `POST` (`createSignedUrl`) | bucket `warped-sheets` | EXISTS | N/A — add `createWarpedSheetSignedUrl()` + `BUG-003` stage-aware classifier |
| Load Cross-Exam Flagged/Rejected Overview (`/review`) | `GET` (`.in().range()`) | `public.submissions` + `public.exams` | EXISTS | N/A — add `listFlaggedSubmissionsPaginated()`, link to `/exams/:id?tab=review` |
| Bubble Click Override & Live Rescore | `PATCH` (`.update().eq().eq().select().single()`) | `public.submissions` | EXISTS | N/A — add `updateSubmissionReview()`; JPEG immutable |
| Set Picker Override / Assignment | `PATCH` (`.update().eq().eq().select().single()`) | `public.submissions` | EXISTS | N/A — reuses `updateSubmissionReview()` |
| Assign Existing Student + Duplicate Re-Detection | `PATCH` + sequential `PATCH` | `public.submissions` | EXISTS | N/A — fix `BUG-019` trailing `failed[]` in `applyDuplicateFlags()` |
| Inline Quick-Add Student + Assign | `POST` → `PATCH` | `public.students` → `public.submissions` | EXISTS | N/A — reuses `studentsService.createStudent()` (`23505` inline) |
| Duplicate Resolver — Keep This Scan | `DELETE` → `storage.remove` → `PATCH` | `public.submissions` → `warped-sheets` → `public.submissions` | EXISTS | N/A — strict DB-first order + shared-path guard |
| Rejected Submission Dismiss | `DELETE` (`.eq("status","rejected")`) → `storage.remove` | `public.submissions` → `warped-sheets` | EXISTS | N/A — strict DB-first order + null-path skip |
| Retry Failed Orphaned Storage Cleanup | `DELETE` (`storage.remove`) | bucket `warped-sheets` | EXISTS | N/A — add `removeWarpedSheets()` |
| Export Results CSV | N/A (P5.3) | N/A | MISSING | Disabled (`aria-disabled="true"`) + `"Available in Phase 5.3"` |
| Export Marked PDFs | N/A (P5.3 `pdf.worker.ts`) | N/A | MISSING | Disabled (`aria-disabled="true"`) + `"Available in Phase 5.3"` |
| Clear Exam Photos / 30-Day TTL Cleanup | N/A (P5.3) | `warped-sheets` + `public.exams` | MISSING | Disabled (`aria-disabled="true"`) + `"Available in Phase 5.3"` |

## Summary
- Total endpoints: 17
- EXISTS: 14
- MISSING: 3
- All-MISSING escalation: No
