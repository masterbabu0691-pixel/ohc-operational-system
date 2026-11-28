// LOAD TEST part 1 (through the app's own actions, on the MANUAL TEST COPY only):
//   specialists + approved signatures, SAMPLE round stamp uploaded by Super Admin, client with 50 agencies,
//   camps (one of 5,000 + three sites 2,000 / 2,000 / 1,000), imports, and real check-ins (8 in parallel)
//   for 40% of each camp. Prints timings. Re-runnable: skips what exists.
// Usage: node load-setup.mjs <manualCopyRoot> <credsFile> [baseUrl]
import fs from "fs";
import crypto from "crypto";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { neon } = require("@neondatabase/serverless");
const puppeteer = require("puppeteer-core");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/.env.branch");
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(test.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live database"); process.exit(2); }
const sql = neon(test.DATABASE_URL);
const q = (t, p = []) => sql.query(t, p);
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = id; }
async function call(name, args, cookie, path) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(baseUrl + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
      const line = (await res.text()).split("\n").find((l) => l.startsWith("1:"));
      return { value: line ? JSON.parse(line.slice(2)) : null, setCookie: res.headers.get("set-cookie"), status: res.status };
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}
const login = async (email, pw) => (await call("auth-actions.loginUser", [email, pw], null, "/login")).setCookie?.match(/ohc_session=[^;]+/)?.[0];
const t0 = () => Date.now();
const secs = (t) => ((Date.now() - t) / 1000).toFixed(1) + " s";
const timings = [];

const SA = await login("superadmin@test.vyora.local", creds["superadmin@test.vyora.local"].password);
if (!SA) throw new Error("Super Admin login failed");

// ---------- images (signatures + SAMPLE stamp) rendered as PNG
const browser = await puppeteer.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
async function png(html, w, h) {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: h });
  await p.setContent(`<html><body style="margin:0;background:transparent">${html}</body></html>`);
  const b = await p.screenshot({ type: "png", omitBackground: true });
  await p.close();
  return "data:image/png;base64," + Buffer.from(b).toString("base64");
}
const sigPng = (name) => png(`<div style="width:400px;height:120px;display:flex;align-items:center;justify-content:center;font:italic 44px 'Segoe Script','Brush Script MT',cursive;color:#0b3d91">${name}</div>`, 400, 120);
const stampPng = await png(`<svg width="300" height="300" viewBox="0 0 300 300" xmlns="http://www.w3.org/2000/svg">
  <defs><path id="c" d="M150,150 m-108,0 a108,108 0 1,1 216,0 a108,108 0 1,1 -216,0"/></defs>
  <circle cx="150" cy="150" r="140" fill="none" stroke="#1d4ed8" stroke-width="8"/><circle cx="150" cy="150" r="80" fill="none" stroke="#1d4ed8" stroke-width="4"/>
  <text font-family="Arial" font-weight="900" font-size="26" fill="#1d4ed8"><textPath href="#c" startOffset="0">VYORA HEALTHCARE PVT. LTD. • GUJARAT •</textPath></text>
  <text x="150" y="145" text-anchor="middle" font-family="Arial" font-weight="900" font-size="30" fill="#dc2626">SAMPLE</text>
  <text x="150" y="178" text-anchor="middle" font-family="Arial" font-weight="700" font-size="18" fill="#1d4ed8">replace me</text></svg>`, 300, 300);

// ---------- SAMPLE round stamp, uploaded by Super Admin
const site = (await q("select value from system_settings where key='site.settings.v1'"))[0]?.value ?? {};
if (!site.stampImageFileId) {
  const r = await call("settings-actions.uploadStampImage", [{ imageDataUrl: stampPng }], SA, "/admin/settings");
  console.log("stamp uploaded:", r.value?.success ?? r.value);
} else if (site.stampMode !== "image") {
  await call("settings-actions.saveSiteSettings", [{ ...site, stampMode: "image" }], SA, "/admin/settings");
}

