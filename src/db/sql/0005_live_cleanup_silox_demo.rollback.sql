-- Rollback for 0005_live_cleanup_silox_demo.sql: restores the logged values exactly.
UPDATE "clients" c SET "is_active" = (l."old_value" #>> '{}')::boolean
FROM "migration_data_fix_log" l
WHERE l."migration" = '0005' AND l."table_name" = 'clients' AND l."row_id" = c."id";

UPDATE "camps" k SET "status" = l."old_value" #>> '{}'
FROM "migration_data_fix_log" l
WHERE l."migration" = '0005' AND l."table_name" = 'camps' AND l."row_id" = k."id";
