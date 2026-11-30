import { sqlClient } from "./dbclient.mjs";
// Seeds the TEST database (.env.branch) with clearly-labelled test data.
// Refuses to run against the live database host. Writes test passwords to a scratchpad file.
import { createRequire } from "module";
import fs from "fs";
import crypto from "crypto";
const [projectRoot, outFile] = process.argv.slice(2);
const require = createRequire(projectRoot + "/package.json");
const { neon } = require("@neondatabase/serverless");
const bcrypt = require("bcryptjs");

const readEnv = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const live = readEnv(projectRoot + "/.env.local");
const test = readEnv(projectRoot + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(test.DATABASE_URL) === host(live.DIRECT_URL || live.DATABASE_URL)) {
  console.error("REFUSING: .env.branch points at the live database host.");
  process.exit(2);
}
const sql = sqlClient(require, test.DATABASE_URL);
const q = (text, params = []) => sql.query(text, params);

// --- Services (same catalogue as src/db/seed.ts)
const services = [
  ["srv_vitals", "SRV_VITALS", "Vitals & Anthropometry", "VITALS_ANTHROPOMETRY", "VITALS_ANTHROPOMETRY", "General"],
  ["srv_nursing", "SRV_NURSING", "Nursing Vitals & Vision", "NURSING_STATION", "VITALS_ANTHROPOMETRY", "General"],
  ["srv_cbc", "SRV_CBC", "Complete Blood Count (CBC)", "PATHOLOGY_LAB", "PATHOLOGY", "Blood Test"],
  ["srv_phlebo", "SRV_PHLEBO", "Blood Sample Collection", "PHLEBOTOMY", "PATHOLOGY", "Blood Test"],
  ["srv_ecg", "SRV_ECG", "12-Lead Resting ECG", "ECG", "DIAGNOSTICS", "ECG"],
  ["srv_xray", "SRV_XRAY", "Chest X-Ray (PA View)", "CHEST_XRAY", "DIAGNOSTICS", "X-Ray"],
  ["srv_field_exam", "SRV_FIELD_EXAM", "Field Doctor Physical Exam", "FIELD_DOCTOR_EXAM", "DOCTOR_FITNESS", "General"],
  ["srv_office_review", "SRV_OFFICE_REVIEW", "Office Doctor Fitness Review", "OFFICE_DOCTOR_REVIEW", "DOCTOR_FITNESS", "General"],
  // Same catalogue entries the live system uses:
  ["srv_vision", "SRV_VISION", "Vision Screening", "VISION_SCREENING", "VITALS_ANTHROPOMETRY", "General"],
  ["srv_doctor_exam", "SRV_DOC_EXAM", "Doctor Systemic Exam & Fitness", "DOCTOR_EXAMINATION", "DOCTOR_FITNESS", "General"],
];
// The CBC copies the LIVE setup (old value names) so migration 0008's repair is tested too.
const fieldsOf = (id) => (id === "srv_cbc" ? ["hemoglobin", "rbc_count", "wbc_count", "platelet_count"] : []);
for (const [id, code, name, station, main, sub] of services) {
  await q(
    `insert into services (id, code, name, station, main_category, sub_category, schema_definition, is_active)
     values ($1,$2,$3,$4,$5,$6,$7,true) on conflict (code) do nothing`,
    [id, code, name, station, main, sub, JSON.stringify({ fields: fieldsOf(id) })]
  );
}
// Package mirrors the LIVE layout; desks come from the routing map
// (vitals → reception + nurse vitals, blood test → phlebotomy + lab, doctor exam → field + office).
const pkgServices = ["srv_vitals", "srv_vision", "srv_cbc", "srv_xray", "srv_ecg", "srv_doctor_exam"];

