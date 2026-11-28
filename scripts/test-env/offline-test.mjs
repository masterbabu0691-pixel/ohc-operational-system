// "Keep and retry" test on the CI server: nurse goes offline, marks arrived + saves vitals,
// sees the waiting banner, comes back online, entries are sent; check the database.
import { createRequire } from "module";
import fs from "fs";
const [root, credsFile, out] = process.argv.slice(2);
const require = createRequire(root + "/package.json");
const puppeteer = require("puppeteer-core");
const { neon } = require("@neondatabase/serverless");
const env = Object.fromEntries(fs.readFileSync(root + "/.env.ci", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const sql = neon(env.DATABASE_URL);
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const base = "http://localhost:3100";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);

// Check one person in at Reception first (fresh test data has nobody checked in).
{
  const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
  const ids = {};
  for (const [id, v] of Object.entries(manifest.node)) { const w = Object.values(v.workers)[0]; ids[w.exportedName] = id; }
  const post = async (name, args, cookie, path) => {
    const res = await fetch(base + path, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
    return { text: await res.text(), cookie: res.headers.get("set-cookie") };
  };
  const lg = await post("loginUser", ["reception@test.vyora.local", creds["reception@test.vyora.local"].password], null, "/login");
  const ck = lg.cookie.match(/ohc_session=[^;]+/)[0];
  const r = await post("receptionCheckIn", [{ employeeId: "emp_testA1", campId: "cmp_testA", heightCm: "170", weightKg: "70" }], ck, "/reception");
  check("Reception checked in a test patient", /"success":true/.test(r.text), r.text.slice(0, 120));
}

const b = await puppeteer.launch({ executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true });
const p = await b.newPage();
p.on("dialog", async (d) => { results.push(`NOTE  pop-up: ${d.message()}`); await d.accept(); });
await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await p.goto(base + "/login", { waitUntil: "networkidle0" });
await p.type('input[type="email"]', "nurse@test.vyora.local");
await p.type('input[type="password"]', creds["nurse@test.vyora.local"].password);
await Promise.all([p.waitForNavigation({ waitUntil: "networkidle0" }).catch(() => {}), p.keyboard.press("Enter")]);
await p.goto(base + "/nurse", { waitUntil: "networkidle0" });
await p.waitForFunction(() => Array.from(document.querySelectorAll("select option")).some((o) => o.value === "cmp_testA"), { timeout: 30000 });
await p.evaluate(() => { const sel = Array.from(document.querySelectorAll("select")).find((x) => Array.from(x.options).some((o) => o.value === "cmp_testA")); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(sel, "cmp_testA"); sel.dispatchEvent(new Event("change", { bubbles: true })); });
await p.waitForFunction(() => document.querySelectorAll("div.cursor-pointer").length > 0, { timeout: 30000 });
const name = await p.evaluate(() => {
  const el = Array.from(document.querySelectorAll("div.cursor-pointer")).find((e) => e.offsetParent !== null);
  el.click();
  return el.querySelector(".font-bold")?.textContent?.trim() ?? el.textContent.trim().split("\n")[0];
});
await wait(1500);
const emp = (await sql.query("select id from employees where camp_id='cmp_testA' and full_name=$1", [name]))[0];
check("Picked a waiting patient", Boolean(emp), name);

// ---- go offline
await p.setOfflineMode(true);
await wait(500);
await p.evaluate(() => Array.from(document.querySelectorAll("button")).find((x) => /Mark As Arrived/.test(x.textContent || ""))?.click());
await wait(1500);
const banner1 = await p.evaluate(() => document.body.innerText.match(/\d+ entr(y|ies) waiting to send[^\n]*/)?.[0] ?? "");
check("Offline 'Mark as Arrived' is kept on the device (banner shows 1 waiting)", /1 entry waiting/.test(banner1), banner1);
const inputs = await p.$$('input[type="number"]');
const vals = ["131", "84", "77", "98"];
for (let i = 0; i < 4; i++) await inputs[i].type(vals[i]);
await p.evaluate(() => Array.from(document.querySelectorAll("button")).find((x) => /Save Vitals/.test(x.textContent || ""))?.click());
await wait(2000);
const banner2 = await p.evaluate(() => document.body.innerText.match(/\d+ entr(y|ies) waiting to send[^\n]*/)?.[0] ?? "");
check("Offline 'Save Vitals' is kept too (2 waiting, no error)", /2 entries waiting/.test(banner2), banner2);
await p.screenshot({ path: out + "/offline-waiting.png" });
const before = (await sql.query("select nurse_bp_systolic from employees where id=$1", [emp?.id]))[0];
check("Nothing reached the server while offline", !before?.nurse_bp_systolic, JSON.stringify(before));
const stored = await p.evaluate(() => JSON.parse(localStorage.getItem("ohc.saveQueue.v1") || "[]").map((x) => x.action));
check("Kept in order on the device (arrival first, then vitals)", stored.join(",") === "toggleEmployeeArrivalAtStation,submitNurseVitals", stored.join(","));

// ---- back online
await p.setOfflineMode(false);
let gone = false;
for (let i = 0; i < 30 && !gone; i++) {
  await wait(1000);
  gone = await p.evaluate(() => !/waiting to send/.test(document.body.innerText));
}
check("Back online: entries are sent automatically and the banner disappears", gone);
const after = (await sql.query("select nurse_bp_systolic, nurse_bp_diastolic, nurse_pulse_bpm from employees where id=$1", [emp?.id]))[0];
const chk = (await sql.query("select arrival_status from station_checklist where employee_id=$1 and station='NURSING_STATION'", [emp?.id]))[0];
check("Vitals are on the server exactly as typed", after?.nurse_bp_systolic === "131" && after?.nurse_bp_diastolic === "84" && after?.nurse_pulse_bpm === "77", JSON.stringify(after));
check("…and the desk is completed (arrival replayed safely before the save)", chk?.arrival_status === "COMPLETED", JSON.stringify(chk));
const left = await p.evaluate(() => localStorage.getItem("ohc.saveQueue.v1"));
check("Nothing patient-related is left on the device after sending", left === "[]", String(left));
await p.screenshot({ path: out + "/offline-sent.png" });
await b.close();
console.log(results.join("\n"));
