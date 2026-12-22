# Research — Student Roster Screen & CSV Import Modal (P2.2)

## Open Questions

- Duplicate `qr_value` handling (`workflow.md §5` mentions "fix or keep first/last" vs P2.2 strict block) → Resolved by PM handoff: Confirm Import stays strictly disabled when `diff.errors.length > 0` (teacher fixes CSV and re-uploads); "keep first/last" mutation is Out of Scope.
- ZipGrade CSV column preset / auto-remembering (`workflow.md §4A`) → Resolved from `MEMORY.md` (`LESSON-009`) and PM handoff: P2 sample CSV has not arrived; P2.2 uses flexible generic mapping only, with vendor presets deferred to P6.1.
- Desktop vs mobile gating on narrow desktop windows → Resolved from `AGENTS.md` and `docs/workflow.md §5`: gate strictly via `useDeviceMode()` (`mode === 'desktop'` vs `'mobile-readonly'`), never viewport width alone.
- Updating legacy untrimmed DB rows during CSV import → Resolved by PM handoff: execute `toUpdate` by `entry.studentId` (`.update(entry.update).eq("id", entry.studentId)`).
- CSV byte-size cap enforcement boundary → Resolved by PM handoff: enforce client-side against `file.size` before calling `parseRosterCsvBytes`.
- Accessibility / focus containment for `CsvImportModal` → Resolved from `MEMORY.md` (`BUG-006`): `aria-modal="true"`, background `inert`, initial focus inside modal, focus restore on close, and `useModalKeyboardGuard`.
- Paused-DB retry banner race safety → Resolved from `MEMORY.md` (`BUG-005`, `SEED-006`): monotonic `attemptId` checks after `await`, keep recovery banner mounted while retry is in flight.
- Cross-realm Web API error/buffer checks under `jsdom` → Resolved from `MEMORY.md` (`LESSON-007`): avoid `instanceof Uint8Array` / `instanceof Error` narrowing; use `ArrayBuffer.isView()` and un-narrowed catch handling.
- Prototype-safe section/header lookups → Resolved from `MEMORY.md` (`SEED-008`) and `AGENTS.md`: use `Map`/`Set` or `Object.create(null)` + `Object.hasOwn()`.
- Exact existing exports/shapes for `rosterCsv.ts`, `postgresErrors.ts`, student service, `useDeviceMode`, `useModalKeyboardGuard`, `/students` route registration, and CSV byte-size cap constant → Pending Reconciliation by `@task-logger` against `@codebase-explorer`'s `context.md` (non-blocking).
- Blocking user-facing questions → None.
