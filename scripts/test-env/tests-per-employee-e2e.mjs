// Tests per employee (0026) – end-to-end through the real app on the TEST database.
// Usage: TEST_ENV_FILE=.env.ci node tests-per-employee-e2e.mjs <root> <credsFile> [baseUrl]
import fs from "fs";
import { createRequire } from "module";
import { sqlClient } from "./dbclient.mjs";
const [root, credsFile, base = "http://localhost:3100"] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const env = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const test = env(root + "/" + (process.env.TEST_ENV_FILE || ".env.ci"));
if (new URL(test.DATABASE_URL).hostname.includes("ep-lucky-flower")) { console.error("REFUSING: live database"); process.exit(2); }
const sql = sqlClient(require, test.DATABASE_URL);
const q = (t, p = []) => sql.query(t, p);
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const ids = {};
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[w.filename.split("/").pop().replace(".ts", "") + "." + w.exportedName] = { id, page: "/" + Object.keys(v.workers)[0].replace(/^app\//, "").replace(/\/?page$/, "") }; }
async function call(name, args, cookie, path) {
  const a = ids[name];
  if (!a) throw new Error("unknown action " + name);
  const r = await fetch(base + (path || a.page), { method: "POST", redirect: "manual", headers: { "Next-Action": a.id, "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
  const t = await r.text();
  const L = new Map(t.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  let value; try { const h = JSON.parse(L.get("0")); value = JSON.parse(L.get(h.a.replace("$@", ""))); } catch {}
  return { value, cookie: r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0] };
}
const login = async (e) => (await call("auth-actions.loginUser", [e, creds[e].password], null, "/login")).cookie;
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d && !ok ? "  — " + String(d).slice(0, 220) : ""}`); };

const sa = await login("superadmin@test.vyora.local"), coord = await login("coordinator@test.vyora.local"), rec = await login("reception@test.vyora.local");
const lab = await login("lab@test.vyora.local"), hrA = await login("hr-a@test.vyora.local"), hrB = await login("hr-b@test.vyora.local");

// ---- set-up: a camp of client A whose package has X-ray and ECG as "selected only"
const PKG = ["srv_vitals", "srv_vision", "srv_cbc", "srv_xray", "srv_ecg", "srv_doctor_exam"];
const OPT = ["srv_xray", "srv_ecg"];
await q(`delete from visit_test_changes where camp_id='cmp_tpe'`); await q(`delete from test_change_requests where camp_id='cmp_tpe'`);
await q(`delete from diagnostic_records where camp_id='cmp_tpe'`); await q(`delete from station_checklist where camp_id='cmp_tpe'`);
await q(`delete from employees where camp_id='cmp_tpe'`); await q(`delete from camps where id='cmp_tpe'`);
await q(`update client_packages set optional_service_ids=$1::jsonb where id='pkg_testA'`, [JSON.stringify(OPT)]);
const snap = (await q(`select config_snapshot from camps where id='cmp_testA'`))[0].config_snapshot;
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at)
         values ('cmp_tpe','cli_testA','pkg_testA','TPE Camp','X', current_date, current_date, 'ACTIVE', $1::jsonb, now())`, [JSON.stringify({ ...snap, serviceIds: PKG, optionalServiceIds: OPT })]);
await new Promise((r) => setTimeout(r, 1000));

// ---- 1. import the standard sheet
const rows = [
  { empCode: "TPE1", fullName: "Tpe One", age: "40", gender: "M", tests: "Chest X-Ray (PA View)" },
  { empCode: "TPE2", fullName: "Tpe Two", age: "30", gender: "F", tests: "" },
  { empCode: "TPE3", fullName: "Tpe Three", gender: "N", bloodGroup: "O +VE", dob: 32874, dateOfJoining: "01-04-2015", plant: "Kalol", shift: "A", extraDetails: { "Gate pass": "GP-77" } },
];
let r = await call("camp-actions.bulkUploadEmployees", ["cmp_tpe", "cli_testA", rows], coord, "/camps");
check("Standard sheet imports (gender N is not a rejected row)", r.value?.success && r.value?.count === 3, JSON.stringify(r.value));
const emp = async (code) => (await q(`select * from employees where camp_id='cmp_tpe' and emp_code=$1`, [code]))[0];
const e1 = await emp("TPE1"), e2 = await emp("TPE2"), e3 = await emp("TPE3");
const d3 = (await q(`select to_char(dob,'YYYY-MM-DD') dob, to_char(date_of_joining,'YYYY-MM-DD') doj from employees where id=$1`, [e3.id]))[0];
check("Y test added on top of the 'for everyone' tests; ECG (selected only) not given", JSON.stringify([...e1.assigned_service_ids].sort()) === JSON.stringify(["srv_cbc", "srv_doctor_exam", "srv_vision", "srv_vitals", "srv_xray"]), JSON.stringify(e1.assigned_service_ids));
check("Client plan stored", JSON.stringify(e1.planned_service_ids) === JSON.stringify(e1.assigned_service_ids));
check("No Y = default 'for everyone' tests", e2.assigned_service_ids === null);
check("DOB, age from DOB, DOJ, declared blood group, plant/shift/extra kept; gender empty",
  d3.dob === "1990-01-01" && d3.doj === "2015-04-01" && e3.age > 30 && e3.declared_blood_group === "O+" && e3.blood_group === null && e3.extra_details?.["Plant / Location"] === "Kalol" && e3.extra_details?.["Gate pass"] === "GP-77" && e3.gender === null,
  JSON.stringify({ d3, age: e3.age, d: e3.declared_blood_group, x: e3.extra_details, g: e3.gender }));

// ---- 2. check-in uses the person's tests
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: e1.id, campId: "cmp_tpe", heightCm: "170", weightKg: "70" }], rec, "/reception");
check("Check-in (person with X-ray)", r.value?.success, JSON.stringify(r.value));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: e2.id, campId: "cmp_tpe", heightCm: "160", weightKg: "55" }], rec, "/reception");
const desks = async (id) => (await q(`select station from station_checklist where employee_id=$1 order by station`, [id])).map((x) => x.station);
const d1 = await desks(e1.id), d2 = await desks(e2.id);
check("Selected person gets the X-ray desk, not ECG", d1.includes("CHEST_XRAY") && !d1.includes("ECG"), d1.join(","));
check("Other person gets neither X-ray nor ECG desk", !d2.includes("CHEST_XRAY") && !d2.includes("ECG"), d2.join(","));

