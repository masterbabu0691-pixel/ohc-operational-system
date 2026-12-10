// src/app/camps/converter/page.tsx
// EXCEL CONVERTER v2 (owner decisions 03-12-2026). Client files in any layout → confirmed sheet & column meanings →
// one list of people with their tests → review (conflicts block) → counts → import straight into the camp.
// Runs in the browser: files are read on this device. Saved conversions (with employee data) are kept in our
// database only for people the Super Admin allowed, and deleted 30 days after import.
"use client";

import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Save, Trash2, Upload, X } from "lucide-react";
import {
  deleteConverterProject, getConverterV2Clients, getConverterV2Setup, listConverterProjects, loadConverterProject,
  markConverterProjectImported, saveConverterProject, saveConverterV2Profile, makeCampTestSelectedOnly,
} from "@/actions/converter-v2-actions";
import { bulkUploadEmployees, createCamp } from "@/actions/camp-actions";
import { consolidate, type Decisions, type Employee, type SheetConfig, type ColumnConfig } from "@/lib/converter/engine";
import { detectHeader, readWorkbook, tableFrom, type RawSheet } from "@/lib/converter/read";
import { normHeader, suggestColumn, suggestSheet, type ColumnRole, type SheetKind } from "@/lib/converter/mapping";
import { reviewWorkbook } from "@/lib/converter/export";
import { testsInText } from "@/lib/excel-converter";
import { notify } from "@/lib/notify";

type Setup = Exclude<Awaited<ReturnType<typeof getConverterV2Setup>>, { error: string }>;
type Project = NonNullable<Exclude<Awaited<ReturnType<typeof listConverterProjects>>, { error: string }>["projects"]>[number];
type FileEntry = { id: string; name: string; size: number; fingerprint: string; sheets: RawSheet[] };
type SheetUi = { headerSure: boolean; /** owner 03-12: the "not in master" choice must be made on purpose (no silent default) */ notInMasterChosen?: boolean };

const KIND_LABEL: Record<SheetKind, string> = {
  master: "Master list – everyone gets the regular check-up",
  list: "Test list – people who ALSO get these tests",
  done: "Done list – these tests already done (skip)",
  exclude: "Exclusion list – do not examine",
  info: "Extra details only (phone, shift …)",
  ignore: "Ignore this sheet",
};
const ROLE_LABEL: Record<ColumnRole, string> = {
  empCode: "Employee code / ticket no.", fullName: "Full name", firstName: "First name", middleName: "Middle name", lastName: "Last name",
  fatherName: "Father's name", dob: "Date of birth", age: "Age", gender: "Gender", bloodGroup: "Blood group (declared)", phone: "Phone",
  department: "Department", designation: "Designation", doj: "Date of joining", agency: "Contractor / agency", employeeType: "Employee type",
  plant: "Plant / location", shift: "Duty shift", validity: "Validity (months)", remarks: "Remarks",
  test: "One test (Y / name / DONE / NO)", testsCombined: "Tests listed in the cell (X-RAY+PFT …)", testStatus: "Status of the list's tests (DONE = done)",
  keep: "Keep as extra detail", ignore: "Ignore",
};
const fileKey = (name: string) => name.replace(/\.(xlsx?|xlsm|csv)$/i, "").replace(/\(\d+\)/g, "").replace(/\d+/g, "#").replace(/\s+/g, " ").trim().toUpperCase();
const statusLike = (v: unknown) => /^(DONE|COMPLETED?|Y|YES|NO|N|)$/i.test(String(v ?? "").trim());
const STEPS = ["Files", "Sheets & columns", "Review", "People", "Counts & import"];

