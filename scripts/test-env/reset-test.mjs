import { sqlClient } from "./dbclient.mjs";
import { createRequire } from "module"; import fs from "fs";
const [root] = process.argv.slice(2);
const require = createRequire(root + "/package.json"); const { neon } = require("@neondatabase/serverless");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const h = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (h(test.DATABASE_URL) === h(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live host"); process.exit(2); }
const sql = sqlClient(require, test.DATABASE_URL);
// Extra guard: only reset a database that clearly holds test data — seeded test clients,
// clients created by the test scripts (names starting "TEST "), or the anonymised live copy.
const anonymised = await sql
  .query("select 1 from system_settings where key = 'test_dataset' limit 1")
  .then((r) => r.length > 0)
  .catch(() => false);
const marker = await sql.query("select count(*)::int n from clients where id not like 'cli_test%' and name not like 'TEST %'");
if (marker[0].n > 0 && !anonymised) { console.error("REFUSING: test DB contains non-test clients"); process.exit(3); }
await sql.query(`TRUNCATE audit_logs, login_attempts, correction_requests, phlebotomy_handovers, mrd_dossiers, doctor_reviews,
  field_doctor_exams, diagnostic_records, station_checklist, staff_attendance, staff_documents, employees, camps,
  client_packages, agencies, users, clients, services, lab_parameter_aliases, system_settings, uhid_sequence,
  client_employees, persons, station_checklist_archive RESTART IDENTITY CASCADE`);
// 0022 (zero-internet camps): returned UHIDs and camp server links start empty too (when present).
await sql.query("TRUNCATE uhid_spare_ranges, camp_offline_links RESTART IDENTITY").catch(() => {});
console.log("test DB reset");