// ---- 3. owner 10-12-2026: reception ticks a camp test (ECG, "selected only") at check-in -> EXTRA logged
const everyone = ["srv_vitals", "srv_vision", "srv_cbc", "srv_doctor_exam"];
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: e3.id, campId: "cmp_tpe", heightCm: "165", weightKg: "60", customServiceIds: [...everyone, "srv_ecg", "srv_field_exam"] }], rec, "/reception");
const log3r = await q(`select * from visit_test_changes where employee_id=$1`, [e3.id]);
check("Reception ticks ECG (a test of this camp) at check-in -> EXTRA logged, ECG desk made", r.value?.success && log3r.some((l) => l.service_id === "srv_ecg" && l.action === "ADD" && l.is_extra) && (await desks(e3.id)).includes("ECG"), JSON.stringify({ r: r.value, log3r }));
check("…a test NOT in this camp ticked by reception is ignored", !((await emp("TPE3")).assigned_service_ids ?? []).includes("srv_field_exam"));
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e3.id, campId: "cmp_tpe", serviceId: "srv_ecg", action: "REMOVE", reason: "person refused" }], coord, "/coordinator");
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e3.id, campId: "cmp_tpe", serviceId: "srv_ecg", action: "ADD", reason: "Age above 40" }], coord, "/coordinator");
const log3 = await q(`select * from visit_test_changes where employee_id=$1`, [e3.id]);
check("Coordinator adds ECG (a test of this camp) -> logged as EXTRA", r.value?.success && log3.some((l) => l.service_id === "srv_ecg" && l.action === "ADD" && l.is_extra), JSON.stringify({ r: r.value, log3 }));
check("…and the ECG desk exists for that person", (await desks(e3.id)).includes("ECG"));
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e3.id, campId: "cmp_tpe", serviceId: "srv_field_exam", action: "ADD", reason: "x" }], coord, "/coordinator");
check("Coordinator cannot add a test that is not in this camp", r.value?.success === false && /Super Admin/.test(r.value?.error || ""), JSON.stringify(r.value));

