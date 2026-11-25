-- =====================================================================
-- Phase 3 — Field doctor history (owner-approved 25-11-2026)
-- Past history (tick list + notes), present complaints, co-morbidities with medicine and
-- duration. APPLY AFTER 0006. Additive and idempotent.
-- Rollback: ALTER TABLE "field_doctor_exams" DROP COLUMN IF EXISTS … (only if unused).
-- =====================================================================
ALTER TABLE "field_doctor_exams" ADD COLUMN IF NOT EXISTS "past_history" jsonb;
ALTER TABLE "field_doctor_exams" ADD COLUMN IF NOT EXISTS "present_complaints" text;
ALTER TABLE "field_doctor_exams" ADD COLUMN IF NOT EXISTS "comorbidities" jsonb;
ALTER TABLE "field_doctor_exams" ADD COLUMN IF NOT EXISTS "has_comorbidities" boolean;
