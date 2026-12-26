"use client";
// BULK REPORT UPLOAD (owner 08-12-2026): Client → Camp → Station → choose files → "Analyze Reports" → one table →
// "Approve & Upload Verified Reports". Files are read in this browser (PDF text, the existing OCR only when needed),
// matched to ONE person by deterministic rules (src/lib/report-match.ts):
//   kit barcode / UHID / employee code AND name agree = Verified (bulk approval allowed);
//   name only, same name, conflicts, unregistered kit = never automatic (shown separately, manual check with a tick).
// Saving uses the existing desk paths with all their server checks (authorization, client/camp isolation, one report
// per result, nothing overwritten): Pathology → upload + saveLabPathologyResult (values read from the report, never
// invented; missing stay empty); other stations → upload + attachDiagnosticReport on the person's "report pending" result.
// Nothing is marked fit, signed or completed clinically; the office doctor still reviews and signs.
// Owner 17-12-2026: Camp = "All camp locations" – the people of every camp location of the client are matched together;
// each report is saved to the matched employee in THAT employee's own camp (same server checks per camp). A name that
// fits people in two camp locations is "Same name – verify" (camp shown next to each person; never automatic).
import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Eye, FileSpreadsheet, Loader2, Search, Upload, XCircle } from "lucide-react";
import { getCampsList } from "@/actions/camp-actions";
import { listDesks } from "@/actions/desk-actions";
import { attachDiagnosticReport, getAlreadyUploadedFiles, getBulkCandidates, getDiagnosticTechnicianScope, getLabParameterAliases, getLabQueue, markDiagnosticArrived, saveLabPathologyResult, saveReportForUnrecordedTest } from "@/actions/diagnostic-actions";
import { readLabReportText, parseLabTextWithAliases, checkPdfIdentityMatch, pendingResultsNote, printedPatientNames } from "@/lib/lab-reader";
import { isParamAbnormal, type LabParameter } from "@/lib/lab-params";
import { matchReport, reportImpression, type MatchCandidate, type MatchResult } from "@/lib/report-match";
import { uploadClinicalFile } from "@/lib/upload-client";
import { notify } from "@/lib/notify";
import { ReportCoverage } from "@/components/reports/ReportCoverage";

type LabRow = Awaited<ReturnType<typeof getLabQueue>>[number];
// owner 16-12-2026: every checked-in person (state: pending = waiting for report · none = no result yet · done)
type PendingRow = Awaited<ReturnType<typeof getBulkCandidates>>[number];
type Camp = { id: string; name: string; clientId: string; clientName: string };
type Item = {
  key: string;
  file: File;
  url: string;
  sha: string;
  state: "selected" | "reading" | "ready" | "saving" | "saved" | "failed" | "duplicate" | "already";
  progress: string;
  text: string;
  printedName: string;
  match: MatchResult | null;
  chosen: string;
  confirmed: boolean;
  values: Record<string, string>;
  bloodGroup: string;
  missing: string[];
  notOnReport: string[];
  pendingNote: string;
  testsMissing: string[];
  idMismatch: boolean;
  idNote: string;
  findings: string;
  error: string;
};

const BUILT_IN: { station: string; label: string }[] = [
  { station: "PATHOLOGY_LAB", label: "Pathology (lab reports)" },
  { station: "CHEST_XRAY", label: "Chest X-ray" },
  { station: "SPIROMETRY_PFT", label: "PFT (Spirometry)" },
  { station: "AUDIOMETRY", label: "Audiometry" },
  { station: "ECG", label: "ECG" },
];
const isBg = (t: { code: string }) => t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP";
/** Owner 08-12-2026: kit barcode AND employee code both matched exactly – a different spelling of the name does not block. */
const strongIds = (it: { match: MatchResult | null }) => /kit barcode/.test(it.match?.rule ?? "") && /employee code/.test(it.match?.rule ?? "");

