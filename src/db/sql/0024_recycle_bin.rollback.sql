-- Rollback 0024: first restore anything still in the recycle bin (camps back to their earlier status),
-- then drop the columns. Items already erased for good cannot come back.
BEGIN;
DROP TABLE IF EXISTS hr_messages;
UPDATE camps SET status = COALESCE(deleted_prev_status, 'ACTIVE') WHERE status = 'DELETED';
UPDATE clients SET is_active = true WHERE deleted_at IS NOT NULL;
DROP INDEX IF EXISTS clients_deleted_at_idx;
DROP INDEX IF EXISTS camps_deleted_at_idx;
ALTER TABLE clients DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by_name, DROP COLUMN IF EXISTS delete_reason, DROP COLUMN IF EXISTS delete_meta;
ALTER TABLE camps DROP COLUMN IF EXISTS deleted_at, DROP COLUMN IF EXISTS deleted_by_name, DROP COLUMN IF EXISTS delete_reason, DROP COLUMN IF EXISTS deleted_prev_status;
COMMIT;
