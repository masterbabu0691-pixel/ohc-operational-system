import { sqlClient } from "./dbclient.mjs";
// End-to-end Phase 1 + 2 acceptance test against the running app (TEST database only).
// Calls real server actions over HTTP the same way the browser does.
import fs from "fs";
import { createRequire } from "module";
const [projectRoot, credsFile, baseUrl = "http://localhost:3100"] = process.argv.slice(2);
const require = createRequire(projectRoot + "/package.json");
const manifest = JSON.parse(fs.readFileSync(projectRoot + "/.next/server/server-reference-manifest.json", "utf8"));
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const { SignJWT } = require("jose");
const { neon } = require("@neondatabase/serverless");

// Direct read access to the TEST database for assertions (refuses the live host).
const readEnv = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const liveEnv = readEnv(projectRoot + "/.env.local");
const testEnv = readEnv(projectRoot + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const hostOf = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (hostOf(testEnv.DATABASE_URL) === hostOf(liveEnv.DIRECT_URL || liveEnv.DATABASE_URL)) {
  console.error("REFUSING: .env.branch points at the live database host.");
  process.exit(2);
}
const testSql = sqlClient(require, testEnv.DATABASE_URL);
// Retries a brief internet drop (DNS / connection reset) instead of crashing the whole run.
const dbq = async (text, params = []) => {
  for (let i = 0; ; i++) {
    try {
      return await testSql.query(text, params);
    } catch (err) {
      if (i >= 8 || !/fetch failed|ENOTFOUND|ECONNRESET/.test(String(err?.message ?? err) + String(err?.sourceError ?? ""))) throw err;
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
};

const actions = {};
for (const [id, v] of Object.entries(manifest.node)) {
  const w = Object.values(v.workers)[0];
  const pages = Object.keys(v.workers).map((k) => "/" + k.replace(/^app\//, "").replace(/\/?page$/, ""));
  actions[`${w.filename.split("/").pop().replace(".ts", "")}.${w.exportedName}`] = { id, pages };
}

let pass = 0, fail = 0;
const results = [];
function check(name, ok, detail = "") {
  if (ok) pass++;
  else fail++;
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
  // E2E_LIVE=1: print as it goes (a crash mid-run then still shows how far it got).
  if (process.env.E2E_LIVE) console.error(`[${pass + fail}] ${results[results.length - 1].slice(0, 160)}`);
}

async function postOnce(a, args, cookie, path) {
  const res = await fetch(baseUrl + path, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Next-Action": a.id,
      "Content-Type": "text/plain;charset=UTF-8",
      Accept: "text/x-component",
      Origin: baseUrl,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  // RSC flight: line "0:" holds {"a":"$@N"} pointing at the line carrying the action's return value.
  const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
  let value;
  let executed = false;
  try {
    const head = JSON.parse(lines.get("0") ?? "null");
    const ref = typeof head?.a === "string" ? head.a.replace("$@", "") : null;
    if (ref !== null && lines.has(ref)) {
      executed = true;
      const raw = lines.get(ref);
      value = raw === '"$undefined"' ? null : JSON.parse(raw);
    }
  } catch { /* not an action response */ }
  return { status: res.status, value, executed, setCookie: res.headers.get("set-cookie"), location: res.headers.get("location") };
}

// Uses an explicit path, otherwise the first page (that renders the action) which middleware lets this user open.
async function call(action, args, { cookie, path } = {}) {
  const a = actions[action];
  if (!a) throw new Error("unknown action " + action);
  if (path) return postOnce(a, args, cookie, path);
  let last;
  for (const p of a.pages) {
    last = await postOnce(a, args, cookie, p);
    if (!(last.status >= 300 && last.status < 400)) return last;
  }
  return { ...last, blockedByMiddleware: true };
}
/** An attack must reach the action AND be refused by it (proves server-side authorization, not just routing). */
const refused = (r) => r.executed && r.value && r.value.success === false && typeof r.value.error === "string";
const emptyOrNull = (r) => r.executed && (r.value === null || (Array.isArray(r.value) && r.value.length === 0));

async function login(email, password) {
  const r = await call("auth-actions.loginUser", [email, password], { path: "/login" });
  const cookie = r.setCookie?.match(/ohc_session=[^;]+/)?.[0] ?? null;
  return { ...r, cookie };
}
const pw = (email) => creds[email].password;
const S = {};
for (const email of Object.keys(creds)) {
  if (email.startsWith("noreg") || email.startsWith("auditor") || true) {
    const r = await login(email, pw(email));
    S[email.split("@")[0]] = r.cookie;
  }
}

// ---------------------------------------------------------------- AUTHENTICATION
{
  check("Every test account can sign in", Object.values(S).every(Boolean), Object.entries(S).filter(([, c]) => !c).map(([k]) => k).join(",") || "");
  const r = await call("auth-actions.getCurrentUserSummary", [], { cookie: S.nurse });
  check("Session resolves the correct user from the DB", r.value?.role === "NURSE", JSON.stringify(r.value));

  const unknown = await login("nobody@test.vyora.local", "whatever-123");
  const wrong = await login("reception@test.vyora.local", "wrong-password");
  // Owner 30-11-2026: a wrong password shows the attempts left (staff need it); unknown email stays plain.
  check("Unknown email: no login, plain message; wrong password: no login, attempts left shown",
    !unknown.cookie && !wrong.cookie && unknown.value?.error === "Wrong email or password." && /attempts? left/.test(wrong.value?.error || ""), `${unknown.value?.error} | ${wrong.value?.error}`);

  const page = await fetch(baseUrl + "/admin", { redirect: "manual" });
  check("Unauthenticated page request redirects to /login", page.status >= 300 && page.status < 400 && /\/login/.test(page.headers.get("location") || ""));

  // /login is the one page middleware never guards; the summary action is rendered there (root layout).
  const noAuth = await call("auth-actions.getCurrentUserSummary", [], { path: "/login" });
  check("Unauthenticated action call on the unguarded /login page returns nothing", emptyOrNull(noAuth), JSON.stringify(noAuth.value));

  // Forged token: right shape, wrong secret, claims SUPER_ADMIN
  const forged = await new SignJWT({ userId: "usr_t_super", role: "SUPER_ADMIN", tv: 0, name: "x", email: "x" })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode("attacker-secret-attacker-secret-1234"));
  const f = await fetch(baseUrl + "/admin", { redirect: "manual", headers: { Cookie: `ohc_session=${forged}` } });
  check("Forged token (wrong secret) is rejected", f.status >= 300 && /\/login/.test(f.headers.get("location") || ""));

  // Lockout applies to SUPER_ADMIN too
  const tries = [];
  for (let i = 0; i < 5; i++) tries.push(await login("admin@test.vyora.local", "wrong-" + i));
  // Owner 30-11-2026: staff see the tries left and the lock with its end time.
  check("Wrong password shows the attempts left (4 left after the 1st try)", /4 attempts left/.test(tries[0].value?.error || ""), tries[0].value?.error);
  check("…1 attempt left after the 4th", /1 attempt left/.test(tries[3].value?.error || ""), tries[3].value?.error);
  check("5th wrong try locks the account and says until when", tries[4].value?.locked === true && /locked .* Try again after/.test(tries[4].value?.error || ""), tries[4].value?.error);
  const locked = await login("admin@test.vyora.local", pw("admin@test.vyora.local"));
  check("Account locks after 5 failures (ADMIN role; previously admins were exempt)", !locked.cookie && locked.value?.success === false && locked.value?.locked === true, locked.value?.error);
  const otherOk = await login("auditor@test.vyora.local", pw("auditor@test.vyora.local"));
  check("One locked account does NOT block other staff on the same network", Boolean(otherOk.cookie), otherOk.value?.error);
  const noSuchUser = await login("nobody@test.vyora.local", "whatever-123");
  check("Unknown email: plain 'Wrong email or password.'", noSuchUser.value?.error === "Wrong email or password.", noSuchUser.value?.error);
  const unlock = await call("auth-actions.secureUnlockAccount", ["admin@test.vyora.local"], { cookie: S.superadmin });
  const after = await login("admin@test.vyora.local", pw("admin@test.vyora.local"));
  check("Super Admin can unlock; the correct password then works", unlock.value?.success === true && Boolean(after.cookie));
  S.admin = after.cookie;
  const adminUnlocksSuper = await call("auth-actions.secureUnlockAccount", ["superadmin@test.vyora.local"], { cookie: S.admin });
  check("ADMIN cannot unlock a SUPER_ADMIN account", adminUnlocksSuper.value?.success === false, adminUnlocksSuper.value?.error);
}

// ---------------------------------------------------------------- PRIVILEGE ESCALATION
{
  // AUDITOR is allowed onto /admin/* pages by middleware, so these reach the action itself.
  const esc = await call("admin-actions.createOrUpdateUser", [{ name: "Evil", email: "evil@test.vyora.local", password: "evil-password-123", role: "SUPER_ADMIN" }], { cookie: S.auditor, path: "/admin/users" });
  check("AUDITOR on the Staff page cannot create a SUPER_ADMIN (refused by the action)", refused(esc), esc.value?.error);
  const takeover = await call("admin-actions.createOrUpdateUser", [{ name: "x", email: "superadmin@test.vyora.local", password: "takeover-pass-123", role: "SUPER_ADMIN" }], { cookie: S.auditor, path: "/admin/users" });
  check("AUDITOR cannot overwrite the Super Admin password", refused(takeover), takeover.value?.error);
  const coordSign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT" }], { cookie: S.coordinator, path: "/doctor/office" });
  check("CAMP_COORDINATOR on the Office Doctor page cannot sign (refused by the action)", refused(coordSign), coordSign.value?.error);
  const nurseBlocked = await call("admin-actions.createOrUpdateUser", [{ name: "Evil", email: "evil@test.vyora.local", password: "evil-password-123", role: "SUPER_ADMIN" }], { cookie: S.nurse });
  check("NURSE cannot even reach the Staff page action", !nurseBlocked.executed);
  const adminMakesSuper = await call("admin-actions.createOrUpdateUser", [{ name: "x", email: "newsuper@test.vyora.local", password: "some-password-123", role: "SUPER_ADMIN" }], { cookie: S.admin });
  check("ADMIN cannot create a SUPER_ADMIN", adminMakesSuper.value?.success === false, adminMakesSuper.value?.error);
  const shortPw = await call("admin-actions.createOrUpdateUser", [{ name: "Short", email: "short@test.vyora.local", password: "abc123", role: "NURSE" }], { cookie: S.superadmin });
  check("Passwords shorter than 10 characters are rejected", shortPw.value?.success === false, shortPw.value?.error);
  const settings = await call("settings-actions.saveSiteSettings", [{ qrUrl: "https://hacked.example" }], { cookie: S.auditor, path: "/admin/settings" });
  check("AUDITOR cannot change system settings (refused by the action)", refused(settings), settings.value?.error);
  const users = await call("admin-actions.getAdminUsers", [], { cookie: S.auditor, path: "/admin/users" });
  check("AUDITOR cannot list staff accounts", emptyOrNull(users));
  const logs = await call("admin-actions.getFilteredAuditLogs", [{ filterType: "ALL" }], { cookie: S.auditor, path: "/admin/users" });
  check("AUDITOR can read audit logs (oversight role)", logs.executed && Array.isArray(logs.value) && logs.value.length > 0);
}

// ---------------------------------------------------------------- CLIENT ISOLATION
{
  const campsA = await call("camp-actions.getCampsList", [], { cookie: S["hr-a"] });
  const ids = (campsA.value || []).map((c) => c.id);
  check("Client HR A sees only Client A camps", ids.length === 1 && ids[0] === "cmp_testA", ids.join(","));
  const mrdB = await call("mrd-actions.getCampMrdRecords", ["cmp_testB"], { cookie: S["hr-a"] });
  check("Client HR A cannot open Client B medical records (previously possible)", mrdB.value === null || mrdB.value === "$undefined");
  const mrdA = await call("mrd-actions.getCampMrdRecords", ["cmp_testA"], { cookie: S["hr-a"] });
  check("Client HR A can open own client's records", mrdA.value?.camp?.campId === "cmp_testA");
  const hrClinical = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "120", bpDiastolic: "80", pulseBpm: "70", spo2: "98", visionDistRight: "", visionDistLeft: "", visionNearRight: "", visionNearLeft: "", colorVision: "" }], { cookie: S["hr-a"] });
  check("Client HR cannot write clinical data", !hrClinical.executed || refused(hrClinical));
  const mrdWriteB = await call("mrd-actions.updateMrdPhysicalLocation", [{ employeeId: "emp_testB1", campId: "cmp_testB", location: "Shelf X" }], { cookie: S["hr-a"], path: "/mrd" });
  check("Client HR A (on /mrd) cannot write to Client B's MRD (refused by the action)", refused(mrdWriteB), mrdWriteB.value?.error);
}

// ---------------------------------------------------------------- RECEPTION (no fabricated values, stable UHID)
let uhidA1;
{
  const r1 = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "", weightKg: "" }], { cookie: S.reception });
  check("Check-in without height/weight stores NO BMI (previously 22.0)", r1.value?.success === true && (r1.value?.bmi === null || r1.value?.bmi === "$undefined" || r1.value?.bmi === undefined), JSON.stringify(r1.value));
  uhidA1 = r1.value?.uhid;
  check("Permanent UHID issued in the new VYOHC format", /^VYOHC-\d{4}-\d{6}$/.test(uhidA1 || ""), uhidA1);
  // Routing (owner decision 25-11-2026): stations follow the desks actually used.
  const st1 = Object.fromEntries((await dbq("select station, arrival_status from station_checklist where employee_id='emp_testA1'")).map((r) => [r.station, r.arrival_status]));
  const expected = ["VITALS_ANTHROPOMETRY", "NURSING_STATION", "VISION_SCREENING", "PHLEBOTOMY", "PATHOLOGY_LAB", "CHEST_XRAY", "ECG", "FIELD_DOCTOR_EXAM", "OFFICE_DOCTOR_REVIEW"];
  check("Check-in creates the stations of the desks actually used (incl. Nurse, Phlebotomy, Field + Office Doctor)",
    expected.every((s) => s in st1) && !("DOCTOR_EXAMINATION" in st1), Object.keys(st1).join(","));
  check("Reception vitals stay PENDING when height/weight are missing", st1.VITALS_ANTHROPOMETRY === "PENDING");
  // Two receptionists, same person (owner 30-11-2026): the check-in form's save is refused, nothing overwritten.
  const dbl = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "180", weightKg: "90", expectNew: true }], { cookie: S.coordinator, path: "/reception" });
  const afterDbl = (await dbq("select uhid, height_cm h from employees where id='emp_testA1'"))[0];
  check("Second check-in of the same person is refused ('Already checked in by …'), nothing overwritten",
    refused(dbl) && /Already checked in by/.test(dbl.value?.error || "") && afterDbl?.uhid === uhidA1 && !afterDbl?.h, dbl.value?.error);
  const replay = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "", weightKg: "", expectNew: true }], { cookie: S.reception });
  check("The same desk's own check-in sent twice (offline replay) counts as done", replay.value?.success === true && replay.value?.uhid === uhidA1, JSON.stringify(replay.value));
  const recepEdit = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "", weightKg: "" }], { cookie: S.reception });
  check("RECEPTIONIST may correct a check-in within 15 minutes", recepEdit.value?.success === true, recepEdit.value?.error);
  await dbq("update employees set checked_in_at = now() - interval '20 minutes' where id='emp_testA1'");
  const recepLate = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "172", weightKg: "70" }], { cookie: S.reception });
  check("…but not after 15 minutes (needs Coordinator)", refused(recepLate) && /15 minutes/.test(recepLate.value?.error || ""), recepLate.value?.error);
  const r2 = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "172", weightKg: "70" }], { cookie: S.coordinator, path: "/reception" });
  check("Coordinator correction keeps the SAME UHID (previously regenerated)", r2.value?.uhid === uhidA1, `${uhidA1} -> ${r2.value?.uhid}`);
  // "Edit details" after check-in (owner 30-11-2026)
  const ed = (cookie, extra = {}) => call("reception-actions.editCheckedInDetails", [{ employeeId: "emp_testA1", campId: "cmp_testA", fullName: "Test Employee A1 Corrected", age: 35, gender: "MALE", phone: "9800000001", heightCm: "172", weightKg: "70", reason: "Name spelling", ...extra }], { cookie, path: "/reception" });
  const edLate = await ed(S.reception);
  check("Edit details: Reception refused after 15 minutes", refused(edLate) && /15 minutes/.test(edLate.value?.error || ""), edLate.value?.error);
  const edNoReason = await ed(S.coordinator, { reason: "" });
  check("Edit details: a reason is required", refused(edNoReason), edNoReason.value?.error);
  const edOk = await ed(S.coordinator);
  const a1 = (await dbq("select full_name, uhid, details_edited_by_name b from employees where id='emp_testA1'"))[0];
  check("Edit details: Coordinator corrects the name; UHID unchanged; 'edited by' recorded",
    edOk.value?.success === true && a1?.full_name === "Test Employee A1 Corrected" && a1?.uhid === uhidA1 && Boolean(a1?.b), JSON.stringify(edOk.value));
  const edAudit = (await dbq("select new_state n from audit_logs where entity_id='emp_testA1' and action='RECEPTION_DETAILS_EDITED' order by id desc limit 1"))[0]?.n;
  check("Edit details: change + reason kept in the audit log", JSON.stringify(edAudit || {}).includes("Name spelling"), JSON.stringify(edAudit));
  await dbq("update camps set completed_at = now() where id='cmp_testA'");
  const edDone = await ed(S.coordinator, { fullName: "Other Name" });
  const edSa = await ed(S.superadmin, { fullName: "Test Employee A1" });
  await dbq("update camps set completed_at = null where id='cmp_testA'");
  check("Edit details: Coordinator refused once the camp is completed; Super Admin still can", refused(edDone) && edSa.value?.success === true, `${edDone.value?.error} / ${JSON.stringify(edSa.value)}`);
  check("BMI is calculated when height and weight are entered", r2.value?.bmi === "23.7", r2.value?.bmi);
  const vit = (await dbq("select arrival_status s from station_checklist where employee_id='emp_testA1' and station='VITALS_ANTHROPOMETRY'"))[0]?.s;
  check("Reception vitals marked DONE once height and weight are recorded", vit === "COMPLETED", vit);
  const bad = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA2", campId: "cmp_testA", heightCm: "1720", weightKg: "70" }], { cookie: S.reception });
  check("Implausible height (1720 cm) is rejected, not stored", bad.value?.success === false, bad.value?.error);
  await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testA2", campId: "cmp_testA", heightCm: "165", weightKg: "60" }], { cookie: S.reception });
  await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testB1", campId: "cmp_testB", heightCm: "170", weightKg: "65" }], { cookie: S.reception });
  const cross = await call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testB2", campId: "cmp_testA", heightCm: "170", weightKg: "65" }], { cookie: S.reception });
  check("Employee from camp B cannot be checked in under camp A", cross.value?.success === false, cross.value?.error);
}

