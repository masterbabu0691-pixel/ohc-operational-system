// 07-12-2026 features – end-to-end on the TEST database (synthetic data only):
// reception check-in slip, reception adds agency (duplicate warning), HR pending / agency view, HR edits details
// (direct switch + requests + approval), HR test change applied directly, converter "make selected only".
// Usage: TEST_ENV_FILE=.env.ci node slip-hr-e2e.mjs <root> <credsFile> [baseUrl]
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
for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[w.filename.split("/").pop().replace(".ts", "") + "." + w.exportedName] = id; }
async function call(name, args, cookie, path) {
  if (!ids[name]) throw new Error("unknown action " + name);
  const r = await fetch(base + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
  const t = await r.text();
  const L = new Map(t.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  let value; try { const h = JSON.parse(L.get("0")); value = JSON.parse(L.get(h.a.replace("$@", ""))); } catch {}
  return { value, status: r.status, cookie: r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0] };
}
const login = async (e) => (await call("auth-actions.loginUser", [e, creds[e].password], null, "/login")).cookie;
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d && !ok ? "  — " + String(d).slice(0, 300) : ""}`); };
const J = (x) => JSON.stringify(x) ?? "undefined";

// clean start for what this suite touches
await q(`delete from employee_detail_requests`);
await q(`delete from agencies where name like 'TEST Amar%'`);
await q(`update clients set slip_settings='{}'::jsonb, hr_can_edit_employees=false, hide_client_name_on_reports=false where id in ('cli_testA','cli_testB')`);

const rec = await login("reception@test.vyora.local"), sa = await login("superadmin@test.vyora.local"), coord = await login("coordinator@test.vyora.local");
const hrA = await login("hr-a@test.vyora.local"), hrB = await login("hr-b@test.vyora.local");
check("logins", rec && sa && coord && hrA && hrB);

// ---------------------------------------------------------------- 1. check-in slip
let r = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
check("Reception checks in TA1", r.value?.success, J(r.value));
r = await call("reception-actions.getCheckInSlip", ["emp_testA1", "cmp_testA"], rec, "/reception");
const slip = r.value?.slip;
check("Slip: UHID, name, height/weight", r.value?.success && /^VYOHC-/.test(slip?.uhid ?? "") && slip.heightCm === "170", J(r.value).slice(0, 300));
const st = (slip?.desks ?? []).map((d) => d.station);
check("Slip: desks to visit in walking order, field doctor last", st[0] === "NURSING_STATION" && st.includes("VISION_SCREENING") && st.includes("PHLEBOTOMY") && st.includes("CHEST_XRAY") && st.includes("ECG") && st.at(-1) === "FIELD_DOCTOR_EXAM", J(st));
check("Slip: no reception / lab / office-doctor desks", !st.some((s) => ["VITALS_ANTHROPOMETRY", "PATHOLOGY_LAB", "OFFICE_DOCTOR_REVIEW", "REGISTRATION"].includes(s)), J(st));
check("Slip: phlebotomy tests (blood: CBC)", (slip?.tests?.blood ?? []).some((t) => /CBC|Blood Count/i.test(t)), J(slip?.tests));
check("Slip: company shown, default settings (80 mm, auto-print)", slip?.company === "TEST Client A Pvt Ltd" && r.value?.settings?.paper === "80" && r.value.settings.autoPrint === true, J(r.value?.settings));
await q(`update clients set slip_settings='{"paper":"58","showKitBox":false,"autoPrint":false}'::jsonb, hide_client_name_on_reports=true where id='cli_testA'`);
r = await call("reception-actions.getCheckInSlip", ["emp_testA1", "cmp_testA"], rec, "/reception");
check("Slip follows the client's settings (58 mm, no kit box, no auto-print) and hides the company name", r.value?.settings?.paper === "58" && r.value.settings.showKitBox === false && r.value.settings.autoPrint === false && r.value.slip.company === null, J(r.value?.settings));
r = await call("reception-actions.getCheckInSlip", ["emp_testA3", "cmp_testA"], rec, "/reception");
check("No slip before check-in", r.value?.success === false, J(r.value));
r = await call("reception-actions.getCheckInSlip", ["emp_testA1", "cmp_testA"], hrA, "/reception");
check("Client HR cannot print reception slips", r.value?.success !== true, J(r.value));
r = await call("reception-actions.getCheckInSlip", ["emp_testA1", "cmp_testB"], rec, "/reception");
check("Slip of a person from another camp is refused", r.value?.success === false, J(r.value));

// ---------------------------------------------------------------- 2. reception adds agency
r = await call("reception-actions.addAgencyAtReception", [{ campId: "cmp_testA", name: "TEST Amar Engg. Co." }], rec, "/reception");
const amar = r.value?.agency?.id;
check("Reception adds a new agency", r.value?.success && r.value.existed === false && amar, J(r.value));
r = await call("reception-actions.addAgencyAtReception", [{ campId: "cmp_testA", name: "test amar engineering company" }], rec, "/reception");
check("Same agency in other spelling → the existing one is used, nothing new", r.value?.success && r.value.existed === true && r.value.agency.id === amar, J(r.value));
r = await call("reception-actions.addAgencyAtReception", [{ campId: "cmp_testA", name: "TEST Amar Engineers Works" }], rec, "/reception");
check("Similar name → 'already present' warning, not added", r.value?.success === false && (r.value.similar ?? []).some((a) => a.id === amar), J(r.value));
r = await call("reception-actions.addAgencyAtReception", [{ campId: "cmp_testA", name: "TEST Amar Engineers Works", confirmNew: true }], rec, "/reception");
check("…added only after reception confirms it is a different agency", r.value?.success && r.value.existed === false, J(r.value));
const nA = (await q(`select count(*)::int n from agencies where client_id='cli_testA' and name like 'TEST Amar%'`))[0].n;
const nB = (await q(`select count(*)::int n from agencies where client_id='cli_testB' and name like 'TEST Amar%'`))[0].n;
check("Agencies belong to the camp's company only", nA === 2 && nB === 0, `${nA}/${nB}`);
r = await call("reception-actions.addAgencyAtReception", [{ campId: "cmp_testA", name: "TEST Amar X" }], hrA, "/reception");
check("Client HR cannot add agencies at reception", r.value?.success !== true, J(r.value));

// ---------------------------------------------------------------- 3. HR pending / agency view
r = await call("hr-actions.getHrEmployees", [{ pendingAt: "NURSING_STATION" }], hrA, "/hr");
const a1 = (r.value?.rows ?? []).find((x) => x.id === "emp_testA1");
check("HR: 'pending at Nurse' lists the checked-in person with the desks still open", a1 && a1.pending.some((p) => p.station === "NURSING_STATION") && a1.pending.some((p) => p.station === "CHEST_XRAY"), J(r.value).slice(0, 300));
check("…and nobody who is not checked in", !(r.value?.rows ?? []).some((x) => x.id === "emp_testA2"), J((r.value?.rows ?? []).map((x) => x.id)));
r = await call("hr-actions.getHrEmployees", [{ pendingAt: "not_checked_in" }], hrA, "/hr");
check("HR: 'not checked in yet' filter", (r.value?.rows ?? []).some((x) => x.id === "emp_testA2") && !(r.value?.rows ?? []).some((x) => x.id === "emp_testA1"), J((r.value?.rows ?? []).map((x) => x.id)));
r = await call("hr-actions.getHrEmployees", [{ agencyId: amar }], hrA, "/hr");
check("HR: agency filter (nobody in the new agency yet)", Array.isArray(r.value?.rows) && r.value.rows.length === 0, J(r.value).slice(0, 200));
r = await call("hr-actions.getHrProgress", [{}], hrA, "/hr");
const ag = (r.value?.agencies ?? [])[0];
check("HR: agency-wise counts (3 people, 1 checked in, still at desks)", ag && ag.total === 3 && ag.checkedIn === 1 && ag.deskPending === 1 && ag.notCheckedIn === 2, J(r.value?.agencies));
check("HR: pending per desk (Nurse: 1)", (r.value?.desks ?? []).some((d) => d.station === "NURSING_STATION" && d.pending === 1 && d.label), J(r.value?.desks));
r = await call("hr-actions.getHrProgress", [{ clientId: "cli_testA" }], hrB, "/hr");
check("HR of another company never sees these numbers", !(r.value?.agencies ?? []).some((x) => x.total === 3 && x.checkedIn === 1), J(r.value?.agencies));

// ---------------------------------------------------------------- 4. HR edits employee details
r = await call("hr-edit-actions.getHrEditForm", ["emp_testA2"], hrA, "/hr");
check("HR edit form: switch off → request mode", r.value?.success && r.value.direct === false && r.value.details.fullName === "Ramesh Patel", J(r.value).slice(0, 200));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { department: "TEST Stores", agencyId: amar }, note: "moved" }], hrA, "/hr");
check("Switch off: HR change becomes a request (nothing changed yet)", r.value?.success && r.value.requested === true, J(r.value));
let e2 = (await q(`select department, agency_id from employees where id='emp_testA2'`))[0];
check("…employee unchanged until approved", e2.department !== "TEST Stores" && e2.agency_id !== amar, J(e2));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { department: "Other" } }], hrA, "/hr");
check("Only one waiting request per employee", r.value?.success === false && /already waiting/i.test(r.value.error ?? ""), J(r.value));
r = await call("hr-edit-actions.listEmployeeDetailRequests", ["open"], coord, "/coordinator");
const reqRow = (r.value ?? [])[0];
check("Coordinator sees the request with old → new values (agency by name)", reqRow && reqRow.lines.some((l) => l.field === "Department" && l.to === "TEST Stores") && reqRow.lines.some((l) => l.field === "Agency" && l.to === "TEST Amar Engg. Co."), J(r.value).slice(0, 400));
r = await call("hr-edit-actions.listEmployeeDetailRequests", ["open"], hrB, "/hr");
check("HR of another company does not see it", Array.isArray(r.value) && r.value.length === 0, J(r.value).slice(0, 200));
r = await call("hr-edit-actions.decideEmployeeDetailRequest", [{ id: reqRow?.id, approve: true }], hrA, "/hr");
check("HR cannot approve its own request", r.value?.success !== true, J(r.value));
r = await call("hr-edit-actions.decideEmployeeDetailRequest", [{ id: reqRow?.id, approve: true }], coord, "/coordinator");
check("Coordinator approves", r.value?.success, J(r.value));
e2 = (await q(`select e.department, e.agency_id, ce.department ce_dept, ce.agency_id ce_agency, e.details_edited_by_name by from employees e join client_employees ce on ce.id=e.client_employee_id where e.id='emp_testA2'`))[0];
check("…visit AND employment updated (next camps too), editor recorded", e2.department === "TEST Stores" && e2.agency_id === amar && e2.ce_dept === "TEST Stores" && e2.ce_agency === amar && /HR request/.test(e2.by ?? ""), J(e2));
await q(`update clients set hr_can_edit_employees=true where id='cli_testA'`);
r = await call("hr-edit-actions.getHrEditForm", ["emp_testA2"], hrA, "/hr");
check("Switch on → direct mode", r.value?.direct === true, J(r.value).slice(0, 150));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { designation: "TEST Fitter", phone: "9876500099", dob: "1991-02-03" } }], hrA, "/hr");
check("Switch on: HR saves directly", r.value?.success && r.value.applied === true, J(r.value));
e2 = (await q(`select e.designation, e.phone, e.dob::text dob, p.phone p_phone, p.dob::text p_dob from employees e join persons p on p.id=e.person_id where e.id='emp_testA2'`))[0];
check("…visit and person updated", e2.designation === "TEST Fitter" && e2.phone === "9876500099" && e2.p_phone === "9876500099" && e2.p_dob === "1991-02-03", J(e2));
const aud = (await q(`select previous_state, new_state from audit_logs where action='HR_DETAILS_EDITED' and entity_id='emp_testA2' order by timestamp desc limit 1`))[0];
check("…logged with old and new value", aud && aud.new_state?.designation === "TEST Fitter" && "designation" in (aud.previous_state ?? {}), J(aud));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { dob: "2031-01-01" } }], hrA, "/hr");
check("Wrong date of birth refused", r.value?.success === false, J(r.value));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { fullName: "" } }], hrA, "/hr");
check("Empty name refused", r.value?.success === false, J(r.value));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { department: "Hack" } }], hrB, "/hr");
check("HR of another company cannot edit", r.value?.success === false, J(r.value));
r = await call("hr-edit-actions.hrSaveEmployeeDetails", [{ employeeId: "emp_testA2", details: { agencyId: "agn_testB" } }], hrA, "/hr");
check("Agency of another company refused", r.value?.success === false, J(r.value));
// tests: applied directly while the switch is on
r = await call("visit-test-actions.requestTestChange", [{ employeeId: "emp_testA2", serviceId: "srv_ecg", action: "REMOVE", note: "not needed" }], hrA, "/hr");
check("Switch on: HR test change is applied at once", r.value?.success && r.value.applied === true, J(r.value));
const ecg = (await q(`select assigned_service_ids a, planned_service_ids p from employees where id='emp_testA2'`))[0];
check("…ECG gone from the person's tests and the client's plan", !(ecg.a ?? []).includes("srv_ecg") && !(ecg.p ?? []).includes("srv_ecg"), J(ecg));
await q(`update clients set hr_can_edit_employees=false where id='cli_testA'`);
r = await call("visit-test-actions.requestTestChange", [{ employeeId: "emp_testA2", serviceId: "srv_ecg", action: "ADD" }], hrA, "/hr");
check("Switch off again: test change is only a request", r.value?.success && !r.value.applied, J(r.value));

// ---------------------------------------------------------------- 5. converter: make a test "selected only"
r = await call("converter-v2-actions.makeCampTestSelectedOnly", [{ campId: "cmp_testB", serviceId: "srv_xray" }], coord, "/camps/converter");
check("Converter permission needed (coordinator without it refused)", r.value?.success !== true, J(r.value));
r = await call("converter-v2-actions.makeCampTestSelectedOnly", [{ campId: "cmp_testB", serviceId: "srv_xray" }], sa, "/camps/converter");
const snapB = (await q(`select config_snapshot->'optionalServiceIds' o from camps where id='cmp_testB'`))[0].o ?? [];
const pkgB = (await q(`select optional_service_ids o from client_packages where id='pkg_testB'`))[0].o ?? [];
check("Super Admin: X-ray becomes 'selected only' in the camp and the contract", r.value?.success && snapB.includes("srv_xray") && pkgB.includes("srv_xray"), J({ v: r.value, snapB, pkgB }));
r = await call("converter-v2-actions.makeCampTestSelectedOnly", [{ campId: "cmp_testA", serviceId: "srv_xray" }], sa, "/camps/converter");
check("Refused once people are checked in at the camp", r.value?.success === false && /checked in/i.test(r.value.error ?? ""), J(r.value));

// ---------------------------------------------------------------- 6. desk upload no longer mandatory → apply to all
const deskCfg = (req) => JSON.stringify({ desks: [{ code: "DESK_TESTVISION", name: "TEST Vision Computerized", parent: null, timing: "DURING", allowReport: true, reportMode: "photo", reportRequired: req, fields: [], staffMode: "EXISTING", operatorRoles: ["DIAGNOSTIC_TECHNICIAN"], roleLabel: "", active: true, serviceCode: "SRV_DESK_TESTVISION" }] });
await q(`insert into system_settings (key, value) values ('desks.config.v1', $1::jsonb) on conflict (key) do update set value = excluded.value`, [deskCfg(true)]);
await q(`delete from diagnostic_records where station='DESK_TESTVISION'`);
for (const [id, emp, camp] of [["dr_tv1", "emp_testA1", "cmp_testA"], ["dr_tv2", "emp_testB1", "cmp_testB"]])
  await q(`insert into diagnostic_records (id, employee_id, camp_id, station, structured_data, report_status, entered_by) values ($1,$2,$3,'DESK_TESTVISION','{}'::jsonb,'REPORT_PENDING','TEST')`, [id, emp, camp]);
await q(`update camps set offline_link_id='col_test_fake' where id='cmp_testB'`); // camp B "on a camp laptop"
await new Promise((res) => setTimeout(res, 16000)); // settings cache
r = await call("desk-actions.countPendingDeskUploads", ["DESK_TESTVISION"], sa, "/admin/desks");
check("Desk: results waiting for an upload are counted (camp on a laptop left out)", r.value?.success && r.value.total === 1 && r.value.camps[0]?.campId === "cmp_testA", J(r.value));
r = await call("desk-actions.completePendingDeskUploads", ["DESK_TESTVISION"], sa, "/admin/desks");
check("…refused while the upload is still mandatory", r.value?.success === false && /mandatory/i.test(r.value.error ?? ""), J(r.value));
await q(`update system_settings set value=$1::jsonb where key='desks.config.v1'`, [deskCfg(false)]);
await new Promise((res) => setTimeout(res, 16000));
r = await call("desk-actions.completePendingDeskUploads", ["DESK_TESTVISION"], coord, "/admin/desks");
check("…only Super Admin / Admin may apply it", r.value?.success !== true, J(r.value));
r = await call("desk-actions.completePendingDeskUploads", ["DESK_TESTVISION"], sa, "/admin/desks");
const tv = Object.fromEntries((await q(`select id, report_status::text s from diagnostic_records where station='DESK_TESTVISION'`)).map((x) => [x.id, x.s]));
check("Upload optional → apply to all: waiting results become complete (laptop camp untouched)", r.value?.success && r.value.count === 1 && tv.dr_tv1 === "COMPLETE" && tv.dr_tv2 === "REPORT_PENDING", J({ v: r.value, tv }));
check("…recorded in the activity log", (await q(`select count(*)::int n from audit_logs where action='DESK_PENDING_UPLOADS_COMPLETED' and entity_id='DESK_TESTVISION'`))[0].n === 1);
await q(`update camps set offline_link_id=null where id='cmp_testB'`);
await q(`delete from diagnostic_records where station='DESK_TESTVISION'`);
await q(`delete from system_settings where key='desks.config.v1'`);

// tidy up shared settings (other suites run on fresh databases anyway)
await q(`update clients set slip_settings='{}'::jsonb, hide_client_name_on_reports=false, hr_can_edit_employees=false where id in ('cli_testA','cli_testB')`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
