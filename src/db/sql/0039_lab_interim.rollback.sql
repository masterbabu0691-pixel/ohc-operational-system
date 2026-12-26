-- Rollback 0039: removes the interim mark (lab results and files are untouched).
ALTER TABLE diagnostic_records DROP COLUMN IF EXISTS is_interim;
