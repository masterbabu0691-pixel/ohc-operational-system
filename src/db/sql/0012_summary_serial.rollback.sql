BEGIN;
DROP INDEX IF EXISTS doctor_reviews_serial_no_unique;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS serial_no;
COMMIT;
