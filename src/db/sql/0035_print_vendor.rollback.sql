-- Rollback 0035 (an enum value cannot be removed; deactivate any PRINT_VENDOR users instead).
ALTER TABLE users DROP COLUMN IF EXISTS print_client_ids;
