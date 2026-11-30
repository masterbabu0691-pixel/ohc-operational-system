// PROTOTYPE of "camp download" (owner 30-11-2026: "how can I see the offline camp?").
// Copies the MANUAL TEST COPY's data (DEMO camp, LOAD camps, users with demo passwords, settings, files)
// into the camp server's local database, so the same camp can be used with zero internet.
// Reads the test copy only; refuses the live database. Activity logs are not copied (history stays online).
//
// Usage: node scripts/camp-server/copy-from-test.mjs <manualTestCopyRoot>
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [testRoot = "D:/ohc-manual-test"] = process.argv.slice(2);
const require = createRequire(path.join(here, "package.json"));
const { neon } = require("@neondatabase/serverless");
const { Client } = require("pg");
const env = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    })
  );
const live = env(path.join(testRoot, ".env.local"));
const source = env(path.join(testRoot, ".env.branch"));
const camp = env(path.join(here, ".env.camp"));
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(source.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) {
  console.error("REFUSING: the source is the live database.");
  process.exit(2);
}

const src = neon(source.DATABASE_URL);
const dst = new Client({ connectionString: camp.DATABASE_URL, options: "-c timezone=UTC" });
await dst.connect();

const SKIP = new Set(["audit_logs", "login_attempts"]);
const tables = (await dst.query(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`)).rows.map((r) => r.table_name);

await dst.query("BEGIN");
await dst.query("SET session_replication_role = replica"); // load in any order (links checked by the data itself)
await dst.query(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`);
let total = 0;
for (const t of tables) {
  if (SKIP.has(t)) continue;
  const cols = (await dst.query(`select column_name, data_type from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [t])).rows;
  const rows = await src.query(`select * from "${t}"`);
  if (!rows.length) continue;
  const names = cols.map((c) => `"${c.column_name}"`).join(", ");
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const params = [];
    const values = chunk.map((r) => {
      const ph = cols.map((c) => {
        let v = r[c.column_name];
        if (v !== null && v !== undefined && (c.data_type === "json" || c.data_type === "jsonb")) v = JSON.stringify(v);
        if (v instanceof Date) v = v.toISOString().replace("T", " ").replace("Z", "");
        params.push(v === undefined ? null : v);
        return `$${params.length}`;
      });
      return `(${ph.join(", ")})`;
    });
    await dst.query(`insert into "${t}" (${names}) values ${values.join(", ")}`, params);
  }
  total += rows.length;
  console.log(`${t.padEnd(28)} ${rows.length}`);
}
await dst.query("COMMIT");
await dst.end();

// Report files (PDFs, photos, signatures, stamp) — the camp server keeps its own copy.
const from = path.join(testRoot, "storage-data");
const to = path.join(here, "camp-data", "files");
fs.cpSync(from, to, { recursive: true });
console.log(`\ncopied ${total} rows + report files into the camp server (activity logs stay online)`);
