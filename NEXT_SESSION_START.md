# Start here next session (short handover – saves re-reading everything)

**Written:** 07-12-2026 15:45 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE** = `main` @ `c2c1121` (v1.1 + Settings menu, Exit desk duty …), live DB at migration **0029**. First real camp ran 05-12 (Silox Atladra, 613 listed / 399 checked in).
- **Branch `feature/tests-per-employee`** (uncommitted work on top of `9a53471`): everything from 07-12 below + the reworked 0030. **Nothing of it is live.** Live needs the owner's "go" → backup → 0030 + 0031 on live → commit, merge to `main`, one push.
- **Demo** `D:/ohc-manual-test` = branch HEAD + today's files copied, demo DB has 0030 + 0031, running on :3000 (`node <scratchpad>/demo.mjs build|start`). Its "DEMO Annual Health Camp" is downloaded to the owner's laptop (camp server).

## Built 07-12 (tested: unit 463 · slip-hr-e2e 52/52 · regression 386/386 · per-employee 29/29 · camp access 33/33 · package 37/37)
Check-in slip (src/lib/checkin-slip.ts, src/lib/print-slip.ts, reception `getCheckInSlip`, client `slip_settings`) · reception agency add + duplicate warning (src/lib/agency-match.ts, `addAgencyAtReception`, AgencyPicker; camp-sync uploads `agencies`) · HR "Pending at" + filters + Excel, Agencies page (`getHrProgress`) · HR edit details (src/actions/hr-edit-actions.ts, `clients.hr_can_edit_employees`, `employee_detail_requests`, DetailRequestsInbox on Coordinator + HR Messages) · HR test change direct when switch on · converter zinc guard (`makeCampTestSelectedOnly`) · added desk: upload optional → "apply to all" (`countPendingDeskUploads` / `completePendingDeskUploads`).

## Next (in this order, ask the owner first)
1. **Laptop load test** (owner moved it to 08-12): laptop finishes the demo camp, downloads "LOAD TEST Laptop 1500" (demo DB, cmp_laptop1500); run `node <scratchpad>/lt-laptop.mjs https://<laptop-ip>:3444 6 60` (scratchpad tools lt-setup.mjs / lt-laptop.mjs – recreate if the scratchpad was cleared). Also re-run the offline camp rehearsal (agency upload changed).
2. Owner decides the **phlebotomy kit fixes** (kit rule / lab range, scanner confirm step with name, block shared main number, urine verify by main number, unmatched list, Sample check screen).
3. Small fixes found 07-12: camp-server screen wipes the typed address every 30 s (`refresh` stale `mainUrl`); offline ZIP not openable by Windows "Extract All" (use .NET ZipFile in make-offline-package.mjs).
4. After "go": live Silox vision desk has 318 "report pending" results → Admin → Desks → "Mark complete (no upload)".
5. Station changes the owner mentioned (details not given yet).

## Rules (unchanged)
Never print real names from `files ohc client/`, docs/ or samples/ · never source env files · live changes only with the owner's explicit OK per batch · push only to `main` · keep Neon free · backups outside the project.
