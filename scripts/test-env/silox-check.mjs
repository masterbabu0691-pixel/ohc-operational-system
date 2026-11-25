// Verifies the owner's real Silox situation on the ANONYMISED live copy after 0001–0005:
// demo records hidden, and the employee list (sitting in the archived demo camp "KALAKI")
// can now be uploaded to the real camp, linking everyone to their existing person record.
// Usage: node silox-check.mjs <projectRoot> <credsFile> [baseUrl]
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
const byName = (n) => Object.entries(manifest.node).find(([, v]) => Object.values(v.workers)[0].exportedName === n);
async function call(name, args, cookie, path) {
  const [id] = byName(name);
  const r = await fetch(baseUrl + path, {
    method: "POST", redirect: "manual",
    headers: { "Next-Action": id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(args),
  });
  const text = await r.text();
  const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  let value;
  try { const ref = JSON.parse(lines.get("0")).a.replace("$@", ""); value = JSON.parse(lines.get(ref)); } catch {}
  return { value, setCookie: r.headers.get("set-cookie") };
}
const login = async (e) => (await call("loginUser", [e, creds[e].password], null, "/login")).setCookie?.match(/ohc_session=[^;]+/)?.[0];
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? "  — " + d : ""}`); };

const rec = await login("reception@test.vyora.local");
const sa = await login("superadmin@test.vyora.local");
const REAL_CLIENT = "cli_ih8L3CczcB", REAL_CAMP = "cmp_CnffQXHQLJ", KALAKI = "cmp_Ohk71HNs_d";

const camps = (await call("getCampsList", [], rec, "/reception")).value || [];
const ids = new Set(camps.map((c) => c.id));
check("Desks no longer show the demo clients' camps or the archived demo camps",
  ids.has(REAL_CAMP) && !ids.has(KALAKI) && !ids.has("cmp_4s5xZhEZiv") && !ids.has("cmp_G7-nPmbDYN") && !ids.has("cmp_WqtgTv7S2L"),
  `${camps.length} camps visible`);
const all = (await call("getCampsList", [{ includeArchived: true }], sa, "/camps")).value || [];
check("Super Admin can still see archived records when asked (nothing deleted)", all.some((c) => c.id === KALAKI));

// The real employee list sits in KALAKI — upload it to the real camp now.
const kalakiRows = await sql.query("select emp_code, full_name, age, gender from employees where camp_id=$1", [KALAKI]);
const before = (await sql.query("select count(*)::int n from employees where camp_id=$1", [REAL_CAMP]))[0].n;
const up = (await call("bulkUploadEmployees", [REAL_CAMP, REAL_CLIENT, kalakiRows.map((r) => ({ empCode: r.emp_code, fullName: r.full_name, age: r.age, gender: r.gender }))], rec, "/camps")).value;
const after = (await sql.query("select count(*)::int n from employees where camp_id=$1", [REAL_CAMP]))[0].n;
check(`Uploading the ${kalakiRows.length}-employee list to the REAL camp works (old system dropped it)`,
  up?.success === true && after === before + up.count && up.count > 0,
  JSON.stringify({ inserted: up?.count, returning: up?.returning, skipped: up?.skippedExisting, rejected: up?.rejected, before, after }));
check("Everyone uploaded is linked to their existing person record (no duplicate people)", up?.returning === up?.count);
const dupPersons = await sql.query("select count(*)::int n from (select person_id from employees where camp_id=$1 group by 1 having count(*)>1) x", [REAL_CAMP]);
check("No person appears twice in the real camp", dupPersons[0].n === 0);
const marked = await sql.query("select count(*)::int n from employees where camp_id=$1 and check_in_status='ATTENDED_OTHER_SITE'", [REAL_CAMP]);
check("Archived demo camps never cause 'Attended at other site'", marked[0].n === 0);
console.log(`\n${pass} passed, ${fail} failed`);
