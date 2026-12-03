-- 0027 (owner decisions 03-12-2026): Excel converter v2, duty shifts, permissions given by the Super Admin.
--  * Duty shift per visit (1st / 2nd / 3rd / General – list editable in Lists & Content). A client can switch on
--    "shift-wise monitoring": reception then picks the shift at check-in and the shift view shows who is not
--    attended, in progress, done or absconded per shift.
--  * Employee type (Permanent / Contract / Trainee … – list editable) per visit, from the converter.
--  * extra_permissions: things the Super Admin allows a user on top of their role
--    ("converter" = may use the Excel converter, "shift_view" = may see the shift monitoring view).
--  * converter_projects: unfinished conversions (settings + results, employee data) – only for people with the
--    converter permission; deleted 30 days after import (or by hand).
--  * Zinc (Serum) becomes a "Special Test" (phlebotomy is told a special container is needed).
-- Additive and safe to re-run.
BEGIN;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS shift_monitoring boolean NOT NULL DEFAULT false;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS duty_shift text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS employee_type text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS extra_permissions jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS employees_camp_shift_idx ON employees (camp_id, duty_shift);

CREATE TABLE IF NOT EXISTS converter_projects (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients(id),
  camp_id text REFERENCES camps(id),
  name text NOT NULL,
  status text NOT NULL DEFAULT 'DRAFT',      -- DRAFT | IMPORTED
  state jsonb NOT NULL DEFAULT '{}'::jsonb,  -- sheets, choices, decisions, result summary
  created_by text,
  created_by_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  imported_at timestamp,
  delete_after timestamp
);
CREATE INDEX IF NOT EXISTS converter_projects_client_idx ON converter_projects (client_id, updated_at);

UPDATE services SET sub_category = 'Special Test' WHERE code = 'SRV_ZINC' AND sub_category <> 'Special Test';
COMMIT;
