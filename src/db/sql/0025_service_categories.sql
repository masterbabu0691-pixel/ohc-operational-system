-- 0025: correct test categories (owner 02-12-2026: on live every test - X-Ray, ECG, Doctor exam, Vitals … -
-- showed as "Pathology → Blood Test", so the client package screen put them all in one card).
-- Cause: the category columns were added with the default PATHOLOGY / Blood Test, which the existing tests
-- received. New tests already get the right category from their desk. Only rows that still carry that default
-- while their desk is NOT the lab are corrected; each change is logged (see rollback). Safe to re-run.
BEGIN;
-- the change log table (created by 0004 on databases that have it; here for fresh databases)
CREATE TABLE IF NOT EXISTS migration_data_fix_log (
  id serial PRIMARY KEY, migration text NOT NULL, table_name text NOT NULL, row_id text NOT NULL,
  column_name text NOT NULL, old_value jsonb, new_value jsonb, logged_at timestamp NOT NULL DEFAULT now()
);
INSERT INTO migration_data_fix_log (migration, table_name, row_id, column_name, old_value, new_value)
  SELECT '0025', 'services', s.id, 'main_category/sub_category',
         jsonb_build_object('mc', s.main_category, 'sc', s.sub_category), jsonb_build_object('mc', c.mc, 'sc', c.sc)
  FROM services s JOIN (VALUES
    ('CHEST_XRAY', 'DIAGNOSTICS', 'X-Ray'), ('ECG', 'DIAGNOSTICS', 'ECG'),
    ('SPIROMETRY_PFT', 'DIAGNOSTICS', 'Spirometry / PFT'), ('AUDIOMETRY', 'DIAGNOSTICS', 'Audiometry'),
    ('VITALS_ANTHROPOMETRY', 'VITALS_ANTHROPOMETRY', 'General'), ('NURSING_STATION', 'VITALS_ANTHROPOMETRY', 'General'),
    ('VISION_SCREENING', 'VITALS_ANTHROPOMETRY', 'General'), ('DOCTOR_EXAMINATION', 'DOCTOR_FITNESS', 'General'),
    ('FIELD_DOCTOR_EXAM', 'DOCTOR_FITNESS', 'General'), ('OFFICE_DOCTOR_REVIEW', 'DOCTOR_FITNESS', 'General')
  ) AS c(station, mc, sc) ON c.station = s.station
  WHERE s.main_category = 'PATHOLOGY' AND s.sub_category = 'Blood Test';
UPDATE services s SET main_category = c.mc, sub_category = c.sc
  FROM (VALUES
    ('CHEST_XRAY', 'DIAGNOSTICS', 'X-Ray'), ('ECG', 'DIAGNOSTICS', 'ECG'),
    ('SPIROMETRY_PFT', 'DIAGNOSTICS', 'Spirometry / PFT'), ('AUDIOMETRY', 'DIAGNOSTICS', 'Audiometry'),
    ('VITALS_ANTHROPOMETRY', 'VITALS_ANTHROPOMETRY', 'General'), ('NURSING_STATION', 'VITALS_ANTHROPOMETRY', 'General'),
    ('VISION_SCREENING', 'VITALS_ANTHROPOMETRY', 'General'), ('DOCTOR_EXAMINATION', 'DOCTOR_FITNESS', 'General'),
    ('FIELD_DOCTOR_EXAM', 'DOCTOR_FITNESS', 'General'), ('OFFICE_DOCTOR_REVIEW', 'DOCTOR_FITNESS', 'General')
  ) AS c(station, mc, sc)
  WHERE c.station = s.station AND s.main_category = 'PATHOLOGY' AND s.sub_category = 'Blood Test';
COMMIT;
