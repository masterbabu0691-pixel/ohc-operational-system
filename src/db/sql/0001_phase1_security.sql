-- =====================================================================
-- Phase 1 — Security foundation (ADDITIVE / NON-DESTRUCTIVE)
-- Vyora OHC Operational System
--
-- APPLY ORDER:  1) this SQL   2) deploy the Phase 1 application code.
-- (Phase 1 code selects users.token_version etc. and will fail on a DB
--  that has not received this migration.)
--
-- Test on a Neon BRANCH first. Every statement is idempotent (IF NOT EXISTS)
-- so the file can be re-run safely. Nothing is dropped, truncated or renamed.
-- Rollback: see 0001_phase1_security.rollback.sql
-- =====================================================================

-- 1. New roles (existing values untouched). ADD VALUE cannot be undone
--    without recreating the type; unused values are harmless.
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'ADMIN';
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'CLIENT_COORDINATOR';
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'AUDITOR';

-- 2. Session revocation + individual clinician identity
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "token_version" integer NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_login_at" timestamp;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "qualification" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "registration_number" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "registration_council" text;

-- 3. Login throttling log
CREATE TABLE IF NOT EXISTS "login_attempts" (
  "id" serial PRIMARY KEY,
  "email" text NOT NULL,
  "ip_address" text,
  "success" boolean NOT NULL,
  "created_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "login_attempts_email_idx" ON "login_attempts" ("email", "created_at");
CREATE INDEX IF NOT EXISTS "login_attempts_ip_idx" ON "login_attempts" ("ip_address", "created_at");

-- 4. Stop fabricating demographics: missing age/gender are stored as NULL.
ALTER TABLE "employees" ALTER COLUMN "age" DROP NOT NULL;
ALTER TABLE "employees" ALTER COLUMN "gender" DROP NOT NULL;

-- 5. Remove default "Normal" physical-exam findings (values must be explicit).
--    Existing rows are NOT modified.
ALTER TABLE "field_doctor_exams" ALTER COLUMN "ent_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "oral_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "head_neck_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "cvs_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "rs_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "abdomen_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "cns_finding" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "musculoskeletal" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "skin_inspection" DROP DEFAULT;
ALTER TABLE "field_doctor_exams" ALTER COLUMN "hernia_hydrocele" DROP DEFAULT;

-- 6. DB-enforced barcode uniqueness (verified 0 duplicates on 23-11-2026
--    before writing this file; re-check with the query below first):
--    SELECT lab_kit_barcode, count(*) FROM employees
--     WHERE lab_kit_barcode IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS "employees_lab_kit_barcode_unique"
  ON "employees" ("lab_kit_barcode") WHERE "lab_kit_barcode" IS NOT NULL;

-- 7. Audit log query performance
CREATE INDEX IF NOT EXISTS "audit_logs_timestamp_idx" ON "audit_logs" ("timestamp");
CREATE INDEX IF NOT EXISTS "audit_logs_entity_idx" ON "audit_logs" ("entity_type", "entity_id");
