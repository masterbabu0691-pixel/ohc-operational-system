-- 0011_saved_signature.sql (26-11-2026). Additive and re-runnable.
-- Doctors save their signature once; each sign-off records which saved signature was used.
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signature_file_id text;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS signature_file_id text;
COMMIT;
