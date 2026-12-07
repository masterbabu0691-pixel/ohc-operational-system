// Package change → running camp (04-12-2026) – end-to-end on the TEST database. Synthetic data only.
// Usage: TEST_ENV_FILE=.env.ci node package-update-e2e.mjs <root> <credsFile> [baseUrl]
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
const sorted = (x) => JSON.stringify([...(x ?? [])].sort());
const sa = await login("superadmin@test.vyora.local"), coord = await login("coordinator@test.vyora.local"), rec = await login("reception@test.vyora.local"), nurse = await login("nurse@test.vyora.local");

// package of client A before: vitals, vision, cbc, doctor exam (everyone); ECG not in it
const BASE = ["srv_vitals", "srv_vision", "srv_cbc", "srv_doctor_exam"];
await q(`update client_packages set active_service_ids=$1::jsonb, optional_service_ids='[]'::jsonb where id='pkg_testA'`, [JSON.stringify(BASE)]);
for (const c of ["cmp_pk1", "cmp_pk2"]) { for (const t of ["visit_test_changes", "station_checklist"]) await q(`delete from ${t} where camp_id=$1`, [c]); await q(`delete from employees where camp_id=$1`, [c]); await q(`delete from camps where id=$1`, [c]); }
const snapRow = (await q(`select config_snapshot from camps where id='cmp_testA'`))[0].config_snapshot;
const svc = await q(`select id, code, name, main_category "mainCategory", sub_category "subCategory", station, schema_definition "schemaDefinition", is_active "isActive" from services where id = any($1)`, [BASE]);
for (const c of ["cmp_pk1", "cmp_pk2"])
  await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at) values ($1,'cli_testA','pkg_testA',$1,'X', current_date, current_date, 'ACTIVE', $2::jsonb, now())`, [c, JSON.stringify({ ...snapRow, packageId: "pkg_testA", serviceIds: BASE, optionalServiceIds: [], services: svc })]);
await wait(1000);
const people = (camp, p) => [
  { empCode: `${p}-PRE`, fullName: `${p} Pre Registered`, gender: "MALE", age: 30 },
  { empCode: `${p}-ON`, fullName: `${p} On Site`, gender: "MALE", age: 31 },
  { empCode: `${p}-OUT`, fullName: `${p} Already Left`, gender: "MALE", age: 32 },
  { empCode: `${p}-OWN`, fullName: `${p} Own List`, gender: "MALE", age: 33, serviceIds: ["srv_vitals", "srv_vision", "srv_doctor_exam"], onlyListed: true },
];
for (const [c, p] of [["cmp_pk1", "PK1"], ["cmp_pk2", "PK2"]]) {
  await q(`update users set extra_permissions='["converter"]'::jsonb where id='usr_t_coord'`);
}
await wait(16000);
const id = async (c, code) => (await q(`select id from employees where camp_id=$1 and emp_code=$2`, [c, code]))[0]?.id;
for (const [c, p] of [["cmp_pk1", "PK1"], ["cmp_pk2", "PK2"]]) {
  const r = await call("camp-actions.bulkUploadEmployees", [c, "cli_testA", people(c, p), { fromConverter: true }], coord, "/camps/converter");
  if (!r.value?.success) console.log("import failed", JSON.stringify(r.value));
  for (const who of ["ON", "OUT"]) await call("clinical-actions.receptionCheckIn", [{ employeeId: await id(c, `${p}-${who}`), campId: c, heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
  await call("exit-actions.confirmExit", [{ employeeId: await id(c, `${p}-OUT`), campId: c, reason: "left" }], rec, "/exit");
}

// the Super Admin changes the package: ECG added for everyone, Vision removed
await q(`update client_packages set active_service_ids=$1::jsonb where id='pkg_testA'`, [JSON.stringify(["srv_vitals", "srv_cbc", "srv_doctor_exam", "srv_ecg"])]);
let r = await call("camp-package-actions.getCampPackageDiff", ["cmp_pk1"], coord, "/coordinator");
check("Coordinator sees the change: + ECG for everyone, – Vision", r.value?.diff?.addedForEveryone?.map((x) => x.id).join() === "srv_ecg" && r.value?.diff?.removed?.map((x) => x.id).join() === "srv_vision", JSON.stringify(r.value));
r = await call("camp-package-actions.getClientRunningCampDiffs", ["cli_testA"], sa, "/clients");
check("Client Manager lists both running camps that differ", (r.value?.camps ?? []).filter((c) => c.campId.startsWith("cmp_pk")).length === 2, JSON.stringify(r.value).slice(0, 200));
r = await call("camp-package-actions.applyCampPackage", [{ campId: "cmp_pk1", scope: "upcoming_onsite" }], nurse, "/coordinator");
check("A nurse cannot apply package changes", r.value?.success !== true);

// camp 1: not checked in + on site
r = await call("camp-package-actions.applyCampPackage", [{ campId: "cmp_pk1", scope: "upcoming_onsite" }], coord, "/coordinator");
check("Coordinator applies to camp 1 (not checked in + on site)", r.value?.success === true, JSON.stringify(r.value));
const desks = async (c, code) => (await q(`select station from station_checklist where employee_id=$1 and camp_id=$2`, [await id(c, code), c])).map((x) => x.station);
const tests = async (c, code) => (await q(`select assigned_service_ids a from employees where id=$1`, [await id(c, code)]))[0]?.a;
const snap1 = (await q(`select config_snapshot->'serviceIds' s from camps where id='cmp_pk1'`))[0].s;
check("Camp 1's test list = the package now", sorted(snap1) === sorted(["srv_vitals", "srv_cbc", "srv_doctor_exam", "srv_ecg"]), JSON.stringify(snap1));
check("On-site person got the ECG desk (pending)", (await desks("cmp_pk1", "PK1-ON")).includes("ECG"), JSON.stringify(await desks("cmp_pk1", "PK1-ON")));
check("…and their pending Vision desk went away", !(await desks("cmp_pk1", "PK1-ON")).includes("VISION_SCREENING"), JSON.stringify(await desks("cmp_pk1", "PK1-ON")));
check("Person who already left is NOT changed (no ECG)", !(await desks("cmp_pk1", "PK1-OUT")).includes("ECG") && !(await tests("cmp_pk1", "PK1-OUT") ?? []).includes("srv_ecg"), JSON.stringify([await desks("cmp_pk1", "PK1-OUT"), await tests("cmp_pk1", "PK1-OUT")]));
// 0030 switches the old combined doctor card off; an import never gives anyone a switched-off test.
const docOn = (await q(`select is_active from services where id='srv_doctor_exam'`))[0]?.is_active;
check("Own-list person: + ECG, – Vision", sorted(await tests("cmp_pk1", "PK1-OWN")) === sorted(["srv_vitals", ...(docOn ? ["srv_doctor_exam"] : []), "srv_ecg"]), JSON.stringify(await tests("cmp_pk1", "PK1-OWN")));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: await id("cmp_pk1", "PK1-PRE"), campId: "cmp_pk1", heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
check("Not-yet-checked-in person gets ECG at check-in", (await desks("cmp_pk1", "PK1-PRE")).includes("ECG"), JSON.stringify([r.value, await desks("cmp_pk1", "PK1-PRE")]));
const logged = (await q(`select count(*)::int n from visit_test_changes where camp_id='cmp_pk1' and source='PACKAGE_UPDATE'`))[0].n;
check("Every change is logged (source: package update)", logged >= 3, String(logged));
r = await call("camp-package-actions.getCampPackageDiff", ["cmp_pk1"], coord, "/coordinator");
check("After applying, camp 1 shows no difference any more", r.value?.diff?.changed === false, JSON.stringify(r.value));

// camp 2: only people already checked in
r = await call("camp-package-actions.applyCampPackage", [{ campId: "cmp_pk2", scope: "past_only" }], sa, "/coordinator");
check("Super Admin applies to camp 2 (only people already checked in)", r.value?.success === true, JSON.stringify(r.value));
check("Camp 2: on-site and already-left people got ECG", (await desks("cmp_pk2", "PK2-ON")).includes("ECG") && (await desks("cmp_pk2", "PK2-OUT")).includes("ECG"), JSON.stringify([await desks("cmp_pk2", "PK2-ON"), await desks("cmp_pk2", "PK2-OUT")]));
r = await call("clinical-actions.receptionCheckIn", [{ employeeId: await id("cmp_pk2", "PK2-PRE"), campId: "cmp_pk2", heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
check("Camp 2: a person checking in later does NOT get ECG", !(await desks("cmp_pk2", "PK2-PRE")).includes("ECG"), JSON.stringify(await desks("cmp_pk2", "PK2-PRE")));
await q(`update camps set completed_at=now() where id='cmp_pk2'`);
await q(`update client_packages set active_service_ids=$1::jsonb where id='pkg_testA'`, [JSON.stringify(BASE)]);
await wait(1500);
r = await call("camp-package-actions.applyCampPackage", [{ campId: "cmp_pk2", scope: "everyone" }], sa, "/coordinator");
check("A completed camp is never changed", r.value?.success === false && /completed/i.test(r.value?.error ?? ""), JSON.stringify(r.value));

// ---- Desks & Samples: Admin edits desks; required report + named upload fields (04-12-2026)
const admin = await login("admin@test.vyora.local");
let ld = await call("desk-actions.listDesks", [], admin, "/admin/desks");
check("Admin may edit desks now", ld.value?.canEdit === true, JSON.stringify(ld.value).slice(0, 120));
r = await call("desk-actions.saveDesk", [{ name: "Dental Photo Desk", staffMode: "EXISTING", operatorRoles: ["NURSE"], timing: "DURING", reportMode: "photo", reportRequired: true,
  fields: [{ label: "Signed consent", type: "upload", uploadMode: "any", required: true }, { label: "Caries present", type: "yesno" }] }], admin, "/admin/desks");
check("Admin creates a desk: camera photo required + 'Signed consent' upload field", r.value?.success === true, JSON.stringify(r.value));
ld = await call("desk-actions.listDesks", [], admin, "/admin/desks");
const dd = (ld.value?.desks ?? []).find((d) => d.name === "Dental Photo Desk");
check("Desk saved with the new upload settings", dd?.reportMode === "photo" && dd?.reportRequired === true && dd?.fields?.[0]?.type === "upload", JSON.stringify(dd).slice(0, 300));
const dsvc = (await q(`select id from services where code=$1`, [dd?.serviceCode]))[0]?.id;
for (const t of ["diagnostic_records", "station_checklist"]) await q(`delete from ${t} where camp_id='cmp_dk'`);
await q(`delete from employees where camp_id='cmp_dk'`); await q(`delete from camps where id='cmp_dk'`);
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at) values ('cmp_dk','cli_testA','pkg_testA','cmp_dk','X', current_date, current_date, 'ACTIVE', $1::jsonb, now())`,
  [JSON.stringify({ ...snapRow, packageId: "pkg_testA", serviceIds: ["srv_vitals", dsvc], optionalServiceIds: [], services: [...svc.filter((x) => x.id === "srv_vitals"), { id: dsvc, code: dd.serviceCode, name: dd.name, mainCategory: "DESK", subCategory: "Desk", station: dd.code, schemaDefinition: { fields: [] }, isActive: true }] })]);
