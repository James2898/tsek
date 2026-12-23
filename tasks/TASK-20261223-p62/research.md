</Spec — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config>
<Research — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config>
## Open Questions
- **Pending Reconciliation** — Exact file path/convention for the new deployment-config/build-artifact Vitest test file → To be resolved by `@task-logger` from `context.md` (not blocking).
- **Pending Reconciliation** — Exact current contents of `vercel.json` (headers/rewrites/security headers) → To be resolved by `@task-logger` from `context.md` (not blocking).
- **Pending Reconciliation** — Exact `isMobileDevice` predicate and mobile behavior on direct navigation to desktop-only routes (`/exams/new`, `/exams/:id/keys`, `/exams/:id?tab=scan`, `/exams/:id?tab=review`, `/review`) → To be resolved by `@task-logger` from `context.md` (not blocking).
- **Pending Reconciliation** — Exact built chunk filenames under `dist/assets/` (`omr.worker`, `pdf.worker`, `opencv-*.js`, `zxing_reader.wasm`) and exact `package.json` script names → To be resolved by `@task-logger` from `context.md` (not blocking).
- **Pending Reconciliation** — Exact UI labels/selectors for restricted mobile actions and `MarkedSheetDrawer` trigger → To be resolved by `@task-logger` from `context.md` (not blocking).
- **Pending Reconciliation** — Exact `P5.3` row wording in `docs/api-discovery.md` and local `.env.local` presence for Playwright interception → To be resolved by `@task-logger` from `context.md` (not blocking).

## Blocking Questions
- None. All product/scope decisions resolved cleanly via inlined specs, `PROJECT_OVERVIEW.md`, `docs/workflow.md`, `docs/implementation-plan.md` §P6.2, `AGENTS.md`, and `MEMORY.md` (`BUG-001`, `BUG-004`, `BUG-020`, `SEED-009`, `SEED-011`, `SEED-012`, `LESSON-001`, `LESSON-006`, `LESSON-009`, `LESSON-013`, `LESSON-015`, `LESSON-016`, `LESSON-019`, `LESSON-021`).
</Research — P6.2 Mobile Read-Only E2E Check & Free-Tier Deployment Config>
