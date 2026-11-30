BEGIN;
DELETE FROM services WHERE code = 'SRV_ZINC' AND NOT EXISTS (SELECT 1 FROM diagnostic_records d WHERE d.service_code = 'SRV_ZINC');
DELETE FROM lab_parameter_aliases WHERE id = 'alias_std_zinc';
COMMIT;
