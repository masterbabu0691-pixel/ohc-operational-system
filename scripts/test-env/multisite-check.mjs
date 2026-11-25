// Scenario reported by the owner (25-11-2026): ONE company, TWO camps at different places.
// Previously the second camp could not be pre-registered. Runs against the TEST database.
// Usage: node multisite-check.mjs <projectRoot> <credsFile> [baseUrl]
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

const sa = await login("superadmin@test.vyora.local");
const co = await login("coordinator@test.vyora.local");
const rec = await login("reception@test.vyora.local");
const nurse = await login("nurse@test.vyora.local");

// 1. Company with one package
const cl = await call("createClientWithPackage", [{
  name: "TEST Dual Site Industries", code: "DUALSITE", agenciesList: ["Direct Payroll"],
  packageName: "Dual Site Package", selectedServiceIds: ["srv_vitals", "srv_vision", "srv_cbc", "srv_xray", "srv_ecg", "srv_doctor_exam"],
}], sa, "/clients");
check("Super Admin creates the company", cl.value?.success === true, cl.value?.error);
const clientId = cl.value?.clientId;
const pkgId = (await sql.query("select id from client_packages where client_id=$1", [clientId]))[0]?.id;

// 2. Two camps at different places, same dates
const mk = async (name, location) =>
  (await call("createCamp", [{ clientId, packageId: pkgId, name, location, startDate: "2026-12-01", endDate: "2026-12-02" }], co, "/camps")).value;
const site1 = await mk("Dual Site — Vadodara Plant", "Vadodara");
const site2 = await mk("Dual Site — Halol Plant", "Halol");
check("Coordinator creates TWO camps for the same company (different places, same dates)", site1?.success && site2?.success);

// 3. Pre-registration
const listA = [1, 2, 3, 4, 5].map((i) => ({ empCode: `DS00${i}`, fullName: `Dual Worker ${String.fromCharCode(64 + i)}`, age: 30 + i, gender: "MALE" }));
const listB = [6, 7, 8].map((i) => ({ empCode: `DS00${i}`, fullName: `Halol Worker ${String.fromCharCode(64 + i)}`, age: 25 + i, gender: "FEMALE" }));
const up = async (campId, rows) => (await call("bulkUploadEmployees", [campId, clientId, rows], rec, "/camps")).value;

const u1 = await up(site1.campId, listA);
check("Site 1: 5 employees pre-registered", u1?.count === 5, JSON.stringify({ count: u1?.count, error: u1?.error }));
const u2 = await up(site2.campId, listA);
check("Site 2: SAME 5-employee list pre-registers too (old system silently dropped all of them)", u2?.count === 5 && u2?.returning === 5, JSON.stringify({ count: u2?.count, returning: u2?.returning, error: u2?.error }));
const u3 = await up(site2.campId, listB);
check("Site 2: a different list (3 Halol-only employees) pre-registers", u3?.count === 3, JSON.stringify({ count: u3?.count }));
const u4 = await up(site2.campId, listA);
check("Uploading the same file to Site 2 again does not create duplicates", u4?.count === 0 && u4?.skippedExisting === 5, JSON.stringify({ count: u4?.count, skipped: u4?.skippedExisting }));

const l1 = (await call("getCampReceptionList", [site1.campId], rec, "/reception")).value || [];
const l2 = (await call("getCampReceptionList", [site2.campId], rec, "/reception")).value || [];
check("Reception sees 5 at Site 1 and 8 at Site 2", l1.length === 5 && l2.length === 8, `${l1.length} / ${l2.length}`);

// 4. Live camp work at Site 2
const ds1Site2 = l2.find((e) => e.empCode === "DS001");
const ds6Site2 = l2.find((e) => e.empCode === "DS006");
const ci1 = (await call("receptionCheckIn", [{ employeeId: ds6Site2.id, campId: site2.campId, heightCm: "160", weightKg: "55" }], rec, "/reception")).value;
check("Check-in works at Site 2", ci1?.success === true && /^VYOHC-/.test(ci1?.uhid || ""), ci1?.uhid ?? ci1?.error);
const wi = (await call("registerWalkInEmployeeAndCheckIn", [{ campId: site2.campId, fullName: "Walk In Halol", heightCm: "", weightKg: "", assignedServiceIds: ["srv_vitals"] }], rec, "/reception")).value;
check("Walk-in works at Site 2", wi?.success === true, wi?.error);

