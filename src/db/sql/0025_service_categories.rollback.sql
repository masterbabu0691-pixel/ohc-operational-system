-- Rollback 0025: puts back the categories logged by 0025.
BEGIN;
UPDATE services s SET main_category = l.old_value->>'mc', sub_category = l.old_value->>'sc'
  FROM migration_data_fix_log l
  WHERE l.migration = '0025' AND l.table_name = 'services' AND l.row_id = s.id;
DELETE FROM migration_data_fix_log WHERE migration = '0025';
COMMIT;
