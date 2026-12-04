// Converter v2 import + shift-wise monitoring + Super Admin permissions (0027) – end-to-end on the TEST database.
// Synthetic people only. Usage: TEST_ENV_FILE=.env.ci node converter-shifts-e2e.mjs <root> <credsFile> [baseUrl]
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
  return { value, status: r.status, cookie: r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0] };
}
const login = async (e) => (await call("auth-actions.loginUser", [e, creds[e].password], null, "/login")).cookie;
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d && !ok ? "  — " + String(d).slice(0, 260) : ""}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const sa = await login("superadmin@test.vyora.local"), coord = await login("coordinator@test.vyora.local"), rec = await login("reception@test.vyora.local");
const nurse = await login("nurse@test.vyora.local"), hrA = await login("hr-a@test.vyora.local"), hrB = await login("hr-b@test.vyora.local");

// ---- set-up: camp of client A; X-ray + PFT "selected only"
const PKG = ["srv_vitals", "srv_vision", "srv_cbc", "srv_xray", "srv_pft", "srv_doctor_exam"];
await q(`insert into services (id, code, name, station, main_category, sub_category, schema_definition, is_active) values ('srv_pft','SRV_PFT','Spirometry / PFT','SPIROMETRY_PFT','DIAGNOSTICS','Spirometry / PFT','{"fields":[]}',true) on conflict (code) do nothing`);
const zinc = (await q(`select id, sub_category from services where code='SRV_ZINC'`))[0];
check("0027: Zinc (Serum) is a Special Test", zinc?.sub_category === "Special Test", JSON.stringify(zinc));
for (const t of ["visit_test_changes", "station_checklist", "diagnostic_records"]) await q(`delete from ${t} where camp_id='cmp_cv'`);
await q(`delete from employees where camp_id='cmp_cv'`); await q(`delete from camps where id='cmp_cv'`);
await q(`delete from client_employees where client_id='cli_testA' and (emp_code like 'CV-%' or emp_code like 'NOCODE-%')`);
await q(`delete from agencies where client_id='cli_testA' and name like 'TEST New Contractor%'`);
await q(`update users set extra_permissions='[]'::jsonb where id in ('usr_t_coord','usr_t_nurse')`);
await q(`update clients set shift_monitoring=false where id='cli_testA'`);
const snap = (await q(`select config_snapshot from camps where id='cmp_testA'`))[0].config_snapshot;
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at)
         values ('cmp_cv','cli_testA','pkg_testA','CV Camp','X', current_date, current_date, 'ACTIVE', $1::jsonb, now())`, [JSON.stringify({ ...snap, serviceIds: [...PKG, zinc.id], optionalServiceIds: ["srv_xray", "srv_pft", zinc.id] })]);
await wait(1000);

// ---- 1. permissions
const rows = [
  { empCode: "CV-1", fullName: "Cv Contract One", gender: "MALE", age: 40, agencyName: "TEST New Contractor Alpha", employeeType: "Contract", serviceIds: ["srv_xray", "srv_pft"], onlyListed: false, dutyShift: "C" },
  { empCode: "CV-2", fullName: "Cv Contract Two", gender: "FEMALE", age: 35, agencyName: "TEST New Contractor Alpha", employeeType: "Contract", serviceIds: [zinc.id], onlyListed: false, dutyShift: "1" },
  { empCode: "CV-3", fullName: "Cv Permanent Three", gender: null, dob: "1980-05-20", employeeType: "Permanent", serviceIds: ["srv_pft"], onlyListed: true, dutyShift: "General" },
  { empCode: "", noCode: true, fullName: "Cv No Code Four", gender: "MALE", age: 29, employeeType: "Contract", serviceIds: [], onlyListed: false },
  { empCode: "CV-5", fullName: "Cv Nothing Left", employeeType: "Permanent", serviceIds: [], onlyListed: true },
];
let r = await call("camp-actions.bulkUploadEmployees", ["cmp_cv", "cli_testA", rows, { fromConverter: true }], coord, "/camps/converter");
check("Converter import refused for a coordinator without the Super Admin's permission", r.value?.success === false, JSON.stringify(r.value));
r = await call("admin-actions.setUserPermissions", [{ userId: "usr_t_coord", permissions: ["converter"] }], coord, "/admin/users");
check("Only the Super Admin can give permissions", r.value?.success !== true && (await q(`select extra_permissions from users where id='usr_t_coord'`))[0].extra_permissions.length === 0);
r = await call("admin-actions.setUserPermissions", [{ userId: "usr_t_coord", permissions: ["converter", "made_up"] }], sa, "/admin/users");
const perms = (await q(`select extra_permissions from users where id='usr_t_coord'`))[0].extra_permissions;
check("Super Admin gives 'Excel converter' (unknown permissions dropped)", r.value?.success && JSON.stringify(perms) === '["converter"]', JSON.stringify([r.value, perms]));
await wait(16000); // the server remembers users for 15 s

// ---- 2. converter import
r = await call("camp-actions.bulkUploadEmployees", ["cmp_cv", "cli_testA", rows, { fromConverter: true }], coord, "/camps/converter");
check("Converter import works with the permission (4 people; the one with nothing left is not imported)", r.value?.success && r.value?.count === 4 && (r.value?.rowErrors ?? []).some((e) => /no test is left/.test(e)), JSON.stringify(r.value));
check("Unknown contractor created under the client and listed in the result", JSON.stringify(r.value?.contractorsCreated) === '["TEST New Contractor Alpha"]', JSON.stringify(r.value?.contractorsCreated));
const emps = await q(`select e.emp_code, e.assigned_service_ids a, e.planned_service_ids p, e.employee_type, e.duty_shift, e.special_container_required sc, e.special_container_name scn, e.gender, e.age, ag.name agency
  from employees e left join agencies ag on ag.id = e.agency_id where e.camp_id='cmp_cv' order by e.emp_code`);
const by = (c) => emps.find((e) => e.emp_code === c);
const everyone = ["srv_vitals", "srv_vision", "srv_cbc", "srv_doctor_exam"];
const sorted = (x) => JSON.stringify([...(x ?? [])].sort());
check("Contract person: regular check-up + X-ray + PFT", sorted(by("CV-1")?.a) === sorted([...everyone, "srv_xray", "srv_pft"]), JSON.stringify(by("CV-1")));
check("Both contract people under the new contractor", by("CV-1")?.agency === "TEST New Contractor Alpha" && by("CV-2")?.agency === "TEST New Contractor Alpha");
check("Zinc (special test) → phlebotomy is told: special container Zinc", by("CV-2")?.sc === true && /Zinc/.test(by("CV-2")?.scn ?? ""), JSON.stringify(by("CV-2")));
check("Permanent 'only listed': PFT only, no regular check-up; plan = same", sorted(by("CV-3")?.a) === sorted(["srv_pft"]) && sorted(by("CV-3")?.p) === sorted(["srv_pft"]), JSON.stringify(by("CV-3")));
check("Age from date of birth when no age column; gender left for reception", by("CV-3")?.age >= 45 && by("CV-3")?.gender === null, JSON.stringify(by("CV-3")));
const nocode = emps.find((e) => /^NOCODE-C\d{2}-0001$/.test(e.emp_code));
check("No employee code → temporary code NOCODE-C<camp no>-0001", Boolean(nocode), JSON.stringify(emps.map((e) => e.emp_code)));
check("Employee type and duty shift saved (C → Night Shift, 1 → 1st Shift)", by("CV-1")?.employee_type === "Contract" && by("CV-1")?.duty_shift === "Night Shift" && by("CV-2")?.duty_shift === "1st Shift" && by("CV-3")?.duty_shift === "General", JSON.stringify(emps.map((e) => [e.emp_code, e.employee_type, e.duty_shift])));
r = await call("camp-actions.bulkUploadEmployees", ["cmp_cv", "cli_testA", rows.slice(0, 2), { fromConverter: true }], coord, "/camps/converter");
check("Importing again skips people already in the camp", r.value?.success && r.value?.count === 0 && r.value?.skippedExisting === 2, JSON.stringify(r.value));

// ---- 2b. own Excel through Pre-Registration (no converter): Check-up "Only listed tests" + code-less row
r = await call("camp-actions.bulkUploadEmployees", ["cmp_cv", "cli_testA", [
  { empCode: "OWN-1", fullName: "Own Permanent One", gender: "MALE", age: 41, tests: "SRV_XRAY, SRV_PFT", onlyListed: true, employeeType: "Permanent" },
  { empCode: "OWN-2", fullName: "Own Contract Two", gender: "MALE", age: 30, tests: "SRV_XRAY", employeeType: "Contract" },
  { empCode: "", noCode: true, fullName: "Own No Code Three", gender: "FEMALE", age: 25, tests: "" },
]], rec, "/camps");
const own = await q(`select emp_code, assigned_service_ids a, employee_type t from employees where camp_id='cmp_cv' and (emp_code like 'OWN-%' or full_name like 'Own %') order by emp_code`);
const ob = (c) => own.find((x) => x.emp_code === c);
check("Own Excel: 'Only listed tests' = X-ray + PFT only (no regular check-up)", r.value?.success && sorted(ob("OWN-1")?.a) === sorted(["srv_xray", "srv_pft"]) && ob("OWN-1")?.t === "Permanent", JSON.stringify([r.value, own]));
check("Own Excel: blank check-up = regular check-up + X-ray", sorted(ob("OWN-2")?.a) === sorted([...everyone, "srv_xray"]), JSON.stringify(ob("OWN-2")));
check("Own Excel: row without a code is kept with a temporary code (never dropped)", own.some((x) => /^NOCODE-C\d{2}-\d{4}$/.test(x.emp_code)), JSON.stringify(own.map((x) => x.emp_code)));
await q(`delete from employees where camp_id='cmp_cv' and (emp_code like 'OWN-%' or full_name like 'Own %')`);

// ---- 3. shift monitoring
const empId = async (code) => (await q(`select id from employees where camp_id='cmp_cv' and emp_code=$1`, [code]))[0].id;
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: await empId("CV-2"), campId: "cmp_cv", heightCm: "160", weightKg: "55", expectNew: true }], rec, "/reception");
check("Shift monitoring off: check-in without a shift works", r.value?.success, JSON.stringify(r.value));
r = await call("shift-actions.setShiftMonitoring", [{ campId: "cmp_cv", on: true }], rec, "/coordinator");
check("Reception cannot switch shift monitoring", r.value?.success !== true && (await q(`select shift_monitoring from clients where id='cli_testA'`))[0].shift_monitoring === false);
r = await call("shift-actions.setShiftMonitoring", [{ campId: "cmp_cv", on: true }], coord, "/coordinator");
check("Camp Coordinator switches shift monitoring ON for the client", r.value?.success, JSON.stringify(r.value));
const meta = await call("reception-actions.getCampPackageAndAgencies", ["cmp_cv"], rec, "/reception");
check("Reception sees shift monitoring ON and the shifts 1st / 2nd / Night / General", meta.value?.shiftMonitoring === true && JSON.stringify(meta.value?.dutyShifts) === '["1st Shift","2nd Shift","Night Shift","General"]', JSON.stringify([meta.value?.shiftMonitoring, meta.value?.dutyShifts]));
const noShift = await empId(nocode.emp_code);
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: noShift, campId: "cmp_cv", heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
check("Shift monitoring on: check-in without a shift is refused", r.value?.success === false && /shift/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: noShift, campId: "cmp_cv", heightCm: "170", weightKg: "70", expectNew: true, dutyShift: "Day off" }], rec, "/reception");
check("A shift that is not in the list is refused", r.value?.success === false, JSON.stringify(r.value));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: noShift, campId: "cmp_cv", heightCm: "170", weightKg: "70", expectNew: true, dutyShift: "Night Shift" }], rec, "/reception");
check("Check-in with Night Shift works", r.value?.success, JSON.stringify(r.value));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: await empId("CV-1"), campId: "cmp_cv", heightCm: "175", weightKg: "80", expectNew: true }], rec, "/reception");
check("Person whose shift came from the client's file checks in without choosing again", r.value?.success, JSON.stringify(r.value));
r = await call("exit-actions.confirmExit", [{ employeeId: await empId("CV-1"), campId: "cmp_cv", reason: "left early" }], rec, "/exit");
check("CV-1 leaves with desks pending → absconded (escaped)", r.value?.success && r.value?.exitStatus === "ESCAPED", JSON.stringify(r.value));

const mon = await call("shift-actions.getShiftMonitor", ["cmp_cv"], coord, "/coordinator");
const sh = (n) => mon.value?.shifts?.find((s) => s.name === n);
check("Shift view: Night Shift = 2 (1 in progress, 1 absconded)", sh("Night Shift")?.total === 2 && sh("Night Shift")?.inProgress === 1 && sh("Night Shift")?.absconded === 1, JSON.stringify(sh("Night Shift")));
check("Shift view: General = 1 not attended; 1st Shift = 1 in progress", sh("General")?.notAttended === 1 && sh("1st Shift")?.inProgress === 1, JSON.stringify([sh("General"), sh("1st Shift")]));
const p1 = mon.value?.people?.find((p) => p.empCode === "CV-1");
check("Absconded person shows the desks they missed", p1?.status === "ABSCONDED" && p1.pendingDesks.length > 0, JSON.stringify(p1));
check("Desk × shift table counts pending people per shift", Object.values(mon.value?.deskShift ?? {}).some((by) => by["Night Shift"] === 1), JSON.stringify(mon.value?.deskShift));
r = await call("shift-actions.getShiftMonitor", ["cmp_cv"], hrA, "/hr");
check("Client HR of this company sees the shift view", Array.isArray(r.value?.people) && r.value.people.length === 4 && r.value.canChangeSetting === false, JSON.stringify(r.value).slice(0, 200));
r = await call("shift-actions.getShiftMonitor", ["cmp_cv"], hrB, "/hr");
check("Another company's HR cannot see it", Boolean(r.value?.error), JSON.stringify(r.value).slice(0, 200));
r = await call("shift-actions.getShiftMonitor", ["cmp_cv"], nurse, "/shifts");
check("A nurse without permission cannot see it", Boolean(r.value?.error));
await call("admin-actions.setUserPermissions", [{ userId: "usr_t_nurse", permissions: ["shift_view"] }], sa, "/admin/users");
await wait(16000);
r = await call("shift-actions.getShiftMonitor", ["cmp_cv"], nurse, "/shifts");
check("…after the Super Admin gives 'Shift monitoring', the nurse sees it", Array.isArray(r.value?.people), JSON.stringify(r.value).slice(0, 200));
const page = await fetch(base + "/shifts", { headers: { Cookie: nurse }, redirect: "manual" });
check("The /shifts page opens for the nurse", page.status === 200, String(page.status));

// ---- 3a. faster Lab / MRD lists + Lab shows only the person's tests (04-12-2026)
await q(`update employees set assigned_service_ids = null where camp_id='cmp_cv' and emp_code=$1`, [nocode.emp_code]);
const labUser = (await call("auth-actions.loginUser", ["lab@test.vyora.local", creds["lab@test.vyora.local"].password], null, "/login")).cookie;
const lq = await call("diagnostic-actions.getLabQueue", ["cmp_cv", { search: nocode.emp_code, limit: 100 }], labUser, "/lab");
const lqRow = (lq.value ?? [])[0];
check("Lab list searched on the server: exactly the person searched for", Array.isArray(lq.value) && lq.value.length === 1 && lqRow?.empCode === nocode.emp_code, JSON.stringify(lq.value).slice(0, 200));
check("Lab shows only 'for everyone' lab tests – not Zinc (selected only) – for a person without their own list", Array.isArray(lqRow?.labTests) && lqRow.labTests.length > 0 && !lqRow.labTests.some((t) => /zinc/i.test(t.name)), JSON.stringify(lqRow?.labTests?.map((t) => t.name)));
const lsum = await call("diagnostic-actions.getLabQueueSummary", ["cmp_cv"], labUser, "/lab");
check("Lab summary counts everyone checked in", typeof lsum.value?.total === "number" && lsum.value.total >= 2, JSON.stringify(lsum.value));
const ml = await call("mrd-actions.getCampMrdList", ["cmp_cv", { search: "CV-1", limit: 100 }], sa, "/mrd");
check("MRD list searched on the server, with total and fitness counts", ml.value?.employees?.length === 1 && ml.value.total === 1 && typeof ml.value.counts?.fit === "number", JSON.stringify(ml.value).slice(0, 200));

// ---- 3b. any staff on any desk (Coordinator)
let qn = await call("diagnostic-actions.getStationQueue", ["cmp_cv", "SPIROMETRY_PFT"], nurse, "/diagnostics");
check("A nurse cannot open the PFT desk queue before being given the desk", !Array.isArray(qn.value) || qn.value.length === 0);
r = await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_nurse", assignedStation: "", extraStations: ["FIELD_DOCTOR_EXAM"] }], coord, "/coordinator");
check("A doctor desk can never be given to a nurse", r.value?.success === false && /doctor/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
r = await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_nurse", assignedStation: "", extraStations: ["SPIROMETRY_PFT"] }], coord, "/coordinator");
check("Coordinator puts the nurse on the PFT desk", r.value?.success, JSON.stringify(r.value));
await wait(16000);
qn = await call("diagnostic-actions.getStationQueue", ["cmp_cv", "SPIROMETRY_PFT"], nurse, "/diagnostics");
check("…the nurse now sees the PFT queue", Array.isArray(qn.value) && qn.value.some((x) => x.empCode === "CV-1" || x.empCode === nocode.emp_code), JSON.stringify(qn.value).slice(0, 200));
const pg = await fetch(base + "/diagnostics?station=SPIROMETRY_PFT", { headers: { Cookie: nurse }, redirect: "manual" });
check("…and can open the Diagnostics page", pg.status === 200, String(pg.status));
qn = await call("diagnostic-actions.getStationQueue", ["cmp_cv", "ECG"], nurse, "/diagnostics");
check("…but not a desk she was not given (ECG)", !Array.isArray(qn.value) || qn.value.length === 0);
await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_nurse", assignedStation: "", extraStations: [] }], coord, "/coordinator");

// ---- 3c. PFR on its own desk (Super Admin moved Peak Flow to the ECG desk for this camp)
const pfrSvc = (await q(`select id, code, name, station, main_category, sub_category, schema_definition from services where code='SRV_PFR'`))[0];
await q(`delete from diagnostic_records where camp_id='cmp_pfr'`); await q(`delete from station_checklist where camp_id='cmp_pfr'`);
await q(`delete from employees where camp_id='cmp_pfr'`); await q(`delete from camps where id='cmp_pfr'`);
const pkgSvcs = await q(`select id, code, name, station, main_category "mainCategory", sub_category "subCategory", schema_definition "schemaDefinition", is_active "isActive" from services where id = any($1)`, [["srv_vitals", "srv_ecg", pfrSvc.id]]);
const moved = pkgSvcs.map((x) => (x.code === "SRV_PFR" ? { ...x, station: "ECG" } : x));
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at) values ('cmp_pfr','cli_testA','pkg_testA','PFR Camp','X', current_date, current_date, 'ACTIVE', $1::jsonb, now())`,
  [JSON.stringify({ ...snap, serviceIds: ["srv_vitals", "srv_ecg", pfrSvc.id], optionalServiceIds: ["srv_ecg"], services: moved })]);
