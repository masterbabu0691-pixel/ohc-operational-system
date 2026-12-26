# Vyora OHC – Project Status

**Last updated:** 26-12-2026 16:15 IST · **LIVE since 02-12-2026** on https://ohc-operational-system.vercel.app · live code = GitHub `main` @ `54a8c27` (deploy confirmed 21-12) · CRM `main` @ `26a296a`, CRM migration 20261226000000 · database at migration **0040** (0032 reserved for the lab tracker) · camp laptop package **v1.1.0-158-g54a8c27** (uploaded + SHA-256 verified 21-12) on Admin → Camp laptop package
**Tests (17-12-2026):** 586 unit · main e2e 391/391 (now with a real PDF) · slip-hr 52/52 · (10/11-12:) tests-per-employee 49/49 · converter 54/54 · offline camp rehearsal 59/59. (Local PC: Edge half-updated → run test servers with CHROME_PATH=Chrome for PDFs.)
**Handover documentation:** `docs/production-handover/` (start with `FOUNDER-START-HERE.md`; not in Git – `docs/` holds real samples).

## 26-12-2026
- **CRM LIVE – Office expense vouchers** (CRM backup vyora-crm-backup-2026-12-26T10-40-09 → migration 20261226000000_office_vouchers → CRM 26a296a): sidebar "Office expenses" (Super Admin / Admin / Accounts only; never client HR, not OHC Unit Head). Number per FY VHC/EXP/25-26/0001; prepared → checked → approved (expense:approve = SA/Admin, company stamp from CRM Settings – **stamp not uploaded in CRM Settings yet**) → receiver signs on screen; A5 PDF one per page (/api/vouchers/pdf), Excel register, head × month, cancel with reason. Owner Excel (rent / misc history) import still open.
- **LIVE – interim → final lab report after sign-off** (owner): backup vyora-backup-neondb-2026-12-26T07-14-10 → migration **0039** (diagnostic_records.is_interim) → pushed. Bulk Upload (lab): Super Admin / Admin tick "Replace saved lab results with the FINAL report (also after sign-off)" – old file kept REPLACED with reason; report with pending results / missing test saved as interim. After sign-off only SA / Admin may add or replace a lab report; sign-off kept, print status reset; doctor: "Final lab added – review" (Confirm; abnormal needs "reviewed" tick; Confirm all normal) – audit FINAL_LAB_CONFIRMED is the source of truth (src/lib/final-lab.ts). Print Centre: not printable until confirmed; "Final lab awaited" tag + warning for interim. Unit 623.
- **LIVE – Zinc / tests still in the lab:** interim lab report → missing test = "awaited" (lab-pending.ts): does NOT block sign-off, summary prints "Report awaited", billing counts it done; Lab desk tick "Interim report – some results awaited"; Bulk Upload uploads such reports in bulk as INTERIM (no per-row tick). Final report later = replace with final → doctor confirm. Duplicate WALKIN-CCK47 removed (snapshot in audit EMPLOYEE_DUPLICATE_REMOVED; ADH0187 kept). Unit 624.
- **LIVE – Print Centre one file per agency + cover page** (src/lib/print-cover.ts, built in the browser): logo band + ORIGINAL/DUPLICATE badge, agency, client, camp, camp days, contents (Lab reports named), employees, report pages, printed on; list of the selected people in order with Received tick; Prepared / Checked / Received-by-company boxes. No cover in the Original summary pass (pre-printed paper). Agencies over 50 people split into parts. ZIP: 000_COVER per agency folder. Camp must be chosen first (auto-apply). Only the summary carries our letterhead.
- **LIVE – Print Centre = two options ORIGINAL SET / DUPLICATE SET** (backup 08-25-17 → migration **0040** report_prints/attempts.copy_type → pushed): Original = 1. summary on pre-printed letterhead (lh=0) + 2. other pages plain (PFT/Audio/X-ray/ECG/Vision, no lab; people with no such pages count done); tabs Summary not printed / Other pages not printed / Original complete. Duplicate = full set with letterhead; Print / ZIP / vendor Mark printed / Undo. Each set tracked + reset separately (NULL copy_type = before 0040 = duplicate). src/lib/print-copy.ts.
- **LIVE – Print Centre "Summary on pre-printed letterhead (letterhead OFF)"** (print-set lh=0 → /print/summary lh=0): original summaries on pre-printed paper from the Print Centre, same agency → emp code order; /print/summary with ids keeps the given order. 9 Zinc-missing lab results marked interim (backup 07-47-02; audit LAB_MARKED_INTERIM). Unit 624.
- Atladra 26-12: 180 new lab PDFs uploaded (19 Atladra + 161 Ekalbara); 3 people had lab values changed after sign-off (ABI0044, ABI0067, ADH0111) → now in the doctor review list.
- Previews made 25-12 (waiting for owner choices): D:/Vyora-Reports/billing-preview, cost-saver-preview, post-camp-office-preview (25-12-2026.html).

## 21-12-2026
- **LIVE (OHC 54a8c27, all pushed):** Print Centre agency-wise (camp → agency → emp code; person-wise / part-wise switch); "Agency: …" only on VISION pages; Assign desks page (Coordinator/Admin/SA; laptop keeps desk changes through the 5-min logins refresh); Downloads page (sidebar + Coordinator); Reception "Where should he go?" (Exit view, new tab) + "Download print app" (Mobile/PC; "✓ Print app ready" when Vyora Print runs); kit barcode format Exactly 7/8/9/10 digits – anything else "SCAN AGAIN" (orange) – **live still "Any format": owner must set "Exactly 9 digits" in Admin → Desks & Samples**; computerized vision "Mark all normal"; check-in slip: VYORA HEALTHCARE PVT. LTD. on top, done desks [√], "Stick barcode here" solid rectangle; Vyora Print for Windows also Bluetooth (COM) – but antivirus deletes the unsigned exe (owner: no paid licence; phone Vyora Print app is the main way).
- **CRM LIVE (544fdce + migration 20261221000000, backup vyora-crm-backup-2026-12-21T14-11-33):** invoice page 1 classic GST style (like myBillBook) – one line per test, Bill To + details boxes, bank/terms, tax summary; patient annexure agency-wise; agency "Bill to company" switch; letterhead / blank space + headings on every page.
- **Camp package v1.1.0-158** (D:/Vyora-Camp-Package) uploaded in parts (scratchpad upload-multipart.mjs: 8 MB × 6 parallel, resume) and SHA-256 verified by download.
- 22-12: Ekalbara continues as the SAME camp (721 checked in, 439 pre-registered; camp ACTIVE, not on a laptop).
- Camp-day notes 21-12 night: Ekalbara downloaded to the camp laptop (stays after shutdown; morning = Start Camp Server in the SAME folder; phone address may change with another router). New staff logins: create on live → laptop hotspot 1 min → camp-server "Send now". npm "major update" notice at start is harmless (do not update). Phones logged out: fixed 8-h session, account edits revoke sessions, End duty, laptop address change.
- After-camp list: memory after-camp-build-list-2112 (sliding login sessions + 12 h idle, reception helper/requests from desks with neon popup, next-station card, staff + coordinator sidebar, Chrome direct printing without app).

