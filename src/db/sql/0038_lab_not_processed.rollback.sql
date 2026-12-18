-- Rollback 0038: removes the "Not processed" marks (lab results themselves are untouched).
DROP TABLE IF EXISTS lab_not_processed;
