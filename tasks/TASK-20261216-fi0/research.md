<Research — P1.2 Login Screen, Session Lifecycle & Paused-DB Recovery>
## Open Questions
- **Single-teacher account creation & self-service flows (signup/OAuth/password reset)** → Resolved from context: `PROJECT_OVERVIEW.md` §2 & PM Constraint #4 (single seeded Email/Password teacher account provisioned via Supabase Dashboard/Admin API per `MEMORY.md` SEED-009; no signup, OAuth, or password-reset flow in v1).
- **Routing mechanism without adding unapproved packages** → Resolved from context: PM Constraint #3 & `AGENTS.md` (use lightweight History API routing with `pushState`/`replaceState` + `popstate`, zero new npm packages).
- **Intentional sign-out vs. expired JWT modal behavior** → Resolved from context: PM Constraint #2 & `docs/workflow.md` §5 (explicit sign-out sets an intentional flag prior to `signOut()` and redirects cleanly to `/login` without triggering the inline re-login modal; unexpected `SIGNED_OUT` / failed refresh / `401` mid-session pauses actions and opens the inline re-login modal without unmounting workspace state).
- **Mobile vs. desktop mode detection** → Resolved from context: `PROJECT_OVERVIEW.md` §8 & `AGENTS.md` (use capability/pointer/platform check `!isMobileDevice`, never viewport width alone).
- **Paused Supabase Free 7-day inactivity UX** → Resolved from context: `docs/implementation-plan.md` §P1.2 & `docs/workflow.md` §5 (detect `503`/unreachable responses and display `"Database is sleeping (free tier). Unpause in Supabase Dashboard and retry."` with a retry control).
- **Default authenticated landing route (`/` vs `/exams`)** → Pending Reconciliation: resolve by `@task-logger` against `@codebase-explorer` `context.md` (`src/` app entry/routes).
- **Exact paths/signatures for Supabase client, `AppShell` rail, `isMobileDevice` helper, `postgresErrors.ts`, CSS theme tokens, and Vitest test utilities** → Pending Reconciliation: resolve by `@task-logger` against `@codebase-explorer` `context.md`.

## Safety & Memory Lessons Applied
- `MEMORY.md` **SEED-001 / SEED-002 / SEED-003**: Keep `.tsx` exports restricted to components/types; declare React hooks unconditionally before early returns; hoist constant empty fallback collections.
- `MEMORY.md` **SEED-006**: Guard async login/retry/session handlers with a monotonic attempt guard (`attemptIdRef`); suppress workspace keyboard shortcuts while the inline re-login modal is open; use `overflow-x: clip` rather than `overflow-x: hidden` + `overscroll-behavior: none`.
- `MEMORY.md` **SEED-008**: Validate post-login `redirectTo` paths (`startsWith("/") && !startsWith("//") && !startsWith("/\\")`) and use prototype-safe `Map` / `Object.hasOwn()` lookups for error/route maps.
- `MEMORY.md` **SEED-009**: Never script direct `INSERT INTO auth.users`; rely on Dashboard/Admin API provisioning.
- `MEMORY.md` **SEED-012**: Keep all paths repo-relative and fixtures PII-free (`teacher@example.test`) in tracked docs, specs, and tests.
- `MEMORY.md` **BUG-002**: Do not port prototype `.app-stage` centering frames into production shells; use explicit `z-index` layers above `backdrop-filter` glass cards so rail tooltips, banners, and modals are never occluded.
- `MEMORY.md` **BUG-003**: If extending shared Supabase error inspection (`postgresErrors.ts`), check `statusCode` before `status` for `StorageApiError`.
</Research — P1.2 Login Screen, Session Lifecycle & Paused-DB Recovery>
