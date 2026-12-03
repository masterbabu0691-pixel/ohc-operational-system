BEGIN;
DROP TABLE IF EXISTS camp_staff;
ALTER TABLE users DROP COLUMN IF EXISTS access_until;
DELETE FROM system_settings WHERE key = 'camp_staff_access';
COMMIT;
