# Changelog – Vyora OHC

Dates are dd-mm-yyyy (IST).

## v1.1.0 – 04-12-2026

### Database update (additive, rollback file included)
- **0029 – two-step login:** users.mfa_secret (encrypted), mfa_enabled_at, mfa_last_step.

### New
- **Two-step login** for Super Admin / Admin (Admin → My security). After the password, a 6-digit code from an authenticator app is needed (Zoho OneAuth, Google or Microsoft Authenticator).
  - Wrong codes count towards the same 5-tries lock, and each code works only once.
  - The camp laptop asks for the code too when it downloads a camp.
  - Lost phone: another Super Admin uses **Reset 2-step** on the Users page; the last resort is `scripts/ops/mfa-reset.mjs`.
- **Uptime alerts:** GitHub checks the live site every 15 minutes and the database 4 times a day (`.github/workflows/uptime.yml`). If a check fails, GitHub emails the owner. Uses the new `/api/public/health`, which shows no data.

### Safety
- The camp rehearsal script no longer loads env files with the shell `source`, which could fall back to the live settings. It now uses `scripts/test-env/drizzle-push-local.mjs`, which refuses any database that is not local.

### Checks
| Check | Result |
|---|---|
| Unit tests | 428 |
| Regression | 386/386 |
| Two-step login | 28/28 |
| Package / desks / users / ZIP | 30/30 |
| Tests per employee | 29/29 |
| Camp access | 24/24 |
| Converter | 54/54 |
| Offline camp rehearsal | 48/48 |

## v1.0.0 – 04-12-2026

The first numbered version. It covers everything live until 02-12-2026 (v0, live since 02-12-2026) plus the update below.

### Database updates (run on live before the new code; additive only, each has a rollback file)
- **0026 – tests per employee.** Package tests can be "for everyone" or "selected only". Adds a per-person plan from the client, a test change log with extras, and HR test requests.
- **0027 – shift monitoring and permissions.** Client shift monitoring, visit duty shift and employee type, and extra permissions for staff from Super Admin.
- **0028 – camp-based staff access.** Camp staff list, staff access approval, and `online_edits`, which keeps online Lab / Office Doctor changes while a camp runs on a laptop.

### New
- **Tests per employee.**
  - The Client Manager switch sets each test to Everyone or Selected only.
  - Reception shows the tags "selected only" and "EXTRA".
  - The "Tests for this person" panel and test change requests are new.
  - The date of joining prints only for clients that turn on "Print date of joining".
- **Excel Converter v2** (`/camps/converter`).
  - Takes client files in any layout. Test codes are kept exactly as written.
  - Each client can have a rule "a test also brings other tests".
  - The five steps end with an import into the camp.
- **Camp-based staff access.**
  - Camp-day staff see only the camps they are assigned to.
  - "End duty" signs them out.
  - Approvers can be Coordinator, Admin, Super Admin, or anyone given "Staff access approval".
  - Controlled by a Super Admin switch, off by default.
- **Admin → Users** shows each staff member's camps, with quick add (+ camp) and remove (✕).
- **Package change → running camps.**
  - When a client's package changes, Client Manager and the Coordinator screen offer the running camps.
  - The Coordinator / Admin / Super Admin chooses who gets an added test: (1) not checked in + on site, (2) everyone, or (3) only people already checked in.
  - Every change is logged.
- **Desks & Samples.**
  - Report upload is a clear choice (none / file or photo / camera photo only) and can be marked required.
  - New field type "Photo / file upload".
  - Admin can now edit desks and samples.
- **Shift-wise monitoring.**
- **Any staff on any desk.**
- **PFR on its own desk.**
- **Age on every desk.**
- **Own Excel import.**
- **Backup and restore.**
  - Scripts are in `scripts/ops` (see `BACKUP_AND_RESTORE.md`).
  - Restore drill: 37 tables / 18,398 rows restored and verified in 17 s.

### Faster
- **Lab and MRD lists** search and page on the server.
  - First 100 people shown; search finds anyone.
  - 3,000-person camp: Lab 2.4 MB → 79 KB, MRD 8.2 MB → 272 KB per refresh.
- **Camp report ZIP** comes in parts of 100. This applies on the MRD and HR screens and in the report link emailed to clients, so each download finishes inside the time limit.

### Camp laptop (zero-internet)
- **Database updates on every start**, so a laptop set up before an update never fails its first sync.
- **Online Lab / Office Doctor changes are kept** while a camp runs on a laptop.
- **Office logins are no longer copied to camp laptops**: Super Admin, Admin, HR, Auditor, MRD and Specialist.

### Fixes
- The Lab "selected only" tests now follow each person's own plan.
- When the Lab refused a save, the blood group was still changed. It now changes only when the save succeeds.
- Doctors no longer change a person's tests by mistake.
- The specialist screen explains when its list is empty because no doctor is chosen for the client / camp.

### Checks before release
| Check | Result |
|---|---|
| Unit tests | 417 |
| Regression | 386/386 |
| Tests per employee | 29/29 |
| Converter | 54/54 |
| Camp access | 24/24 |
| Package / desks / specialist / users / ZIP | 30/30 |
| Camp sync rehearsal | 48/48 |
