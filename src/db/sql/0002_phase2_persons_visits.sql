-- =====================================================================
-- Phase 2 — Permanent person record, camp visits, camp snapshots, exit desk,
--           duplicate protection.   (Owner-approved 25-11-2026)
-- Vyora OHC Operational System
--
-- APPLY ORDER: 0001 (Phase 1) must already be applied.
--              1) this file   2) 0003_phase2_uhid_vyohc.sql   3) deploy Phase 2 code.
-- Test on a Neon BRANCH first. Idempotent: safe to re-run.
-- Data is NEVER deleted, except the duplicate checklist rows in step 7, which are
-- first copied into station_checklist_archive.
-- Rollback: 0002_phase2_persons_visits.rollback.sql
-- =====================================================================

-- 1. Permanent person identity (Vyora-level)
CREATE TABLE IF NOT EXISTS "persons" (
  "id" text PRIMARY KEY,
  "uhid" text,
  "full_name" text NOT NULL,
  "dob" date,
  "gender" text,
  "phone" text,
  "email" text,
  "marital_status" text,
  "blood_group" text,
  "name_key" text,
  "phone_key" text,
  "merged_into_person_id" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "persons_uhid_unique" ON "persons" ("uhid");
CREATE INDEX IF NOT EXISTS "persons_phone_key_idx" ON "persons" ("phone_key");
CREATE INDEX IF NOT EXISTS "persons_name_key_idx" ON "persons" ("name_key");
CREATE INDEX IF NOT EXISTS "persons_dob_idx" ON "persons" ("dob");

-- 2. Client employment: within a client, one Emp Code = one person (owner rule)
CREATE TABLE IF NOT EXISTS "client_employees" (
  "id" text PRIMARY KEY,
  "person_id" text NOT NULL REFERENCES "persons"("id"),
  "client_id" text NOT NULL REFERENCES "clients"("id"),
  "emp_code" text NOT NULL,
  "agency_id" text REFERENCES "agencies"("id"),
  "department" text,
  "designation" text,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "client_employees_client_emp_code_unique" ON "client_employees" ("client_id", "emp_code");
CREATE INDEX IF NOT EXISTS "client_employees_person_idx" ON "client_employees" ("person_id");

-- 3. Visit (employees) additions: person link, marital status, exit desk
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "person_id" text REFERENCES "persons"("id");
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "client_employee_id" text REFERENCES "client_employees"("id");
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "marital_status" text;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "exit_status" text;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "exited_at" timestamp;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "exited_by" text;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "exit_reason" text;
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "missed_stations" jsonb;

-- 4. Camp configuration snapshot
ALTER TABLE "camps" ADD COLUMN IF NOT EXISTS "config_snapshot" jsonb;
ALTER TABLE "camps" ADD COLUMN IF NOT EXISTS "snapshot_at" timestamp;

-- 5. Backfill: one person + one employment per existing visit (1:1, NO automatic merging).
--    Deterministic ids ('psn_' / 'cem_' + visit id) make re-runs harmless.
INSERT INTO "persons" ("id", "uhid", "full_name", "dob", "gender", "phone", "email", "blood_group", "name_key", "phone_key", "created_at")
SELECT
  'psn_' || e."id",
  CASE WHEN e."uhid" LIKE 'PRE-%' THEN NULL ELSE e."uhid" END,
  e."full_name", e."dob", e."gender", e."phone", e."email", e."blood_group",
  trim(regexp_replace(regexp_replace(upper(e."full_name"), '[^A-Z]', ' ', 'g'), '\s+', ' ', 'g')),
  CASE WHEN length(regexp_replace(coalesce(e."phone", ''), '\D', '', 'g')) >= 10
       THEN right(regexp_replace(e."phone", '\D', '', 'g'), 10) END,
  e."created_at"
FROM "employees" e
WHERE e."person_id" IS NULL
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "client_employees" ("id", "person_id", "client_id", "emp_code", "agency_id", "department", "designation", "created_at")
SELECT 'cem_' || e."id", 'psn_' || e."id", e."client_id", e."emp_code", e."agency_id", e."department", e."designation", e."created_at"
FROM "employees" e
WHERE e."client_employee_id" IS NULL
ON CONFLICT DO NOTHING;

UPDATE "employees" SET "person_id" = 'psn_' || "id" WHERE "person_id" IS NULL;
UPDATE "employees" e SET "client_employee_id" = ce."id"
FROM "client_employees" ce
WHERE e."client_employee_id" IS NULL AND ce."client_id" = e."client_id" AND ce."emp_code" = e."emp_code";

-- 6. Uniqueness moves: visit unique per camp; UHID unique per person (not per visit)
ALTER TABLE "employees" DROP CONSTRAINT IF EXISTS "employees_uhid_unique";
DROP INDEX IF EXISTS "employees_uhid_unique";
DROP INDEX IF EXISTS "client_emp_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "employees_camp_emp_code_unique" ON "employees" ("camp_id", "emp_code");
CREATE UNIQUE INDEX IF NOT EXISTS "employees_person_camp_unique" ON "employees" ("person_id", "camp_id") WHERE "person_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "employees_person_idx" ON "employees" ("person_id");

-- 7. Duplicate checklist rows: archive, then remove, then enforce uniqueness.
--    Keeper = most advanced row (COMPLETED > ARRIVED > SKIPPED > NA > PENDING, locked first, latest completion).
CREATE TABLE IF NOT EXISTS "station_checklist_archive" (
  "id" text PRIMARY KEY,
  "employee_id" text NOT NULL,
  "camp_id" text NOT NULL,
  "station" text NOT NULL,
  "status" text,
  "arrival_status" text,
  "is_locked" boolean,
  "arrived_at" timestamp,
  "completed_at" timestamp,
  "completed_by" text,
  "archived_at" timestamp NOT NULL DEFAULT now(),
  "archive_reason" text NOT NULL
);

INSERT INTO "station_checklist_archive" ("id", "employee_id", "camp_id", "station", "status", "arrival_status", "is_locked", "arrived_at", "completed_at", "completed_by", "archive_reason")
SELECT d."id", d."employee_id", d."camp_id", d."station"::text, d."status", d."arrival_status"::text, d."is_locked", d."arrived_at", d."completed_at", d."completed_by",
       'duplicate of station_checklist row ' || d."keeper_id" || ' (migration 0002)'
FROM (
  SELECT c.*,
         first_value(c."id") OVER w AS "keeper_id",
         row_number() OVER w AS "rn"
  FROM "station_checklist" c
  WINDOW w AS (
    PARTITION BY c."employee_id", c."camp_id", c."station"
    ORDER BY CASE c."arrival_status" WHEN 'COMPLETED' THEN 0 WHEN 'ARRIVED' THEN 1 WHEN 'SKIPPED' THEN 2 WHEN 'NA' THEN 3 ELSE 4 END,
             c."is_locked" DESC, c."completed_at" DESC NULLS LAST, c."id"
  )
) d
WHERE d."rn" > 1
ON CONFLICT ("id") DO NOTHING;

DELETE FROM "station_checklist" WHERE "id" IN (SELECT "id" FROM "station_checklist_archive");

CREATE UNIQUE INDEX IF NOT EXISTS "station_checklist_visit_station_unique" ON "station_checklist" ("employee_id", "camp_id", "station");

-- 8. Handover batch numbers unique per camp (verified 0 duplicates on live, 25-11-2026)
CREATE UNIQUE INDEX IF NOT EXISTS "phlebotomy_handovers_camp_batch_unique" ON "phlebotomy_handovers" ("camp_id", "batch_number");

-- 9. Snapshot each existing camp's CURRENT package (best available record of what was contracted)
UPDATE "camps" c SET
  "config_snapshot" = jsonb_build_object(
    'packageId', p."id",
    'packageName', p."name",
    'serviceIds', p."active_service_ids",
    'services', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s."id", 'code', s."code", 'name', s."name", 'mainCategory', s."main_category",
        'subCategory', s."sub_category", 'station', s."station"::text,
        'schemaDefinition', s."schema_definition", 'isActive', s."is_active"))
      FROM "services" s WHERE p."active_service_ids" ? s."id"
    ), '[]'::jsonb),
    'snapshotAt', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'source', 'migration-0002'
  ),
  "snapshot_at" = now()
FROM "client_packages" p
WHERE p."id" = c."package_id" AND c."config_snapshot" IS NULL;
