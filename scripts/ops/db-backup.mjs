// DATABASE BACKUP (owner 04-12-2026 – restore drill / monthly second copy).
// Every table of the database → one compressed file (rows as JSON, made by PostgreSQL itself, so values come back
// exactly), plus a manifest with row counts and a fingerprint per table (checked after a restore).
// Neon keeps its own point-in-time history; this file is the INDEPENDENT second copy (keep it off this PC too).
//
// Usage: node scripts/ops/db-backup.mjs <envFile> <outFolder> [--allow-live]
//   envFile    – e.g. .env.ci (test) or the live settings file (owner only, read-only, needs --allow-live)
//   outFolder  – where the backup file goes (NOT inside the project – it contains patient data)
// Uploaded report files (Cloudflare R2) are not in this file – R2 is its own copy.
import fs from "fs";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { sqlClient } = await import("file:///" + path.join(root, "scripts/test-env/dbclient.mjs").replace(/\\/g, "/"));

const [envFile, outDir] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const allowLive = process.argv.includes("--allow-live");
if (!envFile || !outDir) {
  console.error("Usage: node scripts/ops/db-backup.mjs <envFile> <outFolder> [--allow-live]");
  process.exit(1);
}
const readEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const env = readEnv(path.resolve(root, envFile));
const url = env.DIRECT_URL || env.DATABASE_URL;
if (!url) throw new Error("No DATABASE_URL in " + envFile);
const host = new URL(url).hostname;
const LIVE_HOST = "ep-lucky-flower";
if (host.includes(LIVE_HOST) && !allowLive) {
  console.error("REFUSING: this is the LIVE database. Only the owner runs a live backup, with --allow-live (read-only).");
  process.exit(2);
}
if (path.resolve(outDir).toLowerCase().startsWith(root.toLowerCase())) {
  console.error("REFUSING: write the backup OUTSIDE the project folder (it contains patient data).");
  process.exit(3);
}
const sql = sqlClient(require, url);
const PAGE = 2000;

const tables = (await sql.query(`select tablename from pg_tables where schemaname = 'public' order by tablename`)).map((r) => r.tablename);
fs.mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const dbName = new URL(url).pathname.replace("/", "") || "db";
const file = path.join(outDir, `vyora-backup-${dbName}-${stamp}.ndjson.gz`);
const gz = zlib.createGzip({ level: 9 });
const out = fs.createWriteStream(file);
gz.pipe(out);
const manifest = { createdAt: new Date().toISOString(), database: dbName, host: host.split(".")[0], tables: {} };

for (const t of tables) {
  // stable order: by the first column of the primary key (or the first column)
  const keyCol =
    (await sql.query(
      `select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = $1::regclass and i.indisprimary limit 1`,
      [`public."${t}"`]
    ))[0]?.attname ??
    (await sql.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position limit 1`, [t]))[0].column_name;
  let n = 0;
  const hash = crypto.createHash("sha256");
  for (let off = 0; ; off += PAGE) {
    const rows = await sql.query(`select to_jsonb(x) as r from public."${t}" x order by x."${keyCol}" limit ${PAGE} offset ${off}`);
    for (const { r } of rows) {
      const line = JSON.stringify({ t, r });
      gz.write(line + "\n");
      hash.update(JSON.stringify(r));
      n++;
    }
    if (rows.length < PAGE) break;
  }
  manifest.tables[t] = { rows: n, sha256: hash.digest("hex"), orderBy: keyCol };
  process.stdout.write(`${t}: ${n}\n`);
}
gz.write(JSON.stringify({ manifest }) + "\n");
gz.end();
await new Promise((r) => out.on("finish", r));
fs.writeFileSync(file.replace(/\.ndjson\.gz$/, ".manifest.json"), JSON.stringify(manifest, null, 2));
const total = Object.values(manifest.tables).reduce((a, b) => a + b.rows, 0);
console.log(`\nBackup written: ${file}\n${tables.length} tables, ${total} rows, ${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} MB`);
if (sql.end) await sql.end();