await wait(1000);
r = await call("camp-actions.bulkUploadEmployees", ["cmp_pfr", "cli_testA", [{ empCode: "PF-1", fullName: "Pf Only One", gender: "MALE", age: 33, serviceIds: [pfrSvc.id], onlyListed: true }], { fromConverter: true }], coord, "/camps/converter");
const pf1 = (await q(`select id from employees where camp_id='cmp_pfr' and emp_code='PF-1'`))[0]?.id;
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: pf1, campId: "cmp_pfr", heightCm: "170", weightKg: "68", expectNew: true, dutyShift: "General" }], rec, "/reception");
const pfDesks = (await q(`select station from station_checklist where employee_id=$1`, [pf1])).map((x) => x.station);
check("PFR moved to the ECG desk: the person gets the ECG desk (no PFT desk)", r.value?.success && pfDesks.includes("ECG") && !pfDesks.includes("SPIROMETRY_PFT"), JSON.stringify([r.value, pfDesks]));
await call("diagnostic-actions.markDiagnosticArrived", [pf1, "cmp_pfr", "ECG"], coord, "/diagnostics");
const eq2 = await call("diagnostic-actions.getStationQueue", ["cmp_pfr", "ECG"], coord, "/diagnostics");
const row = (eq2.value ?? []).find((x) => x.employeeId === pf1);
check("ECG desk shows the PFR box for this person (PFR only)", row?.needsPfr === true && row?.needsSpirometry === false, JSON.stringify(row));
r = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: pf1, campId: "cmp_pfr", station: "ECG", serviceCode: "SRV_PFR", findingsSummary: "", isAbnormal: false, structuredData: { pfr: "432" } }], coord, "/diagnostics");
check("PFR value alone completes the desk", r.value?.success, JSON.stringify(r.value));
const card = (await (await fetch(`${base}/print/card?camp=cmp_pfr&ids=${pf1}`, { headers: { Cookie: sa } })).text()).replace(/<!-- -->/g, "");
check("Health card prints PFR 432 L/min (read from the ECG desk)", card.includes("432 L/min"), card.length);
const card2 = (await (await fetch(`${base}/print/card?camp=cmp_pfr&ids=${pf1}`, { headers: { Cookie: sa } })).text()).replace(/<!-- -->/g, "");
check("Card shows the person's age", /33 Y/.test(card2));

