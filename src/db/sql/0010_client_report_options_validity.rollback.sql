-- Rollback for 0010.
BEGIN;
ALTER TABLE clients DROP COLUMN IF EXISTS hide_client_name_on_reports;
ALTER TABLE clients DROP COLUMN IF EXISTS hide_agency_name_on_reports;
ALTER TABLE clients DROP COLUMN IF EXISTS default_validity_months;
ALTER TABLE employees DROP COLUMN IF EXISTS validity_months;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS examination_date;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS validity_months;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS valid_till;
COMMIT;