## 20-12-2026
- **Live data fixes (OHC backups vyora-backup-neondb-2026-12-20T15-00-21 and T16-05-02 first):** ADH0081/ADH0087/ADH0111 package blood tests put back (removed at check-in 05-12; lab must still enter values from the PDF). 16 Atladra people got their audiometry report via Bulk upload (signed review reopened with reason, ENT signed all 16; WALKIN-7KAG0 scanned PDF picked by hand). ADH0009 skipped. Final sign stays valid (gap: no "sign again" button after a reopen).
- **OHC built, NOT pushed:** `0859449` vision report shows "Agency: <name>" in every print set / download.
- **CRM live:** test data cleared (backup vyora-crm-backup-2026-12-20T17-22-11; login/roles/settings kept; numbers restart at 0001). Owner entered Silox client + profile (Exempt, SAC empty, included items empty) + package Rs 440 + rates (X-ray 120, PFT 100, Audio 100, Zinc 1180 paid by company; Zinc list typed 1800 vs quotation 1850). OHC "Send to billing" Atladra -> 506 people, 33 agencies. **Draft invoice DRAFT-CA1321C0 = Rs 2,59,320 (no GST), NOT issued.**
- **CRM invoice PDF live (355a9e3):** portrait annexure (+ "PDF – wide annexure" button), plain amounts with (Rs.) headings, fixed columns, computer-generated line, test names instead of codes, waived people counted.
- **CRM WIP (local branch feature/invoice-page-breaks 5303e2f, not pushed):** letterhead / blank header space on every page (owner: without letterhead every page keeps header + footer space), column headings repeat on each page, no stray border at page breaks. Needs a visual check (scratchpad big-lh.pdf / big-nolh.pdf, 500 test people), then push.
- Files in D:/Vyora-Reports-Silox: agency-wise Excel, pending vision+PFT PDF, ADH0136 vision, 16 summaries without letterhead, tentative bill v2, agency list (check-up done), live draft preview PDFs.
- Open: Direct Payroll 20488 + 11170 only PFR (no exam saved) – owner to decide; 20558 nothing done.

## 19-12-2026
- **LIVE (7672d9b, backup 09-59-28 before push):** P0 cost – live lists every 8 s while used, 60 s after 10 min untouched, paused after 60 min with "Paused to save cost – tap anywhere"; never paused on the camp laptop or with "Keep live (wall screen)"; camp laptop logins every 5 min (owner), splits when changed. Tests: screens 12/12, offline camp 59/59, unit 614.
- **LIVE 19-12 evening – quotation billing** (owner "push"): CRM backup `D:/Vyora-Backups/vyora-crm-backup-2026-12-19T12-46-02.json.gz` → CRM migration 20261219000000 applied (+ backfill: old invoices agency amount = total) → CRM main 027108a, OHC main 87c64aa. Billing setup permission now only Super Admin + Admin (removed from Accounts, OHC Unit Head). One invoice per camp in the company name with agency sections; done = charged; package full rate if any part done (waiver by Admin/SA); "Paid by company" section (Zinc); list rate / discount; camp quotation optional. Tests CRM 59, OHC 619. **Next: enter the real company quotation in CRM → Client → Billing.**
- AJC0023 (Atladra): lab tests removed at reception by mistake – Super Admin added them back (normal, not extra).
- Lab Not processed: owner's 15 kit numbers – only 397518474(FL) = AMAE015 found; 14 not in the system → waiting for emp codes from the lab sheet. Nothing marked.

## Done before 01-12
Security (Phase 1) · camp flow, UHID, same person across companies (Phase 2) · all desks, lab reading, attach-later (Phase 3) · Office Doctor cockpit, signatures, specialist sign-off · A4 summary, health card, client Excel, combined PDF, camp ZIP, camp completion · phone-friendly pages · Lists & Content · email to clients (code; provider not chosen) · 30-11 fix round · zero-internet camp server.

## Done on 01-12-2026
Camp database starts with pg_ctl (no extra windows) · camp laptop fresh-install fixes + `CAMP_SERVER_GUIDE.md` + `npm run camp:package` · Cloudflare R2 file storage · cloud PDFs on Vercel · 4 MB upload message · live-data rehearsal on a Neon copy · Vercel trial.

## Done on 02-12-2026
| Area | What was done |
|---|---|
| **Go-live** | Live DB 0001→0025 (287 steps, nothing lost: 1,592 visits, 9 camps, 5 clients); Super Admin created; Production settings; new code on `main`; live smoke test; old default accounts off; duplicate Vercel projects deleted; old leaked DB password rotated; rehearsal branch deleted; Deployment Protection = Standard |
| Live desk lists | All stations refresh every 8 s by themselves (proven 7.4 s Reception → Nurse) |
| Phone & app | Top "saved" card (neon green), return to top after save, admin page scrolls, name/Sign-out bar own row, Back button never shows login, installable app (full screen) |
| Recycle Bin | Delete client/camp (Super Admin), restore 30 days, erase after 30 days – migration 0024 |
| Client HR dashboard | `/hr` + HR Messages inbox (red badge) + contact details |
| Test categories | 0025 fixed live tests all showing as "Pathology → Blood Test" |
| Security | Download watermark, security headers, branded error pages with reference codes (no program details shown), old start page replaced by redirect |
| Vercel storage | All PDFs in one function (cloud Chrome ×1 instead of ×3) |
| **Heavy-load test** | 6 camps / 4 companies / 55 logins at once → 0 errors; fixed sign-off serial clash, slow logins (bcrypt → scrypt, passwords upgrade on sign-in), UHID taken last inside check-in, duplicate errors logged. Report: `D:\Vyora-Load-Test-Report-02-12-2026.pdf` |
| Source ZIP | `D:\Vyora-OHC-System-Source-02-12-2026.zip` (no secrets, no patient data) |
| **Handover docs** | 33 files in `docs/production-handover/` (overview, architecture + diagrams, database, API, roles, SOPs, offline camp, sync, deployment, env vars, backup, DR, security audit, privacy, testing, known bugs, troubleshooting, costs, manuals, developer handover, monitoring, changelog, roadmap, clinical audit, incident response, account inventory) |

## In progress 03-12-2026 – "Tests per employee" (branch `feature/tests-per-employee`, NOT live, not pushed)
| Part | What |
|---|---|
| 1 | Migration 0026; each test "for everyone" or "selected only"; per-person plan; change log (who/why, EXTRA); blood group declared vs lab (mismatch flag) |
| 2 | Client Manager switch + print-DOJ option; reception tags; "Tests for this person" panel; HR "Request test change" → Vyora approves; client Excel "Not advised" + Test_Counts sheet |
| 3 | Excel Converter `/camps/converter` (client files in any layout → Vyora standard sheet; runs in the browser) |
| 4 | Converter word fix (Audiometry no longer picked SGPT); request inbox on Coordinator screen |
| 5 | Date of joining printed on summary + card only when the client option is on |
| Tests | 368 unit · 386/386 regression · 29/29 feature checks · real Ekalbara files: 1,149 people imported, every test count exact |

