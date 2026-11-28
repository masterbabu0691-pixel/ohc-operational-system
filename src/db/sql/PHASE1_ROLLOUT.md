# Phase 1 Security Release — Production Rollout Checklist

For: the person who administers the **live Neon database** and the **Vercel project** for the Vyora OHC system.
Branch: `phase-1-security`. Estimated time: 20–30 minutes plus a short maintenance window.

## What this release changes

- Every server action now checks the signed-in user's role and client in the database.
- Sessions can be revoked. **All users are signed out once** after deployment.
- No fallback JWT secret. The app refuses to start without a strong `JWT_SECRET`.
- Doctors sign with their own account name and registration number. Accounts without a registration number cannot sign.
- Clinical values are no longer invented. Missing data is stored as empty, not as "Normal", BMI 22.0, age 30, and so on.

## Already verified (on a separate Neon test database, 24-11-2026)

- The pre-Phase-1 schema was recreated: 20 tables and 34 indexes, identical to live.
- `0001_phase1_security.sql` applied cleanly, and re-running it is harmless.
- The production build passes, and 106 unit tests pass.
- The end-to-end acceptance suite passed 64 of 64 against the running app: authorization, client isolation, lockout, session revocation, doctor identity and the audit trail.

## Order matters

**1. Database first, 2. then the code.** The new code reads columns that only exist after the migration.
The old code keeps working after the migration because every change is additive, so steps 1 and 2 do not have to happen at the same moment.

## Steps

1. **Back up / restore point.** In Neon, note the current time for point-in-time restore, or create a branch of production named `pre-phase1-backup`.
2. **Pre-check.** In the Neon SQL Editor for the live database, run the following. It must return **0 rows**:
   ```sql
   SELECT lab_kit_barcode, count(*) FROM employees
   WHERE lab_kit_barcode IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
   ```
   If it returns rows, stop and send them to the project team. Do not delete anything.
3. **Apply the migration.** Paste and run the whole of `src/db/sql/0001_phase1_security.sql`.
   - Do **not** run `0000_baseline_generate_next_uhid.sql` on production. That function already exists there.
4. **Verify.** This should return `5`:
   ```sql
   SELECT count(*) FROM information_schema.columns
   WHERE table_name='users' AND column_name IN
   ('token_version','last_login_at','qualification','registration_number','registration_council');
   ```
5. **Vercel environment.** Confirm `JWT_SECRET` is set for Production and is at least 32 random characters, for example from `openssl rand -base64 48`. If it was never set, the old code was signing sessions with a public fallback value. Setting it now is required.
6. **Deploy** the `phase-1-security` branch, or merge it to `main`, after the project owner approves.
7. **Create the first real Super Admin and doctor accounts.** From a trusted machine with the production `DATABASE_URL` in `.env.local`:
   ```
   BOOTSTRAP_ADMIN_EMAIL=… BOOTSTRAP_ADMIN_NAME="…" BOOTSTRAP_ADMIN_PASSWORD='…(12+ chars)…' npm run admin:bootstrap
   ```
   Then sign in. Under **Staff & Security**, add each doctor's qualification, registration number and council.
8. **Retire the default accounts.** `admin@ohc.com`, `doctor@ohc.com` and `reception@ohc.com` exist and are active. Deactivate them, or reset them to unique passwords, under Staff & Security.

## Rollback

Roll back the Vercel deployment first. Then, only if needed, review and run `0001_phase1_security.rollback.sql`.
That file explains which steps discard Phase 1 data. The new role values cannot be removed from the enum, but leaving them in place is harmless.

---

# Phase 2: Persons, Camp Visits, Exit Desk (same branch, apply together with Phase 1)

## What this adds

- Each real person has one permanent record and one UHID, with a separate visit per camp.
  - Within a client, one Emp Code always means the same person, so returning employees are linked automatically.
- Vyora staff get "possible same person" suggestions across clients. Nothing is merged automatically.
- Each camp keeps a frozen copy of its package, so later package edits never change existing camps.
- New Exit desk (`/exit`) and a live escaped/missing board on the Camp Coordinator page.
- Check-in now creates the stations of the desks actually used.
  - Vitals → reception + Nurse-Vitals.
  - Vision → Nurse-Vision.
  - Doctor exam → Field Doctor + Office Doctor.
  - Blood test → Phlebotomy + Lab.
