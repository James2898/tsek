# Research — Desktop Web Worker OMR Engine & Batch Upload (P4.1 + P4.2 + P4.3)

## Open Questions

### Blocking
- None.

### Pending Reconciliation (for `@task-logger` to resolve against `context.md`)
- **Pending Reconciliation** — Exact `submissions` table column names, `status` CHECK values (specifically OK status literal and whether `status = 'rejected'` is allowed by DB CHECK or queue-only), and `UNIQUE` constraints (especially whether `UNIQUE(exam_id, student_id)` exists or permits flagged duplicate rows). (suggested resolution source: `supabase/migrations/`, `src/services/database.types.ts`, `src/services/schemaValidators.ts`)
- **Pending Reconciliation** — Exact allowed flag code strings in `submissions.flags` (for duplicate student, unknown/unmatched QR, blank answer, multi-mark, missing/ambiguous Set A–D, alongside prompt-specified `UNREADABLE_FILE`, `WORKER_ERROR`, `MARKS_NOT_FOUND`, `LOW_CONFIDENCE`, `QR_UNREADABLE`). (suggested resolution source: `src/services/schemaValidators.ts`, `supabase/migrations/`)
- **Pending Reconciliation** — Exact `submissions.answers[]` element shape and choices-per-item count (`A–D` vs `A–E`) expected by existing scoring/validation helpers. (suggested resolution source: `src/services/database.types.ts`, `src/services/schemaValidators.ts`, `src/domain/`)
- **Pending Reconciliation** — Exact existing scoring helper and service API signatures for exams, answer keys, students, and submissions (and whether scan-time scoring computes totals immediately when an answer key exists for the detected Set). (suggested resolution source: `src/services/`, `src/domain/`)
- **Pending Reconciliation** — Exact `warped-sheets` Storage bucket MIME/file-size limits and RLS policy constraints, plus UUID generation helper convention for `<submission_id>`. (suggested resolution source: `supabase/migrations/`, `src/services/`)
- **Pending Reconciliation** — Exact `useDeviceMode()`, `useAuth()`, `PausedDbBanner`, and route/tab parameter handling in `App.tsx`, `/exams` dashboard, and `/exams/:id` detail screen (including current disabled Phase 4/5 trigger labels and hints). (suggested resolution source: `src/App.tsx`, `src/components/`, `src/hooks/`)
- **Pending Reconciliation** — Exact approved npm package list & Worker-compatibility note for HEIC decoding (some JS HEIC decoders require main-thread DOM/Canvas vs Worker `OffscreenCanvas`) and pure-TS EXIF parser choice — **requires explicit user approval before `@fullstack-developer` runs `npm install`**. (suggested resolution source: `package.json`, user confirmation gate)
