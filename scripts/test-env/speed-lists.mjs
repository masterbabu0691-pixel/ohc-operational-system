// Speed test (TEST database only): a big made-up camp (3,000 checked-in people, lab results, doctor reviews),
// then the Lab and MRD screens' loaders – old full load vs new page – timed through the real test server.
import fs from "fs"; import { createRequire } from "module";
import { fileURLToPath as __f } from "url";
const root = __f(new URL("../..", import.meta.url)).split(String.fromCharCode(92)).join("/").replace(/[/]$/, ""), base = "http://localhost:3100";
const require = createRequire(root + "/package.json");
const { sqlClient } = await import("file:///" + root + "/scripts/test-env/dbclient.mjs");
const url = fs.readFileSync(root + "/.env.ci", "utf8").match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^["']|["']$/g, "");
if (!url.includes("vyora_ci")) process.exit(2);
const sql = sqlClient(require, url); const q = (t, p = []) => sql.query(t, p);
const creds = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const manifest = JSON.parse(fs.readFileSync(root + "/.next/server/server-reference-manifest.json", "utf8"));
const aid = (f, n) => Object.entries(manifest.node).find(([, v]) => { const w = Object.values(v.workers)[0]; return w.filename.endsWith(f) && w.exportedName === n; })[0];
async function call(f, n, args, cookie, p) {
  const t0 = Date.now();
  const r = await fetch(base + p, { method: "POST", redirect: "manual", headers: { "Next-Action": aid(f, n), "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
  const text = await r.text();
  return { ms: Date.now() - t0, kb: Math.round(text.length / 1024), cookie: r.headers.get("set-cookie")?.match(/ohc_session=[^;]+/)?.[0] };
}
const N = 3000;
await q(`delete from diagnostic_records where camp_id='cmp_big'`); await q(`delete from doctor_reviews where camp_id='cmp_big'`);
await q(`delete from station_checklist where camp_id='cmp_big'`); await q(`delete from employees where camp_id='cmp_big'`); await q(`delete from camps where id='cmp_big'`);
const snap = (await q(`select config_snapshot from camps where id='cmp_testA'`))[0].config_snapshot;
await q(`insert into camps (id, client_id, package_id, name, location, start_date, end_date, status, config_snapshot, snapshot_at) values ('cmp_big','cli_testA','pkg_testA','BIG SPEED TEST','X', current_date, current_date, 'ACTIVE', $1::jsonb, now())`, [JSON.stringify(snap)]);
await q(`insert into employees (id, uhid, client_id, camp_id, emp_code, full_name, check_in_status, age, gender)
  select 'big_'||g, 'VYOHC-2026-9'||lpad(g::text,5,'0'), 'cli_testA', 'cmp_big', 'BIG'||lpad(g::text,5,'0'), 'Speed Person '||g, 'CHECKED_IN', 20 + g % 40, (case when g % 2 = 0 then 'MALE' else 'FEMALE' end) from generate_series(1, ${N}) g`);
await q(`insert into station_checklist (id, employee_id, camp_id, station, arrival_status, is_locked) select 'bigchk_'||g, 'big_'||g, 'cmp_big', 'PATHOLOGY_LAB', (case when g % 3 = 0 then 'COMPLETED' else 'PENDING' end)::station_arrival_status, false from generate_series(1, ${N}) g`);
for (const st of ["PATHOLOGY_LAB", "CHEST_XRAY", "VITALS_ANTHROPOMETRY"])
  await q(`insert into diagnostic_records (id, employee_id, camp_id, station, structured_data, entered_by, findings_summary)
    select 'bigdr_${st}_'||g, 'big_'||g, 'cmp_big', '${st}', '{"hb":"13.2","wbc":"7.1","platelets":"250","rbcCount":"4.8"}'::jsonb, 'speed test', 'Normal findings recorded for the speed test' from generate_series(1, ${N}) g`);
await q(`insert into doctor_reviews (id, employee_id, camp_id, doctor_id, doctor_name, doctor_reg_no, fitness_status) select 'bigrev_'||g, 'big_'||g, 'cmp_big', 'usr_t_office', 'TEST Dr', 'TEST-1', (case when g % 10 = 0 then 'UNFIT' else 'FIT' end)::fitness_status from generate_series(1, ${N}) g`);
console.log(`big camp ready: ${N} people, ${N * 3} results, ${N} reviews`);
await new Promise((r) => setTimeout(r, 2000));
const lab = (await call("auth-actions.ts", "loginUser", ["lab@test.vyora.local", creds["lab@test.vyora.local"].password], null, "/login")).cookie;
const sa = (await call("auth-actions.ts", "loginUser", ["superadmin@test.vyora.local", creds["superadmin@test.vyora.local"].password], null, "/login")).cookie;
const best = async (f) => { const r = []; for (let i = 0; i < 3; i++) r.push(await f()); return r.sort((a, b) => a.ms - b.ms)[1]; };
const labOld = await best(() => call("diagnostic-actions.ts", "getLabQueue", ["cmp_big"], lab, "/lab"));
const labNew = await best(() => call("diagnostic-actions.ts", "getLabQueue", ["cmp_big", { search: "", limit: 100 }], lab, "/lab"));
const labSum = await best(() => call("diagnostic-actions.ts", "getLabQueueSummary", ["cmp_big"], lab, "/lab"));
const labSearch = await best(() => call("diagnostic-actions.ts", "getLabQueue", ["cmp_big", { search: "Speed Person 2999", limit: 100 }], lab, "/lab"));
const mrdOld = await best(() => call("mrd-actions.ts", "getCampMrdRecords", ["cmp_big"], sa, "/mrd"));
const mrdNew = await best(() => call("mrd-actions.ts", "getCampMrdList", ["cmp_big", { search: "", limit: 100 }], sa, "/mrd"));
const mrdSearch = await best(() => call("mrd-actions.ts", "getCampMrdList", ["cmp_big", { search: "BIG02999", limit: 100 }], sa, "/mrd"));
const row = (n, x) => console.log(`${n.padEnd(44)} ${String(x.ms).padStart(6)} ms ${String(x.kb).padStart(7)} KB`);
row("Lab list – OLD (everyone, every 8 s)", labOld);
row("Lab list – NEW (first 100) + summary", { ms: labNew.ms + labSum.ms, kb: labNew.kb + labSum.kb });
row("Lab search for one person – NEW", labSearch);
row("MRD list – OLD (everyone, every 8 s)", mrdOld);
row("MRD list – NEW (first 100 + counts)", mrdNew);
row("MRD search for one person – NEW", mrdSearch);
await q(`delete from diagnostic_records where camp_id='cmp_big'`); await q(`delete from doctor_reviews where camp_id='cmp_big'`);
await q(`delete from station_checklist where camp_id='cmp_big'`); await q(`delete from employees where camp_id='cmp_big'`); await q(`delete from camps where id='cmp_big'`);
console.log("big camp removed");
