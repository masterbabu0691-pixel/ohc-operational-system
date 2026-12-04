BEGIN;
DROP TABLE IF EXISTS camp_staff;
ALTER TABLE users DROP COLUMN IF EXISTS access_until;
ALTER TABLE employees DROP COLUMN IF EXISTS online_edits;
DELETE FROM system_settings WHERE key = 'camp_staff_access';
COMMIT;
