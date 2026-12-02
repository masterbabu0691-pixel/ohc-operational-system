// src/app/camps/converter/page.tsx
// EXCEL CONVERTER (owner 02-12-2026): upload the client's files (any layout) -> confirm what each sheet and column
// means -> download ONE Vyora standard sheet per place -> check it in Excel -> import it in Pre-Registration.
// Runs in the browser: the client's files are not uploaded. Confirmed choices are remembered per client.
"use client";

import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { ArrowLeft, Download, FileSpreadsheet, Settings2, Upload } from "lucide-react";
import { getClientsForCamp } from "@/actions/camp-actions";
import { getConverterSetup, saveConverterProfile, saveStandardColumns, saveTestWords, type ConverterProfile, type StandardColumn } from "@/actions/converter-actions";
import {
  STANDARD_FIELDS, buildPlace, findHeaderRow, guessSheet, norm, standardSheet,
  type FieldRole, type ParsedSheet, type SheetPlan, type TestDef,
} from "@/lib/excel-converter";
import { notify } from "@/lib/notify";

type Setup = Extract<Awaited<ReturnType<typeof getConverterSetup>>, { client: unknown }>;
const ROLE_LABEL: Record<FieldRole, string> = {
  empCode: "Emp Code", fullName: "Full Name", agency: "Agency / Contractor", department: "Department", designation: "Designation",
  dob: "Date of birth", age: "Age", gender: "Gender", bloodGroup: "Blood group (declared)", phone: "Phone", plant: "Plant / Location",
  shift: "Shift", doj: "Date of joining", validity: "Validity (months)", test: "One test (Y / name)", testsCombined: "Tests listed in the cell",
  testStatus: "Already done mark (DONE = skip)", keep: "Keep as extra detail", ignore: "Ignore",
};