// --- Two clients (A and B) for isolation testing
for (const c of ["A", "B"]) {
  await q(`insert into clients (id, name, code, is_active) values ($1,$2,$3,true) on conflict (id) do nothing`, [
    `cli_test${c}`, `TEST Client ${c} Pvt Ltd`, `TEST-${c}`,
  ]);
  await q(`insert into agencies (id, client_id, name, code) values ($1,$2,'Direct Payroll','DIRECT-PAYROLL') on conflict (id) do nothing`, [
    `agn_test${c}`, `cli_test${c}`,
  ]);
  await q(`insert into client_packages (id, client_id, name, active_service_ids) values ($1,$2,$3,$4) on conflict (id) do nothing`, [
    `pkg_test${c}`, `cli_test${c}`, `TEST Package ${c}`, JSON.stringify(pkgServices),
  ]);
  // Phase 2: each camp carries a frozen copy of its package.
  const snapshot = {
    packageId: `pkg_test${c}`,
    packageName: `TEST Package ${c}`,
    serviceIds: pkgServices,
    services: services.filter((s) => pkgServices.includes(s[0])).map(([id, code, name, station, main, sub]) => ({
      id, code, name, station, mainCategory: main, subCategory: sub, schemaDefinition: { fields: fieldsOf(id) }, isActive: true,
    })),
    snapshotAt: new Date().toISOString(),
    source: "test-seed",
  };
  await q(
    `insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at)
     values ($1,$2,$3,$4,'TEST Location, Gujarat', current_date, current_date + 2, 'ACTIVE', $5, now()) on conflict (id) do nothing`,
    [`cmp_test${c}`, `cli_test${c}`, `pkg_test${c}`, `TEST Camp ${c}`, JSON.stringify(snapshot)]
  );
  for (let i = 1; i <= 3; i++) {
    // Employee 2 of each client is the SAME real person ("Ramesh Patel", same mobile + DOB)
    // registered separately at both clients: used to test "possible same person" suggestions.
    const isRamesh = i === 2;
    const fullName = isRamesh ? "Ramesh Patel" : `Test Employee ${c}${i}`;
    const phone = isRamesh ? "9876500001" : null;
    const dob = isRamesh ? "1990-05-01" : null;
    const gender = i === 3 ? null : "MALE";
    const age = i === 3 ? null : 30 + i;
    const empId = `emp_test${c}${i}`;
    await q(
      `insert into persons (id, full_name, dob, gender, phone, name_key, phone_key)
       values ($1,$2,$3,$4,$5,$6,$7) on conflict (id) do nothing`,
      [`psn_${empId}`, fullName, dob, gender, phone,
       fullName.toUpperCase().replace(/[^A-Z]/g, " ").replace(/\s+/g, " ").trim(), phone]
    );
    await q(
      `insert into client_employees (id, person_id, client_id, emp_code, agency_id, department)
       values ($1,$2,$3,$4,$5,'TEST Dept') on conflict (id) do nothing`,
      [`cem_${empId}`, `psn_${empId}`, `cli_test${c}`, `T${c}00${i}`, `agn_test${c}`]
    );
    await q(
      `insert into employees (id, uhid, person_id, client_employee_id, client_id, agency_id, camp_id, emp_code, full_name, gender, age, dob, phone, department, check_in_status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'TEST Dept','PRE_REGISTERED') on conflict (id) do nothing`,
      [empId, `PRE-TEST-${c}${i}`, `psn_${empId}`, `cem_${empId}`, `cli_test${c}`, `agn_test${c}`, `cmp_test${c}`, `T${c}00${i}`,
       fullName, gender, age, dob, phone]
    );
  }
}

// --- Staff accounts (one per role under test), each with its own random password
const staff = [
  ["usr_t_super", "TEST Super Admin", "superadmin@test.vyora.local", "SUPER_ADMIN", null, null],
  ["usr_t_admin", "TEST Admin", "admin@test.vyora.local", "ADMIN", null, null],
  ["usr_t_coord", "TEST Camp Coordinator", "coordinator@test.vyora.local", "CAMP_COORDINATOR", null, null],
  ["usr_t_recep", "TEST Receptionist", "reception@test.vyora.local", "RECEPTIONIST", null, null],
  ["usr_t_nurse", "TEST Nurse", "nurse@test.vyora.local", "NURSE", null, null],
  ["usr_t_phlebo", "TEST Phlebotomist", "phlebo@test.vyora.local", "PHLEBOTOMIST", null, null],
  ["usr_t_lab", "TEST Lab Technician", "lab@test.vyora.local", "LAB_TECHNICIAN", null, null],
  ["usr_t_diag", "TEST Diagnostic Technician", "diag@test.vyora.local", "DIAGNOSTIC_TECHNICIAN", null, null],
  ["usr_t_field", "TEST Dr Field Doctor", "fielddoctor@test.vyora.local", "FIELD_DOCTOR", null, { q: "MBBS", reg: "TEST-FD-1001", council: "TEST Council" }],
  ["usr_t_office", "TEST Dr Office Doctor", "officedoctor@test.vyora.local", "OFFICE_DOCTOR", null, { q: "MBBS, AFIH", reg: "TEST-OD-2002", council: "TEST Council" }],
  ["usr_t_noreg", "TEST Dr No Registration", "noreg@test.vyora.local", "OFFICE_DOCTOR", null, null],
  ["usr_t_hrA", "TEST Client HR A", "hr-a@test.vyora.local", "CLIENT_HR", "cli_testA", null],
  ["usr_t_hrB", "TEST Client HR B", "hr-b@test.vyora.local", "CLIENT_HR", "cli_testB", null],
  ["usr_t_auditor", "TEST Auditor", "auditor@test.vyora.local", "AUDITOR", null, null],
];
const creds = {};
for (const [id, name, email, role, clientId, doc] of staff) {
  const password = crypto.randomBytes(12).toString("base64url");
  creds[email] = { role, password };
  await q(
    `insert into users (id, name, email, password_hash, role, assigned_client_id, is_active, qualification, registration_number, registration_council)
     values ($1,$2,$3,$4,$5,$6,true,$7,$8,$9)
     on conflict (email) do update set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null,
       is_active = true, token_version = users.token_version + 1`,
    [id, name, email, bcrypt.hashSync(password, 10), role, clientId, doc?.q ?? null, doc?.reg ?? null, doc?.council ?? null]
  );
}
fs.writeFileSync(outFile, JSON.stringify(creds, null, 2));

const counts = await q(`select (select count(*)::int from clients) clients, (select count(*)::int from camps) camps,
  (select count(*)::int from employees) employees, (select count(*)::int from users) users, (select count(*)::int from services) services`);
console.log("seeded test DB:", JSON.stringify(counts[0]));
console.log("test credentials written to scratchpad (not printed).");
