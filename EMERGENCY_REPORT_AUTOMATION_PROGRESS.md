# Emergency Report Automation v1 – progress

Branch: `feature/emergency-report-automation-v1` (from `b820e0c`; live = `main` @ `7eb5fbf`, DB 0031). Started 08-12-2026 11:40 IST.
Spec: owner's "VYORA OHC — EMERGENCY INTELLIGENT REPORT AUTOMATION V1" (08-12-2026). Production deploy / DB change only with the owner's explicit OK.

## Audit (done 08-12 11:40)
- Files: `files` table (private R2 storage, sha256, `employee_id` nullable, `status` ACTIVE|REPLACED, `entity_type/entity_id` link). Upload `/api/files` needs employee + station write rights; Vercel limit 4 MB per file.
- Diagnostic reports: `attachDiagnosticReport` needs a REPORT_PENDING record + findings text; `linkFilesToRecord` checks kind/employee/camp/station. Live Silox: X-ray 87, PFT 104, Audio 44 REPORT_PENDING; vision desk 318.
- Lab: OCR runs in the browser (lab page `startReading`); no server OCR; `saveLabPathologyResult(fileIds)` links files.
- Kits: ONE `employees.lab_kit_barcode` per person (no per-sample barcodes), unique index, `barcode_locked`.
- Stations: built-in enum + Super Admin desks (`system_settings.desks.config.v1`), labels from Lists & Content.
- Client/camp isolation: `assertCampAccess`, `assertEmployeeInCamp`, client-scoped roles.

## Track 1 – today's 2 PM delivery (local tools, no live writes)
- `report-match.mjs` (session scratchpad): files in `D:\Vyora-Reports-Silox\{XRAY,PFT,AUDIO,LAB}` (sub-folders too) → live Silox camp (read-only).
  Rules (spec A–E): barcode / UHID / employee code + fitting name = SURE; identifier with a non-fitting name = CONFLICT;
  identifiers of two people = CONFLICT; kit-like number saved for nobody = UNREGISTERED SAMPLE BARCODE; name only = PLEASE CHECK
  (never automatic); same name = SAME NAME – CHOOSE. Self-test 8/8 scenarios correct.
  Output: `D:\Vyora-Exports\Silox_Report_Matching_<date>.xlsx` (+ `match-plan.json`), "Confirmed emp code" column for staff.
- `report-pack.mjs <xlsx>`: SURE rows + staff-confirmed rows → `D:\Vyora-Reports-Silox\_PACK\<CODE NAME>\<CODE>_<KIND>.pdf` + ZIP. Originals untouched.

## Track 2 – Smart Report Automation in the app (P0) – TODO
- [ ] migration 0032 (additive): report_ingest_batches, report_ingest_items (sha256 unique per camp+station), provider settings in system_settings
- [ ] staging upload route (file stored private, `files.status = 'STAGED'`, no employee yet)
- [ ] browser extraction (pdf text first 3 pages) + server-side deterministic matching (same rules as Track 1)
- [ ] screens: Bulk upload · Preview (bulk approve SURE only) · Pending verification (evidence required) · Unmatched / Conflict / Unregistered barcode · Reconciliation (expected vs received per station, Excel)
- [ ] attach: diagnostic → link file to the existing result (findings kept; COMPLETE only when findings exist); lab → file linked to the person for the lab screen
- [ ] duplicate (sha256) + version handling (never overwrite), audit log
- [ ] tests (spec list), build, demo; deploy only after owner OK

## Known limitations
- No per-sample barcodes in the schema (one kit per person) – zinc/urine share the kit number.
- Name-only diagnostic files (X-ray/PFT/Audio named by person) always need staff verification (rule D).
