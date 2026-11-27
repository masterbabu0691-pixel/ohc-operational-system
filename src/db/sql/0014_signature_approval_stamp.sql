-- 0014_signature_approval_stamp.sql (27-11-2026). Additive and re-runnable.
--  * Doctors' new / changed signatures wait for Super Admin approval (pending slot).
--  * Per client: print the fitness word inside the round stamp.
-- Signatures already saved before this change stay active (they were in use already).
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pending_signature_file_id text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS show_fitness_in_stamp boolean DEFAULT false NOT NULL;
COMMIT;
