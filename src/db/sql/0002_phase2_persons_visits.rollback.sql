-- Rollback for 0002_phase2_persons_visits.sql
-- Roll back the APPLICATION CODE first, then run this. Review each step.
--
-- IMPORTANT: if Phase 2 has been used, a person may now have several visits in the same
-- client with the same Emp Code across camps. Step 3 (restoring the old per-client unique
-- index) will FAIL in that case. That is intended: it protects the data. Keep the
-- Phase 2 schema rather than deleting visits.

-- 1. Restore duplicate checklist rows that were archived (only if needed)
-- INSERT INTO station_checklist (id, employee_id, camp_id, station, status, arrival_status, is_locked, arrived_at, completed_at, completed_by)
-- SELECT id, employee_id, camp_id, station::station_type, status, arrival_status::station_arrival_status, is_locked, arrived_at, completed_at, completed_by
-- FROM station_checklist_archive WHERE archive_reason LIKE '%migration 0002%';
DROP INDEX IF EXISTS "station_checklist_visit_station_unique";
DROP INDEX IF EXISTS "phlebotomy_handovers_camp_batch_unique";

-- 2. Visit uniqueness
DROP INDEX IF EXISTS "employees_person_camp_unique";
DROP INDEX IF EXISTS "employees_camp_emp_code_unique";

-- 3. Restore old rules (fails safely if returning employees exist, see note above)
CREATE UNIQUE INDEX IF NOT EXISTS "client_emp_idx" ON "employees" ("client_id", "emp_code");
ALTER TABLE "employees" ADD CONSTRAINT "employees_uhid_unique" UNIQUE ("uhid");

-- 4. Phase 2 columns/tables can stay in place harmlessly (old code ignores them).
--    Remove them only if required, after exporting:
-- ALTER TABLE "employees" DROP COLUMN IF EXISTS "person_id", DROP COLUMN IF EXISTS "client_employee_id", ...;
-- DROP TABLE IF EXISTS "client_employees"; DROP TABLE IF EXISTS "persons";
-- Keep station_checklist_archive.
