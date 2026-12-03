-- Rollback of 0027 (only if nothing depends on it yet).
BEGIN;
DROP TABLE IF EXISTS converter_projects;
DROP INDEX IF EXISTS employees_camp_shift_idx;
ALTER TABLE users DROP COLUMN IF EXISTS extra_permissions;
ALTER TABLE employees DROP COLUMN IF EXISTS employee_type;
ALTER TABLE employees DROP COLUMN IF EXISTS duty_shift;
ALTER TABLE clients DROP COLUMN IF EXISTS shift_monitoring;
UPDATE services SET sub_category = 'Blood Test' WHERE code = 'SRV_ZINC';
COMMIT;