// ---- 4. coordinator add / remove with reason
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e2.id, campId: "cmp_tpe", serviceId: "srv_xray", action: "ADD", reason: "" }], coord, "/coordinator");
check("Reason is required", r.value?.success === false && /Reason/.test(r.value?.error));
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e2.id, campId: "cmp_tpe", serviceId: "srv_xray", action: "ADD", reason: "Doctor advised" }], coord, "/coordinator");
check("Coordinator adds X-ray -> EXTRA + desk created; the person keeps all other tests", r.value?.success && r.value?.extra === true && (await desks(e2.id)).includes("CHEST_XRAY") && (await emp("TPE2")).assigned_service_ids.length === 5, JSON.stringify(r.value));
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e2.id, campId: "cmp_tpe", serviceId: "srv_xray", action: "REMOVE", reason: "Added by mistake" }], coord, "/coordinator");
check("Coordinator removes it again -> desk gone", r.value?.success && !(await desks(e2.id)).includes("CHEST_XRAY"), JSON.stringify(r.value));
await q(`update station_checklist set arrival_status='COMPLETED' where employee_id=$1 and station='CHEST_XRAY'`, [e1.id]);
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e1.id, campId: "cmp_tpe", serviceId: "srv_xray", action: "REMOVE", reason: "try" }], coord, "/coordinator");
check("A test already done cannot be removed", r.value?.success === false && /already done/.test(r.value?.error), JSON.stringify(r.value));
const lab0 = await call("visit-test-actions.changeVisitTest", [{ employeeId: e2.id, campId: "cmp_tpe", serviceId: "srv_xray", action: "ADD", reason: "x" }], lab, "/lab");
check("Lab technician cannot change tests", lab0.value?.success !== true);
const panel = await call("visit-test-actions.getVisitTestPanel", [e3.id, "cmp_tpe"], coord, "/coordinator");
check("Panel shows the person's tests, extras and history", panel.value?.tests?.find((t) => t.id === "srv_ecg")?.extra === true && panel.value.log.length >= 1, JSON.stringify(panel.value?.tests?.filter((t) => t.has)).slice(0, 200));

// ---- 5. client HR request -> Vyora approves (plan changes, not an extra)
r = await call("visit-test-actions.requestTestChange", [{ employeeId: e2.id, serviceId: "srv_ecg", action: "ADD", note: "Age above 40 policy" }], hrA, "/hr");
check("Client HR requests ECG for an employee", r.value?.success, JSON.stringify(r.value));
r = await call("visit-test-actions.requestTestChange", [{ employeeId: e2.id, serviceId: "srv_ecg", action: "ADD" }], hrA, "/hr");
check("Same request twice is refused", r.value?.success === false);
r = await call("visit-test-actions.requestTestChange", [{ employeeId: e2.id, serviceId: "srv_xray", action: "ADD" }], hrB, "/hr");
check("Another company's HR cannot request for this employee", r.value?.success !== true, JSON.stringify(r.value));
const open = (await call("visit-test-actions.listTestChangeRequests", ["open"], coord, "/coordinator")).value ?? [];
const req = open.find((x) => x.employeeId === e2.id);
check("Vyora sees the request", Boolean(req), JSON.stringify(open).slice(0, 200));
r = await call("visit-test-actions.decideTestChangeRequest", [{ id: req?.id, approve: true }], coord, "/coordinator");
const e2b = await emp("TPE2");
const last = (await q(`select * from visit_test_changes where employee_id=$1 order by created_at desc limit 1`, [e2.id]))[0];
check("Approved: ECG added, desk created, recorded as client request – NOT extra", r.value?.success && e2b.assigned_service_ids.includes("srv_ecg") && (await desks(e2.id)).includes("ECG") && last.source === "HR_REQUEST" && last.is_extra === false, JSON.stringify({ r: r.value, last }));
const mine = (await call("visit-test-actions.listTestChangeRequests", ["all"], hrB, "/hr")).value ?? [];
check("Other company's HR does not see the request", !mine.some((x) => x.employeeId === e2.id));

// ---- 6. blood group: lab result differs from the declared one -> flag
await q(`update station_checklist set arrival_status='ARRIVED' where employee_id=$1 and station='PATHOLOGY_LAB'`, [e3.id]);
await q(`update employees set blood_collected=true, lab_kit_barcode='TPE-KIT-3' where id=$1`, [e3.id]);
r = await call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: e3.id, campId: "cmp_tpe", bloodGroup: "B+", labValues: { hb: "13.2" }, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], lab, "/lab");
const e3b = await emp("TPE3");
check("Lab blood group B+ vs declared O+ -> flagged; lab value kept", e3b.blood_group === "B +ve" && e3b.blood_group_mismatch === true, JSON.stringify({ r: r.value, bg: e3b.blood_group, f: e3b.blood_group_mismatch }));
const alerts = (await call("diagnostic-actions.getBloodGroupMismatchAlerts", ["cmp_tpe"], sa, "/admin")).value ?? [];
check("Dashboard alert lists the person", alerts.some((a) => a.employeeId === e3.id && a.declared === "O+" && (a.tested === "B +ve" || a.tested === "B+")));

