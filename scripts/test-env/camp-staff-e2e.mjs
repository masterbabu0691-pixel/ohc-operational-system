// Camp-based staff access (0028) – end-to-end on the TEST database. Synthetic data only.
// Usage: TEST_ENV_FILE=.env.ci node camp-staff-e2e.mjs <root> <credsFile> [baseUrl]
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
const login = async (e) => call("auth-actions.loginUser", [e, creds[e].password], null, "/login");
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d && !ok ? "  — " + String(d).slice(0, 260) : ""}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const NURSE = "nurse@test.vyora.local", LAB = "lab@test.vyora.local", REC = "reception@test.vyora.local";

await q(`delete from camp_staff`); await q(`update users set access_until=null, extra_permissions='[]'::jsonb`);
await q(`update camps set completed_at=null where id in ('cmp_testA','cmp_testB')`);
await q(`delete from system_settings where key='camp_staff_access'`);
const sa = (await login("superadmin@test.vyora.local")).cookie, coord = (await login("coordinator@test.vyora.local")).cookie;

let r = await login(NURSE);
check("Switch OFF: nurse signs in and sees every camp (as before)", r.value?.success === true);
let n = r.cookie;
let camps = (await call("camp-actions.getCampsList", [], n, "/nurse")).value ?? [];
check("…both test camps listed", camps.some((c) => c.id === "cmp_testA") && camps.some((c) => c.id === "cmp_testB"), JSON.stringify(camps.map((c) => c.id)));

r = await call("camp-staff-actions.getCampStaff", ["cmp_testA"], sa, "/coordinator");
check("Super Admin sees how many camp staff have no camp before switching on", typeof r.value?.unassigned === "number" && r.value.unassigned > 0, JSON.stringify(r.value).slice(0, 200));
r = await call("camp-staff-actions.setCampStaffAccess", [true], coord, "/coordinator");
check("Only the Super Admin can switch it on", r.value?.success === false);
r = await call("camp-staff-actions.setCampStaffAccess", [true], sa, "/coordinator");
check("Super Admin switches camp-based staff access ON", r.value?.success, JSON.stringify(r.value));
await wait(16000);

r = await login(NURSE);
check("Nurse not assigned to any camp cannot sign in", r.value?.success === false && /not assigned/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
r = await call("camp-actions.getCampsList", [], n, "/nurse");
check("…and her open session is stopped too", !Array.isArray(r.value) || r.value.length === 0, JSON.stringify(r.value).slice(0, 120));
r = await login(LAB);
check("Lab (post-camp work) is not limited", r.value?.success === true);

r = await call("camp-staff-actions.assignStaffToCamp", [{ campId: "cmp_testA", userIds: ["usr_t_nurse", "usr_t_lab"] }], coord, "/coordinator");
check("Coordinator assigns the nurse to camp A (lab is not camp-day staff, ignored)", r.value?.success && r.value.count === 1, JSON.stringify(r.value));
await wait(16000);
r = await login(NURSE); n = r.cookie;
check("Assigned nurse signs in", r.value?.success === true, JSON.stringify(r.value));
camps = (await call("camp-actions.getCampsList", [], n, "/nurse")).value ?? [];
check("…and sees ONLY camp A", camps.length === 1 && camps[0].id === "cmp_testA", JSON.stringify(camps.map((c) => c.id)));
r = await call("clinical-actions.getStationEmployeesWithStatus", ["cmp_testB", "NURSING_STATION"], n, "/nurse");
check("…camp B's desk list is refused", !Array.isArray(r.value) || r.value.length === 0, JSON.stringify(r.value).slice(0, 120));
r = await call("clinical-actions.getStationEmployeesWithStatus", ["cmp_testA", "NURSING_STATION"], n, "/nurse");
check("…camp A's desk list works", Array.isArray(r.value), JSON.stringify(r.value).slice(0, 120));

r = await call("camp-staff-actions.endStaffDuty", [{ campId: "cmp_testA", userIds: ["usr_t_nurse"] }], coord, "/coordinator");
check("Coordinator ends the nurse's duty", r.value?.success && r.value.count === 1, JSON.stringify(r.value));
r = await call("camp-actions.getCampsList", [], n, "/nurse");
check("…she is signed out at once", !Array.isArray(r.value) || r.value.length === 0, JSON.stringify(r.value).slice(0, 120));
await wait(16000);
r = await login(NURSE);
check("…and cannot sign in: 'duty has ended – ask the Camp Coordinator'", r.value?.success === false && /duty has ended/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
r = await call("camp-staff-actions.allowStaffAgain", [{ campId: "cmp_testA", userId: "usr_t_nurse" }], coord, "/coordinator");
check("Coordinator allows her again", r.value?.success && r.value.until === null, JSON.stringify(r.value));
await wait(16000);
r = await login(NURSE);
check("…she signs in again", r.value?.success === true, JSON.stringify(r.value));

await q(`update camps set completed_at=now() where id='cmp_testA'`);
await wait(16000);
r = await login(NURSE);
check("Camp A completed and no other running camp → cannot sign in", r.value?.success === false && /duty has ended/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
r = await call("camp-staff-actions.allowStaffAgain", [{ campId: "cmp_testA", userId: "usr_t_nurse" }], coord, "/coordinator");
check("After completion, 'allow again' = until the end of today", r.value?.success && Boolean(r.value.until), JSON.stringify(r.value));
await wait(16000);
r = await login(NURSE);
check("…she signs in (allowed until tonight)", r.value?.success === true, JSON.stringify(r.value));
await q(`update camps set completed_at=null where id='cmp_testA'`);

const rec = (await login(REC)).cookie;
r = await call("camp-staff-actions.assignStaffToCamp", [{ campId: "cmp_testA", userIds: ["usr_t_recep"] }], coord, "/coordinator");
const recep = (await login(REC)).cookie;
r = await call("camp-staff-actions.getCampStaff", ["cmp_testA"], recep, "/reception");
check("Reception without the permission cannot manage camp staff", Boolean(r.value?.error) || r.value === undefined, String(JSON.stringify(r.value)).slice(0, 120));
void rec;

// doctors no longer change tests (owner 03-12-2026)
await call("camp-staff-actions.setCampStaffAccess", [false], sa, "/coordinator");
await wait(16000);
const fd = (await login("fielddoctor@test.vyora.local")).cookie;
const od = (await login("officedoctor@test.vyora.local")).cookie;
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: "emp_testA1", campId: "cmp_testA", serviceId: "srv_ecg", action: "ADD", reason: "doctor wants ECG" }], fd, "/doctor/field");
check("Field doctor cannot add a test", r.value?.success !== true, String(JSON.stringify(r.value)));
r = await call("visit-test-actions.changeVisitTest", [{ employeeId: "emp_testA1", campId: "cmp_testA", serviceId: "srv_ecg", action: "ADD", reason: "doctor wants ECG" }], od, "/doctor/office");
check("Office doctor cannot add a test", r.value?.success !== true, String(JSON.stringify(r.value)));