// ---------------------------------------------------------------- NURSE
{
  const notArrived = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "120", bpDiastolic: "80", pulseBpm: "72", spo2: "98", visionDistRight: "6/6", visionDistLeft: "6/9", visionNearRight: "", visionNearLeft: "", colorVision: "Normal" }], { cookie: S.nurse });
  check("Nurse vitals require 'Mark as Arrived' first", notArrived.value?.success === false);
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: "NURSING_STATION" }], { cookie: S.nurse });
  const badSpo2 = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "120", bpDiastolic: "80", pulseBpm: "72", spo2: "150", visionDistRight: "", visionDistLeft: "", visionNearRight: "", visionNearLeft: "", colorVision: "" }], { cookie: S.nurse });
  check("Impossible SpO2 (150) is rejected", badSpo2.value?.success === false, badSpo2.value?.error);
  const ok = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "120", bpDiastolic: "80", pulseBpm: "72", spo2: "98", visionDistRight: "6/6", visionDistLeft: "6/9", visionNearRight: "", visionNearLeft: "", colorVision: "Normal", nurseName: "SPOOFED NAME" }], { cookie: S.nurse });
  check("Nurse saves valid vitals", ok.value?.success === true, ok.value?.error);
  const relock = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "130", bpDiastolic: "85", pulseBpm: "72", spo2: "98", visionDistRight: "", visionDistLeft: "", visionNearRight: "", visionNearLeft: "", colorVision: "" }], { cookie: S.nurse });
  check("Saved nurse entry is locked against silent edits", relock.value?.success === false && relock.value?.isLocked === true);
  // Two nurse desks (owner decision 25-11-2026): vision is NOT saved by the vitals desk.
  const visAfterVitals = (await dbq("select nurse_vision_dist_right v, (select arrival_status from station_checklist where employee_id='emp_testA1' and station='VISION_SCREENING') s from employees where id='emp_testA1'"))[0];
  check("Vitals desk does not record vision (separate Vision desk)", visAfterVitals.v === null && visAfterVitals.s === "PENDING", JSON.stringify(visAfterVitals));
  const visNoArrive = await call("clinical-actions.submitVisionScreening", [{ employeeId: "emp_testA1", campId: "cmp_testA", visionDistRight: "6/6", visionDistLeft: "6/9", visionNearRight: "N6", visionNearLeft: "N8", colorVision: "Normal" }], { cookie: S.nurse, path: "/nurse" });
  check("Vision desk also requires 'Mark as Arrived' first", refused(visNoArrive));
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: "VISION_SCREENING" }], { cookie: S.nurse, path: "/nurse" });
  const visEmpty = await call("clinical-actions.submitVisionScreening", [{ employeeId: "emp_testA1", campId: "cmp_testA", visionDistRight: "", visionDistLeft: "", visionNearRight: "", visionNearLeft: "", colorVision: "" }], { cookie: S.nurse, path: "/nurse" });
  check("Vision desk refuses an all-empty save (nothing is assumed)", refused(visEmpty), visEmpty.value?.error);
  const visOk = await call("clinical-actions.submitVisionScreening", [{ employeeId: "emp_testA1", campId: "cmp_testA", visionDistRight: "6/6", visionDistLeft: "6/9", visionNearRight: "N6", visionNearLeft: "N8", colorVision: "Normal", templateFields: ["visionDistRight", "colorVision", "nurseBpSystolic"] }], { cookie: S.nurse, path: "/nurse" });
  const visTpl = (await dbq("select vision_template_fields t from employees where id='emp_testA1'"))[0]?.t;
  check("Vision: boxes left as template are recorded (unknown names dropped)", JSON.stringify(visTpl) === JSON.stringify(["visionDistRight", "colorVision"]), JSON.stringify(visTpl));
  const visRow = (await dbq("select e.nurse_vision_near_left n, c.arrival_status s, c.is_locked l from employees e join station_checklist c on c.employee_id=e.id and c.station='VISION_SCREENING' where e.id='emp_testA1'"))[0];
  check("Vision desk records distance, NEAR and colour vision and locks the entry", visOk.value?.success === true && visRow.n === "N8" && visRow.s === "COMPLETED" && visRow.l === true, visOk.value?.error || JSON.stringify(visRow));
  const phleboAsNurse = await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: "emp_testA1", campId: "cmp_testA", scannedBarcode: "KIT-1", bloodCollected: true, urineCollected: true }], { cookie: S.nurse });
  check("NURSE cannot record phlebotomy", !phleboAsNurse.executed || refused(phleboAsNurse));
  // FIELD_DOCTOR may open /doctor/field, where the shared station actions live; nursing writes must still be refused.
  const docAsNurse = await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "NURSING_STATION" }], { cookie: S.fielddoctor, path: "/doctor/field" });
  check("FIELD_DOCTOR cannot change nursing-station status via the shared arrival action", refused(docAsNurse), docAsNurse.value?.error);
  const phleboAsNurse2 = await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "NURSING_STATION" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("PHLEBOTOMIST cannot change nursing-station status via the shared arrival action", refused(phleboAsNurse2), phleboAsNurse2.value?.error);
  const queueRead = await call("clinical-actions.getStationEmployeesWithStatus", ["cmp_testA", "NURSING_STATION"], { cookie: S.phlebo, path: "/phlebotomy" });
  check("PHLEBOTOMIST cannot read the nursing queue via the shared queue action", emptyOrNull(queueRead));
}

// ---------------------------------------------------------------- PHLEBOTOMY barcode
{
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: "PHLEBOTOMY" }], { cookie: S.phlebo });
  const c1 = await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: "emp_testA1", campId: "cmp_testA", scannedBarcode: "900000001", bloodCollected: true, urineCollected: false }], { cookie: S.phlebo });
  check("Phlebotomist links a barcode (partial collection allowed)", c1.value?.success === true, c1.value?.error);
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testB1", campId: "cmp_testB", station: "PHLEBOTOMY" }], { cookie: S.phlebo });
  const dup = await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: "emp_testB1", campId: "cmp_testB", scannedBarcode: "900000001", bloodCollected: true, urineCollected: true }], { cookie: S.phlebo });
  check("Duplicate barcode across camps is blocked", dup.value?.success === false && dup.value?.isDuplicate === true);
  check("…without revealing the other client's employee name/UHID", !/Test Employee A1|UHID-/.test(dup.value?.error || ""), dup.value?.error);
  // Owner 09-12-2026: lock the kit first; wrong scans (UHID / employee code / wrong length) and the same kit main
  // number for another person in the camp are stopped before blood is drawn.
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA3", campId: "cmp_testA", station: "PHLEBOTOMY", want: "ARRIVED" }], { cookie: S.phlebo });
  const a3 = (await dbq("select uhid, emp_code from employees where id='emp_testA3'"))[0] ?? {};
  const badU = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: a3.uhid || "VYOHC-2026-000001" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: the UHID scanned by mistake is refused", badU.value?.success === false && badU.value?.badFormat === true, badU.value?.error);
  const badLen = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "397518941506" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: a 12-digit number is refused", badLen.value?.success === false && badLen.value?.badFormat === true, badLen.value?.error);
  const sameMain = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "900000001F" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: tube sticker of another person's kit (same 9 digits) is refused", sameMain.value?.success === false && sameMain.value?.isDuplicate === true, sameMain.value?.error);
  const lock = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "900000009" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: a real kit is locked and confirmed by the server", lock.value?.success === true && lock.value?.kit === "900000009", lock.value?.error);
  const lock2 = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "900000009" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: pressing Lock again is safe", lock2.value?.success === true && lock2.value?.already === true, lock2.value?.error);
  const other = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "900000008" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Kit lock: a locked person cannot get a second kit without unlock", other.value?.success === false, other.value?.error);
  const nurseLock = await call("clinical-actions.lockPhlebotomyKit", [{ employeeId: "emp_testA3", campId: "cmp_testA", scannedBarcode: "900000007" }], { cookie: S.nurse, path: "/phlebotomy" });
  check("Kit lock: a nurse cannot lock kits", nurseLock.value?.success !== true);
  await dbq("update employees set lab_kit_barcode = null, barcode_locked = false where id = 'emp_testA3'");
  await dbq("delete from station_checklist where employee_id = 'emp_testA3' and station = 'PHLEBOTOMY'");
}

// ---------------------------------------------------------------- FIELD DOCTOR (no default normal)
const allFindings = { entFinding: "NAD", oralFinding: "NAD", headNeckFinding: "NAD", cvsFinding: "S1 S2 heard", rsFinding: "Clear", abdomenFinding: "Soft", cnsFinding: "Intact", musculoskeletal: "Normal ROM", skinInspection: "No lesions", herniaHydrocele: "Absent", pastHistory: [{ item: "No significant history" }], presentComplaints: "No complaints", noComorbidities: true };
{
  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: "FIELD_DOCTOR_EXAM" }], { cookie: S.fielddoctor });
  const missing = await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA1", campId: "cmp_testA", rewriteVitals: false, ...allFindings, cvsFinding: "" }], { cookie: S.fielddoctor });
  check("Field exam with a missing finding is rejected (no default 'Normal')", missing.value?.success === false, missing.value?.error);
  // --- Phase 3: past history / complaints / co-morbidities are required, with medicine + duration
  const fx = (extra) => call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA1", campId: "cmp_testA", rewriteVitals: false, ...allFindings, ...extra }], { cookie: S.fielddoctor });
  const noPast = await fx({ pastHistory: [] });
  check("Field exam without past history is rejected", refused(noPast) && /past history/i.test(noPast.value.error), noPast.value?.error);
  const mixedPast = await fx({ pastHistory: [{ item: "No significant history" }, { item: "Surgery", note: "Appendix 2019" }] });
  check("'No significant history' cannot be combined with other items", refused(mixedPast), mixedPast.value?.error);
  const noNote = await fx({ pastHistory: [{ item: "Surgery" }] });
  check("A past history item needs a note", refused(noNote) && /note/i.test(noNote.value.error), noNote.value?.error);
  const noComplaints = await fx({ presentComplaints: "  " });
  check("Present complaints are required", refused(noComplaints), noComplaints.value?.error);
  const noCm = await fx({ noComorbidities: false, comorbidities: [] });
  check("Co-morbidities must be recorded (or 'No co-morbidities' ticked)", refused(noCm), noCm.value?.error);
  const noMed = await fx({ noComorbidities: false, comorbidities: [{ name: "Hypertension", medicine: "", durationValue: 2, durationUnit: "years" }] });
  check("Co-morbidity without medicine is rejected", refused(noMed) && /medicine/i.test(noMed.value.error), noMed.value?.error);
  const noDur = await fx({ noComorbidities: false, comorbidities: [{ name: "Hypertension", medicine: "Amlodipine 5mg", durationValue: 0, durationUnit: "years" }] });
  check("Co-morbidity without duration is rejected", refused(noDur), noDur.value?.error);
  const badUnit = await fx({ noComorbidities: false, comorbidities: [{ name: "Hypertension", medicine: "Amlodipine 5mg", durationValue: 2, durationUnit: "weeks" }] });
  check("Duration unit must be months or years", refused(badUnit), badUnit.value?.error);
  const otherUnnamed = await fx({ noComorbidities: false, comorbidities: [{ name: "Other", medicine: "X", durationValue: 2, durationUnit: "years" }] });
  check("'Other' co-morbidity must be named", refused(otherUnnamed), otherUnnamed.value?.error);
  const lists = await call("clinical-actions.getClinicalLists", [], { cookie: S.fielddoctor, path: "/doctor/field" });
  check("Field doctor gets the standard history / co-morbidity lists",
    Array.isArray(lists.value?.pastHistory) && lists.value.pastHistory.includes("No significant history") && lists.value?.comorbidities?.includes("Hypertension"),
    JSON.stringify(lists.value)?.slice(0, 200));
  const adminExam = await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA1", campId: "cmp_testA", rewriteVitals: false, ...allFindings }], { cookie: S.superadmin });
  check("SUPER_ADMIN cannot author a doctor's examination", adminExam.value?.success === false);
  const ok = await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA1", campId: "cmp_testA", rewriteVitals: true, doctorBpSystolic: "128", doctorBpDiastolic: "82", doctorPulseBpm: "74", doctorSpo2: "98", vitalsRewriteReason: "Re-measured after rest", ...allFindings, doctorName: "Dr. Spoofed", doctorId: "doc_spoof" }], { cookie: S.fielddoctor });
  check("Field doctor saves a complete exam", ok.value?.success === true, ok.value?.error);
}