// ---- 4. saved conversions
r = await call("converter-v2-actions.saveConverterProject", [{ clientId: "cli_testA", name: "CV test", state: { files: [], configs: [] } }], coord, "/camps/converter");
const pid = r.value?.id;
check("Conversion saved", r.value?.success && /^cvp_/.test(pid ?? ""), JSON.stringify(r.value));
r = await call("converter-v2-actions.markConverterProjectImported", [{ id: pid, campIds: ["cmp_cv"], summary: { imported: 4 } }], coord, "/camps/converter");
const pr = (await q(`select status, delete_after from converter_projects where id=$1`, [pid]))[0];
check("After import it is deleted automatically in 30 days", pr?.status === "IMPORTED" && Math.round((new Date(pr.delete_after) - Date.now()) / 86400000) === 30, JSON.stringify(pr));
await q(`update converter_projects set delete_after = now() - interval '1 minute' where id=$1`, [pid]);
await call("converter-v2-actions.listConverterProjects", ["cli_testA"], coord, "/camps/converter");
check("…and it is gone once the date passes", (await q(`select count(*)::int n from converter_projects where id=$1`, [pid]))[0].n === 0);
r = await call("converter-v2-actions.listConverterProjects", ["cli_testA"], rec, "/camps/converter");
check("Reception without the permission cannot open saved conversions", Boolean(r.value?.error));

// clean up
await q(`update clients set shift_monitoring=false where id='cli_testA'`);
await q(`update users set extra_permissions='[]'::jsonb where id in ('usr_t_coord','usr_t_nurse')`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
