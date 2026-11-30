# Vyora OHC – Project Status

**Last updated:** 30-11-2026 19:44 IST · branch `phase-1-security` · latest commit: see `git log -1`
**Tests (30-11-2026):** 386 end-to-end checks + 307 unit tests + 35-check zero-internet camp rehearsal – all passing. Type check clean.

## Done before 30-11
Security (Phase 1) · camp flow, UHID, same person across companies (Phase 2) · all desks, lab reading, attach-later (Phase 3) · Office Doctor cockpit, signatures, round stamp (upload only), specialist sign-off · A4 summary, health card, 5-sheet client Excel, combined PDF, camp ZIP, camp completion · phone-friendly pages · continuous scanning · added desks / samples · Lists & Content + Excel layout (Super Admin, with history) · email to clients · keep-and-retry on network drops · fast lists (first 100 + search).

## Done on 30-11-2026
| Area | What was done |
|---|---|
| Reception | Double check-in blocked (two desks, same person: only the first counts). "Edit details": Reception 15 min · Coordinator until camp completed · Super Admin always; UHID never changes; logged |
| Phlebotomy | One Excel per handover batch (auto + Download), batches list, "collected, not yet handed over" Excel |
| Diagnostics | Name search; technician sees only own desk(s), enforced on the server; extra desks per technician; Coordinator can change desks in an emergency |
| Lab reading | Tested on Healthians + 7 Dr Lal PathLabs reports: result rows only, "(PLT)", "Calculated", "Serum …", specimen after the name, scrambled-font PDFs, interim "Result/s to follow" (range never taken as result), Widal sub-rows, blood group + Rh; Zinc test added; "not found on report" hint |
| Wrong-person report | Check by printed "Patient Name"; red MISMATCH + "I checked, it's correct" before saving (Lab + X-ray / ECG / PFT) |
| Specialist | Client / camp filter, search, report opens in the page, Sign under it, Back / Next, ⚙ My signature |
| Login | Attempts left shown; 5th wrong try locks that account for 30 min (shows until when); one locked account no longer blocks others; new light login page with logo + eye button |
| Speed | User / camp checks kept in server memory → most screens ~300 ms → ~110 ms; Coordinator board 1.5–3.5 s → ~0.4 s |
| Zero-internet camp | Camp server on a laptop (portable PostgreSQL 18.7, UTF-8, UTC): download a camp + UHID block (online camp view-only for camp-day desks; lab / office doctor / reports keep working); automatic sending every minute + "Send now" (only changes, safe to repeat, files in 3 MB pieces); "Camp finished" (unlock, unused UHIDs returned and issued first, laptop wiped); main-system notice + Super Admin Force unlock (laptop lost); one-click `Start Camp Server.cmd`; laptop + router guide `scripts/camp-server/README.md` |
| Data | LOAD test data trimmed to 222 showcase people; migrations 0020 (check-in edit, extra desks), 0021 (Zinc), 0022 + 0023 (camp server, UHID blocks) |

## Pending
**Tomorrow – deployment (go-live)**
1. Backup of the live database first; rollback files ready.
2. Live database updates **0001 → 0023** in order (`src/db/sql/`, checklist `PHASE1_ROLLOUT.md`).
3. Vercel + Neon in **one region (Mumbai)**; Neon "never sleep" (owner manages both).
4. Settings on Vercel: `JWT_SECRET`, database URL, `APP_BASE_URL`, file storage.
5. Cloud file storage (Vercel has no disk) and a server PDF engine for combined PDFs – **needed for uploads / PDFs online**.
6. Smoke test on the live site, then switch users over.

**Zero-internet camp – remaining**
7. Copy older report files to the laptop on download; 1,500-person rehearsal; test on the real laptop + router; optional "Pause sending" switch.

**After go-live**
8. Save errors under load (10+ desks at once) → fix, then a full 5,000-person test day.
9. Camp ZIP in parts (Vercel time limit); faster MRD + Lab lists.
10. Email sender for client reports (not decided).

## To test (owner)
Reception edit timing · handover batch Excel · `diag` with one desk · wrong-person PDF · specialist viewer on phone · login lock · camp server (check-in → UHID from block → Send now → visible on demo → Camp finished).

## Needed from owner
Camp laptop (16 GB, SSD) + Wi-Fi router (battery / UPS) · email sender · a final Lal PathLabs CBC + urine report.

## Running on this PC
* Demo (test copy) `D:/ohc-manual-test` on `e1bd837`: http://localhost:3000 · phones https://10.181.140.113:3443
* Camp server (own copy `D:/ohc-camp-server`, on `1748b48`): http://localhost:3200 · phones https://10.181.140.113:3444 – holds **LOAD TEST Site A** (press "Camp finished" when done testing)
* Port 3100 = automatic-test server only (random passwords).