// ---------------------------------------------------------------- OFFICE DOCTOR sign-off
{
  const noReg = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT" }], { cookie: S.noreg });
  check("Doctor without a registration number cannot sign", noReg.value?.success === false, noReg.value?.error);
  const adminSign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT" }], { cookie: S.superadmin });
  check("SUPER_ADMIN cannot sign a fitness certificate", adminSign.value?.success === false);
  // Saved signature (26-11-2026): signing needs the doctor's saved signature.
  const noSig = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "x" }], { cookie: S.officedoctor });
  check("Signing without a saved signature is refused", refused(noSig) && /signature/i.test(noSig.value.error), noSig.value?.error);
  const SIG_PNG = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 7)]).toString("base64");
  const badSig = await call("signature-actions.saveMySignature", [{ imageDataUrl: "data:text/html;base64,PHNjcmlwdD4=" }], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Only an image can be saved as a signature", refused(badSig), badSig.value?.error);
  const sigSave = await call("signature-actions.saveMySignature", [{ imageDataUrl: SIG_PNG }], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Office Doctor saves a signature once (sent for approval)", sigSave.value?.success === true && Boolean(sigSave.value?.fileId) && sigSave.value?.pending === true, sigSave.value?.error);
  const preApproval = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "x" }], { cookie: S.officedoctor });
  check("A signature waiting for approval cannot be used to sign", refused(preApproval) && /waiting for Super Admin approval/.test(preApproval.value.error), preApproval.value?.error);
  const selfApprove = await call("signature-actions.reviewSignature", [{ userId: "usr_t_office", approve: true }], { cookie: S.officedoctor, path: "/doctor/office" });
  check("A doctor cannot approve their own signature", !selfApprove.executed || refused(selfApprove), JSON.stringify(selfApprove.value)?.slice(0, 120));
  const pendList = await call("signature-actions.listPendingSignatures", [], { cookie: S.superadmin, path: "/admin/settings" });
  check("Super Admin sees the signature waiting for approval", (pendList.value || []).some((p) => p.pendingFileId === sigSave.value?.fileId));
  const approve = await call("signature-actions.reviewSignature", [{ userId: (pendList.value || []).find((p) => p.pendingFileId === sigSave.value?.fileId)?.userId, approve: true }], { cookie: S.superadmin, path: "/admin/settings" });
  check("Super Admin approves the signature", approve.value?.success === true, approve.value?.error);
  const sigOwn = await fetch(baseUrl + "/api/files/" + sigSave.value?.fileId, { headers: { Cookie: S.officedoctor } });
  const sigHr = await fetch(baseUrl + "/api/files/" + sigSave.value?.fileId, { headers: { Cookie: S["hr-a"] } });
  check("The doctor can open their signature; client HR cannot", sigOwn.status === 200 && sigHr.status === 403, `${sigOwn.status}/${sigHr.status}`);
  const unfitNoReason = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "UNFIT" }], { cookie: S.officedoctor });
  check("UNFIT without a reason is rejected", unfitNoReason.value?.success === false);
  const sign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "Fit for current duties", officeDoctorName: "Dr. S. Mukherjee, MBBS, AFIH", officeDoctorRegNo: "G-44210", officeDoctorId: "doc_office_01" }], { cookie: S.officedoctor });
  const sigUsed = (await dbq("select signature_file_id f from doctor_reviews where employee_id='emp_testA1'"))[0]?.f;
  check("The saved signature is recorded on the signed report", sigUsed === sigSave.value?.fileId, `${sigUsed}`);
  check("Office doctor signs; spoofed name/reg-no in the request are IGNORED",
    sign.value?.success === true && sign.value?.doctorName === "TEST Dr Office Doctor, MBBS, AFIH" && /TEST-OD-2002/.test(sign.value?.doctorRegNo || ""),
    `${sign.value?.doctorName} / ${sign.value?.doctorRegNo}`);
  // --- Phase 1.1: signed report is locked; only Super Admin can reopen
  const silent = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT_WITH_CONDITION", adviceSummary: "Use hearing protection" }], { cookie: S.officedoctor });
  check("Signed report cannot be silently re-signed", refused(silent) && /Super Admin must reopen/.test(silent.value.error), silent.value?.error);
  const reqReopen = await call("clinical-actions.requestCorrectionUnlock", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: "OFFICE_DOCTOR_REVIEW", reason: "Audiometry result reviewed late" }], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Doctor can request a reopen with a reason", reqReopen.value?.success === true, reqReopen.value?.error);
  const list = await call("clinical-actions.getCorrectionRequests", ["cmp_testA"], { cookie: S.superadmin, path: "/coordinator" });
  const reqRow = (list.value || []).find((r) => r.station === "OFFICE_DOCTOR_REVIEW" && r.status === "PENDING");
  const coordApprove = await call("clinical-actions.resolveCorrectionRequest", [{ requestId: reqRow?.id, action: "APPROVE" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Camp Coordinator cannot reopen a signed report", refused(coordApprove), coordApprove.value?.error);
  const adminApprove = await call("clinical-actions.resolveCorrectionRequest", [{ requestId: reqRow?.id, action: "APPROVE" }], { cookie: S.admin, path: "/coordinator" });
  check("ADMIN cannot approve unlocks at all", refused(adminApprove), adminApprove.value?.error);
  const superApprove = await call("clinical-actions.resolveCorrectionRequest", [{ requestId: reqRow?.id, action: "APPROVE", resolutionNote: "Approved" }], { cookie: S.superadmin, path: "/coordinator" });
  check("Super Admin reopens the signed report", superApprove.value?.success === true, superApprove.value?.error);
  const amend = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "FIT_WITH_CONDITION", adviceSummary: "Use hearing protection" }], { cookie: S.officedoctor });
  check("After reopen, the doctor can amend and re-sign", amend.value?.success === true, amend.value?.error);
  const again = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA1", campId: "cmp_testA", fitnessStatus: "UNFIT", adviceSummary: "x" }], { cookie: S.officedoctor });
  check("The amended report is locked again", refused(again));
  const noReason = await call("clinical-actions.coordinatorDirectTestOverride", [{ employeeId: "emp_testA1", campId: "cmp_testA", unlockStation: "NURSING_STATION" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Direct unlock without a reason is refused", refused(noReason), noReason.value?.error);
  const adminDirect = await call("clinical-actions.coordinatorDirectTestOverride", [{ employeeId: "emp_testA1", campId: "cmp_testA", unlockStation: "NURSING_STATION", reason: "typo" }], { cookie: S.admin, path: "/coordinator" });
  check("ADMIN cannot directly unlock saved data", refused(adminDirect), adminDirect.value?.error);
  const coordDirectSigned = await call("clinical-actions.coordinatorDirectTestOverride", [{ employeeId: "emp_testA1", campId: "cmp_testA", unlockStation: "OFFICE_DOCTOR_REVIEW", reason: "x" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Coordinator cannot directly reopen a signed report", refused(coordDirectSigned), coordDirectSigned.value?.error);
  const coordNurse = await call("clinical-actions.coordinatorDirectTestOverride", [{ employeeId: "emp_testA1", campId: "cmp_testA", unlockStation: "NURSING_STATION", reason: "BP typed wrongly" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Coordinator can unlock a nurse entry with a reason", coordNurse.value?.success === true, coordNurse.value?.error);
  const corrected = await call("clinical-actions.submitNurseVitals", [{ employeeId: "emp_testA1", campId: "cmp_testA", bpSystolic: "118", bpDiastolic: "78", pulseBpm: "72", spo2: "98", visionDistRight: "6/6", visionDistLeft: "6/9", visionNearRight: "", visionNearLeft: "", colorVision: "Normal" }], { cookie: S.nurse });
  check("Nurse corrects after unlock", corrected.value?.success === true, corrected.value?.error);
}

// ================================================================ PHASE 2
const ALL_PKG_SERVICES = ["srv_vitals", "srv_vision", "srv_cbc", "srv_xray", "srv_ecg", "srv_doctor_exam"];
const personOf = async (empId) => (await dbq("select person_id from employees where id=$1", [empId]))[0]?.person_id;

// --- P1: returning employee (one person per Emp Code per company)
{
  const c2 = await call("camp-actions.createCamp", [{ clientId: "cli_testA", packageId: "pkg_testA", name: "TEST Camp A 2027", location: "TEST", startDate: "2027-03-01", endDate: "2027-03-02" }], { cookie: S.coordinator, path: "/camps" });
  check("Coordinator creates a second camp for the same company", c2.value?.success === true, c2.value?.error);
  const campA2 = c2.value?.campId;
  const imp = await call("camp-actions.bulkUploadEmployees", [campA2, "ignored", [
    { empCode: "TA001", fullName: "Test Employee A1" },
    { empCode: "TA003", fullName: "Somebody Else Entirely" },
    { empCode: "TA009", fullName: "New Joiner" },
  ]], { cookie: S.reception, path: "/camps" });
  check("Import links the returning employee instead of skipping (previously silently skipped)", imp.value?.returning === 1 && imp.value?.count === 2, JSON.stringify({ returning: imp.value?.returning, count: imp.value?.count }));
  check("A different person reusing an existing Emp Code is rejected", (imp.value?.rowErrors || []).some((e) => /TA003/.test(e) && /already belongs/.test(e)));
  const revisit = (await dbq("select id, person_id from employees where camp_id=$1 and emp_code='TA001'", [campA2]))[0];
  check("Returning employee's new visit belongs to the SAME person", revisit?.person_id === (await personOf("emp_testA1")));
  const ci = await call("clinical-actions.receptionCheckIn", [{ employeeId: revisit?.id, campId: campA2, heightCm: "171", weightKg: "69" }], { cookie: S.reception });
  check("Returning employee keeps the SAME UHID at the new camp", ci.value?.uhid === uhidA1, `${ci.value?.uhid} vs ${uhidA1}`);
  const histOld = await call("person-actions.getPersonHistory", [revisit?.id], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Doctor sees the earlier camp in Previous visits; old results untouched", Array.isArray(histOld.value) && histOld.value.some((v) => v.visitId === "emp_testA1" && v.fitnessStatus === "FIT_WITH_CONDITION"));
}

// --- P2: same person at another company (suggest → staff confirm)
{
  const m = await call("person-actions.getPossibleMatches", ["emp_testB2"], { cookie: S.reception, path: "/reception" });
  const hit = (m.value || []).find((x) => x.personId === "psn_emp_testA2");
  check("Reception sees 'possible same person' from another company", Boolean(hit) && hit.reasons.includes("Same mobile number"), JSON.stringify(hit?.reasons));
  check("…with the phone number masked", hit?.phoneMasked === "******0001");
  const hrTry = await call("person-actions.getPossibleMatches", ["emp_testB2"], { cookie: S["hr-b"] });
  check("Client HR cannot see cross-company suggestions", !hrTry.executed || emptyOrNull(hrTry));
  const link = await call("person-actions.confirmSamePerson", [{ employeeId: "emp_testB2", targetPersonId: "psn_emp_testA2" }], { cookie: S.reception, path: "/reception" });
  check("Reception confirms the link", link.value?.success === true, link.value?.error);
  check("Visit now belongs to the existing person; the duplicate is marked merged (not deleted)",
    (await personOf("emp_testB2")) === "psn_emp_testA2" &&
    (await dbq("select merged_into_person_id m from persons where id='psn_emp_testB2'"))[0]?.m === "psn_emp_testA2");
  // Race: two desks press Save for the same person at the same moment -> exactly one check-in.
  const [raceA, raceB] = await Promise.all([
    call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testB2", campId: "cmp_testB", heightCm: "", weightKg: "", expectNew: true }], { cookie: S.reception }),
    call("clinical-actions.receptionCheckIn", [{ employeeId: "emp_testB2", campId: "cmp_testB", heightCm: "170", weightKg: "70", expectNew: true }], { cookie: S.superadmin, path: "/reception" }),
  ]);
  const raceWins = [raceA, raceB].filter((r) => r.value?.success === true);
  check("Two desks checking in the same person at once: exactly one goes through", raceWins.length === 1, `${JSON.stringify(raceA.value)} | ${JSON.stringify(raceB.value)}`);
  const ciB2 = raceWins[0] ?? raceA;
  const uhidA2 = (await dbq("select uhid from persons where id='psn_emp_testA2'"))[0]?.uhid;
  check("Linked person keeps ONE UHID across both companies", ciB2.value?.uhid === uhidA2 && /^VYOHC-/.test(uhidA2 || ""), `${ciB2.value?.uhid} / ${uhidA2}`);
  const hist = await call("person-actions.getPersonHistory", ["emp_testB2"], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Vyora doctor sees the Company A visit in Previous visits", Array.isArray(hist.value) && hist.value.some((v) => v.clientName === "TEST Client A Pvt Ltd"));
  const hrHist = await call("person-actions.getPersonHistory", ["emp_testB2"], { cookie: S["hr-b"] });
  check("Company B's HR can NOT see the Company A visit", !hrHist.executed || emptyOrNull(hrHist));
  const mrdB = await call("mrd-actions.getCampMrdRecords", ["cmp_testB"], { cookie: S["hr-b"], path: "/mrd" });
  check("Company B's HR records show only Company B's visit", JSON.stringify(mrdB.value || {}).includes("cmp_testB") && !JSON.stringify(mrdB.value || {}).includes("cmp_testA"));
}

// --- P3: camp package snapshot
{
  const upd = await call("client-actions.updateClientWithPackage", [{
    id: "cli_testA", name: "TEST Client A Pvt Ltd", code: "TEST-A", agenciesList: ["Direct Payroll"],
    packageId: "pkg_testA", packageName: "TEST Package A", selectedServiceIds: ALL_PKG_SERVICES.filter((s) => s !== "srv_ecg"),
  }], { cookie: S.superadmin, path: "/clients" });
  check("Super Admin removes ECG from Client A's package", upd.value?.success === true, upd.value?.error);
  const pk = await call("reception-actions.getCampPackageAndAgencies", ["cmp_testA"], { cookie: S.reception, path: "/reception" });
  check("Existing camp still has ECG (package edit does not change past camps)", (pk.value?.packageServiceIds || []).includes("srv_ecg"));
  const c3 = await call("camp-actions.createCamp", [{ clientId: "cli_testA", packageId: "pkg_testA", name: "TEST Camp A New", location: "TEST", startDate: "2027-06-01", endDate: "2027-06-01" }], { cookie: S.coordinator, path: "/camps" });
  const snap = (await dbq("select config_snapshot->'serviceIds' s from camps where id=$1", [c3.value?.campId]))[0]?.s || [];
  check("A NEW camp gets the edited package (no ECG)", Array.isArray(snap) && !snap.includes("srv_ecg") && snap.includes("srv_xray"));
}

// --- P4: exit desk + live escaped board
{
  const f = await call("exit-actions.findVisitsForExit", ["cmp_testA", uhidA1], { cookie: S.reception, path: "/exit" });
  const v = (f.value || [])[0];
  check("Exit desk finds the employee by UHID with pending stations", v?.id === "emp_testA1" && v.pending.length > 0, JSON.stringify(v?.pending));
  check("Post-camp work (lab results, office doctor sign-off) never counts as pending at exit", v && !v.pending.includes("PATHOLOGY_LAB") && !v.pending.includes("OFFICE_DOCTOR_REVIEW"), JSON.stringify(v?.pending));
  const noReason = await call("exit-actions.confirmExit", [{ employeeId: "emp_testA1", campId: "cmp_testA" }], { cookie: S.reception, path: "/exit" });
  check("Leaving with pending stations needs a reason", refused(noReason), noReason.value?.error);
  const esc = await call("exit-actions.confirmExit", [{ employeeId: "emp_testA1", campId: "cmp_testA", reason: "Left for shift" }], { cookie: S.reception, path: "/exit" });
  check("Recorded as ESCAPED with the missed stations", esc.value?.exitStatus === "ESCAPED" && esc.value?.missedStations.length === v?.pending.length, JSON.stringify(esc.value?.missedStations));
  const twice = await call("exit-actions.confirmExit", [{ employeeId: "emp_testA1", campId: "cmp_testA", reason: "x" }], { cookie: S.reception, path: "/exit" });
  check("Cannot check out twice", refused(twice));
  const board = await call("exit-actions.getLiveStationBoard", ["cmp_testA"], { cookie: S.coordinator, path: "/coordinator" });
  const b = board.value;
  const missed = esc.value?.missedStations?.[0];
  const row = (b?.stations || []).find((s) => s.station === missed);
  check("Coordinator board counts the ESCAPED employee", b?.summary?.escaped >= 1 && b?.escapedVisits?.some((x) => x.id === "emp_testA1"));
  check("…and names them under each missed station", Boolean(row) && row.escaped.some((p) => p.id === "emp_testA1"), missed);
  const hrBoard = await call("exit-actions.getLiveStationBoard", ["cmp_testA"], { cookie: S["hr-a"] });
  check("Client HR cannot open the live board", !hrBoard.executed || emptyOrNull(hrBoard));
  const recReopen = await call("exit-actions.reopenVisitAfterExit", [{ employeeId: "emp_testA1", campId: "cmp_testA", reason: "came back" }], { cookie: S.reception, path: "/exit" });
  check("Reception cannot undo a check-out", refused(recReopen));
  const coReopen = await call("exit-actions.reopenVisitAfterExit", [{ employeeId: "emp_testA1", campId: "cmp_testA", reason: "came back for X-ray" }], { cookie: S.coordinator, path: "/exit" });
  check("Coordinator re-opens the visit when the person comes back", coReopen.value?.success === true && (await dbq("select exit_status s from employees where id='emp_testA1'"))[0]?.s === null);
  const w = await call("reception-actions.registerWalkInEmployeeAndCheckIn", [{ campId: "cmp_testA", fullName: "Walk In Person", heightCm: "", weightKg: "", assignedServiceIds: [] }], { cookie: S.reception, path: "/reception" });
  check("Walk-in gets a person record and a VYOHC UHID", w.value?.success === true && /^VYOHC-/.test(w.value?.uhid || "") && Boolean(await personOf(w.value?.employeeId)), w.value?.error);
  const clean = await call("exit-actions.confirmExit", [{ employeeId: w.value?.employeeId, campId: "cmp_testA" }], { cookie: S.reception, path: "/exit" });
  check("Nothing pending → normal check-out (EXITED)", clean.value?.exitStatus === "EXITED");
}

// --- P5: doctor-desk arrival rights, duplicate protection, concurrent handovers
{
  const coArr = await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "FIELD_DOCTOR_EXAM" }], { cookie: S.coordinator, path: "/doctor/field" });
  check("Coordinator CAN mark arrival on the field doctor desk (owner decision)", coArr.value?.success === true, coArr.value?.error);
  const coExam = await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA2", campId: "cmp_testA", rewriteVitals: false, ...allFindings }], { cookie: S.coordinator, path: "/doctor/field" });
  check("…but cannot write the doctor's findings", refused(coExam));
  const adminArr = await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "FIELD_DOCTOR_EXAM" }], { cookie: S.admin, path: "/doctor/field" });
  check("Admin cannot mark arrival on doctor desks", refused(adminArr));
  // --- Phase 3: a co-morbidity is saved with medicine + duration and flagged
  const withCm = await call("clinical-actions.submitFieldDoctorExam", [{ employeeId: "emp_testA2", campId: "cmp_testA", rewriteVitals: false, ...allFindings, pastHistory: [{ item: "Surgery", note: "Appendix 2019" }], noComorbidities: false, comorbidities: [{ name: "Hypertension", medicine: "Amlodipine 5mg", durationValue: 3, durationUnit: "years" }], templateFields: ["entFinding", "oralFinding", "doctorName"] }], { cookie: S.fielddoctor, path: "/doctor/field" });
  check("Field doctor saves co-morbidity with medicine + duration", withCm.value?.success === true, withCm.value?.error);
  const cmRow = (await dbq("select has_comorbidities h, comorbidities c, past_history p from field_doctor_exams where employee_id='emp_testA2'"))[0];
  check("…stored and flagged (Hypertension, Amlodipine, 3 years; past history note kept)",
    cmRow?.h === true && cmRow?.c?.[0]?.name === "Hypertension" && cmRow?.c?.[0]?.durationValue === 3 && cmRow?.c?.[0]?.durationUnit === "years" && cmRow?.p?.[0]?.note === "Appendix 2019",
    JSON.stringify(cmRow));
  const a1Row = (await dbq("select has_comorbidities h from field_doctor_exams where employee_id='emp_testA1'"))[0];
  check("'No co-morbidities' is stored as not flagged", a1Row?.h === false, JSON.stringify(a1Row));
  const fTpl = (await dbq("select template_fields t from field_doctor_exams where employee_id='emp_testA2'"))[0]?.t;
  check("Field exam: findings left as template are recorded", JSON.stringify(fTpl) === JSON.stringify(["entFinding", "oralFinding"]), JSON.stringify(fTpl));
  const dups = await dbq("select count(*)::int n from (select 1 from station_checklist group by employee_id, camp_id, station having count(*) > 1) x");
  check("No duplicate station rows exist", dups[0].n === 0);
  let blocked = false;
  try {
    await dbq("insert into station_checklist (id, employee_id, camp_id, station) select 'chk_dup_test', employee_id, camp_id, station from station_checklist limit 1");
  } catch { blocked = true; }
  check("Database itself blocks a duplicate station row", blocked);
  const [h1, h2] = await Promise.all([
    call("clinical-actions.submitPhlebotomyHandover", [{ campId: "cmp_testA", phleboName: "P", riderName: "R1", phleboAcknowledged: true, riderAcknowledged: true, verifiedEmployeeIds: ["emp_testA1"] }], { cookie: S.phlebo, path: "/phlebotomy" }),
    call("clinical-actions.submitPhlebotomyHandover", [{ campId: "cmp_testA", phleboName: "P", riderName: "R2", phleboAcknowledged: true, riderAcknowledged: true, verifiedEmployeeIds: ["emp_testA2"] }], { cookie: S.phlebo, path: "/phlebotomy" }),
  ]);
  check("Two desks handing over at the same moment get DIFFERENT batch numbers",
    h1.value?.success && h2.value?.success && h1.value.batchNumber !== h2.value.batchNumber,
    `${h1.value?.batchNumber ?? h1.value?.error} / ${h2.value?.batchNumber ?? h2.value?.error}`);
  // Per-batch handover Excel (owner 30-11-2026): only that batch's people, batch no. on the sheet.
  const bs = await call("handover-actions.getHandoverBatchSheet", ["cmp_testA", h1.value?.batchNumber], { cookie: S.phlebo, path: "/phlebotomy" });
  const names = (bs.value?.sheet?.rows || []).map((r) => r[4]);
  check("Batch Excel lists ONLY the people of that batch, with the batch number",
    bs.value?.success === true && names.length === 1 && bs.value.sheet.info.some(([k, v]) => k === "Batch No." && v === `#${h1.value?.batchNumber}`) && /Batch_/.test(bs.value.sheet.fileName),
    JSON.stringify(bs.value).slice(0, 300));
  const bl = await call("handover-actions.getHandoverBatches", ["cmp_testA"], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Batches list shows every batch of the camp", (bl.value?.batches || []).length >= 2, JSON.stringify(bl.value).slice(0, 200));
  const hrBatch = await call("handover-actions.getHandoverBatchSheet", ["cmp_testA", h1.value?.batchNumber], { cookie: S["hr-b"], path: "/phlebotomy" });
  check("Batch Excel is refused to another company's HR", hrBatch.value?.success !== true);
}

// ================================================================ PHASE 3A — files + attach report later
{
  const upload = async (cookie, fields, bytes, name) => {
    const form = new FormData();
    form.append("file", new Blob([bytes]), name);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const r = await fetch(baseUrl + "/api/files", { method: "POST", body: form, headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: baseUrl } });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  const EXE = Buffer.concat([Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.alloc(64)]);
  const xray = { kind: "DIAGNOSTIC_REPORT", station: "CHEST_XRAY", campId: "cmp_testA", employeeId: "emp_testA2" };

  // --- Lab report PDFs: kept as the patient's own lab report; can never go to another patient
  {
    const worker = await fetch(baseUrl + "/vendor/pdf.worker.min.mjs");
    check("PDF reader helper is served by the app itself (works without internet)", worker.status === 200 && /javascript/.test(worker.headers.get("content-type") || ""), `${worker.status} ${worker.headers.get("content-type")}`);
    const lab = (emp) => ({ kind: "LAB_REPORT", station: "PATHOLOGY_LAB", campId: "cmp_testA", employeeId: emp });
    const arr = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA2", "cmp_testA", "PATHOLOGY_LAB"], { cookie: S.lab, path: "/lab" });
    check("Lab marks patient arrived", arr.value?.success === true, arr.value?.error);
    const pdfA1 = await upload(S.lab, lab("emp_testA1"), PDF, "lab-A1.pdf");
    const pdfA2 = await upload(S.lab, lab("emp_testA2"), PDF, "lab-A2.pdf");
    check("Lab uploads each patient's report PDF", pdfA1.status === 200 && pdfA2.status === 200, `${pdfA1.status}/${pdfA2.status}`);
    const labSave = (fileIds, extra = {}) => call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: "emp_testA2", campId: "cmp_testA", labValues: { hb: "14.2" }, findingsSummary: "", isAbnormal: false, extractedViaOcr: true, fileIds, ...extra }], { cookie: S.lab, path: "/lab" });
    const wrong = await labSave([pdfA1.body.file?.id]);
    check("Another patient's lab PDF cannot be saved into this patient's record", refused(wrong), wrong.value?.error);

    // --- Phase 3B: standard library, package-only parameters, extras, abnormal flags
    const cbc = (await dbq("select schema_definition s from services where code='SRV_CBC'"))[0]?.s?.fields;
    check("0008 corrected the CBC to the short CBC (Hb, RBC, WBC, Platelets)", JSON.stringify(cbc) === JSON.stringify(["hb", "rbcCount", "wbc", "platelets"]), JSON.stringify(cbc));
    const snapCbc = (await dbq("select s->'schemaDefinition'->'fields' f from camps c, jsonb_array_elements(c.config_snapshot->'services') s where c.id='cmp_testA' and s->>'code'='SRV_CBC'"))[0]?.f;
    check("…also inside the camp's frozen package copy", JSON.stringify(snapCbc) === JSON.stringify(cbc), JSON.stringify(snapCbc));
    const libRows = (await dbq("select count(*)::int n, count(*) filter (where reviewed_by_name is null)::int unchecked from lab_parameter_aliases"))[0];
    check("Standard lab library loaded (all ranges marked 'not checked by doctor')", libRows.n >= 30 && libRows.unchecked === libRows.n, JSON.stringify(libRows));
    const q = await call("diagnostic-actions.getLabQueue", ["cmp_testA"], { cookie: S.lab, path: "/lab" });
    const qa2 = (q.value || []).find((e) => e.employeeId === "emp_testA2");
    const keys = (qa2?.labTests || []).flatMap((t) => t.keys);
    check("Lab screen shows ONLY the package's parameters (no Widal fallback)", keys.join(",") === "hb,rbcCount,wbc,platelets", keys.join(","));
    const widalNotInPkg = await labSave([pdfA2.body.file?.id], { labValues: { hb: "14.2", widal: "Negative" } });
    check("A value for a test not in the package is refused", refused(widalNotInPkg) && /not in this patient's package/.test(widalNotInPkg.value.error), widalNotInPkg.value?.error);
    const cat = await call("diagnostic-actions.getLabTestCatalogue", [], { cookie: S.lab, path: "/lab" });
    const widalTest = (cat.value || []).find((t) => t.code === "SRV_WIDAL");
    check("Standard lab tests are in the catalogue (e.g. Widal, Lipid Profile)", Boolean(widalTest) && (cat.value || []).some((t) => t.code === "SRV_LIPID" && t.keys.includes("hdl")));
    const ok = await labSave([pdfA2.body.file?.id], { labValues: { hb: "11.0", wbc: "7.5", widal: "1:160" }, extraServiceIds: [widalTest?.id] });
    check("Lab values saved with this patient's own PDF (+ Widal added as Extra)", ok.value?.success === true, ok.value?.error);
    const saved = (await dbq("select abnormal_keys a, extra_service_ids x, is_abnormal ab from diagnostic_records where employee_id='emp_testA2' and station='PATHOLOGY_LAB' order by created_at desc limit 1"))[0];
    check("Abnormal values flagged by range (Hb 11 low, Widal 1:160), normal WBC '7.5' (thousands) not flagged",
      JSON.stringify((saved?.a || []).sort()) === JSON.stringify(["hb", "widal"]) && saved?.ab === true, JSON.stringify(saved?.a));
    check("…the Extra test is recorded as not in package", JSON.stringify(saved?.x) === JSON.stringify([widalTest?.id]));
    await dbq("update employees set assigned_service_ids = '[\"srv_vitals\"]'::jsonb where id = 'emp_testA3'");
    const noPkg = await call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: "emp_testA3", campId: "cmp_testA", labValues: { hb: "14" }, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], { cookie: S.lab, path: "/lab" });
    check("Patient with no lab test in the package: values refused unless a test is added as Extra", refused(noPkg), noPkg.value?.error);
    await dbq("update employees set assigned_service_ids = '[]'::jsonb where id = 'emp_testA3'");
    const direct = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "PATHOLOGY_LAB", serviceCode: "SRV_PATHOLOGY_LAB", structuredData: { widal: "x" }, findingsSummary: "x" }], { cookie: S.superadmin, path: "/diagnostics" });
    check("Lab values cannot bypass the lab rules through the general diagnostic save", refused(direct), JSON.stringify(direct).slice(0, 300));

    // Range editing: a changed range is 'not checked' until a doctor's name is given
    const edit = (extra) => call("diagnostic-actions.saveLabParameterAlias", [{ canonicalKey: "esr", displayLabel: "ESR", unit: "mm/hr", normalMin: "0", normalMax: "15", normalMinFemale: "0", normalMaxFemale: "20", aliases: ["ESR"], ...extra }], { cookie: S.superadmin, path: "/admin/services" });
    await edit({ checkedByDoctor: "TEST Dr Checker" });
    const r1 = (await dbq("select reviewed_by_name n from lab_parameter_aliases where canonical_key='esr'"))[0]?.n;
    await edit({ normalMax: "12" });
    const r2 = (await dbq("select reviewed_by_name n from lab_parameter_aliases where canonical_key='esr'"))[0]?.n;
    check("Doctor's range check is recorded, and cleared when the range is changed later", r1 === "TEST Dr Checker" && r2 === null, `${r1} / ${r2}`);
    const labEdit = await call("diagnostic-actions.saveLabParameterAlias", [{ canonicalKey: "esr", displayLabel: "ESR", normalMax: "99", aliases: ["ESR"] }], { cookie: S.lab, path: "/lab" });
    check("Lab technician cannot change reference ranges (page and action both blocked)", !labEdit.executed || refused(labEdit), JSON.stringify(labEdit).slice(0, 200));
    const linked = (await dbq("select f.entity_id, d.employee_id, d.extracted_via_ocr from files f join diagnostic_records d on d.id = f.entity_id where f.id = $1", [pdfA2.body.file?.id]))[0];
    check("…PDF is linked to this patient's lab result", linked?.employee_id === "emp_testA2" && linked?.extracted_via_ocr === true, JSON.stringify(linked));
    const a1Free = (await dbq("select entity_id from files where id = $1", [pdfA1.body.file?.id]))[0];
    check("…the other patient's PDF stays unattached", a1Free && a1Free.entity_id === null);
    const dzLab = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA2", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
    const labRec = (dzLab.value?.diagnostics || []).find((d) => d.station === "PATHOLOGY_LAB");
    check("Office Doctor sees the lab PDF as a link", labRec?.files?.length === 1 && labRec.files[0].id === pdfA2.body.file?.id);
    check("Office Doctor sees the Extra test named", (dzLab.value?.labExtraTests || []).includes("Widal Test"), JSON.stringify(dzLab.value?.labExtraTests));
  }

  // Technician sees ONLY their own desk(s) (owner 30-11-2026) — enforced on reads, not just saves.
  await dbq("update users set assigned_station='ECG', extra_stations='[]' where id='usr_t_diag'");
  const xq = await call("diagnostic-actions.getStationQueue", ["cmp_testA", "CHEST_XRAY"], { cookie: S.diag, path: "/diagnostics" });
  check("ECG technician gets NO X-ray patient list", Array.isArray(xq.value) && xq.value.length === 0);
  const pq = await call("diagnostic-actions.getStationQueue", ["cmp_testA", "ECG"], { cookie: S.diag, path: "/diagnostics" });
  check("ECG technician still gets the ECG list", Array.isArray(pq.value) && pq.value.length > 0, JSON.stringify(pq.value).slice(0, 120));
  const recepAssign = await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_diag", assignedStation: "CHEST_XRAY", extraStations: ["ECG"] }], { cookie: S.reception });
  check("Reception cannot change a technician's desks", refused(recepAssign) || recepAssign.blockedByMiddleware === true, JSON.stringify({ ...recepAssign, raw: undefined }).slice(0, 300));
  const coordAssign = await call("admin-actions.assignTechnicianDesks", [{ userId: "usr_t_diag", assignedStation: "CHEST_XRAY", extraStations: ["ECG"] }], { cookie: S.coordinator, path: "/coordinator" });
  const scope = await call("diagnostic-actions.getDiagnosticTechnicianScope", [], { cookie: S.diag, path: "/diagnostics" });
  check("Coordinator (emergency) gives the technician X-ray + ECG; both desks show",
    coordAssign.value?.success === true && JSON.stringify(scope.value?.desks) === JSON.stringify(["CHEST_XRAY", "ECG"]), JSON.stringify([coordAssign.value, scope.value]));
  const aq = await call("diagnostic-actions.getStationQueue", ["cmp_testA", "AUDIOMETRY"], { cookie: S.diag, path: "/diagnostics" });
  check("…and still not Audiometry", Array.isArray(aq.value) && aq.value.length === 0);
  await dbq("update users set assigned_station=null, extra_stations='[]' where id='usr_t_diag'");
  // A direct database change (not through the Staff page) is seen by the server after its 15 s user memory.
  await new Promise((r) => setTimeout(r, 16000));
  await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA2", "cmp_testA", "CHEST_XRAY"], { cookie: S.diag, path: "/diagnostics" });
  const later = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "CHEST_XRAY", serviceCode: "SRV_CHEST_XRAY", findingsSummary: "", attachLater: true }], { cookie: S.diag, path: "/diagnostics" });
  check("X-ray desk: 'Done – attach report later' saves without findings", later.value?.success === true, later.value?.error);
  const recRow = (await dbq("select id, report_status from diagnostic_records where employee_id='emp_testA2' and station='CHEST_XRAY' order by created_at desc limit 1"))[0];
  const chk = (await dbq("select arrival_status s from station_checklist where employee_id='emp_testA2' and station='CHEST_XRAY'"))[0]?.s;
  check("…recorded as REPORT_PENDING while the station counts as done (person did the test)", recRow?.report_status === "REPORT_PENDING" && chk === "COMPLETED");
  const pend = await call("diagnostic-actions.getPendingReports", ["cmp_testA", "CHEST_XRAY"], { cookie: S.diag, path: "/diagnostics" });
  check("'Reports pending' list shows the employee", (pend.value || []).some((p) => p.employeeId === "emp_testA2"));
  const earlySign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA2", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "ok" }], { cookie: S.officedoctor });
  check("Office Doctor CANNOT sign while a report is pending (owner decision)", refused(earlySign) && /CHEST XRAY/.test(earlySign.value.error), earlySign.value?.error);

  const noAuth = await upload(null, xray, PDF, "x.pdf");
  check("Upload without signing in is refused (401)", noAuth.status === 401);
  const nurseUp = await upload(S.nurse, xray, PDF, "x.pdf");
  check("Nurse cannot upload to the X-ray desk", nurseUp.status === 403, `${nurseUp.status}`);
  const exe = await upload(S.diag, xray, EXE, "report.pdf");
  check("A program renamed to .pdf is rejected (type checked from content)", exe.status === 415, `${exe.status}`);
  const wrongDesk = await upload(S.diag, { ...xray, kind: "LAB_REPORT" }, PDF, "x.pdf");
  check("A lab report cannot be uploaded at the X-ray desk", wrongDesk.status === 400);
  const otherCamp = await upload(S.diag, { ...xray, employeeId: "emp_testB1" }, PDF, "x.pdf");
  check("Cannot upload for an employee who is not in that camp", otherCamp.status === 403 || otherCamp.status === 404 || otherCamp.status === 400, `${otherCamp.status}`);

  const up1 = await upload(S.diag, xray, PDF, "chest-xray-report.pdf");
  check("Diagnostic technician uploads the X-ray report PDF", up1.status === 200 && up1.body.file?.mimeType === "application/pdf", JSON.stringify(up1.body));
  const noFindings = await call("diagnostic-actions.attachDiagnosticReport", [{ recordId: recRow.id, fileIds: [up1.body.file.id], findingsSummary: "" }], { cookie: S.diag, path: "/diagnostics" });
  check("Attaching needs the findings", refused(noFindings));
  // Wrong-person report (owner 30-11-2026): refused until "I checked, it's correct" is ticked.
  const mm = { identityMismatch: true, identityMismatchNote: 'MISMATCH: this report is for "Someone Else"' };
  const attNoTick = await call("diagnostic-actions.attachDiagnosticReport", [{ recordId: recRow.id, fileIds: [up1.body.file.id], findingsSummary: "Both lung fields clear", isAbnormal: false, ...mm }], { cookie: S.diag, path: "/diagnostics" });
  check("Mismatched report is refused until 'I checked, it's correct' is ticked", refused(attNoTick) && /MISMATCH/.test(attNoTick.value?.error || ""), attNoTick.value?.error);
  const att = await call("diagnostic-actions.attachDiagnosticReport", [{ recordId: recRow.id, fileIds: [up1.body.file.id], findingsSummary: "Both lung fields clear", isAbnormal: false, templateFields: ["findingsSummary"], ...mm, identityConfirmed: true }], { cookie: S.diag, path: "/diagnostics" });
  const mmRow = (await dbq("select identity_mismatch m, identity_mismatch_note n from diagnostic_records where id=$1", [recRow.id]))[0];
  check("…ticked: saved, flag kept, note says who checked it", mmRow?.m === true && /Checked by .+ confirmed correct/.test(mmRow?.n || ""), JSON.stringify(mmRow));
  const xTpl = (await dbq("select template_fields t from diagnostic_records where id=$1", [recRow.id]))[0]?.t;
  check("X-ray findings left as template are recorded", JSON.stringify(xTpl) === JSON.stringify(["findingsSummary"]), JSON.stringify(xTpl));
  check("Report attached later; result becomes COMPLETE", att.value?.success === true && (await dbq("select report_status s from diagnostic_records where id=$1", [recRow.id]))[0].s === "COMPLETE", att.value?.error);
  const pend2 = await call("diagnostic-actions.getPendingReports", ["cmp_testA", "CHEST_XRAY"], { cookie: S.diag, path: "/diagnostics" });
  check("…and leaves the 'Reports pending' list", !(pend2.value || []).some((p) => p.employeeId === "emp_testA2"));

  const view = await fetch(baseUrl + "/api/files/" + up1.body.file.id, { headers: { Cookie: S.officedoctor } });
  const viewBytes = Buffer.from(await view.arrayBuffer());
  check("Office Doctor opens the file on demand (exact bytes, correct type)", view.status === 200 && view.headers.get("content-type") === "application/pdf" && viewBytes.equals(PDF));
  const hrB = await fetch(baseUrl + "/api/files/" + up1.body.file.id, { headers: { Cookie: S["hr-b"] } });
  check("Another company's HR cannot open this file", hrB.status === 403, `${hrB.status}`);
  const anon = await fetch(baseUrl + "/api/files/" + up1.body.file.id);
  check("Nobody can open a file without signing in", anon.status === 401);

  // --- Phase 3: older photos stored inside the record are sent only as a link, opened on click
  await dbq("update diagnostic_records set attachment_urls = $2::jsonb where id = $1", [recRow.id, JSON.stringify(["data:image/png;base64," + PNG.toString("base64")])]);
  const dz = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA2", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  const dzRec = (dz.value?.diagnostics || []).find((d) => d.id === recRow.id);
  check("Office Doctor screen gets a link count, NOT the embedded photo", dzRec && dzRec.legacyAttachmentCount === 1 && !("attachmentUrls" in dzRec) && !JSON.stringify(dz.value).includes("base64,"),
    dzRec ? `count=${dzRec.legacyAttachmentCount}` : "record missing");
  const lg = await fetch(baseUrl + `/api/legacy-attachments/${recRow.id}/0`, { headers: { Cookie: S.officedoctor } });
  const lgBytes = Buffer.from(await lg.arrayBuffer());
  check("…the old photo opens from its link (exact bytes)", lg.status === 200 && lg.headers.get("content-type") === "image/png" && lgBytes.equals(PNG), `${lg.status}`);
  const lgB = await fetch(baseUrl + `/api/legacy-attachments/${recRow.id}/0`, { headers: { Cookie: S["hr-b"] } });
  check("…another company's HR cannot open it", lgB.status === 403, `${lgB.status}`);
  const lgAnon = await fetch(baseUrl + `/api/legacy-attachments/${recRow.id}/0`);
  check("…nobody can open it without signing in", lgAnon.status === 401, `${lgAnon.status}`);
  const lgMissing = await fetch(baseUrl + `/api/legacy-attachments/${recRow.id}/5`, { headers: { Cookie: S.officedoctor } });
  check("…a non-existent photo number gives 'not found'", lgMissing.status === 404, `${lgMissing.status}`);
  await dbq("update diagnostic_records set attachment_urls = '[]'::jsonb where id = $1", [recRow.id]);

  const up2 = await upload(S.diag, xray, PNG, "xray-film-photo.png");
  const noReason = await call("diagnostic-actions.replaceDiagnosticFile", [{ recordId: recRow.id, oldFileId: up1.body.file.id, newFileId: up2.body.file.id, reason: "" }], { cookie: S.diag, path: "/diagnostics" });
  check("Replacing a file needs a reason", refused(noReason));
  const repl = await call("diagnostic-actions.replaceDiagnosticFile", [{ recordId: recRow.id, oldFileId: up1.body.file.id, newFileId: up2.body.file.id, reason: "Wrong patient film uploaded" }], { cookie: S.diag, path: "/diagnostics" });
  const fstat = Object.fromEntries((await dbq("select id, status from files where entity_id=$1", [recRow.id])).map((r) => [r.id, r.status]));
  check("Wrong file replaced; the OLD file is kept (marked REPLACED)", repl.value?.success === true && fstat[up1.body.file.id] === "REPLACED" && fstat[up2.body.file.id] === "ACTIVE", repl.value?.error);

  const upB = await upload(S.diag, { ...xray, employeeId: "emp_testA1" }, PDF, "other.pdf");
  const crossLink = await call("diagnostic-actions.replaceDiagnosticFile", [{ recordId: recRow.id, oldFileId: up2.body.file.id, newFileId: upB.body.file?.id, reason: "x" }], { cookie: S.diag, path: "/diagnostics" });
  check("Another employee's file can never be attached to this result", refused(crossLink), crossLink.value?.error);

  const sign = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA2", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "Fit", labRemark: "Normal", xrayRemark: "Normal", templateFields: ["xrayRemark"] }], { cookie: S.officedoctor });
  check("Once the report is attached, the Office Doctor can sign", sign.value?.success === true, sign.value?.error);
  const up3 = await upload(S.diag, xray, PDF, "late.pdf");
  const afterSign = await call("diagnostic-actions.replaceDiagnosticFile", [{ recordId: recRow.id, oldFileId: up2.body.file.id, newFileId: up3.body.file.id, reason: "late change" }], { cookie: S.diag, path: "/diagnostics" });
  check("After signing, files cannot change without a Super Admin reopen", refused(afterSign) && /Super Admin/.test(afterSign.value.error), afterSign.value?.error);

  const acts = new Set((await dbq("select action from audit_logs where action in ('FILE_UPLOADED','FILE_VIEWED','DIAGNOSTIC_REPORT_ATTACHED','DIAGNOSTIC_FILE_REPLACED')")).map((r) => r.action));
  check("Uploads, views, attachments and replacements are all in the audit trail", acts.size === 4, Array.from(acts).join(","));
  const stored = (await dbq("select sha256, size_bytes from files where id=$1", [up1.body.file.id]))[0];
  check("Stored file record has size + checksum (no file content in the database)", stored?.size_bytes === PDF.length && /^[a-f0-9]{64}$/.test(stored?.sha256 || ""));
}

