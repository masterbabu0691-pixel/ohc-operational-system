// Creates a DEMO client + camp + 15 fake employees on the MANUAL TEST COPY through the app's own
// actions (as a Super Admin / receptionist would). Re-runnable: skips what already exists.
// Usage: node demo-seed.mjs <manualCopyRoot> <credsFile> [baseUrl]
import fs from "fs";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { neon } = require("@neondatabase/serverless");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/.env.branch");
const h = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (h(test.DATABASE_URL) === h(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live database"); process.exit(2); }
const sql = neon(test.DATABASE_URL);
const q = (t, p = []) => sql.query(t, p);

const actions = {};
for (const [id, v] of Object.entries(manifest.node)) {
  const w = Object.values(v.workers)[0];
  actions[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = id;
}
async function call(name, args, cookie, path) {
  const res = await fetch(baseUrl + path, {
    method: "POST",
    redirect: "manual",
    headers: { "Next-Action": actions[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("1:"));
  return { value: line ? JSON.parse(line.slice(2)) : null, setCookie: res.headers.get("set-cookie") };
}
async function login(email) {
  const r = await call("auth-actions.loginUser", [email, creds[email].password], null, "/login");
  return r.setCookie?.match(/ohc_session=[^;]+/)?.[0];
}

const SA = await login("superadmin@test.vyora.local");
if (!SA) throw new Error("Super Admin login failed");

// 1) PFT + Audiometry tests (missing in this test catalogue)
for (const t of [
  { code: "SRV_PFT", name: "Spirometry / PFT", station: "SPIROMETRY_PFT", fields: ["FVC", "FEV1", "FEV1/FVC"] },
  { code: "SRV_AUDIO", name: "Pure Tone Audiometry", station: "AUDIOMETRY", fields: ["Right ear", "Left ear"] },
]) {
  const have = await q("select id from services where code=$1", [t.code]);
  if (have.length) continue;
  const r = await call("admin-actions.createOrUpdateService", [{ code: t.code, name: t.name, station: t.station, mainCategory: "DIAGNOSTICS", fields: t.fields }], SA, "/admin/services");
  console.log("test", t.code, r.value?.success ? "added" : r.value?.error);
}

// 2) Demo client with a full package
const CLIENT = "DEMO Steel Industries Pvt Ltd";
let client = (await q("select id from clients where name=$1", [CLIENT]))[0];
if (!client) {
  const codes = ["SRV_VITALS", "SRV_VISION", "SRV_DOC_EXAM", "SRV_CBC", "SRV_BS", "SRV_URINE_RM", "SRV_SGPT", "SRV_CREATININE", "SRV_XRAY", "SRV_ECG", "SRV_PFT", "SRV_PFR", "SRV_AUDIO"];
  const ids = (await q("select id, code from services where code = any($1)", [codes])).map((r) => r.id);
  const r = await call("client-actions.createClientWithPackage", [{
    name: CLIENT,
    contactPerson: "Mr. Demo HR",
    email: "hr@demo-steel.example",
    phone: "9000000000",
    address: "Plant 1, Industrial Estate (demo)",
    totalStrength: "500",
    defaultValidityMonths: 12,
    agenciesList: ["Shree Sai Manpower (demo)", "Om Contractors (demo)"],
    packageName: "Annual Health Check",
    selectedServiceIds: ids,
  }], SA, "/clients");
  console.log("client:", r.value?.success ? "created" : r.value?.error);
  client = (await q("select id from clients where name=$1", [CLIENT]))[0];
}
const pkg = (await q("select id from client_packages where client_id=$1 order by id limit 1", [client.id]))[0];

// 3) Demo camp (today)
const CAMP = "DEMO Annual Health Camp";
let camp = (await q("select id from camps where name=$1 and client_id=$2", [CAMP, client.id]))[0];
if (!camp) {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const r = await call("camp-actions.createCamp", [{ clientId: client.id, packageId: pkg.id, name: CAMP, location: "Plant 1 – Medical Room (demo)", startDate: today, endDate: today }], SA, "/camps");
  console.log("camp:", r.value?.success ? "created" : r.value?.error);
  camp = (await q("select id from camps where name=$1 and client_id=$2", [CAMP, client.id]))[0];
}

// 4) 15 fake employees (pre-registered)
const have = (await q("select count(*)::int n from employees where camp_id=$1", [camp.id]))[0].n;
if (have === 0) {
  const people = [
    ["Rakesh Patel", 42, "MALE", "Production", "Operator", "Shree Sai Manpower (demo)"],
    ["Sunita Sharma", 35, "FEMALE", "Quality", "Inspector", ""],
    ["Imran Shaikh", 29, "MALE", "Maintenance", "Fitter", "Om Contractors (demo)"],
    ["Priya Desai", 31, "FEMALE", "HR", "Executive", ""],
    ["Mahesh Solanki", 48, "MALE", "Production", "Supervisor", ""],
    ["Anil Yadav", 38, "MALE", "Stores", "Storekeeper", "Shree Sai Manpower (demo)"],
    ["Kavita Joshi", 27, "FEMALE", "Lab", "Chemist", ""],
    ["Suresh Rathod", 51, "MALE", "Boiler", "Operator", "Om Contractors (demo)"],
    ["Deepak Mehta", 33, "MALE", "Electrical", "Electrician", ""],
    ["Neha Parmar", 26, "FEMALE", "Accounts", "Assistant", ""],
    ["Vijay Chauhan", 45, "MALE", "Crane", "Crane Operator", "Shree Sai Manpower (demo)"],
    ["Ramesh Bhatt", 55, "MALE", "Security", "Guard", "Om Contractors (demo)"],
    ["Pooja Trivedi", 30, "FEMALE", "Safety", "Officer", ""],
    ["Arjun Singh", 24, "MALE", "Production", "Helper", "Shree Sai Manpower (demo)"],
    ["Manoj Gohil", 40, "MALE", "Welding", "Welder", "Om Contractors (demo)"],
  ];
  const rows = people.map(([fullName, age, gender, department, designation, agencyName], i) => ({
    empCode: `DEMO${String(i + 1).padStart(3, "0")}`,
    fullName, age, gender, department, designation, agencyName,
    phone: `90000000${String(i + 10).padStart(2, "0")}`,
  }));
  const r = await call("camp-actions.bulkUploadEmployees", [camp.id, client.id, rows], SA, "/camps");
  console.log("employees:", r.value?.success ? `imported ${r.value.count ?? rows.length}` : r.value?.error);
}
const n = (await q("select count(*)::int n from employees where camp_id=$1", [camp.id]))[0].n;
console.log(`DONE: client "${CLIENT}", camp "${CAMP}" (${camp.id}), ${n} employees`);