export default function ConverterPage() {
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [denied, setDenied] = useState("");
  const [clientId, setClientId] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [ackEveryone, setAckEveryone] = useState<string[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [configs, setConfigs] = useState<SheetConfig[]>([]);
  const [ui, setUi] = useState<Record<string, SheetUi>>({});
  const [decisions, setDecisions] = useState<Decisions>({});
  const [log, setLog] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [importDone, setImportDone] = useState<null | { count: number; returning: number; skipped: number; rejected: number; contractors: string[]; errors: string[] }>(null);

  useEffect(() => {
    getConverterV2Clients().then((r) => ("error" in r ? setDenied(r.error ?? "No access") : setClients(r.clients)));
  }, []);
  const reset = () => {
    setProjectId(null); setProjectName(""); setFiles([]); setConfigs([]); setUi({}); setDecisions({}); setLog([]); setDismissed([]); setStep(0); setImportDone(null); setMsg("");
  };
  useEffect(() => {
    setSetup(null);
    reset();
    if (!clientId) return;
    getConverterV2Setup(clientId).then((r) => ("error" in r ? alert(r.error) : setSetup(r as Setup)));
    listConverterProjects(clientId).then((r) => !("error" in r) && setProjects(r.projects ?? []));
  }, [clientId]);

  const defs = useMemo(() => (setup?.tests ?? []).map((t) => ({ id: t.id, name: t.name, code: t.code, words: t.words })), [setup]);
  const testsIn = useMemo(() => (t: string) => testsInText(t, defs), [defs]);
  const testName = (id: string) => setup?.tests.find((t) => t.id === id)?.name ?? id;
  const [newCampFor, setNewCampFor] = useState<string | null>(null);
  const activeCamps = (setup?.camps ?? []).filter((c) => c.status === "ACTIVE" || c.status === "UPCOMING");
  const sheets = useMemo(() => files.flatMap((f) => f.sheets), [files]);
  const result = useMemo(() => {
    if (!setup || !configs.length) return null;
    return consolidate(sheets, configs, { tests: setup.tests.map((t) => ({ id: t.id, name: t.name })), words: setup.words, testsIn, today: new Date() }, decisions);
  }, [setup, sheets, configs, decisions, testsIn]);

  // ---------------------------------------------------------------- files
  const suggestFor = (s: RawSheet, headerIndex: number): { columns: ColumnConfig[]; kind: SheetKind; listTestIds: string[] } => {
    const t = tableFrom(s, headerIndex);
    const prof = setup!.profile;
    const columns = t.headers.map((h, i) => {
      const remembered = prof.columns[normHeader(h)];
      if (remembered) return { index: i, header: h, role: remembered.role as ColumnRole, testIds: remembered.testIds };
      const g = suggestColumn(h, t.records.slice(0, 500).map((r) => r.cells[i]), testsIn, statusLike);
      return { index: i, header: h, role: g.role, testIds: g.testIds };
    });
    const sg = suggestSheet({ fileName: s.fileName, sheetName: s.sheetName, titleText: t.titleRows.map((r) => r.cells.join(" ")).join(" "), columns: columns.map((c) => ({ role: c.role, testIds: c.testIds, sure: false })), testsIn });
    return { columns, kind: t.records.length ? sg.kind : "ignore", listTestIds: sg.listTestIds };
  };
  const onFiles = async (list: FileList | null) => {
    if (!list || !setup) return;
    const errors: string[] = [];
    const added: FileEntry[] = [];
    const newConfigs: SheetConfig[] = [];
    const newUi: Record<string, SheetUi> = {};
    for (const f of Array.from(list)) {
      const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const r = readWorkbook(new Uint8Array(await f.arrayBuffer()), f.name, id);
      if (!r.ok) { errors.push(r.error); continue; }
      const dup = [...files, ...added].find((x) => x.fingerprint === r.fingerprint);
      if (dup) { errors.push(`${f.name}: this is the same file as "${dup.name}" – not added again.`); continue; }
      added.push({ id, name: f.name, size: f.size, fingerprint: r.fingerprint, sheets: r.sheets });
      const remembered = setup.profile.sheets[fileKey(f.name)];
      for (const s of r.sheets) {
        const h = detectHeader(s.rows);
        const idx = h?.index ?? 0;
        const g = suggestFor(s, idx);
        const key = `${s.fileId}|${s.sheetName}`;
        newUi[key] = { headerSure: h?.confidence === "high", notInMasterChosen: Boolean(remembered?.notInMaster) };
        newConfigs.push({
          key, headerIndex: idx, columns: g.columns,
          kind: (s.rows.length ? (remembered?.kind as SheetKind) ?? g.kind : "ignore") as SheetKind,
          listTestIds: remembered?.listTestIds?.length ? remembered.listTestIds : g.listTestIds,
          // owner 10-12-2026: never put a file into a camp that already has people by itself (second camp / site)
          campId: activeCamps.length === 1 && !activeCamps[0].people ? activeCamps[0].id : null,
          notInMaster: remembered?.notInMaster ?? "full",
          constants: remembered?.employeeType ? { employeeType: remembered.employeeType } : {},
          alsoAdd: remembered?.alsoAdd ?? {},
        });
      }
    }
    setFiles((x) => [...x, ...added]);
    setConfigs((x) => [...x, ...newConfigs]);
    setUi((x) => ({ ...x, ...newUi }));
    setMsg(errors.join("\n"));
    if (added.length && !projectName) setProjectName(`${setup.client.name} – ${new Date().toLocaleDateString("en-IN")}`);
  };
  const removeFile = (id: string) => {
    setFiles((x) => x.filter((f) => f.id !== id));
    setConfigs((x) => x.filter((c) => !c.key.startsWith(`${id}|`)));
  };
  const patch = (key: string, p: Partial<SheetConfig>) => setConfigs((x) => x.map((c) => (c.key === key ? { ...c, ...p } : c)));
  const patchCol = (key: string, idx: number, p: Partial<ColumnConfig>) => setConfigs((x) => x.map((c) => (c.key === key ? { ...c, columns: c.columns.map((col) => (col.index === idx ? { ...col, ...p } : col)) } : c)));
  const decide = (d: Decisions, line: string) => {
    setDecisions((x) => ({
      mergeNoCode: { ...x.mergeNoCode, ...d.mergeNoCode }, sameCodeName: { ...x.sameCodeName, ...d.sameCodeName },
      serviceDecision: { ...x.serviceDecision, ...d.serviceDecision }, campDecision: { ...x.campDecision, ...d.campDecision },
    }));
    setLog((l) => [...l, `${new Date().toLocaleString("en-IN")}: ${line}`]);
  };

  // ---------------------------------------------------------------- save / load
  const stateOf = () => ({ files, configs, ui, decisions, log, dismissed, step });
  const saveProject = async (silent = false) => {
    if (!setup) return null;
    const r = await saveConverterProject({ id: projectId, clientId: setup.client.id, name: projectName || "Conversion", state: stateOf() as unknown as Record<string, unknown> });
    if (!r.success) { alert(r.error); return null; }
    setProjectId(r.id);
    if (!silent) notify("Conversion saved – you can continue later from the list.", { title: "Saved", scrollTop: false });
    listConverterProjects(setup.client.id).then((x) => !("error" in x) && setProjects(x.projects ?? []));
    return r.id;
  };
  const openProject = async (id: string) => {
    const r = await loadConverterProject(id);
    if ("error" in r) return alert(r.error);
    const st = (r.project!.state ?? {}) as ReturnType<typeof stateOf>;
    setProjectId(id); setProjectName(r.project!.name);
    setFiles(st.files ?? []); setConfigs(st.configs ?? []); setUi(st.ui ?? {}); setDecisions(st.decisions ?? {}); setLog(st.log ?? []); setDismissed(st.dismissed ?? []);
    setStep(r.project!.status === "IMPORTED" ? 4 : st.step ?? 1);
    setImportDone(null);
  };
  const removeProject = async (p: Project) => {
    if (!confirm(`Delete the saved conversion "${p.name}"? Its employee data is removed from our database.`)) return;
    const r = await deleteConverterProject(p.id);
    if (!r.success) return alert(r.error);
    if (projectId === p.id) reset();
    setProjects((x) => x.filter((y) => y.id !== p.id));
  };
  const rememberProfile = async () => {
    if (!setup) return;
    const prof = { columns: { ...setup.profile.columns }, sheets: { ...setup.profile.sheets } };
    for (const c of configs) {
      for (const col of c.columns) if (col.header) prof.columns[normHeader(col.header)] = { role: col.role, testIds: col.testIds };
      const s = sheets.find((x) => `${x.fileId}|${x.sheetName}` === c.key);
      if (s) prof.sheets[fileKey(s.fileName)] = { kind: c.kind, employeeType: c.constants.employeeType, notInMaster: c.notInMaster, listTestIds: c.listTestIds, alsoAdd: c.alsoAdd };
    }
    await saveConverterV2Profile(setup.client.id, prof);
  };

  // ---------------------------------------------------------------- export / import
  const downloadReview = () => {
    if (!result || !setup) return;
    const wb = XLSX.utils.book_new();
    for (const s of reviewWorkbook(result, setup.tests, setup.camps, log)) {
      const ws = XLSX.utils.aoa_to_sheet(s.rows);
      ws["!cols"] = (s.rows[0] ?? []).map((h) => ({ wch: Math.max(10, Math.min(40, String(h).length + 4)) }));
      XLSX.utils.book_append_sheet(wb, ws, s.name);
    }
    wb.Props = { Title: "Vyora converter review", Subject: "CONFIDENTIAL – employee data", Author: "Vyora OHC" };
    XLSX.writeFile(wb, `VYORA_CONVERTER_${setup.client.name.replace(/[^A-Za-z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    rememberProfile();
  };
  const toRow = (e: Employee) => ({
    empCode: e.code ?? "", fullName: e.name, age: e.age, gender: e.gender, department: e.fields.department ?? "", designation: e.fields.designation ?? "",
    agencyName: e.fields.agency ?? "", phone: e.fields.phone ?? "", bloodGroup: e.fields.bloodGroup ?? "", validityMonths: e.fields.validity ?? null,
    dob: e.dob, dateOfJoining: e.doj, plant: e.fields.plant ?? "", shift: e.fields.shift ?? "", extraDetails: e.extra,
    serviceIds: e.assigned, onlyListed: e.regimen === "only", noCode: !e.code, employeeType: e.fields.employeeType ?? "", dutyShift: e.fields.shift ?? "",
  });
  /** People found only on this list (not on any master list) – they get the list's "not in master" choice. */
  const listOnly = (key: string) => (result ? result.employees.filter((e) => !e.inMaster && !e.excluded && e.sources.some((x) => x.sheetKey === key)).length : 0);
  const doImport = async () => {
    if (!result || !setup) return;
    if (unchosen.length) return alert(`Choose what people not in any master list get, for: ${unchosen.join(", ")} (step 2).`);
    const live = result.employees.filter((e) => !e.excluded);
    const noCamp = live.filter((e) => !e.campId).length;
    if (result.totals.blockingIssues) return alert("Resolve the red issues on the Review step first.");
    if (noCamp) return alert(`${noCamp} people have no camp – choose a camp for every sheet (step 2).`);
    const byCamp = new Map<string, Employee[]>();
    for (const e of live) byCamp.set(e.campId!, [...(byCamp.get(e.campId!) ?? []), e]);
    const lines = Array.from(byCamp).map(([c, list]) => `${setup.camps.find((x) => x.id === c)?.name}: ${list.length} people`);
    if (!confirm(`Import into the camp(s)?\n\n${lines.join("\n")}\n\nPeople already registered in the camp are skipped.`)) return;
    setBusy(true);
    const total = { count: 0, returning: 0, skipped: 0, rejected: 0, contractors: [] as string[], errors: [] as string[] };
    try {
      for (const [campId, list] of byCamp) {
        for (let i = 0; i < list.length; i += 1000) {
          setMsg(`Importing ${setup.camps.find((x) => x.id === campId)?.name}: ${i + 1}–${Math.min(i + 1000, list.length)} of ${list.length}…`);
          const r = (await bulkUploadEmployees(campId, setup.client.id, list.slice(i, i + 1000).map(toRow), { fromConverter: true })) as {
            success: boolean; error?: string; count?: number; returning?: number; skippedExisting?: number; rejected?: number; contractorsCreated?: string[]; rowErrors?: string[];
          };
          if (!r.success) throw new Error(`${r.error}${i > 0 || total.count ? " (the earlier part was imported; import again to finish – done people are skipped)" : ""}`);
          total.count += r.count ?? 0; total.returning += r.returning ?? 0; total.skipped += r.skippedExisting ?? 0; total.rejected += r.rejected ?? 0;
          total.contractors.push(...(r.contractorsCreated ?? [])); total.errors.push(...(r.rowErrors ?? []));
        }
      }
      setImportDone(total);
      const id = projectId ?? (await saveProject(true));
      if (id) await markConverterProjectImported({ id, campIds: Array.from(byCamp.keys()), summary: { imported: total.count, skipped: total.skipped, rejected: total.rejected } });
      await rememberProfile();
      setMsg("");
      notify(`${total.count} people imported.`, { title: "Imported", scrollTop: false });
    } catch (e) {
      setMsg("");
      alert(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- render
  if (denied) return <div className="p-6 text-sm text-slate-600">The Excel converter is available to the Super Admin and to people the Super Admin allows (Admin → Users → “Excel converter”). {denied}</div>;
  const live = result?.employees.filter((e) => !e.excluded) ?? [];
  // Lists with people not in any master list whose choice was not made yet → block the import (owner 03-12-2026).
  const unchosen = configs
    .filter((c) => c.kind === "list" && listOnly(c.key) > 0 && !ui[c.key]?.notInMasterChosen)
    .map((c) => sheets.find((x) => `${x.fileId}|${x.sheetName}` === c.key)?.fileName ?? c.key);
  // 07-12-2026 zinc guard: the file gives a test per person, but in the camp it is "for everyone" → everyone would get it.
  const everyoneWarnings = useMemo(() => {
    if (!result || !setup) return [] as { campId: string; campName: string; testId: string; testName: string; marked: number; total: number }[];
    const out: { campId: string; campName: string; testId: string; testName: string; marked: number; total: number }[] = [];
    const people = result.employees.filter((e) => !e.excluded && e.campId);
    for (const c of setup.camps) {
      const full = people.filter((e) => e.campId === c.id && e.regimen === "full");
      if (!full.length) continue;
      const mentioned = new Set(full.flatMap((e) => Object.keys(e.services)));
      for (const t of mentioned) {
        if (!c.serviceIds.includes(t) || c.optionalServiceIds.includes(t)) continue;
        const marked = full.filter((e) => e.assigned.includes(t)).length;
        if (marked < full.length) out.push({ campId: c.id, campName: c.name, testId: t, testName: setup.tests.find((x) => x.id === t)?.name ?? t, marked, total: full.length });
      }
    }
    return out;
  }, [result, setup]);
  const openEveryone = everyoneWarnings.filter((w) => !ackEveryone.includes(`${w.campId}|${w.testId}`));
  const makeSelectedOnly = async (w: (typeof everyoneWarnings)[number]) => {
    const r = await makeCampTestSelectedOnly({ campId: w.campId, serviceId: w.testId });
    if (!r.success) return alert(r.error);
    setSetup((p) => (p ? { ...p, camps: p.camps.map((c) => (c.id === w.campId ? { ...c, optionalServiceIds: r.optionalServiceIds } : c)) } : p));
    notify(`${w.testName} is now "selected only" in ${w.campName}: only the people marked in your file get it.`, { title: "Changed", scrollTop: false });
  };
  const blocking = (result?.totals.blockingIssues ?? 0) + unchosen.length + openEveryone.length;

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <a href="/camps" className="inline-flex items-center gap-1 text-sm font-bold text-[#002642]"><ArrowLeft className="w-4 h-4" /> Pre-Registration</a>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center"><FileSpreadsheet className="w-5 h-5 text-emerald-600" /></div>
          <div className="flex-1">
            <h1 className="text-lg font-black text-[#002642]">Excel Converter</h1>
            <p className="text-xs text-slate-500">Client files in any layout → check the meanings → review → import into the camp. Files are read on this device.</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Client</label>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm">
              <option value="">Choose client…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {setup && (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Name of this conversion</label>
              <input value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. December camp files" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
          )}
          {setup && files.length > 0 && (
            <button onClick={() => saveProject()} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold inline-flex items-center gap-2"><Save className="w-4 h-4" /> Save</button>
          )}
        </div>

        {setup && projects.length > 0 && step === 0 && files.length === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
            <div className="text-sm font-black text-[#002642]">Saved conversions</div>
            {projects.map((p) => (
              <div key={p.id} className="flex flex-col sm:flex-row sm:items-center gap-2 p-2 rounded-xl border border-slate-100">
                <div className="flex-1 text-sm">
                  <b>{p.name}</b>
                  <div className="text-[11px] text-slate-500">
                    {p.status === "IMPORTED" ? `Imported ${p.importedAt ? new Date(p.importedAt).toLocaleString("en-IN") : ""} · deleted automatically on ${p.deleteAfter ? new Date(p.deleteAfter).toLocaleDateString("en-IN") : ""}` : `Draft · saved ${new Date(p.updatedAt).toLocaleString("en-IN")}`} · {p.createdByName}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => openProject(p.id)} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white text-xs font-bold">Open</button>
                  <button onClick={() => removeProject(p)} className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 text-xs font-bold inline-flex items-center gap-1"><Trash2 className="w-3.5 h-3.5" /> Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {setup && (
          <div className="flex flex-wrap gap-1">
            {STEPS.map((s, i) => (
              <button key={s} disabled={i > 0 && !files.length} onClick={() => setStep(i)} className={`px-3 py-2 rounded-xl text-xs font-bold border ${step === i ? "bg-[#002642] text-white border-[#002642]" : "bg-white border-slate-200 text-slate-600 disabled:opacity-40"}`}>
                {i + 1}. {s}
                {i === 2 && blocking > 0 && <span className="ml-1 px-1.5 rounded-full bg-rose-600 text-white">{blocking}</span>}
              </button>
            ))}
          </div>
        )}
        {msg && <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 whitespace-pre-wrap">{msg}</div>}

        {/* ------------------------------------------------ step 1: files */}
        {setup && step === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); onFiles(e.dataTransfer.files); }}
              className="flex flex-col items-center justify-center gap-1 px-3 py-8 rounded-2xl border-2 border-dashed border-slate-300 text-sm font-bold text-slate-600 cursor-pointer hover:border-emerald-400"
            >
              <Upload className="w-6 h-6" /> Drop the client&apos;s Excel files here, or tap to choose (.xls, .xlsx, .csv – several at once)
              <input type="file" multiple accept=".xls,.xlsx,.xlsm,.csv" className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />
            </label>
            {files.map((f) => (
              <div key={f.id} className="p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-[#002642] break-words">{f.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {(f.size / 1024).toFixed(0)} KB · {f.sheets.length} sheet{f.sheets.length === 1 ? "" : "s"} ·{" "}
                    {f.sheets.map((s) => `${s.sheetName}${s.hiddenSheet ? " (hidden)" : ""}: ${s.rows.length} rows`).join(" · ")}
                  </div>
                </div>
                <button onClick={() => removeFile(f.id)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center gap-1"><X className="w-3.5 h-3.5" /> Remove</button>
              </div>
            ))}
            {files.length > 0 && <button onClick={() => setStep(1)} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">Next: check sheets & columns →</button>}
          </div>
        )}

        {/* ------------------------------------------------ step 2: sheets & columns */}
        {setup && step === 1 &&
          configs.map((c) => {
            const s = sheets.find((x) => `${x.fileId}|${x.sheetName}` === c.key);
            if (!s) return null;
            const t = tableFrom(s, c.headerIndex);
            const pkgTests = setup.tests.filter((x) => x.inPackage || c.listTestIds.includes(x.id) || Object.keys(c.alsoAdd ?? {}).includes(x.id));
            return (
              <div key={c.key} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-black text-[#002642] break-words">{s.fileName}</div>
                    <div className="text-[11px] text-slate-500">
                      Sheet “{s.sheetName}”{s.hiddenSheet ? " (hidden in Excel)" : ""} · {t.records.length} data rows · heading on row {t.headerRowNo}
                      {t.titleRows.length ? ` · title: “${String(t.titleRows[0].cells.find((x) => String(x).trim()) ?? "").slice(0, 70)}”` : ""}
                      {t.repeatedHeaderRows.length ? ` · ${t.repeatedHeaderRows.length} repeated heading row(s) skipped` : ""}
                    </div>
                  </div>
                  <select value={c.kind} onChange={(e) => patch(c.key, { kind: e.target.value as SheetKind })} className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold">
                    {(Object.keys(KIND_LABEL) as SheetKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                  </select>
                </div>
                {c.kind !== "ignore" && (
                  <>
                    <div className="grid sm:grid-cols-3 gap-2 text-xs">
                      <label className="space-y-1">
                        <span className={`font-bold ${ui[c.key]?.headerSure === false ? "text-amber-700" : "text-slate-600"}`}>Heading row{ui[c.key]?.headerSure === false ? " – please check" : ""}</span>
                        <select value={c.headerIndex} onChange={(e) => { const idx = Number(e.target.value); const g = suggestFor(s, idx); patch(c.key, { headerIndex: idx, columns: g.columns }); setUi((u) => ({ ...u, [c.key]: { headerSure: true } })); }} className="w-full px-2 py-1.5 rounded-lg border border-slate-300">
                          {s.rows.slice(0, 30).map((r, i) => <option key={i} value={i}>Row {r.rowNo}: {r.cells.filter((x) => String(x).trim()).slice(0, 4).join(" | ").slice(0, 60)}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="font-bold text-slate-600">Camp</span>
                        <select
                          value={c.campId ?? ""}
                          onChange={(e) => (e.target.value === "__new" ? setNewCampFor(c.key) : patch(c.key, { campId: e.target.value || null }))}
                          className={`w-full px-2 py-1.5 rounded-lg border ${c.campId ? "border-slate-300" : "border-rose-300"}`}
                        >
                          <option value="">Choose camp…</option>
                          {setup.camps.filter((x) => x.status !== "COMPLETED").map((x) => <option key={x.id} value={x.id}>{x.name} ({x.location}) · camp {x.no} · {x.people} people</option>)}
                          <option value="__new">+ New camp (second camp / another site)…</option>
                        </select>
                        {(() => {
                          const cc = setup.camps.find((x) => x.id === c.campId);
                          return cc && cc.people > 0 ? (
                            <span className="block text-[11px] font-semibold text-amber-700">
                              {cc.name} already has {cc.people} people. Same camp? Keep it. Another site or a second camp? Choose “+ New camp”.
                            </span>
                          ) : null;
                        })()}
                        {newCampFor === c.key && (
                          <NewCampForm
                            clientId={setup.client.id}
                            packageId={setup.packageId}
                            onCancel={() => setNewCampFor(null)}
                            onCreated={async (id) => {
                              const r = await getConverterV2Setup(setup.client.id);
                              if (!("error" in r)) setSetup(r as Setup);
                              patch(c.key, { campId: id });
                              setNewCampFor(null);
                            }}
                          />
                        )}
                      </label>
                      <label className="space-y-1">
                        <span className="font-bold text-slate-600">Employee type (whole sheet)</span>
                        <select value={c.constants.employeeType ?? ""} onChange={(e) => patch(c.key, { constants: { ...c.constants, employeeType: e.target.value || undefined } })} className="w-full px-2 py-1.5 rounded-lg border border-slate-300">
                          <option value="">From a column / not set</option>
                          {setup.employeeTypes.map((x) => <option key={x}>{x}</option>)}
                        </select>
                      </label>
                    </div>
                    {(c.kind === "list" || c.kind === "done") && (
                      <div className="space-y-1.5 text-xs">
                        <div className="font-bold text-slate-600">{c.kind === "list" ? "Everyone on this list gets:" : "Already done for everyone on this list:"}</div>
                        <div className="flex flex-wrap gap-1.5">
                          {pkgTests.map((x) => (
                            <button key={x.id} type="button" onClick={() => patch(c.key, { listTestIds: c.listTestIds.includes(x.id) ? c.listTestIds.filter((y) => y !== x.id) : [...c.listTestIds, x.id] })} className={`px-2 py-1 rounded-full border ${c.listTestIds.includes(x.id) ? "bg-[#002642] text-white border-[#002642]" : "border-slate-300 text-slate-600"}`}>
                              {x.name}
                            </button>
                          ))}
                        </div>
                        {c.kind === "list" && (
                          <div className={`flex flex-wrap items-center gap-3 p-2 rounded-xl ${listOnly(c.key) ? "bg-amber-50 border border-amber-300" : ""}`}>
                            <span className="font-bold text-slate-700">
                              {listOnly(c.key) ? `${listOnly(c.key)} people on this list are not in any master list – they get:` : "People not in any master list get:"}
                            </span>
                            {(["full", "only"] as const).map((v) => (
                              <label key={v} className="inline-flex items-center gap-1 font-bold">
                                <input type="radio" checked={Boolean(ui[c.key]?.notInMasterChosen) && c.notInMaster === v} onChange={() => { patch(c.key, { notInMaster: v }); setUi((u) => ({ ...u, [c.key]: { ...u[c.key], headerSure: u[c.key]?.headerSure ?? true, notInMasterChosen: true } })); }} />
                                {v === "full" ? "Regular check-up + these tests" : "Only these tests (no regular check-up)"}
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <AlsoAddEditor value={c.alsoAdd ?? {}} tests={setup.tests} onChange={(v) => patch(c.key, { alsoAdd: v })} />
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <tbody>
                          {c.columns.map((col) => (
                            <tr key={col.index} className="border-t border-slate-100">
                              <td className="py-1.5 pr-2 font-semibold text-slate-700 w-1/4 break-words">{col.header || <i className="text-slate-400">(no heading)</i>}</td>
                              <td className="py-1.5 pr-2 w-1/3">
                                <select value={col.role} onChange={(e) => patchCol(c.key, col.index, { role: e.target.value as ColumnRole })} className={`w-full px-2 py-1 rounded-lg border ${col.role === "keep" ? "border-amber-300" : "border-slate-300"}`}>
                                  {(Object.keys(ROLE_LABEL) as ColumnRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                                </select>
                              </td>
                              <td className="py-1.5">
                                {(col.role === "test" || col.role === "testStatus") ? (
                                  <div className="flex flex-wrap gap-1 items-center">
                                    {(col.testIds ?? []).length > 1 && t.records.some((r) => /^\s*(DONE|COMPLETED?)\s*$/i.test(String(r.cells[col.index] ?? ""))) && (
                                      <span className="w-full text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                                        “DONE” here means ALL ticked tests are done ({(col.testIds ?? []).map(testName).join(" + ")}). If DONE means only one of them (e.g. X-ray done, PFT still due), untick the other.
                                      </span>
                                    )}
                                    {pkgTests.map((x) => (
                                      <button key={x.id} type="button" onClick={() => patchCol(c.key, col.index, { testIds: (col.testIds ?? []).includes(x.id) ? (col.testIds ?? []).filter((y) => y !== x.id) : [...(col.testIds ?? []), x.id] })} className={`px-1.5 py-0.5 rounded-full border text-[10px] ${(col.testIds ?? []).includes(x.id) ? "bg-emerald-600 text-white border-emerald-600" : "border-slate-300 text-slate-500"}`}>
                                        {x.name}
                                      </button>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-slate-400">e.g. {String(t.records.find((r) => String(r.cells[col.index] ?? "").trim())?.cells[col.index] ?? "–").slice(0, 24)}</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        {setup && step === 1 && <button onClick={() => setStep(2)} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">Next: review →</button>}

        {/* ------------------------------------------------ step 3: review */}
        {setup && result && step === 2 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="text-sm font-black text-[#002642]">Review – {result.issues.length + unchosen.length} item(s){blocking ? ` · ${blocking} must be decided before import` : " · nothing blocks the import"}</div>
            {unchosen.map((f) => (
              <div key={f} className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-xs flex flex-col sm:flex-row sm:items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <div className="flex-1">
                  <b>{f}</b>: some people on this list are not in any master list. Choose in step 2 whether they get the <b>regular check-up + the list&apos;s tests</b> or <b>only the list&apos;s tests</b> (e.g. permanent staff for X-ray + PFT only).
                </div>
                <button onClick={() => setStep(1)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">Go to step 2</button>
              </div>
            ))}
            {result.issues.filter((i) => !dismissed.includes(i.id + i.message)).map((i) => (
              <div key={i.id} className={`p-3 rounded-xl border text-xs space-y-2 ${i.severity === "critical" ? "border-rose-300 bg-rose-50" : i.severity === "high" ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
                <div className="flex items-start gap-2">
                  {i.blocking ? <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" /> : <span className="text-[10px] font-bold uppercase text-slate-400 shrink-0">{i.severity}</span>}
                  <div className="flex-1 break-words">{i.message}<div className="text-[10px] text-slate-500">{i.refs.slice(0, 4).map((r) => `${r.fileName} row ${r.rowNo}`).join(" · ")}</div></div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {i.kind === "same-code-different-names" && (i.data?.names as string[] ?? []).map((n) => (
                    <button key={n} onClick={() => decide({ sameCodeName: { [String(i.data?.code)]: n } }, `Code ${i.data?.code}: one person, name kept "${n}"`)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">Same person – keep “{n}”</button>
                  ))}
                  {(i.kind === "service-conflict" || i.kind === "unknown-value") && i.employeeKey && (
                    <>
                      <button onClick={() => decide({ serviceDecision: { [`${i.employeeKey}|${i.data?.testId}`]: "REQUIRED" } }, `${i.employeeKey}: ${testName(String(i.data?.testId))} – do it`)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">Do {testName(String(i.data?.testId))}</button>
                      <button onClick={() => decide({ serviceDecision: { [`${i.employeeKey}|${i.data?.testId}`]: "NOT_REQUIRED" } }, `${i.employeeKey}: ${testName(String(i.data?.testId))} – not required`)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">Don&apos;t do it</button>
                    </>
                  )}
                  {i.kind === "two-camps" && i.employeeKey && (i.data?.camps as string[] ?? []).map((cid) => (
                    <button key={cid} onClick={() => decide({ campDecision: { [`${i.employeeKey}|camp`]: cid } }, `${i.employeeKey}: camp ${setup.camps.find((x) => x.id === cid)?.name}`)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">{setup.camps.find((x) => x.id === cid)?.name}</button>
                  ))}
                  {i.kind === "name-suggestion" && (i.data?.candidates as string[] ?? []).map((k, n) => (
                    <button key={k} onClick={() => decide({ mergeNoCode: { [String(i.data?.recordId)]: k } }, `${i.data?.recordId} = code ${(i.data?.candidateCodes as string[])[n]}`)} className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 font-bold">Same person as code {(i.data?.candidateCodes as string[])[n]}</button>
                  ))}
                  {!i.blocking && <button onClick={() => setDismissed((d) => [...d, i.id + i.message])} className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-500">OK, seen</button>}
                </div>
              </div>
            ))}
            {result.issues.length === 0 && <div className="text-sm text-emerald-700 font-bold flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> No problems found.</div>}
            <button onClick={() => setStep(3)} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">Next: people →</button>
          </div>
        )}

        {/* ------------------------------------------------ step 4: people */}
        {setup && result && step === 3 && <PeopleTable employees={result.employees} testName={testName} camps={setup.camps} onNext={() => setStep(4)} />}

        {/* ------------------------------------------------ step 5: counts & import */}
        {setup && result && step === 4 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                ["People", live.length],
                ["Regular check-up", live.filter((e) => e.regimen === "full").length],
                ["Only listed tests", live.filter((e) => e.regimen === "only").length],
                ["Rows in files", `${result.totals.sourceRows}${result.totals.allRowsAccounted ? " ✓ all accounted" : " ✗ check"}`],
              ].map(([k, v]) => (
                <div key={String(k)} className="p-3 rounded-xl border border-slate-200"><div className="text-[11px] text-slate-500">{k}</div><div className="text-lg font-black text-[#002642]">{v}</div></div>
              ))}
            </div>
            <SummaryTable rows={reviewWorkbook(result, setup.tests, setup.camps).find((s) => s.name === "Summary")!.rows} />
            <div className="text-[11px] text-slate-500">
              {result.sheets.map((s) => `${s.fileName}: ${s.dataRows} rows → ${s.used} used${s.rejected.length ? `, ${s.rejected.length} rejected` : ""}${s.unmatched.length ? `, ${s.unmatched.length} not matched` : ""}`).join(" · ")}
            </div>
            {!importDone && openEveryone.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-sm space-y-2">
                <div className="font-black text-rose-800 flex items-center gap-2"><AlertTriangle className="w-4 h-4" /> Your file marks these tests for some people only – but in the camp they are “for everyone”</div>
                {openEveryone.map((w) => (
                  <div key={`${w.campId}|${w.testId}`} className="p-2 rounded-lg bg-white border border-rose-200 flex flex-col sm:flex-row sm:items-center gap-2">
                    <div className="flex-1 text-xs">
                      <b>{w.testName}</b> · {w.campName}: the file marks <b>{w.marked}</b> of {w.total} people. If you import now, <b>all {w.total}</b> get {w.testName}.
                    </div>
                    <button onClick={() => makeSelectedOnly(w)} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white text-xs font-bold">Make “selected only” (file decides)</button>
                    <button onClick={() => setAckEveryone((p) => [...p, `${w.campId}|${w.testId}`])} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold">Keep: everyone gets it</button>
                  </div>
                ))}
              </div>
            )}
            {importDone ? (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-sm space-y-1">
                <div className="font-black text-emerald-800">Imported {importDone.count} people{importDone.returning ? ` (${importDone.returning} returning – same UHID)` : ""}.</div>
                {importDone.skipped > 0 && <div>{importDone.skipped} were already in the camp and were skipped.</div>}
                {importDone.rejected > 0 && <div className="text-rose-700">{importDone.rejected} rows not imported.</div>}
                {importDone.contractors.length > 0 && <div>New contractors created: {Array.from(new Set(importDone.contractors)).join(", ")}</div>}
                {importDone.errors.slice(0, 20).map((e, n) => <div key={n} className="text-xs text-amber-800">{e}</div>)}
                <div className="text-xs text-slate-500">This conversion is deleted automatically in 30 days. Reception can start checking people in now.</div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button disabled={busy || blocking > 0} onClick={doImport} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40">
                  {busy ? "Importing…" : blocking ? `Resolve ${blocking} red item(s) first` : `Import ${live.length} people into the camp`}
                </button>
                <button onClick={downloadReview} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold inline-flex items-center gap-2"><Download className="w-4 h-4" /> Review Excel (optional)</button>
                <button onClick={() => saveProject()} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold inline-flex items-center gap-2"><Save className="w-4 h-4" /> Save and continue later</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** "When X is to be done, also do Y" – client rule per sheet (e.g. X-ray also means PFT). */
function AlsoAddEditor({ value, tests, onChange }: { value: Record<string, string[]>; tests: Setup["tests"]; onChange: (v: Record<string, string[]>) => void }) {
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const name = (id: string) => tests.find((t) => t.id === id)?.name ?? id;
  const pairs = Object.entries(value).flatMap(([from, tos]) => tos.map((to) => [from, to] as const));
  const pkg = tests.filter((t) => t.inPackage);
  return (
    <div className="text-xs space-y-1.5">
      <div className="font-bold text-slate-600">Client rule for this sheet (optional) – e.g. “X-ray also means PFT” when the client forgot to mark PFT</div>
      {pairs.map(([from, to]) => (
        <div key={from + to} className="inline-flex items-center gap-1 mr-2 px-2 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-800 font-bold">
          {name(from)} → also {name(to)}
          <button onClick={() => onChange(Object.fromEntries(Object.entries(value).map(([f, ts]) => [f, f === from ? ts.filter((x) => x !== to) : ts]).filter(([, ts]) => (ts as string[]).length)))} className="ml-1 text-sky-600">✕</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        <span>When</span>
        <select value={a} onChange={(e) => setA(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-300"><option value="">test…</option>{pkg.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <span>is to be done, also do</span>
        <select value={b} onChange={(e) => setB(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-300"><option value="">test…</option>{pkg.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
        <button disabled={!a || !b || a === b} onClick={() => { onChange({ ...value, [a]: Array.from(new Set([...(value[a] ?? []), b])) }); setA(""); setB(""); }} className="px-2.5 py-1 rounded-lg border border-slate-300 font-bold disabled:opacity-40">+ Add rule</button>
      </div>
    </div>
  );
}

function SummaryTable({ rows }: { rows: (string | number)[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={r.length === 0 ? "h-3" : r[0] === "Group" || r[0] === "Test" || r[0] === "Camp" ? "font-bold text-slate-500 border-b border-slate-200" : r[0] === "TOTAL" ? "font-black text-[#002642] border-t border-slate-300" : "border-t border-slate-100"}>
              {r.map((c, j) => <td key={j} className={`py-1 pr-3 ${j > 0 ? "text-right" : ""}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PeopleTable({ employees, testName, camps, onNext }: { employees: Employee[]; testName: (id: string) => string; camps: Setup["camps"]; onNext: () => void }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState<"all" | "notes" | "nocode" | "list" | "excluded" | "only">("all");
  const [page, setPage] = useState(0);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return employees.filter((e) => {
      if (f === "notes" && !e.notes.length) return false;
      if (f === "nocode" && e.code) return false;
      if (f === "list" && e.inMaster) return false;
      if (f === "excluded" && !e.excluded) return false;
      if (f === "only" && e.regimen !== "only") return false;
      return !t || [e.code, e.name, e.fields.department, e.fields.agency].some((x) => String(x ?? "").toLowerCase().includes(t));
    });
  }, [employees, q, f]);
  const shown = list.slice(page * 100, page * 100 + 100);
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="Search name, code, department, contractor…" className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm" />
        <div className="flex flex-wrap gap-1">
          {(["all", "notes", "nocode", "list", "only", "excluded"] as const).map((k) => (
            <button key={k} onClick={() => { setF(k); setPage(0); }} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${f === k ? "bg-[#002642] text-white border-[#002642]" : "border-slate-200 text-slate-600"}`}>
              {{ all: "Everyone", notes: "With a note", nocode: "No code", list: "Not in master", only: "Only listed tests", excluded: "Excluded" }[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="text-[11px] text-slate-500">{list.length} people</div>
      <div className="divide-y divide-slate-100">
        {shown.map((e) => (
          <div key={e.key} className="py-2 grid sm:grid-cols-[1fr_1fr] gap-1">
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#002642] break-words">{e.name || "(no name)"} <span className="text-[11px] font-mono text-slate-500">{e.code ?? "no code"}</span></div>
              <div className="text-[11px] text-slate-500 break-words">{[e.fields.employeeType, e.fields.department, e.fields.agency, e.age !== null ? `${e.age} y` : null, e.gender, camps.find((c) => c.id === e.campId)?.name].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="min-w-0 text-[11px]">
              <div className="font-bold text-slate-700">{e.excluded ? <span className="text-rose-700">Excluded</span> : e.regimen === "full" ? "Regular check-up" : "Only listed tests"}{e.assigned.length ? ` + ${e.assigned.map(testName).join(", ")}` : ""}</div>
              {e.notes.slice(0, 3).map((n, i) => <div key={i} className="text-amber-800 break-words">{n}</div>)}
            </div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <button disabled={page === 0} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold disabled:opacity-40">← Previous</button>
        <span className="text-[11px] text-slate-500">Page {page + 1} of {Math.max(1, Math.ceil(list.length / 100))}</span>
        <button disabled={(page + 1) * 100 >= list.length} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold disabled:opacity-40">Next →</button>
        <div className="flex-1" />
        <button onClick={onNext} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">Next: counts & import →</button>
      </div>
    </div>
  );
}


/** Owner 10-12-2026: a second camp / another site of the same company, made right in the converter. */
function NewCampForm({ clientId, packageId, onCancel, onCreated }: { clientId: string; packageId: string | null; onCancel: () => void; onCreated: (id: string) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    if (!packageId) return setErr("This client has no package yet – set it in Client Manager first.");
    setBusy(true);
    setErr("");
    const r = (await createCamp({ clientId, packageId, name, location, startDate: start, endDate: end })) as { success?: boolean; campId?: string; camp?: { id: string }; error?: string };
    setBusy(false);
    const id = r.campId ?? r.camp?.id;
    if (!r.success || !id) return setErr(r.error || "Could not create the camp.");
    onCreated(id);
  };
  return (
    <div className="mt-1 p-2 rounded-lg border border-[#008C8C] bg-teal-50/50 space-y-1.5 text-xs">
      <div className="font-bold text-[#002642]">New camp for this company</div>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Camp name, e.g. Atladra – Site 2" className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
      <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Site / location" className="w-full px-2 py-1.5 rounded-lg border border-slate-300" />
      <div className="flex gap-1.5">
        <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300" />
        <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="flex-1 px-2 py-1.5 rounded-lg border border-slate-300" />
      </div>
      <div className="flex gap-1.5">
        <button type="button" disabled={busy || !name.trim() || !location.trim()} onClick={save} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-50">
          {busy ? "Creating…" : "Create camp"}
        </button>
        <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold">Cancel</button>
      </div>
      {err && <div className="text-rose-700 font-semibold">{err}</div>}
    </div>
  );
}