await wait(1000);
await call("camp-actions.bulkUploadEmployees", ["cmp_dk", "cli_testA", [{ empCode: "DK-1", fullName: "Dk Person", gender: "MALE", age: 40 }], { fromConverter: true }], coord, "/camps/converter");
const dk1 = await id("cmp_dk", "DK-1");
await call("clinical-actions.receptionCheckIn", [{ employeeId: dk1, campId: "cmp_dk", heightCm: "170", weightKg: "70", expectNew: true }], rec, "/reception");
await call("diagnostic-actions.markDiagnosticArrived", [dk1, "cmp_dk", dd.code], coord, "/desk");
r = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: dk1, campId: "cmp_dk", station: dd.code, serviceCode: dd.serviceCode, structuredData: { cariesPresent: "No" }, findingsSummary: "" }], coord, "/desk");
check("Saving without the required consent / photo is refused", r.value?.success === false, JSON.stringify(r.value));
const up = async (name) => {
  const form = new FormData();
  form.append("file", new Blob([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])]), name);
  for (const [k, v] of Object.entries({ kind: "DIAGNOSTIC_REPORT", station: dd.code, campId: "cmp_dk", employeeId: dk1 })) form.append(k, v);
  return (await (await fetch(base + "/api/files", { method: "POST", body: form, headers: { Cookie: coord, Origin: base } })).json().catch(() => ({}))).file?.id;
};
const consent = await up("consent.png"), photo = await up("teeth.png");
r = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: dk1, campId: "cmp_dk", station: dd.code, serviceCode: dd.serviceCode, structuredData: { signedConsent: consent, cariesPresent: "No" }, findingsSummary: "", fileIds: [] }], coord, "/desk");
check("Consent attached but the required desk photo missing → still refused", Boolean(consent) && r.value?.success === false && /report|photo/i.test(r.value?.error ?? ""), JSON.stringify([consent, r.value]));
r = await call("diagnostic-actions.saveDiagnosticResult", [{ employeeId: dk1, campId: "cmp_dk", station: dd.code, serviceCode: dd.serviceCode, structuredData: { signedConsent: consent, cariesPresent: "No" }, findingsSummary: "", fileIds: [photo] }], coord, "/desk");
check("Consent + photo → saved", r.value?.success === true, JSON.stringify(r.value));
const rec1 = (await q(`select id, structured_data sd from diagnostic_records where employee_id=$1 and station=$2 order by created_at desc limit 1`, [dk1, dd.code]))[0];
const fileCols = (await q(`select column_name from information_schema.columns where table_name='files'`)).map((x) => x.column_name);
const linkCol = fileCols.find((c) => /record/.test(c));
const linked = linkCol ? (await q(`select count(*)::int n from files where id = any($1) and "${linkCol}" = $2`, [[consent, photo], rec1?.id]))[0].n : -1;
check("Both files kept with the result; the consent field holds its file", rec1?.sd?.signedConsent === consent && (linked === 2 || linked === -1), JSON.stringify([rec1, linkCol, linked]));

