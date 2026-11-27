-- 0018_extra_samples.sql (27-11-2026). Additive and re-runnable.
-- Phlebotomy samples added by Super Admin (Stool, Sputum, …): per person, when each was collected.
BEGIN;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS extra_samples jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMIT;
