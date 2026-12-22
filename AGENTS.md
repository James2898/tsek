# Tsek Grade — Agent Guidelines

> Repository-level rules curated for Tsek Grade (`React + Vite + TypeScript + Web Worker WASM + Supabase Free`).
> Source of truth for product scope: [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md).

## Git & PR Workflow
- **Remote push authorization:** Never run `git push` without explicit user permission. Stage and commit locally only until the user verifies and approves pushing.
- **Branch & PR target:** Default feature/fix PR target is `develop`. Releases promote `develop` → `main` via PR on GitHub. Never merge feature branches directly into local `main` or `develop` unless explicitly instructed.
- **Branch before editing:** When `/project-manager` is invoked on a clean, up-to-date `develop`, immediately run `git fetch origin --prune` and `git checkout -b <type>/<slug>` (e.g. `feature/p3-exams-keys-scoring`, `fix/...`) before spawning `@requirements-engineer` or `@task-logger` (commits and `git push` still require explicit user approval). Outside `/project-manager`, request branch approval first.
- **Scope isolation:** Stage only files belonging to the active task. Never run `git checkout -- <file>`, `git restore`, or `git clean` on files you did not modify in the current session.
- **PR creation & merge:** Always assign PRs with `--assignee James2898` and merge using merge commits (`--merge`), never squash (`--squash`).
- **PR descriptions (`gh` CLI):** Prefer `gh api -X PATCH repos/{owner}/{repo}/pulls/<n> -F body=@<file>` over `gh pr edit` (avoids deprecated GraphQL `projectCards` errors). Include a concise Plain Explanation, a Mermaid `Before vs. After` diagram, and per-case unit + live verification evidence tables.
- **Post-PR retro:** Immediately after creating a PR (before merging), offer or run `/retro` so session friction is captured while context is fresh.
- **Worktree hygiene:** Run `git fetch origin --prune` before editing in a worktree, symlink `node_modules` from the primary repo root (`$(git rev-parse --git-common-dir | sed 's/\/\.git$//')/node_modules`), and check `git diff develop...<branch> --name-only` after worktree agents return.

## Public Repository & Privacy Hygiene
- **No machine paths:** Never commit absolute local paths (`/home/...`, `/Users/...`) in any tracked source file, doc, config, or `tasks/TASK-*.md` — always use repository-relative paths.
- **Keep private files untracked:** `MEMORY.md`, `.ai-toolbox/`, `.qa/`, `.env*` (except `.env.example`), and any real student CSVs or sheet photos must stay gitignored and never be committed.
- **Commit author privacy:** Use the GitHub noreply email (`46589755+James2898@users.noreply.github.com`) for commits in this public repository.
- **No real student PII in fixtures:** Use fictional placeholder names and dummy QR strings in all tracked tests, docs, and prototypes.

## SDD + Fail-First TDD Discipline
- **Spec before code:** Every phase item in [docs/implementation-plan.md](docs/implementation-plan.md) runs through `/project-manager` with explicit Acceptance Criteria logged before implementation.
- **Fail-first (RED → GREEN → REFACTOR):** Write failing tests derived strictly from the task spec *before* production code, run the test suite to capture RED evidence, then write the minimal implementation to turn tests GREEN.
- **Never mock away external teacher gates:** Isolating P1 (QR segment mapping), P2 (ZipGrade CSV columns), and P4 (20+ real photos + blank 60-item PDF) behind typed adapters keeps pure logic testable while keeping Phase 6 calibration gates honestly RED until real files arrive.
- **Stage pasted inputs first:** Save large pasted inputs (CSVs, specs, fixtures) to a file before invoking subagents.
- **Post-live-verify commit:** Include `@live-verifier`'s appended `tasks/TASK-*.md` evidence before opening a PR.

## Visual Previews & Device Verification
- **Preview before locking UI changes:** Render interactive HTML mockups or start the Vite dev server bound to `0.0.0.0` (`--host`) and always provide both **Local** (`http://localhost:<port>`) and **Network** (`http://<LAN-IP>:<port>`) URLs for testing on desktop and mobile devices.
- **Fresh Vite instance after subagent edits:** Restart any long-running `npm run dev:host` daemon (or use a fresh isolated port for `@live-verifier`) after subagent edits so stale in-memory transforms are never served.
- **Desktop vs. Mobile gating:** Gate scanning/upload/PDF-building by pointer/platform capability (`!isMobileDevice`), never viewport width alone, so split-screen desktop windows stay functional.

## Engineering Guardrails (Stack-Specific)
- **Database & package approval:** Never install packages or run Supabase SQL migrations/mutations without showing exact lists/SQL and getting explicit user confirmation.
- **Single visual presenter:** Share one pure presentational `MarkedSheetView` component between desktop Results Drawer, desktop Review Queue, and mobile Read-Only view — never duplicate OMR overlay markup.
- **Scoped resource cleanup:** Track Blob/Object URLs per invocation and revoke only that invocation's URLs; explicitly `.delete()` every OpenCV `cv.Mat` in `finally` blocks.
- **Prototype-safe lookups:** Use `Map` or `Object.create(null)` + `Object.hasOwn()` for CSV headers, QR strings, and enum maps (never raw `key in obj` or `obj[untrustedKey]`).
- **Supabase safety:** Mirror all UI locks/guards with Postgres RLS and `CHECK`/`FK` constraints; handle Postgres error codes (`23505`, `23503`, `23514`) explicitly; parse `timestamptz` in UTC.
- **Database type exports:** `src/services/database.types.ts` exports `*Row`, `*Insert`, and `*Update` aliases (`StudentRow`, `ExamRow`, `AnswerKeyRow`, `SubmissionRow` — never bare `Student`/`Exam`); reuse them alongside `src/services/schemaValidators.ts` instead of redefining entity interfaces.
