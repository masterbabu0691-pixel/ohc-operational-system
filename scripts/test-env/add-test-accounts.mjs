// Adds a small set of clearly-labelled TEST staff accounts to the TEST database (e.g. on top of
// an anonymised copy), each with a random password written to <credsFile>.
// Usage: node add-test-accounts.mjs <projectRoot> <credsFile> [clientIdForHr]
import { createRequire } from "module";
import fs from "fs";
import crypto from "crypto";
const [root, credsFile, hrClientId] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const bcrypt = require("bcryptjs");
const env = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const live = env(root + "/.env.local");
const test = env(root + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const h = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (h(test.DATABASE_URL) === h(live.DIRECT_URL || live.DATABASE_URL)) {
  console.error("REFUSING: .env.branch points at the live database host.");
  process.exit(2);
}
const sql = neon(test.DATABASE_URL);
const staff = [
  ["usr_t_super", "TEST Super Admin", "superadmin@test.vyora.local", "SUPER_ADMIN", null, null],
  ["usr_t_coord", "TEST Camp Coordinator", "coordinator@test.vyora.local", "CAMP_COORDINATOR", null, null],
  ["usr_t_recep", "TEST Receptionist", "reception@test.vyora.local", "RECEPTIONIST", null, null],
  ["usr_t_office", "TEST Dr Office Doctor", "officedoctor@test.vyora.local", "OFFICE_DOCTOR", null, { q: "MBBS, AFIH", reg: "TEST-OD-2002", c: "TEST Council" }],
  ["usr_t_lab", "TEST Lab Technician", "lab@test.vyora.local", "LAB_TECHNICIAN", null, null],
  ["usr_t_field", "TEST Dr Field Doctor", "fielddoctor@test.vyora.local", "FIELD_DOCTOR", null, { q: "MBBS", reg: "TEST-FD-1001", c: "TEST Council" }],
  ...(hrClientId ? [["usr_t_hrA", "TEST Client HR", "hr-a@test.vyora.local", "CLIENT_HR", hrClientId, null]] : []),
];
const creds = {};
for (const [id, name, email, role, clientId, doc] of staff) {
  const password = crypto.randomBytes(12).toString("base64url");
  creds[email] = { role, password };
  await sql.query(
    `insert into users (id, name, email, password_hash, role, assigned_client_id, is_active, qualification, registration_number, registration_council)
     values ($1,$2,$3,$4,$5,$6,true,$7,$8,$9)
     on conflict (email) do update set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null,
       is_active = true, token_version = users.token_version + 1`,
    [id, name, email, bcrypt.hashSync(password, 10), role, clientId, doc?.q ?? null, doc?.reg ?? null, doc?.c ?? null]
  );
}
fs.writeFileSync(credsFile, JSON.stringify(creds, null, 2));
console.log(`added ${staff.length} test accounts (passwords written to file, not printed)`);