// ---------------------------------------------------------------- PHASE 3C — templates + hide judgement
{
  const rTpl = (await dbq("select template_fields t from doctor_reviews where employee_id='emp_testA2'"))[0]?.t;
  check("Office doctor: remarks signed as template are recorded", JSON.stringify(rTpl) === JSON.stringify(["xrayRemark"]), JSON.stringify(rTpl));

  const t0 = await call("template-actions.getNormalTemplates", [], { cookie: S.fielddoctor, path: "/doctor/field" });
  check("Desks get the standard templates (e.g. X-ray, field exam ENT)", Boolean(t0.value?.templates?.CHEST_XRAY?.findingsSummary) && t0.value?.templates?.FIELD_DOCTOR_EXAM?.entFinding === "Normal" && t0.value?.canEdit === false);
  const odSave = await call("template-actions.saveNormalTemplates", [{ desk: "CHEST_XRAY", values: { findingsSummary: "TEST template wording" } }], { cookie: S.officedoctor, path: "/templates" });
  check("Office Doctor can edit the templates", odSave.value?.success === true, odSave.value?.error);
  const t1 = await call("template-actions.getNormalTemplates", [], { cookie: S.diag, path: "/diagnostics" });
  check("…the new wording reaches the desks", t1.value?.templates?.CHEST_XRAY?.findingsSummary === "TEST template wording");
  const nurseSave = await call("template-actions.saveNormalTemplates", [{ desk: "CHEST_XRAY", values: { findingsSummary: "x" } }], { cookie: S.nurse, path: "/templates" });
  check("Other staff cannot edit templates (page and action blocked)", !nurseSave.executed || refused(nurseSave));
  const audit = (await dbq("select count(*)::int n from audit_logs where action='NORMAL_TEMPLATE_UPDATED'"))[0].n;
  check("Template edits are in the audit trail", audit === 1, `${audit}`);

  // Hide fitness judgement & remarks for client A's own logins
  await dbq("update clients set hide_judgement_on_reports = true where id='cli_testA'");
  const hrView = await call("mrd-actions.getCampMrdRecords", ["cmp_testA"], { cookie: S["hr-a"], path: "/mrd" });
  const hrRev = (hrView.value?.employees || []).find((e) => e.id === "emp_testA2")?.doctorReview;
  check("Client HR does NOT receive the judgement or remarks when the client hides them", hrRev && hrRev.fitnessStatus === null && hrRev.labRemark === null && hrRev.judgementHidden === true, JSON.stringify(hrRev)?.slice(0, 160));
  const odView = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA2", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Vyora's Office Doctor still sees them (and the setting)", odView.value?.review?.fitnessStatus === "FIT" && odView.value?.hideJudgementOnReports === true);
  await dbq("update clients set hide_judgement_on_reports = false where id='cli_testA'");
  const hrView2 = await call("mrd-actions.getCampMrdRecords", ["cmp_testA"], { cookie: S["hr-a"], path: "/mrd" });
  const hrRev2 = (hrView2.value?.employees || []).find((e) => e.id === "emp_testA2")?.doctorReview;
  check("…and when the setting is off, client HR sees the fitness result", hrRev2?.fitnessStatus === "FIT");
}

