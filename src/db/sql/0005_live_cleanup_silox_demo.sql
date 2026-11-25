-- =====================================================================
-- 0005 — Live data clean-up: Silox demo records (owner-approved 25-11-2026)
-- APPLY AFTER 0002–0004. LIVE-SPECIFIC: every row is matched by BOTH id AND name, so this
-- does nothing on any other database. Nothing is deleted; every change is logged in
-- migration_data_fix_log and can be restored with the rollback file.
--
-- Owner decisions:
--  * Real client: "Silox India Private limited" (cli_ih8L3CczcB). Real camp:
--    "Silox India Kalali PMC 2026" (cmp_CnffQXHQLJ). These are NOT touched.
--  * "DEMO SILOX" (cli_S4bpQs_2VN) and "ADN" (cli_tA4eFBHQFx) are demo entries → deactivated
--    (hidden from desks and reports; their camps disappear with them).
--  * Camps "KALAKI" (cmp_Ohk71HNs_d) and "DEMO CAMP SILOX" (cmp_4s5xZhEZiv) under the real client
--    are demo camps → archived (status ARCHIVED_DEMO). Their pre-registered people keep their
--    person records, so re-uploading the list to the real camp links them correctly.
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

-- 1. Deactivate the two demo clients
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value", "new_value")
SELECT '0005', 'clients', c."id", 'is_active', to_jsonb(c."is_active"), 'false'::jsonb
FROM "clients" c
WHERE ((c."id" = 'cli_S4bpQs_2VN' AND c."name" = 'DEMO SILOX') OR (c."id" = 'cli_tA4eFBHQFx' AND c."name" = 'ADN'))
  AND c."is_active" = true;

UPDATE "clients" SET "is_active" = false
WHERE (("id" = 'cli_S4bpQs_2VN' AND "name" = 'DEMO SILOX') OR ("id" = 'cli_tA4eFBHQFx' AND "name" = 'ADN'))
  AND "is_active" = true;

-- 2. Archive the two demo camps under the real client
INSERT INTO "migration_data_fix_log" ("migration", "table_name", "row_id", "column_name", "old_value", "new_value")
SELECT '0005', 'camps', k."id", 'status', to_jsonb(k."status"), '"ARCHIVED_DEMO"'::jsonb
FROM "camps" k
WHERE k."client_id" = 'cli_ih8L3CczcB'
  AND ((k."id" = 'cmp_Ohk71HNs_d' AND k."name" = 'KALAKI') OR (k."id" = 'cmp_4s5xZhEZiv' AND k."name" = 'DEMO CAMP SILOX'))
  AND k."status" <> 'ARCHIVED_DEMO';

UPDATE "camps" SET "status" = 'ARCHIVED_DEMO'
WHERE "client_id" = 'cli_ih8L3CczcB'
  AND (("id" = 'cmp_Ohk71HNs_d' AND "name" = 'KALAKI') OR ("id" = 'cmp_4s5xZhEZiv' AND "name" = 'DEMO CAMP SILOX'))
  AND "status" <> 'ARCHIVED_DEMO';
