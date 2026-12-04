// Test camp DB (.env.camp-test, 127.0.0.1:5545 only): empty → current tables → remove 0026-0028 parts ("old laptop")
// → run the new every-start update → check every new column / table is back.
import fs from "fs"; import { spawnSync } from "child_process"; import { createRequire } from "module";
import { fileURLToPath as __f } from "url";
const root = __f(new URL("../..", import.meta.url)).split(String.fromCharCode(92)).join("/").replace(/[/]$/, "");
const require = createRequire(root + "/package.json"); const { Client } = require("pg");
const env = Object.fromEntries(fs.readFileSync(root + "/.env.camp-test", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const u = new URL(env.DATABASE_URL); if (u.hostname !== "127.0.0.1" || u.port !== "5545") { console.error("REFUSING: not the test camp DB"); process.exit(2); }
const c = new Client({ connectionString: env.DATABASE_URL }); await c.connect();
await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
const push = spawnSync("npx.cmd", ["drizzle-kit", "push", "--force"], { cwd: root, shell: true, env: { ...process.env, DATABASE_URL: env.DATABASE_URL, DIRECT_URL: env.DATABASE_URL }, encoding: "utf8" });
console.log("drizzle push:", push.status === 0 ? "ok" : (push.stdout + push.stderr).slice(-400));
await c.query(fs.readFileSync(root + "/src/db/sql/0023_uhid_blocks.sql", "utf8"));
const NEW_COLS = [["employees", ["planned_service_ids", "date_of_joining", "declared_blood_group", "blood_group_mismatch", "extra_details", "duty_shift", "employee_type"]], ["clients", ["print_doj", "shift_monitoring"]], ["client_packages", ["optional_service_ids"]], ["users", ["extra_permissions", "access_until"]]];
for (const t of ["camp_staff", "converter_projects", "visit_test_changes", "test_change_requests"]) await c.query(`DROP TABLE IF EXISTS ${t} CASCADE`);
for (const [t, cols] of NEW_COLS) for (const col of cols) await c.query(`ALTER TABLE ${t} DROP COLUMN IF EXISTS ${col}`);
const count = async () => {
  const r = await c.query(`select table_name, column_name from information_schema.columns where table_schema='public'`);
  const have = new Set(r.rows.map((x) => `${x.table_name}.${x.column_name}`));
  const tables = new Set(r.rows.map((x) => x.table_name));
  const miss = NEW_COLS.flatMap(([t, cols]) => cols.filter((col) => !have.has(`${t}.${col}`)).map((col) => `${t}.${col}`));
  const missT = ["camp_staff", "converter_projects", "visit_test_changes", "test_change_requests"].filter((t) => !tables.has(t));
  return { missingColumns: miss.length, missingTables: missT.length };
};
console.log("old laptop DB:", JSON.stringify(await count()));
const { applyCampSchemaUpdates } = await import("file:///" + root + "/scripts/camp-server/schema-updates.mjs");
const done = await applyCampSchemaUpdates(c, root, (m) => console.log(m));
console.log("after update:", JSON.stringify(await count()), done.join(", "));
await applyCampSchemaUpdates(c, root, (m) => console.log("second start:", m));
console.log("after a second start:", JSON.stringify(await count()));
await c.end();
