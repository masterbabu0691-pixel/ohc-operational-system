-- Rollback for 0009 (drops the template-tracking columns and the client setting).
BEGIN;
ALTER TABLE field_doctor_exams DROP COLUMN IF EXISTS template_fields;
ALTER TABLE diagnostic_records DROP COLUMN IF EXISTS template_fields;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS template_fields;
ALTER TABLE employees DROP COLUMN IF EXISTS vision_template_fields;
ALTER TABLE clients DROP COLUMN IF EXISTS hide_judgement_on_reports;
COMMIT;