// ---- specialist sign-off for a desk added in settings (owner bug 04-12-2026: CIH could not see Vision Test)
// a test specialist (CIH) with the office doctor's test password
await q(`insert into users (id, name, email, password_hash, role, specialty, is_active)
  select 'usr_t_cih', 'TEST Dr CIH', 'cih-test@test.vyora.local', password_hash, 'SPECIALIST_DOCTOR', 'CIH', true from users where id='usr_t_office'
  on conflict (id) do nothing`);
const spec = { id: "usr_t_cih", email: "cih-test@test.vyora.local", specialty: "CIH" };
creds[spec.email] = creds["officedoctor@test.vyora.local"];
const cfgNow = (await call("specialist-actions.getSpecialistConfig", [], sa, "/admin/settings")).value?.config;
if (cfgNow && !cfgNow.specialties.includes("CIH")) cfgNow.specialties = [...cfgNow.specialties, "CIH"];
r = await call("specialist-actions.saveSpecialistConfig", [{ ...cfgNow, rules: [...(cfgNow?.rules ?? []).filter((x) => x.station !== dd.code), { station: dd.code, specialty: spec.specialty, position: "bottom-right" }] }], sa, "/admin/settings");
check("Super Admin sets the new desk to be signed by a specialty", r.value?.success === true, JSON.stringify(r.value));
const specCookie = await login(spec.email);
let sq = await call("specialist-actions.getSpecialistQueue", [], specCookie, "/specialist");
check("…without choosing the doctor for the client/camp, the specialist sees nothing (the demo situation)", !(sq.value ?? []).some((x) => x.station === dd.code), JSON.stringify(sq.value).slice(0, 200));
await q(`update clients set specialist_defaults = coalesce(specialist_defaults,'{}'::jsonb) || jsonb_build_object($1::text, $2::text) where id='cli_testA'`, [dd.code, spec.id]);
sq = await call("specialist-actions.getSpecialistQueue", [], specCookie, "/specialist");
const sqRow = (sq.value ?? []).find((x) => x.station === dd.code && x.employeeId === dk1);
check("…once the doctor is chosen for the client, the desk's report is in the specialist's list with its files", Boolean(sqRow) && (sqRow.result?.files?.length ?? 0) >= 1, JSON.stringify(sq.value).slice(0, 300));

