-- 0036 – owner 17-12-2026. Additive only.
-- Hard-copy lab report handover: the lab delivers paper reports (partly or in bulk); each report's kit barcode is
-- scanned → marked "hard copy received" in a delivery batch, so staff see who is still pending and which camp
-- location / agency pile each report belongs to.
CREATE TABLE IF NOT EXISTS lab_report_batches (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients(id),
  name text NOT NULL,
  status text DEFAULT 'OPEN' NOT NULL,
  note text,
  created_by_id text NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL,
  closed_at timestamp
);
CREATE INDEX IF NOT EXISTS lab_report_batches_client_idx ON lab_report_batches (client_id, created_at);
CREATE TABLE IF NOT EXISTS lab_report_receipts (
  id text PRIMARY KEY,
  batch_id text NOT NULL REFERENCES lab_report_batches(id),
  client_id text NOT NULL REFERENCES clients(id),
  camp_id text NOT NULL REFERENCES camps(id),
  employee_id text NOT NULL REFERENCES employees(id),
  kit_barcode text NOT NULL,
  scanned_by_id text NOT NULL,
  scanned_by_name text NOT NULL,
  scanned_at timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_report_receipts_employee_uq ON lab_report_receipts (employee_id);
CREATE INDEX IF NOT EXISTS lab_report_receipts_batch_idx ON lab_report_receipts (batch_id);
CREATE INDEX IF NOT EXISTS lab_report_receipts_client_idx ON lab_report_receipts (client_id, camp_id);
