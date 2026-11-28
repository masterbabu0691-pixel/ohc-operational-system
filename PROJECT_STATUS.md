# Vyora OHC – Project Status

**Last updated:** 28-11-2026 13:08 IST · branch `phase-1-security` · latest commit `(see below)`
**Tests:** 360 end-to-end checks + 273 unit tests + offline keep-and-retry test (10 checks) – all passing (28-11-2026)

## Done
| Area | What works | Commit |
|---|---|---|
| Security | Secure login, lock-out, real sign-out, roles, audit log, client data isolation | Phase 1 |
| Camp flow | Client Manager, packages, pre-registration, reception check-in / walk-in, VYOHC UHID, same person across companies | Phase 2 |
| Desks | Nurse, Vision, Field Doctor (history, co-morbidities), Phlebotomy (barcode, handover), Lab (PDF reading, package-only tests, M/F ranges), X-ray / ECG / PFT / Audio (attach later, PFR), Exit desk, Coordinator board | Phase 3 |
| Doctors | Office Doctor one-screen cockpit, "All Normal", normal templates, approved signatures, round stamp, specialist sign-off | 5b75a9e, 64604a9 |
| Reports | A4 summary, health card (A4 / CR80 / Epson, QR), 5-sheet client Excel, combined PDF per employee, camp ZIP, camp completion sign-off | 1b96579 |
| Phones | Every page works on phones; typed text always black | 822e1ea → a92d0b1 |
| Scanning | Continuous scanning (camera / handheld) for urine verify and handover | 61da2ee |
| Added desks | Super Admin adds desks (fields, tab inside a desk, new role, pre/during/post camp) – on all reports | 9104da0, 0a3dc18 |
| Samples | Super Admin adds samples (e.g. Stool) needed by lab tests; phlebotomy asks only when needed | 9164575 |
| Lists & Content | Super Admin edits field doctor lists, fitness names, printed titles, desk names; one change history (who / when / before → after) for all settings, tests, clients, staff | this commit |
| Excel layout | Super Admin: sheets on/off + names, Master columns show / hide / rename / order | b13e793 |
| Email to client | Excel attached + secure link (always latest signed PDFs), "Send update", recipients from Client Manager, email log, link downloads counted, stop link | this commit |
| Keep and retry | Desk saves kept on the device when the network drops and sent automatically when it returns; banner; per-person; removed from device after sending | this commit |
| Demo prep | DEMO client + camp + 15 fake employees on the test copy; DEMO001 fully signed (summary, card, combined PDF, Excel checked), DEMO002 ready to sign live; doctor test passwords reset via Staff page (`scripts/test-env/demo-seed.mjs`, `demo-flow.mjs`); short lab counts print lakh / thousand | e11ae60 |

## Pending
1. **Live rollout – at the END of the project** (owner decision 28-11: no live camps on the old site now). Database updates **0001 → 0018+**, then deploy (checklist: `src/db/sql/PHASE1_ROLLOUT.md`). Rehearse on an anonymised live copy at milestones; owner to find the Neon/Vercel person before go-live.
2. **Before Vercel:** cloud file storage (keys needed) and a server PDF engine for the combined PDF.
3. **Super Admin edits everything:** DONE (Lists & Content, with change history): lists, fitness names, printed texts, desk names, client Excel layout (sheets + Master columns). Urine items are edited in the Test Catalogue.
4. Offline camp hub: ON HOLD (owner decision 28-11). Try a dual-SIM 4G router + extenders with the new keep-and-retry first; build the hub only for sites with no signal at all.
5. Email: DONE in the app (Coordinator page). Before go-live: choose the sender (company mailbox SMTP or Resend) and set `APP_BASE_URL`.
6. In-house X-ray / radiologist – later.

## To test (owner)
- Phones, continuous scanning with real containers, add a desk + sample and run a full camp.
- Doctor to check lab normal ranges and template wording; Epson tray calibration when the printer arrives.

## Test copy
`D:/ohc-manual-test` on `e11ae60` – http://localhost:3000 (PC) and https://&lt;PC address&gt;:3443 (phones).
