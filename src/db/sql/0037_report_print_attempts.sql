-- 0037 – owner 18-12-2026. Additive only.
-- Print Centre: every report set downloaded (ZIP for the printing vendor) or that could not be built is remembered,
-- so staff see "Downloaded" (waiting for the vendor) and "Failed" (retry) tabs; after the vendor confirms, the
-- downloaded people are marked printed with one click (report_prints).
CREATE TABLE IF NOT EXISTS report_print_attempts (
  id text PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  camp_id text NOT NULL REFERENCES camps(id),
  status text NOT NULL,
  parts jsonb DEFAULT '[]'::jsonb NOT NULL,
  format text,
  reason text,
  by_id text NOT NULL,
  by_name text NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS report_print_attempts_camp_idx ON report_print_attempts (camp_id, employee_id, created_at);
