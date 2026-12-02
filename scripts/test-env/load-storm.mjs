// STORM TEST – part 2: many camps, companies and logins at the same time, through the app's own actions
// (TEST database only). Run load-storm-setup.mjs first.
//   1. LOGIN STORM   – every staff member + HR + coordinator logs in at the same second.
//   2. RACE          – two receptionists check in the same person at the same moment (must give ONE UHID).
//   3. CAMP DAY      – all 6 camps work at once for N minutes: patients move through every desk
//                      (reception, nurse, vision, phlebotomy, field doctor; every 2nd patient also lab, X-ray with
//                      report file, ECG and office-doctor sign-off) while EVERY screen auto-refreshes like the real
//                      app (desks every 8 s, coordinators every 8 s, HR dashboards every 15 s) and HR download Excel.
//   4. INTEGRITY     – duplicates / missing UHIDs / double records checked in the database afterwards.
// Usage: TEST_ENV_FILE=.env.ci node load-storm.mjs <root> <stormCreds> <ciCreds> <baseUrl> [minutes=6] [workersPerCamp=3] [outJson]
import fs from "fs";
import { createRequire } from "module";
import { sqlClient } from "./dbclient.mjs";
const [root, stormFile, ciFile, baseUrl, minArg, wArg, outJson] = process.argv.slice(2);
const MINUTES = Number(minArg) || 6, WORKERS = Number(wArg) || 3;
const require = createRequire(root + "/package.json");
const readEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const test = readEnv(root + "/" + (process.env.TEST_ENV_FILE || ".env.ci"));
if (new URL(test.DATABASE_URL).hostname.includes("ep-lucky-flower")) { console.error("REFUSING: live database"); process.exit(2); }
const sql = sqlClient(require, test.DATABASE_URL);
const storm = JSON.parse(fs.readFileSync(stormFile, "utf8"));
const ci = JSON.parse(fs.readFileSync(ciFile, "utf8"));
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = id; }

