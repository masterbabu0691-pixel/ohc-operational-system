// MANUAL TEST COPY only: shrink the LOAD TEST data (10,000 people) to a small showcase set so screens are quick,
// keeping people in every interesting state (signed + specialists, X-ray done, ECG done, Zinc, mid-way, not yet arrived).
// Everyone else in the LOAD TEST client is deleted with their desk records and file rows (+ stored files).
// Usage: node load-trim.mjs <manualCopyRoot> [--apply]      (without --apply: dry run, prints what stays)
import fs from "fs";
import path from "path";
import { createRequire } from "module";
const [root, flag] = process.argv.slice(2);
const APPLY = flag === "--apply";
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/.env.branch");
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(test.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live database"); process.exit(2); }
const sql = neon(test.DATABASE_URL);
const q = (t, p = []) => sql.query(t, p);

const LOAD = `select c.id from camps c join clients k on k.id = c.client_id where k.name = 'LOAD TEST Industries Pvt Ltd'`;
const done = (st) => `exists (select 1 from station_checklist s where s.employee_id = e.id and s.station = '${st}' and s.arrival_status = 'COMPLETED')`;
const signed = `exists (select 1 from doctor_reviews d where d.employee_id = e.id and d.is_signed)`;
const groups = [
  // [label, where, per camp]
  ["Signed report + specialist signs", `${signed} and exists (select 1 from specialist_signoffs x where x.employee_id = e.id)`, 12],
  ["X-ray done, report not signed yet", `${done("CHEST_XRAY")} and not ${signed}`, 6],
  ["ECG done, report not signed yet", `${done("ECG")} and not ${signed}`, 6],
  ["Waiting at X-ray desk", `e.check_in_status = 'CHECKED_IN' and not ${done("CHEST_XRAY")}`, 5],
  ["Waiting at ECG desk", `e.check_in_status = 'CHECKED_IN' and not ${done("ECG")}`, 5],
  ["Zinc container, checked in", `e.special_container_required and e.check_in_status = 'CHECKED_IN'`, 6],
  ["Zinc container, not arrived yet", `e.special_container_required and e.check_in_status = 'PRE_REGISTERED'`, 6],
  ["Field doctor done, waiting for office doctor", `${done("FIELD_DOCTOR_EXAM")} and not ${signed}`, 5],
  ["Checked in, still at the early desks", `e.check_in_status = 'CHECKED_IN' and not ${done("FIELD_DOCTOR_EXAM")}`, 6],
  ["Not arrived yet (pre-registered)", `e.check_in_status = 'PRE_REGISTERED' and not e.special_container_required`, 10],
];
const camps = await q(`select id, name from camps where id in (${LOAD}) order by name`);
const keep = new Set();
const table = [];
for (const c of camps) {
  const big = c.name.includes("5000");
  for (const [label, where, n] of groups) {
    const rows = await q(`select e.id from employees e where e.camp_id = $1 and ${where} order by e.emp_code limit $2`, [c.id, big ? n * 2 : n]);
    let added = 0;
    for (const r of rows) if (!keep.has(r.id)) { keep.add(r.id); added++; }
    table.push([c.name, label, added]);
  }
}
const all = (await q(`select e.id from employees e where e.camp_id in (${LOAD})`)).map((r) => r.id);
const drop = all.filter((id) => !keep.has(id));
for (const r of table) console.log(`${r[0].padEnd(28)} ${r[1].padEnd(46)} ${r[2]}`);
console.log(`\nLOAD TEST people now: ${all.length} | keep: ${keep.size} | delete: ${drop.length}`);
if (!APPLY) { console.log("Dry run only. Add --apply to delete."); process.exit(0); }

const storeDir = path.resolve(root, "storage-data");
const keys = (await q(`select storage_key from files where employee_id = any($1)`, [drop])).map((r) => r.storage_key).filter(Boolean);
const children = ["specialist_signoffs", "doctor_reviews", "correction_requests", "field_doctor_exams", "diagnostic_records", "mrd_dossiers", "station_checklist", "station_checklist_archive"];
const res = await sql.transaction([
  ...children.map((t) => sql.query(`delete from ${t} where employee_id = any($1)`, [drop])),
  sql.query(`update files set replaced_by_file_id = null where replaced_by_file_id in (select id from files where employee_id = any($1))`, [drop]),
  sql.query(`delete from files where employee_id = any($1)`, [drop]),
  sql.query(`delete from employees where id = any($1)`, [drop]),
]);
console.log(`deleted ${drop.length} people (one transaction, ${res.length} steps)`);
let removed = 0;
for (const k of keys) {
  const p = path.resolve(storeDir, k);
  if (!p.startsWith(storeDir + path.sep)) continue;
  try { fs.unlinkSync(p); removed++; } catch {}
}
console.log(`removed ${removed} stored files of deleted people`);
const left = await q(`select c.name, count(e.id)::int n from camps c left join employees e on e.camp_id = c.id where c.id in (${LOAD}) group by 1 order by 1`);
for (const r of left) console.log(` ${r.name}: ${r.n} people`);
