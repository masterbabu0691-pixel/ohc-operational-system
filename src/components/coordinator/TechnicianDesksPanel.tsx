"use client";
// Coordinator (emergency) / Admin / Super Admin: move a diagnostic technician to another desk, or give
// them a second desk (owner decision 30-11-2026). Every change is logged. The technician sees the new
// desk(s) on their next screen refresh.
import React, { useEffect, useState } from "react";
import { assignTechnicianDesks, getTechnicianDesks } from "@/actions/admin-actions";

const DESKS = [
  { code: "SPIROMETRY_PFT", name: "PFT" },
  { code: "AUDIOMETRY", name: "Audiometry" },
  { code: "ECG", name: "ECG" },
  { code: "CHEST_XRAY", name: "X-Ray" },
];
type Tech = { id: string; name: string; email: string; assignedStation: string | null; extraStations: string[]; isActive: boolean };

export function TechnicianDesksPanel() {
  const [techs, setTechs] = useState<Tech[]>([]);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const load = async () => setTechs((await getTechnicianDesks()) as Tech[]);
  useEffect(() => {
    if (open) load();
  }, [open]);

  const save = async (t: Tech, main: string, extra: string[]) => {
    setMsg("");
    const r = await assignTechnicianDesks({ userId: t.id, assignedStation: main, extraStations: extra.filter((d) => d !== main) });
    setMsg(r.success ? `${t.name}: desks saved.` : `${t.name}: ${"error" in r ? r.error : "not saved"}`);
    load();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between text-left">
        <span className="text-sm font-black text-[#002642]">Technician desks</span>
        <span className="text-xs font-bold text-[#008C8C]">{open ? "Hide" : "Change (emergency)"}</span>
      </button>
      {open && (
        <div className="space-y-2">
          {msg && <div className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2">{msg}</div>}
          {techs.length === 0 && <p className="text-xs text-slate-500">No diagnostic technicians.</p>}
          {techs.map((t) => {
            const main = t.assignedStation || "";
            const extra = t.extraStations || [];
            return (
              <div key={t.id} className={`border border-slate-200 rounded-xl p-3 space-y-2 ${t.isActive ? "" : "opacity-50"}`}>
                <div className="text-xs font-bold text-slate-900">
                  {t.name} <span className="font-normal text-slate-500">{t.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="text-slate-600 font-semibold">Main desk</span>
                  <select
                    value={main}
                    onChange={(e) => save(t, e.target.value, extra)}
                    className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-slate-900"
                  >
                    {!main && <option value="">— not set (sees all) —</option>}
                    {DESKS.map((d) => (
                      <option key={d.code} value={d.code}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <span className="text-slate-600 font-semibold ml-2">Also</span>
                  {DESKS.filter((d) => d.code !== main).map((d) => (
                    <label key={d.code} className="flex items-center gap-1 text-slate-800">
                      <input
                        type="checkbox"
                        disabled={!main}
                        checked={extra.includes(d.code)}
                        onChange={(e) => save(t, main, e.target.checked ? [...extra, d.code] : extra.filter((x) => x !== d.code))}
                      />
                      {d.name}
                    </label>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
