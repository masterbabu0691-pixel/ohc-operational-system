# Vyora OHC – Project Status

**Last updated:** 30-11-2026 19:20 IST · branch `phase-1-security` · latest commit `(see below)`
**Tests:** 386 end-to-end checks + 303 unit tests + 35-check camp server rehearsal + offline keep-and-retry test (10 checks) – all passing (30-11-2026)

## Done
| Area | What works | Commit |
|---|---|---|
| Security | Secure login, lock-out, real sign-out, roles, audit log, client data isolation | Phase 1 |
| Camp flow | Client Manager, packages, pre-registration, reception check-in / walk-in, VYOHC UHID, same person across companies | Phase 2 |
| Desks | Nurse, Vision, Field Doctor (history, co-morbidities), Phlebotomy (barcode, handover), Lab (PDF reading, package-only tests, M/F ranges), X-ray / ECG / PFT / Audio (attach later, PFR), Exit desk, Coordinator board | Phase 3 |
| Doctors | Office Doctor one-screen cockpit, "All Normal", normal templates, approved signatures, round stamp (upload only), specialist sign-off | 5b75a9e, 0195516 |
| Reports | A4 summary, health card (A4 / CR80 / Epson, QR), 5-sheet client Excel, combined PDF per employee, camp ZIP, camp completion sign-off | 1b96579 |
| Phones | Every page works on phones; typed text always black | 822e1ea → a92d0b1 |
| Super Admin edits | Added desks, samples, Lists & Content, Excel layout – all with change history | 9104da0 → b13e793 |
| Email / retry | Email reports to clients (Excel + secure link); desk saves kept on the device on network drops | fc7d33c, f33c8d4 |
| Fast lists | Reception, Nurse, Field Doctor, Phlebotomy load one tab (first 100) + server search; LOAD data trimmed to 222 showcase people | cd4dcb9 |
| Fix round 30-11 | Reception: double check-in blocked, "Edit details" (Reception 15 min / Coordinator until camp completed / Super Admin always, UHID never changes, logged). Phlebotomy: one Excel per handover batch (auto + Download), "not yet handed over" list. Diagnostics: name search, technician sees only own desk(s) (server-enforced), extra desks, Coordinator emergency desk change. Lab reading: result rows only, "(PLT)" / "Calculated" / "Serum …" fixed, blood group + Rh layouts; wrong-person check by printed "Patient Name" → red MISMATCH + "I checked, it's correct" (Lab + X-ray/ECG/PFT). Specialist: client/camp filter, search, report inside the page, Sign under it, Back/Next, ⚙ My signature | this commit (migration 0020) |

## Pending
1. Lab reading tested on 7 Dr Lal PathLabs + 2 Healthians reports (30-11): specimen after name, symbol-font PDFs, interim "Result/s to follow" (range never taken as result), Widal sub-rows, blood group A +ve, Zinc test added (migration 0021). New lab = Super Admin adds its test names in the Test Catalogue; screen lists tests "not found on the report".
2. Faster lists for X-ray/ECG, Lab, MRD, Office Doctor, Coordinator; camp ZIP in parts (Vercel 300 s limit); load-test save errors to investigate.
3. **Live rollout – at the END of the project.** Database updates **0001 → 0023**, then deploy (`src/db/sql/PHASE1_ROLLOUT.md`), Mumbai region.
4. Before Vercel: cloud file storage keys, server PDF engine, mail sender + `APP_BASE_URL`.
5. **Zero-internet camp (in progress, owner 30-11):** DONE – portable PostgreSQL camp server; download a camp (coordinator's main login, UHID block, camp view-only online for camp-day desks; lab / office doctor / reports keep working); everything done at camp sent automatically every minute when internet is there (+ "Send now"), only changes, safe to repeat; report files in 3 MB parts; "Camp finished" = last send, unlock, unused UHIDs returned and issued first, camp server wiped (migrations 0022 + 0023). Rehearsal 35/35. ALSO DONE: main-system notice + Super Admin "Force unlock" (laptop lost), file pieces stored in file storage (Vercel-safe), clean start/stop (database no longer freezes when its window is closed), one-click `Start Camp Server.cmd`, laptop + router guide (`scripts/camp-server/README.md`). TO DO: copy older report files to the laptop on download, 1,500-person rehearsal, laptop + router.

## To test (owner)
- Reception edit timings, per-batch handover Excel, PFT-only technician login, wrong-person PDF, specialist viewer on phone.

## Test copy
`D:/ohc-manual-test` on `e1bd837` (migrations up to 0023 applied, 30-11 evening) – http://localhost:3000 (PC) and https://10.181.140.113:3443 (phones). **Camp server** on this PC: http://localhost:3200 / https://10.181.140.113:3444, runs from its own copy `D:/ohc-camp-server` (on 1748b48; data stays in the project's camp-data folder), main system = the demo on 3000. Never run the owner's camp server from the folder that is rebuilt for testing. Port 3100 = automatic-test server only.
