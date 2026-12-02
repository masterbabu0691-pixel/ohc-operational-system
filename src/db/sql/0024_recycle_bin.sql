-- 0024: Recycle bin for clients and camps + client HR messages to Vyora (owner decisions 02-12-2026).
-- Super Admin deletes a client or camp -> it is hidden everywhere at once, can be restored for 30 days,
-- then it is erased for good (reason required, logged). Additive and safe to re-run.
BEGIN;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS deleted_at timestamp;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS deleted_by_name text;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS delete_reason text;
-- which camps / HR logins were switched off together with the client (restored together)
ALTER TABLE clients ADD COLUMN IF NOT EXISTS delete_meta jsonb;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS deleted_at timestamp;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS deleted_by_name text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS delete_reason text;
ALTER TABLE camps ADD COLUMN IF NOT EXISTS deleted_prev_status text;
CREATE INDEX IF NOT EXISTS clients_deleted_at_idx ON clients (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS camps_deleted_at_idx ON camps (deleted_at) WHERE deleted_at IS NOT NULL;
-- Client HR dashboard "Contact us": messages from a client's HR to Vyora (Super Admin / Admin inbox).
CREATE TABLE IF NOT EXISTS hr_messages (
  id text PRIMARY KEY,
  client_id text NOT NULL REFERENCES clients(id),
  camp_id text,
  from_user_id text NOT NULL,
  from_name text NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  reply text,
  replied_by_name text,
  replied_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_messages_client_idx ON hr_messages (client_id, created_at);
CREATE INDEX IF NOT EXISTS hr_messages_status_idx ON hr_messages (status);
COMMIT;
