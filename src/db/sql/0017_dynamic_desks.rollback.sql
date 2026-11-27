-- Rollback of 0017_dynamic_desks.sql.
-- Only possible while NO custom desk (DESK_...) has been used: rows with such codes would not fit
-- the old fixed list. This block refuses (and changes nothing) if any exist.
-- 'DESK_STAFF' cannot be removed from the role type (Postgres limitation); it is harmless when unused,
-- but move any DESK_STAFF users to another role first.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM services WHERE station LIKE 'DESK\_%')
     OR EXISTS (SELECT 1 FROM station_checklist WHERE station LIKE 'DESK\_%')
     OR EXISTS (SELECT 1 FROM diagnostic_records WHERE station LIKE 'DESK\_%')
     OR EXISTS (SELECT 1 FROM correction_requests WHERE station LIKE 'DESK\_%')
     OR EXISTS (SELECT 1 FROM users WHERE assigned_station LIKE 'DESK\_%') THEN
    RAISE EXCEPTION 'Custom desks are in use – rollback of 0017 is not possible.';
  END IF;
END $$;
ALTER TABLE services ALTER COLUMN station TYPE station_type USING station::station_type;
ALTER TABLE station_checklist ALTER COLUMN station TYPE station_type USING station::station_type;
ALTER TABLE diagnostic_records ALTER COLUMN station TYPE station_type USING station::station_type;
ALTER TABLE correction_requests ALTER COLUMN station TYPE station_type USING station::station_type;
ALTER TABLE users ALTER COLUMN assigned_station TYPE station_type USING assigned_station::station_type;
COMMIT;
