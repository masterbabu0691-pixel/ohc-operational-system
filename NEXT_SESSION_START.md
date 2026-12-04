# Start here next session (short handover – saves re-reading everything)

**Written:** 05-12-2026 00:33 IST. **Read this + PROJECT_STATUS.md only**, then continue.

## Where things stand
- **LIVE = v1.0.0** since 04-12-2026 16:53 IST: `main` @ `b981915` (tag `v1.0.0`), live DB at migration **0028**. Branch `feature/tests-per-employee` = same commit (merged by fast-forward).
- Live backup before the update: `D:Vyora-Backupsyora-backup-neondb-2026-12-04T11-20-37.ndjson.gz` (restore guide: BACKUP_AND_RESTORE.md).
- Demo `D:/ohc-manual-test` is older (8f3767b) – refresh with `demo.mjs build` if needed.
- What v1.0.0 contains: CHANGELOG.md.

## Built (now live) (all tested)
Tests per employee (everyone / selected only, extras, HR requests, DOJ print) · Excel Converter v2 (5 steps, import into camp, NOCODE-C07-0001, contractors auto-created, "X-ray also means PFT" rule, forced "not in master" choice, review Excel) · own Excel via Pre-Registration ("Check-up = Only listed tests", Employee Type, code-less rows kept, template with camp test codes) · duty shifts 1st/2nd/Night/General + shift view (Coordinator, client HR, /shifts) · Super Admin permissions (converter, shift view, staff access approval) · any staff on any non-doctor desk · PFR follows its desk (+ Excel column) · age/sex/shift strip on every desk · xlsx 0.20.3 · camp-based staff access (assign, End duty, Allow again; Super Admin switch, off by default) · doctors can't add/remove tests.

04-12: package → running camp (src/lib/camp-package-update.ts, scripts/test-env/package-update-e2e.mjs), desk uploads + Admin desks; restore drill done (scripts/ops, BACKUP_AND_RESTORE.md); faster Lab / MRD lists (server search + paging; getLabQueue(camp, opts) / getCampMrdList) + Lab selected-only fix; offline camp safety done (online Lab / Office Doctor changes never overwritten by the laptop – employees.online_edits; admin / client accounts not copied to laptops; refused Lab save no longer changes blood group); camp laptop DB updated on every start (scripts/camp-server/schema-updates.mjs – add each new table-changing migration there); offline rehearsal 48/48 (run: test camp DB `CAMP_INSTANCE=test local-db.mjs start`, scratch `camp-old-db.mjs`, `start-camp-test.mjs` on :3200, `CAMP_ENV=.env.camp-test camp-sync-test.mjs`).

Last test run: unit 408 · camp access e2e 24/24 · converter+shifts 50/50 · tests per employee 29/29 · full regression 386/386.

## Next steps
1. Owner tests the demo (redo Atladara camp: permanent list = "Only these tests", DONE = X-ray only, contract file rule "X-ray also means PFT").
2. On owner approval: Neon backup branch → apply 0026, 0027, 0028 to live (guarded apply script, never `source` env files) → merge branch to `main` → one push → smoke test live.
3. Then owner's security list and the "later" list in PROJECT_STATUS.md.

## How to run tests (test DB only – guarded against live)
- Test server: `node <scratchpad>/start-ci.mjs <scratchpad>/ci-storage` (port 3100) after `npm run build`.
- One line: `bash scripts/test-env/fresh-run.sh <suite.mjs> <creds.json>` (fresh DB + suite). Test server: `node scripts/test-env/start-ci.mjs <storage dir>`.
- Fresh DB: `TEST_ENV_FILE=.env.ci` → `reset-test.mjs` → `seed-test.mjs` → apply 0008 0009 0010 0013 0017 0018 0021 0025 0026 0027 0028 (`apply-sql.mjs <root> split <file>`) → wait 16 s.
- Suites: `scripts/test-env/e2e.mjs`, `tests-per-employee-e2e.mjs`, `converter-shifts-e2e.mjs`, `camp-staff-e2e.mjs`; unit `npx vitest run`. Run each suite on a FRESH DB.
- Demo: `node <scratchpad>/demo.mjs build` / `start` (refuses any DB but the demo one).

## Rules (never break)
Push only to `main`, in batches, only after owner approval · never run tools against live (`ep-lucky-flower`) · never `source` .env files · never commit `docs/`, `samples/`, `files ohc client/` or env files · ask the owner before product decisions (use choice questions) · keep PROJECT_STATUS.md updated with IST time.

## Files outside the project
- `D:\Vyora-Samples\Vyora_Own_Excel_Sample.xlsx` – sample for writing your own Excel.
- `D:\Vyora-Converter-Audit\` – SYSTEM_AUDIT.md, ATLADARA handover for ChatGPT, review ZIP.
