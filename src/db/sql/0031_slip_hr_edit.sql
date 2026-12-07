-- 0031 – owner 07-12-2026. Additive only.
-- 1. Reception check-in slip: which parts print, paper width, auto-print (per client; empty = defaults).
ALTER TABLE clients ADD COLUMN IF NOT EXISTS slip_settings jsonb DEFAULT '{}'::jsonb NOT NULL;
-- 2. Client HR may edit employee details directly (Super Admin switch per client). When off, HR sends a request.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS hr_can_edit_employees boolean DEFAULT false NOT NULL;
CREATE TABLE IF NOT EXISTS employee_detail_requests (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients(id),
  camp_id text NOT NULL REFERENCES camps(id),
  employee_id text NOT NULL REFERENCES employees(id),
  changes jsonb NOT NULL,
  note text,
  status text DEFAULT 'OPEN' NOT NULL,
  requested_by_id text NOT NULL,
  requested_by_name text NOT NULL,
  decided_by_name text,
  decision_note text,
  decided_at timestamp,
  created_at timestamp DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS employee_detail_requests_status_idx ON employee_detail_requests (status, client_id);
