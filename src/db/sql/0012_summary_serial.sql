-- 0012_summary_serial.sql (26-11-2026). Additive and re-runnable.
-- Summary serial no "YYYY/MM/DD/CLIENTCODE/NNN", fixed at sign-off.
BEGIN;
ALTER TABLE doctor_reviews ADD COLUMN IF NOT EXISTS serial_no text;
CREATE UNIQUE INDEX IF NOT EXISTS doctor_reviews_serial_no_unique ON doctor_reviews (serial_no);
COMMIT;
