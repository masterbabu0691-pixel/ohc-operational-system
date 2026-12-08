"use client";
// SMART REPORT AUTOMATION – bulk report upload (owner 08-12-2026, emergency v1).
// Drop many report files → each is read in this browser (PDF text, OCR only when needed) → matched to ONE person of the
// chosen camp by deterministic rules (src/lib/report-match.ts) → staff approve. Only SURE matches can be approved in bulk;
// name-only / unclear / conflicting reports need a person chosen and "I checked" ticked, or stay out.
// Saving uses the existing, tested desk paths (same checks as one-by-one): Lab → upload + saveLabPathologyResult;
// X-ray / PFT / Audio / desks → upload + attachDiagnosticReport on the person's "report pending" result.
// Nothing is marked fit, signed or completed clinically here; the office doctor still reviews and signs.
import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, FileSpreadsheet, Loader2, Upload, XCircle } from "lucide-react";
import { getCampsList } from "@/actions/camp-actions";
import { attachDiagnosticReport, getLabParameterAliases, getLabQueue, getPendingReports, markDiagnosticArrived, saveLabPathologyResult } from "@/actions/diagnostic-actions";
import { readLabReportText, parseLabTextWithAliases, checkPdfIdentityMatch, pendingResultsNote } from "@/lib/lab-reader";
import { isParamAbnormal, type LabParameter } from "@/lib/lab-params";
import { matchReport, reportImpression, type MatchCandidate, type MatchResult } from "@/lib/report-match";
import { uploadClinicalFile } from "@/lib/upload-client";
import { notify } from "@/lib/notify";

type Mode = "lab" | "diag";
type LabRow = Awaited<ReturnType<typeof getLabQueue>>[number];
type PendingRow = Awaited<ReturnType<typeof getPendingReports>>[number];
type Item = {
  key: string;
  file: File;
  sha: string;
  state: "reading" | "ready" | "saving" | "saved" | "failed" | "duplicate";
  progress: string;
  text: string;
  match: MatchResult | null;
  chosen: string;
  confirmed: boolean;
  values: Record<string, string>;
  bloodGroup: string;
  missing: string[];
  /** Parameters the report does not mention at all (the lab did not print them) – shown, not blocking. */
  notOnReport: string[];
  /** "Results to follow" etc. – never saved in bulk. */
  pendingNote: string;
  /** Whole tests of the person that the report does not contain (e.g. Zinc still at the lab) – never saved in bulk. */
  testsMissing: string[];
  idMismatch: boolean;
  idNote: string;
  findings: string;
  error: string;
};

const DIAG_STATIONS: { station: string; label: string; code: string }[] = [
  { station: "CHEST_XRAY", label: "Chest X-ray", code: "SRV_XRAY" },
  { station: "SPIROMETRY_PFT", label: "PFT (Spirometry)", code: "SRV_PFT" },
  { station: "AUDIOMETRY", label: "Audiometry", code: "SRV_AUDIO" },
  { station: "ECG", label: "ECG", code: "SRV_ECG" },
];
const STATUS_LABEL: Record<string, string> = {
  SURE: "Sure",
  CHECK: "Please check",
  SAME_NAME: "Same name – choose",
  CONFLICT: "Conflict – blocked",
  UNREGISTERED_BARCODE: "Unregistered kit",
  NOT_FOUND: "Not found",
};
const STATUS_TONE: Record<string, string> = {
  SURE: "bg-emerald-100 text-emerald-800",
  CHECK: "bg-amber-100 text-amber-800",
  SAME_NAME: "bg-amber-100 text-amber-800",
  CONFLICT: "bg-rose-100 text-rose-800",
  UNREGISTERED_BARCODE: "bg-rose-100 text-rose-800",
  NOT_FOUND: "bg-slate-200 text-slate-700",
};