const MAX = 4 * 1024 * 1024;
const ALL = "__ALL__";
const TAGS = ["bg-sky-100 text-sky-800", "bg-violet-100 text-violet-800", "bg-amber-100 text-amber-800", "bg-emerald-100 text-emerald-800", "bg-rose-100 text-rose-800", "bg-teal-100 text-teal-800", "bg-orange-100 text-orange-800", "bg-indigo-100 text-indigo-800"];
async function sha256(file: File): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Status shown in the table (one word or two). */
function statusOf(it: Item, lab: boolean, done?: (id: string) => boolean): { label: string; tone: string; group: "matched" | "unmatched" | "conflict" | "duplicate" | "failed" | "uploaded" | "waiting" | "already" } {
  if (it.state === "saved") return { label: "Uploaded", tone: "bg-emerald-600 text-white", group: "uploaded" };
  if (it.state === "duplicate") return { label: "Duplicate", tone: "bg-slate-300 text-slate-800", group: "duplicate" };
  if (it.state === "already") return { label: "Already uploaded – skipped", tone: "bg-slate-200 text-slate-700", group: "already" };
  if (it.state === "failed") return { label: "Failed", tone: "bg-rose-600 text-white", group: "failed" };
  if (it.state === "selected" || it.state === "reading") return { label: it.state === "reading" ? "Reading…" : "Not analyzed", tone: "bg-slate-100 text-slate-600", group: "waiting" };
  if (it.state === "ready" && it.match?.employeeId && done?.(it.match.employeeId)) return { label: "Already saved", tone: "bg-slate-200 text-slate-700", group: "already" };
  const s = it.match?.status;
  if (s === "SURE" && lab && (it.pendingNote || it.testsMissing.length)) return { label: `Verified · INTERIM (${it.testsMissing.join(", ") || "results pending"})`, tone: "bg-amber-100 text-amber-800", group: "matched" };
  if (s === "SURE") return { label: "Verified match", tone: "bg-emerald-100 text-emerald-800", group: "matched" };
  if (s === "CONFLICT") return { label: "Conflict", tone: "bg-rose-100 text-rose-800", group: "conflict" };
  if (s === "UNREGISTERED_BARCODE") return { label: "Unregistered barcode", tone: "bg-rose-100 text-rose-800", group: "conflict" };
  if (s === "SAME_NAME") return { label: "Same name – verify", tone: "bg-amber-100 text-amber-800", group: "unmatched" };
  if (s === "CHECK") return { label: it.match?.rule === "name only" ? "Name only – verify" : "Verify", tone: "bg-amber-100 text-amber-800", group: "unmatched" };
  return { label: lab ? "Unmatched" : "Unmatched", tone: "bg-slate-200 text-slate-700", group: "unmatched" };
}

