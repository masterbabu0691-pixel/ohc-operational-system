// LOAD TEST part 2 – a real camp day on the MANUAL TEST COPY, through the app's own actions:
//   10 patients move through the desks AT THE SAME TIME (check-in, nurse, vision, phlebotomy, lab,
//   X-ray / ECG / PFT / Audio with report files, field doctor), the first 10% of each camp also get the
//   4 specialist sign-offs (stamped by the app) and the Office Doctor sign-off; the next 30% stop part-way.
//   Meanwhile 3 "searchers" load desk lists, search at the exit desk, open the sign-off queue and MRD.
//   Prints response times (median / slowest 5% / max) and errors per action. Re-runnable (skips done work).
// Usage: node load-day.mjs <manualCopyRoot> <credsFile> [baseUrl]
import fs from "fs";
import crypto from "crypto";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { neon } = require("@neondatabase/serverless");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const live = env(root + "/.env.local"), test = env(root + "/.env.branch");
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(test.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) { console.error("REFUSING: live database"); process.exit(2); }
const sql = neon(test.DATABASE_URL);
const q = async (t, p = []) => { for (let i = 0; ; i++) { try { return await sql.query(t, p); } catch (e) { if (i >= 5) throw e; await new Promise((r) => setTimeout(r, 2000)); } } };
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = id; }

