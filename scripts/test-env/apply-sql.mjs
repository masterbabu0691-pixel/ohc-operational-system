import { sqlClient } from "./dbclient.mjs";
// Applies SQL files to the TEST database only (connection taken from .env.branch).
// Usage: node apply-sql.mjs <projectRoot> <mode> [sqlFile...]
//   mode = "whole"  -> each file sent as ONE statement (for function bodies)
//   mode = "split"  -> statements split on ';' at line end (no $$ bodies allowed)
//   mode = "inspect"-> print verification queries only
import { createRequire } from "module";
import fs from "fs";
const [projectRoot, mode, ...files] = process.argv.slice(2);
const require = createRequire(projectRoot + "/package.json");
const { neon } = require("@neondatabase/serverless");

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

const stripComments = (t) => t.split(/\r?\n/).filter((l) => !/^\s*--/.test(l)).join("\n");

if (mode === "whole" || mode === "split") {
  for (const f of files) {
    const text = stripComments(fs.readFileSync(f, "utf8"));
    const statements = mode === "whole" ? [text.trim()] : text.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean);
    console.log(`\n== ${f.split(/[\\/]/).pop()} (${statements.length} statement(s))`);
    for (const st of statements) {
      await sql.query(st);
      console.log("  ok:", st.replace(/\s+/g, " ").slice(0, 95));
    }
  }
}

if (mode === "inspect") {
  const one = async (label, q) => { const r = await sql.query(q); console.log(label, JSON.stringify(r)); };
  await one("tables:", "select count(*)::int n from information_schema.tables where table_schema='public'");
  await one("indexes:", "select count(*)::int n from pg_indexes where schemaname='public'");
  await one("role enum:", "select string_agg(e.enumlabel, ',' order by e.enumsortorder) v from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='role'");
  await one("users new cols:", "select string_agg(column_name, ',') v from information_schema.columns where table_name='users' and column_name in ('token_version','last_login_at','qualification','registration_number','registration_council')");
  await one("employees age/gender nullable:", "select string_agg(column_name||'='||is_nullable, ',') v from information_schema.columns where table_name='employees' and column_name in ('age','gender')");
  await one("field exam defaults remaining:", "select count(*)::int n from information_schema.columns where table_name='field_doctor_exams' and column_default is not null and column_name like '%finding%'");
  await one("phase1 indexes:", "select string_agg(indexname, ',') v from pg_indexes where indexname in ('employees_lab_kit_barcode_unique','login_attempts_email_idx','login_attempts_ip_idx','audit_logs_timestamp_idx','audit_logs_entity_idx')");
  await one("uhid fn:", "select count(*)::int n from pg_proc where proname='generate_next_uhid'");
}