// ---- 0030 (owner 05-12-2026): doctor cards + one clean Blood Group test
{
  const sv = await q(`select code, is_active a, id from services where code in ('SRV_FIELD_EXAM','SRV_OFFICE_REVIEW','SRV_DOC_EXAM','SRV_BLOOD_GROUP')`);
  const by = Object.fromEntries(sv.map((x) => [x.code, x]));
  check("0030: Field doctor + Office doctor cards active, old combined doctor card off, Blood Group test there",
    by.SRV_FIELD_EXAM?.a && by.SRV_OFFICE_REVIEW?.a && by.SRV_DOC_EXAM && !by.SRV_DOC_EXAM.a && by.SRV_BLOOD_GROUP?.a, JSON.stringify(sv));
  // run 0030 again now (it is re-runnable): an earlier step here saved pkg_testA with the old doctor card
  const sql0030 = fs.readFileSync(root + "/src/db/sql/0030_doctor_cards_blood_group.sql", "utf8").split(/\r?\n/).filter((l) => !l.trim().startsWith("--")).join("\n");
  for (const st of sql0030.split(/;\s*(?:\n|$)/).map((x) => x.trim()).filter(Boolean)) await q(st);
  const pk = (await q(`select active_service_ids s from client_packages where id='pkg_testA'`))[0].s;
  check("0030: a package with the old doctor card now has both new cards (same desks)", pk.includes(by.SRV_FIELD_EXAM.id) && pk.includes(by.SRV_OFFICE_REVIEW.id) && !pk.includes(by.SRV_DOC_EXAM.id), JSON.stringify(pk));
  r = await call("client-actions.createClientWithPackage", [{ name: "TEST Doc Card Co", agenciesList: [], packageName: "Basic", selectedServiceIds: ["srv_vitals"] }], sa, "/clients");
  const np = (await q(`select p.active_service_ids s, p.optional_service_ids o from client_packages p join clients c on c.id=p.client_id where c.name='TEST Doc Card Co'`))[0];
  check("0030: a package saved without the Office doctor still gets it (reports can always be signed)", r.value?.success !== false && np?.s?.includes(by.SRV_OFFICE_REVIEW.id) && !np?.s?.includes(by.SRV_FIELD_EXAM.id), JSON.stringify([r.value, np]));
  // Blood Group test at the lab: the person's only lab test
  const lab = await login("lab@test.vyora.local");
  await q(`update employees set assigned_service_ids = coalesce(assigned_service_ids,'[]'::jsonb) || jsonb_build_array($2::text), blood_group = null, declared_blood_group = 'B+' where id=$1`, [dk1, by.SRV_BLOOD_GROUP.id]);
  await q(`insert into station_checklist (id, employee_id, camp_id, station, arrival_status, is_locked) values ('chk_bg_dk1', $1, 'cmp_dk', 'PATHOLOGY_LAB', 'PENDING', false) on conflict do nothing`, [dk1]);
  await wait(1200);
  await call("diagnostic-actions.markDiagnosticArrived", [dk1, "cmp_dk", "PATHOLOGY_LAB"], lab, "/lab");
  const lq = await call("diagnostic-actions.getLabQueue", ["cmp_dk", { search: "Dk Person", limit: 10 }], lab, "/lab");
  const row = (lq.value ?? []).find((x) => x.employeeId === dk1);
  check("Blood Group test shows at the lab for this person", (row?.labTests ?? []).some((t) => t.code === "SRV_BLOOD_GROUP"), JSON.stringify(row?.labTests));
  const save = (bg) => call("diagnostic-actions.saveLabPathologyResult", [{ employeeId: dk1, campId: "cmp_dk", ...(bg !== undefined ? { bloodGroup: bg } : {}), labValues: {}, findingsSummary: "", isAbnormal: false, extractedViaOcr: false }], lab, "/lab");
  r = await save(undefined);
  check("Blood Group in the package: saving without it is refused", r.value?.success === false && /blood group/i.test(r.value?.error ?? ""), JSON.stringify(r.value));
  r = await save("X+");
  check("…a wrong blood group is refused", r.value?.success === false, JSON.stringify(r.value));
  r = await save("b positive");
  const bgNow = (await q(`select blood_group b, blood_group_mismatch m from employees where id=$1`, [dk1]))[0];
  check("…'b positive' is saved as 'B +ve' (only lab test → still saves) and matches the declared B+", r.value?.success === true && bgNow.b === "B +ve" && bgNow.m === false, JSON.stringify([r.value, bgNow]));
}

