# Research — P2.1 Pure CSV Parser, Encoding Fallback & Dry-Run Diff Engine

## Open Questions

### Blocking Questions
- None. All product decisions needed to specify P2.1 deterministically are covered by `docs/implementation-plan.md` §P2.1, `PROJECT_OVERVIEW.md` §6 & §9, and `docs/workflow.md` §4A & §5.

### Pending Reconciliation (for `@task-logger` to resolve from `@codebase-explorer`'s Context Bundle)
1. **Pending Reconciliation** — What is the existing TypeScript type definition/shape (and file path) for `Student` / existing roster records, and does `id` use `string` (UUID)? (suggested resolution source: `src/types/` or `src/services/` and `supabase/migrations/` in `context.md`)
2. **Pending Reconciliation** — Is `students.section` `NOT NULL` or nullable in the Supabase Postgres schema? Spec currently defaults to requiring non-empty trimmed `section` (AC-13); relax only if the live migration/type permits `null`/empty `section`. (suggested resolution source: `supabase/migrations/` DDL for `students` table in `context.md`)
3. **Pending Reconciliation** — What are the repository's existing conventions for domain module exports, structured error code literal strings, and Vitest test file placement/imports (e.g., `src/domain/rosterCsv.test.ts` vs `tests/`, `tsconfig` path aliases)? (suggested resolution source: `package.json`, `vitest.config.*`, existing `src/domain/` or `src/services/` modules and `*.test.ts` files in `context.md` "Patterns to Follow")

## Safety & Prior Lessons Checked
- `MEMORY.md` (`SEED-008`): Prototype-safe lookups enforced via `Map` / `Object.create(null)` + `Object.hasOwn()` for headers, alias maps, and `qr_value` indexing (AC-12, RED-13).
- `MEMORY.md` (`SEED-012`): All tracked spec/research paths are strictly repository-relative (zero absolute machine paths).
- `AGENTS.md`: Zero new dependencies, zero real student PII in fixtures, pure domain logic isolated from UI/Supabase, strict fail-first TDD (`RED -> GREEN -> REFACTOR`), and pending teacher gate P2 isolated via flexible column mapping + preset type.