// ---------------------------------------------------------------- Client demands: names, exam date, validity
{
  const sgn = (await dbq("select examination_date::text e, validity_months m, valid_till::text v, ((examination_date + interval '12 months') - interval '1 day')::date::text expect from doctor_reviews where employee_id='emp_testA2'"))[0];
  check("Sign-off fixes exam date + validity (client default 12 months) + valid till", sgn?.e && sgn.m === 12 && sgn.v === sgn.expect, JSON.stringify(sgn));
  const dz = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA2", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  const q = await call("doctor-actions.getSignOffQueue", ["cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  const qa2 = (q.value || []).find((e) => e.id === "emp_testA2");
  check("Sign-off queue shows signed / to-sign, without report contents or signatures", qa2?.isSigned === true && !("doctorSignatureUrl" in (qa2 || {})) && (q.value || []).some((e) => e.isSigned === false), JSON.stringify(qa2));
  check("Office Doctor's preview gets the fixed certificate dates", dz.value?.certificate?.provisional === false && dz.value?.certificate?.validTill === sgn?.v);

  await dbq("update clients set hide_client_name_on_reports = true where id='cli_testA'");
  const dz2 = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA2", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  check("Client setting 'hide client name' reaches the report (agency setting separate)", dz2.value?.reportOptions?.hideClientName === true && dz2.value?.reportOptions?.hideAgencyName === false);
  await dbq("update clients set hide_client_name_on_reports = false where id='cli_testA'");

  // --- A4 summary: serial no + print page follows the client's settings
  const serials = (await dbq("select employee_id e, serial_no s, examination_date::text d from doctor_reviews where camp_id='cmp_testA' order by serial_no"));
  const okSerial = serials.length >= 2 && serials.every((r) => r.s === `${r.d.replace(/-/g, "/")}/TEST-A/${r.s.slice(-3)}`) && new Set(serials.map((r) => r.s)).size === serials.length;
  check("Summary serial no = exam date / client code / running number (unique)", okSerial, JSON.stringify(serials.map((r) => r.s)));
  const pr = await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } });
  const prHtml = await pr.text();
  check("Print page renders the A4 summary (exam date, valid till, serial, lab)", pr.status === 200 && /MEDICAL EXAMINATION REPORT/.test(prHtml) && prHtml.includes(serials.find((r) => r.e === "emp_testA2")?.s || "x") && /Valid Till/.test(prHtml) && /Blood Investigation/.test(prHtml));
  check("…client name printed when allowed", prHtml.includes("TEST Client A Pvt Ltd"));
  await dbq("update clients set hide_client_name_on_reports = true, hide_agency_name_on_reports = true, hide_judgement_on_reports = true where id='cli_testA'");
  const pr2 = await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } })).text();
  check("…client name, agency and judgement left off when the client hides them", !pr2.includes("TEST Client A Pvt Ltd") && !pr2.includes("Direct Payroll") && !/Conclusion \/ Remark/.test(pr2) && /MEDICAL EXAMINATION REPORT/.test(pr2));
  await dbq("update clients set hide_client_name_on_reports = false, hide_agency_name_on_reports = false, hide_judgement_on_reports = false where id='cli_testA'");
  const prNoLh = await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=0", { headers: { Cookie: S.officedoctor } })).text();
  check("Letterhead OFF: no letterhead / signature block (pre-printed paper)", !prNoLh.includes("Reg. Office") && !/Reg\. No:/.test(prNoLh));
  // Signature block (name, degree, reg no, company as text) + Vyora's stamp settings + per-client fitness word
  const sb = prHtml.replace(/<!-- -->/g, "");
  check("Summary prints the signature block: name, degree, reg no, company (text)", /TEST Dr Office Doctor/.test(sb) && /MBBS, AFIH/.test(sb) && /Reg\. No: TEST-OD-2002/.test(sb) && /Vyora Healthcare Pvt\. Ltd\./.test(sb));
  // Round stamp (owner 28-11-2026): only the image uploaded by Super Admin; the system never draws one.
  check("No stamp until Super Admin uploads one (the system never draws a stamp)", !/class="sb-stamp/.test(sb));
  const drawn = await call("settings-actions.saveSiteSettings", [{ stampMode: "drawn" }], { cookie: S.superadmin, path: "/admin/settings" });
  check("A 'drawn' stamp setting is refused", refused(drawn), drawn.value?.error);
  const STAMP_PNG = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(400, 3)]).toString("base64");
  const odStamp = await call("settings-actions.uploadStampImage", [{ imageDataUrl: STAMP_PNG }], { cookie: S.officedoctor, path: "/admin/settings" });
  check("Doctors cannot upload stamps", !odStamp.executed || refused(odStamp));
  const saStamp = await call("settings-actions.uploadStampImage", [{ imageDataUrl: STAMP_PNG }], { cookie: S.superadmin, path: "/admin/settings" });
  const prI = (await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } })).text()).replace(/<!-- -->/g, "");
  check("Super Admin uploads Vyora's stamp image; it prints on the summary", saStamp.value?.success === true && /class="sb-stamp[^"]*sb-stamp-img/.test(prI), saStamp.value?.error);
  check("Fitness word is NOT shown unless the client asks for it", !/class="word"/.test(prI));
  await dbq("update clients set show_fitness_in_stamp = true where id='cli_testA'");
  const prW = (await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } })).text()).replace(/<!-- -->/g, "");
  check("…client that wants it gets the fitness word under the stamp", /<span class="word">FIT<\/span>/.test(prW), (prW.match(/class="word">[^<]*/) || [""])[0]);
  await dbq("update clients set show_fitness_in_stamp = false where id='cli_testA'");
  const stNone = await call("settings-actions.saveSiteSettings", [{ stampMode: "none" }], { cookie: S.superadmin, path: "/admin/settings" });
  const prN = await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } })).text();
  check("Super Admin can switch the stamp off", stNone.value?.success === true && !/class="sb-stamp/.test(prN), stNone.value?.error);
  await call("settings-actions.saveSiteSettings", [{ stampMode: "image" }], { cookie: S.superadmin, path: "/admin/settings" });
  const prB = await (await fetch(baseUrl + "/print/summary?camp=cmp_testA", { headers: { Cookie: S["hr-b"] } })).text();
  check("Another company's HR cannot print this camp", !/MEDICAL EXAMINATION REPORT/.test(prB));
  const prA = await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&signed=0", { headers: { Cookie: S["hr-a"] } })).text();
  check("Client HR only ever gets SIGNED reports (no drafts)", !/DRAFT – NOT SIGNED/.test(prA) && /MEDICAL EXAMINATION REPORT/.test(prA));
  const prAnon = await fetch(baseUrl + "/print/summary?camp=cmp_testA", { redirect: "manual" });
  check("Printing needs sign-in", prAnon.status === 307 || prAnon.status === 302 || prAnon.status === 401, `${prAnon.status}`);

  // --- Health card (I-card): layouts, QR from settings, client settings, PFR
  const txt = (h) => h.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const card = await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=a4", { headers: { Cookie: S.officedoctor } });
  const cardHtml = await card.text();
  if (process.env.E2E_DEBUG_DIR) fs.writeFileSync(process.env.E2E_DEBUG_DIR + "/card-a2.html", cardHtml);
  check("Card print page renders front + back (exam date, valid till, bands, QR)", card.status === 200 && /MEDICAL EXAMINATION CARD/.test(cardHtml) && /BAND 2 : LAB/.test(cardHtml) && /VALID TILL DATE/.test(cardHtml) && /data:image\/png;base64/.test(cardHtml));
  check("…Band 2 is built from the package's tests (Hb from the lab, X-Ray)", /Hb : 11\.0/.test(txt(cardHtml)) && /X-Ray : /.test(txt(cardHtml)) && !/PFR :/.test(txt(cardHtml)));
  const cr80 = await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=cr80", { headers: { Cookie: S.officedoctor } })).text();
  check("Direct card printer layout uses the exact CR80 page size", /size: 85\.6mm 53\.98mm/.test(cr80));
  const ep = await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=epson&ox=2&oy=-1", { headers: { Cookie: S.officedoctor } })).text();
  check("Epson tray layout accepts a position adjustment (no cut marks)", /Tray position/.test(ep) && !/class="cm h tl"/.test(ep));
  await dbq("update clients set hide_client_name_on_reports = true, hide_judgement_on_reports = true where id='cli_testA'");
  const card2 = await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=a4", { headers: { Cookie: S.officedoctor } })).text();
  check("Card: client name row removed and remarks hidden when the client asks", !card2.includes("TEST CLIENT A PVT LTD") && !/Remarks :/.test(txt(card2)) && /DIRECT PAYROLL/.test(card2));
  await dbq("update clients set hide_client_name_on_reports = false, hide_judgement_on_reports = false where id='cli_testA'");
  const setBad = await call("settings-actions.saveSiteSettings", [{ qrUrl: "javascript:alert(1)" }], { cookie: S.superadmin, path: "/admin/settings" });
  check("QR link must be a web address", refused(setBad), setBad.value?.error);
  const setOk = await call("settings-actions.saveSiteSettings", [{ qrUrl: "www.example-test.com/verify" }], { cookie: S.superadmin, path: "/admin/settings" });
  check("Super Admin changes the QR link without a code change", setOk.value?.success === true && setOk.value?.settings?.qrUrl === "https://www.example-test.com/verify", setOk.value?.error);
  const setAdmin = await call("settings-actions.saveSiteSettings", [{ phone: "000" }], { cookie: S.admin, path: "/admin/settings" });
  check("Only Super Admin can change card & report settings", refused(setAdmin), setAdmin.value?.error);

  // PFR: only for packages that include it
  await dbq("update employees set assigned_service_ids = '[\"srv_xray\",\"srv_std_srv_pfr\"]'::jsonb, check_in_status='CHECKED_IN' where id='emp_testA3'");
  await dbq("insert into station_checklist (id, employee_id, camp_id, station, status, arrival_status) values ('chk_t_a3_pft','emp_testA3','cmp_testA','SPIROMETRY_PFT','PENDING','PENDING') on conflict do nothing");
  const pq = await call("diagnostic-actions.getStationQueue", ["cmp_testA", "SPIROMETRY_PFT"], { cookie: S.diag, path: "/diagnostics" });
  check("PFT desk knows this patient's package includes Peak Flow (PFR)", (pq.value || []).find((x) => x.employeeId === "emp_testA3")?.needsPfr === true, JSON.stringify(pq.value?.[0])?.slice(0, 160));
  await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA3", "cmp_testA", "SPIROMETRY_PFT"], { cookie: S.diag, path: "/diagnostics" });
  const pfrBad = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA3", campId: "cmp_testA", station: "SPIROMETRY_PFT", serviceCode: "SRV_PFT", findingsSummary: "Normal spirometry", structuredData: { pfr: "9999" } }], { cookie: S.diag, path: "/diagnostics" });
  check("PFR outside 50–1000 L/min is refused", refused(pfrBad), pfrBad.value?.error);
  const pfrOk = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA3", campId: "cmp_testA", station: "SPIROMETRY_PFT", serviceCode: "SRV_PFT", findingsSummary: "Normal spirometry", structuredData: { pfr: "420", junk: "x" } }], { cookie: S.diag, path: "/diagnostics" });
  const pfrRow = (await dbq("select structured_data s from diagnostic_records where employee_id='emp_testA3' and station='SPIROMETRY_PFT' order by created_at desc limit 1"))[0]?.s;
  check("PFR saved (only the PFR value is kept)", pfrOk.value?.success === true && JSON.stringify(pfrRow) === JSON.stringify({ pfr: "420" }), JSON.stringify(pfrRow) + " " + (pfrOk.value?.error || ""));
  const card3 = await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA3&layout=a4", { headers: { Cookie: S.officedoctor } })).text();
  if (process.env.E2E_DEBUG_DIR) fs.writeFileSync(process.env.E2E_DEBUG_DIR + "/card-a3.html", card3);
  check("Card prints PFR for a package that includes it", /PFR : 420 L\/min/.test(txt(card3)), txt(card3).slice(txt(card3).indexOf("BAND 2"), txt(card3).indexOf("BAND 2") + 160));
  const card4 = await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=a4", { headers: { Cookie: S.officedoctor } })).text();
  check("…and no PFR for a package without it", !/PFR :/.test(txt(card4)));

  // --- Client Excel report (5 sheets)
  {
    const ExcelJS = require("exceljs");
    const getXl = async (cookie) => {
      const r = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: cookie } });
      if (r.status !== 200) return { status: r.status };
      const wb = new ExcelJS.Workbook();
      const buf = Buffer.from(await r.arrayBuffer());
      if (process.env.E2E_DEBUG_DIR && cookie === S.coordinator) fs.writeFileSync(process.env.E2E_DEBUG_DIR + "/sample-camp-report.xlsx", buf);
      await wb.xlsx.load(buf);
      return { status: 200, wb };
    };
    const xc = await getXl(S.coordinator);
    const names = xc.wb ? xc.wb.worksheets.map((w) => w.name) : [];
    check("Client Excel downloads with the 5 sheets + Test_Counts (0026)", xc.status === 200 && names.filter((n) => n !== "Test_Counts").join(",") === "Summary,Fitness_Categorized,Master_All_Data,Lab_Reports,Doctor_Examination" && names.includes("Test_Counts"), `${xc.status} ${names.join(",")}`);
    const master = xc.wb?.getWorksheet("Master_All_Data");
    const headers = master ? master.getRow(3).values.filter(Boolean).map(String) : [];
    check("…lab columns come from the package + Extra tests (Hb, WBC, Widal; no unrelated tests)", headers.includes("Hb") && headers.includes("WBC") && headers.includes("Widal") && !headers.includes("HbA1c"), headers.slice(-8).join(","));
    const rowsN = master ? master.actualRowCount - 3 : 0;
    const checkedIn = (await dbq("select count(*)::int n from employees where camp_id='cmp_testA' and check_in_status='CHECKED_IN'"))[0].n;
    check("…one row per checked-in employee (unsigned shown as Pending)", rowsN === checkedIn && JSON.stringify(master.getSheetValues()).includes("Pending"), `${rowsN} vs ${checkedIn}`);
    const hbCol = headers.indexOf("Hb") + 1;
    let redHb = false;
    master?.eachRow((row, n) => { if (n > 3 && String(row.getCell(hbCol).value) === "11.0" && row.getCell(hbCol).font?.bold) redHb = true; });
    check("…abnormal values are marked (Hb 11.0 red/bold)", redHb);
    const sum = JSON.stringify(xc.wb?.getWorksheet("Summary").getSheetValues());
    check("…Summary has fitness counts and station-wise headcount", /FITNESS CLASSIFICATION/.test(sum) && /STATION-WISE HEADCOUNT/.test(sum) && /Final Fitness Sign-Off/.test(sum));
    const xhr = await getXl(S["hr-a"]);
    check("Client HR downloads their own camp's Excel", xhr.status === 200);
    const xhrB = await getXl(S["hr-b"]);
    check("Another company's HR cannot download it", xhrB.status === 403, `${xhrB.status}`);
    const xod = await getXl(S.officedoctor);
    check("Roles outside the agreed list (e.g. Office Doctor) cannot download it", xod.status === 403, `${xod.status}`);
    await dbq("update clients set hide_judgement_on_reports = true where id='cli_testA'");
    const xh = await getXl(S.coordinator);
    const hNames = xh.wb ? xh.wb.worksheets.map((w) => w.name) : [];
    const hHead = xh.wb ? xh.wb.getWorksheet("Master_All_Data").getRow(3).values.filter(Boolean).map(String) : [];
    check("Client hiding judgement: no Fitness sheet and no fitness / conclusion columns", !hNames.includes("Fitness_Categorized") && !hHead.includes("Fitness Status") && !hHead.includes("Doctor Conclusion"), hNames.join(","));
    await dbq("update clients set hide_judgement_on_reports = false where id='cli_testA'");
    const xa = (await dbq("select count(*)::int n from audit_logs where action='CAMP_EXCEL_DOWNLOADED'"))[0].n;
    check("Excel downloads are in the audit trail", xa >= 3, `${xa}`);
  }

  // --- Specialist sign-off (Pulmonologist signs the PFT report; signature stamped on a copy)
  {
    const { PDFDocument } = require("pdf-lib");
    const mk = await PDFDocument.create();
    mk.addPage([595, 842]);
    const PFT_PDF = Buffer.from(await mk.save());
    const spPw = "specialist-password-123";
    const mkSp = await call("admin-actions.createOrUpdateUser", [{ name: "TEST Dr Pulmo", email: "pulmo@test.vyora.local", password: spPw, role: "SPECIALIST_DOCTOR", specialty: "Pulmonologist", qualification: "MD (Pulmonology)", registrationNumber: "TEST-PUL-9" }], { cookie: S.superadmin, path: "/admin/users" });
    check("Super Admin creates a Specialist Doctor (Pulmonologist)", mkSp.value?.success === true, mkSp.value?.error);
    const noSpec = await call("admin-actions.createOrUpdateUser", [{ name: "x", email: "nospec@test.vyora.local", password: spPw, role: "SPECIALIST_DOCTOR", registrationNumber: "R" }], { cookie: S.superadmin, path: "/admin/users" });
    check("A specialist account needs a specialty", refused(noSpec), noSpec.value?.error);
    const spId = (await dbq("select id from users where email='pulmo@test.vyora.local'"))[0]?.id;
    const sp = (await login("pulmo@test.vyora.local", spPw)).cookie;
    const SIG = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600, 5)]).toString("base64");
    await call("signature-actions.saveMySignature", [{ imageDataUrl: SIG }], { cookie: sp, path: "/specialist" });
    await call("signature-actions.reviewSignature", [{ userId: spId, approve: true }], { cookie: S.superadmin, path: "/admin/settings" });

    const ent = (await dbq("select id from users where email='officedoctor@test.vyora.local'"))[0]?.id;
    const wrong = await call("specialist-actions.setCampSpecialists", [{ campId: "cmp_testA", assignments: { SPIROMETRY_PFT: ent } }], { cookie: S.coordinator, path: "/camps" });
    check("Only a doctor of the right specialty can be assigned (Office Doctor is not a Pulmonologist)", refused(wrong), wrong.value?.error);
    const setOk = await call("specialist-actions.setCampSpecialists", [{ campId: "cmp_testA", assignments: { SPIROMETRY_PFT: spId } }], { cookie: S.coordinator, path: "/camps" });
    check("Coordinator assigns the Pulmonologist for PFT in this camp", setOk.value?.success === true && setOk.value?.effective?.SPIROMETRY_PFT === spId, setOk.value?.error);

    // the PFT result for A3 (saved earlier with PFR): attach a real PDF report to it
    const upForm = new FormData();
    upForm.append("file", new Blob([PFT_PDF]), "pft-report.pdf");
    for (const [k, v] of Object.entries({ kind: "DIAGNOSTIC_REPORT", station: "SPIROMETRY_PFT", campId: "cmp_testA", employeeId: "emp_testA3" })) upForm.append(k, v);
    const up = await (await fetch(baseUrl + "/api/files", { method: "POST", body: upForm, headers: { Cookie: S.diag, Origin: baseUrl } })).json();
    const pftRec = (await dbq("select id from diagnostic_records where employee_id='emp_testA3' and station='SPIROMETRY_PFT' order by created_at desc limit 1"))[0]?.id;
    await dbq("update files set entity_type='DIAGNOSTIC_RECORD', entity_id=$1 where id=$2", [pftRec, up.file?.id]);

    const blocked = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA3", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "x" }], { cookie: S.officedoctor });
    check("Office Doctor cannot sign while the specialist sign-off is pending", refused(blocked) && /specialist/i.test(blocked.value.error), blocked.value?.error);
    const dz = await call("diagnostic-actions.getEmployeeFullDossier", ["emp_testA3", "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
    check("…and sees 'waiting for Pulmonologist'", (dz.value?.specialistSignoffs || []).some((x) => x.station === "SPIROMETRY_PFT" && !x.signed && x.specialty === "Pulmonologist"));

    const q = await call("specialist-actions.getSpecialistQueue", [], { cookie: sp, path: "/specialist" });
    const row = (q.value || []).find((r) => r.employeeId === "emp_testA3" && r.station === "SPIROMETRY_PFT");
    check("Specialist's queue lists the PFT report to sign (with the file)", Boolean(row) && row.result?.files?.length === 1 && !row.signedFileId, JSON.stringify(row)?.slice(0, 160));
    const canOpen = await fetch(baseUrl + "/api/files/" + up.file?.id, { headers: { Cookie: sp } });
    check("Specialist can open the report of their assigned test", canOpen.status === 200, `${canOpen.status}`);
    const xrayFile = (await dbq("select id from files where station='CHEST_XRAY' and status='ACTIVE' limit 1"))[0]?.id;
    const noOpen = await fetch(baseUrl + "/api/files/" + xrayFile, { headers: { Cookie: sp } });
    check("…but not reports of other tests (X-ray)", noOpen.status === 403, `${noOpen.status}`);
    const notMine = await call("specialist-actions.signSpecialistReport", [{ employeeId: "emp_testA2", campId: "cmp_testA", station: "CHEST_XRAY" }], { cookie: sp, path: "/specialist" });
    check("Specialist cannot sign a test they are not assigned to", refused(notMine), notMine.value?.error);
    const signIt = await call("specialist-actions.signSpecialistReport", [{ employeeId: "emp_testA3", campId: "cmp_testA", station: "SPIROMETRY_PFT", fileId: up.file?.id, remark: "Normal spirometry" }], { cookie: sp, path: "/specialist" });
    check("Specialist signs the PFT report", signIt.value?.success === true && Boolean(signIt.value?.signedFileId), signIt.value?.error);
    const signedRes = await fetch(baseUrl + "/api/files/" + signIt.value?.signedFileId, { headers: { Cookie: S.officedoctor } });
    const signedBytes = Buffer.from(await signedRes.arrayBuffer());
    let signedOk = false;
    try { signedOk = (await PDFDocument.load(signedBytes)).getPageCount() === 1 && signedBytes.length > PFT_PDF.length; } catch { signedOk = false; }
    check("…signed copy is a real PDF with the signature block added; original kept", signedRes.status === 200 && signedOk && (await dbq("select status from files where id=$1", [up.file?.id]))[0]?.status === "ACTIVE");
    const again = await call("specialist-actions.signSpecialistReport", [{ employeeId: "emp_testA3", campId: "cmp_testA", station: "SPIROMETRY_PFT" }], { cookie: sp, path: "/specialist" });
    check("A report cannot be signed twice", refused(again), again.value?.error);
    const after = await call("clinical-actions.submitOfficeDoctorReview", [{ employeeId: "emp_testA3", campId: "cmp_testA", fitnessStatus: "FIT", adviceSummary: "x" }], { cookie: S.officedoctor });
    check("After the specialist signs, the specialist block is lifted for the Office Doctor", !(refused(after) && /specialist/i.test(after.value.error)), after.value?.error);
    const spAudit = (await dbq("select count(*)::int n from audit_logs where action='SPECIALIST_REPORT_SIGNED'"))[0].n;
    check("Specialist signing is in the audit trail", spAudit === 1);

    // Combined PDF per employee (summary + reports) and ZIP for the camp
    const ep = await fetch(baseUrl + "/api/reports/employee-pdf?camp=cmp_testA&employee=emp_testA2", { headers: { Cookie: S.officedoctor } });
    const epBytes = Buffer.from(await ep.arrayBuffer());
    let pages = 0;
    try { pages = (await PDFDocument.load(epBytes)).getPageCount(); } catch { pages = 0; }
    check("Combined PDF for an employee: A4 summary + report files", ep.status === 200 && ep.headers.get("content-type") === "application/pdf" && pages >= 2, `${ep.status} pages=${pages} ${ep.status !== 200 ? epBytes.toString().slice(0, 160) : ""}`);
    const hrUnsigned = await fetch(baseUrl + "/api/reports/employee-pdf?camp=cmp_testA&employee=emp_testA3", { headers: { Cookie: S["hr-a"] } });
    const a3Signed = (await dbq("select is_signed s from doctor_reviews where employee_id='emp_testA3'"))[0]?.s;
    check("Client HR gets the combined PDF only after the Office Doctor signed", a3Signed ? hrUnsigned.status === 200 : hrUnsigned.status === 403, `${hrUnsigned.status} signed=${a3Signed}`);
    const hrB = await fetch(baseUrl + "/api/reports/employee-pdf?camp=cmp_testA&employee=emp_testA2", { headers: { Cookie: S["hr-b"] } });
    check("Another company's HR cannot download it", hrB.status === 403, `${hrB.status}`);
    const zip = await fetch(baseUrl + "/api/reports/camp-pdfs?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
    const zipBytes = Buffer.from(await zip.arrayBuffer());
    const JSZip = require("jszip");
    let entries = 0;
    try { entries = Object.keys((await JSZip.loadAsync(zipBytes)).files).length; } catch { entries = 0; }
    const signedCount = (await dbq("select count(*)::int n from doctor_reviews where camp_id='cmp_testA' and is_signed"))[0].n;
    check("Bulk ZIP: one combined PDF per signed employee", zip.status === 200 && entries === signedCount, `${zip.status} entries=${entries} signed=${signedCount}`);
  }

  const campA2 = (await dbq("select id from camps where name='TEST Camp A 2027'"))[0]?.id;
  const imp = await call("camp-actions.bulkUploadEmployees", [campA2, "ignored", [
    { empCode: "TA010", fullName: "TEST Six Month Worker", validityMonths: 6 },
    { empCode: "TA011", fullName: "TEST Bad Validity", validityMonths: "abc" },
  ]], { cookie: S.reception, path: "/camps" });
  const v10 = (await dbq("select id, validity_months m from employees where camp_id=$1 and emp_code='TA010'", [campA2]))[0];
  check("Excel import: 'Validity (months)' column stored per employee", v10?.m === 6, JSON.stringify(v10));
  check("…an invalid validity is reported for that row", (imp.value?.rowErrors || []).some((e) => /TA011/.test(e) && /Validity/.test(e)), JSON.stringify(imp.value?.rowErrors));
  const bad = await call("clinical-actions.receptionCheckIn", [{ employeeId: v10?.id, campId: campA2, heightCm: "170", weightKg: "70", validityMonths: "61" }], { cookie: S.reception, path: "/reception" });
  check("Reception: a validity over 60 months is refused", refused(bad), bad.value?.error);
  const okCi = await call("clinical-actions.receptionCheckIn", [{ employeeId: v10?.id, campId: campA2, heightCm: "170", weightKg: "70", validityMonths: "12" }], { cookie: S.reception, path: "/reception" });
  const v10b = (await dbq("select validity_months m from employees where id=$1", [v10?.id]))[0]?.m;
  check("Reception can change an employee's validity", okCi.value?.success === true && v10b === 12, okCi.value?.error);
}

// ---------------------------------------------------------------- Camp completion (coordinator sign-off)
{
  const g = await call("camp-completion-actions.getCampCompletion", ["cmp_testA"], { cookie: S.coordinator, path: "/coordinator" });
  check("Coordinator sees the camp's open items before completing", g.value && typeof g.value.check?.checkedIn === "number" && g.value.completed === null && g.value.canComplete === true, JSON.stringify(g.value?.check));
  const openN = g.value ? g.value.check.stillInside + g.value.check.escaped + g.value.check.reportsPending + g.value.check.specialistPending + g.value.check.finalNotSigned : 0;
  const noNote = await call("camp-completion-actions.completeCamp", [{ campId: "cmp_testA" }], { cookie: S.coordinator, path: "/coordinator" });
  check("With open items, completing needs a note", openN > 0 ? refused(noNote) && /note/i.test(noNote.value.error) : noNote.value?.success === true, noNote.value?.error);
  const odTry = await call("camp-completion-actions.completeCamp", [{ campId: "cmp_testA", note: "x" }], { cookie: S.officedoctor, path: "/coordinator" });
  check("Only coordinators / admins can sign camp completion", !odTry.executed || refused(odTry));
  const done = await call("camp-completion-actions.completeCamp", [{ campId: "cmp_testA", note: "TEST: remaining reports come tomorrow" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Coordinator signs 'camp completed – data verified' with a note", done.value?.success === true || (openN === 0 && refused(done)), done.value?.error);
  const row = (await dbq("select completed_by_name n, completion_note t, completion_snapshot s from camps where id='cmp_testA'"))[0];
  check("…recorded with name, note and the open-item counts at that moment", row?.n === "TEST Camp Coordinator" && Boolean(row?.s) && typeof row.s.checkedIn === "number", JSON.stringify(row)?.slice(0, 160));
  const twice = await call("camp-completion-actions.completeCamp", [{ campId: "cmp_testA", note: "again" }], { cookie: S.coordinator, path: "/coordinator" });
  check("A completed camp cannot be completed again", refused(twice));
  const ExcelJS = require("exceljs");
  const xr = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
  check("Excel Summary shows the coordinator's completion sign-off", JSON.stringify(wb.getWorksheet("Summary").getSheetValues()).includes("Camp completed - data verified by TEST Camp Coordinator"));
  const coReopen = await call("camp-completion-actions.reopenCampCompletion", [{ campId: "cmp_testA", reason: "x" }], { cookie: S.coordinator, path: "/coordinator" });
  check("Only Super Admin can reopen a completed camp", !coReopen.executed || refused(coReopen));
  const saNoReason = await call("camp-completion-actions.reopenCampCompletion", [{ campId: "cmp_testA", reason: "" }], { cookie: S.superadmin, path: "/coordinator" });
  check("Reopening needs a reason", refused(saNoReason));
  const saReopen = await call("camp-completion-actions.reopenCampCompletion", [{ campId: "cmp_testA", reason: "TEST: late reports" }], { cookie: S.superadmin, path: "/coordinator" });
  check("Super Admin reopens the camp (logged)", saReopen.value?.success === true && (await dbq("select completed_at from camps where id='cmp_testA'"))[0]?.completed_at === null && (await dbq("select count(*)::int n from audit_logs where action='CAMP_COMPLETION_REOPENED'"))[0].n === 1, saReopen.value?.error);
}

// ---------------------------------------------------------------- SESSION REVOCATION
{
  const before = await call("auth-actions.getCurrentUserSummary", [], { cookie: S.auditor });
  await call("admin-actions.createOrUpdateUser", [{ name: "TEST Auditor", email: "auditor@test.vyora.local", role: "AUDITOR", isActive: false }], { cookie: S.superadmin });
  const after = await call("auth-actions.getCurrentUserSummary", [], { cookie: S.auditor });
  check("Deactivating a user ends their existing session immediately", before.value?.role === "AUDITOR" && (after.value === null || after.value === "$undefined"));
  const relogin = await login("auditor@test.vyora.local", pw("auditor@test.vyora.local"));
  check("Deactivated user cannot sign in", !relogin.cookie);
  await call("admin-actions.createOrUpdateUser", [{ name: "TEST Auditor", email: "auditor@test.vyora.local", role: "AUDITOR", isActive: true }], { cookie: S.superadmin });
}

// ---------------------------------------------------------------- DESKS ADDED IN SETTINGS (0017)
{
  const dentalInput = {
    name: "Dental Check-up",
    timing: "DURING",
    allowReport: true,
    staffMode: "EXISTING",
    operatorRoles: ["NURSE"],
    fields: [
      { label: "Caries present", type: "yesno", abnormalValues: ["Yes"] },
      { label: "Missing teeth", type: "number", unit: "teeth", normalMin: 0, normalMax: 2 },
      { label: "Gum condition", type: "select", options: ["Good", "Fair", "Poor"], abnormalValues: ["Poor"] },
    ],
  };
  const byNurse = await call("desk-actions.saveDesk", [dentalInput], { cookie: S.nurse, path: "/admin/desks" });
  check("A nurse cannot add a desk", refused(byNurse) || !byNurse.executed, byNurse.value?.error);
  // owner 04-12-2026: Admin may also add / edit desks (and samples)
  const byAdmin = await call("desk-actions.saveDesk", [{ ...dentalInput, name: "Admin Test Desk" }], { cookie: S.admin, path: "/admin/desks" });
  check("ADMIN can add a desk (owner 04-12-2026)", byAdmin.value?.success === true, byAdmin.value?.error);
  if (byAdmin.value?.desk?.code) await call("desk-actions.setDeskActive", [{ code: byAdmin.value.desk.code, active: false }], { cookie: S.admin, path: "/admin/desks" });

  const dental = await call("desk-actions.saveDesk", [dentalInput], { cookie: S.superadmin, path: "/admin/desks" });
  const D = dental.value?.desk?.code;
  check("Super Admin adds a desk without code (Dental)", dental.value?.success === true && D === "DESK_DENTAL_CHECK_UP", JSON.stringify(dental.value?.error ?? D));
  const dup = await call("desk-actions.saveDesk", [dentalInput], { cookie: S.superadmin, path: "/admin/desks" });
  check("A second desk with the same name is refused", refused(dup), dup.value?.error);
  const tmt = await call("desk-actions.saveDesk", [{ name: "TMT", timing: "POST", allowReport: true, staffMode: "NEW_ROLE", roleLabel: "TMT Technician", fields: [{ label: "METs achieved", type: "number" }] }], { cookie: S.superadmin, path: "/admin/desks" });
  const T = tmt.value?.desk?.code;
  check("Desk with its own new role (TMT Technician, post camp)", tmt.value?.success === true && T === "DESK_TMT", JSON.stringify(tmt.value?.error ?? T));
  const badDesk = await call("desk-actions.saveDesk", [{ name: "Empty", staffMode: "EXISTING", operatorRoles: [], allowReport: false }], { cookie: S.superadmin, path: "/admin/desks" });
  check("A desk with no staff and no entry is refused with reasons", refused(badDesk) && /staff/i.test(badDesk.value.error), badDesk.value?.error);

  const services = await call("admin-actions.getAdminServices", [], { cookie: S.superadmin, path: "/admin/services" });
  const srv = (Array.isArray(services.value) ? services.value : []).find((s) => s.code === "SRV_DESK_DENTAL_CHECK_UP");
  check("The desk gets its own test for client packages", srv?.station === D && srv?.mainCategory === "CUSTOM_DESKS", JSON.stringify(srv ?? null));

  // New-role login, pinned to its desk
  const mkTmt = await call("admin-actions.createOrUpdateUser", [{ name: "TEST TMT Tech", email: "tmt@test.vyora.local", password: "tmt-password-12345", role: "DESK_STAFF", assignedStation: T }], { cookie: S.superadmin, path: "/admin/users" });
  check("Super Admin creates a 'TMT Technician' login", mkTmt.value?.success === true, mkTmt.value?.error);
  const wrongDesk = await call("admin-actions.createOrUpdateUser", [{ name: "x", email: "deskx@test.vyora.local", password: "deskx-password-123", role: "DESK_STAFF", assignedStation: D }], { cookie: S.superadmin, path: "/admin/users" });
  check("A desk-staff login cannot be put on a desk run by existing staff", refused(wrongDesk), wrongDesk.value?.error);
  const tmtLogin = await login("tmt@test.vyora.local", "tmt-password-12345");
  S.tmt = tmtLogin.cookie;
  const mine = await call("desk-actions.myDesks", [], { cookie: S.tmt, path: "/desk" });
  check("Desk-staff login sees only its own desk", Array.isArray(mine.value) && mine.value.length === 1 && mine.value[0].code === T, JSON.stringify(mine.value));
  // 0027 (owner 03-12-2026): staff may be given any non-doctor desk, so desk PAGES open; the server still
  // refuses to show or save other desks' patients unless the Coordinator gave that desk.
  const tmtQueue = await call("clinical-actions.getStationEmployeesWithStatus", ["cmp_testA", "NURSING_STATION"], { cookie: S.tmt, path: "/nurse" });
  check("Desk-staff login cannot work other desks (not given by the Coordinator)", !Array.isArray(tmtQueue.value) || tmtQueue.value.length === 0, JSON.stringify(tmtQueue.value).slice(0, 120));
  const tmtOnDental = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA1", "cmp_testA", D], { cookie: S.tmt, path: "/desk" });
  check("Desk-staff login is refused at another desk", refused(tmtOnDental) || !tmtOnDental.executed, tmtOnDental.value?.error);
  const tmtArr = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA1", "cmp_testA", T], { cookie: S.tmt, path: "/desk" });
  check("Desk-staff login works at its own desk", tmtArr.value?.success === true, tmtArr.value?.error);

  // Existing staff (Nurse) at Dental
  const phleboOnDental = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA1", "cmp_testA", D], { cookie: S.phlebo, path: "/desk" });
  check("Staff not chosen for the desk are refused (phlebotomist at Dental)", refused(phleboOnDental) || !phleboOnDental.executed, phleboOnDental.value?.error);
  const arr = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA1", "cmp_testA", D], { cookie: S.nurse, path: "/desk" });
  check("Chosen staff mark arrival at the new desk", arr.value?.success === true && arr.value?.arrivalStatus === "ARRIVED", arr.value?.error);
  const badVal = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: D, serviceCode: "SRV_DESK_DENTAL_CHECK_UP", structuredData: { missingTeeth: "two", gumCondition: "Excellent" }, findingsSummary: "" }], { cookie: S.nurse, path: "/desk" });
  check("Desk fields are checked (number / pick-list)", refused(badVal) && /number/.test(badVal.value.error) && /listed options/.test(badVal.value.error), badVal.value?.error);
  const ok = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: D, serviceCode: "SRV_DESK_DENTAL_CHECK_UP", structuredData: { cariesPresent: "No", missingTeeth: "4", gumCondition: "Good", injected: "x" }, findingsSummary: "", isAbnormal: false }], { cookie: S.nurse, path: "/desk" });
  check("Nurse saves the Dental result", ok.value?.success === true, ok.value?.error);
  const rec = await call("diagnostic-actions.getStationRecord", ["emp_testA1", "cmp_testA", D], { cookie: S.nurse, path: "/desk" });
  const r = rec.value?.record;
  check("Out-of-range value flags the result abnormal automatically", r?.isAbnormal === true && JSON.stringify(r?.abnormalKeys) === JSON.stringify(["missingTeeth"]), JSON.stringify(r?.abnormalKeys));
  check("Only the desk's own fields are stored", Boolean(r) && !("injected" in (r.structuredData ?? {})) && r.structuredData?.cariesPresent === "No", JSON.stringify(r?.structuredData));
  const again = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: "emp_testA1", campId: "cmp_testA", station: D, serviceCode: "SRV_DESK_DENTAL_CHECK_UP", structuredData: { cariesPresent: "No" }, findingsSummary: "x" }], { cookie: S.nurse, path: "/desk" });
  check("A saved desk entry is locked", refused(again) && /LOCKED/.test(again.value.error), again.value?.error);
  const unknownDesk = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA1", "cmp_testA", "DESK_NOPE"], { cookie: S.superadmin, path: "/desk" });
  check("An unknown desk code is refused", refused(unknownDesk), unknownDesk.value?.error);

  // Post-camp desk never counts as ESCAPED; board shows the desk name
  const board = await call("exit-actions.getLiveStationBoard", ["cmp_testA"], { cookie: S.coordinator, path: "/coordinator" });
  const stations = board.value?.board?.stations ?? board.value?.stations ?? [];
  const tmtRow = stations.find((s) => s.station === T);
  check("Coordinator board shows the new desk by name; post-camp desk marked POST-CAMP", tmtRow?.name === "TMT" && tmtRow?.postCamp === true, JSON.stringify(tmtRow ?? board.value ?? null).slice(0, 200));

  // Switch off: no new entries, old record still readable
  const off = await call("desk-actions.setDeskActive", [{ code: D, active: false }], { cookie: S.superadmin, path: "/admin/desks" });
  const afterOff = await call("diagnostic-actions.markDiagnosticArrived", ["emp_testA2", "cmp_testA", D], { cookie: S.nurse, path: "/desk" });
  check("Switched-off desk takes no new entries", off.value?.success === true && refused(afterOff), afterOff.value?.error);
  const oldRec = await call("diagnostic-actions.getStationRecord", ["emp_testA1", "cmp_testA", D], { cookie: S.officedoctor, path: "/diagnostics" });
  check("Old results of a switched-off desk stay readable for the Office Doctor", oldRec.value?.record?.isAbnormal === true, JSON.stringify(oldRec.value ?? null).slice(0, 160));
  await call("desk-actions.setDeskActive", [{ code: D, active: true }], { cookie: S.superadmin, path: "/admin/desks" });
}

