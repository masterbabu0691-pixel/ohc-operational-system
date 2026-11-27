BEGIN;
ALTER TABLE camps DROP COLUMN IF EXISTS completed_at;
ALTER TABLE camps DROP COLUMN IF EXISTS completed_by_id;
ALTER TABLE camps DROP COLUMN IF EXISTS completed_by_name;
ALTER TABLE camps DROP COLUMN IF EXISTS completion_note;
ALTER TABLE camps DROP COLUMN IF EXISTS completion_snapshot;
COMMIT;
