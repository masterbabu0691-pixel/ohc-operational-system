// DATABASE RESTORE (owner 04-12-2026 – restore drill). A backup file from db-backup.mjs → an EMPTY database,
// then every table is checked against the backup (row count + fingerprint).
// Never touches the live database, never writes into a database that already has data.
//
// Usage: node scripts/ops/db-restore.mjs <backupFile.ndjson.gz> <targetEnvFile>
//   targetEnvFile – settings of the EMPTY target database (DATABASE_URL), e.g. a new Neon branch or a local database
// Steps: tables created from the system's own table layout (same as a new camp laptop) + the UHID function →
// rows written parent tables first → id counters moved past the restored rows → every table verified.
import fs from "fs";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import readline from "readline";
import { spawnSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { sqlClient } = await import("file:///" + path.join(root, "scripts/test-env/dbclient.mjs").replace(/\\/g, "/"));
const [file, envFile] = process.argv.slice(2);
if (!file || !envFile) {
  console.error("Usage: node scripts/ops/db-restore.mjs <backupFile.ndjson.gz> <targetEnvFile>");
  process.exit(1);
}
const readEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const url = readEnv(path.resolve(root, envFile)).DATABASE_URL;
if (!url) throw new Error("No DATABASE_URL in " + envFile);
if (new URL(url).hostname.includes("ep-lucky-flower")) {
  console.error("REFUSING: never restore INTO the live database. Restore into a new Neon branch or a local database, check it, then switch.");
  process.exit(2);
}
const sql = sqlClient(require, url);
const existing = (await sql.query(`select count(*)::int n from pg_tables where schemaname='public'`))[0].n;
if (existing > 0) {
  const rowsIn = (await sql.query(`select coalesce(sum(n_live_tup),0)::int n from pg_stat_user_tables`))[0].n;
  if (rowsIn > 0) {
    console.error(`REFUSING: the target database already has ${existing} tables with data. Restore only into an EMPTY database.`);
    process.exit(3);
  }
}

// 1. read the backup
const rowsByTable = new Map();
let manifest = null;
const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
for await (const line of rl) {
  if (!line) continue;
  const o = JSON.parse(line);
  if (o.manifest) manifest = o.manifest;
  else (rowsByTable.get(o.t) ?? rowsByTable.set(o.t, []).get(o.t)).push(o.r);
}
if (!manifest) throw new Error("The backup file is incomplete (no manifest at the end).");
console.log(`backup of ${manifest.database} taken ${manifest.createdAt}: ${Object.keys(manifest.tables).length} tables`);

// 2. tables (same layout as the system) + UHID function
if (existing === 0) {
  const push = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["drizzle-kit", "push", "--force"], { cwd: root, shell: true, encoding: "utf8", env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
  if (push.status !== 0) throw new Error("Could not create the tables: " + (push.stdout + push.stderr).slice(-600));
}
await sql.query(fs.readFileSync(path.join(root, "src/db/sql/0023_uhid_blocks.sql"), "utf8"));
for (const f of ["0026_tests_per_employee.sql", "0027_converter_shifts_permissions.sql", "0028_camp_staff_access.sql", "0029_two_step_login.sql"]) await sql.query(fs.readFileSync(path.join(root, "src/db/sql", f), "utf8"));
// the data-fix log of earlier updates (made by migration 0025, not part of the table layout)
await sql.query(`CREATE TABLE IF NOT EXISTS migration_data_fix_log (
  id serial PRIMARY KEY, migration text NOT NULL, table_name text NOT NULL, row_id text NOT NULL,
  column_name text NOT NULL, old_value jsonb, new_value jsonb, logged_at timestamp NOT NULL DEFAULT now())`);
const targetTables = new Set((await sql.query(`select tablename from pg_tables where schemaname='public'`)).map((r) => r.tablename));
// tables only made by SQL migrations (not in the system's table layout) – created from the backup's own rows
for (const t of Object.keys(manifest.tables)) {
  if (targetTables.has(t)) continue;
  console.log(`note: table ${t} is not in the table layout – created as a plain copy`);
  const sample = rowsByTable.get(t)?.[0] ?? {};
  const cols = Object.keys(sample).length ? Object.keys(sample).map((c) => `"${c}" text`).join(", ") : `"id" text`;
  await sql.query(`create table public."${t}" (${cols})`);
  targetTables.add(t);
}

// 3. order: parent tables first (foreign keys)
const fks = await sql.query(`select tc.table_name child, ccu.table_name parent from information_schema.table_constraints tc
  join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
  where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'`);
const order = [];
const seen = new Set();
const visit = (t, stack = new Set()) => {
  if (seen.has(t) || stack.has(t)) return;
  stack.add(t);
  for (const f of fks) if (f.child === t && f.parent !== t) visit(f.parent, stack);
  seen.add(t);
  order.push(t);
};
for (const t of Object.keys(manifest.tables)) visit(t);

// 4. rows
for (const t of order) {
  const rows = rowsByTable.get(t) ?? [];
  if (!rows.length) continue;
  const cols = (await sql.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1`, [t])).map((r) => r.column_name);
  const use = cols.filter((c) => c in rows[0]);
  const list = use.map((c) => `"${c}"`).join(", ");
  for (let i = 0; i < rows.length; i += 500) {
    await sql.query(
      `insert into public."${t}" (${list}) select ${use.map((c) => `r."${c}"`).join(", ")} from jsonb_populate_recordset(null::public."${t}", $1::jsonb) r`,
      [JSON.stringify(rows.slice(i, i + 500))]
    );
  }
  process.stdout.write(`${t}: ${rows.length}\n`);
}

// 5. id counters past the restored rows
const seqs = await sql.query(`select table_name t, column_name c, pg_get_serial_sequence('public."'||table_name||'"', column_name) s
  from information_schema.columns where table_schema='public' and column_default like 'nextval%'`);
for (const s of seqs) if (s.s) await sql.query(`select setval($1, greatest(coalesce((select max("${s.c}") from public."${s.t}"), 0), 1))`, [s.s]);

// 6. verify every table against the backup
let bad = 0;
for (const [t, m] of Object.entries(manifest.tables)) {
  const hash = crypto.createHash("sha256");
  let n = 0;
  for (let off = 0; ; off += 2000) {
    const rows = await sql.query(`select to_jsonb(x) as r from public."${t}" x order by x."${m.orderBy}" limit 2000 offset ${off}`);
    for (const { r } of rows) { hash.update(JSON.stringify(r)); n++; }
    if (rows.length < 2000) break;
  }
  const ok = n === m.rows && hash.digest("hex") === m.sha256;
  if (!ok) { bad++; console.log(`MISMATCH ${t}: backup ${m.rows} rows, restored ${n}`); }
}
console.log(bad ? `\nRESTORE CHECK FAILED: ${bad} table(s) differ.` : `\nRESTORE VERIFIED: all ${Object.keys(manifest.tables).length} tables identical to the backup (row counts + fingerprints).`);
if (sql.end) await sql.end();
process.exit(bad ? 1 : 0);