// ---- 7. Excel: Not advised + Test_Counts
const xl = await fetch(`${base}/api/reports/camp-excel?camp=cmp_tpe`, { headers: { cookie: sa } });
const ExcelJS = require("exceljs");
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(Buffer.from(await xl.arrayBuffer()));
const tc = wb.getWorksheet("Test_Counts");
const rowsTc = [];
tc?.eachRow((row, n) => n > 2 && rowsTc.push(row.values.slice(1)));
const xr = rowsTc.find((v) => String(v[0]).includes("X-Ray"));
const ecg = rowsTc.find((v) => String(v[0]).includes("ECG"));
check("Test_Counts: X-ray for selected employees, 1 assigned", xr && xr[1] === "Selected employees" && xr[2] === 1, JSON.stringify(rowsTc));
check("Test_Counts: ECG assigned 2, 1 extra (camp-day addition)", ecg && ecg[2] === 2 && ecg[4] === 1, JSON.stringify(ecg));
const master = wb.getWorksheet("Master_All_Data");
let header = [], found = {};
master?.eachRow((row, n) => {
  const v = row.values.slice(1).map((x) => (x && typeof x === "object" && "richText" in x ? x.richText.map((t) => t.text).join("") : x));
  if (n === 3) header = v;
  if (n > 3) found[v[header.indexOf("Emp Code")] ?? v[2]] = v;
});
const xi = header.findIndex((h) => String(h).toLowerCase().includes("x-ray"));
check("Master sheet: X-ray 'Not advised' for a person without it", xi >= 0 && Object.values(found).some((v) => v[xi] === "Not advised"), JSON.stringify({ header, xi }).slice(0, 300));

// DOJ printed only when the client switched "Print date of joining" on
const printed = async (kind) => (await (await fetch(`${base}/print/${kind}?camp=cmp_tpe&ids=${e3.id}`, { headers: { Cookie: sa } })).text()).replace(/<!-- -->/g, "");
await q(`update clients set print_doj=false where id='cli_testA'`);
const offS = await printed("summary"), offC = await printed("card");
await q(`update clients set print_doj=true where id='cli_testA'`);
const onS = await printed("summary"), onC = await printed("card");
await q(`update clients set print_doj=false where id='cli_testA'`);
check("DOJ hidden on summary + card when the client option is off", !offS.includes("01-04-2015") && !offC.includes("01-04-2015") && offS.length > 2000, `${offS.length}`);
check("DOJ printed on summary + card when the client option is on", onS.includes("Date of Joining") && onS.includes("01-04-2015") && onC.includes("01-04-2015"));

// ---- camp-day powers (owner 09-12-2026): Super Admin pre-approves; coordinator moves a test to its own desk
{
  const split = { campId: "cmp_tpe", from: "srv_vision", to: "srv_field_exam" };
  r = await call("camp-powers-actions.splitCampTest", [split], coord, "/coordinator");
  check("Split: refused for the coordinator when not pre-approved", r.value?.success === false && /pre-approved/i.test(r.value?.error || ""), JSON.stringify(r.value));
  r = await call("camp-powers-actions.setCampPowers", [{ campId: "cmp_tpe", extraTests: ["srv_nursing"], splits: [{ from: split.from, to: split.to }] }], coord, "/coordinator");
  check("Only Super Admin sets the pre-approved list", r.value?.success !== true);
  r = await call("camp-powers-actions.setCampPowers", [{ campId: "cmp_tpe", extraTests: ["srv_nursing"], splits: [{ from: split.from, to: split.to }] }], sa, "/coordinator");
  check("Super Admin pre-approves a desk move + an extra test", r.value?.success === true, JSON.stringify(r.value));
  // TPE1 already finished Vision -> keeps it; TPE2 is still waiting -> moves to the new desk
  await q(`update station_checklist set arrival_status='COMPLETED' where employee_id=$1 and station='VISION_SCREENING'`, [e1.id]);
  r = await call("camp-powers-actions.splitCampTest", [split], coord, "/coordinator");
  const v2 = await q(`select station, arrival_status from station_checklist where employee_id=$1`, [e2.id]);
  const t1 = (await emp("TPE1")).assigned_service_ids ?? [], t2 = (await emp("TPE2")).assigned_service_ids ?? [];
  const snap = (await q(`select config_snapshot s from camps where id='cmp_tpe'`))[0].s;
  check("Coordinator moves the test: people waiting go to the new desk", r.value?.success === true && t2.includes("srv_field_exam") && !t2.includes("srv_vision") && v2.some((x) => x.station === "FIELD_DOCTOR_EXAM" && x.arrival_status === "PENDING"), JSON.stringify([r.value, t2, v2]));
  check("…their old desk is closed (NA), not left pending", v2.some((x) => x.station === "VISION_SCREENING" && x.arrival_status === "NA"), JSON.stringify(v2));
  check("…a person already done keeps the done test", t1.includes("srv_vision") && !t1.includes("srv_field_exam") && r.value?.alreadyDone >= 1, JSON.stringify([t1, r.value]));
  check("…the camp list now uses the new desk (reception gives it from now on)", snap.serviceIds.includes("srv_field_exam") && !snap.serviceIds.includes("srv_vision") && snap.campPowers.active.length === 1, JSON.stringify(snap.serviceIds));
  const logs = await q(`select action, is_extra from visit_test_changes where employee_id=$1 and reason like 'Moved to its own desk%'`, [e2.id]);
  check("…logged per person (not billed as an extra)", logs.length === 2 && logs.every((l) => !l.is_extra), JSON.stringify(logs));
  r = await call("camp-powers-actions.splitCampTest", [split], coord, "/coordinator");
  check("…pressing it again changes nothing", r.value?.success === true && r.value?.already === true, JSON.stringify(r.value));
  r = await call("visit-test-actions.changeVisitTest", [{ employeeId: e2.id, campId: "cmp_tpe", serviceId: "srv_nursing", action: "ADD", reason: "camp day" }], coord, "/coordinator");
  check("Coordinator may add a pre-approved extra test", r.value?.success === true, JSON.stringify(r.value));
  r = await call("camp-powers-actions.splitCampTest", [split], rec, "/coordinator");
  check("Reception cannot move tests", r.value?.success !== true);
}

