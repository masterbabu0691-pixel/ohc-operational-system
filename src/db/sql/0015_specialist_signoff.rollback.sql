-- Rollback for 0015 (the enum value SPECIALIST_DOCTOR cannot be removed from Postgres enums; it stays unused).
BEGIN;
DROP TABLE IF EXISTS specialist_signoffs;
ALTER TABLE camps DROP COLUMN IF EXISTS specialist_assignments;
ALTER TABLE clients DROP COLUMN IF EXISTS specialist_defaults;
ALTER TABLE users DROP COLUMN IF EXISTS specialty;
COMMIT;
