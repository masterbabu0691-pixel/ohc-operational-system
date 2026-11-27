-- 0015_specialist_signoff.sql (27-11-2026). Additive and re-runnable.
-- Specialist sign-off: new role, specialty on accounts, specialist per test (client default +
-- camp override) and the sign-off records (signed copy of the report file).
-- NOTE: ALTER TYPE ... ADD VALUE must run on its own (outside BEGIN/COMMIT).
ALTER TYPE role ADD VALUE IF NOT EXISTS 'SPECIALIST_DOCTOR';
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS specialty text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS specialist_defaults jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS specialist_assignments jsonb DEFAULT '{}'::jsonb NOT NULL;
CREATE TABLE IF NOT EXISTS specialist_signoffs (
  id text PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  camp_id text NOT NULL REFERENCES camps(id),
  station text NOT NULL,
  specialist_id text NOT NULL,
  specialist_name text NOT NULL,
  specialty text NOT NULL,
  source_file_id text,
  signed_file_id text,
  remark text,
  signed_at timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS specialist_signoffs_visit_station ON specialist_signoffs (employee_id, camp_id, station);
COMMIT;
