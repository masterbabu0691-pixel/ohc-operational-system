-- 0019_report_email.sql (28-11-2026). Additive and re-runnable.
-- Emailing reports to clients: secure download links (token stored only as a SHA-256 hash) and an
-- email log (every email prepared / sent / failed, with recipients).
BEGIN;
CREATE TABLE IF NOT EXISTS report_links (
  id text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  camp_id text NOT NULL REFERENCES camps(id),
  created_by_id text NOT NULL,
  created_by_name text NOT NULL,
  expires_at timestamp NOT NULL,
  revoked_at timestamp,
  download_count integer NOT NULL DEFAULT 0,
  last_download_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_links_camp_idx ON report_links (camp_id);
CREATE TABLE IF NOT EXISTS email_outbox (
  id text PRIMARY KEY,
  camp_id text REFERENCES camps(id),
  kind text NOT NULL,
  recipients jsonb NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  link_id text,
  status text NOT NULL,
  error text,
  provider text,
  sent_by_id text NOT NULL,
  sent_by_name text NOT NULL,
  signed_count integer,
  total_count integer,
  employee_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamp NOT NULL DEFAULT now(),
  sent_at timestamp
);
CREATE INDEX IF NOT EXISTS email_outbox_camp_idx ON email_outbox (camp_id);
COMMIT;
