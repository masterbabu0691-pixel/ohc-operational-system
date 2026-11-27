BEGIN;
ALTER TABLE users DROP COLUMN IF EXISTS pending_signature_file_id;
ALTER TABLE clients DROP COLUMN IF EXISTS show_fitness_in_stamp;
COMMIT;
