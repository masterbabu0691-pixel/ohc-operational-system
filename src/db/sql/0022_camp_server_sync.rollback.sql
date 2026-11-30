BEGIN;
DROP TABLE IF EXISTS camp_sync_state;
DROP TABLE IF EXISTS uhid_spare_ranges;
ALTER TABLE uhid_sequence DROP COLUMN IF EXISTS max_val;
ALTER TABLE camps DROP COLUMN IF EXISTS offline_since;
ALTER TABLE camps DROP COLUMN IF EXISTS offline_link_id;
DROP TABLE IF EXISTS camp_offline_links;
COMMIT;
