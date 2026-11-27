-- 0016_camp_completion.sql (27-11-2026). Additive and re-runnable.
-- Camp Coordinator signs "camp completed – data verified" (with the open-item counts at that moment).
BEGIN;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS completed_at timestamp;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS completed_by_id text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS completed_by_name text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS completion_note text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS completion_snapshot jsonb;
COMMIT;
