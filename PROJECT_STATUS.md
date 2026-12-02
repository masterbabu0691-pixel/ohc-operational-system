# Vyora OHC – Project Status

**Last updated:** 02-12-2026 14:01 IST · **LIVE since 02-12-2026** on https://ohc-operational-system.vercel.app (main = phase-1-security)
**Tests (01-12-2026):** 312 unit tests + production build passing; Vercel trial smoke test passing (login, 8 desk pages, upload → R2, combined PDF). Earlier: 386 end-to-end checks + 35-check zero-internet camp rehearsal.

## Done before 01-12
Security (Phase 1) · camp flow, UHID, same person across companies (Phase 2) · all desks, lab reading, attach-later (Phase 3) · Office Doctor cockpit, signatures, specialist sign-off · A4 summary, health card, client Excel, combined PDF, camp ZIP, camp completion · phone-friendly pages · Lists & Content (Super Admin) · email to clients · 30-11 fix round (reception edit + double check-in, handover Excel per batch, diagnostics own desk, lab reader Lal PathLabs / Healthians + MISMATCH tick, specialist viewer, login lock + new login page) · speed (~110 ms screens) · zero-internet camp server.

## Done on 01-12-2026
| Area | What was done |
|---|---|
| Camp database | Starts with PostgreSQL's own pg_ctl – no more extra console windows |
| Camp laptop from scratch | Tested a fresh install: fixed first start (build needs camp settings) and automatic creation of camp database tables; `npm run camp:package` makes `D:\Vyora-Camp-Server.zip` (program only, no passwords / data); complete guide **`CAMP_SERVER_GUIDE.md`** |
| Online files | Uploads stored in **Cloudflare R2** (bucket `vyora-filesohc`, `STORAGE_DRIVER=r2`); never overwrites; tested |
| Online PDFs | Cloud Chromium on Vercel (combined PDF, camp ZIP, report links) – tested on the trial |
| Upload limit online | Vercel takes max ~4.5 MB per upload → clear "file too large (max 4 MB)" message |
| Live DB rehearsal | On Neon branch `golive-rehearsal` (copy of live): all 23 updates applied, no errors, nothing lost (1,592 visits, 9 camps, 5 clients, 5 users → 1,592 persons created), re-run safe |
| Vercel trial | Project **`ohc-operational-system`** (chosen; `-powc` and `-pcsk` are duplicates → delete after go-live). Preview settings for branch phase-1-security; Deployment Protection switched off for the trial |
| Super Admin | Real Super Admin created on the copy (email/password in private `.env.golive`) |

## Done on 02-12-2026
| Area | What was done |
|---|---|
| Live desk lists | Every station's waiting / completed / signed lists update by themselves every 8 s (and at once when the screen is opened again), without resetting the form being filled; list + counts in one go; Coordinator board 15 s → 8 s. Proven: a Reception check-in shows on the Nurse screen by itself in 7.4 s |
| No OK tap | "Saved" message = top-centre card with neon-green glow that fades; screen returns to the top after a save (errors + offline saves still show a popup) |
| Phone | Admin dashboard scrolls to the end; installable as an app (full screen, no Chrome bar; "Install Vyora app" on login); name / Sign out bar in its own row; Diagnostics fits; Back button never shows the login form (it looked like a logout); admin screen bottom no longer cut off |
| Recycle bin | Super Admin deletes a client / camp → hidden everywhere (desks, lists, history, dashboard, report links, HR logins off); restore within 30 days; erased for good after 30 days (incl. files); reason + typed name; logged. Migration **0024** |
| Client HR dashboard | `/hr` (HR's home page): progress, fitness donut, departments, camps, employees + signed PDF / card, follow-ups + Excel, downloads, Contact Vyora (WhatsApp / call / email set by Super Admin + messages). Vyora side: **HR Messages** inbox with red badge. Own company only (server-checked) |
| Test categories | Live data had every test as "Pathology → Blood Test" (old column default), so the client package screen showed one card; **0025** sets the right category from each test's desk (logged, rollback ready); new tests were already right |
| Protection | Client downloads watermarked (name, company, date); security headers (no framing, no source maps, no powered-by) |
| Tests | Unit 331 · HR 24/24 · Recycle bin 21/21 · e2e 383/386 (3 = internet drops to the test DB, re-checked OK) |

## Pending
**Go-live – DONE 02-12-2026:** live DB updated 0001→0025 (287 steps, nothing lost: 1,592 visits, 9 camps, 5 clients), Super Admin created, Production settings set, new code on main, live smoke test passed (login, desks, upload → R2, PDF), test file removed, old default accounts switched off, duplicate Vercel projects deleted. Rollback: Neon branch `pre-golive-backup`.

**Heavy-load (storm) test – DONE 02-12-2026** (report: `D:\Vyora-Load-Test-Report-02-12-2026.pdf`): 6 camps / 4 companies / 55 logins at once / every screen auto-refreshing → 0 errors in 12,494 requests, integrity clean; double load 15,539 requests, 0.01 %. Fixed: sign-off serial clash, slow logins (bcrypt → scrypt), UHID taken last inside check-in, duplicate errors logged. Live since 02-12. Advice: Vercel Pro + paid Neon before several camps per day.

**Owner – security finish**
1. Neon: **delete branch `golive-rehearsal`** (old leaked password still opens it) and **reset the password on `pre-golive-backup`** (keep it ~2 weeks, then delete).
2. Vercel: delete the Preview variables for `phase-1-security`; Deployment Protection back on; know Firewall → Attack Challenge Mode.
3. Decide about old project `vyora-camp-system` (delete if unused).
4. Live: fill Contact details (HR Messages), delete dummy clients/camps (Recycle Bin), create real staff logins, install the app on phones.

**Next (Claude)**
5. Camp laptop: do not copy Super Admin / Admin / client logins (their password hashes) to the camp laptop – fix + camp rehearsal.

**Zero-internet camp – remaining**
6. Full offline pen-drive package (no internet at install) – after go-live; test on the real laptop + router; internet-off test (owner).

**After go-live**
7. Save errors under load → fix, then a 5,000-person test day. 8. Camp ZIP in parts; faster MRD + Lab lists. 9. Email sender (not decided). 10. Optional later: move to Supabase Pro Mumbai.

## Needed from owner
Neon password reset (tomorrow) · camp laptop (16 GB, SSD) + Wi-Fi router · email sender · Lal PathLabs CBC + urine report.

## Running on this PC
* Demo `D:/ohc-manual-test` (on `0f9281d` + 0024, updated 02-12): http://localhost:3000 · phones https://10.28.115.113:3443
* Camp server (own copy `D:/ohc-camp-server`): http://localhost:3200 · phones https://10.28.115.113:3444 – holds **LOAD TEST Site A**
* PC address changes with the hotspot – check with `ipconfig`.
