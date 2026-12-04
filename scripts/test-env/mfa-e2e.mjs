// Two-step login (0029) + health check – end-to-end on the TEST database. Synthetic data only.
// Usage: TEST_ENV_FILE=.env.ci node mfa-e2e.mjs <root> <credsFile> [baseUrl]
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
  // React reply rows: "id:json\n" or long text "id:T<hex length>,<text>" (no newline after it)
  const L = new Map(); const T = new Map(); let i = 0;
  while (i < t.length) {
    const c = t.indexOf(":", i); if (c < 0) break;
    const key = t.slice(i, c);
    if (t[c + 1] === "T") { const comma = t.indexOf(",", c); const len = parseInt(t.slice(c + 2, comma), 16); T.set(key, t.slice(comma + 1, comma + 1 + len)); i = comma + 1 + len; }
    else { const nl = t.indexOf("\n", c); const end = nl < 0 ? t.length : nl; L.set(key, t.slice(c + 1, end)); i = end + 1; }
  }
  const fill = (v) => (typeof v === "string" && /^\$\d+$/.test(v) && T.has(v.slice(1)) ? T.get(v.slice(1)) : v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
  let value; try { const h = JSON.parse(L.get("0")); value = fill(JSON.parse(L.get(h.a.replace("$@", "")))); } catch {}
  return { value, status: r.status, cookie: r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0] };
}
const login = async (e) => (await call("auth-actions.loginUser", [e, creds[e].password], null, "/login")).cookie;
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d && !ok ? "  — " + String(d).slice(0, 260) : ""}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sorted = (x) => JSON.stringify([...(x ?? [])].sort());
import { createHmac } from "crypto";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const b32d = (s) => { let bits = 0, v = 0; const o = []; for (const ch of s.replace(/\s+/g, "").toUpperCase()) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (secret, step) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", b32d(secret)).update(m).digest(); const o = h[h.length - 1] & 15; return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0"); };
const stepNow = () => Math.floor(Date.now() / 30000);
// stay away from a 30-second boundary so the "next step" code stays valid during the check
const safeTime = async () => { while (Date.now() % 30000 > 20000) await wait(500); };

// ---- health check (uptime)
let h = await (await fetch(base + "/api/public/health")).json().catch(() => ({}));
check("health check answers without login", h.ok === true, JSON.stringify(h));
h = await (await fetch(base + "/api/public/health?db=1")).json().catch(() => ({}));
check("health check with database answers", h.ok === true && h.db === "ok", JSON.stringify(h));

const SA = "superadmin@test.vyora.local";
let sa = await login(SA);
check("Super Admin signs in with only the password while two-step is off", Boolean(sa));
const admin = await login("admin@test.vyora.local");
let r = await call("mfa-actions.getMyTwoStepStatus", [], sa, "/admin/security");
check("status: off", r.value?.success === true && r.value.enabled === false, JSON.stringify(r.value));
r = await call("mfa-actions.getMyTwoStepStatus", [], await login("reception@test.vyora.local"), "/admin/security");
check("reception cannot open two-step settings", r.value?.success !== true, JSON.stringify(r.value));

r = await call("mfa-actions.startTwoStepSetup", [], sa, "/admin/security");
const secret = String(r.value?.secret ?? "").replace(/\s+/g, "");
check("setup gives a QR code and a key", r.value?.success === true && r.value.qr?.startsWith("data:image/png") && secret.length >= 32, JSON.stringify(r.value).slice(0, 120));
const stored = (await q(`select mfa_secret, mfa_enabled_at from users where id='usr_t_super'`))[0];
check("secret stored encrypted (not the plain key), not on yet", stored.mfa_secret && !stored.mfa_secret.includes(secret) && stored.mfa_secret.startsWith("v1.") && !stored.mfa_enabled_at, JSON.stringify(stored).slice(0, 80));
r = await call("mfa-actions.confirmTwoStepSetup", ["000000"], sa, "/admin/security");
check("wrong confirm code refused", r.value?.success === false);
await safeTime();
r = await call("mfa-actions.confirmTwoStepSetup", [totp(secret, stepNow())], sa, "/admin/security");
check("right confirm code turns it on", r.value?.success === true, JSON.stringify(r.value));

