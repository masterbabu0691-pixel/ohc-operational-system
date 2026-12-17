-- 0035 – owner 17-12-2026. Additive only.
-- Printing press / vendor login: a role that sees ONLY the Print Centre, for the clients the Super Admin assigns.
ALTER TYPE "role" ADD VALUE IF NOT EXISTS 'PRINT_VENDOR';
ALTER TABLE users ADD COLUMN IF NOT EXISTS print_client_ids jsonb DEFAULT '[]'::jsonb NOT NULL;
