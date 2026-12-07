-- Rollback 0030: the combined doctor card comes back in the packages that have the two doctor cards.
-- The Field / Office doctor cards stay switched on (they existed before 0030 – live since 05-12-2026).
BEGIN;
UPDATE services SET is_active = true WHERE code = 'SRV_DOC_EXAM';
UPDATE client_packages p SET
  active_service_ids = p.active_service_ids || jsonb_build_array(d.id)
FROM (SELECT id FROM services WHERE code = 'SRV_DOC_EXAM') d,
     (SELECT id FROM services WHERE code = 'SRV_FIELD_EXAM') f,
     (SELECT id FROM services WHERE code = 'SRV_OFFICE_REVIEW') o
WHERE (p.active_service_ids ? f.id OR p.active_service_ids ? o.id) AND NOT p.active_service_ids ? d.id;
COMMIT;
