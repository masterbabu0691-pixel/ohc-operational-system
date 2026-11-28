// src/components/admin/ExcelLayoutPanel.tsx
// Lists & Content: client Excel layout (sheets on/off + tab names; Master columns on/off, names, order).
"use client";

import React, { useEffect, useState } from "react";
import { getExcelLayout, saveExcelLayout } from "@/actions/cms-actions";
import { DEFAULT_EXCEL_LAYOUT, groupOf, type ExcelLayout } from "@/lib/excel-layout";

const inputCls = "w-full px-3 py-2 border border-slate-300 rounded-lg text-sm sm:text-xs bg-white";

export function ExcelLayoutPanel({ onSaved }: { onSaved?: () => void }) {
  const [layout, setLayout] = useState<ExcelLayout>(DEFAULT_EXCEL_LAYOUT);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; list?: string[] } | null>(null);

  useEffect(() => {
    getExcelLayout().then(setLayout);
  }, []);

  const setCol = (i: number, patch: Partial<ExcelLayout["master"][number]>) =>
    setLayout((l) => ({ ...l, master: l.master.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const move = (i: number, d: -1 | 1) =>
    setLayout((l) => {
      const j = i + d;
      if (j < 0 || j >= l.master.length) return l;
      const master = [...l.master];
      [master[i], master[j]] = [master[j], master[i]];
      return { ...l, master };
    });

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const res = await saveExcelLayout(layout);
    setSaving(false);
    if (!res.success) return setMsg({ ok: false, text: res.error });
    setLayout(res.layout);
    setMsg({ ok: true, text: "Excel layout saved and logged. The next Excel download uses it.", list: res.changes });
    onSaved?.();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
      <div>
        <div className="text-sm font-black text-[#002642]">Client Excel layout</div>
        <div className="text-[11px] text-slate-500">
          Choose which sheets the client Excel has and their tab names, and the columns of the big Master sheet (show / hide, rename, move). Lab values,
          test status and added desks still follow each client&apos;s package.
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-600">Sheets</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {layout.sheets.map((sh, i) => (
            <div key={sh.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={sh.on}
                onChange={(e) => setLayout((l) => ({ ...l, sheets: l.sheets.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)) }))}
                className="w-4 h-4"
              />
              <input value={sh.name} maxLength={31} onChange={(e) => setLayout((l) => ({ ...l, sheets: l.sheets.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }))} className={inputCls} />
            </div>
          ))}
        </div>
        <div className="text-[11px] text-slate-500">The Fitness sheet is always left out for clients who hide the fitness judgement.</div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-600">Master sheet columns (top = left)</div>
        <div className="border border-slate-100 rounded-xl divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
          {layout.master.map((col, i) => {
            const group = col.id.startsWith("@");
            return (
              <div key={col.id} className={`flex items-center gap-2 p-2 ${col.on ? "" : "opacity-50"}`}>
                <input type="checkbox" checked={col.on} disabled={col.id === "name"} onChange={(e) => setCol(i, { on: e.target.checked })} className="w-4 h-4 shrink-0" />
                <div className="flex-1 min-w-0">
                  {group ? (
                    <div className="text-xs font-semibold text-[#008C8C]">{col.label}</div>
                  ) : (
                    <input value={col.label} onChange={(e) => setCol(i, { label: e.target.value })} className={inputCls} />
                  )}
                  <div className="text-[10px] text-slate-400">{groupOf(col.id)}</div>
                </div>
                <button type="button" onClick={() => move(i, -1)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs" aria-label="Move up">↑</button>
                <button type="button" onClick={() => move(i, 1)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs" aria-label="Move down">↓</button>
              </div>
            );
          })}
        </div>
      </div>

      {msg && (
        <div className={`p-3 rounded-xl text-xs font-bold ${msg.ok ? "bg-emerald-50 border border-emerald-200 text-emerald-800" : "bg-rose-50 border border-rose-200 text-rose-800"}`}>
          {msg.text}
          {msg.list?.length ? <ul className="mt-1 list-disc pl-5 font-normal">{msg.list.map((x) => <li key={x}>{x}</li>)}</ul> : null}
        </div>
      )}
      <div className="flex flex-col sm:flex-row gap-2">
        <button type="button" disabled={saving} onClick={save} className="px-5 py-2.5 sm:py-2 bg-[#008C8C] text-white rounded-xl text-sm sm:text-xs font-bold disabled:opacity-50">
          {saving ? "Saving…" : "Save Excel layout"}
        </button>
        <button type="button" onClick={() => setLayout(DEFAULT_EXCEL_LAYOUT)} className="px-5 py-2.5 sm:py-2 border border-slate-300 rounded-xl text-sm sm:text-xs font-bold">
          Reset to standard layout (then Save)
        </button>
      </div>
    </div>
  );
}
