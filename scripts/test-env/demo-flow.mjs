// Takes DEMO001 (finished + signed) and DEMO002 (ready for the Office Doctor to sign live) through every
// desk of the DEMO camp on the MANUAL TEST COPY, using the app's own actions + real file uploads.
// Usage: node demo-flow.mjs <manualCopyRoot> <credsFile> [baseUrl]
import fs from "fs";
import { createRequire } from "module";
const [root, credsFile, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { neon } = require("@neondatabase/serverless");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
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
  if (!actions[name]) throw new Error("unknown action " + name);
  const res = await fetch(baseUrl + path, {
    method: "POST",
    redirect: "manual",
    headers: { "Next-Action": actions[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: baseUrl, ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("1:"));
  return { value: line ? JSON.parse(line.slice(2)) : null, setCookie: res.headers.get("set-cookie"), status: res.status };
}
const ok = (label, r) => {
  const v = r?.value;
  const good = v === null || v === undefined ? false : v.success !== false;
  console.log(`${good ? "OK  " : "FAIL"} ${label}${good ? "" : "  — " + JSON.stringify(v ?? r?.status)}`);
  return good;
};
async function login(email) {
  const r = await call("auth-actions.loginUser", [email, creds[email].password], null, "/login");
  const c = r.setCookie?.match(/ohc_session=[^;]+/)?.[0];
  if (!c) throw new Error("login failed " + email);
  return c;
}
async function demoPdf(title, lines) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  page.drawText("DEMO – SAMPLE REPORT (not a real patient)", { x: 50, y: 790, size: 12, font: bold, color: rgb(0.8, 0.1, 0.1) });
  page.drawText(title, { x: 50, y: 750, size: 18, font: bold });
  lines.forEach((l, i) => page.drawText(l, { x: 50, y: 710 - i * 22, size: 12, font }));
  return Buffer.from(await doc.save());
}
async function upload(cookie, { station, campId, employeeId, name, bytes }) {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: "application/pdf" }), name);
  form.append("kind", "DIAGNOSTIC_REPORT");
  form.append("station", station);
  form.append("campId", campId);
  form.append("employeeId", employeeId);
  const res = await fetch(baseUrl + "/api/files", { method: "POST", body: form, headers: { Cookie: cookie, Origin: baseUrl } });
  const body = await res.json().catch(() => ({}));
  if (!body.success) throw new Error("upload failed: " + JSON.stringify(body));
  return body.file.id;
}

const camp = (await q("select c.id from camps c join clients k on k.id=c.client_id where c.name='DEMO Annual Health Camp' and k.name='DEMO Steel Industries Pvt Ltd'"))[0];
if (!camp) throw new Error("Run demo-seed.mjs first");
const C = camp.id;
const S = {};
for (const r of ["superadmin", "reception", "nurse", "phlebo", "lab", "diag"]) S[r] = await login(`${r}@test.vyora.local`);
const SKIP_FIELD = process.env.SKIP_FIELD === "1";
if (!SKIP_FIELD) S.fielddoctor = await login("fielddoctor@test.vyora.local");

const plan = [
  { code: "DEMO001", h: "172", w: "78", bp: ["128", "84"], pulse: "76", spo2: "98", kit: "DEMO-KIT-001", labs: { hb: "14.1", rbcCount: "4.9", wbc: "7.2", platelets: "2.6", fbs: "118", sgpt: "32", creatinine: "0.9" }, sign: true },
  { code: "DEMO002", h: "158", w: "61", bp: ["118", "76"], pulse: "72", spo2: "99", kit: "DEMO-KIT-002", labs: { hb: "11.2", rbcCount: "4.1", wbc: "6.8", platelets: "2.9", fbs: "92", sgpt: "24", creatinine: "0.7" }, sign: false },
];
const urineNormal = { urineColour: "Pale yellow", urineAppearance: "Clear", urinePh: "6.0", urineSg: "1.015", urineAlbumin: "Nil", urineSugar: "Nil", urinePusCells: "2-3", urineRbc: "Nil", urineEpithelial: "1-2" };