export default function ConverterPage() {
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [clientId, setClientId] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [sheets, setSheets] = useState<ParsedSheet[]>([]);
  const [plans, setPlans] = useState<SheetPlan[]>([]);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    getClientsForCamp().then((c) => setClients((c as { id: string; name: string }[]).map((x) => ({ id: x.id, name: x.name }))));
  }, []);
  useEffect(() => {
    setSetup(null);
    setSheets([]);
    setPlans([]);
    if (clientId) getConverterSetup(clientId).then((r) => ("error" in r ? alert(r.error) : setSetup(r as Setup)));
  }, [clientId]);

  const tests: TestDef[] = useMemo(() => (setup?.tests ?? []).map((t) => ({ id: t.id, name: t.name, code: t.code, words: t.words })), [setup]);
  const fields = (setup?.standardColumns ?? STANDARD_FIELDS.map((f) => ({ ...f, on: true }))).filter((c) => c.on);

  const onFiles = async (list: FileList | null) => {
    if (!list || !setup) return;
    const parsed: ParsedSheet[] = [];
    for (const f of Array.from(list)) {
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      for (const sn of wb.SheetNames) {
        const all = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sn], { header: 1, defval: "", blankrows: false, raw: true });
        if (!all.length) continue;
        const h = findHeaderRow(all);
        parsed.push({ file: f.name, sheet: sn.trim(), headerRow: h, headers: (all[h] ?? []).map((x) => String(x ?? "").trim()), rows: all.slice(h + 1) });
      }
    }
    const prof = setup.profile;
    const next = parsed.map((p) => {
      const g = guessSheet(p, tests);
      // remembered choices for this client win over guesses
      g.columns = g.columns.map((c) => (prof.columns[norm(c.header)] ? { header: c.header, ...prof.columns[norm(c.header)] } : c));
      if (prof.places[p.file]) g.place = prof.places[p.file];
      return g;
    });
    setSheets((s) => [...s, ...parsed]);
    setPlans((s) => [...s, ...next]);
  };

  const places = Array.from(new Set(plans.filter((p) => p.kind !== "ignore").map((p) => p.place)));
  const built = useMemo(() => places.map((pl) => ({ place: pl, rows: buildPlace(plans, sheets, tests, pl) })), [plans, sheets, tests, places.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  const remember = async () => {
    if (!setup) return;
    const profile: ConverterProfile = { columns: { ...setup.profile.columns }, places: { ...setup.profile.places } };
    for (const p of plans) {
      for (const c of p.columns) if (c.header) profile.columns[norm(c.header)] = { role: c.role, testIds: c.testIds };
      profile.places[p.file] = p.place;
    }
    await saveConverterProfile(setup.client.id, profile);
  };

  const download = async (place: string) => {
    const b = built.find((x) => x.place === place);
    if (!b || !setup) return;
    const std = standardSheet(b.rows, tests, fields);
    const ws = XLSX.utils.aoa_to_sheet([std.head, ...std.body]);
    ws["!cols"] = std.head.map((h) => ({ wch: Math.max(10, Math.min(30, h.length + 2)) }));
    const readme = XLSX.utils.aoa_to_sheet([
      ["Vyora standard sheet – CONFIDENTIAL (employee data). Delete this file after importing."],
      [`Client: ${setup.client.name}   Place: ${place}   People: ${b.rows.length}   Made: ${new Date().toLocaleString("en-IN")}`],
      [""],
      ["How to use: check the 'Check note' column, correct anything in Excel, then Pre-Registration → choose the camp → upload this file."],
      ["Test columns: Y = this person gets the test. Blank = not for this person (the package's 'for everyone' tests are added automatically)."],
      ["Blood group = as declared by the client; our lab result will replace it (differences are flagged)."],
      [""],
      ["Made from:", ...Array.from(new Set(b.rows.flatMap((r) => r.sources.map((s) => s.replace("|", " / ")))))],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Standard");
    XLSX.utils.book_append_sheet(wb, readme, "Read me");
    wb.Props = { Title: "Vyora standard sheet", Subject: "Confidential – Vyora Healthcare", Author: "Vyora OHC" };
    XLSX.writeFile(wb, `VYORA_STANDARD_${setup.client.name.replace(/[^A-Za-z0-9]+/g, "_")}_${place.replace(/[^A-Za-z0-9]+/g, "_")}.xlsx`);
    await remember();
    notify(`Standard sheet for ${place} downloaded (${b.rows.length} people). Check it, then import it in Pre-Registration.`, { title: "Ready", scrollTop: false });
  };

  const blankTemplate = () => {
    const pkgTests = (setup?.tests ?? []).filter((t) => t.inPackage);
    const head = [...fields.map((f) => f.label), ...pkgTests.filter((t) => t.selectedOnly).map((t) => t.name), "Check note"];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head]), "Standard");
    XLSX.writeFile(wb, `VYORA_STANDARD_TEMPLATE_${(setup?.client.name ?? "client").replace(/[^A-Za-z0-9]+/g, "_")}.xlsx`);
  };

  const setPlan = (i: number, patch: Partial<SheetPlan>) => setPlans((ps) => ps.map((p, k) => (k === i ? { ...p, ...patch } : p)));
  const setCol = (i: number, j: number, patch: Partial<SheetPlan["columns"][number]>) =>
    setPlans((ps) => ps.map((p, k) => (k === i ? { ...p, columns: p.columns.map((c, m) => (m === j ? { ...c, ...patch } : c)) } : p)));

  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <a href="/camps" className="inline-flex items-center gap-1 text-sm font-bold text-[#002642]"><ArrowLeft className="w-4 h-4" /> Pre-Registration</a>
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 flex items-center justify-center"><FileSpreadsheet className="w-5 h-5 text-emerald-600" /></div>
          <div>
            <h1 className="text-lg font-black text-[#002642]">Excel Converter</h1>
            <p className="text-xs text-slate-500">Client files in any layout → one Vyora standard sheet per place → check in Excel → import. The files stay on this device.</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">1. Client</label>
              <select value={clientId} onChange={(e) => setClientId(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm">
                <option value="">Choose client…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {setup && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">2. Client files (several at once)</label>
                <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl border-2 border-dashed border-slate-300 text-sm font-bold text-slate-600 cursor-pointer hover:border-emerald-400">
                  <Upload className="w-4 h-4" /> Choose Excel files
                  <input type="file" multiple accept=".xls,.xlsx,.csv" className="hidden" onChange={(e) => onFiles(e.target.files)} />
                </label>
              </div>
            )}
          </div>
          {setup && (
            <div className="flex flex-wrap gap-2 text-xs">
              <button onClick={blankTemplate} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold">Blank standard template for this client</button>
              {setup.canEditGlobal && (
                <button onClick={() => setShowSettings(!showSettings)} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold inline-flex items-center gap-1"><Settings2 className="w-3.5 h-3.5" /> Standard columns & test words</button>
              )}
            </div>
          )}
          {showSettings && setup && <ConverterSettings setup={setup} onSaved={() => getConverterSetup(clientId).then((r) => !("error" in r) && setSetup(r as Setup))} />}
        </div>

        {plans.map((p, i) => (
          <div key={`${p.file}-${p.sheet}-${i}`} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-black text-[#002642] break-words">{p.file}</div>
                <div className="text-[11px] text-slate-500">Sheet “{p.sheet}” · {sheets.find((s) => s.file === p.file && s.sheet === p.sheet)?.rows.length ?? 0} rows</div>
              </div>
              <select value={p.kind} onChange={(e) => setPlan(i, { kind: e.target.value as SheetPlan["kind"] })} className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold">
                <option value="main">Main employee list</option>
                <option value="testList">Test list (everyone on it gets the test)</option>
                <option value="ignore">Ignore this sheet</option>
              </select>
              <input value={p.place} onChange={(e) => setPlan(i, { place: e.target.value })} placeholder="Place / camp" className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold w-full sm:w-44" title="Sheets with the same place go into one standard sheet" />
            </div>
            {p.kind === "testList" && (
              <div className="flex flex-wrap gap-1.5 items-center text-xs">
                <span className="font-bold text-slate-600">Tests for everyone on this list:</span>
                {tests.filter((t) => setup?.tests.find((x) => x.id === t.id)?.inPackage || p.testIds.includes(t.id)).map((t) => (
                  <button key={t.id} type="button" onClick={() => setPlan(i, { testIds: p.testIds.includes(t.id) ? p.testIds.filter((x) => x !== t.id) : [...p.testIds, t.id] })} className={`px-2 py-1 rounded-full border ${p.testIds.includes(t.id) ? "bg-[#002642] text-white border-[#002642]" : "border-slate-300 text-slate-600"}`}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
            {p.kind !== "ignore" && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <tbody>
                    {p.columns.map((c, j) =>
                      c.header ? (
                        <tr key={j} className="border-t border-slate-100">
                          <td className="py-1.5 pr-2 font-semibold text-slate-700 w-1/3 break-words">{c.header}</td>
                          <td className="py-1.5 pr-2">
                            <select value={c.role} onChange={(e) => setCol(i, j, { role: e.target.value as FieldRole })} className={`w-full px-2 py-1 rounded-lg border text-xs ${c.role === "keep" ? "border-amber-300" : "border-slate-300"}`}>
                              {(Object.keys(ROLE_LABEL) as FieldRole[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                            </select>
                          </td>
                          <td className="py-1.5">
                            {(c.role === "test" || c.role === "testStatus") && (
                              <select multiple value={c.testIds ?? []} onChange={(e) => setCol(i, j, { testIds: Array.from(e.target.selectedOptions).map((o) => o.value) })} className="w-full px-2 py-1 rounded-lg border border-slate-300 text-xs h-16">
                                {tests.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                              </select>
                            )}
                            <span className="text-[10px] text-slate-400">e.g. {String(sheets.find((s) => s.file === p.file && s.sheet === p.sheet)?.rows.find((r) => String(r[j] ?? "").trim())?.[j] ?? "–").slice(0, 3)}…</span>
                          </td>
                        </tr>
                      ) : null
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ))}

        {built.length > 0 && (
          <div className="bg-white rounded-2xl border border-emerald-200 p-4 space-y-3">
            <div className="text-sm font-black text-[#002642]">3. Result – one standard sheet per place</div>
            {built.map((b) => {
              const std = standardSheet(b.rows, tests, fields);
              const notes = b.rows.filter((r) => r.notes.length).length;
              return (
                <div key={b.place} className="p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1 text-sm">
                    <b>{b.place}</b>: {b.rows.length} people
                    <div className="text-[11px] text-slate-500">
                      {std.usedTests.map((t) => `${t.name} ${b.rows.filter((r) => r.tests.has(t.id)).length}`).join(" · ") || "no selected tests"}
                      {notes ? ` · ${notes} rows with a check note` : ""}
                    </div>
                  </div>
                  <button onClick={() => download(b.place)} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold inline-flex items-center gap-2 justify-center">
                    <Download className="w-4 h-4" /> Download standard sheet
                  </button>
                </div>
              );
            })}
            <p className="text-[11px] text-slate-500">Then: Pre-Registration → choose the camp for that place → upload the standard sheet. Delete downloaded files after importing (they contain employee data).</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** Super Admin: standard columns (on/off, names) and extra words that mean a test. */
function ConverterSettings({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [cols, setCols] = useState<StandardColumn[]>(setup.standardColumns);
  const [words, setWords] = useState<Record<string, string>>(Object.fromEntries(Object.entries(setup.globalWords).map(([k, v]) => [k, v.join(", ")])));
  const save = async () => {
    const a = await saveStandardColumns(cols);
    const b = await saveTestWords(Object.fromEntries(Object.entries(words).map(([k, v]) => [k, v.split(",").map((x) => x.trim()).filter(Boolean)])));
    if (!a.success || !b.success) return alert((!a.success && a.error) || (!b.success && b.error) || "Could not save");
    notify("Converter settings saved.", { title: "Saved", scrollTop: false });
    onSaved();
  };
  return (
    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
      <div className="font-bold text-slate-700">Standard sheet columns</div>
      <div className="grid sm:grid-cols-2 gap-2">
        {cols.map((c, i) => (
          <div key={c.role} className="flex items-center gap-2">
            <input type="checkbox" checked={c.on} disabled={c.role === "empCode" || c.role === "fullName"} onChange={(e) => setCols(cols.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))} />
            <input value={c.label} onChange={(e) => setCols(cols.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} className="flex-1 px-2 py-1 rounded border border-slate-300" />
          </div>
        ))}
      </div>
      <div className="font-bold text-slate-700">Extra words that mean a test (comma separated, e.g. S-ZINC)</div>
      <div className="grid sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
        {setup.tests.filter((t) => t.inPackage).map((t) => (
          <label key={t.id} className="flex items-center gap-2">
            <span className="w-40 truncate">{t.name}</span>
            <input value={words[t.id] ?? ""} onChange={(e) => setWords({ ...words, [t.id]: e.target.value })} className="flex-1 px-2 py-1 rounded border border-slate-300" />
          </label>
        ))}
      </div>
      <button onClick={save} className="px-3 py-2 rounded-xl bg-[#002642] text-white font-bold">Save settings</button>
      <p className="text-[10px] text-slate-500">Note: the import recognises the standard field names; renamed labels are for display in the downloaded sheet – keep Emp Code / Full Name as they are.</p>
    </div>
  );
}
