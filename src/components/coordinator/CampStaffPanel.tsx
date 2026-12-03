"use client";
// 0028 CAMP STAFF (owner 03-12-2026): who works this camp. Camp-day staff see only camps they are assigned to.
// "End duty" signs them out at once; "Allow again" re-opens (or, after camp completion, until end of today).
import React, { useCallback, useEffect, useState } from "react";
import { UserCheck } from "lucide-react";
import { allowStaffAgain, assignStaffToCamp, endStaffDuty, getCampStaff, removeStaffFromCamp, setCampStaffAccess } from "@/actions/camp-staff-actions";

type Data = Exclude<Awaited<ReturnType<typeof getCampStaff>>, { error: string }>;
const ROLE: Record<string, string> = { RECEPTIONIST: "Reception", NURSE: "Nurse", PHLEBOTOMIST: "Phlebotomy", DIAGNOSTIC_TECHNICIAN: "Technician", FIELD_DOCTOR: "Field doctor", DOCTOR_EXAMINER: "Doctor", DESK_STAFF: "Desk staff" };

export function CampStaffPanel({ campId }: { campId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await getCampStaff(campId);
    if ("error" in r) return setErr(r.error ?? "");
    setErr("");
    setD(r);
  }, [campId]);
  useEffect(() => {
    if (open) load();
  }, [open, load]);
  const run = async (p: Promise<{ success: boolean; error?: string }>, ok: string) => {
    const r = await p;
    setMsg(r.success ? ok : r.error ?? "Not saved");
    setSel([]);
    setPick([]);
    load();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between text-left">
        <span className="text-sm font-black text-[#002642] inline-flex items-center gap-2"><UserCheck className="w-4 h-4 text-[#008C8C]" /> Camp staff & duty</span>
        <span className="text-xs font-bold text-[#008C8C]">{open ? "Hide" : "Assign / end duty"}</span>
      </button>
      {open && err && <div className="text-xs text-rose-700">{err}</div>}
      {open && d && (
        <div className="space-y-3 text-xs">
          <div className={`p-2.5 rounded-xl border ${d.on ? "bg-emerald-50 border-emerald-200" : "bg-slate-50 border-slate-200"}`}>
            <b>Camp-based staff access is {d.on ? "ON" : "OFF"}.</b>{" "}
            {d.on
              ? "Reception, nurse, phlebotomy, technicians, field doctor and desk staff see only their assigned camps; ended duty or a completed camp blocks sign-in until allowed."
              : "Everyone sees every camp (as before). Assign staff to camps first, then the Super Admin switches it on."}
            {d.isSuper && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {!d.on && d.unassigned ? <span className="text-amber-800 font-bold">{d.unassigned} camp staff have no running camp yet – they will not be able to sign in.</span> : null}
                <button onClick={() => { if (d.on || confirm("Switch ON camp-based staff access for all camps?")) run(setCampStaffAccess(!d.on), d.on ? "Switched off." : "Switched on."); }} className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white font-bold">
                  {d.on ? "Switch off" : "Switch on (Super Admin)"}
                </button>
              </div>
            )}
          </div>
          {msg && <div className="p-2 rounded-lg bg-slate-50 border border-slate-200 font-semibold">{msg}</div>}
          {d.campCompleted && <div className="text-amber-800 font-bold">This camp is completed – its staff cannot sign in unless they have another running camp or you allow them (until the end of today).</div>}

          <div className="font-bold text-slate-700">Working this camp ({d.assigned.length})</div>
          {d.assigned.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button disabled={!sel.length} onClick={() => confirm(`End duty for ${sel.length} people? They are signed out now.`) && run(endStaffDuty({ campId, userIds: sel }), `Duty ended for ${sel.length}.`)} className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold disabled:opacity-40">End duty for selected ({sel.length})</button>
              <button onClick={() => setSel(d.assigned.filter((a) => !a.dutyEndedAt).map((a) => a.userId))} className="px-2.5 py-1 rounded-lg border border-slate-300 font-bold">Select everyone on duty</button>
            </div>
          )}
          <div className="divide-y divide-slate-100">
            {d.assigned.map((a) => (
              <div key={a.id} className="py-1.5 flex flex-wrap items-center gap-2">
                <input type="checkbox" disabled={Boolean(a.dutyEndedAt)} checked={sel.includes(a.userId)} onChange={(e) => setSel(e.target.checked ? [...sel, a.userId] : sel.filter((x) => x !== a.userId))} />
                <span className="font-bold text-[#002642]">{a.name}</span>
                <span className="px-1.5 rounded bg-slate-100 text-[10px]">{ROLE[a.role] ?? a.role}</span>
                {a.dutyEndedAt ? (
                  <span className="px-1.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">Duty ended {new Date(a.dutyEndedAt).toLocaleString("en-IN")}{a.dutyEndedByName ? ` by ${a.dutyEndedByName}` : ""}</span>
                ) : (
                  <span className="px-1.5 rounded bg-emerald-100 text-emerald-700 text-[10px] font-bold">On duty</span>
                )}
                {a.accessUntil && new Date(a.accessUntil) > new Date() && <span className="text-[10px] text-sky-700">allowed until {new Date(a.accessUntil).toLocaleString("en-IN")}</span>}
                <div className="flex-1" />
                {(a.dutyEndedAt || d.campCompleted) && <button onClick={() => run(allowStaffAgain({ campId, userId: a.userId }), `${a.name} allowed again.`)} className="px-2 py-0.5 rounded border border-emerald-300 text-emerald-700 font-bold">Allow again</button>}
                <button onClick={() => confirm(`Remove ${a.name} from this camp?`) && run(removeStaffFromCamp({ campId, userId: a.userId }), `${a.name} removed.`)} className="px-2 py-0.5 rounded border border-slate-300 text-slate-600">Remove</button>
              </div>
            ))}
          </div>

          <div className="font-bold text-slate-700 pt-1">Add staff to this camp</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find staff…" className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
            {d.available.filter((u) => !q.trim() || `${u.name} ${u.email} ${ROLE[u.role]}`.toLowerCase().includes(q.trim().toLowerCase())).map((u) => (
              <label key={u.id} className="py-1 flex items-center gap-2">
                <input type="checkbox" checked={pick.includes(u.id)} onChange={(e) => setPick(e.target.checked ? [...pick, u.id] : pick.filter((x) => x !== u.id))} />
                <span className="font-semibold">{u.name}</span>
                <span className="px-1.5 rounded bg-slate-100 text-[10px]">{ROLE[u.role] ?? u.role}</span>
                <span className="text-slate-400">{u.email}</span>
              </label>
            ))}
          </div>
          <button disabled={!pick.length} onClick={() => run(assignStaffToCamp({ campId, userIds: pick }), `${pick.length} added to this camp.`)} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-40">Add {pick.length || ""} to this camp</button>
        </div>
      )}
    </div>
  );
}