export function BulkReportUpload({ initialStation = "" }: { initialStation?: string }) {
  const [camps, setCamps] = useState<Camp[]>([]);
  const [desks, setDesks] = useState<{ station: string; label: string }[]>([]);
  const [clientId, setClientId] = useState("");
  const [campId, setCampId] = useState("");
  const [station, setStation] = useState(initialStation);
  const [labQueue, setLabQueue] = useState<LabRow[]>([]);
  const [pending, setPending] = useState<PendingRow[]>([]);
  const [library, setLibrary] = useState<LabParameter[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingPeople, setLoadingPeople] = useState(false);
  const [coverageKey, setCoverageKey] = useState(0);
  // click a count box → only those rows ("total" = all)
  const [show, setShow] = useState<string>("total");
  const [campFilter, setCampFilter] = useState("");
  // employee → own camp (one employee belongs to exactly one camp)
  const [campOfEmp, setCampOfEmp] = useState<Record<string, string>>({});
  const lab = station === "PATHOLOGY_LAB";
  const allCamps = campId === ALL;
  // owner 26-12-2026: Super Admin / Admin may put the FINAL lab report in place of a saved (interim) one – also after
  // the sign-off; the doctor then confirms it in "Final lab added – review".
  const [isAdmin, setIsAdmin] = useState(false);
  const [replaceMode, setReplaceMode] = useState(false);
  const replacing = lab && isAdmin && replaceMode;

  useEffect(() => {
    getDiagnosticTechnicianScope().then((s) => setIsAdmin(s.role === "SUPER_ADMIN" || s.role === "ADMIN")).catch(() => setIsAdmin(false));
    getCampsList().then((r) => setCamps(((r as Camp[]) ?? []).map((c) => ({ id: c.id, name: c.name, clientId: c.clientId, clientName: c.clientName }))));
    listDesks().then((r) => setDesks((r.desks ?? []).filter((d) => d.active && d.allowReport).map((d) => ({ station: d.code, label: d.name }))));
    getLabParameterAliases().then(setLibrary).catch(() => setLibrary([]));
  }, []);
  const clients = useMemo(() => Array.from(new Map(camps.map((c) => [c.clientId, c.clientName])).entries()).sort((a, b) => a[1].localeCompare(b[1])), [camps]);
  const stations = [...BUILT_IN, ...desks];
  const clientCamps = useMemo(() => camps.filter((c) => c.clientId === clientId), [camps, clientId]);
  const campIds = useMemo(() => (allCamps ? clientCamps.map((c) => c.id) : campId ? [campId] : []), [allCamps, clientCamps, campId]);
  const campName = (id: string | undefined) => camps.find((c) => c.id === id)?.name ?? "";
  const campTag = (id: string | undefined) => TAGS[Math.max(0, clientCamps.findIndex((c) => c.id === id)) % TAGS.length];

  const loadPeople = async () => {
    if (!campIds.length || !station) return;
    setLoadingPeople(true);
    const map: Record<string, string> = {};
    if (lab) {
      const per = await Promise.all(campIds.map(async (id) => (((await getLabQueue(id).catch(() => [])) as LabRow[]) ?? []).map((r) => ((map[r.employeeId] = id), r))));
      setLabQueue(per.flat());
    } else {
      const per = await Promise.all(campIds.map(async (id) => (((await getBulkCandidates(id, station as never).catch(() => [])) as PendingRow[]) ?? []).map((r) => ((map[r.employeeId] = id), r))));
      setPending(per.flat());
    }
    setCampOfEmp(map);
    setLoadingPeople(false);
  };
  useEffect(() => {
    setItems((prev) => prev.map((x) => (x.state === "saved" ? x : { ...x, state: "selected", match: null, chosen: "", confirmed: false, error: "" })));
    setCampFilter("");
    loadPeople();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId, station, campIds.length]);

  // Scope: lab = people with lab tests; other desks = everyone checked in at THIS camp (also people whose result was
  // never saved at the desk – walk-ins / test not in their list; their result is created from the report).
  const candidates: MatchCandidate[] = useMemo(
    () =>
      lab
        ? labQueue.filter((p) => (p.labTests ?? []).length > 0).map((p) => ({ id: p.employeeId, code: p.empCode, name: p.fullName ?? "", uhid: p.uhid, kit: p.labKitBarcode }))
        : pending.map((p) => ({ id: p.employeeId, code: p.empCode, name: p.fullName ?? "", uhid: p.uhid, kit: null })),
    [lab, labQueue, pending]
  );
  const personName = (id: string) => {
    const c = candidates.find((x) => x.id === id);
    const st = !lab ? pending.find((p) => p.employeeId === id)?.state : undefined;
    return c ? `${c.code ?? ""} – ${c.name}${allCamps ? ` · ${campName(campOfEmp[id])}` : ""}${st === "none" ? " · no result saved yet – it will be created from this report" : ""}` : id;
  };
  const labPerson = (id: string) => labQueue.find((p) => p.employeeId === id);
  const alreadyDone = (id: string) => {
    if (lab) {
      const p = labPerson(id);
      return Boolean(p && (p.isLocked || p.checklistStatus === "COMPLETED"));
    }
    const p = pending.find((x) => x.employeeId === id);
    return !p || p.state === "done";
  };
  /** Status labels: in "replace with final" mode a saved lab result is not "Already saved" – it will be replaced. */
  const doneForStatus = (id: string) => !replacing && alreadyDone(id);

  /** Lab values of one person read from the report (only that person's tests; never invented). */
  const labFor = (text: string, id: string) => {
    const p = labPerson(id);
    const tests = (p?.labTests ?? []).filter((t) => !isBg(t));
    const keys = tests.flatMap((t) => t.keys);
    const parsed = parseLabTextWithAliases(text, library);
    const values: Record<string, string> = {};
    for (const k of keys) if (parsed[k]) values[k] = parsed[k];
    const label = (k: string) => library.find((x) => x.canonicalKey === k)?.displayLabel || k;
    const upper = text.toUpperCase();
    const printed = (k: string) => (library.find((x) => x.canonicalKey === k)?.aliases ?? []).some((a) => a && upper.includes(a.toUpperCase()));
    const unread = keys.filter((k) => !values[k]);
    const missing = unread.filter(printed).map(label);
    const notOnReport = unread.filter((k) => !printed(k)).map(label);
    if ((p?.labTests ?? []).some(isBg) && !parsed.bloodGroup) missing.push("Blood group");
    const testsMissing = tests.filter((t) => t.keys.length > 0 && t.keys.every((k) => !values[k] && !printed(k))).map((t) => t.name);
    const idc = p ? checkPdfIdentityMatch(text, { fullName: p.fullName, uhid: p.uhid, labKitBarcode: p.labKitBarcode }) : { mismatch: false, note: "" };
    return { values, bloodGroup: parsed.bloodGroup ?? "", missing, notOnReport, pendingNote: pendingResultsNote(text), testsMissing, idMismatch: idc.mismatch, idNote: idc.note };
  };

  /** All camp locations (owner 17-12-2026): the same person can be registered in two camps of the client (same
   *  employee code, e.g. a repeat camp). Then the report goes to the camp where this person's report is still
   *  missing; if it is missing in more than one camp, staff choose the camp (never automatic). */
  const matchAcrossCamps = (fileName: string, text: string): MatchResult => {
    const m = matchReport(fileName, text, candidates);
    if (!allCamps || m.status !== "CONFLICT" || m.suggestions.length < 2) return m;
    const people = m.suggestions.map((id) => candidates.find((c) => c.id === id)).filter((c): c is MatchCandidate => Boolean(c));
    const code = people[0]?.code;
    if (!code || people.length !== m.suggestions.length || people.some((p) => p.code !== code)) return m; // really different people
    const open = people.filter((p) => !alreadyDone(p.id));
    const others = new Set(people.filter((p) => p.id !== (open[0] ?? people[0]).id).map((p) => p.id));
    if (open.length <= 1) {
      const r = matchReport(fileName, text, candidates.filter((c) => !others.has(c.id)));
      return r.status === "SURE" ? { ...r, rule: `${r.rule} · ${open.length ? "camp where the report is missing" : "already saved in every camp"}` } : r;
    }
    return { ...m, status: "CHECK", employeeId: null, rule: "employee code in several camps", reason: `${code} is registered in ${open.map((p) => campName(campOfEmp[p.id])).join(", ")} and the report is missing in each – choose the camp.`, suggestions: open.map((p) => p.id) };
  };

  const patch = (key: string, p: Partial<Item>) => setItems((prev) => prev.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const addFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []).filter((f) => /\.(pdf|jpe?g|png|webp)$/i.test(f.name));
    setItems((prev) => [
      ...prev,
      ...files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, file: f, url: URL.createObjectURL(f), sha: "", state: "selected" as const, progress: "", text: "", printedName: "", match: null, chosen: "", confirmed: false, values: {}, bloodGroup: "", missing: [], notOnReport: [], pendingNote: "", testsMissing: [], idMismatch: false, idNote: "", findings: "", error: "" })),
    ]);
  };

  const analyze = async () => {
    const todo = items.filter((x) => x.state === "selected" || x.state === "failed");
    if (!todo.length) return;
    setBusy(true);
    const seen = new Set(items.filter((x) => x.sha && x.state !== "selected").map((x) => x.sha));
    // owner 18-12-2026: the same folder again → files already uploaded (and that person's report saved) are skipped
    // before reading – fingerprints only, checked on the server in one call.
    const shaOf = new Map<string, string>();
    for (const it of todo) {
      try {
        shaOf.set(it.key, it.sha || (await sha256(it.file)));
      } catch {
        /* read below shows the error */
      }
    }
    const known = new Map((await getAlreadyUploadedFiles(campIds, station, Array.from(new Set(shaOf.values())))).map((r) => [r.sha, r.employeeId]));
    for (const it of todo) {
      const kSha = shaOf.get(it.key);
      const who = kSha ? known.get(kSha) : undefined;
      if (kSha && who && alreadyDone(who) && !seen.has(kSha)) {
        seen.add(kSha);
        patch(it.key, { sha: kSha, state: "already", chosen: who, progress: "", error: "" });
        continue;
      }
      if (kSha && !it.sha) it.sha = kSha;
      try {
        patch(it.key, { state: "reading", progress: "Reading…", error: "" });
        const sha = it.sha || (await sha256(it.file));
        if (seen.has(sha)) {
          patch(it.key, { sha, state: "duplicate", progress: "", error: "The same file is already in this list." });
          continue;
        }
        seen.add(sha);
        if (it.file.size > MAX) {
          patch(it.key, { sha, state: "failed", progress: "", error: "Larger than 4 MB – save it smaller and add it again." });
          continue;
        }
        const r = await readLabReportText(it.file, (m) => patch(it.key, { progress: m }));
        const match = matchAcrossCamps(it.file.name, r.text);
        const base: Partial<Item> = { sha, text: r.text, printedName: printedPatientNames(r.text)[0] ?? "", match, chosen: match.status === "SURE" ? match.employeeId ?? "" : "", state: "ready", progress: "" };
        if (lab && base.chosen) Object.assign(base, labFor(r.text, base.chosen));
        // Owner 08-12-2026: the remark / impression printed on the report goes into the summary; otherwise a plain note.
        if (!lab) base.findings = reportImpression(r.text) || "As per attached report";
        patch(it.key, base);
      } catch (err) {
        patch(it.key, { state: "failed", progress: "", error: err instanceof Error ? err.message : "Could not read the file." });
      }
    }
    setBusy(false);
  };

  const choose = (it: Item, id: string) => {
    const p: Partial<Item> = { chosen: id, confirmed: false };
    if (lab && id) Object.assign(p, labFor(it.text, id));
    patch(it.key, p);
  };

  /** Why this row cannot be uploaded now ("" = it can). Bulk = only verified matches with nothing to check. */
  const blocker = (it: Item, bulk: boolean): string => {
    if (it.state !== "ready") return "not analyzed";
    if (!it.chosen) return "choose the employee (manual verification)";
    if (alreadyDone(it.chosen) && !replacing) return lab ? "lab result already saved for this employee – nothing is overwritten" : "this employee already has a report at this station – nothing is overwritten";
    const verified = it.match?.status === "SURE" && it.match.employeeId === it.chosen;
    if (bulk && !verified) return "only verified matches are uploaded in bulk";
    if (!verified && !it.confirmed) return "tick “I verified this report belongs to this employee”";
    if (lab) {
      if (Object.keys(it.values).length === 0 && !it.bloodGroup) return "no values read from the report – use the Lab desk";
      if (bulk && it.missing.length) return `values printed but not read: ${it.missing.join(", ")}`;
      // owner 26-12-2026: results still pending / a test not on the report yet (e.g. Zinc) = INTERIM report – uploaded
      // in bulk as interim (sign-off allowed, "Report awaited" on the summary, final report added later)
      if (bulk && it.idMismatch && !strongIds(it)) return "name double-check differs";
      if (it.idMismatch && !strongIds(it) && !it.confirmed) return "tick “I verified…” (see the warning)";
    } else if (!it.findings.trim() && !station.startsWith("DESK_")) return "enter the findings from the report";
    return "";
  };

  /** Uploads one row – for X-ray / PFT / Audio / desks together with the other files of the same employee (e.g. film +
   *  report) in ONE attachment. Returns the keys of the rows uploaded. */
  const uploadOne = async (it: Item): Promise<string[]> => {
    const why = blocker(it, false);
    if (why) {
      patch(it.key, { error: why });
      return [];
    }
    const group = lab ? [it] : [it, ...items.filter((x) => x.key !== it.key && x.chosen === it.chosen && x.state === "ready" && !blocker(x, false))];
    const campId = campOfEmp[it.chosen];
    if (!campId) {
      patch(it.key, { error: "Camp of this employee not found – reload the page." });
      return [];
    }
    for (const g of group) patch(g.key, { state: "saving", error: "" });
    try {
      if (lab) {
        const p = labPerson(it.chosen)!;
        const replace = replacing && alreadyDone(it.chosen);
        const up = await uploadClinicalFile(it.file, { kind: "LAB_REPORT", station: "PATHOLOGY_LAB", campId, employeeId: it.chosen });
        if (!replace && p.arrivalStatus !== "ARRIVED") {
          const a = await markDiagnosticArrived(it.chosen, campId, "PATHOLOGY_LAB", "ARRIVED");
          if (!a.success) throw new Error(a.error || "Could not mark the employee at the lab.");
        }
        const aliasMap = new Map(library.map((x) => [x.canonicalKey, x]));
        const res = await saveLabPathologyResult({
          employeeId: it.chosen,
          campId,
          bloodGroup: it.bloodGroup,
          labValues: it.values,
          findingsSummary: "",
          isAbnormal: Object.entries(it.values).some(([k, v]) => isParamAbnormal(v, aliasMap.get(k), p.gender)),
          identityMismatch: it.idMismatch,
          identityMismatchNote: it.idMismatch ? `Bulk upload: name spelled differently on the report${strongIds(it) ? "; kit barcode and employee code matched exactly" : ""}. ${it.idNote}` : undefined,
          identityConfirmed: it.idMismatch ? it.confirmed || strongIds(it) : undefined,
          extractedViaOcr: true,
          fileIds: [up.id],
          extraServiceIds: [],
          // a report that says results are still pending / misses a test is saved as INTERIM
          interim: Boolean(it.pendingNote || it.testsMissing.length),
          ...(replace ? { replaceFinal: true, replaceReason: "Final lab report replaces the earlier report (bulk upload)" } : {}),
        });
        if (!res.success) throw new Error(res.error || "Not saved.");
      } else {
        const rec = pending.find((p) => p.employeeId === it.chosen);
        if (!rec || rec.state === "done") throw new Error("This employee already has a report at this station.");
        const fileIds: string[] = [];
        for (const g of group) fileIds.push((await uploadClinicalFile(g.file, { kind: "DIAGNOSTIC_REPORT", station, campId, employeeId: it.chosen })).id);
        // findings: the remarks read from the report(s); the plain note only when no file had any
        const notes = Array.from(new Set(group.map((g) => g.findings.trim()).filter((t) => t && t !== "As per attached report")));
        const findings = notes.length ? notes.join(" | ") : it.findings.trim() || "As per attached report";
        const verified = group.every((g) => g.match?.status === "SURE" && g.match.employeeId === it.chosen);
        const res = rec.state === "pending" && rec.recordId
          ? await attachDiagnosticReport({ recordId: rec.recordId, fileIds, findingsSummary: findings, ...(verified ? {} : { identityMismatch: false, identityConfirmed: true }) })
          : await saveReportForUnrecordedTest({ campId, employeeId: it.chosen, station: station as never, fileIds, findingsSummary: findings, ...(verified ? {} : { identityMismatch: false, identityConfirmed: true }) });
        if (!res.success) throw new Error(res.error || "Not attached.");
      }
      for (const g of group) patch(g.key, { state: "saved", error: "" });
      return group.map((g) => g.key);
    } catch (err) {
      for (const g of group) patch(g.key, { state: "ready", error: err instanceof Error ? err.message : "Not uploaded." });
      return [];
    }
  };

  const bulkReady = items.filter((it) => !blocker(it, true));
  const approveAll = async () => {
    if (!bulkReady.length) return;
    if (!window.confirm(`Upload ${bulkReady.length} verified report(s) to the matched employees?`)) return;
    setBusy(true);
    let ok = 0;
    const done = new Set<string>();
    for (const it of bulkReady) {
      if (done.has(it.key)) continue; // already uploaded together with another file of the same employee
      const keys = await uploadOne(it);
      keys.forEach((k) => done.add(k));
      ok += keys.length;
    }
    setBusy(false);
    await loadPeople();
    setCoverageKey((k) => k + 1);
    notify(`${ok} of ${bulkReady.length} report(s) uploaded.`, { title: "Done", scrollTop: false });
  };

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(
      items.map((it) => ({
        File: it.file.name,
        "Name on report": it.printedName,
        "Matched by": it.match?.rule ?? "",
        Employee: it.chosen ? personName(it.chosen) : "",
        "Camp location": it.chosen ? campName(campOfEmp[it.chosen]) : "",
        Station: stations.find((s) => s.station === station)?.label ?? station,
        Status: statusOf(it, lab, doneForStatus).label,
        Reason: it.error || it.match?.reason || "",
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reports");
    XLSX.writeFile(wb, `bulk_report_upload_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const inCamp = (it: Item) => !campFilter || (it.chosen ? campOfEmp[it.chosen] === campFilter : campFilter === "none");
  const groups = items.reduce<Record<string, number>>((a, it) => {
    const g = statusOf(it, lab, doneForStatus).group;
    a[g] = (a[g] ?? 0) + 1;
    return a;
  }, {});
  const toAnalyze = items.filter((x) => x.state === "selected" || x.state === "failed").length;
  const ready = Boolean(clientId && campId && station);
  const sel = "w-full px-3 py-2 border border-slate-300 rounded-xl bg-white text-sm";

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-4 grid sm:grid-cols-3 gap-3">
        <label className="space-y-1">
          <span className="text-xs font-bold text-slate-600">1. Client</span>
          <select value={clientId} onChange={(e) => { setClientId(e.target.value); setCampId(""); }} className={sel}>
            <option value="">Choose…</option>
            {clients.map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-bold text-slate-600">2. Camp</span>
          <select value={campId} onChange={(e) => setCampId(e.target.value)} className={sel} disabled={!clientId}>
            <option value="">Choose…</option>
            {clientCamps.length > 1 && <option value={ALL}>All camp locations ({clientCamps.length}) – each employee&apos;s camp found automatically</option>}
            {clientCamps.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-xs font-bold text-slate-600">3. Station</span>
          <select value={station} onChange={(e) => setStation(e.target.value)} className={sel}>
            <option value="">Choose…</option>
            {stations.map((s) => (
              <option key={s.station} value={s.station}>{s.label}</option>
            ))}
          </select>
        </label>
        {ready && (
          <div className="sm:col-span-3 text-xs text-slate-600">
            {loadingPeople ? (
              <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading employees…</span>
            ) : lab ? (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{candidates.length} employees with lab tests · {labQueue.filter((p) => (p.labTests ?? []).length && (p.isLocked || p.checklistStatus === "COMPLETED")).length} already saved</span>
                {isAdmin && (
                  <label className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border font-semibold cursor-pointer ${replaceMode ? "bg-amber-50 border-amber-400 text-amber-900" : "border-slate-300 text-slate-700"}`} title="Super Admin / Admin: interim → final report">
                    <input type="checkbox" checked={replaceMode} onChange={(e) => setReplaceMode(e.target.checked)} />
                    Replace saved lab results with the FINAL report (also after sign-off)
                  </label>
                )}
                {replacing && <span className="text-amber-800">Old report kept as “Replaced”; signed people go to the doctor’s “Final lab added – review” and back to print pending.</span>}
              </span>
            ) : (
              <span><b>{pending.filter((p) => p.state === "pending").length}</b> waiting for a report · <b>{pending.filter((p) => p.state === "none").length}</b> checked in with no result yet (a matched report creates it) · {pending.filter((p) => p.state === "done").length} already have a report</span>
            )}
          </div>
        )}
      </div>

      {campId && !allCamps && <ReportCoverage campId={campId} refreshKey={coverageKey} />}
      {allCamps && clientCamps.map((c) => <ReportCoverage key={c.id} campId={c.id} refreshKey={coverageKey} title={c.name} defaultOpen={false} />)}

      {ready && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col sm:flex-row gap-3 sm:items-center">
          <label className="flex-1 border-2 border-dashed border-[#008C8C]/50 rounded-xl p-4 text-center cursor-pointer hover:bg-teal-50/40">
            <Upload className="w-5 h-5 mx-auto text-[#008C8C]" />
            <div className="font-bold text-[#002642] text-sm">4. Select reports (PDF / JPG / PNG, max 4 MB each)</div>
            <div className="text-[11px] text-slate-500">{items.length ? `${items.length} selected` : "Nothing is uploaded until you approve."}</div>
            <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className="sm:w-48 border-2 border-dashed border-[#008C8C]/50 rounded-xl p-4 text-center cursor-pointer hover:bg-teal-50/40" title="Pick a whole folder – files already uploaded are skipped">
            <Upload className="w-5 h-5 mx-auto text-[#008C8C]" />
            <div className="font-bold text-[#002642] text-sm">…or select a folder</div>
            <div className="text-[11px] text-slate-500">already uploaded = skipped</div>
            <input type="file" multiple className="hidden" {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <button onClick={analyze} disabled={busy || !toAnalyze || loadingPeople} className="px-5 py-3 rounded-xl bg-[#002642] text-white font-bold disabled:opacity-40 inline-flex items-center justify-center gap-2">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} 5. Analyze Reports{toAnalyze ? ` (${toAnalyze})` : ""}
          </button>
        </div>
      )}

      {items.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 text-center text-xs">
            {[
              ["total", "Total", items.length, "text-[#002642]"],
              ["matched", "Matched", groups.matched ?? 0, "text-emerald-700"],
              ["uploaded", "Uploaded", groups.uploaded ?? 0, "text-emerald-700"],
              ["already", "Already saved", groups.already ?? 0, "text-slate-600"],
              ["unmatched", "Unmatched", groups.unmatched ?? 0, "text-amber-700"],
              ["conflict", "Conflict", groups.conflict ?? 0, "text-rose-700"],
              ["duplicate", "Duplicate", groups.duplicate ?? 0, "text-slate-600"],
              ["failed", "Failed", groups.failed ?? 0, "text-rose-700"],
            ].map(([g, k, n, c]) => (
              <button key={String(g)} type="button" onClick={() => setShow(String(g))} title={`Show only: ${k}`} className={`border rounded-xl p-2 transition ${show === g ? "border-[#002642] ring-2 ring-[#002642]/20 bg-slate-50" : "border-slate-200 hover:bg-slate-50"}`}>
                <div className="text-slate-500">{k}</div>
                <div className={`text-xl font-black ${c}`}>{n}</div>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            <button onClick={exportExcel} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-4 h-4" /> Excel</button>
            <button onClick={approveAll} disabled={busy || !bulkReady.length} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} 6. Approve & Upload Verified Reports ({bulkReady.length})
            </button>
          </div>
          {allCamps && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-600">Camp location:</span>
              {[["", "All"], ...clientCamps.map((c) => [c.id, c.name]), ["none", "No employee chosen yet"]].map(([id, n]) => {
                const cnt = items.filter((it) => (id === "" ? true : id === "none" ? !it.chosen : it.chosen && campOfEmp[it.chosen] === id)).length;
                return (
                  <button key={id || "all"} type="button" onClick={() => setCampFilter(id)} className={`px-2 py-1 rounded-full font-bold border ${campFilter === id ? "border-[#002642] ring-2 ring-[#002642]/20" : "border-transparent"} ${id && id !== "none" ? campTag(id) : "bg-slate-100 text-slate-700"}`}>
                    {n} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
          {show !== "total" && (
            <div className="text-xs font-semibold text-slate-600">
              Showing only: <b className="capitalize">{show}</b> ·{" "}
              <button type="button" onClick={() => setShow("total")} className="text-[#008C8C] font-bold underline">Show all</button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-2 pr-2">File</th>
                  <th className="py-2 px-2">Name on report</th>
                  <th className="py-2 px-2">Matched by</th>
                  <th className="py-2 px-2">Employee</th>
                  {allCamps && <th className="py-2 px-2">Camp location</th>}
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2">Reason / details</th>
                  <th className="py-2 pl-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 align-top">
                {items.filter((it) => inCamp(it) && (show === "total" || statusOf(it, lab, doneForStatus).group === show)).map((it) => {
                  const st = statusOf(it, lab, doneForStatus);
                  const verified = it.match?.status === "SURE" && it.match.employeeId === it.chosen;
                  const opts = Array.from(new Set([...(it.match?.suggestions ?? []), ...(it.match?.employeeId ? [it.match.employeeId] : []), ...(it.chosen ? [it.chosen] : [])]));
                  const why = blocker(it, false);
                  const needTick = it.state === "ready" && it.chosen && (!verified || (lab && (it.testsMissing.length > 0 || Boolean(it.pendingNote) || (it.idMismatch && !strongIds(it)))));
                  return (
                    <tr key={it.key}>
                      <td className="py-2 pr-2 max-w-[180px] break-all">
                        <div className="font-semibold text-[#002642]">{it.file.name}</div>
                        <a href={it.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#008C8C] font-bold"><Eye className="w-3 h-3" /> Preview</a>
                      </td>
                      <td className="py-2 px-2">{it.printedName || "–"}</td>
                      <td className="py-2 px-2 text-slate-500">{it.match?.rule || "–"}</td>
                      <td className="py-2 px-2 min-w-[200px]">
                        {it.state === "ready" ? (
                          <PersonPicker
                            value={it.chosen}
                            suggestions={opts}
                            candidates={candidates}
                            label={personName}
                            sub={allCamps ? (id) => campName(campOfEmp[id]) : undefined}
                            onPick={(id) => choose(it, id)}
                          />
                        ) : it.chosen ? (
                          personName(it.chosen)
                        ) : (
                          "–"
                        )}
                        {it.state === "ready" && !lab && it.chosen && pending.find((p) => p.employeeId === it.chosen)?.state === "none" && (
                          <div className="mt-1 text-[11px] text-amber-700">No result saved at the desk yet – it will be created from this report.</div>
                        )}
                      </td>
                      {allCamps && (
                        <td className="py-2 px-2">
                          {it.chosen ? <span className={`px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${campTag(campOfEmp[it.chosen])}`}>{campName(campOfEmp[it.chosen])}</span> : "–"}
                        </td>
                      )}
                      <td className="py-2 px-2">
                        <span className={`px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${st.tone}`}>{st.label}</span>
                        {it.state === "reading" && <div className="text-slate-400 mt-1">{it.progress}</div>}
                      </td>
                      <td className="py-2 px-2 max-w-[280px] space-y-1">
                        {it.error && <div className="text-rose-700 font-semibold">{it.error}</div>}
                        {!it.error && it.match?.reason && <div className="text-amber-800">{it.match.reason}</div>}
                        {lab && it.state === "ready" && it.chosen && (
                          <div className="text-slate-600">
                            {Object.keys(it.values).length} values read{it.bloodGroup ? ` · Blood group ${it.bloodGroup}` : ""}
                            {it.missing.length > 0 && <div className="text-amber-800">Printed but not read: {it.missing.join(", ")}</div>}
                            {it.notOnReport.length > 0 && <div className="text-slate-400">Not on this report: {it.notOnReport.join(", ")}</div>}
                            {it.testsMissing.length > 0 && <div className="text-rose-700 font-bold">Test not on this report yet: {it.testsMissing.join(", ")} (uploading now saves without it)</div>}
                            {it.pendingNote && <div className="text-rose-700 font-bold">{it.pendingNote}</div>}
                            {it.idMismatch && <div className={strongIds(it) ? "text-amber-700" : "text-rose-700 font-bold"}>{strongIds(it) ? "Name spelled differently on the report – kit barcode and employee code match exactly (noted for the doctor)." : it.idNote}</div>}
                          </div>
                        )}
                        {!lab && it.state === "ready" && (
                          <input value={it.findings} onChange={(e) => patch(it.key, { findings: e.target.value })} placeholder="Findings (copy from the report)" className="w-full px-2 py-1 border border-slate-300 rounded-lg" />
                        )}
                        {it.state === "ready" && why && !it.error && <div className="text-slate-400">To upload: {why}</div>}
                      </td>
                      <td className="py-2 pl-2 space-y-1 min-w-[140px]">
                        {needTick && (
                          <label className="flex items-start gap-1.5 font-semibold text-slate-700">
                            <input type="checkbox" className="mt-0.5" checked={it.confirmed} onChange={(e) => patch(it.key, { confirmed: e.target.checked })} />I verified this report belongs to this employee
                          </label>
                        )}
                        {it.state === "ready" && (
                          <button onClick={async () => { if ((await uploadOne(it)).length) { await loadPeople(); setCoverageKey((k) => k + 1); } }} disabled={Boolean(why) || busy} title={why} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-40">Upload</button>
                        )}
                        {it.state === "saving" && <Loader2 className="w-4 h-4 animate-spin" />}
                        {(it.state === "failed" || it.state === "duplicate") && <XCircle className="w-4 h-4 text-rose-600" />}
                        {it.state === "saved" && <CheckCircle2 className="w-4 h-4 text-emerald-600" />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/** Employee choice with search (owner 08-12-2026): type part of the code or name; suggestions first. */
function PersonPicker({ value, suggestions, candidates, label, sub, onPick }: { value: string; suggestions: string[]; candidates: MatchCandidate[]; label: (id: string) => string; sub?: (id: string) => string; onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = useMemo(() => {
    const hit = (c: MatchCandidate) => {
      const t = `${c.code ?? ""} ${c.name}`.toLowerCase();
      return words.every((w) => t.includes(w));
    };
    const sug = suggestions.map((id) => candidates.find((c) => c.id === id)).filter((c): c is MatchCandidate => Boolean(c));
    const rest = words.length ? candidates.filter((c) => !suggestions.includes(c.id) && hit(c)) : [];
    return [...sug.filter((c) => !words.length || hit(c)), ...rest].slice(0, 40);
  }, [words, suggestions, candidates]);
  return (
    <div className="relative">
      <input
        value={open ? q : value ? label(value) : ""}
        onFocus={() => { setOpen(true); setQ(""); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Type code or name…"
        className="w-full px-2 py-1 border border-slate-300 rounded-lg bg-white"
      />
      {open && (
        <div className="absolute z-20 mt-1 w-[320px] max-h-64 overflow-y-auto bg-white border border-slate-300 rounded-lg shadow-lg">
          {list.length === 0 && <div className="px-2 py-2 text-slate-400">{words.length ? "No employee found" : "Type part of the code or name"}</div>}
          {list.map((c) => (
            <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(c.id); setOpen(false); }} className={`block w-full text-left px-2 py-1.5 hover:bg-teal-50 ${c.id === value ? "bg-teal-50 font-bold" : ""}`}>
              {c.code} – {c.name}
              {sub && <span className="ml-1 text-[10px] font-bold text-sky-700">· {sub(c.id)}</span>}
              {suggestions.includes(c.id) && <span className="ml-1 text-[10px] text-amber-700">(suggested)</span>}
            </button>
          ))}
          {value && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(""); setOpen(false); }} className="block w-full text-left px-2 py-1.5 text-rose-700 border-t border-slate-100">
              Clear choice
            </button>
          )}
        </div>
      )}
    </div>
  );
}
