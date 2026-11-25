-- Rollback for 0006. Roll back the application code first.
-- WARNING: dropping "files" loses the records pointing to stored documents (the documents
-- themselves stay in storage). Export the table first if it contains data.
ALTER TABLE "diagnostic_records" DROP COLUMN IF EXISTS "report_status";
-- DROP TABLE IF EXISTS "files";
