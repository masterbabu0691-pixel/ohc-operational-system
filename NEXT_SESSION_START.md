# Start here next session (short handover – saves re-reading everything)

**Written:** 21-12-2026 23:15 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **21-12 night:** OHC live `54a8c27`, CRM live `544fdce` (migration 20261221000000). Camp package **v1.1.0-158** online + verified. 22-12 = Ekalbara offline camp (same camp continued). Upload big files with scratchpad upload-multipart.mjs (single PUT fails on this line).
- **20-12 end of day:** OHC live code 87c64aa (billing) on top of 7672d9b; local commits NOT pushed: `0859449` (vision agency stamp) + status commits. CRM live `355a9e3` (invoice layout). CRM branch `feature/invoice-page-breaks` `5303e2f` WIP (letterhead / blank space + headings on every page) – check scratchpad big-lh.pdf / big-nolh.pdf first, then ask the owner to push.
- **Atladra invoice:** live CRM draft DRAFT-CA1321C0 Rs 2,59,320 (Exempt). Before issuing: owner fills CRM Settings (signature, stamp, bank details), SAC 999312, included items, Zinc list 1850; GST answer from the CA. Never issue without the owner.
- OHC Super Admin login has a 2-step code: live UI automation needs the owner to type the code in a visible Chrome (scratchpad audio-live.mjs pattern). CRM login = SEED_ADMIN_* in D:/vyora-careos/.env (no 2-step).
- **19-12 end of day:** LIVE OHC `main` @ `69ad589` (code 87c64aa), DB **0038**. CRM live `027108a` + CRM migration 20261219000000 (CRM backup `D:/Vyora-Backups/vyora-crm-backup-2026-12-19T12-46-02.json.gz`). P0 cost fixes LIVE (7672d9b, backup 09-59-28).
- **Quotation billing LIVE 19-12:** one invoice per camp in the company name with agency sections + "Paid by <company>" section (e.g. Zinc); done = charged, not done = not charged; package full rate if any part done, Admin/SA waiver per person with reason; list rate / discount / quoted; optional camp-own quotation; "Re-work with current rates" on drafts. Billing setup = Super Admin + Admin only. **Owner will enter the real company quotation later** (CRM → Clients → company → Billing) – no invoices until then. Never store quotation rates in memory.
- **Open from 19-12:** Lab "Not processed" – 15 kit numbers from owner: only 397518474(FL) = AMAE015 found, 14 not in the system → waiting for emp codes/UHIDs (first 4 Insufficient, next 4 Clotted, rest Insufficient). Nothing marked; backup before marking.
- Live CRM DB tools (scratchpad, .env parsed never sourced, refuse unless ep-sweet-queen): crm-neon-backup.mjs, crm-neon-check.mjs, crm-migrate-deploy.mjs [status|deploy]. CRM integration tests only on local PG :5499.
- **18-12 end of day:** LIVE `889f1a6`, DB **0038** (lab not processed, specialist only for done tests, Reports as attached – X-ray Atladra, sign-not-done ON all clients, print Downloaded/Failed/Undo, bulk skip/folder). System map: D:/Vyora-Reports/Vyora_OHC_system_map_2026-12-18.png. Waiting for owner: P0 cost fixes, camp laptop rebuild, full regression, P1 sign-off speed.
- 18-12: Neon quota hit → owner bought **Neon Launch + Vercel Pro**, live back. Audit D:/Vyora-Audits/RESOURCE_CONSUMPTION_AUDIT.md P0 fixes still await approval (keeps the bill small). Bulk upload skips already-uploaded files (LIVE 18-12 16:20).
- **Live backup:** `node scripts/ops/db-backup.mjs <temp file with DATABASE_URL = LIVE_DATABASE_URL from .env.golive> D:Vyora-Backups --allow-live` (temp file in scratchpad, delete after; .env.local login is refused).
- **Open:** Final Review concurrency audit fixes await owner approval (D:/Vyora-Audits/FINAL_REVIEW_CONCURRENCY_AUDIT.md); header & footer settings per document not started.
- **LIVE** = `main` (18-12 11:55: Undo → Print pending in Downloaded / Failed; 11:05: Print Centre Downloaded / Failed tabs + Mark as printed, live DB **0037**, backup `vyora-backup-neondb-2026-12-18T05-27-35`; 18-12 10:15: master ZIP camp → agency, retries; 17-12 20:55 `c577f3c`: lab report handover (0036), bulk upload All camp locations, print-cancel not counted – live DB **0036**, backup `D:/Vyora-Backups/vyora-backup-neondb-2026-12-17T15-14-08.ndjson.gz`; before: 17-12 evening: Print Centre ZIP + Print Vendor login, live DB **0035**; 17-12 night: live slowness fix – signature read once, pending check unsigned-only every 3 min; 17-12 late: summary one-page rule – shrink to max 85 %, page 2 only if needed; 17-12: Reports pending list, client switch sign-with-tests-not-done, protected lab PDFs decrypted in print sets, print centre Print/Download/remove-with-reason, 2-page summary with letterhead + employee details, card PFR value). Live DB 0035. Last backup `D:/Vyora-Backups/vyora-backup-neondb-2026-12-17T10-11-22.ndjson.gz`. Vyora Print for Windows installed on owner PC (Startup). CRM live. Lab tracker ON HOLD.
- **Camp laptop package** still `v1.1.0-41-ge0dd916` (built before the 14-12 code; rebuild + upload only if the owner asks).
- **Demo** `D:/ohc-manual-test` on `50faf14` (= live code), demo DB 0031 + 0033–0036; :3000, phone link https://<PC-IP>:3443 (`<scratchpad>/https/proxy.mjs`). Logins: superadmin@test.vyora.local / superadmin@1234 · officedoctor@test.vyora.local / Demo@1234 · hr-steel@test.vyora.local / Demo@1234. All demo clients have slip "Print directly" ON.

