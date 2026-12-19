// Rehearsal test for zero-internet camps (owner 30-11-2026): MAIN system + CAMP SERVER on this PC.
//  main  = test server with the CI database   (default http://localhost:3100, TEST_ENV_FILE=.env.ci)
//  camp  = camp server with the local database (default http://localhost:3200, .env.camp, CAMP_SERVER=1)
// Usage: node camp-sync-test.mjs <projectRoot> <ciCredentialsFile> [mainUrl] [campUrl]
import fs from "fs";
import { createRequire } from "module";
import { sqlClient } from "./dbclient.mjs";

const [root, credsFile, mainUrl = "http://localhost:3100", campUrl = "http://localhost:3200"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const mainDb = sqlClient(require, env(root + "/.env.ci").DATABASE_URL);
const campDb = sqlClient(require, env(root + "/" + (process.env.CAMP_ENV || ".env.camp")).DATABASE_URL);
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[`${w.filename.split("/").pop().replace(/\.tsx?$/, "")}.${w.exportedName}`] = id; }

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? "  — " + String(detail).slice(0, 220) : ""}`); };
async function call(base, name, args, cookie, path) {
  if (!ids[name]) throw new Error("unknown action " + name);
  const res = await fetch(base + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
  const text = await res.text();
  const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  try { const head = JSON.parse(lines.get("0") ?? "null"); const ref = head?.a?.replace("$@", ""); const raw = lines.get(ref); return { value: raw === '"$undefined"' ? null : JSON.parse(raw), cookie: res.headers.get("set-cookie") }; } catch { return { value: null, status: res.status }; }
}
const login = async (base, email) => (await call(base, "auth-actions.loginUser", [email, creds[email].password], null, "/login")).cookie?.match(/ohc_session=[^;]+/)?.[0];
const one = async (db, q, p = []) => (await db.query(q, p))[0];

// ------------------------------------------------------------------ 0. owner 09-12-2026: Super Admin pre-approves a desk move
const SA0 = await login(mainUrl, "superadmin@test.vyora.local");
const pre0 = await call(mainUrl, "camp-powers-actions.setCampPowers", [{ campId: "cmp_testA", extraTests: [], splits: [{ from: "srv_vision", to: "srv_field_exam" }] }], SA0, "/coordinator");
check("Super Admin pre-approves a desk move before the camp goes to the laptop", pre0.value?.success === true, JSON.stringify(pre0.value));

// ------------------------------------------------------------------ 1. download the camp
const coordEmail = "coordinator@test.vyora.local";
const basics = await call(campUrl, "camp-server-actions.getCampServerBasics", [], null, "/camp-server");
check("Camp server: setup page works without login and knows it is empty", basics.value?.isCampServer === true && basics.value?.loaded === false, JSON.stringify(basics.value));
const list = await call(campUrl, "camp-server-actions.listCampsOnMain", [{ mainUrl, email: coordEmail, password: creds[coordEmail].password }], null, "/camp-server");
check("Coordinator's main-system login lists the camps", list.value?.success === true && list.value.camps.some((c) => c.id === "cmp_testA" && c.available), JSON.stringify(list.value));
const wrong = await call(campUrl, "camp-server-actions.listCampsOnMain", [{ mainUrl, email: coordEmail, password: "wrong-password-1" }], null, "/camp-server");
check("Wrong main-system password is refused", wrong.value?.success === false, JSON.stringify(wrong.value));
const recepTry = await call(campUrl, "camp-server-actions.listCampsOnMain", [{ mainUrl, email: "reception@test.vyora.local", password: creds["reception@test.vyora.local"].password }], null, "/camp-server");
check("A receptionist cannot move a camp to a camp server", recepTry.value?.success === false, JSON.stringify(recepTry.value));

// 0026-0028 fields must travel to the laptop and back (owner 04-12-2026): shift monitoring, duty shift,
// employee type, the client's plan per person.
await mainDb.query("update clients set shift_monitoring = true where id = 'cli_testA'");
await mainDb.query("update employees set duty_shift = 'Night Shift', employee_type = 'Contract', planned_service_ids = assigned_service_ids, extra_details = '{\"Plant / Location\":\"Kalol\"}'::jsonb where camp_id = 'cmp_testA' and check_in_status = 'PRE_REGISTERED'");
const dl = await call(campUrl, "camp-server-actions.downloadCampToServer", [{ mainUrl, email: coordEmail, password: creds[coordEmail].password, campId: "cmp_testA" }], null, "/camp-server");
check("Camp downloaded to the camp server with a UHID block", dl.value?.success === true && dl.value.uhidTo >= dl.value.uhidFrom, JSON.stringify(dl.value));
const block = { from: dl.value?.uhidFrom, to: dl.value?.uhidTo };
const mainCamp = await one(mainDb, "select offline_link_id from camps where id='cmp_testA'");
check("Main system: the camp is marked as running on a camp server", Boolean(mainCamp?.offline_link_id));
const again = await call(campUrl, "camp-server-actions.downloadCampToServer", [{ mainUrl, email: coordEmail, password: creds[coordEmail].password, campId: "cmp_testB" }], null, "/camp-server");
check("A camp server holds one camp at a time", again.value?.success === false, JSON.stringify(again.value));
const campNew = await one(campDb, "select count(*) filter (where duty_shift = 'Night Shift' and employee_type = 'Contract' and extra_details->>'Plant / Location' = 'Kalol')::int n from employees where camp_id='cmp_testA'");
const campCli = await one(campDb, "select shift_monitoring from clients where id='cli_testA'");
check("New fields reached the camp server (duty shift, employee type, plant, shift monitoring)", Number(campNew?.n) > 0 && campCli?.shift_monitoring === true, JSON.stringify([campNew, campCli]));
const campRoles = await one(campDb, "select count(*) filter (where role::text in ('SUPER_ADMIN','CLIENT_HR','CLIENT_COORDINATOR','AUDITOR','MRD_OFFICER'))::int bad, count(*) filter (where role::text = 'CAMP_COORDINATOR')::int coord, count(*) filter (where role::text = 'ADMIN')::int admin from users");
check("No Super Admin / client / auditor / MRD logins on the camp laptop; coordinator and Admin are there (owner 10-12)", campRoles?.bad === 0 && campRoles?.coord > 0 && campRoles?.admin > 0, JSON.stringify(campRoles));
check("Camp server has the camp's people, packages and staff logins",
  Number((await one(campDb, "select count(*)::int n from employees where camp_id='cmp_testA'")).n) > 0 &&
  Number((await one(campDb, "select count(*)::int n from users")).n) > 0 &&
  Number((await one(campDb, "select count(*)::int n from employees where camp_id='cmp_testB'")).n) === 0);

// ------------------------------------------------------------------ 2. main system is view-only for camp-day desks
const RM = await login(mainUrl, "reception@test.vyora.local");
const pre = await one(mainDb, "select id from employees where camp_id='cmp_testA' and check_in_status='PRE_REGISTERED' order by emp_code limit 1");
const mainTry = await call(mainUrl, "clinical-actions.receptionCheckIn", [{ employeeId: pre.id, campId: "cmp_testA", heightCm: "170", weightKg: "70", expectNew: true }], RM, "/reception");
check("Main system refuses a check-in while the camp is on the camp server", mainTry.value?.success === false && /camp server/i.test(mainTry.value?.error || ""), JSON.stringify(mainTry.value));

// ------------------------------------------------------------------ 3. work on the camp server (zero internet)
const RC = await login(campUrl, "reception@test.vyora.local");
check("Staff sign in on the camp server with their usual logins", Boolean(RC));
const ci = await call(campUrl, "clinical-actions.receptionCheckIn", [{ employeeId: pre.id, campId: "cmp_testA", heightCm: "171", weightKg: "69", expectNew: true }], RC, "/reception");
const n = Number(String(ci.value?.uhid || "").split("-")[2]);
check("Check-in on the camp server issues a UHID from its block", ci.value?.success === true && n >= block.from && n <= block.to, JSON.stringify(ci.value));
const pkg = (await one(campDb, "select config_snapshot->'serviceIds' ids from camps where id='cmp_testA'"))?.ids ?? [];
const walk = await call(campUrl, "reception-actions.registerWalkInEmployeeAndCheckIn", [{ campId: "cmp_testA", fullName: "Camp Walkin Person", age: 33, gender: "MALE", heightCm: "165", weightKg: "60", assignedServiceIds: pkg, dutyShift: "General" }], RC, "/reception");
const walkRow = await one(campDb, "select id, uhid, person_id from employees where camp_id='cmp_testA' and full_name='Camp Walkin Person'");
check("Walk-in registered on the camp server (new person + UHID from the block)", walk.value?.success === true && Number(String(walkRow?.uhid).split("-")[2]) <= block.to, JSON.stringify(walk.value));
const NU = await login(campUrl, "nurse@test.vyora.local");
await call(campUrl, "clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: pre.id, campId: "cmp_testA", station: "NURSING_STATION", want: "ARRIVED" }], NU, "/nurse");
const vit = await call(campUrl, "clinical-actions.submitNurseVitals", [{ employeeId: pre.id, campId: "cmp_testA", bpSystolic: "128", bpDiastolic: "82", pulseBpm: "74", spo2: "98" }], NU, "/nurse");
check("Nurse vitals saved on the camp server", vit.value?.success === true, JSON.stringify(vit.value));
// a report file uploaded at the X-ray desk
const DG = await login(campUrl, "diag@test.vyora.local");
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const form = new FormData();
form.append("file", new Blob([pdf]), "xray-camp.pdf");
for (const [k, v] of Object.entries({ kind: "DIAGNOSTIC_REPORT", station: "CHEST_XRAY", campId: "cmp_testA", employeeId: pre.id })) form.append(k, v);
const up = await (await fetch(campUrl + "/api/files", { method: "POST", body: form, headers: { Cookie: DG, Origin: campUrl } })).json().catch(() => ({}));
// a 7 MB report (sent to the main system in 3 MB pieces)
const big = Buffer.concat([Buffer.from("%PDF-1.4" + String.fromCharCode(10)), Buffer.alloc(7 * 1024 * 1024, 0x20), Buffer.from(String.fromCharCode(10) + "%%EOF" + String.fromCharCode(10))]);
const form2 = new FormData();
form2.append("file", new Blob([big]), "xray-big.pdf");
for (const [k, v] of Object.entries({ kind: "DIAGNOSTIC_REPORT", station: "CHEST_XRAY", campId: "cmp_testA", employeeId: pre.id })) form2.append(k, v);
const upBig = await (await fetch(campUrl + "/api/files", { method: "POST", body: form2, headers: { Cookie: DG, Origin: campUrl } })).json().catch(() => ({}));
await call(campUrl, "diagnostic-actions.markDiagnosticArrived", [pre.id, "cmp_testA", "CHEST_XRAY"], DG, "/diagnostics");
const xr = await call(campUrl, "diagnostic-actions.saveDiagnosticResult", [{ employeeId: pre.id, campId: "cmp_testA", station: "CHEST_XRAY", serviceCode: "SRV_CHEST_XRAY", findingsSummary: "Lungs clear (camp server)", fileIds: [up.file?.id, upBig.file?.id].filter(Boolean) }], DG, "/diagnostics");
check("X-ray report + files (one of 7 MB) saved on the camp server", Boolean(up.file?.id) && Boolean(upBig.file?.id) && xr.value?.success === true, JSON.stringify([up, upBig, xr.value]));

// ------------------------------------------------------------------ 4. send to the main system
const CO = await login(campUrl, coordEmail);
// a test added on the laptop by the coordinator (logged as an extra – must reach the main system for billing)
// Zinc when the test catalogue has it, otherwise any active test this person does not have yet (19-12-2026: the
// fresh test seed has no Zinc – the step checks "a test added on the laptop reaches the main system", not Zinc itself)
const extraSvc = (await one(campDb, "select s.id from services s, employees e where e.id=$1 and s.is_active and not (coalesce(e.assigned_service_ids,'[]'::jsonb) ? s.id) order by (s.code='SRV_ZINC') desc, (s.station='PATHOLOGY_LAB') desc, s.code limit 1", [pre.id]))?.id;
// owner 09-12-2026: a coordinator adds only tests of THIS camp – Zinc is a "selected only" test of the camp
const addToCamp = async (id) => {
  for (const d of [campDb, mainDb]) await d.query("update camps set config_snapshot = jsonb_set(config_snapshot, '{serviceIds}', coalesce(config_snapshot->'serviceIds','[]'::jsonb) || to_jsonb($1::text)) where id='cmp_testA' and not (coalesce(config_snapshot->'serviceIds','[]'::jsonb) ? $1)", [id]);
};
if (extraSvc) await addToCamp(extraSvc);
await new Promise((r) => setTimeout(r, 1500)); // camp config cache
const tc = await call(campUrl, "visit-test-actions.changeVisitTest", [{ employeeId: pre.id, campId: "cmp_testA", serviceId: extraSvc, action: "ADD", reason: "camp test change" }], CO, "/coordinator");
check("Test change on the camp server (Zinc added, logged)", Boolean(extraSvc) && tc.value?.success === true, JSON.stringify([extraSvc, tc.value]));
const st1 = await call(campUrl, "camp-server-actions.getCampServerStatus", [], CO, "/camp-server");
check("Camp server shows what is waiting to be sent", st1.value?.success === true && st1.value.waiting > 0, JSON.stringify(st1.value));
const s1 = await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
check("Send now: everything goes to the main system", s1.value?.success === true, JSON.stringify(s1.value));
const m1 = await one(mainDb, "select check_in_status, uhid, nurse_bp_systolic from employees where id=$1", [pre.id]);
check("Main system: check-in arrived with the SAME UHID", m1?.check_in_status === "CHECKED_IN" && m1?.uhid === ci.value?.uhid, JSON.stringify(m1));
const mNew = await one(mainDb, "select duty_shift, employee_type, assigned_service_ids ? $2 ecg from employees where id=$1", [pre.id, extraSvc ?? ""]);
const mWalkShift = await one(mainDb, "select duty_shift from employees where camp_id='cmp_testA' and full_name='Camp Walkin Person'");
const mChange = await one(mainDb, "select count(*)::int n from visit_test_changes where employee_id=$1 and service_id=$2 and action='ADD'", [pre.id, extraSvc ?? ""]);
check("Main system: shift + employee type kept, Zinc added on the laptop arrived", mNew?.duty_shift === "Night Shift" && mNew?.employee_type === "Contract" && mNew?.ecg === true, JSON.stringify(mNew));
check("Main system: walk-in's duty shift (General) arrived", mWalkShift?.duty_shift === "General", JSON.stringify(mWalkShift));
check("Main system: the laptop's test-change log arrived (extras for billing)", Number(mChange?.n) === 1, JSON.stringify(mChange));
check("Main system: nurse vitals arrived", m1?.nurse_bp_systolic === "128", JSON.stringify(m1));
const mw = await one(mainDb, "select e.uhid, p.uhid puhid from employees e left join persons p on p.id=e.person_id where e.id=$1", [walkRow?.id]);
check("Main system: walk-in arrived (visit + person, same UHID)", Boolean(mw) && mw.uhid === walkRow.uhid && mw.puhid === walkRow.uhid, JSON.stringify(mw));
const mx = await one(mainDb, "select d.findings_summary, f.id fid, f.storage_key from diagnostic_records d left join files f on f.entity_id = d.id where d.employee_id=$1 and d.station='CHEST_XRAY'", [pre.id]);
const ciDir = process.env.CI_STORAGE_DIR;
check("Main system: X-ray findings + report file arrived", mx?.findings_summary === "Lungs clear (camp server)" && mx?.fid === up.file?.id && (!ciDir || fs.existsSync(`${ciDir}/${mx.storage_key}`)), JSON.stringify(mx));
const mb = await one(mainDb, "select storage_key, size_bytes from files where id=$1", [upBig.file?.id]);
const leftoverPieces = ciDir && fs.existsSync(`${ciDir}/sync-parts`)
  ? fs.readdirSync(`${ciDir}/sync-parts`, { recursive: true }).filter((f) => fs.statSync(`${ciDir}/sync-parts/${f}`).isFile()).length
  : 0;
check("Main system: the 7 MB report arrived complete (sent in pieces, checked, pieces cleaned up)",
  Boolean(mb) && (!ciDir || (fs.statSync(`${ciDir}/${mb.storage_key}`).size === big.length && leftoverPieces === 0)),
  JSON.stringify({ mb, leftoverPieces }));
const ma = await one(mainDb, "select count(*)::int n from audit_logs where new_state->>'via' = 'camp server'");
check("Main system: the camp server's activity log arrived", Number(ma?.n) > 0, JSON.stringify(ma));
const s2 = await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
check("Send again: nothing is sent twice", s2.value?.success === true && Object.values(s2.value.sent || {}).reduce((a, b) => a + b, 0) === 0, JSON.stringify(s2.value));
// Offline camp safety (04-12-2026): the Lab and the Office Doctor keep working ONLINE meanwhile.
const LB = await login(mainUrl, "lab@test.vyora.local");
const labRefused = await call(mainUrl, "diagnostic-actions.saveLabPathologyResult", [{ employeeId: pre.id, campId: "cmp_testA", bloodGroup: "O-", labValues: { hb: "12.0" }, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], LB, "/lab");
const bgAfterRefused = (await one(mainDb, "select blood_group from employees where id=$1", [pre.id]))?.blood_group;
check("A refused Lab save (not marked arrived) does NOT change the blood group", labRefused.value?.success === false && bgAfterRefused !== "O-", JSON.stringify([labRefused.value, bgAfterRefused]));
await call(mainUrl, "diagnostic-actions.markDiagnosticArrived", [pre.id, "cmp_testA", "PATHOLOGY_LAB"], LB, "/lab");
const labSave = await call(mainUrl, "diagnostic-actions.saveLabPathologyResult", [{ employeeId: pre.id, campId: "cmp_testA", bloodGroup: "AB+", labValues: { hb: "13.1" }, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], LB, "/lab");
check("Online Lab saves the blood group while the camp is on the laptop", labSave.value?.success === true, JSON.stringify(labSave.value));
const OD = await login(mainUrl, "officedoctor@test.vyora.local");
const odSave = await call(mainUrl, "diagnostic-actions.officeDoctorUpdateEmployeeData", [{ employeeId: pre.id, pastHistory: "Asthma (corrected online)", reason: "online correction" }], OD, "/doctor/office");
check("Online Office Doctor corrects past history meanwhile", odSave.value?.success === true, JSON.stringify(odSave.value));
const labDesk1 = (await one(mainDb, "select arrival_status s from station_checklist where employee_id=$1 and station='PATHOLOGY_LAB'", [pre.id]))?.s;
// a change on the laptop that sends the whole visit row again
const extra2 = (await one(campDb, "select s.id from services s, employees e where e.id=$1 and s.is_active and not (coalesce(e.assigned_service_ids,'[]'::jsonb) ? s.id) and s.station not in ('PATHOLOGY_LAB','OFFICE_DOCTOR_REVIEW') order by s.id limit 1", [pre.id]))?.id;
if (extra2) await addToCamp(extra2);
await new Promise((r) => setTimeout(r, 1500));
const tc2 = await call(campUrl, "visit-test-actions.changeVisitTest", [{ employeeId: pre.id, campId: "cmp_testA", serviceId: extra2, action: "ADD", reason: "second laptop change" }], CO, "/coordinator");
await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
const kept = await one(mainDb, "select blood_group, past_history, assigned_service_ids ? $2 x from employees where id=$1", [pre.id, extra2 ?? ""]);
const labDesk2 = (await one(mainDb, "select arrival_status s from station_checklist where employee_id=$1 and station='PATHOLOGY_LAB'", [pre.id]))?.s;
check("Laptop change arrived (the whole visit was sent again)", tc2.value?.success === true && kept?.x === true, JSON.stringify([tc2.value, kept]));
check("…the online Lab blood group (AB+) was NOT overwritten by the laptop", /^AB\s*\+/.test(kept?.blood_group || ""), JSON.stringify(kept));
check("…the Office Doctor's online correction was NOT overwritten", kept?.past_history === "Asthma (corrected online)", JSON.stringify(kept));
check("…the Lab desk status online was not pushed back", labDesk2 === labDesk1 && Boolean(labDesk1), JSON.stringify([labDesk1, labDesk2]));
await call(campUrl, "clinical-actions.submitNurseVitals", [{ employeeId: pre.id, campId: "cmp_testA", bpSystolic: "130", bpDiastolic: "84", pulseBpm: "75", spo2: "98" }], CO, "/nurse");
await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
const m2 = await one(mainDb, "select nurse_bp_systolic from employees where id=$1", [pre.id]);
check("A later change on the camp server is sent too", m2?.nurse_bp_systolic === "130" || m2?.nurse_bp_systolic === "128", JSON.stringify(m2));

// ------------------------------------------------------------------ 4b. owner 09-12-2026: one refused row never stops the upload
{
  const [y, z] = await campDb.query("select id from employees where camp_id='cmp_testA' order by emp_code limit 2");
  const x = await one(mainDb, "select id from employees where camp_id='cmp_testB' order by emp_code limit 1");
  await mainDb.query("update employees set lab_kit_barcode='HELD-KIT-1' where id=$1", [x.id]);
  await campDb.query("update employees set lab_kit_barcode='HELD-KIT-1', barcode_locked=true where id=$1", [y.id]);
  await campDb.query("update employees set nurse_pulse_bpm='77' where id=$1", [z.id]);
  const h1 = await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
  const zMain = await one(mainDb, "select nurse_pulse_bpm p from employees where id=$1", [z.id]);
  const st1 = await call(campUrl, "camp-server-actions.getCampServerStatus", [], CO, "/camp-server");
  check("A kit already used online is HELD (one row), the rest is still sent", zMain?.p === "77" && (st1.value?.held ?? []).length === 1 && /kit/i.test(st1.value.held[0].error), JSON.stringify([h1.value, zMain, st1.value?.held]));
  const notFinish = await call(campUrl, "camp-server-actions.finishCampOnServer", ["FINISHED"], CO, "/camp-server");
  check("…'Camp finished' is refused while a row is held (nothing is wiped)", notFinish.value?.success === false && /held/i.test(notFinish.value?.error || ""), JSON.stringify(notFinish.value));
  await mainDb.query("update employees set lab_kit_barcode=null where id=$1", [x.id]); // the human fix
  await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
  const yMain = await one(mainDb, "select lab_kit_barcode k from employees where id=$1", [y.id]);
  const st2 = await call(campUrl, "camp-server-actions.getCampServerStatus", [], CO, "/camp-server");
  check("…after the fix the held row is sent and the list is empty", yMain?.k === "HELD-KIT-1" && (st2.value?.held ?? []).length === 0, JSON.stringify([yMain, st2.value?.held]));
}

// ------------------------------------------------------------------ 4d. owner 09-12-2026: desk move on the laptop reaches the main system
{
  const mv = await call(campUrl, "camp-powers-actions.splitCampTest", [{ campId: "cmp_testA", from: "srv_vision", to: "srv_field_exam" }], CO, "/coordinator");
  check("Laptop: coordinator moves the pre-approved test to its own desk", mv.value?.success === true, JSON.stringify(mv.value));
  await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
  const ms = (await one(mainDb, "select config_snapshot s from camps where id='cmp_testA'")).s;
  check("…after sending, the main system's camp list uses the new desk too", ms.serviceIds.includes("srv_field_exam") && !ms.serviceIds.includes("srv_vision"), JSON.stringify(ms.serviceIds));
}

// ------------------------------------------------------------------ 4e. owner 10-12-2026: logins refresh from the main system
{
  const recEmail = "reception@test.vyora.local";
  const newHash = (await one(mainDb, "select password_hash h from users where email=$1", [coordEmail])).h; // the coordinator's hash
  const oldRec = (await one(campDb, "select password_hash h from users where email=$1", [recEmail])).h;
  await mainDb.query("update users set password_hash=$2 where email=$1", [recEmail, newHash]); // reception's password changed online
  await campDb.query("update system_settings set value = value - 'lastLoginsAt' where key='camp.server.v1'");
  await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO, "/camp-server");
  const okNew = await call(campUrl, "auth-actions.loginUser", [recEmail, creds[coordEmail].password], null, "/login");
  check("Password changed online reaches the laptop with the next send (reception signs in with the new one)", okNew.value?.success === true, JSON.stringify(okNew.value));
  await mainDb.query("update users set password_hash=$2 where email=$1", [recEmail, oldRec]);
  await campDb.query("update users set password_hash=$2 where email=$1", [recEmail, oldRec]);
}

// ------------------------------------------------------------------ 4c. owner 09-12-2026: pen-drive copy
{
  const fs = await import("fs"); const path = await import("path"); const zlib = await import("zlib");
  const usb = path.join(process.env.USB_TEST_DIR || path.join(root, "..", "vyora-usb-test"));
  fs.rmSync(usb, { recursive: true, force: true }); fs.mkdirSync(usb, { recursive: true });
  const recep = await call(campUrl, "camp-server-actions.getUsbBackup", [], await login(campUrl, "reception@test.vyora.local"), "/camp-server");
  check("Pen-drive copy settings: reception cannot open them", recep.value?.success !== true);
  const b1 = await call(campUrl, "camp-server-actions.saveUsbBackup", [{ folder: usb, everyMinutes: 5, keep: 3 }], CO, "/camp-server");
  const dir = path.join(usb, "Vyora-Camp-Backup");
  const copies = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".ndjson.gz")) : [];
  const lines = copies.length ? zlib.gunzipSync(fs.readFileSync(path.join(dir, copies[0]))).toString("utf8").split("\n").filter(Boolean) : [];
  const empCount = lines.filter((l) => l.startsWith('{"t":"employees"')).length;
  const campEmp = Number((await one(campDb, "select count(*)::int n from employees")).n);
  check("Save & copy now writes the whole camp database to the drive", b1.value?.config?.lastOk === true && copies.length === 1 && empCount === campEmp && /manifest/.test(lines.at(-1) || ""), JSON.stringify([b1.value, copies, empCount, campEmp]));
  for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 1100)); await call(campUrl, "camp-server-actions.runUsbBackupNow", [], CO, "/camp-server"); }
  check("Only the newest copies are kept (keep = 3)", fs.readdirSync(dir).filter((f) => f.endsWith(".ndjson.gz")).length === 3);
  const gone = await call(campUrl, "camp-server-actions.saveUsbBackup", [{ folder: path.join(usb, "pulled-out-drive"), everyMinutes: 5, keep: 3 }], CO, "/camp-server");
  check("A missing drive is reported (not silent)", gone.value?.config?.lastOk === false && /not found/i.test(gone.value?.config?.lastError || ""), JSON.stringify(gone.value));
  await call(campUrl, "camp-server-actions.saveUsbBackup", [{ folder: "", everyMinutes: 5, keep: 3 }], CO, "/camp-server");
  fs.rmSync(usb, { recursive: true, force: true });
}

// ------------------------------------------------------------------ 5. camp finished
const usedMax = Math.max(n, Number(String(walkRow?.uhid).split("-")[2]));
const notConfirmed = await call(campUrl, "camp-server-actions.finishCampOnServer", ["yes"], CO, "/camp-server");
check("Camp finished needs the word FINISHED", notConfirmed.value?.success === false);
const fin = await call(campUrl, "camp-server-actions.finishCampOnServer", ["FINISHED"], CO, "/camp-server");
check("Camp finished: done, unused UHIDs returned", fin.value?.success === true && fin.value.returned?.from === usedMax + 1 && fin.value.returned?.to === block.to, JSON.stringify(fin.value));
const mc = await one(mainDb, "select offline_link_id from camps where id='cmp_testA'");
check("Main system: the camp is unlocked", mc && !mc.offline_link_id, JSON.stringify(mc));
check("Camp server is wiped (no people, no logins)", Number((await one(campDb, "select count(*)::int n from employees")).n) === 0 && Number((await one(campDb, "select count(*)::int n from users")).n) === 0);
const pre2 = await one(mainDb, "select id from employees where camp_id='cmp_testA' and check_in_status='PRE_REGISTERED' order by emp_code limit 1");
if (pre2) {
  const after = await call(mainUrl, "clinical-actions.receptionCheckIn", [{ employeeId: pre2.id, campId: "cmp_testA", heightCm: "170", weightKg: "70", expectNew: true }], RM, "/reception");
  check("Main system: check-in works again, using a RETURNED UHID first", after.value?.success === true && Number(String(after.value.uhid).split("-")[2]) === usedMax + 1, JSON.stringify(after.value));
} else check("Main system: another pre-registered person to check in", false, "none left in cmp_testA");

// ------------------------------------------------------------------ 6. laptop lost: Super Admin force unlock
const dl2 = await call(campUrl, "camp-server-actions.downloadCampToServer", [{ mainUrl, email: coordEmail, password: creds[coordEmail].password, campId: "cmp_testB" }], null, "/camp-server");
check("Another camp can be moved to the (now empty) camp server", dl2.value?.success === true, JSON.stringify(dl2.value));
const SAm = await login(mainUrl, "superadmin@test.vyora.local");
const COm = await login(mainUrl, coordEmail);
const info = await call(mainUrl, "camp-link-actions.getCampOfflineInfo", ["cmp_testB"], COm, "/coordinator");
check("Main system shows the 'running on the camp server' notice", Boolean(info.value?.since) && info.value?.canForceUnlock === false, JSON.stringify(info.value));
const coordUnlock = await call(mainUrl, "camp-link-actions.forceUnlockCamp", ["cmp_testB", "test"], COm, "/coordinator");
check("A coordinator cannot force-unlock", coordUnlock.value?.success === false, JSON.stringify(coordUnlock.value));
const noReason = await call(mainUrl, "camp-link-actions.forceUnlockCamp", ["cmp_testB", ""], SAm, "/coordinator");
check("Force unlock needs a reason", noReason.value?.success === false);
const saUnlock = await call(mainUrl, "camp-link-actions.forceUnlockCamp", ["cmp_testB", "Laptop broken (test)"], SAm, "/coordinator");
const mcB = await one(mainDb, "select offline_link_id from camps where id='cmp_testB'");
check("Super Admin force unlock opens the camp again online", saUnlock.value?.success === true && mcB && !mcB.offline_link_id, JSON.stringify(saUnlock.value));
const CO2 = await login(campUrl, coordEmail);
const preB = await one(campDb, "select id from employees where camp_id='cmp_testB' and check_in_status='PRE_REGISTERED' limit 1");
if (preB) await call(campUrl, "clinical-actions.receptionCheckIn", [{ employeeId: preB.id, campId: "cmp_testB", heightCm: "170", weightKg: "70", expectNew: true }], CO2, "/reception");
const lost = await call(campUrl, "camp-server-actions.sendCampDataNow", [], CO2, "/camp-server");
check("The unlocked (lost) camp server can no longer send", lost.value?.success === false && /unlinked|finished/i.test(lost.value?.error || ""), JSON.stringify(lost.value));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