// ---------- specialists with approved signatures
const SPECS = [
  { email: "pulmo@test.vyora.local", name: "LOAD Dr Pulmo", specialty: "Pulmonologist", station: "SPIROMETRY_PFT" },
  { email: "ent@test.vyora.local", name: "LOAD Dr ENT", specialty: "ENT Specialist", station: "AUDIOMETRY" },
  { email: "cardio@test.vyora.local", name: "LOAD Dr Cardio", specialty: "Cardiologist / Physician", station: "ECG" },
  { email: "ophthal@test.vyora.local", name: "LOAD Dr Ophthal", specialty: "Ophthalmologist", station: "VISION_SCREENING" },
];
const specialistDefaults = {};
for (const s of SPECS) {
  let u = (await q("select id, name, signature_file_id from users where email=$1", [s.email]))[0];
  if (!u || (!creds[s.email] && !u.signature_file_id)) {
    const pw = `Load-${crypto.randomInt(1000, 9999)}-${crypto.randomBytes(3).toString("hex")}`;
    const r = await call("admin-actions.createOrUpdateUser", [{ name: u?.name || s.name, email: s.email, password: pw, role: "SPECIALIST_DOCTOR", isActive: true, specialty: s.specialty, qualification: "MD (dummy)", registrationNumber: `LOAD-${s.station.slice(0, 4)}-${crypto.randomInt(100, 999)}`, registrationCouncil: "Dummy Council" }], SA, "/admin/users");
    if (r.value?.success) creds[s.email] = { password: pw };
    else console.log("specialist", s.email, r.value?.error);
    u = (await q("select id, name, signature_file_id from users where email=$1", [s.email]))[0];
  }
  if (!u.signature_file_id && creds[s.email]) {
    const sp = await login(s.email, creds[s.email].password);
    await call("signature-actions.saveMySignature", [{ imageDataUrl: await sigPng(u.name) }], sp, "/specialist");
    const ok = await call("signature-actions.reviewSignature", [{ userId: u.id, approve: true }], SA, "/admin/settings");
    console.log("signature approved:", s.email, ok.value?.success ?? ok.value);
  }
  specialistDefaults[s.station] = u.id;
}
fs.writeFileSync(credsFile, JSON.stringify(creds, null, 2));
await browser.close();

// ---------- client with 50 agencies + package + default specialists
const CLIENT = "LOAD TEST Industries Pvt Ltd";
const AGENCIES = Array.from({ length: 50 }, (_, i) => `Load Agency ${String(i + 1).padStart(2, "0")} (dummy)`);
let client = (await q("select id from clients where name=$1", [CLIENT]))[0];
if (!client) {
  const codes = ["SRV_VITALS", "SRV_VISION", "SRV_DOC_EXAM", "SRV_CBC", "SRV_BS", "SRV_URINE_RM", "SRV_SGPT", "SRV_CREATININE", "SRV_XRAY", "SRV_ECG", "SRV_PFT", "SRV_PFR", "SRV_AUDIO"];
  const svc = (await q("select id from services where code = any($1)", [codes])).map((r) => r.id);
  const t = t0();
  const r = await call("client-actions.createClientWithPackage", [{ name: CLIENT, contactPerson: "Load HR (dummy)", email: "hr@load-test.example", phone: "9000000001", address: "Dummy address", totalStrength: "10000", defaultValidityMonths: 12, agenciesList: AGENCIES, packageName: "Annual Health Check", selectedServiceIds: svc, specialistDefaults }], SA, "/clients");
  timings.push(["Create client with 50 agencies", secs(t)]);
  console.log("client:", r.value?.success ? "created" : r.value?.error);
  client = (await q("select id from clients where name=$1", [CLIENT]))[0];
} else {
  await q("update clients set specialist_defaults=$2::jsonb where id=$1", [client.id, JSON.stringify(specialistDefaults)]);
}
const pkg = (await q("select id from client_packages where client_id=$1 order by id limit 1", [client.id]))[0];