- New UHIDs look like `VYOHC-2026-000016`. Already-issued UHIDs never change.

## Already verified (25-11-2026) on an ANONYMISED copy of the live data (1,592 visits, 9 camps)

- 0001 → 0002 → 0003 → 0004 applied cleanly, and re-running each was harmless.
- Linking: 1,592 persons and employments created, and every visit linked.
- UHIDs: the 14 issued UHIDs moved to their persons.
- Snapshots: all 9 camps got one.
- Duplicates: 3 duplicate station rows archived, 0 remaining.
- 0004: apply → rollback → re-apply restored and re-applied exactly.
- The app was run against that copy. The largest camp (523 employees) loads in about 1.7 s, and old signed reports still open.
- Unit tests 141/141. End-to-end 121/121 on the test database.

## Steps (after Phase 1 step 4, before deploying the code)

Run each file in the Neon SQL Editor, **in this order**:

1. `0002_phase2_persons_visits.sql`
2. `0003_phase2_uhid_vyohc.sql`. Run it as ONE statement, because it contains a function.
3. `0004_phase2_routing_data_fixes.sql`
4. `0005_live_cleanup_silox_demo.sql`. Owner-approved clean-up:
   - deactivates the demo clients "DEMO SILOX" and "ADN";
   - archives the demo camps "KALAKI" and "DEMO CAMP SILOX";
   - matches every record by id AND name, deletes nothing, and can be undone.

   After this, re-upload the Silox employee list to the real camp "Silox India Kalali PMC 2026". This was verified on the anonymised copy: all 523 linked to their existing person records.

Then verify. All of the following must return `0`:
```sql
SELECT count(*) FROM employees WHERE person_id IS NULL OR client_employee_id IS NULL;
SELECT count(*) FROM camps WHERE config_snapshot IS NULL;
SELECT count(*) FROM (SELECT 1 FROM station_checklist GROUP BY employee_id, camp_id, station HAVING count(*) > 1) x;
SELECT count(*) FROM client_packages WHERE active_service_ids ? 'srv_doc_exam';
```

## Rollback (Phase 2)

Roll back the code first, then run `0005_…rollback.sql`, `0004_…rollback.sql`, then `0002_…rollback.sql`. Re-run `0000_baseline_generate_next_uhid.sql` to restore the old UHID prefix.
Read the notes inside `0002_…rollback.sql`: once returning employees exist, the old per-client rule cannot be restored, by design, so that no visits are lost.

---

# Phase 3A — File storage + "attach report later" (same branch)

## What this adds

- Uploaded clinical files (X-ray / ECG / PFT / Audio reports, lab reports, photos) are stored as real files.
  - They go in the configured file storage, not inside the database.
  - Each file is checked by content (PDF / JPG / PNG / WEBP only, maximum 20 MB) and recorded with a checksum.
  - Every view is logged.
- Diagnostic desks gain "Done – attach report later" and a "Reports pending" list.
  - Files can be attached or replaced with a reason. The old file is kept.
  - Changes are allowed until the Office Doctor signs.
- The Office Doctor cannot sign while any report is pending.

## Database

Run `0006_phase3_files_attach_later.sql` after 0005. It is additive and re-runnable. It was verified on the anonymised copy and the test database.

## IMPORTANT: file storage before deploying uploads to Vercel

The app stores files on local disk by default (`STORAGE_DRIVER=local`, `LOCAL_STORAGE_DIR`).
That is correct for a single office PC or the offline camp laptop.
**Vercel's disk is temporary, so uploaded files would be lost on redeploy.**
Before uploads are used on Vercel, configure a cloud bucket (S3-compatible: AWS S3 Mumbai or Cloudflare R2) and set `STORAGE_DRIVER` accordingly.
The cloud driver is the planned next step and needs the account keys from the project owner.

# Phase 3 (feedback) — field doctor history, link-only attachments

## What changes

- The Field Doctor must record:
  - past history: a tick list plus a note for each item, or "No significant history";
  - present complaints;
  - co-morbidities, or "No co-morbidities". Each co-morbidity needs its medicine and duration (number + months/years).
- Co-morbidities are flagged in red for the Office Doctor.
- The Office Doctor screen no longer loads embedded photos. Older photos open from a link (`/api/legacy-attachments/...`), which checks the camp and role and logs each view.
- The report preview says "Not examined" / "Not tested" instead of assuming "Normal" or "6/6".

