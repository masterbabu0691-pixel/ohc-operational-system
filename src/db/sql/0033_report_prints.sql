-- 0033 – owner 16-12-2026. Additive only. (0032 is kept for the lab tracker branch, on hold.)
-- Print centre: every time a report set (or single part) is printed / downloaded – who, when, which parts –
-- so staff see who is still "print pending".
CREATE TABLE IF NOT EXISTS report_prints (
  id text PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  camp_id text NOT NULL REFERENCES camps(id),
  parts jsonb DEFAULT '[]'::jsonb NOT NULL,
  printed_by_id text NOT NULL,
  printed_by_name text NOT NULL,
  printed_at timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS report_prints_camp_idx ON report_prints (camp_id, employee_id);
