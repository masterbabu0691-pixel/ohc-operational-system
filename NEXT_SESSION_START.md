# Start here next session (short handover – saves re-reading everything)

**Written:** 16-12-2026 17:17 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE** = `main` @ `5108f65` (pushed 16-12 evening: professional Reports `/reports` + HR Reports tab, bulk upload walk-in fix, specialist fixes, CRM billing link). Live DB migration **0031** (unchanged). CRM live at https://vyora-careos.vercel.app. Lab tracker ON HOLD (branch feature/lab-tracker, needs 0032).
- **Camp laptop package** still `v1.1.0-41-ge0dd916` (built before the 14-12 code; rebuild + upload only if the owner asks).
- **Demo** `D:/ohc-manual-test` on `d59d1cb` (:3000, https gateway :3443 = `<scratchpad>/https/proxy.mjs`), demo DB 0031. "DEMO Annual Health Camp" has the Vision Screening_ Computerized desk + 6 sample results, Ophthalmologist rule, `ophthal@test.vyora.local` / `Demo@1234` assigned; superadmin@test.vyora.local / superadmin@1234.

## Done 12–14-12 (see PROJECT_STATUS.md)
Ekalbara kit Excel (final) · Atladra report status · spectacles abnormal tag removed on live (253 records) · auto ophthal report page for added desks · "Sign all ready" bulk sign for specialists.

## 15-12: CRM billing Phase A + PDF + Phase B link built (local/demo only) – see PROJECT_STATUS.md bottom
Local run: embedded PG :5499 (scratchpad crmdb), `node crm.mjs start` (:3100, admin@crm.local / CrmAdmin@2026), `node demo-link-start.mjs` (:3000). Ask owner: Phase C (put CRM online)? GST answer from CA?

## 16-12 (all LIVE)
Specialist sign-off fixes · professional Reports (date from–to, camp/all, search, card per test/desk incl. added desks, click count → who) · Bulk upload lists all checked-in people; matched report creates missing result (walk-ins / test not in list).

## Open: thermal slip printing (owner 16-12)
Owner wants slip to print IMMEDIATELY after UHID at reception, no preview, no opening RawBT (like DMart billing). Today: autoPrint → window.print() (dialog) or Android directPrint → RawBT intent (app opens). USB try also showed no print. Questions asked; options: Chrome --kiosk-printing on laptop (no dialog), WebUSB/Web Serial ESC/POS (we already build ESC/POS in slip-escpos.ts), Bluetooth Classic on Android needs RawBT or own app.

## First thing next session
1. Ask whether the specialist rules + assignments for Silox Atladra are set on live (PFT → Pulmonologist, Audio → ENT, Vision → Ophthalmologist) and whether the specialists signed with "Sign all ready"; then office doctor sign-off and report delivery.
2. Printing: owner has a Helett pocketPOS Lite; slips needed system → RawBT by hand. Check RawBT direct-print setting / device pairing.
3. Ekalbara: 3 kits unknown (EAAS213, EPJC009, WALKIN-F1EVK) + "please check" rows – owner fixes via Coordinator Unlock.

## Open ideas (not built, only offered)
- Phlebotomy scanner: refuse / auto-correct 12-digit camera mis-reads.
- Block creating users on the camp laptop.
- A4 camp register with kit-sticker boxes; laptop login 12 h; Lab screen tabs Waiting / Done / Report pending; laptop load test (cmp_laptop1500).

## Rules (unchanged)
Never print real names from `files ohc client/`, docs/ or samples/ · never source env files · live changes only with the owner's explicit OK per batch ("push", "push and upload") · push only to `main` · keep Neon free · backups outside the project · how-to questions → answer only, no code changes.
