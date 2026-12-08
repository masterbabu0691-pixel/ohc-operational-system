// REPORT AUTOMATION – lab PDFs (owner 08-12-2026). One command, no clicking:
//   reads every PDF in a folder → matches it to ONE person of the camp (src/lib/report-match.ts: kit barcode / UHID /
//   employee code AND name) → reads the lab values (src/lib/lab-reader.ts) → saves the SURE ones through the system's own
//   endpoints with a Lab login (upload + mark at lab + saveLabPathologyResult: the same checks as the Lab desk).
// Never saved automatically (listed in the Excel instead, owner choices 08-12): not SURE, a printed value not read,
// "results to follow", a whole test not on the report (e.g. Zinc still at the lab), name double-check differs, scans.
// Safe to run again: people already saved are skipped; a ledger remembers files already saved.
//
// Usage: npx tsx scripts/ops/report-auto-lab.ts <baseUrl> <campName> <folder> <loginFile> [--save]
//   without --save = dry run (nothing written). loginFile: line 1 email, line 2 password (never printed).
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { matchReport, type MatchCandidate } from "../../src/lib/report-match";
import { parseLabTextWithAliases, itemsToLines, checkPdfIdentityMatch, pendingResultsNote } from "../../src/lib/lab-reader";
import { STANDARD_LAB_PARAMETERS, isParamAbnormal, type LabParameter } from "../../src/lib/lab-params";

const [baseArg, campName, folder, loginFile] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const SAVE = process.argv.includes("--save");
if (!baseArg || !campName || !folder || !loginFile) {
  console.error("Usage: npx tsx scripts/ops/report-auto-lab.ts <baseUrl> <campName> <folder> <loginFile> [--save]");
  process.exit(2);
}
const base = baseArg.replace(/\/+$/, "");
const root = path.resolve(__dirname, "../..");

// ---------------------------------------------------------------- talking to the system (its own server actions)
const ids: Record<string, string> = {};
let cookie = "";
async function learnIds(paths: string[]) {
  const seen = new Set<string>();
  for (const p of paths) {
    const html = await (await fetch(base + p, { headers: cookie ? { Cookie: cookie } : {} })).text();
    for (const src of new Set([...html.matchAll(/\/_next\/static\/chunks\/[^"'\s]+\.js/g)].map((m) => m[0]))) {
      if (seen.has(src)) continue;
      seen.add(src);
      const js = await (await fetch(base + src)).text();
      for (const m of js.matchAll(/createServerReference\)\("([0-9a-f]+)",[^)]*?"([A-Za-z0-9_]+)"\)/g)) ids[m[2]] = m[1];
    }
  }
}
async function call<T = unknown>(name: string, args: unknown[], page: string): Promise<{ value: T | null; setCookie: string | null }> {
  if (!ids[name]) throw new Error(`The system did not offer "${name}" – is the login allowed on the Lab desk?`);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(base + page, { method: "POST", redirect: "manual", headers: { "Next-Action": ids[name], "Content-Type": "text/plain;charset=UTF-8", Accept: "text/x-component", Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(args) });
      const text = await res.text();
      const lines = new Map(text.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1)]));
      let value: T | null = null;
      try {
        const h = JSON.parse(lines.get("0") ?? "{}");
        value = JSON.parse(lines.get(String(h.a).replace("$@", "")) ?? "null");
      } catch {
        /* no value */
      }
      return { value, setCookie: res.headers.get("set-cookie") };
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
}
async function upload(file: string, campId: string, employeeId: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(file)], { type: "application/pdf" }), path.basename(file));
  form.append("kind", "LAB_REPORT");
  form.append("station", "PATHOLOGY_LAB");
  form.append("campId", campId);
  form.append("employeeId", employeeId);
  const res = await fetch(base + "/api/files", { method: "POST", body: form, headers: { Cookie: cookie, Origin: base } });
  const body = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; file?: { id: string } };
  if (!res.ok || !body.success || !body.file) throw new Error(body.error || `upload failed (${res.status})`);
  return body.file.id;
}

