// LAST-RESORT two-step login reset (0029) – when the ONLY Super Admin lost their phone.
// Normal way: another Super Admin → Admin → Users → "Reset 2-step".
// Usage: node scripts/ops/mfa-reset.mjs <envFile> <email> [--allow-live]
//   envFile – the settings file with DATABASE_URL (live needs --allow-live, on purpose)
// Switches off two-step login for that one account (password unchanged) and writes an audit row.
import fs from "fs"; import path from "path"; import { fileURLToPath } from "url"; import { createRequire } from "module";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const { sqlClient } = await import("file:///" + path.join(root, "scripts/test-env/dbclient.mjs").split(path.sep).join("/"));
const [envFile, email] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!envFile || !email) { console.error("Usage: node scripts/ops/mfa-reset.mjs <envFile> <email> [--allow-live]"); process.exit(1); }
const env = Object.fromEntries(fs.readFileSync(path.resolve(root, envFile), "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const url = env.DIRECT_URL || env.DATABASE_URL || env.LIVE_DATABASE_URL;
if (!url) { console.error("No DATABASE_URL in " + envFile); process.exit(1); }
const host = new URL(url).hostname;
if (host.includes("ep-lucky-flower") && !process.argv.includes("--allow-live")) { console.error("This is the LIVE database – add --allow-live if you really mean it."); process.exit(2); }
const sql = sqlClient(require, url);
const u = (await sql.query("select id, role, mfa_enabled_at from users where email = $1", [String(email).toLowerCase().trim()]))[0];
if (!u) { console.error("No account with that email."); process.exit(1); }
await sql.query("update users set mfa_secret = null, mfa_enabled_at = null, mfa_last_step = null where id = $1", [u.id]);
await sql.query("insert into audit_logs (user_id, user_role, action, entity_type, entity_id, previous_state) values ($1, $2, 'TWO_STEP_RESET', 'USER', $1, $3::jsonb)",
  [u.id, u.role, JSON.stringify({ enabled: Boolean(u.mfa_enabled_at), by: "scripts/ops/mfa-reset.mjs" })]).catch((e) => console.log("(audit row not written: " + String(e.message).replace(/postgres(ql)?:\/\/\S*/g, "<hidden>") + ")"));
console.log(`Two-step login switched OFF for ${email} (${u.role}). They sign in with the password and can turn it on again in My security.`);
