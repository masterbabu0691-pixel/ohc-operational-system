BEGIN;
ALTER TABLE users DROP COLUMN IF EXISTS signature_file_id;
ALTER TABLE doctor_reviews DROP COLUMN IF EXISTS signature_file_id;
COMMIT;
