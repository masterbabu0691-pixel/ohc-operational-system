// Prints the state that migration 0004 changes, on the TEST database (refuses the live host).
import { createRequire } from "module";
import fs from "fs";
const [root, label] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const env = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const live = env(root + "/.env.local");
const test = env(root + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const h = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (h(test.DATABASE_URL) === h(live.DIRECT_URL || live.DATABASE_URL)) process.exit(2);
const sql = neon(test.DATABASE_URL);
const r = (
  await sql.query(`select
  (select count(*)::int from client_packages where active_service_ids ? 'srv_doc_exam') pkgs_broken,
  (select count(*)::int from client_packages where active_service_ids ? 'srv_doctor_exam') pkgs_with_doctor,
  (select count(*)::int from camps where config_snapshot->'serviceIds' ? 'srv_doc_exam') snaps_broken,
  (select count(*)::int from camps where config_snapshot->'services' @> '[{"id":"srv_doctor_exam"}]') snaps_with_doctor_def,
  (select count(*)::int from station_checklist where station='VITALS_ANTHROPOMETRY' and arrival_status='COMPLETED') vitals_done,
  (select count(*)::int from station_checklist where station='VISION_SCREENING' and arrival_status='COMPLETED') vision_done,
  (select count(*)::int from station_checklist where station='VITALS_ANTHROPOMETRY') vitals_rows,
  (select count(*)::int from station_checklist where station='VISION_SCREENING') vision_rows,
  (select count(*)::int from information_schema.tables where table_name='migration_data_fix_log') log_table`)
)[0];
const logRows = r.log_table ? (await sql.query("select count(*)::int n from migration_data_fix_log"))[0].n : 0;
console.log(`${(label || "").padEnd(16)}`, JSON.stringify({ ...r, log_rows: logRows }));