// ---------------------------------------------------------------- measuring
const stats = {}, errors = {};
let inFlight = 0, maxInFlight = 0, totalCalls = 0;
function record(phase, name, ms, ok, err) {
  const k = `${phase}:${name}`;
  (stats[k] ??= []).push(ms);
  totalCalls++;
  if (!ok) { errors[k] ??= { n: 0, samples: [] }; errors[k].n++; if (errors[k].samples.length < 4) errors[k].samples.push(String(err).slice(0, 160)); }
}
let PHASE = "login";
async function call(name, args, cookie, path, { expectFail } = {}) {
  const s = Date.now();
  inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
  try {
    const res = await fetch(baseUrl + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
    const text = await res.text();
    const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
    let value = null;
    try { const h = JSON.parse(lines.get("0")); value = JSON.parse(lines.get(h.a.replace("$@", ""))); } catch {}
    const ok = res.status < 400 && !(value && (value.success === false || value.error)) ;
    record(PHASE, name.split(".")[1], Date.now() - s, ok || expectFail, value?.error ?? `HTTP ${res.status}`);
    return { value, ok, setCookie: res.headers.get("set-cookie") };
  } catch (err) {
    record(PHASE, name.split(".")[1], Date.now() - s, false, err.message);
    return { value: null, ok: false };
  } finally { inFlight--; }
}
async function upload(cookie, campId, employeeId) {
  const s = Date.now();
  const form = new FormData();
  form.append("file", new Blob([PDF], { type: "application/pdf" }), "xray.pdf");
  form.append("kind", "DIAGNOSTIC_REPORT"); form.append("station", "CHEST_XRAY"); form.append("campId", campId); form.append("employeeId", employeeId);
  inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
  try {
    const res = await fetch(baseUrl + "/api/files", { method: "POST", body: form, headers: { Cookie: cookie, Origin: baseUrl } });
    const body = await res.json().catch(() => ({}));
    record(PHASE, "uploadReportFile", Date.now() - s, Boolean(body.success), body.error);
    return body.file?.id ?? null;
  } catch (e) { record(PHASE, "uploadReportFile", Date.now() - s, false, e.message); return null; } finally { inFlight--; }
}
async function download(cookie, path, label) {
  const s = Date.now();
  inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
  try { const r = await fetch(baseUrl + path, { headers: { Cookie: cookie } }); const b = await r.arrayBuffer(); record(PHASE, label, Date.now() - s, r.ok && b.byteLength > 1000, `HTTP ${r.status}`); }
  catch (e) { record(PHASE, label, Date.now() - s, false, e.message); } finally { inFlight--; }
}
const { PDFDocument, StandardFonts } = require("pdf-lib");
const PDF = await (async () => { const d = await PDFDocument.create(); const p = d.addPage([595, 842]); p.drawText("STORM TEST – dummy X-ray report", { x: 50, y: 780, size: 14, font: await d.embedFont(StandardFonts.Helvetica) }); return Buffer.from(await d.save()); })();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- 1. LOGIN STORM
const accounts = [...storm.users.map((u) => ({ ...u, password: storm.password })), { email: "officedoctor@test.vyora.local", role: "OFFICE_DOCTOR", password: ci["officedoctor@test.vyora.local"].password }];
const t1 = Date.now();
const S = {};
await Promise.all(accounts.map(async (a) => {
  const r = await call("auth-actions.loginUser", [a.email, a.password], null, "/login");
  S[a.email] = r.setCookie?.match(/ohc_session=[^;]+/)?.[0] ?? null;
}));
const loginSecs = (Date.now() - t1) / 1000;
const loggedIn = Object.values(S).filter(Boolean).length;
console.log(`1. LOGIN STORM: ${loggedIn}/${accounts.length} logged in, all at once, in ${loginSecs.toFixed(1)} s`);
const who = (role, camp, i = 1) => S[storm.users.find((u) => u.role === role && u.camp === camp && u.email.startsWith(`${role.toLowerCase().replace(/_/g, "")}${i}-`))?.email];

// ---------------------------------------------------------------- 2. RACE: same person, two receptionists, same moment
PHASE = "race";
const camps = storm.camps.map((c) => c.id);
const racePeople = [];
for (const c of camps) racePeople.push(...(await sql.query(`select id, camp_id from employees where camp_id=$1 order by emp_code desc limit 5`, [c])));
await Promise.all(racePeople.map((e) => Promise.all([1, 2].map((i) => call("clinical-actions.receptionCheckIn", [{ employeeId: e.id, campId: e.camp_id, heightCm: "170", weightKg: "70", expectNew: true }], who("RECEPTIONIST", e.camp_id, i), "/reception", { expectFail: true })))));
const raceCheck = await sql.query(`select count(*)::int n, count(distinct uhid)::int u, count(*) filter (where uhid is null or uhid like 'PRE-%')::int missing from employees where id = any($1)`, [racePeople.map((e) => e.id)]);
console.log(`2. RACE: ${racePeople.length} people checked in by two desks at the same moment -> ${raceCheck[0].u} distinct UHIDs, ${raceCheck[0].missing} without UHID`);

// ---------------------------------------------------------------- 3. CAMP DAY
PHASE = "day";
const endAt = Date.now() + MINUTES * 60_000;
let patientsDone = 0, fullDone = 0;
const queues = Object.fromEntries(await Promise.all(camps.map(async (c) => [c, (await sql.query(`select id, emp_code from employees where camp_id=$1 and check_in_status='PRE_REGISTERED' order by emp_code`, [c]))])));
const ARR = (cookie, path, E, camp, station) => call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: camp, station, want: "ARRIVED" }], cookie, path);
const findings = { rewriteVitals: false, entFinding: "NAD", oralFinding: "NAD", headNeckFinding: "NAD", cvsFinding: "S1 S2 heard", rsFinding: "Clear", abdomenFinding: "Soft", cnsFinding: "Intact", musculoskeletal: "Normal ROM", skinInspection: "No lesions", herniaHydrocele: "Absent", pastHistory: [{ item: "No significant history" }], presentComplaints: "No complaints", noComorbidities: true };
const OD = S["officedoctor@test.vyora.local"];
async function patient(camp, e, n) {
  const E = e.id, w = (n % 2) + 1;
  const rec = who("RECEPTIONIST", camp, w), nurse = who("NURSE", camp, w), phl = who("PHLEBOTOMIST", camp), fd = who("FIELD_DOCTOR", camp), diag = who("DIAGNOSTIC_TECHNICIAN", camp), lab = who("LAB_TECHNICIAN", camp);
  const ci_ = await call("clinical-actions.receptionCheckIn", [{ employeeId: E, campId: camp, heightCm: String(150 + (n % 40)), weightKg: String(50 + (n % 45)) }], rec, "/reception");
  if (!ci_.ok) return;
  await ARR(nurse, "/nurse", E, camp, "NURSING_STATION");
  await call("clinical-actions.submitNurseVitals", [{ employeeId: E, campId: camp, bpSystolic: String(110 + (n % 30)), bpDiastolic: String(70 + (n % 15)), pulseBpm: String(65 + (n % 25)), spo2: "98" }], nurse, "/nurse");
  await ARR(nurse, "/nurse", E, camp, "VISION_SCREENING");
  await call("clinical-actions.submitVisionScreening", [{ employeeId: E, campId: camp, visionDistRight: "6/6", visionDistLeft: "6/6", visionNearRight: "N6", visionNearLeft: "N6", colorVision: "Normal" }], nurse, "/nurse");
  await ARR(phl, "/phlebotomy", E, camp, "PHLEBOTOMY");
  await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: E, campId: camp, scannedBarcode: `STORMKIT-${e.emp_code}`, bloodCollected: true, urineCollected: true }], phl, "/phlebotomy");
  await ARR(fd, "/doctor/field", E, camp, "FIELD_DOCTOR_EXAM");
  await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: E, campId: camp, ...findings }], fd, "/doctor/field");
  patientsDone++;
  if (n % 2) return;
  await call("diagnostic-actions.markDiagnosticArrived", [E, camp, "PATHOLOGY_LAB", "ARRIVED"], lab, "/lab");
  await call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: E, campId: camp, labValues: { hb: "13.5", rbcCount: "4.8", wbc: "7.1", platelets: "2.5" }, findingsSummary: "", isAbnormal: false }], lab, "/lab");
  for (const st of ["CHEST_XRAY", "ECG"]) {
    await call("diagnostic-actions.markDiagnosticArrived", [E, camp, st, "ARRIVED"], diag, "/diagnostics");
    const fileId = st === "CHEST_XRAY" ? await upload(diag, camp, E) : null;
    await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: E, campId: camp, station: st, serviceCode: `SRV_${st}`, findingsSummary: "Normal study.", isAbnormal: false, fileIds: fileId ? [fileId] : [] }], diag, "/diagnostics");
  }
  const sign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: E, campId: camp, fitnessStatus: n % 20 === 0 ? "FIT_WITH_CONDITION" : "FIT", adviceSummary: n % 20 === 0 ? "Review sugar in 3 months." : "Fit for duty." }], OD, "/doctor/office");
  if (sign.ok) fullDone++;
}
async function patientWorker(camp, k) {
  let n = k;
  while (Date.now() < endAt) {
    const e = queues[camp].shift();
    if (!e) return;
    await patient(camp, e, n);
    n += WORKERS;
  }
}
// every screen refreshes itself like the real app
const pollers = [];
const poll = (everyMs, fn) => pollers.push((async () => { await sleep(Math.random() * everyMs); while (Date.now() < endAt) { await fn(); await sleep(everyMs * (0.85 + Math.random() * 0.3)); } })());
for (const camp of camps) {
  for (const i of [1, 2]) poll(8000, () => Promise.all([call("reception-actions.getCampReceptionList", [camp, { tab: "pending", limit: 100 }], who("RECEPTIONIST", camp, i), "/reception"), call("reception-actions.getCampReceptionCounts", [camp], who("RECEPTIONIST", camp, i), "/reception")]));
  for (const i of [1, 2]) poll(8000, () => Promise.all([call("clinical-actions.getStationEmployeesWithStatus", [camp, "NURSING_STATION", { tab: "pending", limit: 100 }], who("NURSE", camp, i), "/nurse"), call("clinical-actions.getStationCounts", [camp, "NURSING_STATION"], who("NURSE", camp, i), "/nurse")]));
  poll(8000, () => Promise.all([call("clinical-actions.getStationEmployeesWithStatus", [camp, "PHLEBOTOMY", { tab: "pending", limit: 100 }], who("PHLEBOTOMIST", camp), "/phlebotomy"), call("clinical-actions.getStationCounts", [camp, "PHLEBOTOMY"], who("PHLEBOTOMIST", camp), "/phlebotomy")]));
  poll(8000, () => Promise.all([call("clinical-actions.getStationEmployeesWithStatus", [camp, "FIELD_DOCTOR_EXAM", { tab: "pending", limit: 100 }], who("FIELD_DOCTOR", camp), "/doctor/field"), call("clinical-actions.getStationCounts", [camp, "FIELD_DOCTOR_EXAM"], who("FIELD_DOCTOR", camp), "/doctor/field")]));
  poll(8000, () => Promise.all([call("diagnostic-actions.getStationQueue", [camp, "CHEST_XRAY"], who("DIAGNOSTIC_TECHNICIAN", camp), "/diagnostics"), call("diagnostic-actions.getPendingReports", [camp, "CHEST_XRAY"], who("DIAGNOSTIC_TECHNICIAN", camp), "/diagnostics")]));
  poll(8000, () => call("diagnostic-actions.getLabQueue", [camp], who("LAB_TECHNICIAN", camp), "/lab"));
  poll(8000, () => call("doctor-actions.getSignOffQueue", [camp], OD, "/doctor/office"));
}
camps.forEach((camp, i) => poll(8000, () => call("exit-actions.getLiveStationBoard", [camp], S[`coordinator${(i % 2) + 1}@storm.test`], "/coordinator")));
for (const c of ["a", "b", "c", "d"]) {
  const hr = S[`hr-${c}@storm.test`];
  poll(15000, () => call("hr-actions.getHrDashboard", [{}], hr, "/hr"));
  poll(30000, () => call("hr-actions.getHrEmployees", [{ status: "ready" }], hr, "/hr"));
}
// HR teams download the client Excel during the day (heavy report)
const downloads = (async () => { await sleep(60_000); await Promise.all(storm.camps.map((c) => download(S[`hr-${c.company.toLowerCase()}@storm.test`], `/api/reports/camp-excel?camp=${c.id}`, "clientExcelDownload"))); })();
const progress = setInterval(() => console.log(`   [${Math.round((MINUTES * 60_000 - (endAt - Date.now())) / 1000)} s] ${patientsDone} patients through the camp desks, ${fullDone} fully signed, ${inFlight} requests in flight`), 30_000);
const tDay = Date.now();
await Promise.all(camps.flatMap((c) => Array.from({ length: WORKERS }, (_, k) => patientWorker(c, k))));
await Promise.all([...pollers, downloads]);
clearInterval(progress);
const daySecs = (Date.now() - tDay) / 1000;