for (const p of plan) {
  const e = (await q("select id, full_name, check_in_status from employees where camp_id=$1 and emp_code=$2", [C, p.code]))[0];
  console.log(`\n== ${p.code} ${e.full_name}`);
  const E = e.id;
  if (e.check_in_status !== "CHECKED_IN") ok("Reception check-in (height/weight)", await call("clinical-actions.receptionCheckIn", [{ employeeId: E, campId: C, heightCm: p.h, weightKg: p.w }], S.reception, "/reception"));
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: C, station: "NURSING_STATION" }], S.nurse, "/nurse");
  ok("Nurse vitals", await call("clinical-actions.submitNurseVitals", [{ employeeId: E, campId: C, bpSystolic: p.bp[0], bpDiastolic: p.bp[1], pulseBpm: p.pulse, spo2: p.spo2, visionDistRight: "", visionDistLeft: "", visionNearRight: "", visionNearLeft: "", colorVision: "" }], S.nurse, "/nurse"));
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: C, station: "VISION_SCREENING" }], S.nurse, "/nurse");
  ok("Vision", await call("clinical-actions.submitVisionScreening", [{ employeeId: E, campId: C, visionDistRight: "6/6", visionDistLeft: "6/6", visionNearRight: "N6", visionNearLeft: "N6", colorVision: "Normal" }], S.nurse, "/nurse"));
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: C, station: "PHLEBOTOMY" }], S.phlebo, "/phlebotomy");
  ok("Phlebotomy (blood + urine, kit barcode)", await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: E, campId: C, scannedBarcode: p.kit, bloodCollected: true, urineCollected: true }], S.phlebo, "/phlebotomy"));
  await call("diagnostic-actions.markDiagnosticArrived", [E, C, "PATHOLOGY_LAB"], S.lab, "/lab");
  ok("Lab values", await call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: E, campId: C, labValues: { ...p.labs, ...urineNormal }, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], S.lab, "/lab"));
  for (const [station, title, findings] of [
    ["CHEST_XRAY", "Chest X-Ray PA View", "Both lung fields clear. Cardiac size normal. Impression: Normal study."],
    ["ECG", "12-Lead Resting ECG", "Normal sinus rhythm, rate 74 bpm. No ST-T changes."],
    ["SPIROMETRY_PFT", "Spirometry (PFT)", "FVC 92% predicted, FEV1/FVC 0.82. Normal spirometry."],
    ["AUDIOMETRY", "Pure Tone Audiometry", "Hearing within normal limits in both ears (0-25 dB)."],
  ]) {
    await call("diagnostic-actions.markDiagnosticArrived", [E, C, station], S.diag, "/diagnostics");
    const fileId = await upload(S.diag, { station, campId: C, employeeId: E, name: `${station.toLowerCase()}-${p.code}.pdf`, bytes: await demoPdf(title, [`Employee: ${e.full_name} (${p.code})`, `Findings: ${findings}`]) });
    ok(`${title} + report file`, await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: E, campId: C, station, serviceCode: `SRV_${station}`, findingsSummary: findings, isAbnormal: false, fileIds: [fileId], ...(station === "SPIROMETRY_PFT" ? { structuredData: { pfr: "460" } } : {}) }], S.diag, "/diagnostics"));
  }
  if (SKIP_FIELD) console.log("..   field doctor step skipped (password changed on this copy)");
  else await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: C, station: "FIELD_DOCTOR_EXAM" }], S.fielddoctor, "/doctor/field");
  if (!SKIP_FIELD) ok("Field doctor exam", await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: E, campId: C, rewriteVitals: false, entFinding: "NAD", oralFinding: "NAD", headNeckFinding: "NAD", cvsFinding: "S1 S2 heard, no murmur", rsFinding: "Clear, bilateral air entry equal", abdomenFinding: "Soft, non-tender", cnsFinding: "Intact", musculoskeletal: "Normal ROM", skinInspection: "No lesions", herniaHydrocele: "Absent", pastHistory: [{ item: "No significant history" }], presentComplaints: "No complaints", noComorbidities: true }], S.fielddoctor, "/doctor/field"));
  if (p.sign && !SKIP_FIELD) {
    ok("Office Doctor sign-off (FIT)", await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: E, campId: C, fitnessStatus: "FIT", adviceSummary: "Fit for duty. Annual review advised." }], S.officedoctor, "/doctor/office"));
  } else console.log("..   left ready for the Office Doctor to sign live");
}
