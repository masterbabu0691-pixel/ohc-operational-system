-- =====================================================================
-- Phase 3A — File storage records + "attach report later" (owner-approved 25-11-2026)
-- APPLY AFTER 0005. Additive and idempotent. Rollback: 0006_…rollback.sql
-- Files themselves live in the configured file storage (local disk now, cloud later);
-- this table only holds their records. Replaced files are kept, never deleted.
-- =====================================================================

CREATE TABLE IF NOT EXISTS "files" (
  "id" text PRIMARY KEY,
  "kind" text NOT NULL,
  "storage_key" text NOT NULL,
  "original_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "sha256" text NOT NULL,
  "client_id" text REFERENCES "clients"("id"),
  "camp_id" text REFERENCES "camps"("id"),
  "employee_id" text REFERENCES "employees"("id"),
  "station" text,
  "entity_type" text,
  "entity_id" text,
  "status" text NOT NULL DEFAULT 'ACTIVE',
  "replaced_by_file_id" text,
  "replace_reason" text,
  "replaced_at" timestamp,
  "replaced_by" text,
  "processing_status" text NOT NULL DEFAULT 'NONE',
  "extracted_text" text,
  "extracted_data" jsonb,
  "processed_at" timestamp,
  "uploaded_by" text NOT NULL,
  "uploaded_by_name" text NOT NULL,
  "uploaded_at" timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "files_entity_idx" ON "files" ("entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "files_employee_idx" ON "files" ("employee_id");
CREATE INDEX IF NOT EXISTS "files_processing_idx" ON "files" ("camp_id", "processing_status");

-- Diagnostic result can be "done at the desk, report attached later"
ALTER TABLE "diagnostic_records" ADD COLUMN IF NOT EXISTS "report_status" text NOT NULL DEFAULT 'COMPLETE';
