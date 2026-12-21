"use client";
// Coordinator / Admin / Super Admin: put staff on desks at any time (owner 30-11-2026; extended 03-12-2026:
// ANY staff – technicians, nurses, phlebotomy, lab, reception, desk staff – e.g. a nurse on the PFT desk).
// Doctor desks are never given this way. Every change is logged; the person sees the desk on their next refresh.
import React, { useEffect, useState } from "react";
import { assignTechnicianDesks, getTechnicianDesks } from "@/actions/admin-actions";
import { listDesks } from "@/actions/desk-actions";

const BUILT_IN = [
  { code: "SPIROMETRY_PFT", name: "PFT", page: "/diagnostics?station=SPIROMETRY_PFT" },
  { code: "AUDIOMETRY", name: "Audiometry", page: "/diagnostics?station=AUDIOMETRY" },
  { code: "ECG", name: "ECG", page: "/diagnostics?station=ECG" },
  { code: "CHEST_XRAY", name: "X-Ray", page: "/diagnostics?station=CHEST_XRAY" },
  { code: "VISION_SCREENING", name: "Vision", page: "/nurse" },
  { code: "VITALS_ANTHROPOMETRY", name: "Vitals", page: "/nurse" },
  { code: "NURSING_STATION", name: "Nursing", page: "/nurse" },
  { code: "PHLEBOTOMY", name: "Phlebotomy", page: "/phlebotomy" },
  { code: "PATHOLOGY_LAB", name: "Lab", page: "/lab" },
];
const DIAG = ["SPIROMETRY_PFT", "AUDIOMETRY", "ECG", "CHEST_XRAY"];
const ROLE_NAME: Record<string, string> = {
  DIAGNOSTIC_TECHNICIAN: "Technician", NURSE: "Nurse", PHLEBOTOMIST: "Phlebotomy", LAB_TECHNICIAN: "Lab", RECEPTIONIST: "Reception", DESK_STAFF: "Desk staff",
};
type Staff = { id: string; name: string; email: string; role: string; assignedStation: string | null; extraStations: string[]; isActive: boolean };

export function TechnicianDesksPanel({ defaultOpen = false }: { defaultOpen?: boolean } = {}) {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [desks, setDesks] = useState(BUILT_IN.map((d) => ({ code: d.code, name: d.name })));
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const load = async () => setStaff((await getTechnicianDesks()) as Staff[]);
  useEffect(() => {
    if (!open) return;
    load();
    listDesks().then((r) => setDesks([...BUILT_IN.map((d) => ({ code: d.code, name: d.name })), ...r.desks.filter((d) => d.active && d.timing === "DURING").map((d) => ({ code: d.code, name: d.name }))]));
  }, [open]);

  const save = async (t: Staff, main: string, extra: string[]) => {
    setMsg("");
    const r = await assignTechnicianDesks({ userId: t.id, assignedStation: main, extraStations: extra.filter((d) => d !== main) });
    setMsg(r.success ? `${t.name}: desks saved – they see them on their next refresh.` : `${t.name}: ${"error" in r ? r.error : "not saved"}`);
    load();
  };
  const name = (code: string) => desks.find((d) => d.code === code)?.name ?? code;
  const shown = staff.filter((t) => !q.trim() || `${t.name} ${t.email} ${ROLE_NAME[t.role] ?? t.role}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between text-left">
        <span className="text-sm font-black text-[#002642]">Staff desks</span>
        <span className="text-xs font-bold text-[#008C8C]">{open ? "Hide" : "Put staff on a desk"}</span>
      </button>
      {open && (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500">Give any staff member a desk at any time (e.g. a nurse on PFT). Doctor desks are for doctors only. Every change is recorded.</p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find staff…" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs" />
          {msg && <div className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2">{msg}</div>}
          {shown.length === 0 && <p className="text-xs text-slate-500">No staff found.</p>}
          {shown.map((t) => {
            const isTech = t.role === "DIAGNOSTIC_TECHNICIAN";
            const main = t.assignedStation || "";
            const extra = t.extraStations || [];
            return (
              <div key={t.id} className={`border border-slate-200 rounded-xl p-3 space-y-2 ${t.isActive ? "" : "opacity-50"}`}>
                <div className="text-xs font-bold text-slate-900">
                  {t.name} <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] text-slate-600">{ROLE_NAME[t.role] ?? t.role}</span> <span className="font-normal text-slate-500">{t.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {isTech ? (
                    <>
                      <span className="text-slate-600 font-semibold">Main desk</span>
                      <select value={main} onChange={(e) => save(t, e.target.value, extra)} className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-slate-900">
                        {!main && <option value="">— not set (sees all diagnostic desks) —</option>}
                        {desks.filter((d) => DIAG.includes(d.code)).map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                      </select>
                      <span className="text-slate-600 font-semibold ml-2">Also</span>
                    </>
                  ) : (
                    <span className="text-slate-600 font-semibold">{main ? `Own desk: ${name(main)} · ` : "Own work · "}also works</span>
                  )}
                  {desks.filter((d) => d.code !== main).map((d) => (
                    <label key={d.code} className="flex items-center gap-1 text-slate-800">
                      <input
                        type="checkbox"
                        disabled={isTech && !main}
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
