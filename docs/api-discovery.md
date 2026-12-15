# Tsek Grade — API & Integration Discovery

> **Phase 0 Baseline (P0.1)** — Source of truth for active backend endpoints, client service boundaries, and local WASM worker interfaces.
> Updated at the start of each Tier 2 phase before `@integration-contract` generates endpoint contracts.

---

## 1. Current Status (Phase 0)

- **Active Backend Endpoints:** None (`0` active).
- **Supabase Client / Auth / Storage:** Not installed or configured yet (deferred to Phase 1).
- **Client API Layer Reservation:** `src/services/` is reserved as the client API and worker service boundary (matching `.ai-toolbox/profile.yml` `api.client_layer`). No service modules exist in P0.1.
- **UI Scope in P0.1:** Renders only the minimal bootstrap readiness shell (`src/App.tsx` + `src/lib/appReady.ts`) with zero API-dependent actions.

---

## 2. Planned Phase 1–4 Integration Boundaries

Derived from [PROJECT_OVERVIEW.md](../PROJECT_OVERVIEW.md) §6–§7 and [docs/implementation-plan.md](./implementation-plan.md):

| Boundary | Planned Phase | Target Layer / Technology | Status | Notes |
|---|---|---|---|---|
| **Supabase Auth** (Email/Password single teacher session, JWT refresh, paused-DB detection) | Phase 1 (`P1.2`) | `src/services/` + `@supabase/supabase-js` | `PENDING` | No public signup in v1; single seeded teacher account. |
| **Supabase Postgres + RLS** (`students`, `exams`, `answer_keys`, `submissions`) | Phase 1–3 (`P1.1`, `P2.2`, `P3.2`) | `src/services/` + Postgres RLS / `CHECK` / `FK` | `PENDING` | Anon role receives 0 rows / 401/403; explicit handling for `23505`, `23503`, `23514`. |
| **Supabase Storage (`warped-sheets`)** (private bucket, compressed ~150–250 KB clean warped JPEGs, 30-day TTL purge) | Phase 1, 4, 5 (`P1.1`, `P4.3`, `P5.3`) | `src/services/` + Supabase Storage signed URLs | `PENDING` | Private bucket protected by RLS; clean warped images only (never baked marks). |
| **Client-Side Web Worker OMR Engine** (`opencv.js` WASM, `zxing-wasm`, JS HEIC decoder, `layouts/zg60.json`) | Phase 4 (`P4.1`, `P4.2`) | `src/workers/omr.worker.ts` + `src/services/scannerClient.ts` | `PENDING` | Desktop browsers only (`!isMobileDevice`); per-sheet processing with `cv.Mat.delete()` cleanup. |
| **Client-Side Web Worker PDF Compiler** (`pdf-lib` on-demand marked sheet compilation) | Phase 5 (`P5.3`) | `src/workers/pdf.worker.ts` + `src/services/` | `PENDING` | Desktop browsers only; disabled with tooltip after manual Clear Photos or 30-day TTL. |

---

## 3. Missing-API UI Policy (Gap-Handling Default)

Whenever a UI feature depends on an endpoint, table, bucket, or worker boundary that is `MISSING` or `PENDING`:

1. **Disable the control:** Render the relevant UI trigger/action in an explicit disabled state.
2. **Explain clearly:** Display a concise, user-facing hint explaining why the action is unavailable (never fail silently).
3. **Never silently mock:** Do not fabricate fake backend responses or bypass missing contracts without explicitly documenting the gap in the phase's integration contract.
