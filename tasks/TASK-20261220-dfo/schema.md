# Technical Schema — Student Roster Screen & CSV Import Modal (P2.2)

## Endpoint Contract Table

| UI Action | Method | Path | Status | Gap Strategy |
| --- | --- | --- | --- | --- |
| Load global student roster (`/students` initial load & Retry / refresh) | GET | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at&order=section.asc,name.asc` | EXISTS | N/A |
| Create single student (inline `+ Add Student` form) | POST | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at` | EXISTS | N/A |
| Update existing student by `entry.studentId` (`CsvImportModal` `toUpdate` batch entries) | PATCH | `/rest/v1/students?id=eq.<studentId>&select=id,name,section,qr_value,created_at,updated_at` | EXISTS | N/A |
| Insert new student (`CsvImportModal` `toInsert` batch entries) | POST | `/rest/v1/students?select=id,name,section,qr_value,created_at,updated_at` | EXISTS | N/A |

> **Prohibited Operation (Out of Scope / Non-Destructive Invariant):** `DELETE /rest/v1/students` is **NEVER** called in P2.2. Even though `students_authenticated_delete` exists for admin/test cleanup (`submissions.student_id` enforces `ON DELETE RESTRICT` → `23503`), `src/services/studentsService.ts` exposes no delete method and never invokes `.delete()`.

## Database Backing & Test Stability Signals

- **Active Migration:** `supabase/migrations/20261215234141_p1_1_core_schema_rls_storage.sql` (zero new migrations required for P2.2).
- **Table & Index:** `public.students` with `idx_students_section_name (section, name)`, `BEFORE UPDATE` trigger `trg_students_set_updated_at` (`public.set_updated_at()`), `uq_students_qr_value UNIQUE (qr_value)`, and `students_name_not_blank`, `students_section_not_blank`, `students_qr_value_not_blank` `CHECK` constraints.
- **RLS:** Enabled; `REVOKE ALL ON TABLE public.students FROM anon`; `GRANT SELECT, INSERT, UPDATE, DELETE TO authenticated`; `students_authenticated_*` policies `TO authenticated`.
- **Existing Tests:**
  - `src/services/postgresErrors.test.ts` (unit coverage for `23505`, `23503`, `23514`, `42501`, `PGRST301..303`, HTTP `401`/`403`, prototype keys).
  - `src/services/supabaseRls.integration.test.ts` (live-env gated anon denial + authenticated `23505` / `23514` checks).
  - `src/services/supabaseStudentRestrict.integration.test.ts` (live-env gated `23503` `ON DELETE RESTRICT` check).

## Summary

- Total endpoints: 4
- EXISTS: 4
- MISSING: 0
- All-MISSING escalation: No
