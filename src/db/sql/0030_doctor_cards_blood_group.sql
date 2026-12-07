-- 0030 (owner 05-12-2026) – data only, re-runnable.
-- (1) Client Manager: separate doctor cards (the existing SRV_FIELD_EXAM / SRV_OFFICE_REVIEW cards, as in live since 05-12). Field doctor (at camp) is chosen per client; the Office doctor review &
--     sign-off is always included (every final report is signed there). The old combined "Doctor Systemic Exam &
--     Fitness" card is switched off; packages that had it get both new cards (same desks as before).
-- (2) One clean Blood Group test: code without a space; no extra value boxes – the lab's own Blood Group box
--     (group + Rh) records it, prints once and is checked against the client's declared group.
INSERT INTO services (id, code, name, main_category, sub_category, station, schema_definition, is_active) VALUES
  ('srv_field_exam', 'SRV_FIELD_EXAM', 'Field Doctor Physical Exam', 'DOCTOR_FITNESS', 'General', 'FIELD_DOCTOR_EXAM', '{"fields":[]}'::jsonb, true),
  ('srv_office_review', 'SRV_OFFICE_REVIEW', 'Office Doctor Fitness Review', 'DOCTOR_FITNESS', 'General', 'OFFICE_DOCTOR_REVIEW', '{"fields":[]}'::jsonb, true)
ON CONFLICT (code) DO NOTHING;
UPDATE client_packages p SET
  optional_service_ids = CASE WHEN p.optional_service_ids ? d.id
    THEN (p.optional_service_ids - d.id - f.id) || jsonb_build_array(f.id) ELSE p.optional_service_ids END,
  active_service_ids = (p.active_service_ids - d.id - f.id - o.id) || jsonb_build_array(f.id, o.id)
FROM (SELECT id FROM services WHERE code = 'SRV_DOC_EXAM') d,
     (SELECT id FROM services WHERE code = 'SRV_FIELD_EXAM') f,
     (SELECT id FROM services WHERE code = 'SRV_OFFICE_REVIEW') o
WHERE p.active_service_ids ? d.id;
UPDATE services SET is_active = false WHERE code = 'SRV_DOC_EXAM';
UPDATE services SET code = 'SRV_BLOOD_GROUP', name = 'Blood Group (ABO & Rh)', main_category = 'PATHOLOGY', sub_category = 'Blood Test', schema_definition = '{"fields":[]}'::jsonb
  WHERE code = 'SRV_BLOOD GROUP' AND NOT EXISTS (SELECT 1 FROM services WHERE code = 'SRV_BLOOD_GROUP');
INSERT INTO services (id, code, name, main_category, sub_category, station, schema_definition, is_active) VALUES
  ('srv_std_blood_group', 'SRV_BLOOD_GROUP', 'Blood Group (ABO & Rh)', 'PATHOLOGY', 'Blood Test', 'PATHOLOGY_LAB', '{"fields":[]}'::jsonb, true)
ON CONFLICT (code) DO NOTHING;
