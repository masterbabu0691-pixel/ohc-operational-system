// Copies the LIVE database into the TEST database with personal data replaced, for
// migration rehearsal. Owner-approved 25-11-2026.
//
// Safety:
//  - LIVE is only ever READ (every live query must be a SELECT; enforced below).
//  - Writes go ONLY to .env.branch, and the script refuses if that is the live host.
//  - Names, phones, emails, employee codes, staff identities and free-text notes are replaced.
//    Photos, signatures, staff KYC files, X-ray/ECG attachments and audit logs are NOT copied.
//  - The fake-value key is random per run and never stored, so fake values cannot be reversed.
//
// Usage: node load-anonymised.mjs <projectRoot> <outCredsFile>
// Precondition: the TEST database has the live (pre-Phase-1) schema and no rows.
import { createRequire } from "module";
import fs from "fs";
import crypto from "crypto";
const [root, credsOut] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const { neon } = require("@neondatabase/serverless");
const bcrypt = require("bcryptjs");

const readEnv = (f) =>
  Object.fromEntries(
    fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; })
  );
const liveEnv = readEnv(root + "/.env.local");
const testEnv = readEnv(root + "/" + (process.env.TEST_ENV_FILE || ".env.branch"));
const host = (u) => new URL(u).hostname.split(".")[0].replace("-pooler", "");
if (host(testEnv.DATABASE_URL) === host(liveEnv.DIRECT_URL || liveEnv.DATABASE_URL)) {
  console.error("REFUSING: .env.branch points at the live database host.");
  process.exit(2);
}
const liveSql = neon(liveEnv.DIRECT_URL || liveEnv.DATABASE_URL);
const testSql = neon(testEnv.DATABASE_URL);
const liveRead = (text, params = []) => {
  if (!/^\s*select\b/i.test(text)) throw new Error("REFUSING non-SELECT on live: " + text.slice(0, 40));
  return liveSql.query(text, params);
};

// ---- deterministic pseudonyms (per run, irreversible)
const KEY = crypto.randomBytes(32);
const h = (v) => crypto.createHmac("sha256", KEY).update(String(v)).digest();
// Same real value → same sequence number within a kind (e.g. one fake name per employee).
const seqMaps = new Map();
const seq = (kind, real) => {
  if (!seqMaps.has(kind)) seqMaps.set(kind, new Map());
  const m = seqMaps.get(kind);
  if (!m.has(real)) m.set(real, m.size + 1);
  return m.get(real);
};
const fakePhone = (p) => {
  const digits = String(p ?? "").replace(/\D/g, "");
  if (digits.length < 10) return p ? "9000000000" : null;
  const n = h("phone:" + digits.slice(-10)).readUInt32BE(0) % 1_000_000_000;
  return "9" + String(n).padStart(9, "0");
};

const existing = await testSql.query("select count(*)::int n from employees");
if (existing[0].n > 0) {
  console.error("REFUSING: TEST database is not empty. Rebuild it first.");
  process.exit(3);
}

const jsonbCols = new Map();
for (const r of await testSql.query(
  "select table_name, column_name from information_schema.columns where table_schema='public' and data_type='jsonb'"
)) {
  if (!jsonbCols.has(r.table_name)) jsonbCols.set(r.table_name, new Set());
  jsonbCols.get(r.table_name).add(r.column_name);
}

async function insertRows(table, rows) {
  if (!rows.length) return 0;
  const cols = Object.keys(rows[0]);
  const jcols = jsonbCols.get(table) ?? new Set();
  const BATCH = Math.max(1, Math.floor(30000 / cols.length));
  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const params = [];
    const values = chunk.map((row) => {
      const ph = cols.map((c) => {
        let v = row[c];
        if (jcols.has(c) && v !== null && v !== undefined) v = JSON.stringify(v);
        params.push(v === undefined ? null : v);
        return `$${params.length}`;
      });
      return `(${ph.join(",")})`;
    });
    await testSql.query(`insert into "${table}" (${cols.map((c) => `"${c}"`).join(",")}) values ${values.join(",")}`, params);
  }
  return rows.length;
}

const all = async (t) => liveRead(`select * from "${t}"`);
const report = {};

// Reference / configuration data (business data, not personal) — copied as is.
for (const t of ["services", "lab_parameter_aliases", "system_settings", "uhid_sequence"]) {
  report[t] = await insertRows(t, await all(t));
}

