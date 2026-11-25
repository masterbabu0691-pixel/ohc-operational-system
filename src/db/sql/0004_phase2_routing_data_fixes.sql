-- =====================================================================
-- Phase 2 — Routing data corrections (owner-approved 25-11-2026)
-- APPLY AFTER 0002 and 0003. Idempotent. Every changed value is first written to
-- migration_data_fix_log, so it can be restored exactly (see rollback file).
--
-- 1. Broken package link: all client packages referenced the doctor test id 'srv_doc_exam',
--    which does not exist; the real test is 'srv_doctor_exam' (Doctor Systemic Exam & Fitness).
-- 2. Backfill — ONLY where the data actually exists (nothing is invented):
--    a. Vitals & Anthropometry station → done when height AND weight are recorded.
--    b. Vision Screening station → done when the nurse recorded any vision value.
-- =====================================================================

CREATE TABLE IF NOT EXISTS "migration_data_fix_log" (
  "id" serial PRIMARY KEY,
  "migration" text NOT NULL,
  "table_name" text NOT NULL,
  "row_id" text NOT NULL,
  "column_name" text NOT NULL,
  "old_value" jsonb,
  "new_value" jsonb,
  "logged_at" timestamp NOT NULL DEFAULT now()
);

-- 1a. Packages: log, then replace srv_doc_exam with srv_doctor_exam (no duplicates)
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value")
SELECT '0004', 'client_packages', p."id", 'active_service_ids', p."active_service_ids"
FROM "client_packages" p
WHERE p."active_service_ids" ? 'srv_doc_exam'
  AND NOT EXISTS (SELECT 1 FROM "migration_data_fix_log" l WHERE l."migration" = '0004' AND l."table_name" = 'client_packages' AND l."row_id" = p."id");

UPDATE "client_packages" p SET "active_service_ids" = (
  SELECT jsonb_agg(DISTINCT CASE WHEN x = 'srv_doc_exam' THEN 'srv_doctor_exam' ELSE x END)
  FROM jsonb_array_elements_text(p."active_service_ids") AS x
)
WHERE p."active_service_ids" ? 'srv_doc_exam';

-- 1b. Camp snapshots: same correction, and add the doctor service definition if missing
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value")
SELECT '0004', 'camps', c."id", 'config_snapshot', c."config_snapshot"
FROM "camps" c
WHERE c."config_snapshot"->'serviceIds' ? 'srv_doc_exam'
  AND NOT EXISTS (SELECT 1 FROM "migration_data_fix_log" l WHERE l."migration" = '0004' AND l."table_name" = 'camps' AND l."row_id" = c."id");

UPDATE "camps" c SET "config_snapshot" = jsonb_set(
  jsonb_set(
    c."config_snapshot",
    '{serviceIds}',
    (SELECT jsonb_agg(DISTINCT CASE WHEN x = 'srv_doc_exam' THEN 'srv_doctor_exam' ELSE x END)
     FROM jsonb_array_elements_text(c."config_snapshot"->'serviceIds') AS x)
  ),
  '{services}',
  coalesce(c."config_snapshot"->'services', '[]'::jsonb) || coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', s."id", 'code', s."code", 'name', s."name", 'mainCategory', s."main_category",
      'subCategory', s."sub_category", 'station', s."station"::text,
      'schemaDefinition', s."schema_definition", 'isActive', s."is_active"))
    FROM "services" s
    WHERE s."id" = 'srv_doctor_exam'
      AND NOT (coalesce(c."config_snapshot"->'services', '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id', 'srv_doctor_exam')))
  ), '[]'::jsonb)
)
WHERE c."config_snapshot"->'serviceIds' ? 'srv_doc_exam';

-- 2a. Vitals & Anthropometry done where height AND weight exist
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value", "new_value")
SELECT '0004', 'station_checklist', sc."id", 'arrival_status', to_jsonb(sc."arrival_status"::text), '"COMPLETED"'::jsonb
FROM "station_checklist" sc
JOIN "employees" e ON e."id" = sc."employee_id"
WHERE sc."station" = 'VITALS_ANTHROPOMETRY' AND sc."arrival_status" <> 'COMPLETED'
  AND nullif(trim(e."height_cm"), '') IS NOT NULL AND nullif(trim(e."weight_kg"), '') IS NOT NULL;

UPDATE "station_checklist" sc SET
  "arrival_status" = 'COMPLETED', "status" = 'COMPLETED',
  "completed_at" = coalesce(e."checked_in_at", now()), "completed_by" = 'Backfill 0004 (height & weight on record)'
FROM "employees" e
WHERE e."id" = sc."employee_id"
  AND sc."station" = 'VITALS_ANTHROPOMETRY' AND sc."arrival_status" <> 'COMPLETED'
  AND nullif(trim(e."height_cm"), '') IS NOT NULL AND nullif(trim(e."weight_kg"), '') IS NOT NULL;

-- 2b. Vision Screening done where any vision value was recorded
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value", "new_value")
SELECT '0004', 'station_checklist', sc."id", 'arrival_status', to_jsonb(sc."arrival_status"::text), '"COMPLETED"'::jsonb
FROM "station_checklist" sc
JOIN "employees" e ON e."id" = sc."employee_id"
WHERE sc."station" = 'VISION_SCREENING' AND sc."arrival_status" <> 'COMPLETED'
  AND coalesce(nullif(trim(e."nurse_vision_dist_right"), ''), nullif(trim(e."nurse_vision_dist_left"), ''),
               nullif(trim(e."nurse_vision_near_right"), ''), nullif(trim(e."nurse_vision_near_left"), ''),
               nullif(trim(e."nurse_color_vision"), '')) IS NOT NULL;

UPDATE "station_checklist" sc SET
  "arrival_status" = 'COMPLETED', "status" = 'COMPLETED', "is_locked" = true,
  "completed_at" = coalesce(e."nurse_recorded_at", now()), "completed_by" = 'Backfill 0004 (vision on record)'
FROM "employees" e
WHERE e."id" = sc."employee_id"
  AND sc."station" = 'VISION_SCREENING' AND sc."arrival_status" <> 'COMPLETED'
  AND coalesce(nullif(trim(e."nurse_vision_dist_right"), ''), nullif(trim(e."nurse_vision_dist_left"), ''),
               nullif(trim(e."nurse_vision_near_right"), ''), nullif(trim(e."nurse_vision_near_left"), ''),
               nullif(trim(e."nurse_color_vision"), '')) IS NOT NULL;
