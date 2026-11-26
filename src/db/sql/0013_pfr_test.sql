-- 0013_pfr_test.sql (26-11-2026). Re-runnable.
-- "Peak Flow (PFR)" as its own catalogue test: clients who need it add it to their package;
-- the PFT desk then records PFR (L/min) and the health card prints it.
BEGIN;
INSERT INTO services (id, code, name, main_category, sub_category, station, schema_definition, is_active)
VALUES ('srv_std_srv_pfr', 'SRV_PFR', 'Peak Flow (PFR)', 'DIAGNOSTICS', 'PFT', 'SPIROMETRY_PFT', '{"fields":["pfr"]}'::jsonb, true)
ON CONFLICT (code) DO NOTHING;
COMMIT;
