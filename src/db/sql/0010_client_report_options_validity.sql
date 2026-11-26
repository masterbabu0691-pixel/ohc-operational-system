-- 0010_client_report_options_validity.sql
-- Client demands (26-11-2026). Additive and re-runnable.
--  * Per client: hide the client's company name / the agency name on summary + health card.
--  * Certificate validity: client default (months) + optional per-employee period.
--  * Signed reports keep their examination date, validity and "valid till" (fixed at sign-off).
BEGIN;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS hide_client_name_on_reports boolean DEFAULT false NOT NULL;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS hide_agency_name_on_reports boolean DEFAULT false NOT NULL;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS default_validity_months integer DEFAULT 12 NOT NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS validity_months integer;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS examination_date date;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS validity_months integer;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS valid_till date;
COMMIT;
