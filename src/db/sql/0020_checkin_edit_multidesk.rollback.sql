BEGIN;
ALTER TABLE users DROP COLUMN IF EXISTS extra_stations;
ALTER TABLE employees DROP COLUMN IF EXISTS details_edited_by_name;
ALTER TABLE employees DROP COLUMN IF EXISTS details_edited_at;
ALTER TABLE employees DROP COLUMN IF EXISTS checked_in_by_name;
ALTER TABLE employees DROP COLUMN IF EXISTS checked_in_by_id;
COMMIT;
