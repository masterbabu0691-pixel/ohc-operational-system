#!/usr/bin/env bash
# Fresh start for the zero-internet camp rehearsal (camp-sync-test.mjs):
#   camp server database (local, .env.camp) emptied + tables + UHID function,
#   main test database (.env.ci) reset + seeded + migrations.
# The camp database must be running (node scripts/camp-server/local-db.mjs start).
# Usage: bash scripts/test-env/camp-sync-prepare.sh <credentialsFile> <migrationListFile>
set -e
CREDS="$1"; MIGS="$2"; P="$(pwd)"
echo "--- camp server: empty + tables"
TEST_ENV_FILE="${CAMP_ENV:-.env.camp}" node scripts/test-env/rebuild-test-schema.mjs "$P" | tail -1
node scripts/test-env/drizzle-push-local.mjs "${CAMP_ENV:-.env.camp}" | tail -1   # never `source` env files (fallback = LIVE)
TEST_ENV_FILE="${CAMP_ENV:-.env.camp}" node scripts/test-env/apply-sql.mjs "$P" whole src/db/sql/0023_uhid_blocks.sql | tail -1
echo "--- main test database: fresh + migrations"
export TEST_ENV_FILE=.env.ci
node scripts/test-env/reset-test.mjs "$P" | tail -1
node scripts/test-env/seed-test.mjs "$P" "$CREDS" | tail -1
node scripts/test-env/apply-sql.mjs "$P" split $(cat "$MIGS") | grep -ciE "error" || true
node scripts/test-env/apply-sql.mjs "$P" whole src/db/sql/0023_uhid_blocks.sql | tail -1