// ---------- measuring
const stats = {};
const errors = {};
function record(name, ms, ok, err) {
  (stats[name] ??= []).push(ms);
  if (!ok) {
    errors[name] ??= { n: 0, samples: [] };
    errors[name].n++;
    if (errors[name].samples.length < 3) errors[name].samples.push(String(err).slice(0, 140));
  }
}
async function call(name, args, cookie, path) {
  const s = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(baseUrl + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
      const text = await res.text();
      const line = text.split("\n").find((l) => l.startsWith("1:"));
      const value = line ? JSON.parse(line.slice(2)) : null;
      const ok = res.status < 400 && !(value && value.success === false);
      record(name.split(".")[1], Date.now() - s, ok, value?.error ?? `HTTP ${res.status}`);
      return { value, setCookie: res.headers.get("set-cookie") };
    } catch (err) {
      if (attempt >= 2) { record(name.split(".")[1], Date.now() - s, false, err.message); return { value: null }; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}
async function login(email) {
  const r = await call("auth-actions.loginUser", [email, creds[email]?.password], null, "/login");
  const c = r.setCookie?.match(/ohc_session=[^;]+/)?.[0];
  if (!c) throw new Error("login failed: " + email);
  return c;
}
async function upload(cookie, { station, campId, employeeId, name, bytes }) {
  const s = Date.now();
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/pdf" }), name);
  form.append("kind", "DIAGNOSTIC_REPORT");
  form.append("station", station);
  form.append("campId", campId);
  form.append("employeeId", employeeId);
  try {
    const res = await fetch(baseUrl + "/api/files", { method: "POST", body: form, headers: { Cookie: cookie, Origin: baseUrl } });
    const body = await res.json().catch(() => ({}));
    record("uploadReportFile", Date.now() - s, Boolean(body.success), body.error);
    return body.file?.id ?? null;
  } catch (err) {
    record("uploadReportFile", Date.now() - s, false, err.message);
    return null;
  }
}
async function reportPdf(title, findings) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("DUMMY REPORT – LOAD TEST (not a real patient)", { x: 50, y: 790, size: 12, font: bold, color: rgb(0.8, 0.1, 0.1) });
  page.drawText(title, { x: 50, y: 750, size: 18, font: bold });
  page.drawText(findings, { x: 50, y: 715, size: 11, font });
  return Buffer.from(await doc.save());
}

// ---------- setup
const client = (await q("select id from clients where name='LOAD TEST Industries Pvt Ltd'"))[0];
if (!client) throw new Error("Run load-setup.mjs first");
const camps = await q("select id, name from camps where client_id=$1 order by name", [client.id]);
const S = {};
for (const r of ["reception", "nurse", "phlebo", "lab", "diag", "fielddoctor", "officedoctor", "pulmo", "ent", "cardio", "ophthal"]) S[r] = await login(`${r}@test.vyora.local`);
const DIAG = [
  ["CHEST_XRAY", "Chest X-Ray PA", "Both lung fields clear. Normal study.", null],
  ["ECG", "12-Lead ECG", "Normal sinus rhythm.", "cardio"],
  ["SPIROMETRY_PFT", "Spirometry", "Normal spirometry.", "pulmo"],
  ["AUDIOMETRY", "Pure Tone Audiometry", "Hearing within normal limits.", "ent"],
];
const PDF = {};
for (const [st, title, f] of DIAG) PDF[st] = await reportPdf(title, f);
const urine = { urineColour: "Pale yellow", urineAppearance: "Clear", urinePh: "6.0", urineSg: "1.015", urineAlbumin: "Nil", urineSugar: "Nil", urinePusCells: "2-3" };
const findings = { rewriteVitals: false, entFinding: "NAD", oralFinding: "NAD", headNeckFinding: "NAD", cvsFinding: "S1 S2 heard", rsFinding: "Clear", abdomenFinding: "Soft", cnsFinding: "Intact", musculoskeletal: "Normal ROM", skinInspection: "No lesions", herniaHydrocele: "Absent", pastHistory: [{ item: "No significant history" }], presentComplaints: "No complaints", noComorbidities: true };

// ---------- jobs: first 10% of each camp finished, next 30% part-way
const jobs = [];
for (const c of camps) {
  const list = await q("select id, emp_code, full_name, check_in_status from employees where camp_id=$1 order by emp_code", [c.id]);
  const nFin = Math.round(list.length * 0.1), nPart = Math.round(list.length * 0.3);
  list.slice(0, nFin).forEach((e, i) => jobs.push({ camp: c.id, e, kind: "finish", i }));
  list.slice(nFin, nFin + nPart).forEach((e, i) => jobs.push({ camp: c.id, e, kind: "part", i }));
}
// interleave camps so all four camps are busy at the same time
jobs.sort((a, b) => a.i - b.i);
const started = Date.now();
let done = 0;

async function arrive(cookie, path, empId, campId, station) {
  return call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: empId, campId, station, want: "ARRIVED" }], cookie, path);
}
async function patient(job) {
  const { camp, e, kind, i } = job;
  const E = e.id;
  if (e.check_in_status !== "CHECKED_IN") await call("clinical-actions.receptionCheckIn", [{ employeeId: E, campId: camp, heightCm: String(150 + (i % 40)), weightKg: String(50 + (i % 45)) }], S.reception, "/reception");
  await arrive(S.nurse, "/nurse", E, camp, "NURSING_STATION");
  await call("clinical-actions.submitNurseVitals", [{ employeeId: E, campId: camp, bpSystolic: String(110 + (i % 30)), bpDiastolic: String(70 + (i % 15)), pulseBpm: String(65 + (i % 25)), spo2: "98" }], S.nurse, "/nurse");
  await arrive(S.nurse, "/nurse", E, camp, "VISION_SCREENING");
  await call("clinical-actions.submitVisionScreening", [{ employeeId: E, campId: camp, visionDistRight: "6/6", visionDistLeft: i % 9 ? "6/6" : "6/9", visionNearRight: "N6", visionNearLeft: "N6", colorVision: "Normal" }], S.nurse, "/nurse");
  await arrive(S.phlebo, "/phlebotomy", E, camp, "PHLEBOTOMY");
  await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: E, campId: camp, scannedBarcode: `LOADKIT-${e.emp_code}`, bloodCollected: true, urineCollected: true }], S.phlebo, "/phlebotomy");
  if (kind === "part" && i % 2) return; // half of the part-way group stops after phlebotomy
  await arrive(S.fielddoctor, "/doctor/field", E, camp, "FIELD_DOCTOR_EXAM");
  await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: E, campId: camp, ...findings }], S.fielddoctor, "/doctor/field");
  if (kind === "part") return;
  // lab (post-camp office work, online)
  await call("diagnostic-actions.markDiagnosticArrived", [E, camp, "PATHOLOGY_LAB", "ARRIVED"], S.lab, "/lab");
  await call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: E, campId: camp, labValues: { hb: String((11 + (i % 6) + 0.2).toFixed(1)), rbcCount: "4.8", wbc: "7.1", platelets: "2.5", fbs: String(80 + (i % 50)), sgpt: String(20 + (i % 30)), creatinine: "0.9", ...urine }, findingsSummary: "", isAbnormal: false }], S.lab, "/lab");
  for (const [st, title, f] of DIAG) {
    await call("diagnostic-actions.markDiagnosticArrived", [E, camp, st, "ARRIVED"], S.diag, "/diagnostics");
    const fileId = await upload(S.diag, { station: st, campId: camp, employeeId: E, name: `${st.toLowerCase()}-${e.emp_code}.pdf`, bytes: PDF[st] });
    await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: E, campId: camp, station: st, serviceCode: `SRV_${st}`, findingsSummary: f, isAbnormal: false, fileIds: fileId ? [fileId] : [], ...(st === "SPIROMETRY_PFT" ? { structuredData: { pfr: String(380 + (i % 150)) } } : {}) }], S.diag, "/diagnostics");
    void title;
  }
  // specialists sign and stamp (the app's own stamping)
  for (const [st, , , who] of DIAG) if (who) await call("specialist-actions.signSpecialistReport", [{ employeeId: E, campId: camp, station: st }], S[who], "/specialist");
  await call("specialist-actions.signSpecialistReport", [{ employeeId: E, campId: camp, station: "VISION_SCREENING" }], S.ophthal, "/specialist");
  const fit = i % 25 === 0 ? "FIT_WITH_CONDITION" : "FIT";
  await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: E, campId: camp, fitnessStatus: fit, adviceSummary: fit === "FIT" ? "Fit for duty." : "Fit; review sugar in 3 months." }], S.officedoctor, "/doctor/office");
}