**Excel Converter v2 + shift monitoring (branch only, one update with tests-per-employee):** DONE – engine; 5-step converter screen (files → sheets & columns → review → people → counts & import); import straight into the camp (exact tests per person, "only listed" for permanent staff, client rule "X-ray also means PFT", NOCODE-C07-0001, contractors auto-created, employee type, duty shift, Zinc special container); saved conversions (30-day auto-delete); review Excel. Shift-wise monitoring (1st / 2nd / Night / General, editable): switch per client (Super Admin / Admin / Coordinator), reception picks shift, shift view on Coordinator, client HR, /shifts. Super Admin gives "Excel converter" / "Shift monitoring" per user. Migration 0027. Real Atladara files imported to a test camp: contract 523 (X-ray 109, PFT 109, audio 76, zinc 36), permanent 71 (X-ray 63, PFT 71), 0 rejected. Tests: unit 400, converter+shifts e2e 36/36, tests-per-employee 29/29, regression 386/386. Also DONE (03-12 evening): any staff on any non-doctor desk (Coordinator), PFR follows its desk (box, card, Excel column), age + sex + shift strip on every desk, xlsx 0.20.3 (security), own Excel through Pre-Registration ('Check-up' = Only listed tests, Employee Type, code-less rows → NOCODE), converter forces the 'not in master' choice. Tests: unit 400, converter/shifts e2e 50/50, tests-per-employee 29/29, regression 386/386. Demo `D:/ohc-manual-test` on `8c37169` (demo DB 0027). Also DONE (03-12 night): camp-based staff access (0028: assign staff to camps, End duty, Allow again, camp completed blocks sign-in; Super Admin switch, off by default; approvers Coordinator/Admin/SA + 'Staff access approval'), doctors can no longer add/remove tests, template has the camp's test codes. Sample own-Excel file: `D:\Vyora-Samples\Vyora_Own_Excel_Sample.xlsx`. Tests: unit 408, camp access 24/24, converter 50/50, tests-per-employee 29/29, regression 386/386. Demo on `c52edde` (demo DB 0028). 04-12 afternoon: package change → running camp (ask each time; who gets it chosen by Coordinator / Admin / Super Admin), desk uploads (clear choice + required + named "Photo / file upload" fields), Admin edits desks & samples, specialist sign-off hints (doctor must be chosen per client / camp). 04-12: camp laptop database is brought up to date on every start (0026-0028) – proven on an "old laptop" DB and the offline camp rehearsal 40/40 (new fields travel both ways). **Left:** owner tests the demo → on approval: backup, 0026 + 0027 + 0028 on live, merge to main, one push; camp laptops get the new package.

**04-12-2026 16:04 – v1.0.0 ready (branch, tag `v1.0.0`):** B1 Admin → Users shows each person's camps (+ camp / ✕) · B2 camp report ZIP in parts of 100 (MRD, HR and the emailed client link) · B3 `CHANGELOG.md`, test helpers moved to `scripts/test-env` (`fresh-run.sh`, `start-ci.mjs` …). Tests: unit 417 · regression 386/386 · tests-per-employee 29/29 · converter 54/54 · camp access 24/24 · package/desks/users/ZIP 30/30 · camp sync 48/48. **Waiting on owner:** clean old Vercel deployments in the dashboard (no Vercel login on this PC), then say go → backup of live, 0026–0028 on live, `main` fast-forward + one push, live smoke test.

**04-12-2026 17:05 – v1.0.0 LIVE.** Live backup `D:Vyora-Backupsyora-backup-neondb-2026-12-04T11-20-37.ndjson.gz` (33 tables, 5,564 rows) → 0026 + 0027 + 0028 on live (4 new tables, nothing lost: 1,596 employees, 12 camps, 6 clients, 8 users) → `main` fast-forwarded + one push → Vercel build ready in ~2 min → read-only live check: Super Admin sign-in + 11 screens OK, Users page shows Camps. Vercel cleanup: 31 old deployments deleted (kept live alasewqk7-era + 1 linked preview); PC signed out of Vercel. **Next:** camp laptops get the new camp server package (`npm run camp:package`); owner tries v1.0.0 on live; then the later list.

**05-12-2026 00:33 – built, NOT live yet (waiting for owner "go v1.1"):** two-step login for Super Admin / Admin (Admin → My security; lost phone → second Super Admin "Reset 2-step"; camp laptop asks for the code too) · uptime alerts (GitHub every 15 min + database 4×/day, /api/public/health) · Camp laptop package page (Super Admin download, private 10-minute link) · PFR with PFT made clear (Client Manager PFT card "PFR with PFT: Yes / No"; rule unchanged) · fonts bundled (laptop builds offline) · old test script no longer sources env files. **Offline package made and proven:** `D:Vyora-Camp-PackageVyora-Camp-Offline-v1.1.0-2-gb870a03.zip` (365 MB) – fresh folder, internet blocked → READY (rebuild with `npm run camp:package:offline` after the next commit). Go-live steps for v1.1: backup → 0029 on live → push → upload package (`scripts/ops/upload-camp-package.mjs .env.vercel-production <zip> --allow-live`). Tests: unit 434 · regression 386/386 · two-step 28/28 · package 30/30 · per-employee 29/29 · camp access 24/24 · converter 54/54 · offline rehearsal 48/48. Demo on ced6b94 (demo DB 0029).

**05-12-2026 – v1.1 LIVE** (two-step login, uptime alerts, camp package page, PFR clarity; 0029 on live; backup D:Vyora-Backups 05-12 00:35). **Live data cleaned** (owner choices): 3 demo logins off, 2 Schaeffler test camps → Recycle Bin, 5 old test clients erased for good (1,592 visits). **Built, waiting for owner OK to push:** Settings menu group, Exit desk duty, new Tests & OCR page, modern Staff list, Recycle Bin erase fix (missed camp staff / converter tables). Tests: unit 436 · regression 386/386 · camp access 33/33 · two-step 28/28. Demo on dc41754 minus last button fix. **Waiting on owner:** PFT machine brand/software (integration), Zoho app password, upload of offline package (needs OK).

**05-12-2026 night – LIVE is a clean slate for the first real camp (06-12):** 0 camps, 0 visits, 0 person records, Recycle Bin empty, UHID counter reset (first UHID tomorrow = no. 1). Kept: client Schaeffler India + its package + 34 agencies, 13 staff logins (3 demo ones off), tests / lab ranges / settings, audit history. Live = `main` @ `c2c1121` (Settings menu, Exit desk duty, Tests & OCR page, Staff list, uptime + morning database wake-up 06:30–08:30 IST Mon–Sat; Neon stays FREE – never keep it awake all day). Backups in D:Vyora-Backups (last one before the clean-up: 05-12 02:21 IST).

