// Exit desk duty (owner 05-12-2026): Reception / Coordinator / Admin / Super Admin give the Exit desk to any staff
// member (nurse, phlebotomy, technician …). That person then sees an "Exit desk" button at the top and can check
// people out. Only the Exit desk is added or removed – their other desks stay. Every change is logged.
"use client";

import React, { useEffect, useState } from "react";
import { UserCheck, ChevronDown } from "lucide-react";
import { getExitDutyStaff, setExitDuty } from "@/actions/exit-actions";

type Staff = { id: string; name: string; role: string; onDuty: boolean };

export function ExitDutyPanel() {
  const [open, setOpen] = useState(false);
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => getExitDutyStaff().then((r) => (r.success ? setStaff(r.staff) : setMsg(r.error)));
  useEffect(() => { if (open && !staff) load(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async (s: Staff) => {
    setBusy(s.id); setMsg(null);
    const r = await setExitDuty({ userId: s.id, on: !s.onDuty });
    setBusy(null);
    if (!r.success) return setMsg(r.error);
    setStaff((list) => (list ?? []).map((x) => (x.id === s.id ? { ...x, onDuty: !s.onDuty } : x)));
  };

  const onDuty = (staff ?? []).filter((s) => s.onDuty);
  const shown = (staff ?? []).filter((s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="bg-white border border-slate-200 rounded-2xl">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 px-4 py-3 text-left">
        <UserCheck className="w-4 h-4 text-[#008C8C]" />
        <span className="font-bold text-sm text-[#002642] flex-1">Exit desk duty – who else can check people out</span>
        {staff && <span className="text-xs font-bold text-slate-500">{onDuty.length} on duty</span>}
        <ChevronDown className={`w-4 h-4 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 border-t border-slate-100 pt-3">
          <p className="text-xs text-slate-500">Tick a staff member to give them the Exit desk. They see an <b>Exit desk</b> button at the top of their screen. Untick to take it away. Every change is logged.</p>
          {msg && <div className="p-2.5 rounded-xl text-xs font-semibold border bg-amber-50 border-amber-300 text-amber-900">{msg}</div>}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff by name…" className="w-full sm:w-72 px-3 py-2 border border-slate-300 rounded-xl text-sm text-slate-900" />
          {!staff && <p className="text-xs text-slate-400">Loading…</p>}
          {staff && staff.length === 0 && <p className="text-xs text-slate-400">No staff accounts yet.</p>}
          <div className="grid sm:grid-cols-2 gap-2">
            {shown.map((s) => (
              <label key={s.id} className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border cursor-pointer ${s.onDuty ? "border-teal-300 bg-teal-50" : "border-slate-200 bg-white"}`}>
                <input type="checkbox" checked={s.onDuty} disabled={busy === s.id} onChange={() => toggle(s)} className="w-4 h-4 accent-[#008C8C]" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-slate-900 truncate">{s.name}</span>
                  <span className="block text-[11px] text-slate-500">{s.role.replace(/_/g, " ").toLowerCase()}</span>
                </span>
                {s.onDuty && <span className="text-[10px] font-black text-teal-700">ON DUTY</span>}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
