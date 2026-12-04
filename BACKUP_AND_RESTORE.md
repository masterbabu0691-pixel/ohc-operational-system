# Backup and restore – Vyora OHC

**Drill done:** 04-12-2026 on the TEST database (never live): 37 tables, 18,398 rows backed up (0.21 MB), restored into an
empty database in 17 seconds, **every table identical** (row counts + fingerprints). The system ran on the restored copy:
Super Admin signed in with the same password, all camps and counts were there.

## Two safety nets
| | What | Who / when |
|---|---|---|
| 1 | **Neon history** (point-in-time restore) – Neon keeps the database's recent history automatically. | Always on. How far back depends on the Neon plan (check in Neon → Settings → "History retention"). |
| 2 | **Our own backup file** (`scripts/ops/db-backup.mjs`) – an independent copy, kept off Neon. | Owner, **once a month** (and before every big update). |

Uploaded report files (PDFs, photos) are in Cloudflare R2, which is its own storage – not part of these backups.

## Monthly backup (owner, about 1 minute)
1. Open a terminal in the project folder.
2. Run (live settings file, read-only):
   `node scripts/ops/db-backup.mjs <live-settings-file> D:\Vyora-Backups --allow-live`
3. Two files appear in `D:\Vyora-Backups`: `vyora-backup-…ndjson.gz` (the data) and `…manifest.json` (counts).
4. Copy **both** to a second place (encrypted pen drive / password-protected Google Drive folder). They contain patient data – never email them, never put them in the project folder (the script refuses that).

## If something goes wrong (data deleted or damaged)
**First choice – Neon history (fastest):**
1. Neon → project → **Branches → Restore** (or "Create branch from point in time").
2. Pick a time **just before** the problem → create a **new branch** (do NOT overwrite the main branch).
3. Check the new branch (Claude can connect the test tools to it and compare).
4. When it is right: point Vercel's `DATABASE_URL` to the new branch (or restore the main branch from it in Neon) → redeploy.

**Second choice – our backup file (if Neon history is too short or Neon itself is unavailable):**
1. Create an **empty** database (new Neon branch with no data, or a local PostgreSQL 18).
2. `node scripts/ops/db-restore.mjs <backup-file.ndjson.gz> <settings-file-of-the-EMPTY-database>`
3. It creates the tables, writes all rows, and ends with **"RESTORE VERIFIED"** (or lists any table that differs).
4. Check the copy, then switch Vercel to it as above.

## Safety built into the scripts
- Backup refuses the live database unless the owner adds `--allow-live` (it only reads).
- Backup refuses to write inside the project folder.
- Restore **never** writes into the live database and **never** into a database that already has data.
- Restore checks every table against the backup's fingerprints.

## Drill again
Every 3 months (or after big updates): back up the TEST database, restore it into an empty local database, confirm
"RESTORE VERIFIED". Claude can run the drill on request.
