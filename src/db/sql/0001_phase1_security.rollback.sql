-- Rollback for 0001_phase1_security.sql
-- Roll back the APPLICATION CODE first (previous deployment), then run this.
-- Review each step: steps 2 and 3 discard Phase 1 data (login log, doctor
-- registration numbers). Export them first if they must be kept.

-- 1. Indexes
DROP INDEX IF EXISTS "audit_logs_entity_idx";
DROP INDEX IF EXISTS "audit_logs_timestamp_idx";
DROP INDEX IF EXISTS "employees_lab_kit_barcode_unique";

-- 2. Login throttling log (Phase 1 data only)
DROP TABLE IF EXISTS "login_attempts";

-- 3. User columns (Phase 1 data only)
ALTER TABLE "users" DROP COLUMN IF EXISTS "registration_council";
ALTER TABLE "users" DROP COLUMN IF EXISTS "registration_number";
ALTER TABLE "users" DROP COLUMN IF EXISTS "qualification";
ALTER TABLE "users" DROP COLUMN IF EXISTS "last_login_at";
ALTER TABLE "users" DROP COLUMN IF EXISTS "token_version";

-- 4. Re-apply NOT NULL on age/gender ONLY if no NULLs were stored since Phase 1.
--    Check first:  SELECT count(*) FROM employees WHERE age IS NULL OR gender IS NULL;
--    If > 0, those records genuinely lack data; do NOT back-fill invented values.
-- ALTER TABLE "employees" ALTER COLUMN "age" SET NOT NULL;
-- ALTER TABLE "employees" ALTER COLUMN "gender" SET NOT NULL;

-- 5. Field-exam column defaults are intentionally NOT restored (they fabricated
--    "Normal" findings). Restore only on explicit clinical-governance approval.

-- 6. Enum values ADMIN / CLIENT_COORDINATOR / AUDITOR cannot be removed with
--    ALTER TYPE; first reassign any users holding them:
--    SELECT id, email, role FROM users WHERE role IN ('ADMIN','CLIENT_COORDINATOR','AUDITOR');
