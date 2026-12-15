# Start here next session (short handover – saves re-reading everything)

**Written:** 14-12-2026 18:40 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE** = `main` @ `d59d1cb` (pushed 14-12 ~17:20 IST, Vercel "Deployment has completed"), live DB migration **0031** (unchanged since 07-12). Last live backup: `D:/Vyora-Backups/vyora-backup-neondb-2026-12-14T10-23-20.ndjson.gz` (taken before the spectacles fix).
- **Camp laptop package** still `v1.1.0-41-ge0dd916` (built before the 14-12 code; rebuild + upload only if the owner asks).
- **Demo** `D:/ohc-manual-test` on `d59d1cb` (:3000, https gateway :3443 = `<scratchpad>/https/proxy.mjs`), demo DB 0031. "DEMO Annual Health Camp" has the Vision Screening_ Computerized desk + 6 sample results, Ophthalmologist rule, `ophthal@test.vyora.local` / `Demo@1234` assigned; superadmin@test.vyora.local / superadmin@1234.

## Done 12–14-12 (see PROJECT_STATUS.md)
Ekalbara kit Excel (final) · Atladra report status · spectacles abnormal tag removed on live (253 records) · auto ophthal report page for added desks · "Sign all ready" bulk sign for specialists.

## 15-12: CRM billing Phase A + PDF + Phase B link built (local/demo only) – see PROJECT_STATUS.md bottom
Local run: embedded PG :5499 (scratchpad crmdb), `node crm.mjs start` (:3100, admin@crm.local / CrmAdmin@2026), `node demo-link-start.mjs` (:3000). Ask owner: Phase C (put CRM online)? GST answer from CA?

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
