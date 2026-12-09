# Start here next session (short handover – saves re-reading everything)

**Written:** 09-12-2026 23:45 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE** = `main` @ `600933e` (pushed 09-12 ~23:25 IST), live DB migration **0031** (unchanged since 07-12). Last live backup: `D:/Vyora-Backups/vyora-backup-neondb-2026-12-08T12-12-56.ndjson.gz`.
- **Camp laptop package** `v1.1.0-38-g600933e` uploaded – Super Admin → Admin → Camp laptop package (same zip in `D:\Vyora-Camp-Package`).
- **10-12-2026: owner runs a zero-internet camp** (same camp online first, then offline). Owner was told the risk list: install + download the camp the night before, phones leaving no-internet Wi-Fi (4G router or phone settings), UHID block can run out with many walk-ins, pen drive + UPS, set Super Admin things (staff logins, camp-day powers, PFR take-over) BEFORE download, thermal printer Off for the camp, 8-hour login.
- **Demo** `D:/ohc-manual-test` on `600933e` (:3000, https gateway :3443 = `<scratchpad>/https/proxy.mjs`), demo DB 0031, camp "DEMO Annual Health Camp" ready for an offline drill (50 OFFDEMO people, Zinc 10 %, PFR move pre-approved, logins `coordinator|reception|nurse|phlebo|fielddoctor|diag@test.vyora.local` / `Demo@1234`).

## First thing next session
1. Ask how the 10-12 offline camp went: held items on the camp server screen, pen-drive copy, phlebotomy offline list, upload to live, staff work report.
2. Silox follow-up: Zinc results (23) when the lab sends them; ~14 conflict lab rows; X-ray / PFT / Audio reports (Bulk Report Upload, untested with real files).

## Open ideas the owner raised (not built)
- Reception: owner still finds the selection confusing – asked for a screenshot (not received yet).
- A4 camp register with kit-sticker boxes (offered while the thermal printer is missing) – owner has not said "build register".
- Live-site notice showing the camp laptop address; laptop login 12 h instead of 8 h; software trick to keep phones on a no-internet Wi-Fi; two-way "work from anywhere" sync (big).
- Lab screen tabs Waiting / Done / Report pending (promised 08-12).
- Old list: laptop load test (cmp_laptop1500), phlebotomy Sample check screen.

## Rules (unchanged)
Never print real names from `files ohc client/`, docs/ or samples/ · never source env files · live changes only with the owner's explicit OK per batch ("push", "push and upload") · push only to `main` · keep Neon free · backups outside the project.
