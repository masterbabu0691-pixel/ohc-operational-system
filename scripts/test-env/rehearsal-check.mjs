// Runs the Phase 2 app against the anonymised live copy and checks real-data behaviour.
// Usage: node rehearsal-check.mjs <projectRoot> <credsFile> [baseUrl]
import fs from "fs";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3100"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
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

const actionId = (name) => Object.entries(manifest.node).find(([, v]) => Object.values(v.workers)[0].exportedName === name);
async function call(name, args, cookie, path) {
  const [id, v] = actionId(name);
  const p = path ?? "/" + Object.keys(v.workers)[0].replace(/^app\//, "").replace(/\/?page$/, "");
  const t0 = Date.now();
  const r = await fetch(baseUrl + p, {
    method: "POST", redirect: "manual",
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  let value;
  try { const ref = JSON.parse(lines.get("0")).a.replace("$@", ""); value = JSON.parse(lines.get(ref)); } catch {}
  return { value, ms: Date.now() - t0, setCookie: r.headers.get("set-cookie"), bytes: text.length };
}
const login = async (e) => (await call("loginUser", [e, creds[e].password], null, "/login")).setCookie?.match(/ohc_session=[^;]+/)?.[0];

let pass = 0, fail = 0;
const check = (n, ok, d = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? "  — " + d : ""}`); };

const sa = await login("superadmin@test.vyora.local");
const rec = await login("reception@test.vyora.local");
const coord = await login("coordinator@test.vyora.local");
const doc = await login("officedoctor@test.vyora.local");
check("Test accounts sign in on the anonymised data", Boolean(sa && rec && coord && doc));

const biggest = (await sql.query("select camp_id, count(*)::int n from employees group by 1 order by 2 desc limit 1"))[0];
const list = await call("getCampReceptionList", [biggest.camp_id], rec, "/reception");
check(`Reception list loads the largest camp (${biggest.n} employees)`, Array.isArray(list.value) && list.value.length === biggest.n, `${list.ms} ms, ${(list.bytes / 1024).toFixed(0)} KB`);

const shared = await sql.query(
  "select e.id, e.client_id from employees e join persons p on p.id=e.person_id where p.phone_key in (select phone_key from persons where phone_key is not null group by 1 having count(distinct id)>1) order by e.id"
);
let suggested = 0;
for (const e of shared) {
  const m = await call("getPossibleMatches", [e.id], rec, "/reception");
  if ((m.value || []).length) suggested++;
}
check(`Real-data 'possible same person' suggestions appear (${shared.length} records share a phone)`, shared.length === 0 || suggested > 0, `${suggested} with suggestions`);

const checkedInCamp = (await sql.query("select camp_id from employees where check_in_status='CHECKED_IN' group by 1 order by count(*) desc limit 1"))[0]?.camp_id;
const board = await call("getLiveStationBoard", [checkedInCamp], coord, "/coordinator");
check("Live station board loads on real data", Boolean(board.value?.summary), JSON.stringify(board.value?.summary));

const signed = (await sql.query("select employee_id, camp_id from doctor_reviews limit 1"))[0];
const dossier = await call("getEmployeeFullDossier", [signed.employee_id, signed.camp_id], doc, "/doctor/office");
check("Office doctor opens an existing signed record (old data still readable)", dossier.value?.review?.isSigned === true && Boolean(dossier.value?.employee));

const mrd = await call("getCampMrdRecords", [signed.camp_id], sa, "/mrd");
check("MRD camp records load", Array.isArray(mrd.value?.employees) && mrd.value.employees.length > 0, `${mrd.value?.employees?.length} employees`);

// Phase 3B: lab desk on real data — only real library parameters, no placeholder / fallback fields
const lab = await login("lab@test.vyora.local");
const lib = new Set((await sql.query("select canonical_key k from lab_parameter_aliases")).map((r) => r.k));
const lq = await call("getLabQueue", [checkedInCamp], lab, "/lab");
const keys = (lq.value || []).flatMap((e) => (e.labTests || []).flatMap((t) => t.keys));
const unknown = Array.from(new Set(keys.filter((k) => !lib.has(k))));
check("Lab queue loads on real data with only real parameters (no placeholders / Widal fallback)",
  Array.isArray(lq.value) && lq.value.length > 0 && unknown.length === 0 && !keys.includes("widal"),
  `${lq.value?.length} patients, params: ${Array.from(new Set(keys)).join(",")}${unknown.length ? " UNKNOWN: " + unknown.join(",") : ""}`);
const oldLab = (await sql.query("select employee_id, camp_id from diagnostic_records where station='PATHOLOGY_LAB' and structured_data ? 'hemoglobin' limit 1"))[0];
if (oldLab) {
  const od = await call("getEmployeeFullDossier", [oldLab.employee_id, oldLab.camp_id], doc, "/doctor/office");
  check("An older lab result (old value names) still opens for the Office Doctor", (od.value?.diagnostics || []).some((d) => d.station === "PATHOLOGY_LAB"));
}

const pre = (await sql.query("select id, camp_id from employees where check_in_status='PRE_REGISTERED' limit 1"))[0];
const ci = await call("receptionCheckIn", [{ employeeId: pre.id, campId: pre.camp_id, heightCm: "170", weightKg: "70" }], rec, "/reception");
check("First check-in after migration issues VYOHC-2026-000016", ci.value?.uhid === "VYOHC-2026-000016", ci.value?.uhid ?? ci.value?.error);
const stations = await sql.query("select station from station_checklist where employee_id=$1 order by 1", [pre.id]);
console.log("      stations created for that check-in:", stations.map((s) => s.station).join(", "));

console.log(`\n${pass} passed, ${fail} failed`);