**07-12-2026 21:25 IST – LIVE (owner "go live"): after the first real camp (05-12 Silox Atladra, 399 checked in).** Backup first: `D:/Vyora-Backups/vyora-backup-neondb-2026-12-07T15-47-40.ndjson.gz` (37 tables, 18,011 rows). 0030 + 0031 on live in ONE transaction – row counts identical before/after (615 people, 899 results, 3,125 desk records, 2 camps, 3 clients, 16 users, 70 agencies). Code `7eb5fbf` pushed to `main`; new Vercel build served from ~21:25 IST. Contents:
- Lab queries answered (`D:\Vyora-Exports\Lab_Query_Answers_7-12-2026.xlsx`; kit check `Sample_Check_…xlsx`). Kit-scanner fixes discussed, **not built yet** (kit rule / range, confirm step, shared-number block, urine by main number, save check).
- **Check-in slip** on thermal printer (80/58 mm, laptop USB or Android RawBT): UHID barcode, desks to visit with tick boxes, phlebotomy tests, kit-sticker box; auto-print + Reprint; parts switchable per client (Client Manager).
- **Reception adds agency** with "already present / similar name" warning; camp laptop now sends new agencies too.
- **HR:** "Pending at" desks per person, desk + agency filters, Excel; new **Agencies** page; **HR edits details** (Super Admin switch per client → direct, logged; off or report signed → request, Coordinator / Super Admin approves; HR test changes direct when switch on).
- **Converter zinc guard:** a per-person test column on a "for everyone" test stops the import ("Make selected only" / "Keep everyone"). Silox cause: zinc was "for everyone" in the camp → 597/613 got zinc.
- **Added desk upload made optional → "apply to all?"** (marks old "report pending" results complete). Live Silox vision desk: 318 results still "report pending" – owner can clear them now: Settings → Desks & Samples → "Mark complete (no upload)".
- 0030 reworked to the live card codes (SRV_FIELD_EXAM / SRV_OFFICE_REVIEW, no duplicates) + blood group. New migration **0031** (slip settings, HR edit switch, detail requests). Demo DB has 0030 + 0031.
- Offline package fresh: `D:\Vyora-Camp-Package\Vyora-Camp-Offline-v1.1.0-12-g9a53471.zip` (before today's code). Owner's laptop runs it; demo camp downloaded. Found: camp-server screen wipes the typed address every 30 s; ZIP needs `tar -xf` (Explorer "invalid"). Load test (1500 people on the laptop) moved to 08-12 – camp "LOAD TEST Laptop 1500" ready in the demo.
- Tests: unit 463 · new features 52/52 · regression 386/386 · per-employee 29/29 · camp access 33/33 · package 37/37. Not yet re-run: offline camp rehearsal (agency upload) – do with the laptop test.

**Next session:** start with `NEXT_SESSION_START.md` (short handover).

## Pending
**Owner – do first (security & ownership)**
1. Move secrets to a password manager; delete `.env.golive` and `.env.vercel-production` from this PC; change the Super Admin password.
2. MFA on GitHub, Vercel, Neon, Cloudflare; add a second trusted admin on each; create a second Super Admin in Vyora.
3. Vercel: ~~delete old deployments~~ DONE 04-12 (31 deleted); still: Deployment Retention (Preview shortest), optional "Ignored Build Step" (build only `main`).
4. Neon: reset password on `pre-golive-backup` (keep ~2 weeks, then delete).
5. Decide: delete old project `vyora-camp-system`; Vercel Pro + paid Neon before several camps a day.
6. Live: fill Contact details (HR Messages), delete dummy clients/camps (Recycle Bin), create real staff logins, reinstall the app from the live address.
7. Provide: Neon plan/restore window, email provider, record-retention period, incident contacts (docs 28.5).

**Claude – next (needs owner approval)**
8. ~~Offline-sync blood-group overwrite~~ – DONE 04-12 on the branch (online Lab / Office Doctor changes are kept; refused Lab save no longer changes the blood group).
9. ~~Camp laptop copying admin / client password data~~ – DONE 04-12 on the branch (offline rehearsal 48/48).
10. ~~Move scratch test scripts into `scripts/test-env`~~ – DONE 04-12 (start-ci, fresh-run, camp-old-db, speed-lists, start-camp-test).
11. ~~Restore drill~~ – DONE 04-12 (scripts/ops db-backup / db-restore, guide BACKUP_AND_RESTORE.md; test DB 18,398 rows restored + verified). Owner: monthly backup to a second place (see guide); check Neon history retention.
12. ~~Camp ZIP in parts~~ DONE 04-12 (live); email provider set-up (owner chooses the provider). (Faster MRD + Lab lists – DONE 04-12 on the branch: 30× less data per refresh; Lab selected-only bug fixed.)
13. Uptime monitoring / error alerts; MFA for Super Admin in the app. (`xlsx` updated to 0.20.3 – done.)
14. ~~Version tag v1.0.0 and changelog~~ – DONE 04-12 (CHANGELOG.md; add a section with every live update).

**Zero-internet camp – remaining**
15. Full offline pen-drive package; test on the real laptop + router (owner to buy: 16 GB laptop + Wi-Fi router with battery).

## Needed from owner
Password manager + MFA · second admin · hosting plan decision · email sender · camp laptop + router · Lal PathLabs CBC + urine report sample.

## Rules learnt today
Push only to `main` and in batches (each push = a Vercel build) · never protect the production domain in Deployment Protection · never `source` env files in bash (test tools fell back to live once – guarded now).

## Running on this PC
* Demo `D:/ohc-manual-test` (on branch commit `c52edde`, demo DB at 0028): http://localhost:3000 · phones https://10.28.115.113:3443 (running)
* Camp server (own copy `D:/ohc-camp-server`, older version): http://localhost:3200 – holds **LOAD TEST Site A** (not running now)
* PC address changes with the hotspot – check with `ipconfig`.


## Done on 08-12-2026 – client report delivery (Silox Atladra)
| Area | What was done |
|---|---|
| Bulk Report Upload | Super Admin page + Lab/Diagnostics buttons: client → camp → station → select PDFs → Analyze → matched / conflict / unmatched / duplicate → Approve & Upload; matching by kit / UHID / employee code (+ name check); count boxes filter; person search; "Already saved" box |
| Report status per employee | Every employee × client-recommended tests ✓/✗ (Zinc separately), Excel; click a test box → only people missing it |
| Live data | Zinc corrected to the client's 36; 243 lab results attached; 12 people (blood collected, client list had only X-ray+PFT) got the standard lab tests (owner OK, backup `vyora-backup-neondb-2026-12-08T12-12-56`) |
| Open | Lab still owes Zinc for 23 people (2 had no Zinc sample); ~14 conflict rows to tick by hand; X-ray/PFT/Audio reports not uploaded yet |

## Done on 09-12-2026 (all LIVE, `main` @ `600933e`)
| Area | What was done |
|---|---|
| Phlebotomy | Old flow scan → tick → Confirm; big **LOCKED ✓ / NOT LOCKED – no internet** screen + spoken name and kit; any kit format (UHID / employee code refused; 9-digit rule optional in Samples); tube sticker of another person's kit blocked; offline: kit locked on the phone, no second entry, orange list + Send now, red alarm + voice if refused later |
| Reception | Only the client's tests, grouped by desk (lab = one group); receptionist read-only + Request change; Coordinator only within camp tests (+ pre-approved extras); Super Admin any test – enforced on the server |
| Desks | Re-entry after coordinator unlock saves without the hidden Mark As Arrived (server re-check); desk "takes over a test" (PFR desk ← Peak Flow): running + new camps, imports, check-ins |
| Offline camp | Pen-drive auto-copy (camp server screen); one refused row is held, rest sent, Camp finished blocked until fixed; camp-day powers (Super Admin pre-approves extra tests + desk moves, coordinator uses them on the laptop, sent to main); save queue timeouts + faster resend; package downloadable from Admin → Camp laptop package |
| Coordinator | Thermal slip printer On / Off / Client setting per camp (client switch in Client Manager); **Staff work report** (who did how many people per desk/day, per hour, Excel) |
| Demo | `D:/ohc-manual-test` on `600933e`; "DEMO Annual Health Camp" has 50 pre-registered fake people (OFFDEMO001-050, Zinc for 010/020/030/040/050), demo logins `…@test.vyora.local` / `Demo@1234`; list `D:\Vyora-Exports\DEMO_Offline_Camp_PreRegistered.xlsx` |


## Done on 10/11-12-2026 (all LIVE, `main` @ `e0dd916`)
| Area | What was done |
|---|---|
| Reception | Ticks pre-filled from the pre-registration sheet / client plan; **receptionist may tick / untick within the camp's tests** (owner reversed the 09-12 read-only rule); outside tests = Super Admin |
| Camp laptop logins | Admin logins copied too (Super Admin stays online); logins refreshed from live every 5 min when online; two-step secret not sent (laptop = password only) |
| Phlebotomy | Scanner's extra trailing digit removed (9-digit mode or the camp's kit length learnt from saved kits), shown on screen, also offline |
| Slip | Client setting "Print directly – no print dialog": Android → RawBT app (ESC/POS), laptop/PC → `Vyora Reception (direct print).cmd` (Chrome --kiosk-printing, default printer); 80 mm recommended |
| Vision desk (live data) | "Vision Screening_ Computerized" + Distance R/L (6/12+ abnormal) and Near R/L (N10+ abnormal) – applied 11-12 with audit entry |
| Excel converter | Never auto-picks a camp that already has people; people count per camp + warning; "+ New camp (second camp / another site)" inside the converter |