// ---------------------------------------------------------------- ADDED DESK: FULL CAMP FLOW (checkpoint 2)
{
  const plain = (h) => h.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const D = "DESK_DENTAL_CHECK_UP";
  const srvId = (await dbq("select id from services where code='SRV_DESK_DENTAL_CHECK_UP'"))[0]?.id;
  const w = await call("reception-actions.registerWalkInEmployeeAndCheckIn", [{ campId: "cmp_testA", fullName: "Dental Flow Person", age: 40, gender: "MALE", heightCm: "170", weightKg: "70", assignedServiceIds: [srvId] }], { cookie: S.reception, path: "/reception" });
  const E = w.value?.employeeId;
  check("Check-in with the desk's test in the package", w.value?.success === true && Boolean(E), w.value?.error);
  const row = (await dbq("select station, arrival_status from station_checklist where employee_id=$1", [E])).map((r) => r.station);
  check("Check-in creates the new desk's queue entry", row.includes(D), row.join(","));
  const q = await call("diagnostic-actions.getStationQueue", ["cmp_testA", D], { cookie: S.nurse, path: "/desk" });
  check("The person appears in the new desk's list", Array.isArray(q.value) && q.value.some((x) => x.employeeId === E));

  const exitBefore = await call("exit-actions.findVisitsForExit", ["cmp_testA", "Dental Flow"], { cookie: S.reception, path: "/exit" });
  const v = (exitBefore.value ?? [])[0];
  const deskSt = v?.stations?.find((s) => s.station === D);
  check("Exit desk shows the desk by name and as pending (during camp)", deskSt?.name === "Dental Check-up" && v.pending.includes(D), JSON.stringify(deskSt ?? v ?? null).slice(0, 160));

  await call("diagnostic-actions.markDiagnosticArrived", [E, "cmp_testA", D], { cookie: S.nurse, path: "/desk" });
  const saved = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: E, campId: "cmp_testA", station: D, serviceCode: "SRV_DESK_DENTAL_CHECK_UP", structuredData: { cariesPresent: "Yes", missingTeeth: "1", gumCondition: "Good" }, findingsSummary: "Advised dental visit" }], { cookie: S.nurse, path: "/desk" });
  check("Desk result saved in the flow", saved.value?.success === true, saved.value?.error);
  const exitAfter = await call("exit-actions.findVisitsForExit", ["cmp_testA", "Dental Flow"], { cookie: S.reception, path: "/exit" });
  check("After the desk is done it is no longer pending at exit", !(exitAfter.value?.[0]?.pending ?? [D]).includes(D));

  const sum = plain(await (await fetch(baseUrl + `/print/summary?camp=cmp_testA&ids=${E}&lh=1&signed=0`, { headers: { Cookie: S.officedoctor } })).text());
  check("A4 summary shows the desk result with abnormal answers marked", sum.includes("Dental Check-up") && sum.includes("Caries present: Yes (abnormal)") && sum.includes("Advised dental visit"), sum.slice(sum.indexOf("Dental") - 40, sum.indexOf("Dental") + 160));
  const card = plain(await (await fetch(baseUrl + `/print/card?camp=cmp_testA&ids=${E}&layout=a4&signed=0`, { headers: { Cookie: S.officedoctor } })).text());
  check("Health card shows the desk with its abnormal answer", card.includes("Dental Check-up") && card.includes("Caries present Yes"), card.slice(card.indexOf("Dental") - 20, card.indexOf("Dental") + 80));

  const ExcelJS = require("exceljs");
  const xr = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
  const master = wb.getWorksheet("Master_All_Data");
  const heads = master.getRow(3).values.map((x) => String(x ?? ""));
  const statusCol = heads.indexOf("Dental Check-up");
  const resultCol = heads.indexOf("Dental Check-up result");
  let found = null;
  master.eachRow((r, i) => {
    if (i > 3 && String(r.getCell(4).value) === "Dental Flow Person") found = r;
  });
  check("Client Excel: desk status + result columns", statusCol > 0 && resultCol > 0 && String(found?.getCell(statusCol).value) === "Done" && String(found?.getCell(resultCol).value).includes("Caries present: Yes"), `${statusCol} ${resultCol} ${found ? String(found.getCell(resultCol).value) : "row missing"}`);
  const summarySheet = JSON.stringify(wb.getWorksheet("Summary").getSheetValues());
  check("Client Excel summary counts the desk", summarySheet.includes("Dental Check-up"));

  const dossier = await call("diagnostic-actions.getEmployeeFullDossier", [E, "cmp_testA"], { cookie: S.officedoctor, path: "/doctor/office" });
  const dd = (dossier.value?.diagnostics ?? []).find((x) => x.station === D);
  check("Office Doctor receives the desk result", dd?.isAbnormal === true && dd?.structuredData?.cariesPresent === "Yes", JSON.stringify(dd ?? null).slice(0, 120));

  // Specialist settings now list desks that take reports
  const spec = await call("specialist-actions.getSpecialistConfig", [], { cookie: S.superadmin, path: "/admin/settings" });
  check("Specialist settings list the new desks that take reports", (spec.value?.stations ?? []).some((s) => s.station === D && s.label === "Dental Check-up"));
  const cfg = spec.value?.config ?? { specialties: ["-"], rules: [] };
  const saveSpec = await call("specialist-actions.saveSpecialistConfig", [{ ...cfg, rules: [...cfg.rules, { station: D, specialty: cfg.specialties[0], position: "bottom-right" }] }], { cookie: S.superadmin, path: "/admin/settings" });
  const spec2 = await call("specialist-actions.getSpecialistConfig", [], { cookie: S.superadmin, path: "/admin/settings" });
  check("A specialist rule can be set for a new desk", saveSpec.value?.success === true && spec2.value?.config?.rules?.some((r) => r.station === D), saveSpec.value?.error);
  // tidy: remove the rule again so later checks are unaffected
  if (spec2.value?.config) await call("specialist-actions.saveSpecialistConfig", [{ ...spec2.value.config, rules: spec2.value.config.rules.filter((r) => r.station !== D) }], { cookie: S.superadmin, path: "/admin/settings" });

  // Desk-staff login shows its own role name
  const me = await call("auth-actions.getCurrentUserSummary", [], { cookie: S.tmt, path: "/desk" });
  check("Desk-staff login shows its role name (TMT Technician)", me.value?.roleLabel === "TMT Technician", JSON.stringify(me.value));
}