async function sha256(file: File): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function BulkReportUpload({ mode }: { mode: Mode }) {
  const [camps, setCamps] = useState<{ id: string; name: string }[]>([]);
  const [campId, setCampId] = useState("");
  const [station, setStation] = useState(DIAG_STATIONS[0].station);
  const [labQueue, setLabQueue] = useState<LabRow[]>([]);
  const [pending, setPending] = useState<PendingRow[]>([]);
  const [library, setLibrary] = useState<LabParameter[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [loadingPeople, setLoadingPeople] = useState(false);

  useEffect(() => {
    getCampsList().then((r) => setCamps(((r as { id: string; name: string }[]) ?? []).map((c) => ({ id: c.id, name: c.name }))));
    if (mode === "lab") getLabParameterAliases().then(setLibrary).catch(() => setLibrary([]));
  }, [mode]);

  const loadPeople = async () => {
    if (!campId) return;
    setLoadingPeople(true);
    if (mode === "lab") setLabQueue(((await getLabQueue(campId)) as LabRow[]) ?? []);
    else setPending(((await getPendingReports(campId, station as never)) as PendingRow[]) ?? []);
    setLoadingPeople(false);
  };
  useEffect(() => {
    setItems([]);
    loadPeople();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId, station, mode]);

  // Scope: only the people of this camp who have this test (lab tests / a report-pending result at this desk).
  const candidates: MatchCandidate[] = useMemo(
    () =>
      mode === "lab"
        ? labQueue.filter((p) => (p.labTests ?? []).length > 0).map((p) => ({ id: p.employeeId, code: p.empCode, name: p.fullName ?? "", uhid: p.uhid, kit: p.labKitBarcode }))
        : pending.map((p) => ({ id: p.employeeId, code: p.empCode, name: p.fullName ?? "", uhid: p.uhid, kit: null })),
    [mode, labQueue, pending]
  );
  const personName = (id: string) => {
    const c = candidates.find((x) => x.id === id);
    return c ? `${c.code ?? ""} – ${c.name}` : id;
  };
  const labPerson = (id: string) => labQueue.find((p) => p.employeeId === id);
  const alreadySaved = (id: string) => {
    if (mode === "lab") {
      const p = labPerson(id);
      return Boolean(p && (p.isLocked || p.checklistStatus === "COMPLETED"));
    }
    return !pending.some((p) => p.employeeId === id);
  };

  /** Values for one person from the report text (only that person's lab parameters). */
  const labFor = (text: string, id: string) => {
    const p = labPerson(id);
    const keys = (p?.labTests ?? []).filter((t) => t.code !== "SRV_BLOOD_GROUP" && t.code !== "SRV_BLOOD GROUP").flatMap((t) => t.keys);
    const parsed = parseLabTextWithAliases(text, library);
    const values: Record<string, string> = {};
    for (const k of keys) if (parsed[k]) values[k] = parsed[k];
    const label = (k: string) => library.find((x) => x.canonicalKey === k)?.displayLabel || k;
    const needsBg = (p?.labTests ?? []).some((t) => t.code === "SRV_BLOOD_GROUP" || t.code === "SRV_BLOOD GROUP");
    // A value the report prints but was not read blocks bulk saving; a value the report does not mention is only shown.
    const upper = text.toUpperCase();
    const printed = (k: string) => (library.find((x) => x.canonicalKey === k)?.aliases ?? []).some((a) => a && upper.includes(a.toUpperCase()));
    const unread = keys.filter((k) => !values[k]);
    const missing = unread.filter(printed).map(label);
    const notOnReport = unread.filter((k) => !printed(k)).map(label);
    if (needsBg && !parsed.bloodGroup) missing.push("Blood group");
    const testsMissing = (p?.labTests ?? []).filter((t) => t.code !== "SRV_BLOOD_GROUP" && t.code !== "SRV_BLOOD GROUP" && t.keys.length > 0 && t.keys.every((k) => !values[k] && !printed(k))).map((t) => t.name);
    const id2 = p ? checkPdfIdentityMatch(text, { fullName: p.fullName, uhid: p.uhid, labKitBarcode: p.labKitBarcode }) : { mismatch: false, note: "" };
    return { values, bloodGroup: parsed.bloodGroup ?? "", missing, notOnReport, pendingNote: pendingResultsNote(text), testsMissing, idMismatch: id2.mismatch, idNote: id2.note };
  };

  const patch = (key: string, p: Partial<Item>) => setItems((prev) => prev.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const addFiles = async (list: FileList | null) => {
    const files = Array.from(list ?? []).filter((f) => /\.(pdf|jpe?g|png|webp)$/i.test(f.name));
    if (!files.length || !campId) return;
    const fresh: Item[] = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, file: f, sha: "", state: "reading", progress: "Waiting…", text: "", match: null, chosen: "", confirmed: false, values: {}, bloodGroup: "", missing: [], notOnReport: [], pendingNote: "", testsMissing: [], idMismatch: false, idNote: "", findings: "", error: "" }));
    setItems((prev) => [...prev, ...fresh]);
    const seen = new Set(items.map((x) => x.sha).filter(Boolean));
    // One file at a time: reading / OCR is heavy on phones; a failed file never stops the batch.
    for (const it of fresh) {
      try {
        const sha = await sha256(it.file);
        if (seen.has(sha)) {
          patch(it.key, { sha, state: "duplicate", progress: "", error: "Same file already in this list." });
          continue;
        }
        seen.add(sha);
        if (it.file.size > 4 * 1024 * 1024) {
          patch(it.key, { sha, state: "failed", progress: "", error: "Larger than 4 MB – the online system cannot take it. Save it smaller and add it again." });
          continue;
        }
        const r = await readLabReportText(it.file, (m) => patch(it.key, { progress: m }));
        const match = matchReport(it.file.name, r.text, candidates);
        const base: Partial<Item> = { sha, text: r.text, match, chosen: match.employeeId ?? "", state: "ready", progress: "" };
        if (mode === "lab" && match.employeeId) Object.assign(base, labFor(r.text, match.employeeId));
        if (mode === "diag") base.findings = reportImpression(r.text);
        patch(it.key, base);
      } catch (err) {
        patch(it.key, { state: "failed", progress: "", error: err instanceof Error ? err.message : "Could not read the file." });
      }
    }
  };

  const choose = (it: Item, id: string) => {
    const p: Partial<Item> = { chosen: id, confirmed: false };
    if (mode === "lab" && id) Object.assign(p, labFor(it.text, id));
    patch(it.key, p);
  };

  /** May this row be saved now? (and why not) */
  const blocker = (it: Item, bulk: boolean): string => {
    if (it.state !== "ready") return "not ready";
    if (!it.chosen) return "choose the person";
    if (alreadySaved(it.chosen)) return mode === "lab" ? "lab values already saved for this person" : "this person has no report pending at this desk";
    const sure = it.match?.status === "SURE" && it.match.employeeId === it.chosen;
    if (!sure && !it.confirmed) return "tick “I checked the report belongs to this person”";
    if (bulk && !sure) return "only sure matches in bulk";
    if (it.match?.status === "CONFLICT" && !it.confirmed) return "conflict";
    if (mode === "lab") {
      if (Object.keys(it.values).length === 0 && !it.bloodGroup) return "no values read from the report";
      if (bulk && it.missing.length) return `values printed but not read: ${it.missing.join(", ")}`;
      if (bulk && it.pendingNote) return "the report says some results are still pending";
      if (bulk && it.testsMissing.length) return `test not on this report yet: ${it.testsMissing.join(", ")} – save one by one when ready`;
      if ((it.testsMissing.length || it.pendingNote) && !it.confirmed) return `tick “I checked” – saving now locks the lab result without ${it.testsMissing.join(", ") || "the pending results"}`;
      if (bulk && it.idMismatch) return "name double-check differs – confirm one by one";
      if (it.idMismatch && !it.confirmed) return "name on the report does not match";
    } else if (!it.findings.trim()) return "enter the findings";
    return "";
  };

  const saveOne = async (it: Item): Promise<boolean> => {
    const why = blocker(it, false);
    if (why) {
      patch(it.key, { error: why });
      return false;
    }
    patch(it.key, { state: "saving", error: "" });
    try {
      if (mode === "lab") {
        const p = labPerson(it.chosen)!;
        const up = await uploadClinicalFile(it.file, { kind: "LAB_REPORT", station: "PATHOLOGY_LAB", campId, employeeId: it.chosen });
        if (p.arrivalStatus !== "ARRIVED") {
          const a = await markDiagnosticArrived(it.chosen, campId, "PATHOLOGY_LAB", "ARRIVED");
          if (!a.success) throw new Error(a.error || "Could not mark the person at the lab.");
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
          identityMismatchNote: it.idMismatch ? `Bulk upload: ${it.idNote}` : undefined,
          identityConfirmed: it.idMismatch ? it.confirmed : undefined,
          extractedViaOcr: true,
          fileIds: [up.id],
          extraServiceIds: [],
        });
        if (!res.success) throw new Error(res.error || "Not saved.");
      } else {
        const rec = pending.find((p) => p.employeeId === it.chosen);
        if (!rec) throw new Error("This person has no report pending at this desk.");
        const up = await uploadClinicalFile(it.file, { kind: "DIAGNOSTIC_REPORT", station, campId, employeeId: it.chosen });
        const sure = it.match?.status === "SURE" && it.match.employeeId === it.chosen;
        const res = await attachDiagnosticReport({
          recordId: rec.recordId,
          fileIds: [up.id],
          findingsSummary: it.findings.trim(),
          ...(sure ? {} : { identityMismatch: false, identityConfirmed: true }),
        });
        if (!res.success) throw new Error(res.error || "Not attached.");
      }
      patch(it.key, { state: "saved", error: "" });
      return true;
    } catch (err) {
      patch(it.key, { state: "ready", error: err instanceof Error ? err.message : "Not saved." });
      return false;
    }
  };

  const bulkReady = items.filter((it) => !blocker(it, true));
  const approveAllSure = async () => {
    if (!bulkReady.length) return;
    if (!window.confirm(`Save ${bulkReady.length} report(s) matched for sure (barcode / code / UHID AND name agree)?`)) return;
    setBusy(true);
    let ok = 0;
    for (const it of bulkReady) if (await saveOne(it)) ok++;
    setBusy(false);
    await loadPeople();
    notify(`${ok} of ${bulkReady.length} report(s) saved.`, { title: "Done", scrollTop: false });
  };

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(
      items.map((it) => ({
        File: it.file.name,
        Result: it.state === "saved" ? "SAVED" : it.state === "duplicate" ? "DUPLICATE" : it.state === "failed" ? "FAILED" : STATUS_LABEL[it.match?.status ?? ""] ?? it.state,
        "Matched by": it.match?.rule ?? "",
        Person: it.chosen ? personName(it.chosen) : "",
        Reason: it.error || it.match?.reason || "",
        ...(mode === "lab" ? { "Values read": Object.keys(it.values).length, "Printed but not read": it.missing.join(", "), "Not on report": it.notOnReport.join(", "), "Whole test missing": it.testsMissing.join(", "), Pending: it.pendingNote } : { Findings: it.findings }),
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Reports");
    XLSX.writeFile(wb, `report_upload_${mode}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const counts = items.reduce<Record<string, number>>((a, it) => {
    const k = it.state === "ready" ? it.match?.status ?? "?" : it.state;
    a[k] = (a[k] ?? 0) + 1;
    return a;
  }, {});
  const totalPeople = mode === "lab" ? labQueue.filter((p) => (p.labTests ?? []).length > 0).length : pending.length;
  const savedPeople = mode === "lab" ? labQueue.filter((p) => (p.labTests ?? []).length > 0 && (p.isLocked || p.checklistStatus === "COMPLETED")).length : 0;

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <div>
          <h1 className="text-lg sm:text-2xl font-black text-[#002642]">{mode === "lab" ? "Bulk lab reports" : "Bulk X-ray / PFT / Audio reports"}</h1>
          <p className="text-xs text-slate-500">
            Drop many reports at once. Each is matched to one person by barcode / employee code / UHID <b>and</b> name. Only sure matches can be saved together; name-only or unclear
            ones need you to choose the person and confirm. Nothing is signed here – the office doctor still reviews.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 grid sm:grid-cols-3 gap-3 text-sm">
          <label className="space-y-1">
            <span className="text-xs font-bold text-slate-600">Camp</span>
            <select value={campId} onChange={(e) => setCampId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
              <option value="">Choose the camp…</option>
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {mode === "diag" && (
            <label className="space-y-1">
              <span className="text-xs font-bold text-slate-600">Desk</span>
              <select value={station} onChange={(e) => setStation(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                {DIAG_STATIONS.map((s) => (
                  <option key={s.station} value={s.station}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="text-xs text-slate-600 self-end">
            {loadingPeople ? (
              <span className="inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" /> Loading people…
              </span>
            ) : campId ? (
              mode === "lab" ? (
                <span>
                  {totalPeople} people with lab tests · <b>{savedPeople} saved</b> · {totalPeople - savedPeople} waiting
                </span>
              ) : (
                <span>
                  <b>{totalPeople}</b> people waiting for a report at this desk
                </span>
              )
            ) : null}
          </div>
        </div>

        {campId && (
          <label className="block border-2 border-dashed border-[#008C8C]/50 rounded-2xl p-6 text-center bg-white cursor-pointer hover:bg-teal-50/40">
            <Upload className="w-6 h-6 mx-auto text-[#008C8C]" />
            <div className="font-bold text-[#002642] mt-1">Choose or drop report files (PDF / JPG / PNG, max 4 MB each)</div>
            <div className="text-xs text-slate-500">They are read on this device first; nothing is saved until you approve.</div>
            <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} disabled={loadingPeople} />
          </label>
        )}

        {items.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {Object.entries(counts).map(([k, n]) => (
                <span key={k} className={`px-2 py-1 rounded-full font-bold ${STATUS_TONE[k] ?? "bg-slate-100 text-slate-700"}`}>
                  {STATUS_LABEL[k] ?? k}: {n}
                </span>
              ))}
              <span className="flex-1" />
              <button onClick={exportExcel} className="px-3 py-2 rounded-xl border border-slate-300 font-bold inline-flex items-center gap-1">
                <FileSpreadsheet className="w-4 h-4" /> Excel
              </button>
              <button onClick={approveAllSure} disabled={busy || !bulkReady.length} className="px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-40 inline-flex items-center gap-1">
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Save all sure ({bulkReady.length})
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {items.map((it) => {
                const st = it.match?.status;
                const opts = Array.from(new Set([...(it.match?.suggestions ?? []), ...(it.chosen ? [it.chosen] : [])]));
                const why = blocker(it, false);
                return (
                  <div key={it.key} className="py-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#002642] break-all">{it.file.name}</span>
                      {it.state === "reading" && (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <Loader2 className="w-3 h-3 animate-spin" /> {it.progress}
                        </span>
                      )}
                      {it.state === "ready" && st && <span className={`px-2 py-0.5 rounded-full font-bold ${STATUS_TONE[st]}`}>{STATUS_LABEL[st]}</span>}
                      {it.state === "saved" && (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-emerald-600 text-white inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Saved
                        </span>
                      )}
                      {it.state === "saving" && <Loader2 className="w-3 h-3 animate-spin" />}
                      {(it.state === "failed" || it.state === "duplicate") && (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 inline-flex items-center gap-1">
                          <XCircle className="w-3 h-3" /> {it.state === "duplicate" ? "Duplicate" : "Failed"}
                        </span>
                      )}
                      {it.match?.rule && <span className="text-slate-400">by {it.match.rule}</span>}
                    </div>
                    {it.match?.reason && it.state === "ready" && <div className="text-amber-800">{it.match.reason}</div>}
                    {it.state === "ready" && (
                      <div className="flex flex-col lg:flex-row gap-2 lg:items-center">
                        <select value={it.chosen} onChange={(e) => choose(it, e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white lg:w-80">
                          <option value="">— choose the person —</option>
                          {opts.map((id) => (
                            <option key={id} value={id}>
                              {personName(id)}
                            </option>
                          ))}
                          <optgroup label="Everyone (search by typing)">
                            {candidates
                              .filter((c) => !opts.includes(c.id))
                              .map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.code} – {c.name}
                                </option>
                              ))}
                          </optgroup>
                        </select>
                        {it.chosen && (!(st === "SURE" && it.match?.employeeId === it.chosen) || (mode === "lab" && (it.testsMissing.length > 0 || Boolean(it.pendingNote) || it.idMismatch))) && (
                          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                            <input type="checkbox" checked={it.confirmed} onChange={(e) => patch(it.key, { confirmed: e.target.checked })} />I checked the report belongs to this person
                          </label>
                        )}
                        {mode === "diag" && (
                          <input value={it.findings} onChange={(e) => patch(it.key, { findings: e.target.value })} placeholder="Findings (from the report)" className="flex-1 px-2 py-1.5 border border-slate-300 rounded-lg" />
                        )}
                        <button onClick={() => saveOne(it)} disabled={Boolean(why) || busy} title={why} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-40">
                          Save
                        </button>
                      </div>
                    )}
                    {mode === "lab" && it.state === "ready" && it.chosen && (
                      <div className="text-slate-600">
                        Values read: <b>{Object.keys(it.values).length}</b>
                        {it.bloodGroup ? ` · Blood group ${it.bloodGroup}` : ""}
                        {it.missing.length > 0 && <span className="text-amber-800"> · printed but not read (type at the Lab desk): {it.missing.join(", ")}</span>}
                        {it.notOnReport.length > 0 && <span className="text-slate-500"> · not on this report: {it.notOnReport.join(", ")}</span>}
                        {it.pendingNote && <span className="text-rose-700 font-bold"> · {it.pendingNote}</span>}
                        {it.testsMissing.length > 0 && <span className="text-rose-700 font-bold"> · test not on this report: {it.testsMissing.join(", ")} (saving now locks the lab result without it)</span>}
                        {it.idMismatch && <span className="text-rose-700 font-bold"> · {it.idNote}</span>}
                      </div>
                    )}
                    {it.error && <div className="text-rose-700 font-semibold">{it.error}</div>}
                    {it.state === "ready" && why && !it.error && <div className="text-slate-400">To save: {why}</div>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
