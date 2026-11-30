-- 0020_checkin_edit_multidesk.sql (30-11-2026). Additive and re-runnable.
-- Reception: who checked the person in, and the last edit of their details after check-in.
-- Technicians: extra desks besides the main one (one person covering PFT + Audiometry).
BEGIN;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS checked_in_by_id text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS checked_in_by_name text;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS details_edited_at timestamp;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS details_edited_by_name text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS extra_stations jsonb NOT NULL DEFAULT '[]'::jsonb;
COMMIT;