## Done on 12–14-12-2026 (all LIVE, `main` @ `d59d1cb`, pushed 14-12 ~17:20 IST)
| Area | What was done |
|---|---|
| Ekalbara kits (11/12-12 camp) | Read-only check of live data + bag / tube-rack photos → final list `D:Vyora-ExportsEkalbara_Kits_FINAL_11-12Dec.xlsx` (21 rows: camera mis-reads with 12-digit kits, kits never locked, different barcode scanned, 3 tubes not in Vyora). Nothing changed in Vyora – fixes via Request Coordinator Unlock. Mis-read pattern: real kit = first 8 digits + (last digit − 1) of a 12-digit `…1 50X` value |
| Atladra reports | Status on 14-12: 488 checked in, 142 fully ready for the office doctor, 154 missing one item, 0 signed |
| **Spectacles tag (live data)** | Backup `vyora-backup-neondb-2026-12-14T10-23-20` → "Have spectacles?" removed from the abnormal list on 253 vision records (old desk setting until 07-12); all 253 now normal; audit DESK_RESULTS_CORRECTED |
| **Auto ophthal report** | Added desks with value fields (e.g. Vision Screening_ Computerized) get a generated A4 page: title "VISION SCREENING REPORT (OPHTHALMIC)", values table (abnormal in red), findings, signature of the assigned specialist; machine reading attached behind it; works without an uploaded file |
| **Bulk sign** | Specialist screen: "Sign all ready (N)" per group (PFT / Audio / Ophthal / desks), confirm + progress; reports without a file skipped |
| Printing | Camp printed via system → RawBT app by hand; owner has a Helett pocketPOS Lite (not yet set up for direct print) |
| Tests | unit desk-report 2/2 + tsc clean; ophthal flow tested on the demo (6 sample results) |

**Owner to do on live (Super Admin):** specialist rules PFT → Pulmonologist, Audio → ENT, Vision Screening_ Computerized → Ophthalmologist; assign the specialists to the Atladra camp (or Silox client default); each specialist draws a signature + SA approves. Once assigned, office doctor sign-off waits for the specialist.

## 15-12-2026 – CRM / ERP billing (Phase A, CRM only – NOT live, OHC untouched)
CRM = `D:yora-careos` (now in Git, own repo, no remote). Owner decisions: company pays split agency-wise · package per person + extra tests · CRM bills, HR sees/disputes in OHC · GST tax invoice + Tally export.
| Built (local) | What |
|---|---|
| Client billing setup | GST taxable/exempt + rate + SAC + place of supply, payment terms, packages (per employee type, included OHC test codes), extra test rates, agencies (Direct Payroll) |
| Camp workload | Per-person list (OHC later / Excel now, template), same list never counted twice, agencies auto-created, agency-wise preview |
| Invoices | Draft → approval → issued (VYR/INV/FY/0001; proforma VYR/PI), DB locks issued invoices, PDF (tax invoice / bill of supply + person annexure), annexure Excel (sheet per agency) |
| Money | Credit/debit notes (VYR/CN, VYR/DN), payments with TDS, PAID automatically, receivables ageing, revenue/contribution, Tally XML (sales, notes, receipts) |
| Disputes | Per invoice / agency / person, conversation, accept (auto credit note) / part / reject / withdraw |
| Tests | unit 41 · flow test on local Postgres 8/8 · browser 31/31 · lint 0 errors · build OK |
Local run: CRM http://localhost:3100 (admin@crm.local / CrmAdmin@2026) on local Postgres :5499 (embedded PG in scratchpad). The CRM `.env` Neon (ep-sweet-queen) was NOT touched.
**Next (Phase B, needs owner OK):** OHC → CRM camp workload push (signed API) + HR "Billing" tab in OHC (invoices, annexure, raise dispute). Then Phase C: CRM deploy (own Vercel + Neon). GST exemption → owner's CA.

