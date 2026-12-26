-- Rollback 0040: forgets which copy (original / duplicate) a print was; the print records themselves stay.
ALTER TABLE report_prints DROP COLUMN IF EXISTS copy_type;
ALTER TABLE report_print_attempts DROP COLUMN IF EXISTS copy_type;