// ---------------------------------------------------------------- SAMPLES ADDED IN SETTINGS (0018)
{
  const lab = (await dbq("select id, code from services where station='PATHOLOGY_LAB' and is_active order by code limit 1"))[0];
  const byNurse = await call("sample-actions.saveSamples", [{ samples: [{ name: "Stool", mode: "DROP_SCAN", serviceCodes: [lab.code] }] }], { cookie: S.nurse, path: "/admin/desks" });
  check("Only Super Admin can change the samples list", refused(byNurse) || !byNurse.executed, byNurse.value?.error);
  const dupBlood = await call("sample-actions.saveSamples", [{ samples: [{ name: "Blood", mode: "AT_DESK", serviceCodes: [] }] }], { cookie: S.superadmin, path: "/admin/desks" });
  check("Blood / Urine cannot be added again (built in)", refused(dupBlood), dupBlood.value?.error);
  const saved = await call("sample-actions.saveSamples", [{ samples: [{ name: "Stool", mode: "DROP_SCAN", serviceCodes: [lab.code] }] }], { cookie: S.superadmin, path: "/admin/desks" });
  check("Super Admin adds a Stool sample for a lab test", saved.value?.success === true && saved.value.config.samples[0]?.key === "stool", saved.value?.error);

  const w = await call("reception-actions.registerWalkInEmployeeAndCheckIn", [{ campId: "cmp_testA", fullName: "Stool Flow Person", age: 35, gender: "FEMALE", heightCm: "160", weightKg: "60", assignedServiceIds: [lab.id] }], { cookie: S.reception, path: "/reception" });
  const E = w.value?.employeeId;
  const list = await call("clinical-actions.getStationEmployeesWithStatus", ["cmp_testA", "PHLEBOTOMY"], { cookie: S.phlebo, path: "/phlebotomy" });
  const row = (list.value ?? []).find((x) => x.id === E);
  check("Phlebotomy asks for Stool only for patients whose package needs it", JSON.stringify(row?.neededSamples) === JSON.stringify(["stool"]) && JSON.stringify((list.value ?? []).find((x) => x.id === "emp_testA2")?.neededSamples ?? []) === "[]", JSON.stringify(row?.neededSamples));

  await call("clinical-actions.toggleEmployeeArrivalAtStation", [{ employeeId: E, campId: "cmp_testA", station: "PHLEBOTOMY" }], { cookie: S.phlebo, path: "/phlebotomy" });
  const col = await call("clinical-actions.submitPhlebotomyCollection", [{ employeeId: E, campId: "cmp_testA", scannedBarcode: "900000002", bloodCollected: true, urineCollected: true, extraSamples: { stool: false, unknownSample: true } }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Blood + urine without the needed Stool is not complete yet", col.value?.success === true && col.value?.fullySecured === false, JSON.stringify(col.value));
  const notNeeded = await call("clinical-actions.lookupAndVerifySampleByBarcode", [{ campId: "cmp_testA", scannedBarcode: "900000001", markSample: "stool" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Scanning Stool for someone who does not need it is refused", refused(notNeeded) && /does not need/.test(notNeeded.value.error), notNeeded.value?.error);
  const drop = await call("clinical-actions.lookupAndVerifySampleByBarcode", [{ campId: "cmp_testA", scannedBarcode: "900000002", markSample: "stool" }], { cookie: S.phlebo, path: "/phlebotomy" });
  const chk = (await dbq("select arrival_status s from station_checklist where employee_id=$1 and station='PHLEBOTOMY'", [E]))[0]?.s;
  check("Scan-to-verify the dropped Stool completes Phlebotomy", drop.value?.sampleUpdated === true && chk === "COMPLETED", `${JSON.stringify(drop.value?.error ?? drop.value?.sampleUpdated)} ${chk}`);
  const again = await call("clinical-actions.lookupAndVerifySampleByBarcode", [{ campId: "cmp_testA", scannedBarcode: "900000002", markSample: "stool" }], { cookie: S.phlebo, path: "/phlebotomy" });
  check("Scanning the same Stool again is reported, not counted twice", again.value?.success === true && again.value?.sampleUpdated === false);
  const stored = (await dbq("select extra_samples x from employees where id=$1", [E]))[0]?.x ?? {};
  check("Only known samples are stored (unknown keys dropped)", Boolean(stored.stool) && !("unknownSample" in stored), JSON.stringify(stored));

  const ExcelJS = require("exceljs");
  const xr = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
  check("Client Excel headcount counts the Stool samples", JSON.stringify(wb.getWorksheet("Summary").getSheetValues()).includes("Stool Sample Collection"));
}

// ---------------------------------------------------------------- LISTS & CONTENT (Super Admin edits everything)
{
  const plain = (h) => h.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  const cur = (await call("cms-actions.getCms", [], { cookie: S.superadmin, path: "/admin/content" })).value;
  check("Lists & Content loads with the built-in defaults", cur?.texts?.summaryTitle === "MEDICAL EXAMINATION REPORT" && cur?.comorbidities?.includes("Diabetes"), JSON.stringify(cur?.texts ?? null));
  const edited = {
    ...cur,
    comorbidities: [...cur.comorbidities, "Anaemia"],
    fitnessLabels: { ...cur.fitnessLabels, FIT: "FIT FOR DUTY" },
    texts: { ...cur.texts, summaryTitle: "PERIODIC HEALTH CHECK REPORT" },
    stationNames: { ...cur.stationNames, CHEST_XRAY: { label: "Chest X-Ray PA", short: "CXR" } },
  };
  const byNurse = await call("cms-actions.saveCms", [edited], { cookie: S.nurse, path: "/admin/content" });
  check("Only Super Admin can change lists & content (nurse refused)", refused(byNurse) || !byNurse.executed, byNurse.value?.error);
  const byAdmin = await call("cms-actions.saveCms", [edited], { cookie: S.admin, path: "/admin/content" });
  check("…ADMIN refused too (Super Admin only)", refused(byAdmin) || !byAdmin.executed, byAdmin.value?.error);
  const saved = await call("cms-actions.saveCms", [edited], { cookie: S.superadmin, path: "/admin/content" });
  check("Super Admin saves; the response lists what changed", saved.value?.success === true && saved.value.changes.includes("Co-morbidities: added Anaemia"), JSON.stringify(saved.value?.changes ?? saved.value));
  const same = await call("cms-actions.saveCms", [edited], { cookie: S.superadmin, path: "/admin/content" });
  check("Saving without a change is refused (no empty log entries)", refused(same) && /Nothing changed/.test(same.value.error));

  const lists = await call("clinical-actions.getClinicalLists", [], { cookie: S.fielddoctor, path: "/doctor/field" });
  check("Field Doctor list shows the new co-morbidity", lists.value?.comorbidities?.includes("Anaemia"), JSON.stringify(lists.value?.comorbidities));
  const sum = plain(await (await fetch(baseUrl + "/print/summary?camp=cmp_testA&ids=emp_testA2&lh=1", { headers: { Cookie: S.officedoctor } })).text());
  check("Printed summary uses the new title, fitness name and desk name", sum.includes("PERIODIC HEALTH CHECK REPORT") && sum.includes("FIT FOR DUTY") && sum.includes("Chest X-Ray PA"), sum.slice(0, 200));
  const card = plain(await (await fetch(baseUrl + "/print/card?camp=cmp_testA&ids=emp_testA2&layout=a4", { headers: { Cookie: S.officedoctor } })).text());
  check("Health card uses the short desk name", card.includes("CXR"));
  const ExcelJS = require("exceljs");
  const xr = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
  check("Client Excel uses the new fitness name", JSON.stringify(wb.getWorksheet("Fitness_Categorized").getSheetValues()).includes("FIT FOR DUTY"));

  const hist = await call("cms-actions.getSettingsHistory", [{ group: "settings" }], { cookie: S.superadmin, path: "/admin/content" });
  const row = (hist.value ?? []).find((r) => r.action === "CMS_CONTENT_UPDATED");
  check("Change history records who changed what (with before / after)", row?.userName === "TEST Super Admin" && row?.newState?.changes?.length > 0 && Boolean(row?.previousState), JSON.stringify(row ?? null).slice(0, 160));
  const histNurse = await call("cms-actions.getSettingsHistory", [{ group: "settings" }], { cookie: S.nurse, path: "/admin/content" });
  check("Change history is Super Admin only", !histNurse.executed || (Array.isArray(histNurse.value) && histNurse.value.length === 0));
  const staffHist = await call("cms-actions.getSettingsHistory", [{ group: "staff" }], { cookie: S.superadmin, path: "/admin/content" });
  check("Staff change history never shows password data", Array.isArray(staffHist.value) && staffHist.value.length > 0 && !/password|hash/i.test(JSON.stringify(staffHist.value)));

  // put the defaults back so nothing else is affected
  await call("cms-actions.saveCms", [cur], { cookie: S.superadmin, path: "/admin/content" });
}

// ---------------------------------------------------------------- CLIENT EXCEL LAYOUT (Super Admin)
{
  const def = (await call("cms-actions.getExcelLayout", [], { cookie: S.superadmin, path: "/admin/content" })).value;
  check("Excel layout loads (standard 5 sheets)", def?.sheets?.length === 5 && def.master.some((c) => c.id === "@labValues"));
  const edited = {
    sheets: def.sheets.map((s) => (s.id === "summary" ? { ...s, name: "Camp Summary" } : s.id === "lab" ? { ...s, on: false } : s)),
    master: [
      { id: "name", on: true, label: "Name of Employee" },
      ...def.master.filter((c) => c.id !== "name").map((c) => (c.id === "phone" ? { ...c, on: false } : c)),
    ],
  };
  const byNurse = await call("cms-actions.saveExcelLayout", [edited], { cookie: S.nurse, path: "/admin/content" });
  check("Only Super Admin can change the Excel layout", refused(byNurse) || !byNurse.executed, byNurse.value?.error);
  const saved = await call("cms-actions.saveExcelLayout", [edited], { cookie: S.superadmin, path: "/admin/content" });
  check("Super Admin saves the Excel layout; changes listed", saved.value?.success === true && saved.value.changes.includes("Column Contact No: hidden") && saved.value.changes.includes("Column order changed"), JSON.stringify(saved.value?.changes ?? saved.value));

  const ExcelJS = require("exceljs");
  const xr = await fetch(baseUrl + "/api/reports/camp-excel?camp=cmp_testA", { headers: { Cookie: S.coordinator } });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
  const names = wb.worksheets.map((w) => w.name);
  check("Excel follows the layout: renamed sheet, Lab sheet off", names.filter((n) => n !== "Test_Counts").join(",") === "Camp Summary,Fitness_Categorized,Master_All_Data,Doctor_Examination", names.join(","));
  const heads = wb.getWorksheet("Master_All_Data").getRow(3).values.filter(Boolean).map(String);
  check("Master columns follow the layout (renamed first column, phone hidden, lab values kept)", heads[0] === "Name of Employee" && !heads.includes("Contact No") && heads.includes("Hb"), heads.slice(0, 6).join(","));
  const hist = await call("cms-actions.getSettingsHistory", [{ group: "settings" }], { cookie: S.superadmin, path: "/admin/content" });
  check("Excel layout change is in the change history", (hist.value ?? []).some((r) => r.action === "EXCEL_LAYOUT_UPDATED" && r.newState?.changes?.length));
  // back to the standard layout
  await call("cms-actions.saveExcelLayout", [def], { cookie: S.superadmin, path: "/admin/content" });
}

// ---------------------------------------------------------------- EMAIL REPORTS TO CLIENT + SECURE LINK
{
  await dbq("update clients set email='hr@clienta.example' where id='cli_testA'");
  const panel = await call("email-actions.getCampEmailPanel", ["cmp_testA"], { cookie: S.coordinator, path: "/coordinator" });
  const p = panel.value;
  check("Email panel: recipients from Client Manager, counts, 'not set up' shown", p?.ok === true && p.recipients.includes("hr@clienta.example") && p.signed >= 1 && p.configured === false, JSON.stringify(p ?? null).slice(0, 200));
  const byNurse = await call("email-actions.sendCampReportsEmail", [{ campId: "cmp_testA", kind: "FULL", recipients: ["x@y.example"] }], { cookie: S.nurse, path: "/coordinator" });
  check("Only Coordinator / Super Admin can email reports", refused(byNurse) || !byNurse.executed, byNurse.value?.error);
  const byHr = await call("email-actions.sendCampReportsEmail", [{ campId: "cmp_testA", kind: "FULL", recipients: ["x@y.example"] }], { cookie: S["hr-a"], path: "/coordinator" });
  check("Client HR cannot send report emails", refused(byHr) || !byHr.executed, byHr.value?.error);
  const badEmail = await call("email-actions.sendCampReportsEmail", [{ campId: "cmp_testA", kind: "FULL", recipients: ["not-an-email"] }], { cookie: S.coordinator, path: "/coordinator" });
  check("Invalid email address is refused", refused(badEmail) && /valid email/.test(badEmail.value.error), badEmail.value?.error);

  const sent = await call("email-actions.sendCampReportsEmail", [{ campId: "cmp_testA", kind: "FULL", recipients: ["hr@clienta.example", "safety@clienta.example"] }], { cookie: S.coordinator, path: "/coordinator" });
  const link = sent.value?.link ?? "";
  const token = link.split("/r/")[1] ?? "";
  check("Email prepared + logged as 'not set up' (no mail settings) and a secure link is made", sent.value?.success === true && sent.value.status === "NOT_CONFIGURED" && token.length > 20, JSON.stringify(sent.value).slice(0, 200));
  const ob = (await dbq("select status, recipients, body, attachments, link_id from email_outbox where id=$1", [sent.value?.emailId]))[0];
  check("Email log keeps recipients + Excel attachment but never the working link", ob?.status === "NOT_CONFIGURED" && ob.recipients.length === 2 && ob.attachments[0]?.name?.endsWith(".xlsx") && !ob.body.includes(token) && ob.body.includes(ob.link_id), JSON.stringify(ob ?? null).slice(0, 200));
  const lk = (await dbq("select token_hash from report_links where id=$1", [ob?.link_id]))[0];
  check("Only a hash of the link token is stored", Boolean(lk) && lk.token_hash !== token && lk.token_hash.length === 64);

  const page = await fetch(baseUrl + "/r/" + token, { redirect: "manual" });
  const pageText = await page.text();
  check("Client opens the link without logging in", page.status === 200 && pageText.includes("TEST Client A") && pageText.includes("Download all employee reports"), String(page.status));
  const xl = await fetch(baseUrl + `/api/public/report-link/${token}/excel`);
  check("…downloads the latest Excel without logging in", xl.status === 200 && /spreadsheetml/.test(xl.headers.get("content-type") || ""), String(xl.status));
  const zr = await fetch(baseUrl + `/api/public/report-link/${token}/pdfs`);
  const zbuf = Buffer.from(await zr.arrayBuffer());
  const JSZip = require("jszip");
  const z = zr.status === 200 ? await JSZip.loadAsync(zbuf) : null;
  const signedN = (await dbq("select count(*)::int n from doctor_reviews r join employees e on e.id=r.employee_id where e.camp_id='cmp_testA' and r.is_signed"))[0].n;
  check("…downloads a ZIP with one PDF per signed employee (built now)", z && Object.keys(z.files).length === signedN, `${zr.status} ${z ? Object.keys(z.files).length : 0} vs ${signedN}`);
  const dl = (await dbq("select download_count from report_links where id=$1", [ob?.link_id]))[0];
  check("Link downloads are counted and logged", dl?.download_count === 2);

  const wrong = await fetch(baseUrl + "/r/" + "x".repeat(43));
  check("A wrong link shows 'not valid' and gives no data", (await wrong.text()).includes("Link not valid"));
  const wrongXl = await fetch(baseUrl + `/api/public/report-link/${"y".repeat(43)}/excel`);
  check("…and its download is refused", wrongXl.status === 404);
  const passAbuse = await fetch(baseUrl + "/print/summary?camp=cmp_testA", { redirect: "manual", headers: { Cookie: "ohc_print=forged.token.value" } });
  check("A forged print pass does not open the summary page", passAbuse.status >= 300 && passAbuse.status < 400);

  const upd = await call("email-actions.sendCampReportsEmail", [{ campId: "cmp_testA", kind: "UPDATE", recipients: ["hr@clienta.example"] }], { cookie: S.coordinator, path: "/coordinator" });
  check("'Send update' with nothing newly signed is refused", refused(upd) && /No newly signed/.test(upd.value.error), upd.value?.error);
  const rv = await call("email-actions.revokeReportLink", [{ linkId: ob?.link_id }], { cookie: S.coordinator, path: "/coordinator" });
  const after = await fetch(baseUrl + `/api/public/report-link/${token}/excel`);
  check("Stopping a link makes it stop working", rv.value?.success === true && after.status === 404, String(after.status));
}

// ---------------------------------------------------------------- AUDIT TRAIL
{
  const logs = await call("admin-actions.getFilteredAuditLogs", [{ filterType: "ALL" }], { cookie: S.superadmin });
  const rows = Array.isArray(logs.value) ? logs.value : [];
  const actionsSeen = new Set(rows.map((r) => r.action));
  for (const a of ["LOGIN_SUCCESS", "RECEPTION_CHECKIN", "NURSE_VITALS_RECORDED", "PHLEBOTOMY_COLLECTION_SAVED", "FIELD_DOCTOR_VITALS_REWRITE", "FIELD_DOCTOR_EXAM_RECORDED", "FITNESS_REVIEW_SIGNED", "FITNESS_REVIEW_AMENDED", "SECURITY_LOCKOUT_TRIGGERED", "USER_UPDATED", "SIGNED_REPORT_REOPENED", "NURSE_VITALS_CORRECTED"]) {
    check(`Audit log records ${a}`, actionsSeen.has(a));
  }
  const amended = rows.find((r) => r.action === "FITNESS_REVIEW_AMENDED");
  check("Amendment audit keeps the PREVIOUS signed review", amended?.previousState?.fitnessStatus === "FIT", amended?.previousState?.fitnessStatus);
  const rewrite = rows.find((r) => r.action === "FIELD_DOCTOR_VITALS_REWRITE");
  check("Doctor vitals rewrite keeps nurse originals + reason", rewrite?.previousState?.nurseBpSystolic === "120" && rewrite?.newState?.reason === "Re-measured after rest");
  const nurseRec = rows.find((r) => r.action === "NURSE_VITALS_RECORDED");
  check("Audit entries carry the real actor (not a spoofed name)", nurseRec?.userId === "usr_t_nurse");
  check("Audit entries carry IP / user agent", Boolean(nurseRec?.userAgent));
}

console.log(results.join("\n"));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
