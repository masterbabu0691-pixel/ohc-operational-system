-- Rollback 0037: removes the downloaded / failed history of the Print Centre (printed records are untouched).
DROP TABLE IF EXISTS report_print_attempts;