## Database

Run `0007_phase3_field_history.sql` after 0006. It only adds four columns, is re-runnable, and was verified on the test database.

# Phase 3B (lab) — standard parameter library, package-only lab values

- Run `0008_phase3b_lab_library.sql` after 0007 (split into statements; re-runnable).
  It is generated from `src/lib/lab-params.ts` by `npx tsx scripts/gen-0008-lab-library.ts`.
  - It adds the standard parameter list and standard lab tests (short CBC, real Lipid Profile).
  - It corrects SRV_CBC / SRV_BS / SRV_LIPID on live, including camps' frozen package copies.
- Reference ranges are DEFAULTS marked "Not checked by doctor". A doctor must check them, and Super Admin records the doctor's name in Admin > Services.
- Verified on the private test database (e2e 183/183) and rehearsed 26-11-2026 on a fresh anonymised copy of live: 0001→0008 all clean, 0008 re-run harmless. The 3 live lab tests were corrected in all 9 camps' package copies, and the 4 old lab results still open.

# Phase 3C — normal templates, hide judgement per client

- Run `0009_phase3c_templates_hide_judgement.sql` after 0008. It only adds 5 columns and is re-runnable.
- Normal templates are pre-filled at the desks (owner decision). Unchecked template boxes are shown in yellow, and each saved record lists them (`template_fields`).
  - Wording is edited at /templates by Super Admin or Office Doctor, and every edit is audited.
- Client setting "Hide fitness judgement & doctor remarks": client logins (MRD, record view) no longer receive them, and the coming A4 summary, Excel and card will leave them out. Vyora staff still see everything.
- Verified on the private test database (e2e 195/195).

# Client demands (26-11-2026) — hide names, exam date, validity

- Run `0010_client_report_options_validity.sql` after 0009. It only adds 7 columns and is re-runnable.
- Client Manager has three new settings: "Hide the client's company name", "Hide the agency / contractor name" (a separate tick box), and "Certificate valid for N months" (default 12).
- An employee can have their own validity, from the Excel column "Validity (months)" or set by reception at check-in.
- At sign-off the report fixes three things: the medical examination date (the India date the employee was examined at the camp), the validity in months, and "valid till" (exam date + months − 1 day).
- The coming A4 summary and health card will use these. Verified on the private test database (e2e 202/202).

# Office Doctor one-screen sign-off + saved signature (26-11-2026)

- Run `0011_saved_signature.sql` after 0010. It only adds 2 columns.
- Doctors save their signature once ("My signature" on the Office Doctor page), and sign-off then requires it.
  - Signature files can be opened only by their owner, admins and Vyora staff, never by client logins.
- The Office Doctor page is a one-screen cockpit on desktop and a card layout with a fixed action bar on phones. It shows only the patient's package tests.

# A4 summary printing (26-11-2026)

- Run `0012_summary_serial.sql` after 0011. It adds the serial number column and a unique index.
- Serial No = exam date / client code / running number, fixed at sign-off.
- The print page is `/print/summary?camp=…[&ids=…]&lh=1|0&signed=1|0`. It follows the client's settings and puts DRAFT on unsigned reports. Client logins only get signed reports, and every print is audited.
- Buttons: "Print summary" on the Office Doctor page (one patient) and "Print summaries (bulk)" on the MRD page.
- The health card is NOT built yet: the user will send a reference design.

# Health card + card & report settings + PFR (26-11-2026)

- Run `0013_pfr_test.sql` after 0012. It adds "Peak Flow (PFR)" to the test catalogue.
- New dependency: `qrcode` (run `npm ci` before building).
- Card print page: `/print/card?camp=…[&ids=…]&layout=a4|cr80|epson`.
  - It is built to the owner's reference design, with Band 2 dynamic per package and the QR under Valid Till.
  - Every print is audited.
- Admin › "Card & Report Settings" (Super Admin edits): the QR link and the letterhead details (company name, office, CIN, phone, email, website). This replaced the old unused "Print Layout" page, whose settings were never printed.

# Client Excel report (27-11-2026)

