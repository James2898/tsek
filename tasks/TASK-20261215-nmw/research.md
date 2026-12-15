<Research — P0.1 Repo Bootstrap & TDD Harness>

## Open Questions
- **Pending Reconciliation** — Confirm existing `.gitignore` entries cover `node_modules/`, `dist/`, `coverage/`, `*.tsbuildinfo`, `.env*` (preserving `!.env.example`), `MEMORY.md`, `.ai-toolbox/`, and `.qa/` (suggested resolution source: `.gitignore` via `context.md`).
- **Pending Reconciliation** — Confirm repository root has no conflicting pre-existing `package.json`, `vite.config.*`, `tsconfig.*`, `src/`, `docs/api-discovery.md`, or `CHANGELOG.md` (suggested resolution source: repository root directory listing via `context.md`).
- **Pending Reconciliation** — Confirm `.ai-toolbox/profile.yml` keys (`commands.*`, `docs.api_discovery`, `api.client_layer`) and verify local Node.js / npm runtime versions match the proposed `vite@^6.3.5`, `vitest@^3.1.3`, and `eslint@^9.27.0` ranges (suggested resolution source: `.ai-toolbox/profile.yml` and runtime probe via `context.md`).
- **Blocking** — None on requirements or scope. (Note: `Package Approval Gate` requires user confirmation of the exact npm package list in `spec.md` before `npm install` runs during execution.)

## Memory & Guidelines Applied
- `MEMORY.md` SEED-001 (`react-refresh/only-export-components`): Keep `appReady` in `src/lib/appReady.ts`; export only React components and TypeScript types from `.tsx` files.
- `MEMORY.md` SEED-002 (Rules of Hooks): Enable `eslint-plugin-react-hooks` recommended rules from day one.
- `MEMORY.md` SEED-012 (Public Repo Hygiene): Enforce repo-relative paths across all tracked files, `docs/`, and `tasks/TASK-*.md`.
- `AGENTS.md` (Branching, TDD & Package Safety): Branch `feature/p0-1-bootstrap` off `develop`; never `git push` without approval; confirm package list before `npm install`; capture RED evidence before production implementation.
</Research — P0.1 Repo Bootstrap & TDD Harness>
