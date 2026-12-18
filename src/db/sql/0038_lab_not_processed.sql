-- 0038 – owner 18-12-2026. Additive only.
-- Lab sample collected but a test could not be run (insufficient / haemolysed / rejected …): marked "Not processed"
-- per test (or every lab test) with a reason. Until a lab test has a result OR is marked here, a person whose
-- sample was collected stays in "Reports pending" (no silent blank). Printed blank on the summary.
CREATE TABLE IF NOT EXISTS lab_not_processed (
  id text PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  camp_id text NOT NULL REFERENCES camps(id),
  test_key text NOT NULL,
  test_name text NOT NULL,
  reason text NOT NULL,
  note text,
  by_id text NOT NULL,
  by_name text NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_not_processed_emp_test_uq ON lab_not_processed (employee_id, test_key);
CREATE INDEX IF NOT EXISTS lab_not_processed_camp_idx ON lab_not_processed (camp_id, employee_id);
