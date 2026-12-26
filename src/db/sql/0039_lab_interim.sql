-- 0039 – owner 26-12-2026. Additive only.
-- Lab reports often come first as an INTERIM report (some results still pending) and later as the FINAL report –
-- also after the doctor has signed. A lab result can be marked interim; the final report replaces it (Super Admin /
-- Admin, also after sign-off) and the doctor confirms it with one click (audit "FINAL_LAB_CONFIRMED").
ALTER TABLE diagnostic_records ADD COLUMN IF NOT EXISTS is_interim boolean NOT NULL DEFAULT false;