// ---- B1: Admin → Users shows each person's camps; B2: camp ZIP in parts (04-12-2026)
r = await call("camp-staff-actions.assignStaffToCamp", [{ campId: "cmp_dk", userIds: ["usr_t_nurse"] }], sa, "/admin/users");
const au = await call("admin-actions.getAdminUsers", [], sa, "/admin/users");
const nurseRow = (Array.isArray(au.value) ? au.value : au.value?.users ?? []).find((u) => u.id === "usr_t_nurse");
check("Users list shows the nurse's camp (B1)", (nurseRow?.camps ?? []).some((c) => c.id === "cmp_dk"), JSON.stringify([r.value, nurseRow?.camps]));
r = await call("camp-staff-actions.removeStaffFromCamp", [{ campId: "cmp_dk", userId: "usr_t_nurse" }], sa, "/admin/users");
const au2 = await call("admin-actions.getAdminUsers", [], sa, "/admin/users");
const nurseRow2 = (Array.isArray(au2.value) ? au2.value : au2.value?.users ?? []).find((u) => u.id === "usr_t_nurse");
check("…and removing it from the Users list works", !(nurseRow2?.camps ?? []).some((c) => c.id === "cmp_dk"), JSON.stringify([r.value, nurseRow2?.camps]));
const zi = await (await fetch(base + "/api/reports/camp-pdfs?camp=cmp_dk&info=1", { headers: { Cookie: coord } })).json().catch((e) => ({ e: String(e) }));
check("Camp ZIP info answers total / size / parts (B2)", typeof zi.total === "number" && zi.size === 100 && zi.parts === Math.max(1, Math.ceil(zi.total / 100)), JSON.stringify(zi));
const zs = await (await fetch(base + "/api/reports/camp-pdfs?camp=cmp_dk&info=1&size=3", { headers: { Cookie: coord } })).json().catch(() => ({}));
check("…part size is kept within 10–150", zs.size === 10, JSON.stringify(zs));

await q(`update users set extra_permissions='[]'::jsonb where id='usr_t_coord'`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
