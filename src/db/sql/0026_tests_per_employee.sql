-- 0026: Tests per employee + client data from the Excel converter (owner decisions 02-12-2026).
--  * A client's package marks tests as "for everyone" or "selected employees only" (optional_service_ids).
--  * Each visit records what the client PLANNED (planned_service_ids, from the import) next to what is
--    assigned now (assigned_service_ids); camp-day additions are "extras" (billed later), every change is logged.
--  * Client-supplied details: date of joining, declared blood group (lab result wins; a difference is flagged),
--    plant/location, shift and any other column (extra_details).
--  * Client HR may only REQUEST a test change; Vyora approves.
-- Additive and safe to re-run. Existing packages/camps behave exactly as before (no optional tests).
BEGIN;
ALTER TABLE client_packages ADD COLUMN IF NOT EXISTS optional_service_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS print_doj boolean NOT NULL DEFAULT false;

ALTER TABLE employees ADD COLUMN IF NOT EXISTS planned_service_ids jsonb;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_of_joining date;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS declared_blood_group text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS blood_group_mismatch boolean NOT NULL DEFAULT false;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS extra_details jsonb;

-- Every add / remove of a test for one visit: who, why, from where (import, reception, coordinator, doctor,
-- super admin, approved HR request). Extras = added on camp day and not in the client's plan.
CREATE TABLE IF NOT EXISTS visit_test_changes (
  id text PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  camp_id text NOT NULL REFERENCES camps(id),
  service_id text NOT NULL,
  action text NOT NULL,            -- ADD | REMOVE
  source text NOT NULL,            -- IMPORT | RECEPTION | COORDINATOR | DOCTOR | SUPER_ADMIN | HR_REQUEST
  is_extra boolean NOT NULL DEFAULT false,
  reason text,
  by_user_id text,
  by_name text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_test_changes_emp_idx ON visit_test_changes (employee_id);
CREATE INDEX IF NOT EXISTS visit_test_changes_camp_idx ON visit_test_changes (camp_id, is_extra);

-- Client HR asks to add / remove a test for an employee; Coordinator / Super Admin decides.
CREATE TABLE IF NOT EXISTS test_change_requests (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients(id),
  camp_id text NOT NULL REFERENCES camps(id),
  employee_id text NOT NULL REFERENCES employees(id),
  service_id text NOT NULL,
  action text NOT NULL,            -- ADD | REMOVE
  note text,
  status text NOT NULL DEFAULT 'OPEN',   -- OPEN | APPROVED | REJECTED
  requested_by_id text NOT NULL,
  requested_by_name text NOT NULL,
  decided_by_name text,
  decision_note text,
  decided_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS test_change_requests_status_idx ON test_change_requests (status, client_id);
COMMIT;
