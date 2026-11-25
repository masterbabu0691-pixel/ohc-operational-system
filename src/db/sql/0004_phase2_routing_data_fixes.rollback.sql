-- Rollback for 0004_phase2_routing_data_fixes.sql: restores every logged value exactly.
-- Run only if needed, after rolling back the application code.

-- 1. Packages
UPDATE "client_packages" p SET "active_service_ids" = l."old_value"
FROM "migration_data_fix_log" l
WHERE l."migration" = '0004' AND l."table_name" = 'client_packages' AND l."row_id" = p."id";

-- 2. Camp snapshots
UPDATE "camps" c SET "config_snapshot" = l."old_value"
FROM "migration_data_fix_log" l
WHERE l."migration" = '0004' AND l."table_name" = 'camps' AND l."row_id" = c."id";

-- 3. Backfilled station statuses
UPDATE "station_checklist" sc SET
  "arrival_status" = (l."old_value" #>> '{}')::station_arrival_status,
  "status" = 'PENDING', "completed_at" = NULL, "completed_by" = NULL, "is_locked" = false
FROM "migration_data_fix_log" l
WHERE l."migration" = '0004' AND l."table_name" = 'station_checklist' AND l."row_id" = sc."id";

-- Keep migration_data_fix_log as the permanent record.
