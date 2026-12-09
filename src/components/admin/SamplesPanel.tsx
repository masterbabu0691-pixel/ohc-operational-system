// src/components/admin/SamplesPanel.tsx
// Desks & Samples settings: phlebotomy samples added by Super Admin (Stool, Sputum, …).
"use client";

import React, { useEffect, useState } from "react";
import { listSamples, saveSamples } from "@/actions/sample-actions";
import { getAdminServices } from "@/actions/admin-actions";
import { KIT_FORMATS, KIT_FORMAT_LABELS, type KitFormat } from "@/lib/kit-barcode";
import { SAMPLE_MODES, SAMPLE_MODE_LABELS, type SampleDef, type SampleMode } from "@/lib/samples";

type Row = { key?: string; name: string; mode: SampleMode; serviceCodes: string[]; active: boolean };
const inputCls = "w-full px-3 py-2.5 sm:py-2 border border-slate-300 rounded-lg text-sm sm:text-xs bg-white";

export function SamplesPanel() {
  const [rows, setRows] = useState<Row[]>([]);
  const [kitFormat, setKitFormat] = useState<KitFormat>("NINE_DIGITS");
  const [labTests, setLabTests] = useState<{ code: string; name: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = async () => {
    const [r, svc] = await Promise.all([listSamples(), getAdminServices()]);
    setRows(r.config.samples.map((s: SampleDef) => ({ ...s })));
    setKitFormat(r.config.kitFormat ?? "NINE_DIGITS");
    setLabTests(
      (Array.isArray(svc) ? svc : [])
        .filter((s: { station: string; isActive: boolean }) => s.station === "PATHOLOGY_LAB" && s.isActive)
        .map((s: { code: string; name: string }) => ({ code: s.code, name: s.name }))
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name))
    );
  };
  useEffect(() => {
    load();
  }, []);

  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const res = await saveSamples({ samples: rows, kitFormat });
    setSaving(false);
    if (!res.success) return setMsg({ ok: false, text: res.error });
    setRows(res.config.samples.map((s) => ({ ...s })));
    setMsg({ ok: true, text: "Samples saved. Phlebotomy now asks for them when a patient's package needs them." });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4">
      <div>
        <h2 className="text-sm font-black text-[#002642]">Samples at Phlebotomy</h2>
        <p className="text-xs text-slate-500">
          Blood and Urine are always there. Add others (e.g. Stool, Sputum) and choose which lab tests need them – Phlebotomy then asks only the
          patients whose package includes those tests.
        </p>
      </div>
      <label className="block text-xs font-semibold text-slate-700 space-y-1">
        <span>Lab kit barcode format (a wrong scan – UHID, employee code, other numbers – is stopped before blood is drawn)</span>
        <select value={kitFormat} onChange={(e) => setKitFormat(e.target.value as KitFormat)} className={inputCls}>
          {KIT_FORMATS.map((f) => (
            <option key={f} value={f}>{KIT_FORMAT_LABELS[f]}</option>
          ))}
        </select>
      </label>
      {rows.length === 0 && <div className="text-xs text-slate-500">No extra samples yet.</div>}
      {rows.map((r, i) => (
        <div key={r.key ?? `new-${i}`} className={`border rounded-xl p-3 space-y-2 ${r.active ? "border-slate-200" : "border-slate-200 bg-slate-50 opacity-75"}`}>
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_260px] gap-2">
            <input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Sample name, e.g. Stool" className={inputCls} />
            <select value={r.mode} onChange={(e) => set(i, { mode: e.target.value as SampleMode })} className={inputCls}>
              {SAMPLE_MODES.map((m) => (
                <option key={m} value={m}>{SAMPLE_MODE_LABELS[m]}</option>
              ))}
            </select>
          </div>
          <div className="text-xs text-slate-600 font-semibold">Needed for these lab tests:</div>
          <div className="flex flex-wrap gap-1.5">
            {labTests.map((t) => {
              const on = r.serviceCodes.includes(t.code);
              return (
                <button
                  type="button"
                  key={t.code}
                  onClick={() => set(i, { serviceCodes: on ? r.serviceCodes.filter((c) => c !== t.code) : [...r.serviceCodes, t.code] })}
                  className={`px-2.5 py-1.5 sm:py-1 rounded-full border text-[11px] font-semibold ${on ? "bg-[#008C8C] text-white border-[#008C8C]" : "bg-white text-slate-700 border-slate-300"}`}
                >
                  {on ? "✓ " : ""}
                  {t.name}
                </button>
              );
            })}
            {labTests.length === 0 && <span className="text-[11px] text-slate-500">No lab tests in the catalogue yet.</span>}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} /> On (switch off instead of deleting – old records stay)
          </label>
        </div>
      ))}
      {msg && <div className={`p-3 rounded-xl text-xs font-bold ${msg.ok ? "bg-emerald-50 border border-emerald-200 text-emerald-800" : "bg-rose-50 border border-rose-200 text-rose-800"}`}>{msg.text}</div>}
      <div className="flex flex-col sm:flex-row gap-2">
        <button type="button" onClick={() => setRows((r) => [...r, { name: "", mode: "DROP_SCAN", serviceCodes: [], active: true }])} className="px-4 py-2.5 sm:py-2 border border-slate-300 rounded-xl text-sm sm:text-xs font-bold">
          + Add sample
        </button>
        <button type="button" disabled={saving} onClick={save} className="px-5 py-2.5 sm:py-2 bg-[#008C8C] text-white rounded-xl text-sm sm:text-xs font-bold disabled:opacity-50">
          {saving ? "Saving…" : "Save samples"}
        </button>
      </div>
    </div>
  );
}
