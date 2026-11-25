-- Rollback for 0008. Removes the new columns and the standard rows that were ADDED by 0008
-- (rows whose id starts with alias_std_ / srv_std_). The three corrected tests are NOT reverted
-- (their old parameter lists were placeholders). Only run if no camp uses the new tests.
BEGIN;
DELETE FROM lab_parameter_aliases WHERE id LIKE 'alias_std_%';
DELETE FROM services WHERE id LIKE 'srv_std_%';
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS normal_min_female;
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS normal_max_female;
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS param_group;
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS sort_order;
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS reviewed_by_name;
ALTER TABLE lab_parameter_aliases DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE diagnostic_records DROP COLUMN IF EXISTS extra_service_ids;
ALTER TABLE diagnostic_records DROP COLUMN IF EXISTS abnormal_keys;
COMMIT;