// Clients: keep company names/addresses; replace contact persons.
report.clients = await insertRows(
  "clients",
  (await all("clients")).map((c) => ({
    ...c,
    contact_person: c.contact_person ? `Contact ${seq("contact", c.id)}` : null,
    email: c.email ? `client${seq("cmail", c.id)}@example.test` : null,
    phone: c.phone ? fakePhone(c.phone) : null,
    additional_contacts: (c.additional_contacts || []).map((x, i) => ({
      name: `Contact ${seq("contact", c.id)}-${i + 1}`,
      designation: x.designation || "",
      department: x.department || "",
      email: "",
      phone: "",
    })),
  }))
);
report.agencies = await insertRows("agencies", (await all("agencies")).map((a) => ({ ...a, contact_phone: a.contact_phone ? fakePhone(a.contact_phone) : null })));
report.client_packages = await insertRows("client_packages", await all("client_packages"));
report.camps = await insertRows("camps", await all("camps"));

// Staff: identities replaced; nobody can log in with the copied accounts.
const deadHash = bcrypt.hashSync(crypto.randomBytes(24).toString("hex"), 10);
const staffName = (id) => `Staff ${seq("staff", id)}`;
report.users = await insertRows(
  "users",
  (await all("users")).map((u) => ({
    ...u,
    name: staffName(u.id),
    email: `staff${seq("staff", u.id)}@anon.test`,
    password_hash: deadHash,
    failed_attempts: 0,
    locked_until: null,
  }))
);

// Employees (visits): personal data replaced; medical values kept.
report.employees = await insertRows(
  "employees",
  (await all("employees")).map((e) => {
    const n = seq("emp", e.id);
    return {
      ...e,
      full_name: `Employee ${String(n).padStart(4, "0")}`,
      emp_code: `E${String(seq("empcode", `${e.client_id}|${e.emp_code}`)).padStart(5, "0")}`,
      phone: fakePhone(e.phone),
      email: e.email ? `emp${n}@example.test` : null,
      photo_url: null,
      handover_rider_name: e.handover_rider_name ? "Rider" : null,
      handover_phlebo_name: e.handover_phlebo_name ? "Phlebotomist" : null,
    };
  })
);

report.station_checklist = await insertRows(
  "station_checklist",
  (await all("station_checklist")).map((c) => ({ ...c, completed_by: c.completed_by ? "Staff" : null }))
);
report.diagnostic_records = await insertRows(
  "diagnostic_records",
  (await all("diagnostic_records")).map((d) => ({
    ...d,
    attachment_urls: [],
    identity_mismatch_note: d.identity_mismatch_note ? "[redacted]" : null,
    entered_by: "Staff",
  }))
);
report.field_doctor_exams = await insertRows("field_doctor_exams", await all("field_doctor_exams"));
report.doctor_reviews = await insertRows(
  "doctor_reviews",
  (await all("doctor_reviews")).map((r) => ({ ...r, doctor_signature_url: null }))
);
report.mrd_dossiers = await insertRows("mrd_dossiers", await all("mrd_dossiers"));
report.phlebotomy_handovers = await insertRows(
  "phlebotomy_handovers",
  (await all("phlebotomy_handovers")).map((p) => ({ ...p, phlebo_name: "Phlebotomist", rider_name: "Rider", notes: null }))
);
report.correction_requests = await insertRows(
  "correction_requests",
  (await all("correction_requests")).map((c) => ({
    ...c,
    requested_by: "Staff",
    resolved_by: c.resolved_by ? "Staff" : null,
    reason: "[redacted reason]",
    resolution_note: c.resolution_note ? "[redacted]" : null,
  }))
);
report.staff_attendance = await insertRows(
  "staff_attendance",
  (await all("staff_attendance")).map((a) => ({
    ...a,
    user_name: staffName(a.user_id),
    approved_by: a.approved_by ? "Staff" : null,
    notes: null,
  }))
);
// Deliberately NOT copied: staff_documents (KYC files), audit_logs (may contain personal data).

// Marker so the test tooling knows this database holds an anonymised copy.
await testSql.query(
  `insert into system_settings (key, value) values ('test_dataset', $1) on conflict (key) do update set value = excluded.value`,
  [JSON.stringify({ kind: "anonymised-live-copy", loadedAt: new Date().toISOString() })]
);

console.log("copied (anonymised):", JSON.stringify(report));
void credsOut;