const ds1Site1 = l1.find((e) => e.empCode === "DS001");
const statusOf = async (campId, code) =>
  (await sql.query("select check_in_status s from employees where camp_id=$1 and emp_code=$2", [campId, code]))[0]?.s;

// --- "Attended at other site" (owner decision 25-11-2026)
const ciA = (await call("receptionCheckIn", [{ employeeId: ds1Site1.id, campId: site1.campId, heightCm: "170", weightKg: "70" }], rec, "/reception")).value;
check("Check-in at Site 1 succeeds", ciA?.success === true, ciA?.error);
check("…and his Site 2 pre-registration becomes 'Attended at other site'", (await statusOf(site2.campId, "DS001")) === "ATTENDED_OTHER_SITE");
const l2b = (await call("getCampReceptionList", [site2.campId], rec, "/reception")).value || [];
check("Site 2 reception shows WHERE he attended", l2b.find((e) => e.empCode === "DS001")?.attendedAtCampName === "Dual Site — Vadodara Plant", l2b.find((e) => e.empCode === "DS001")?.attendedAtCampName);
const warn = (await call("receptionCheckIn", [{ employeeId: ds1Site2.id, campId: site2.campId, heightCm: "170", weightKg: "70" }], rec, "/reception")).value;
check("If he turns up at Site 2, reception gets a warning first", warn?.success === false && warn?.needsConfirmation === true && /Vadodara/.test(warn?.error || ""), warn?.error);
const ciB = (await call("receptionCheckIn", [{ employeeId: ds1Site2.id, campId: site2.campId, heightCm: "170", weightKg: "70", confirmOtherSite: true }], rec, "/reception")).value;
check("…and can continue on purpose, keeping ONE UHID at both sites", ciB?.success === true && ciA?.uhid === ciB?.uhid, `${ciA?.uhid} / ${ciB?.uhid}`);

const ds2Site1 = l1.find((e) => e.empCode === "DS002");
await call("receptionCheckIn", [{ employeeId: ds2Site1.id, campId: site1.campId, heightCm: "", weightKg: "" }], rec, "/reception");
const b2 = (await call("getLiveStationBoard", [site2.campId], co, "/coordinator")).value;
check("Site 2 board: people who attended Site 1 are NOT counted as pending", b2?.summary?.checkedIn === 3 && b2?.summary?.preRegistered === 5, JSON.stringify(b2?.summary));

// Late upload to another overlapping site → already-attended people marked straight away
const ds3Site1 = l1.find((e) => e.empCode === "DS003");
await call("receptionCheckIn", [{ employeeId: ds3Site1.id, campId: site1.campId, heightCm: "", weightKg: "" }], rec, "/reception");
const site3 = await mk("Dual Site — Savli Plant", "Savli");
await up(site3.campId, [listA[2], listA[3]]);
check("Late upload: someone already checked in today is marked 'Attended at other site' immediately", (await statusOf(site3.campId, "DS003")) === "ATTENDED_OTHER_SITE" && (await statusOf(site3.campId, "DS004")) === "PRE_REGISTERED");

// A camp on DIFFERENT dates (next year) is a separate checkup and must not be affected
const nextYear = (await call("createCamp", [{ clientId, packageId: pkgId, name: "Dual Site — 2027 Annual", location: "Vadodara", startDate: "2027-12-01", endDate: "2027-12-02" }], co, "/camps")).value;
await up(nextYear.campId, [listA[4]]);
const ds5Site1 = l1.find((e) => e.empCode === "DS005");
await call("receptionCheckIn", [{ employeeId: ds5Site1.id, campId: site1.campId, heightCm: "", weightKg: "" }], rec, "/reception");
check("A camp on different dates (next year) stays PRE_REGISTERED", (await statusOf(nextYear.campId, "DS005")) === "PRE_REGISTERED");

const q2 = (await call("getStationEmployeesWithStatus", [site2.campId, "NURSING_STATION"], nurse, "/nurse")).value || [];
check("Nurse desk at Site 2 shows only Site 2 checked-in employees", q2.length === 3, `${q2.length}`);
const q1 = (await call("getStationEmployeesWithStatus", [site1.campId, "NURSING_STATION"], nurse, "/nurse")).value || [];
check("Nurse desk at Site 1 shows only Site 1 checked-in employees", q1.length === 4, `${q1.length}`);

console.log(`\n${pass} passed, ${fail} failed`);
