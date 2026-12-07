BEGIN;
DROP TABLE IF EXISTS employee_detail_requests;
ALTER TABLE clients DROP COLUMN IF EXISTS hr_can_edit_employees;
ALTER TABLE clients DROP COLUMN IF EXISTS slip_settings;
COMMIT;
