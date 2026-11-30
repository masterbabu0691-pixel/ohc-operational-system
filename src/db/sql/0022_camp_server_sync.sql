-- 0022_camp_server_sync.sql (30-11-2026). Additive and re-runnable ("split" mode). The UHID function is 0023.
-- Zero-internet camps (owner decisions 30-11-2026):
--   * a camp can be run on a camp server (laptop): the link holds its secret key (hash only), its UHID block
--     and sync status; while linked, the online camp is view-only for office staff;
--   * the camp server issues UHIDs only from its reserved block (uhid_sequence.max_val);
--   * unused numbers come back after "Camp finished" (uhid_spare_ranges) and are issued first online;
--   * camp_sync_state (camp server only): what was already sent, so only changes are sent again.
BEGIN;
CREATE TABLE IF NOT EXISTS camp_offline_links (
  id text PRIMARY KEY,
  camp_id text NOT NULL REFERENCES camps(id),
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'ACTIVE',
  uhid_year integer NOT NULL,
  uhid_from integer NOT NULL,
  uhid_to integer NOT NULL,
  created_by_id text NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  last_sync_at timestamp,
  last_sync_summary jsonb,
  finished_at timestamp,
  finished_by_name text,
  returned_from integer,
  returned_to integer
);
CREATE INDEX IF NOT EXISTS camp_offline_links_camp_idx ON camp_offline_links (camp_id);
ALTER TABLE camps ADD COLUMN IF NOT EXISTS offline_link_id text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS offline_since timestamp;
ALTER TABLE uhid_sequence ADD COLUMN IF NOT EXISTS max_val integer;
CREATE TABLE IF NOT EXISTS uhid_spare_ranges (
  id serial PRIMARY KEY,
  year integer NOT NULL,
  from_val integer NOT NULL,
  to_val integer NOT NULL,
  source_link_id text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS camp_sync_state (
  table_name text NOT NULL,
  row_id text NOT NULL,
  hash text NOT NULL,
  sent_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, row_id)
);
COMMIT;
