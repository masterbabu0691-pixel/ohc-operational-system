-- 0009_phase3c_templates_hide_judgement.sql
-- Phase 3C (owner decisions 26-11-2026). Additive and re-runnable.
--  * Normal templates are pre-filled at the desks; each saved record lists the fields that were
--    still the template text when saved (template_fields), so a checked value and an untouched
--    template can always be told apart.
--  * Per-client setting: hide fitness judgement + doctor remarks on what the client receives.
-- The template wording itself is stored in system_settings ('templates.normal.v1') when edited;
-- until then the built-in defaults apply (no data needed here).
BEGIN;
ALTER TABLE field_doctor_exams ADD COLUMN IF NOT EXISTS template_fields jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE diagnostic_records ADD COLUMN IF NOT EXISTS template_fields jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS template_fields jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS vision_template_fields jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS hide_judgement_on_reports boolean DEFAULT false NOT NULL;
COMMIT;