// ---------- searchers (lists + searches while the desks work)
let running = true;
const searches = [
  (c) => call("clinical-actions.getStationEmployeesWithStatus", [c, "NURSING_STATION"], S.nurse, "/nurse"),
  (c) => call("clinical-actions.getStationEmployeesWithStatus", [c, "PHLEBOTOMY"], S.phlebo, "/phlebotomy"),
  (c) => call("diagnostic-actions.getStationQueue", [c, "CHEST_XRAY"], S.diag, "/diagnostics"),
  (c) => call("exit-actions.findVisitsForExit", [c, "Patel"], S.reception, "/exit"),
  (c) => call("exit-actions.findVisitsForExit", [c, "LB00042"], S.reception, "/exit"),
  (c) => call("doctor-actions.getSignOffQueue", [c], S.officedoctor, "/doctor/office"),
  (c) => call("mrd-actions.getCampMrdRecords", [c], S.officedoctor, "/mrd"),
  (c) => call("exit-actions.getLiveStationBoard", [c], S.reception, "/exit"),
];
async function searcher(n) {
  let k = n;
  while (running) {
    const c = camps[k % camps.length].id;
    await searches[k % searches.length](c);
    k += 3;
    await new Promise((r) => setTimeout(r, 300));
  }
}

let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++];
    await patient(job);
    done++;
    if (done % 100 === 0) console.log(`[${Math.round((Date.now() - started) / 1000)} s] ${done}/${jobs.length} patients through the desks`);
  }
}
const searchers = [0, 1, 2].map(searcher);
await Promise.all(Array.from({ length: 10 }, worker));
running = false;
await Promise.all(searchers);

// ---------- report
const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
console.log(`\nCAMP DAY DONE in ${Math.round((Date.now() - started) / 60000)} min – ${jobs.length} patients (10 at the same time), 3 searchers alongside`);
console.log("action | calls | median ms | slowest 5% ms | max ms | errors");
for (const [k, arr] of Object.entries(stats).sort()) {
  arr.sort((a, b) => a - b);
  console.log(`${k} | ${arr.length} | ${pct(arr, 0.5)} | ${pct(arr, 0.95)} | ${arr[arr.length - 1]} | ${errors[k]?.n ?? 0}`);
}
for (const [k, v] of Object.entries(errors)) console.log(`ERRORS ${k}: ${v.n} e.g. ${v.samples.join(" || ")}`);
void crypto;