// ---------------------------------------------------------------- 4. INTEGRITY
const integ = (await sql.query(`select
   (select count(*)::int from (select uhid from employees where uhid like 'VYOHC-%' group by uhid having count(distinct person_id) > 1) d) dup_uhid_different_people,
   (select count(*)::int from employees where camp_id like 'cmp_storm%' and check_in_status='CHECKED_IN' and (uhid is null or uhid like 'PRE-%')) checked_in_no_uhid,
   (select count(*)::int from (select employee_id, station from station_checklist where camp_id like 'cmp_storm%' group by 1,2 having count(*) > 1) d) dup_station_rows,
   (select count(*)::int from (select employee_id from doctor_reviews where camp_id like 'cmp_storm%' group by 1 having count(*) > 1) d) dup_signoffs,
   (select count(*)::int from employees where camp_id like 'cmp_storm%' and check_in_status='CHECKED_IN') checked_in,
   (select count(*)::int from doctor_reviews where camp_id like 'cmp_storm%' and is_signed) signed`))[0];

// ---------------------------------------------------------------- report
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
const table = Object.entries(stats).sort().map(([k, arr]) => { arr.sort((a, b) => a - b); return { action: k, calls: arr.length, median: pct(arr, 0.5), p95: pct(arr, 0.95), max: arr[arr.length - 1], errors: errors[k]?.n ?? 0 }; });
const errTotal = Object.entries(errors).filter(([k]) => !k.startsWith("race:")).reduce((a, [, v]) => a + v.n, 0);
const result = {
  when: new Date().toISOString(), baseUrl, minutes: MINUTES, workersPerCamp: WORKERS, camps: camps.length, logins: accounts.length,
  login: { loggedIn, total: accounts.length, seconds: loginSecs },
  race: { people: racePeople.length, distinctUhids: raceCheck[0].u, missing: raceCheck[0].missing },
  day: { seconds: daySecs, patients: patientsDone, fullySigned: fullDone, totalCalls, maxInFlight, errorCalls: errTotal, errorRate: totalCalls ? errTotal / totalCalls : 0 },
  integrity: integ, table, errorSamples: errors,
};
if (outJson) fs.writeFileSync(outJson, JSON.stringify(result, null, 2));
console.log(`\n3. CAMP DAY: ${camps.length} camps at once for ${(daySecs / 60).toFixed(1)} min – ${patientsDone} patients through the desks (${(patientsDone / (daySecs / 60)).toFixed(0)}/min), ${fullDone} fully signed; ${totalCalls} requests, up to ${maxInFlight} at the same moment; errors ${errTotal} (${(result.day.errorRate * 100).toFixed(2)} %)`);
console.log(`4. INTEGRITY: ${JSON.stringify(integ)}`);
console.log("\naction | calls | median ms | slowest 5% ms | max ms | errors");
for (const r of table) console.log(`${r.action} | ${r.calls} | ${r.median} | ${r.p95} | ${r.max} | ${r.errors}`);
for (const [k, v] of Object.entries(errors)) if (!k.startsWith("race:")) console.log(`ERRORS ${k}: ${v.n} e.g. ${v.samples.join(" || ")}`);
