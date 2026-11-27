-- 0017_dynamic_desks.sql (27-11-2026). Re-runnable.
-- Super Admin can add new desks from settings (codes like DESK_DENTAL), so the station columns
-- become plain text instead of the fixed station_type list. Existing values are unchanged.
-- The station_type type itself is kept (unused) so the rollback can convert back.
--
-- Run the ALTER TYPE line FIRST and ON ITS OWN (Postgres does not allow it inside a transaction),
-- then the BEGIN...COMMIT block.

ALTER TYPE role ADD VALUE IF NOT EXISTS 'DESK_STAFF';

BEGIN;
ALTER TABLE services ALTER COLUMN station TYPE text USING station::text;
ALTER TABLE station_checklist ALTER COLUMN station TYPE text USING station::text;
ALTER TABLE diagnostic_records ALTER COLUMN station TYPE text USING station::text;
ALTER TABLE correction_requests ALTER COLUMN station TYPE text USING station::text;
ALTER TABLE users ALTER COLUMN assigned_station TYPE text USING assigned_station::text;
COMMIT;