r = await call("auth-actions.loginUser", [SA, creds[SA].password], null, "/login");
check("password alone no longer signs in: asks for the code, no session", r.value?.needCode === true && Boolean(r.value.ticket) && !r.cookie, JSON.stringify(r.value).slice(0, 120));
const ticket = r.value?.ticket;
r = await call("auth-actions.loginUser", [SA, "wrong-password-x"], null, "/login");
check("wrong password still refused (no code asked)", r.value?.success === false && !r.value?.needCode);
await q(`update users set failed_attempts=0, locked_until=null where id='usr_t_super'`);
r = await call("auth-actions.verifyLoginCode", [ticket, "123456"], null, "/login");
check("wrong code refused and counted", r.value?.success === false && /attempt/.test(r.value?.error ?? "") && !r.cookie, JSON.stringify(r.value));
r = await call("auth-actions.verifyLoginCode", ["junk.ticket.x", totp(secret, stepNow() + 1)], null, "/login");
check("a made-up ticket is refused", r.value?.success === false && r.value?.restart === true);
const cookieAsTicket = sa.split("=")[1];
r = await call("auth-actions.verifyLoginCode", [cookieAsTicket, totp(secret, stepNow() + 1)], null, "/login");
check("a session cookie cannot be used as a ticket", r.value?.success === false);
await safeTime();
const good = totp(secret, stepNow() + 1);
r = await call("auth-actions.verifyLoginCode", [ticket, good], null, "/login");
check("password + right code → signed in", r.value?.success === true && Boolean(r.cookie), JSON.stringify(r.value));
sa = r.cookie;
r = await call("auth-actions.loginUser", [SA, creds[SA].password], null, "/login");
const r2 = await call("auth-actions.verifyLoginCode", [r.value?.ticket, good], null, "/login");
check("the same code cannot be used twice", r2.value?.success === false && !r2.cookie, JSON.stringify(r2.value));
const fa = (await q(`select failed_attempts from users where id='usr_t_super'`))[0].failed_attempts;
check("a successful sign-in reset the wrong-try counter earlier (count now from the reuse only)", fa === 1, String(fa));
await q(`update users set failed_attempts=0 where id='usr_t_super'`);

// ---- camp laptop link: code needed too
const cs = async (action, body) => { const x = await fetch(base + "/api/camp-sync/" + action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { status: x.status, body: await x.json().catch(() => ({})) }; };
let l = await cs("camps", { email: SA, password: creds[SA].password });
check("camp laptop: password alone refused when two-step is on", l.status === 401 && /two-step/i.test(JSON.stringify(l.body)), JSON.stringify(l));
await safeTime();
l = await cs("camps", { email: SA, password: creds[SA].password, code: totp(secret, stepNow() + 1) });
// the "next step" code may equal the one already used: then wait one step
if (l.status !== 200) { await wait(31000); await safeTime(); l = await cs("camps", { email: SA, password: creds[SA].password, code: totp(secret, stepNow() + 1) }); }
check("camp laptop: with the code → camp list + 10-minute pass", l.status === 200 && Array.isArray(l.body?.camps) && Boolean(l.body?.linkPass), JSON.stringify(l).slice(0, 200));
const lp = await cs("link", { campId: "__none__", linkPass: "fake.pass.x" });
check("camp laptop: a fake pass is refused", lp.status === 401, JSON.stringify(lp));
const coordL = await cs("camps", { email: "coordinator@test.vyora.local", password: creds["coordinator@test.vyora.local"].password });
check("camp laptop: a Coordinator without two-step still links with the password (old laptops keep working)", coordL.status === 200 && Boolean(coordL.body?.linkPass), JSON.stringify(coordL).slice(0, 160));

// ---- Users page + lost phone
r = await call("admin-actions.getAdminUsers", [], sa, "/admin/users");
const row = (Array.isArray(r.value) ? r.value : []).find((u) => u.id === "usr_t_super");
check("Users list shows '2-step ON' (never the secret)", row?.twoStepOn === true && !("mfaSecret" in row), JSON.stringify(row).slice(0, 200));
r = await call("mfa-actions.resetTwoStepFor", ["usr_t_super"], admin, "/admin/users");
check("an Admin cannot reset two-step login", r.value?.success !== true);
r = await call("mfa-actions.resetTwoStepFor", ["usr_t_super"], sa, "/admin/users");
check("a Super Admin cannot reset their own here (uses My security)", r.value?.success === false);
await q(`insert into users (id, name, email, password_hash, role, is_active) select 'usr_t_super2', 'TEST Super Admin 2', 'superadmin2@test.vyora.local', password_hash, 'SUPER_ADMIN', true from users where id='usr_t_super' on conflict (id) do nothing`);
creds["superadmin2@test.vyora.local"] = creds[SA];
const sa2 = await login("superadmin2@test.vyora.local");
r = await call("mfa-actions.resetTwoStepFor", ["usr_t_super"], sa2, "/admin/users");
check("second Super Admin resets it (lost phone)", r.value?.success === true, JSON.stringify(r.value));
check("…and that is logged", (await q(`select count(*)::int n from audit_logs where action='TWO_STEP_RESET' and entity_id='usr_t_super'`))[0].n === 1);
check("after the reset the password alone signs in again", Boolean(await login(SA)));
check("turning on / signing in with two-step is logged", (await q(`select count(*)::int n from audit_logs where action='TWO_STEP_ON' and entity_id='usr_t_super'`))[0].n === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