- No database change. New dependency: `exceljs` (run `npm ci` before building).
- Download link: `/api/reports/camp-excel?camp=…`. Only Super Admin, MRD officer, Camp Coordinator and the client's own HR can download it, and every download is audited.
- The workbook has 5 sheets like the owner's sample. Lab columns come from the camp package plus Extra tests, and abnormal values are shown in red.
- Unsigned employees show "Pending". When a client hides judgement, the Fitness sheet and the fitness/conclusion columns are removed.

# Signatures with approval + Vyora stamp settings (27-11-2026)

- Run `0014_signature_approval_stamp.sql` after 0013. Signatures saved before this change stay active.
- Doctors only draw or upload their signature, and it waits for Super Admin approval (Card & Report Settings). Only an approved signature can sign.
- Every summary and card prints the signature plus the doctor's name, degree, registration no. and the company name as text.
- The round stamp is a Super Admin choice: none, drawn (editable text) or an uploaded image. Doctors never upload stamps.
- The fitness word inside the stamp is a per-client tick box in Client Manager.

# Specialist sign-off + combined PDF per employee (27-11-2026)

- Run `0015_specialist_signoff.sql` after 0014. Its first line, `ALTER TYPE ... ADD VALUE`, must run on its own, outside a transaction.
- New dependencies: `pdf-lib` and `puppeteer-core` (`npm ci`).
- The combined PDF needs Edge or Chrome on the server. It is found automatically on Windows; elsewhere set `CHROME_PATH`. On Vercel a serverless Chromium package will be needed later.
- New role "Specialist Doctor" with a specialty. Super Admin sets the specialties, which test needs which specialty, and the signature position per test (Card & Report Settings).
  - Client Manager sets the default specialist per test, and a camp can override it (camps page).
- The specialist signs on /specialist. The signature block is stamped on a COPY of the report (original kept). Office Doctor sign-off waits until the specialist has signed.
- Combined PDF: `/api/reports/employee-pdf?camp=&employee=`, and a ZIP via `/api/reports/camp-pdfs?camp=`. Client HR only gets it after the Office Doctor signs, and every download is audited.

# Camp completion sign-off (27-11-2026)

- Run `0016_camp_completion.sql` after 0015. It adds 5 columns to camps.
- The Camp Coordinator signs "Camp completed – data verified" on the coordinator page.
- It shows the open items (still inside, escaped, reports pending, specialist pending, final reports not signed). A note is required if any are open.
- The sign-off is printed on the Excel Summary sheet. Only Super Admin can reopen it (with a reason), and it is audited.

## 0017 – Desks added in settings (27-11-2026)
- File: `0017_dynamic_desks.sql` (rollback: `0017_dynamic_desks.rollback.sql`).
- Run the `ALTER TYPE role ADD VALUE IF NOT EXISTS 'DESK_STAFF';` line FIRST and ON ITS OWN (not inside a transaction), then the `BEGIN … COMMIT` block.
- Changes the station columns (services, station_checklist, diagnostic_records, correction_requests, users.assigned_station) from the fixed `station_type` list to plain text. Existing values stay exactly the same.
- Rollback works only while no added desk (`DESK_…`) has been used; it refuses otherwise.
- After deploy: Super Admin → Menu → Desks & Samples to add desks. Their tests appear in Client Manager under group 5.

## 0018 – Samples added in settings (27-11-2026)
- File: `0018_extra_samples.sql` (rollback: `0018_extra_samples.rollback.sql`). Additive, re-runnable: adds `employees.extra_samples` (jsonb, default `{}`).
- After deploy: Super Admin → Desks & Samples → "Samples at Phlebotomy" to add Stool, Sputum, … and tick the lab tests that need them.

## 0019 – Email reports to clients (28-11-2026)
- File: `0019_report_email.sql` (rollback: `0019_report_email.rollback.sql`). Additive, re-runnable: tables `report_links` (secure client download links; only a SHA-256 of the token is stored) and `email_outbox` (email log).
- Environment (choose ONE sender, before go-live):
  - Company mailbox: `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT` (587 or 465), `MAIL_SMTP_USER`, `MAIL_SMTP_PASS`, `MAIL_FROM`
  - or Resend: `RESEND_API_KEY`, `MAIL_FROM`
  - `APP_BASE_URL` = the public website address (used in the client's link), e.g. `https://ohc.vyorahealthcare.com`
- Without mail settings, emails are prepared and logged as "not sent – email not set up" (the link can be shared manually).
