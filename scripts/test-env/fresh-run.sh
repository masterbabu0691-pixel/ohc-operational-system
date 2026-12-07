#!/bin/bash
# Fresh CI test database, then one suite.   Usage: bash scripts/test-env/fresh-run.sh <suite.mjs> <credentials.json> [tail-lines]
# Every script below refuses any database except the CI test one (.env.ci → vyora_ci). Never `source` env files.
R="$(cd "$(dirname "$0")/../.." && pwd)"; CREDS="$2"
export TEST_ENV_FILE=.env.ci
cd "$R"
node scripts/test-env/reset-test.mjs "$R" >/dev/null 2>&1 || { echo "reset failed"; exit 1; }
node scripts/test-env/seed-test.mjs "$R" "$CREDS" >/dev/null 2>&1 || { echo "seed failed"; exit 1; }
for f in 0008 0009 0010 0013 0017 0018 0021 0025 0026 0027 0028 0029 0030 0031; do
  node scripts/test-env/apply-sql.mjs "$R" split "$(ls src/db/sql/${f}_*.sql | grep -v rollback | head -1)" >/dev/null 2>&1 || { echo "sql $f failed"; exit 1; }
done
sleep 16   # the test server's caches expire
node "scripts/test-env/$1" "$R" "$CREDS" 2>&1 | tail -"${3:-3}"