// ---------------------------------------------------------------- reading a PDF (same line logic as the Lab desk)
async function pdfText(file: string): Promise<string> {
  const pdfjs = await import("file:///" + path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.mjs").replace(/\\/g, "/"));
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  let text = "";
  for (let n = 1; n <= doc.numPages; n++) {
    const c = await (await doc.getPage(n)).getTextContent();
    text += `\n--- Page ${n} ---\n` + itemsToLines(c.items as { str: string; transform: number[] }[]);
  }
  await doc.cleanup?.();
  return text;
}

type QueueRow = { employeeId: string; empCode: string; fullName: string; uhid: string | null; labKitBarcode: string | null; gender: string | null; isLocked: boolean; checklistStatus: string; arrivalStatus: string; labTests: { id: string; code: string; name: string; keys: string[] }[] };

async function main() {
  const [email, password] = fs.readFileSync(loginFile, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!email || !password) throw new Error("login file: line 1 email, line 2 password");
  console.log(`${SAVE ? "SAVING" : "DRY RUN (nothing is written)"} · ${base} · camp "${campName}"`);
  await learnIds(["/login"]);
  const lg = await call<{ success?: boolean; error?: string; needCode?: boolean }>("loginUser", [email, password], "/login");
  cookie = lg.setCookie?.match(/ohc_session=[^;]+/)?.[0] ?? "";
  if (!cookie) throw new Error(`login refused: ${lg.value?.error ?? (lg.value?.needCode ? "two-step code needed – use a login without two-step" : "unknown")}`);
  await learnIds(["/lab"]);
  const camps = ((await call<{ id: string; name: string }[]>("getCampsList", [], "/lab")).value ?? []) as { id: string; name: string }[];
  const camp = camps.find((c) => c.name.trim().toLowerCase() === campName.trim().toLowerCase()) ?? camps.find((c) => c.name.toLowerCase().includes(campName.toLowerCase()));
  if (!camp) throw new Error(`camp "${campName}" not found for this login`);
  const queue = ((await call<QueueRow[]>("getLabQueue", [camp.id], "/lab")).value ?? []) as QueueRow[];
  const liveLib = ((await call<LabParameter[]>("getLabParameterAliases", [], "/lab")).value ?? []) as LabParameter[];
  // the system's library + the built-in spellings (a short custom list must not hide e.g. "Proteins", "R.B.C.")
  const std = new Map(STANDARD_LAB_PARAMETERS.map((p) => [p.canonicalKey, p]));
  const library = liveLib.map((p) => ({ ...p, aliases: Array.from(new Set([...(p.aliases ?? []), ...(std.get(p.canonicalKey)?.aliases ?? [])])) }));
  const people = queue.filter((p) => (p.labTests ?? []).length > 0);
  const candidates: MatchCandidate[] = people.map((p) => ({ id: p.employeeId, code: p.empCode, name: p.fullName ?? "", uhid: p.uhid, kit: p.labKitBarcode }));
  console.log(`camp found · ${people.length} people with lab tests · ${people.filter((p) => p.isLocked || p.checklistStatus === "COMPLETED").length} already saved`);

  // one memory file per system (demo and live never mix)
  const ledgerFile = path.join(folder, `.report-automation-ledger-${new URL(base).host.replace(/[^a-z0-9]/gi, "_")}.json`);
  const ledger: Record<string, { employeeId: string; at: string }> = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, "utf8")) : {};
  const files = fs.readdirSync(folder, { recursive: true }).map(String).filter((f) => /\.pdf$/i.test(f)).sort();
  const out: Record<string, string | number>[] = [];
  const shaSeen = new Map<string, string>();
  const doneEmp = new Set<string>();
  for (const [i, rel] of files.entries()) {
    const file = path.join(folder, rel);
    const row: Record<string, string | number> = { File: rel, Result: "", Employee: "", "Matched by": "", "Values saved": 0, Reason: "" };
    try {
      const bytes = fs.readFileSync(file);
      const sha = crypto.createHash("sha256").update(bytes).digest("hex");
      if (shaSeen.has(sha)) { Object.assign(row, { Result: "DUPLICATE FILE", Reason: `same file as ${shaSeen.get(sha)}` }); out.push(row); continue; }
      shaSeen.set(sha, rel);
      if (bytes.length > 4 * 1024 * 1024) { Object.assign(row, { Result: "CHECK", Reason: "larger than 4 MB – use the Lab desk" }); out.push(row); continue; }
      const text = await pdfText(file);
      if (text.replace(/\s|-+ Page \d+ -+/g, "").length < 200) { Object.assign(row, { Result: "CHECK", Reason: "scanned PDF (no text) – use the Lab desk (OCR)" }); out.push(row); continue; }
      const m = matchReport(path.basename(rel), text, candidates);
      const p = people.find((x) => x.employeeId === m.employeeId);
      row["Matched by"] = m.rule;
      if (p) row.Employee = `${p.empCode} – ${p.fullName}`;
      if (m.status !== "SURE" || !p) { Object.assign(row, { Result: m.status === "NOT_FOUND" ? "NOT FOUND" : m.status.replace("_", " "), Reason: m.reason }); out.push(row); continue; }
      if (p.isLocked || p.checklistStatus === "COMPLETED") { Object.assign(row, { Result: "ALREADY SAVED", Reason: ledger[sha] ? "saved by an earlier run" : "lab values were already saved for this person" }); out.push(row); continue; }
      if (doneEmp.has(p.employeeId)) { Object.assign(row, { Result: "CHECK", Reason: "a second report for the same person in this folder" }); out.push(row); continue; }
      // values (only this person's parameters)
      const keys = p.labTests.filter((t) => t.code !== "SRV_BLOOD_GROUP" && t.code !== "SRV_BLOOD GROUP").flatMap((t) => t.keys);
      const parsed = parseLabTextWithAliases(text, library);
      const values: Record<string, string> = {};
      for (const k of keys) if (parsed[k]) values[k] = parsed[k];
      const upper = text.toUpperCase();
      const printed = (k: string) => (library.find((x) => x.canonicalKey === k)?.aliases ?? []).some((a) => a && upper.includes(a.toUpperCase()));
      const label = (k: string) => library.find((x) => x.canonicalKey === k)?.displayLabel ?? k;
      const missing = keys.filter((k) => !values[k] && printed(k)).map(label);
      const needsBg = p.labTests.some((t) => t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP");
      if (needsBg && !parsed.bloodGroup) missing.push("Blood group");
      const isBg = (t: { code: string }) => t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP";
      // Blood group is read into its own box (checked above), not as values.
      const testsMissing = p.labTests.filter((t) => !isBg(t) && t.keys.length && t.keys.every((k) => !values[k] && !printed(k))).map((t) => t.name);
      const pending = pendingResultsNote(text);
      const idc = checkPdfIdentityMatch(text, { fullName: p.fullName, uhid: p.uhid, labKitBarcode: p.labKitBarcode });
      const why = missing.length ? `printed but not read: ${missing.join(", ")}` : pending ? `report says: ${pending}` : testsMissing.length ? `test not on this report yet: ${testsMissing.join(", ")}` : idc.mismatch ? `name double-check differs: ${idc.note}` : !Object.keys(values).length ? "no values read" : "";
      if (why) { Object.assign(row, { Result: "CHECK", Reason: why }); out.push(row); continue; }
      if (!SAVE) { Object.assign(row, { Result: "WOULD SAVE", "Values saved": Object.keys(values).length }); out.push(row); continue; }
      // save – the system's own endpoints and checks
      const fileId = await upload(file, camp.id, p.employeeId);
      if (p.arrivalStatus !== "ARRIVED") {
        const a = await call<{ success?: boolean; error?: string }>("markDiagnosticArrived", [p.employeeId, camp.id, "PATHOLOGY_LAB", "ARRIVED"], "/lab");
        if (!a.value?.success) throw new Error(a.value?.error ?? "could not mark at the lab");
      }
      const libMap = new Map(library.map((x) => [x.canonicalKey, x]));
      const res = await call<{ success?: boolean; error?: string }>("saveLabPathologyResult", [{ employeeId: p.employeeId, campId: camp.id, bloodGroup: parsed.bloodGroup ?? "", labValues: values, findingsSummary: "", isAbnormal: Object.entries(values).some(([k, v]) => isParamAbnormal(v, libMap.get(k), p.gender)), extractedViaOcr: true, fileIds: [fileId], extraServiceIds: [] }], "/lab");
      if (!res.value?.success) throw new Error(res.value?.error ?? "not saved");
      ledger[sha] = { employeeId: p.employeeId, at: new Date().toISOString() };
      fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 1));
      doneEmp.add(p.employeeId);
      Object.assign(row, { Result: "SAVED", "Values saved": Object.keys(values).length });
      out.push(row);
    } catch (e) {
      Object.assign(row, { Result: "FAILED", Reason: e instanceof Error ? e.message : String(e) });
      out.push(row);
    }
    if ((i + 1) % 10 === 0) console.log(`  ${i + 1}/${files.length} files…`);
  }
  // report
  const XLSX = await import("file:///" + path.join(root, "node_modules/xlsx/xlsx.mjs").replace(/\\/g, "/"));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out.filter((r) => r.Result !== "SAVED" && r.Result !== "WOULD SAVE" && r.Result !== "ALREADY SAVED")), "Needs attention");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(out.filter((r) => r.Result === "SAVED" || r.Result === "WOULD SAVE" || r.Result === "ALREADY SAVED")), SAVE ? "Saved" : "Would save");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const xlsxFile = `D:/Vyora-Exports/Lab_Automation_${SAVE ? "run" : "dryrun"}_${stamp}.xlsx`;
  fs.mkdirSync("D:/Vyora-Exports", { recursive: true });
  fs.writeFileSync(xlsxFile, XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
  const sum: Record<string, number> = {};
  for (const r of out) sum[String(r.Result)] = (sum[String(r.Result)] ?? 0) + 1;
  console.log(`DONE · ${files.length} files · ${JSON.stringify(sum)}`);
  console.log(`Excel: ${xlsxFile}`);
}
main().catch((e) => {
  console.error("STOPPED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