## Done 12–14-12 (see PROJECT_STATUS.md)
Ekalbara kit Excel (final) · Atladra report status · spectacles abnormal tag removed on live (253 records) · auto ophthal report page for added desks · "Sign all ready" bulk sign for specialists.

## 15-12: CRM billing Phase A + PDF + Phase B link built (local/demo only) – see PROJECT_STATUS.md bottom
Local run: embedded PG :5499 (scratchpad crmdb), `node crm.mjs start` (:3100, admin@crm.local / CrmAdmin@2026), `node demo-link-start.mjs` (:3000). Ask owner: Phase C (put CRM online)? GST answer from CA?

## 16-12 (all LIVE)
- Specialist sign-off fixes · professional Reports (/reports) · Bulk upload lists all checked-in people (walk-ins / test not in list get their result created).
- **Instant check-in slip**: Vyora Print app – Android (Bluetooth, /downloads/vyora-print.apk v1.1) and Windows (USB, no driver, /downloads/vyora-print-pc.zip); phone USB via WebUSB; RawBT last. Needs client slip setting **"Print directly" ON** (most live clients OFF – owner to switch on or ask for default ON). **Compact 32-column slip** (prints cleanly on 58 and 80 mm). Signing key D:/Vyora-Secrets/vyora-print-release.jks (+.pass) – never lose.
- **Silox Atladra computerized vision** (live data fix): 309 filled 6/6 6/6 N6 N6; 100 held (spectacles / findings incl. no vision, low vision) – list D:/Vyora-Reports-Silox/Atladra-vision-NOT-filled-16-12-2026.csv; owner to decide.
- **One-click sign-off** (Office Doctor → "Sign normal reports"): FIT, remarks empty, same rules as manual; minor flags = Super Admin list (empty by default).
- **Print centre** (/print-centre): sets Summary → Lab → PFT → Audio → X-ray → ECG → Vision → other desks or single parts, many in one PDF; Print pending / Printed / Not signed; staff only.

## First thing next session
- (21-12) Ask how the 22-12 camp went (slip tick/box on pocketPOS, barcode SCAN AGAIN, Mark all normal, Assign desks offline). Then build the after-camp list (memory after-camp-build-list-2112): Coordinator sidebar first (~1 h), sliding login sessions (no logout mid-camp), then reception requests-from-desks flow, next-station card, staff sidebar, Chrome direct printing (no app, avoids antivirus).
- (20-12) Finish the invoice page-break check, then push CRM (+ OHC 0859449 only if the owner says push). Ask: ADH0111/ADH0087 lab values entered? Decision on Direct Payroll PFR-only 2 people. Lab not-processed: 14 kit numbers still waiting.
- (19-12) Ask: real quotation entered in CRM Billing? Help check the first camp invoice (preview → "Check before issuing" → draft). Ask for the 14 lab kit emp codes.
0. Build header & footer settings per document (image or text+logo; one design for all clients) – owner asked 17-12.
1. Ask how the live check went: one-click sign-off counts, minor flags chosen, print centre (print pending), phone/PC slip printing with Print directly ON.
2. Atladra: decision on the 100 held vision records; specialist sign-offs, then one-click office sign-off and print sets.
3. "Vyora Reception (direct print).cmd" was edited locally (camp laptop now opens the LIVE site) – not by Claude, not pushed; ask the owner if intended.
4. Ekalbara: 3 kits unknown (EAAS213, EPJC009, WALKIN-F1EVK) + "please check" rows – owner fixes via Coordinator Unlock.

## Open ideas (not built, only offered)
- Phlebotomy scanner: refuse / auto-correct 12-digit camera mis-reads.
- Block creating users on the camp laptop.
- A4 camp register with kit-sticker boxes; laptop login 12 h; Lab screen tabs Waiting / Done / Report pending; laptop load test (cmp_laptop1500).

## Rules (unchanged)
Never print real names from `files ohc client/`, docs/ or samples/ · never source env files · live changes only with the owner's explicit OK per batch ("push", "push and upload") · push only to `main` · keep Neon free · backups outside the project · how-to questions → answer only, no code changes.
