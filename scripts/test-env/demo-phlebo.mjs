// Demo barcodes for Phlebotomy on the MANUAL TEST COPY (DEMO camp), through the app's own actions:
//   urine-verify (blood taken, urine pending), handover (blood + urine), special container Zinc (walk-ins).
// Also marks ~2% of the untouched LOAD TEST employees as needing a Zinc container.
// Usage: node demo-phlebo.mjs <manualCopyRoot> <credsFile> [baseUrl]
import fs from "fs";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { neon } = require("@neondatabase/serverless");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/.env.branch");
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(test.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live database"); process.exit(2); }
const sql = neon(test.DATABASE_URL);
const q = (t, p = []) => sql.query(t, p);
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = id; }
async function call(name, args, cookie, path) {
  const res = await fetch(baseUrl + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
  const line = (await res.text()).split("\n").find((l) => l.startsWith("1:"));
  return { value: line ? JSON.parse(line.slice(2)) : null, setCookie: res.headers.get("set-cookie") };
}
const login = async (email) => (await call("auth-actions.loginUser", [email, creds[email].password], null, "/login")).setCookie.match(/ohc_session=[^;]+/)[0];
const RC = await login("reception@test.vyora.local");
const PH = await login("phlebo@test.vyora.local");
const ok = (label, r) => console.log(`${r.value?.success ? "OK  " : "FAIL"} ${label}${r.value?.success ? "" : "  — " + JSON.stringify(r.value).slice(0, 160)}`);

const camp = (await q("select c.id from camps c join clients k on k.id=c.client_id where c.name='DEMO Annual Health Camp' and k.name='DEMO Steel Industries Pvt Ltd'"))[0];
const C = camp.id;
const out = [];

async function checkIn(code) {
  const e = (await q("select id, full_name, check_in_status from employees where camp_id=$1 and emp_code=$2", [C, code]))[0];
  if (e.check_in_status !== "CHECKED_IN") ok(`check-in ${code}`, await call("clinical-actions.receptionCheckIn", [{ employeeId: e.id, campId: C, heightCm: "168", weightKg: "66" }], RC, "/reception"));
  return e;
}
async function collect(e, kit, blood, urine, special = false) {
  const cur = (await q("select lab_kit_barcode from employees where id=$1", [e.id]))[0];
  if (cur.lab_kit_barcode) return console.log(`..   ${e.full_name} already has kit ${cur.lab_kit_barcode}`);
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: e.id, campId: C, station: "PHLEBOTOMY", want: "ARRIVED" }], PH, "/phlebotomy");
  ok(`collect ${e.full_name} (${kit})`, await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: e.id, campId: C, scannedBarcode: kit, bloodCollected: blood, urineCollected: urine, specialContainerCollected: special }], PH, "/phlebotomy"));
}

// Urine verify: blood taken, urine to be dropped later
for (const code of ["DEMO006", "DEMO007"]) {
  const e = await checkIn(code);
  await collect(e, `DEMO-KIT-${code.slice(4)}`, true, false);
  out.push(["Scan-to-Verify Urine", `DEMO-KIT-${code.slice(4)}`, e.full_name, "blood taken, urine pending"]);
}
// Handover: blood + urine collected
for (const code of ["DEMO008", "DEMO009"]) {
  const e = await checkIn(code);
  await collect(e, `DEMO-KIT-${code.slice(4)}`, true, true);
  out.push(["Lab Handover (rider)", `DEMO-KIT-${code.slice(4)}`, e.full_name, "blood + urine collected"]);
}
// Special container Zinc: walk-ins registered with the Zinc tube
const pkgIds = (await q("select (config_snapshot->'serviceIds') ids from camps where id=$1", [C]))[0]?.ids ?? [];
for (const [name, zincTaken, urine] of [["Zinc Demo Ramesh", true, true], ["Zinc Demo Seema", false, true], ["Zinc Demo Arif", false, false]]) {
  let e = (await q("select id, full_name from employees where camp_id=$1 and full_name=$2", [C, name]))[0];
  if (!e) {
    const r = await call("reception-actions.registerWalkInEmployeeAndCheckIn", [{ campId: C, fullName: name, age: 38, gender: name.includes("Seema") ? "FEMALE" : "MALE", heightCm: "170", weightKg: "70", assignedServiceIds: pkgIds, specialContainerRequired: true, specialContainerName: "Zinc" }], RC, "/reception");
    ok(`walk-in ${name} (Zinc)`, r);
    e = (await q("select id, full_name from employees where camp_id=$1 and full_name=$2", [C, name]))[0];
  }
  const kit = `DEMO-ZN-${name.split(" ")[2].toUpperCase()}`;
  await collect(e, kit, true, urine, zincTaken);
  out.push(["Special container Zinc", kit, name, `blood ✓, urine ${urine ? "✓" : "pending"}, Zinc ${zincTaken ? "✓ collected" : "PENDING"}`]);
}

// LOAD TEST: ~2% of the employees nobody has started yet need a Zinc container
const load = await q(`update employees e set special_container_required = true, special_container_name = 'Zinc'
  from camps c join clients k on k.id = c.client_id
  where e.camp_id = c.id and k.name = 'LOAD TEST Industries Pvt Ltd' and e.check_in_status = 'PRE_REGISTERED'
    and right(e.emp_code, 2) in ('17', '67') and e.special_container_required = false
  returning e.emp_code`);
console.log(`LOAD TEST: ${load.length} not-yet-started employees now need a Zinc container`);

console.log("\nDEMO BARCODES (Phlebotomy desk, camp 'DEMO Annual Health Camp')");
for (const [use, kit, who, state] of out) console.log(` - ${use}: ${kit}  →  ${who}  (${state})`);
