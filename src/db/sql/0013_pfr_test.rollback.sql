-- Only if no package uses it.
BEGIN;
DELETE FROM services WHERE id = 'srv_std_srv_pfr';
COMMIT;