// ---- owner 09-12-2026: a desk "takes over" a test (like the PFR desk taking Peak Flow from PFT)
{
  const ecgDone = await q(`select arrival_status s from station_checklist where employee_id=$1 and station='ECG'`, [e3.id]);
  r = await call("desk-actions.saveDesk", [{ name: "Heart Desk", timing: "DURING", reportMode: "none", staffMode: "EXISTING", operatorRoles: ["DIAGNOSTIC_TECHNICIAN"], fields: [{ label: "Result", type: "text" }], takesOver: ["SRV_ECG"] }], sa, "/admin/desks");
  check("Super Admin saves a desk that takes over ECG", r.value?.success === true && (r.value.desk?.takesOver ?? []).includes("SRV_ECG"), JSON.stringify(r.value));
  const deskSrv = (await q(`select id from services where code='SRV_DESK_HEART_DESK'`))[0]?.id;
  const snapT = (await q(`select config_snapshot s from camps where id='cmp_tpe'`))[0].s;
  const t3 = (await emp("TPE3")).assigned_service_ids ?? [];
  const d3 = await desks(e3.id);
  check("…running camp: ECG replaced by the desk's test in the camp list", Boolean(deskSrv) && snapT.serviceIds.includes(deskSrv) && !snapT.serviceIds.includes("srv_ecg"), JSON.stringify(snapT.serviceIds));
  check("…a person waiting for ECG moves to the new desk", ecgDone[0]?.s === "COMPLETED" || (t3.includes(deskSrv) && !t3.includes("srv_ecg") && d3.includes("DESK_HEART_DESK")), JSON.stringify([t3, d3, ecgDone]));
  r = await call("desk-actions.saveDesk", [{ name: "Bad Desk", timing: "DURING", reportMode: "none", staffMode: "EXISTING", operatorRoles: ["NURSE"], fields: [{ label: "x", type: "text" }], takesOver: ["SRV_ECG"] }], coord, "/admin/desks");
  check("…only Super Admin / Admin change desks", r.value?.success !== true);
}

// ---- owner 09-12-2026: staff work report (who did how much)
{
  r = await call("staff-work-actions.getStaffWork", ["cmp_tpe", null], coord, "/coordinator");
  const recRow = (r.value?.rows ?? []).find((x) => x.desk === "Reception (check-in)");
  check("Staff work report: check-ins counted per receptionist", r.value?.success === true && recRow?.count >= 3 && r.value.days.length >= 1, JSON.stringify(r.value?.rows?.slice(0, 3)));
  const r2 = await call("staff-work-actions.getStaffWork", ["cmp_tpe", null], rec, "/coordinator");
  check("…reception cannot open the staff work report", r2.value?.success !== true);
}

await q(`update client_packages set optional_service_ids='[]'::jsonb where id='pkg_testA'`);
console.log(`\n${pass} passed, ${fail} failed`);
