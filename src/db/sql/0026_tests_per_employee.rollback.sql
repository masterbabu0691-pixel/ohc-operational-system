-- Rollback 0026: removes per-employee test planning, client details and HR test requests.
-- Assigned tests (assigned_service_ids, existing before 0026) are kept.
BEGIN;
DROP TABLE IF EXISTS test_change_requests;
DROP TABLE IF EXISTS visit_test_changes;
ALTER TABLE employees DROP COLUMN IF EXISTS extra_details, DROP COLUMN IF EXISTS blood_group_mismatch,
  DROP COLUMN IF EXISTS declared_blood_group, DROP COLUMN IF EXISTS date_of_joining, DROP COLUMN IF EXISTS planned_service_ids;
ALTER TABLE clients DROP COLUMN IF EXISTS print_doj;
ALTER TABLE client_packages DROP COLUMN IF EXISTS optional_service_ids;
COMMIT;