// clean up
await call("camp-staff-actions.setCampStaffAccess", [false], sa, "/coordinator");
await q(`delete from camp_staff`); await q(`update users set access_until=null`);

// ---- Exit desk duty (owner 05-12-2026): Reception gives the Exit desk to a nurse
{
  const recC = (await login("reception@test.vyora.local")).cookie, nurseC = (await login("nurse@test.vyora.local")).cookie;
  let x = await call("exit-actions.findVisitsForExit", ["cmp_testA", "Test Employee"], nurseC, "/exit");
  const recSees = await call("exit-actions.findVisitsForExit", ["cmp_testA", "Test Employee"], recC, "/exit");
  check("Exit duty: a nurse without it finds nobody at the Exit desk (Reception does)", Array.isArray(x.value) && x.value.length === 0 && (recSees.value ?? []).length > 0, JSON.stringify([x.value, (recSees.value ?? []).length]).slice(0, 120));
  x = await call("exit-actions.setExitDuty", [{ userId: "usr_t_nurse", on: true }], nurseC, "/exit");
  check("Exit duty: a nurse cannot give it to herself", x.value?.success !== true);
  x = await call("exit-actions.setExitDuty", [{ userId: "usr_t_nurse", on: true }], recC, "/exit");
  check("Exit duty: Reception gives it to the nurse", x.value?.success === true, JSON.stringify(x.value));
  const lst = await call("exit-actions.getExitDutyStaff", [], recC, "/exit");
  check("Exit duty: the list shows the nurse on duty", (lst.value?.staff ?? []).some((s) => s.id === "usr_t_nurse" && s.onDuty));
  x = await call("exit-actions.findVisitsForExit", ["cmp_testA", "Test Employee"], nurseC, "/exit");
  check("Exit duty: now the nurse can use the Exit desk", Array.isArray(x.value) && x.value.length > 0, JSON.stringify(x.value).slice(0, 120));
  x = await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_nurse", assignedStation: "", extraStations: ["SPIROMETRY_PFT", "EXIT_DESK"] }], sa, "/coordinator");
  const es = (await q(`select extra_stations e from users where id='usr_t_nurse'`))[0].e;
  check("Exit duty: changing her other desks keeps Exit duty", x.value?.success !== false && es.includes("EXIT_DESK") && es.includes("SPIROMETRY_PFT"), JSON.stringify([x.value, es]));
  x = await call("exit-actions.setExitDuty", [{ userId: "usr_t_nurse", on: false }], recC, "/exit");
  const es2 = (await q(`select extra_stations e from users where id='usr_t_nurse'`))[0].e;
  check("Exit duty: Reception takes it away (other desks stay)", x.value?.success === true && !es2.includes("EXIT_DESK") && es2.includes("SPIROMETRY_PFT"), JSON.stringify(es2));
  check("Exit duty: changes are logged", (await q(`select count(*)::int n from audit_logs where action in ('EXIT_DUTY_GIVEN','EXIT_DUTY_REMOVED') and entity_id='usr_t_nurse'`))[0].n === 2);
  await q(`update users set extra_stations='[]'::jsonb where id='usr_t_nurse'`);
}

// ---- Recycle Bin: a camp that had staff assigned is still erased after 30 days (bug found 05-12-2026)
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, deleted_at, deleted_prev_status, deleted_by_name)
  values ('cmp_rb_old','cli_testA','pkg_testA','RB old camp','X', current_date - 40, current_date - 40, 'DELETED', now() - interval '31 days', 'ACTIVE', 'test')`);
await q(`insert into camp_staff (id, camp_id, user_id, assigned_by_name) values ('cs_rb_1','cmp_rb_old','usr_t_nurse','test')`);
await call("admin-actions.getCampMonitorMetrics", [], sa, "/admin");
const rbLeft = (await q(`select count(*)::int n from camps where id='cmp_rb_old'`))[0].n;
check("Recycle Bin: a camp with staff assigned is erased after 30 days", rbLeft === 0, String(rbLeft));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