### 15-12 evening – invoice PDF in OHC design + Phase B (OHC ↔ CRM link) – LOCAL / DEMO ONLY, nothing live
| Part | What |
|---|---|
| Invoice PDF | Same look as the OHC A4 summary: letterhead (logo, Reg. Office, CIN, navy rules), bordered tables, stamp + signatory (uploaded in CRM Settings), footer ph/email/web; "no letterhead" version for pre-printed paper; Arial-compatible font bundled |
| Link | Signed calls (HMAC + 5-min timestamp), shared secret: OHC `CRM_BASE_URL` + `CRM_INTEGRATION_SECRET`, CRM `OHC_INTEGRATION_SECRET`; off when not set. CRM client ↔ OHC client via Billing setup "OHC client id" |
| OHC | Coordinator screen "Billing" panel (Super Admin / Admin): Send to billing (checked-in people, agency, employee type, package, tests done = planned minus NA/SKIPPED desks; same list = no double count) · HR dashboard "Billing" tab: invoices, agency-wise charges, person list + search, PDF / agency-wise Excel, raise / reply / withdraw queries |
| CRM | /api/integration/ohc/* (workload, invoices, invoice, file, dispute, dispute-message, dispute-withdraw), creates the CRM camp from OHC; one open query per person/agency/invoice; credits never exceed what was billed |
| Tests | CRM unit 44 + flow 9/9; OHC billing-link 3/3; two-system browser test 19/19 (demo ↔ local CRM), other company's HR refused |
Branches: OHC `feature/crm-billing-link` (not pushed). CRM `D:yora-careos` commits to 2e25b04. Demo `D:/ohc-manual-test` on dd9b78b (demo DB: + hr-steel@test.vyora.local and hr-other@test.vyora.local / Demo@1234).
**Before live (owner OK each):** Phase C – CRM on its own Vercel + free Neon, secret in both, set OHC client id per client; then merge branch → main (no OHC DB migration needed).

### 15-12 night – owner follow-ups (local / demo only)
- No manual entry: "Send to billing" sends every checked-in person; CRM makes the invoice.
- CRM Billing setup: **Agency-wise split on/off** per client (off = one combined bill; person list still shows each agency). Migration 20261215010000 (CRM only).
- OHC: **Not attended – agency-wise** list (never checked in) with search + Excel: HR Agencies tab (own company), Coordinator screen (Super Admin / Admin / Camp Coordinator). Demo check: 50 not attended = DB.
- Kept connected (owner 15-12: no merge). **Client picker**: CRM Clients → "Add from OHC" (creates the CRM client from the OHC company, already linked) + OHC company dropdown in Billing setup (no ids). OHC Admin → **"Open CRM (billing)"** (Super Admin / Admin). New env: CRM side OHC_BASE_URL; OHC side optional CRM_PUBLIC_URL. Test 7/7.

## 16-12-2026 – Specialist sign-off fix (branch fix/specialist-sign from live main, NOT pushed)
- Live finding (read-only): doctor@ohc.com (CIH) signature approved 15-12 22:00, allotted Atladra PFT / Audio / Vision computerized, 0 sign-offs. Cause: the specialist screen read the signature status only on first open; its live refresh never re-read it, so after approval the open page (installed app) kept saying "waiting for approval". Work-around until pushed: sign out and in.
- Fix: re-read signature on every refresh and before refusing Sign / Sign all. Admin may allot ANY specialist doctor to any ticked test (one doctor for PFT, Audio, Vision, X-ray, ECG, added desks); matching specialty listed first; the doctor's own specialty is printed.
- Tests: unit 533, regression 391/391 (specialist flows incl.), demo bug flow 2/2. Atladra Audio: 44 results have no report files yet (not signable until uploaded).
- Also on fix/specialist-sign (16-12): doctor SEES before signing (nurse vision values + Preview report page for nurse vision and computerized vision); nurse vision listed / required only when values recorded; queue loads in ~2 s (was minutes: per-person queries); professional signature block (no border box). Regression 391/391, demo 6/6.

## 16-12-2026 – Reports v1: date-wise sample collection (LIVE 16-12)
- /reports (Super Admin, Admin, Coordinator; link on Coordinator screen) + HR dashboard Reports tab (own company). Per camp: day-wise checked in / blood / urine / Zinc etc / other samples / kits / handover; totals needed vs collected; agency-wise per day; phlebotomist-wise (staff only); handover batches (names staff only); not-handed-over and blood-not-collected lists; Excel; one-page letterhead PDF (/print/collection). HR never sees phlebotomist / rider names.
- Tests: unit 541, regression 391/391, demo 9/9 (counts = DB, HR without names, other company refused). No DB change.
- 16-12 later: Reports made professional (same branch): filter bar (client, camp or ALL camps, camp-day from–to, search) on every report; Tests & desks tab = card per test/desk from data (incl. Super Admin desks) with done / report pending / pending / NA + progress, every number opens WHO (search, Excel); collection tab + PDF follow the filters. Demo 11/11 (X-ray pending 21 = DB). Picking a camp does not fill its planned dates (camps run past them).

## 16-12-2026 16:36 IST – Bulk upload: walk-ins / no desk result (LIVE 16-12)
- Live problem: people who did PFT / X-ray / Audio on camp day but had no result saved at the desk (walk-ins, test not in their list) were not listed in Bulk Report Upload, so their reports did not attach.
- Fix: Bulk upload now lists every checked-in person of the camp (waiting · no result yet · already done). A matched report for "no result yet" creates the result (COMPLETE, file linked, desk completed); if the test was not in their list it is added and logged ("Test done on camp day; report added later (bulk upload)"). Existing reports are never overwritten. Desks with required typed values and the lab are excluded.
- Tests: unit 535, regression 391/391, demo: 4 people uploaded OK (walk-in PFT, Audio in list, test-not-in-list Audio, X-ray); final runs 18/18.

## 16-12 18:01 – Instant check-in slip (branch feature/instant-slip-print, NOT pushed)
- Owner: slip must print the moment the UHID is made, no preview, no RawBT opening; phone (Bluetooth / USB) + laptop USB, offline too; no new setup screen.
- Built: phone order = **Vyora Print app** (own Android app, Bluetooth, background service on 127.0.0.1:18089) → USB printer (Chrome WebUSB; first time Chrome asks "Allow?" from the "Print check-in slip" button) → RawBT. Laptop = existing "Vyora Reception (direct print)" shortcut (printer = Windows default). Uses the client's existing slip settings (Print directly ON, paper 58/80).
- App: source `android/vyora-print/` (plain Java, build.sh, no Gradle); tools D:/Vyora-Android-Build; signing key D:/Vyora-Secrets/vyora-print-release.jks (+.pass) – keep, needed for every update. APK at /downloads/vyora-print.apk (login needed).
- Tests: unit 553 (7 new), regression 391/391, slip 52/52, real app server code driven from Chrome 4/4, APK download (login only) OK. NOT yet tested on a real phone + printer.
- 16-12 evening: Vyora Print 1.1 (Android 12+ test-print permission bug fixed). **Vyora Print for Windows** (windows/vyora-print, C# with the built-in .NET compiler): USB thermal printer straight from the PC – no driver, no admin; reception tries it first on laptops. Real paper printed on the owner PC (USB 6868:0200) from a demo check-in in 4.3 s. Download public/downloads/vyora-print-pc.zip (Install Vyora Print.cmd adds it to Windows startup). Owner phone test: slips went through the Android print dialog because the client had Print directly OFF (demo clients now ON).

## 16-12 19:10 – LIVE data fix: Silox Atladra computerized vision (owner instruction)
- Backup first: D:/Vyora-Backups/vyora-backup-neondb-2026-12-16T13-31-10.ndjson.gz.
- 309 of 409 results got distance R/L 6/6 + near R/L N6 (only: no spectacles, no eye finding, no values yet); one transaction, 309 audit rows (DIAGNOSTIC_VALUES_BULK_FILLED, old + new values). No doctor / specialist vision sign-offs existed.
- 100 NOT filled (spectacles and/or findings incl. "LE – no vision", "RE low vision", myopic, presbyopic, pseudophakia) – list for the owner: D:/Vyora-Reports-Silox/Atladra-vision-NOT-filled-16-12-2026.csv (names – never commit).

## 16-12 19:10 – Compact check-in slip (LIVE 22a981c)
- Owner photo: 58 mm printer printed the 80 mm layout broken. New printer layout always 32 columns (58 and 80 mm), UHID double height only, desks in 2 columns, short test names, corner-marked sticker area, no footer. Printed on the owner's USB printer. Unit 556.

## 16-12 21:46 – One-click sign-off + Print centre (LIVE b3d02d8, pushed 16-12-2026 21:59)
- **Sign normal reports** (Office Doctor page): ready / manual verify / not ready / signed with reasons; doctor signs all normal ones FIT (remarks empty) through the same rules as a manual sign-off, re-checked on the server; batch audit FITNESS_REVIEW_ONE_CLICK. Minor flags = Super Admin list (add / change / remove; default empty). Exam text = normal only if it is the template text or a plain normal word.
- **Print centre** (/print-centre, sidebar): client / camp or all / date range / search; Print pending · Printed · Not signed · All; sets per employee in order Summary → Lab → PFT → Audio → X-ray → ECG → Vision → other desks, or chosen parts only; many in one PDF (files of 50); printed = recorded on download (who, when, parts, count). Staff only (HR refused). Report order of the per-employee PDF / camp ZIP changed to the same order.
- Live: backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-16T16-24-51.ndjson.gz, then migration 0033 (report_prints) applied, then code pushed.
- Tests: unit 575, regression 391/391, slip 52/52, demo: one-click 7/7, flags + print centre 9/9.

## 17-12 15:36 – Sign-off + print fixes (LIVE 88f6f05, pushed 17-12-2026 15:43)
- Final sign-off: **Reports pending** tab (report not attached / specialist not signed / lab incomplete / test not done, with reasons; Sign off) – To sign has only signable people; whole-camp check ~3 s for 201 people.
- Client switch **"Final sign-off allowed when a test was not done"** (Client Manager, migration **0034**): only not-done tests are skipped → "Signing with blanks: …"; summary prints a BLANK for not done / report pending.
- **Lab reports missing in print sets** = all 404 live lab PDFs are protected → pages came out blank; now decrypted first (@cantoo/pdf-lib), also for specialist stamping. Proven on live files in memory (0 chars → full text).
- Print centre: **Print** (printer dialog) or **Download**; **Remove from printed** (one / many) with required reason (audited).
- Summary: normal size kept; when it does not fit, **page 2** gets letterhead + employee details (exam date, client, agency, serial, UHID, name, emp code) + "continued" + signature + footer; no stray blank page. Fit runs after React loads (hydration safe); PDF maker waits for it.
- Health card prints measured desk values (PFR 450) instead of "Normal".
- Live: backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-17T10-11-22.ndjson.gz, migration 0034 applied, code pushed. Tests: unit 586, regression 391/391 (test now uses a real PDF), slip 52/52, demo 8/8 + pending list 7/7.
- Next: header & footer settings per document (image or text+logo, one design for all clients).

## 17-12 16:29 – Summary one-page rule (LIVE 5390b17)
- One A4 page with sign + stamp whenever it fits; slightly long reports shrink (max to 85 %) and stay one page; only if still too long → page 2 (letterhead + employee details + "continued"; sign + stamp once at the end). Demo camp: 28 people = 28 pages (3 shrunk to 91–98 %). Code only, no DB change.

## 17-12 17:22 – Live slowness fixed (LIVE 7b37782)
- Cause: sign-off "Reports pending" check ran buildSummaries for the whole camp every minute; buildSummaries downloaded the doctor's signature once PER SIGNED PERSON (Atladra 506 people: 20 s per check). Fix: signature read once per call, check only unsigned people, refresh every 3 min while visible. Atladra: 20.2 s → 2.4 s (summaries 19.8 → 3.1 s). Regression 391/391.

## 17-12 18:14 – Print Centre ZIP + Print Vendor login (LIVE 1067120)
- Download ZIP: one PDF per employee, folder per agency (and per camp when several), named UHID_EmpCode_Name.
- Role **PRINT_VENDOR** (migration 0035: enum value + users.print_client_ids): Print Centre only, ticked clients only, pages watermarked "For printing only – <vendor> – date", marks "Printed by … (print vendor)", cannot remove from printed. Super Admin creates it in Staff & Security.
- Backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-17T12-41-15.ndjson.gz → 0035 applied → pushed. Tests: unit 586, regression 391/391, demo 9/9.

## 17-12 20:00 – Final Review concurrency audit (no code change) + Lab report handover (LIVE 17-12 20:55)
- Audit report: D:/Vyora-Audits/FINAL_REVIEW_CONCURRENCY_AUDIT.md – root cause = devices collide on the same "next" patient (5 devices sign no more than 1), heavy dashboard open (105 statements, pending check ×3), no index on diagnostic_records (536 M rows scanned on live), 8-s polling keeps Neon awake (CU-hours 85 %). Fixes proposed, waiting for owner approval + Neon screenshots. Local perf DB: camp-data-perf (port 5545).
- Lab report handover (hard copy): Laboratory → "Report handover (hard copy)" – scan kit barcode on paper report (phone camera or typed), RECEIVED / ALREADY / NOT FOUND / OTHER CLIENT, pile tag camp location → agency, piles with counts, Pending / Received (Excel), batches (close, print), undo with reason. Migration **0036** (2 new tables). Demo 16/16, unit 589.

## 17-12 20:55 – Bulk upload all camps + print-cancel fix + lab handover LIVE (owner PUSH, `c577f3c`, deploy confirmed)
- Bulk Report Upload (all desks): Camp = **All camp locations** – people of every camp of the client matched together; each report saved to the employee in their OWN camp (same server checks per camp; a camp in zero-internet camp mode is refused per row). Camp column (colour tag) + camp filter + Excel column; picker shows the camp next to each person; name only in two camps = "Same name – verify" (never automatic); same employee code in two camps (repeat camp) → the camp where the report is still missing, missing in both → staff choose. Report status box per camp.
- Print Centre bug: building the PDF / ZIP marked people printed even when the print dialog was cancelled. Now the file is built without marking; after print / download the screen asks "Printed OK?" – only OK marks them (vendor too, audit REPORT_SETS_PRINTED with confirmed). Server only marks signed reports of the user's own camps.
- Backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-17T15-14-08.ndjson.gz (43,364 rows) → 0036 applied on live → merged + pushed. Tests: unit 598, demo all-camps 16/17 (the 1 = demo camp in camp-server mode, correctly refused), print-confirm 6/6, lab handover 16/16. Full regression NOT run (uses Neon CI hours).
- Guide: D:/Vyora-Guides/LAB_REPORT_HANDOVER.md
- Live backup tool: use LIVE_DATABASE_URL from .env.golive via a temporary scratchpad settings file (deleted after) – .env.local login is refused now.
- Demo D:/ohc-manual-test on `50faf14` (= live code), demo DB has 0036. Next: owner approval of audit fixes; header & footer settings per document.

## 18-12 10:15 – Print Centre master ZIP (owner PUSH)
- ZIP stopped after 10–20 files: one slow / dropped request (10 people each, one after another) aborted the whole download and lost everything. Now 4 people per request, 3 at once, each retried twice; whatever finished is saved; failures listed in _NOT_INCLUDED.txt (stay Print pending). Print mode retried too.
- One master ZIP: folder "camp name - location" → folder per agency → one PDF per employee; file named after the camp (or N_camps). After download "Printed OK?" → Printed tab as before.
- Backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-18T04-40-35.ndjson.gz (no DB change). Tests: unit 598, demo ZIP 10/10 (40 people, 2 camps, one request dropped on purpose → retried).

## 18-12 11:05 – Print Centre Downloaded / Failed tabs (LIVE d5b85a0, owner PUSH)
- Why ZIPs failed (Atladra 18-12 morning, from the live audit): every group was built on the server, but 13 of 63 answers (4 people, several MB) were lost on the way back to the browser; retry rescued 12, one group failed 3× = the 4 missing.
- New: tabs Print pending · **Downloaded (at vendor)** · **Failed – retry** · Printed · Not signed · All (migration **0037** report_print_attempts). Download ZIP no longer asks "Printed OK?" → people go to Downloaded, failures to Failed with the reason; **Mark as printed** one click when the vendor confirms; a group that keeps failing is built one person at a time; Remove from printed → back to Print pending (download history cleared, audit kept). Print button still asks "Printed OK?".
- Backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-18T05-27-35.ndjson.gz → 0037 live → pushed. Live data fill (owner): Silox Atladra morning ZIP → 247 Downloaded, 4 Failed (from audit REPORT_SET_FILE_BUILT; scratchpad atladra-backfill.mjs). Tests: unit 599, demo 15/15.

## 18-12 11:55 – Undo → Print pending (Downloaded / Failed tabs) + Atladra fill removed (owner)
- Owner: undo the Atladra fill → backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-18T05-52-30.ndjson.gz (two earlier half-files 05-47-50 / 05-51-00 = connection dropped, NOT valid backups) → the 251 fill rows (rpa_bf…) removed → all back to Print pending.
- New button **Undo → Print pending (N)** in the Downloaded / Failed tabs (staff only, not the vendor): reason asked, download history kept in the audit log (PRINT_DOWNLOAD_UNDONE). Demo 6/6, unit 599.

## 18-12 12:40 – LIVE NEON QUOTA EXHAUSTED → resource audit (no code change)
- Live Neon: "project has exceeded the quota" → logins / data down. Vercel still serving (near limits, Usage screenshot needed).
- Owner ordered audit only: D:/Vyora-Audits/RESOURCE_CONSUMPTION_AUDIT.md – causes: 8-s polling with no idle stop, camp-server notice polls hidden tabs every 60 s, camp laptop logins every 5 min / splits every 1 min, print sets re-render every summary via cloud Chrome (no cache, lost answers rebuilt), no index on diagnostic_records. P0–P3 plan waiting for approval; no paid upgrade before optimization.

## 18-12 16:20 – Neon Launch + Vercel Pro bought; bulk upload skips already-uploaded (owner PUSH)
- Owner bought Neon Launch + Vercel Pro (~15:00): live DB answers again, same database, no data lost (1,794 employees, 268 signed). Atladra re-download after the fix: 251/251 Downloaded, 0 failed. Owner to set Neon scale-to-zero 5 min + 0.25–1 CU, Vercel spend limit.
- Bulk Report Upload: "…or select a folder"; files already uploaded (same SHA-256, same station, these camps) whose report is saved → "Already uploaded – skipped" before reading; interrupted uploads are read and sent again. Demo 8/8, unit 601.
- Backup D:/Vyora-Backups/vyora-backup-neondb-2026-12-18T10-46-34.ndjson.gz (no DB change) → pushed.
- Still waiting: approval of RESOURCE_CONSUMPTION_AUDIT.md P0 fixes (polling idle stop etc.).

## 18-12 17:00 – Atladra sign-off blockers (LIVE data fix, owner option 2)
- 232 "Reports pending" = checked-in unsigned. Silox client switch "Final sign-off allowed when a test was not done" is OFF (owner to turn ON in Clients). After that ~105 still real: 86 X-ray/PFT report files not attached (bulk upload was Pathology only), 43 PFT waiting for CIH, 26 lab sample taken but no lab result.
- 2 stray PFT results (template text only, no file, PFT not in package; saved by the PFT technician 05-12) → removed on live (UHID 000004, 000044); full rows in audit_logs DIAGNOSTIC_RESULT_REMOVED. Backup vyora-backup-neondb-2026-12-18T11-20-31 first.

## 18-12 17:15 – "Sign with tests not done" ON for all clients (owner)
- Real-world rule: checked-in people who skip stations are still signed; skipped tests print blank. Live: switch ON for all 4 clients (backup vyora-backup-neondb-2026-12-18T11-28-03, audit CLIENT_SIGN_NOT_DONE_ALL_ON). New clients ON by default: branch feature/sign-not-done-default (e592fac) – push pending.
- Never-checked-in people are not signed – "Not attended" list (Coordinator / HR). Still blocking (correct): report file missing, specialist not signed, sample taken but no lab result.

## 18-12 18:20 – Atladra PFT clean-up + "Reports as attached" (owner PUSH)
- PFT at Atladra: the combined PFR+PFT desk (05-12 06:35–09:23, PFR desk split 09:31) saved PFT results for PFR-only people. Owner: all PFT reports we have are uploaded, the rest not done → 41 PFT results without spirometry values removed (backup 12-31-22, audit DIAGNOSTIC_RESULT_REMOVED). Now 63 PFT, all with report + CIH signed (41 recommended + 22 extras kept for the client).
- "Reports as attached": Super Admin switch per camp + test on Office Doctor Sign-Off (X-ray / PFT / Audio / ECG). The doctor signs while the vendor report is pending; summary says "Reports as attached" (unchanged after the report arrives); reports attached later via bulk upload / desk; not-normal late reports flagged → doctor "Reviewed". Settings key signoff.report_follows.v1 (no schema change). Demo 10/11 (1 = test assumption), unit 609.
- New clients: "sign with tests not done" ON by default.
- Backup vyora-backup-neondb-2026-12-18T12-47-54 → pushed → Atladra X-ray switched ON.

## 18-12 19:25 – Lab "sample collected = done" + Not processed + specialist only for done tests (owner PUSH)
- All camps: blood / urine collected (phlebotomy tick) = lab done → each lab test needs its result or "Not processed" (per test / whole lab, reason; Super Admin + users given right "Mark lab not processed"; prints blank; audit LAB_NOT_PROCESSED_MARKED / CLEARED). Not collected = not attended → blank. Also catches partly missing labs (e.g. Zinc). Buttons: "Lab pending (n)" on Office Doctor Sign-Off + lab desk. Coverage box shows "not processed".
- Specialist sign-off required only for tests that were DONE (PFT in package but not attended no longer waits for CIH – owner screenshot UHID 000791).
- Migration **0038** lab_not_processed. Backup vyora-backup-neondb-2026-12-18T13-49-34 → 0038 live → pushed. Demo 8/8, unit 614.

## 18-12 19:50 – System map + open items (end of day)
- System map with health per module + cost hotspots + plan: D:/Vyora-Reports/Vyora_OHC_system_map_2026-12-18.png
- End-to-end process map (swimlanes: client, office, reception, phlebo, nurse/doctor, desks, lab/vendors, specialists, office doctor, print, systems × 5 phases): D:/Vyora-Reports/Vyora_OHC_process_map_2026-12-18.png
- Today's local reports (real names – internal): D:/Vyora-Reports/Atladra_tests_vs_done_2026-12-18.xlsx, Atladra_lab_pending_handover_2026-12-18.xlsx.
- Atladra now: PFT clean (63, all report + CIH); X-ray "Reports as attached" ON (48 with vendor); ~26 lab "sample collected, result pending" → upload or Not processed; 6 bulk-upload conflicts.
- OPEN (need owner OK): P0 cost fixes (RESOURCE_CONSUMPTION_AUDIT.md), rebuild camp laptop package (still v1.1.0-41), full 391-step regression on today's code, P1 sign-off speed (indexes, load once, claim patient), PDF cache, automatic daily backup + usage alerts, header & footer settings.
- Backups today (all in D:/Vyora-Backups): 04-40-35, 05-27-35, 05-52-30 (05-47-50 / 05-51-00 are broken half-files), 10-46-34, 11-20-31, 11-28-03, 12-31-22, 12-47-54, 13-49-34.