// ---------- camps + imports
const FIRST = ["Rakesh", "Suresh", "Mahesh", "Anil", "Vijay", "Deepak", "Imran", "Arjun", "Manoj", "Ramesh", "Sunita", "Priya", "Kavita", "Neha", "Pooja", "Asha", "Ravi", "Kiran", "Nilesh", "Hitesh", "Bharat", "Jignesh", "Farhan", "Sanjay", "Meena", "Rekha", "Ajay", "Dinesh", "Prakash", "Sachin"];
const LAST = ["Patel", "Shah", "Solanki", "Chauhan", "Parmar", "Rathod", "Desai", "Joshi", "Mehta", "Trivedi", "Shaikh", "Yadav", "Singh", "Gohil", "Bhatt", "Vaghela", "Makwana", "Pandya", "Thakor", "Prajapati"];
const DEPTS = ["Production", "Maintenance", "Quality", "Stores", "Electrical", "Safety", "Boiler", "Welding", "Crane", "Security", "HR", "Accounts", "Lab", "Logistics"];
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const CAMPS = [
  { name: "LOAD TEST Big Camp (5000)", location: "Main plant (dummy)", n: 5000, prefix: "LB" },
  { name: "LOAD TEST Site A", location: "Site A (dummy)", n: 2000, prefix: "LA" },
  { name: "LOAD TEST Site B", location: "Site B (dummy)", n: 2000, prefix: "LS" },
  { name: "LOAD TEST Site C", location: "Site C (dummy)", n: 1000, prefix: "LC" },
];
const camps = [];
for (const c of CAMPS) {
  let camp = (await q("select id from camps where name=$1 and client_id=$2", [c.name, client.id]))[0];
  if (!camp) {
    await call("camp-actions.createCamp", [{ clientId: client.id, packageId: pkg.id, name: c.name, location: c.location, startDate: today, endDate: today }], SA, "/camps");
    camp = (await q("select id from camps where name=$1 and client_id=$2", [c.name, client.id]))[0];
  }
  const have = (await q("select count(*)::int n from employees where camp_id=$1", [camp.id]))[0].n;
  if (have === 0) {
    const rows = Array.from({ length: c.n }, (_, i) => ({
      empCode: `${c.prefix}${String(i + 1).padStart(5, "0")}`,
      fullName: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${c.prefix}${i + 1}`,
      age: 20 + (i % 38),
      gender: i % 4 === 0 ? "FEMALE" : "MALE",
      department: DEPTS[i % DEPTS.length],
      designation: "Worker (dummy)",
      agencyName: AGENCIES[i % 50],
      phone: `9${String(100000000 + i).slice(0, 9)}`,
    }));
    // Same as the Pre-Registration screen: one file, sent in parts of 1,000 rows.
    const t = t0();
    let failed = "";
    for (let k = 0; k < rows.length && !failed; k += 1000) {
      const r = await call("camp-actions.bulkUploadEmployees", [camp.id, client.id, rows.slice(k, k + 1000)], SA, "/camps");
      if (!r.value?.success) failed = ` FAILED at row ${k + 1}: ` + JSON.stringify(r.value ?? r.status).slice(0, 160);
    }
    timings.push([`Import ${c.n} employees (one file, parts of 1,000)`, secs(t) + failed]);
  }
  camps.push({ ...c, id: camp.id });
}

// ---------- real check-ins (40% of each camp), 8 desks in parallel
const RC = await login("reception@test.vyora.local", creds["reception@test.vyora.local"].password);
for (const c of camps) {
  const todo = await q("select id from employees where camp_id=$1 and check_in_status='PRE_REGISTERED' order by emp_code limit $2", [c.id, Math.round(c.n * 0.4) - (await q("select count(*)::int n from employees where camp_id=$1 and check_in_status='CHECKED_IN'", [c.id]))[0].n]);
  if (todo.length <= 0) continue;
  const t = t0();
  let i = 0, ok = 0, fail = 0;
  const lat = [];
  const worker = async () => {
    while (i < todo.length) {
      const e = todo[i++];
      const s = Date.now();
      const r = await call("clinical-actions.receptionCheckIn", [{ employeeId: e.id, campId: c.id, heightCm: String(150 + (ok % 40)), weightKg: String(50 + (ok % 45)) }], RC, "/reception");
      lat.push(Date.now() - s);
      if (r.value?.success) ok++;
      else fail++;
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  lat.sort((a, b) => a - b);
  timings.push([`${c.name}: ${todo.length} check-ins, 8 desks at once`, `${secs(t)} (ok ${ok}, failed ${fail}; per check-in median ${lat[Math.floor(lat.length / 2)]} ms, slowest 5% ${lat[Math.floor(lat.length * 0.95)]} ms)`]);
}
console.log("\nTIMINGS");
for (const [k, v] of timings) console.log(` - ${k}: ${v}`);
console.log("camps:", JSON.stringify(camps.map((c) => ({ id: c.id, name: c.name, n: c.n }))));
