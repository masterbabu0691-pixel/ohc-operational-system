// STORM TEST – part 1: test data for many camps at once (TEST database only, never live).
//   4 companies, 6 camps running the same day (A: 2 sites, B: 2 sites, C, D), PER_CAMP people pre-registered each,
//   own desk staff per camp (2 reception, 2 nurse, phlebotomist, field doctor, diagnostics, lab), 1 HR per
//   company, 2 coordinators. Passwords hashed like the real system (scrypt, src/lib/password.ts). Re-runnable (replaces STORM data).
// Usage: TEST_ENV_FILE=.env.ci node load-storm-setup.mjs <projectRoot> <outCredsFile> [perCamp=400]
import fs from "fs";
import crypto from "crypto";
import { createRequire } from "module";
import { sqlClient } from "./dbclient.mjs";
const [root, outFile, perCampArg] = process.argv.slice(2);
const PER_CAMP = Number(perCampArg) || 400;
const require = createRequire(root + "/package.json");
const readEnv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const test = readEnv(root + "/" + (process.env.TEST_ENV_FILE || ".env.ci"));
const host = new URL(test.DATABASE_URL).hostname;
if (host.includes("ep-lucky-flower")) { console.error("REFUSING: live database"); process.exit(2); }
const sql = sqlClient(require, test.DATABASE_URL);
const q = async (t, p = []) => { for (let i = 0; ; i++) { try { return await sql.query(t, p); } catch (e) { if (i >= 4 || !/fetch failed|ECONNRESET|timeout/i.test(String(e))) throw e; await new Promise((r) => setTimeout(r, 2000)); } } };

const t0 = Date.now();
// ---- remove an earlier STORM run (children first)
const old = (await q(`select id from camps where id like 'cmp_storm%'`)).map((r) => r.id);
if (old.length) {
  const ids = `(${old.map((x) => `'${x}'`).join(",")})`;
  const emp = `(select id from employees where camp_id in ${ids})`;
  for (const t of ["specialist_signoffs", "files", "station_checklist", "station_checklist_archive", "diagnostic_records", "field_doctor_exams", "doctor_reviews", "mrd_dossiers", "correction_requests"])
    await q(`delete from ${t} where camp_id in ${ids} or ${t === "station_checklist_archive" ? "false" : `employee_id in ${emp}`}`);
  for (const t of ["report_links", "email_outbox", "phlebotomy_handovers", "staff_attendance", "camp_offline_links", "employees"]) await q(`delete from ${t} where camp_id in ${ids}`);
  await q(`delete from camps where id in ${ids}`);
}
await q(`delete from hr_messages where client_id like 'cli_storm%'`);
await q(`delete from client_employees where client_id like 'cli_storm%'`);
await q(`delete from persons where id like 'psn_storm%'`);
await q(`delete from agencies where client_id like 'cli_storm%'`);
await q(`delete from client_packages where client_id like 'cli_storm%'`);
await q(`delete from users where email like '%@storm.test'`);
await q(`delete from clients where id like 'cli_storm%'`);
if (perCampArg === "clean") { console.log("STORM data removed."); process.exit(0); }

