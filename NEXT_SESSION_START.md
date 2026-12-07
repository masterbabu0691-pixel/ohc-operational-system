# Start here next session (short handover – saves re-reading everything)

**Written:** 07-12-2026 21:35 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE** = `main` @ `7eb5fbf` since 07-12-2026 ~21:25 IST, live DB at migration **0031** (0030 + 0031 applied in one transaction, counts unchanged). Backup before: `D:/Vyora-Backups/vyora-backup-neondb-2026-12-07T15-47-40.ndjson.gz`.
- First real camp ran 05-12 (Silox Atladra, 613 listed / 399 checked in).
- **Demo** `D:/ohc-manual-test` = same code, demo DB 0031, on :3000 (`node <scratchpad>/demo.mjs build|start`). Its "DEMO Annual Health Camp" is downloaded to the owner's laptop (camp server, older package).
- Owner's camp laptops still run the package made BEFORE 07-12 (`Vyora-Camp-Offline-v1.1.0-12-g9a53471.zip`) – make a new one (`npm run camp:package:offline`) before the next offline camp.
- First thing to check next session: owner opens live → Reception slip / HR / Client Management look right (build verified only from outside, no live login on this PC).

## Built 07-12 (tested: unit 463 · slip-hr-e2e 52/52 · regression 386/386 · per-employee 29/29 · camp access 33/33 · package 37/37)
Check-in slip (src/lib/checkin-slip.ts, src/lib/print-slip.ts, reception `getCheckInSlip`, client `slip_settings`) · reception agency add + duplicate warning (src/lib/agency-match.ts, `addAgencyAtReception`, AgencyPicker; camp-sync uploads `agencies`) · HR "Pending at" + filters + Excel, Agencies page (`getHrProgress`) · HR edit details (src/actions/hr-edit-actions.ts, `clients.hr_can_edit_employees`, `employee_detail_requests`, DetailRequestsInbox on Coordinator + HR Messages) · HR test change direct when switch on · converter zinc guard (`makeCampTestSelectedOnly`) · added desk: upload optional → "apply to all" (`countPendingDeskUploads` / `completePendingDeskUploads`).

## Next (in this order, ask the owner first)
1. **Laptop load test** (owner moved it to 08-12): laptop finishes the demo camp, downloads "LOAD TEST Laptop 1500" (demo DB, cmp_laptop1500); run `node <scratchpad>/lt-laptop.mjs https://<laptop-ip>:3444 6 60` (scratchpad tools lt-setup.mjs / lt-laptop.mjs – recreate if the scratchpad was cleared). Also re-run the offline camp rehearsal (agency upload changed).
2. Owner decides the **phlebotomy kit fixes** (kit rule / lab range, scanner confirm step with name, block shared main number, urine verify by main number, unmatched list, Sample check screen).
3. Small fixes found 07-12: camp-server screen wipes the typed address every 30 s (`refresh` stale `mainUrl`); offline ZIP not openable by Windows "Extract All" (use .NET ZipFile in make-offline-package.mjs).
4. Live Silox vision desk has 318 "report pending" results → owner: Settings → Desks & Samples → "Mark complete (no upload)".
5. Station changes the owner mentioned (details not given yet).

## Rules (unchanged)
Never print real names from `files ohc client/`, docs/ or samples/ · never source env files · live changes only with the owner's explicit OK per batch · push only to `main` · keep Neon free · backups outside the project.
