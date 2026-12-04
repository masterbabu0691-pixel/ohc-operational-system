-- 0029 – two-step login (owner 04-12-2026): Super Admin / Admin may turn on a code from an authenticator app.
-- Additive only. mfa_secret is stored encrypted (src/lib/totp.ts); mfa_enabled_at null = not turned on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled_at timestamp;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step integer;