// ---- companies, packages (copied from the seeded test package), camps
const basePkg = (await q(`select active_service_ids from client_packages where id='pkg_testA'`))[0];
const baseCamp = (await q(`select config_snapshot from camps where id='cmp_testA'`))[0];
if (!basePkg || !baseCamp) throw new Error("Seed the test database first (seed-test.mjs).");
const COMPANIES = [["A", 2], ["B", 2], ["C", 1], ["D", 1]];
const camps = [];
for (const [c, sites] of COMPANIES) {
  await q(`insert into clients (id, name, code, is_active) values ($1,$2,$3,true)`, [`cli_storm${c}`, `STORM Company ${c} Ltd`, `STORM-${c}`]);
  await q(`insert into agencies (id, client_id, name, code) values ($1,$2,'Direct Payroll','DIRECT-PAYROLL')`, [`agn_storm${c}`, `cli_storm${c}`]);
  await q(`insert into client_packages (id, client_id, name, active_service_ids) values ($1,$2,$3,$4::jsonb)`, [`pkg_storm${c}`, `cli_storm${c}`, `STORM Package ${c}`, JSON.stringify(basePkg.active_service_ids)]);
  for (let s = 1; s <= sites; s++) {
    const id = `cmp_storm${c}${s}`;
    const snap = { ...baseCamp.config_snapshot, packageId: `pkg_storm${c}`, packageName: `STORM Package ${c}` };
    await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at)
             values ($1,$2,$3,$4,$5, current_date, current_date, 'ACTIVE', $6::jsonb, now())`, [id, `cli_storm${c}`, `pkg_storm${c}`, `STORM ${c} Site ${s}`, `Site ${s}`, JSON.stringify(snap)]);
    camps.push({ id, company: c });
  }
}

// ---- people (bulk insert per camp)
const FIRST = ["Ramesh", "Suresh", "Mahesh", "Priya", "Anita", "Kiran", "Vijay", "Pooja", "Amit", "Neha", "Rahul", "Sunita", "Arjun", "Meena", "Rakesh", "Kavita"];
const LAST = ["Patel", "Shah", "Desai", "Mehta", "Joshi", "Parmar", "Solanki", "Chauhan", "Rathod", "Trivedi"];
const DEPTS = ["Production", "Maintenance", "Stores", "Quality", "Admin", "Safety"];
for (const { id: campId, company } of camps) {
  const rows = [];
  for (let i = 1; i <= PER_CAMP; i++) {
    const n = `${campId.slice(-2)}${String(i).padStart(4, "0")}`;
    rows.push({ n, name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]} ${n}`, gender: i % 3 ? "MALE" : "FEMALE", age: 20 + (i % 38), dept: DEPTS[i % DEPTS.length] });
  }
  for (let k = 0; k < rows.length; k += 200) {
    const part = rows.slice(k, k + 200);
    const v = (fn) => part.map(fn);
    await q(`insert into persons (id, full_name, gender, name_key)
             select * from unnest($1::text[], $2::text[], $3::text[], $4::text[])`, [v((r) => `psn_storm${r.n}`), v((r) => r.name), v((r) => r.gender), v((r) => r.name.toUpperCase())]);
    await q(`insert into client_employees (id, person_id, client_id, emp_code, agency_id, department)
             select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])`,
      [v((r) => `cem_storm${r.n}`), v((r) => `psn_storm${r.n}`), v(() => `cli_storm${company}`), v((r) => `ST${r.n}`), v(() => `agn_storm${company}`), v((r) => r.dept)]);
    await q(`insert into employees (id, uhid, person_id, client_employee_id, client_id, agency_id, camp_id, emp_code, full_name, gender, age, department, check_in_status)
             select a, b, c, d, e, f, g, h, i, j, k::int, l, 'PRE_REGISTERED' from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[], $12::text[]) as t(a,b,c,d,e,f,g,h,i,j,k,l)`,
      [v((r) => `emp_storm${r.n}`), v((r) => `PRE-ST-${r.n}`), v((r) => `psn_storm${r.n}`), v((r) => `cem_storm${r.n}`), v(() => `cli_storm${company}`), v(() => `agn_storm${company}`), v(() => campId),
       v((r) => `ST${r.n}`), v((r) => r.name), v((r) => r.gender), v((r) => String(r.age)), v((r) => r.dept)]);
  }
}

// ---- staff + HR (one shared random password, hashed like the real system)
const password = crypto.randomBytes(12).toString("base64url");
// same format as src/lib/password.ts
const salt = crypto.randomBytes(16);
const key = crypto.scryptSync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const hash = ["scrypt", 32768, 8, 1, salt.toString("base64"), key.toString("base64")].join("$");
const users = [];
for (const { id: campId } of camps) {
  const k = campId.replace("cmp_storm", "");
  for (const [role, n, extra] of [["RECEPTIONIST", 2], ["NURSE", 2], ["PHLEBOTOMIST", 1], ["FIELD_DOCTOR", 1, { q: "MBBS", reg: `STORM-FD-${k}` }], ["DIAGNOSTIC_TECHNICIAN", 1], ["LAB_TECHNICIAN", 1]])
    for (let i = 1; i <= n; i++) users.push({ email: `${role.toLowerCase().replace(/_/g, "")}${i}-${k.toLowerCase()}@storm.test`, role, camp: campId, extra });
}
for (const [c] of COMPANIES) users.push({ email: `hr-${c.toLowerCase()}@storm.test`, role: "CLIENT_HR", client: `cli_storm${c}` });
for (const i of [1, 2]) users.push({ email: `coordinator${i}@storm.test`, role: "CAMP_COORDINATOR" });
for (const u of users) {
  await q(`insert into users (id, name, email, password_hash, role, assigned_client_id, is_active, qualification, registration_number, registration_council)
           values ($1,$2,$3,$4,$5,$6,true,$7,$8,$9)`,
    [`usr_${crypto.randomBytes(6).toString("hex")}`, `STORM ${u.role} ${u.email.split("@")[0]}`, u.email, hash, u.role, u.client ?? null, u.extra?.q ?? null, u.extra?.reg ?? null, u.extra ? "TEST Council" : null]);
}
fs.writeFileSync(outFile, JSON.stringify({ password, camps, users }, null, 2));
const c = (await q(`select (select count(*)::int from camps where id like 'cmp_storm%') camps, (select count(*)::int from employees where camp_id like 'cmp_storm%') people, (select count(*)::int from users where email like '%@storm.test') logins`))[0];
console.log(`STORM data ready in ${Math.round((Date.now() - t0) / 1000)} s:`, JSON.stringify(c), "(password written to the creds file, not printed)");
