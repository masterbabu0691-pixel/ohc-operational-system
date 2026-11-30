-- 0021_zinc_test.sql (30-11-2026). Additive and re-runnable.
-- Zinc (serum) test + parameter: camps send Zinc in a special container to the lab (Dr Lal PathLabs).
-- Range as printed by Dr Lal PathLabs (75–291 µg/dL); Super Admin can change it in the Test Catalogue.
BEGIN;
INSERT INTO lab_parameter_aliases (id, canonical_key, display_label, unit, normal_min, normal_max, normal_min_female, normal_max_female, normal_text, aliases, param_group, sort_order, updated_at)
VALUES ('alias_std_zinc', 'zinc', 'Zinc (Serum)', 'µg/dL', '75', '291', NULL, NULL, NULL, '["ZINC, SERUM / PLASMA","ZINC, SERUM","SERUM ZINC","S. ZINC","ZINC"]'::jsonb, 'Blood Test', 40, now())
ON CONFLICT (canonical_key) DO NOTHING;
INSERT INTO services (id, code, name, main_category, sub_category, station, schema_definition, is_active)
VALUES ('srv_std_srv_zinc', 'SRV_ZINC', 'Zinc (Serum)', 'PATHOLOGY', 'Blood Test', 'PATHOLOGY_LAB', '{"fields":["zinc"]}'::jsonb, true)
ON CONFLICT (code) DO NOTHING;
COMMIT;
