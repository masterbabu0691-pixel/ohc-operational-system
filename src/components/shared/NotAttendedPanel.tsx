// src/components/shared/NotAttendedPanel.tsx — agency / contractor-wise list of people who never checked in
// (owner 15-12-2026). Used on the HR dashboard (Agencies) and on the Coordinator screen (Super Admin / Coordinator).
"use client";

import { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, Search, UserX } from "lucide-react";
import { getNotAttended, type NotAttendedGroup } from "@/actions/not-attended-actions";

export function NotAttendedPanel({ campId, clientId, title = "Not attended – agency-wise" }: { campId?: string | null; clientId?: string | null; title?: string }) {
  const [groups, setGroups] = useState<NotAttendedGroup[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    setGroups(null); setError(""); setOpen(null);
    if (!campId && !clientId) { setGroups([]); return; }
    getNotAttended({ campId: campId || null, clientId: clientId || null }).then((r) => (r.ok ? setGroups(r.groups) : setError(r.error)));
  }, [campId, clientId]);

  const total = useMemo(() => (groups ?? []).reduce((a, g) => a + g.notAttended, 0), [groups]);
  const multiCamp = useMemo(() => new Set((groups ?? []).flatMap((g) => g.people.map((p) => p.camp))).size > 1, [groups]);

  const excel = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const all = (groups ?? []).flatMap((g) => g.people.map((p, i) => ({ "Sr": i + 1, "Agency / contractor": g.agency, "Emp code": p.empCode, Name: p.name, Department: p.department ?? "", Designation: p.designation ?? "", "Employee type": p.employeeType ?? "", Shift: p.shift ?? "", Camp: p.camp })));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((groups ?? []).map((g) => ({ "Agency / contractor": g.agency, "On list": g.total, "Not attended": g.notAttended }))), "Summary");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(all), "All not attended");
    for (const g of groups ?? []) {
      const name = (g.agency.replace(/[\\/*?:[\]]/g, " ").slice(0, 28) || "Agency") + (wb.SheetNames.includes(g.agency.slice(0, 28)) ? " 2" : "");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(g.people.map((p, i) => ({ "Sr": i + 1, "Emp code": p.empCode, Name: p.name, Department: p.department ?? "", Designation: p.designation ?? "", "Employee type": p.employeeType ?? "", Shift: p.shift ?? "", Camp: p.camp }))), name);
    }
    XLSX.writeFile(wb, `not_attended_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (!campId && !clientId) return null;
  return (
    <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-black text-[#002642] inline-flex items-center gap-2"><UserX className="w-4 h-4 text-rose-500" /> {title}{groups ? <span className="text-rose-600">({total})</span> : null}</h3>
        <div className="flex flex-wrap gap-2">
          <label className="relative"><Search className="w-3.5 h-3.5 absolute left-2 top-2 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code or name" className="pl-7 pr-2 py-1.5 rounded-xl border border-slate-200 w-36" /></label>
          {total > 0 && <button onClick={excel} className="px-3 py-1.5 rounded-xl border border-slate-200 font-bold text-[#002642] inline-flex items-center gap-1.5"><FileSpreadsheet className="w-4 h-4" /> Excel</button>}
        </div>
      </div>
      {error && <p className="text-rose-600">{error}</p>}
      {!groups && !error && <p className="text-slate-400">Loading…</p>}
      {groups && groups.length === 0 && <p className="text-slate-500">Everyone on the list has attended.</p>}
      <div className="space-y-2">
        {(groups ?? []).map((g) => {
          const s = q.trim().toLowerCase();
          const people = s ? g.people.filter((p) => p.empCode.toLowerCase().includes(s) || p.name.toLowerCase().includes(s)) : g.people;
          if (s && !people.length) return null;
          const shown = open === g.agencyId || Boolean(s);
          return (
            <div key={g.agencyId} className="rounded-xl border border-slate-200">
              <button onClick={() => setOpen(open === g.agencyId ? null : g.agencyId)} className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left">
                <span className="font-bold text-[#002642]">{g.agency}</span>
                <span><b className="text-rose-600">{g.notAttended}</b> <span className="text-slate-400">of {g.total} not attended</span> <span className="text-[#008C8C] font-bold ml-1">{shown ? "▲" : "▼"}</span></span>
              </button>
              {shown && (
                <div className="overflow-x-auto border-t border-slate-100">
                  <table className="w-full">
                    <thead><tr className="text-left text-slate-500"><th className="py-1.5 px-3">Emp code</th><th className="py-1.5 px-2">Name</th><th className="py-1.5 px-2">Department</th><th className="py-1.5 px-2">Type</th><th className="py-1.5 px-2">Shift</th>{multiCamp && <th className="py-1.5 px-2">Camp</th>}</tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {people.map((p) => (
                        <tr key={p.empCode + p.camp}><td className="py-1.5 px-3 font-mono">{p.empCode}</td><td className="py-1.5 px-2 font-semibold">{p.name}</td><td className="py-1.5 px-2">{p.department ?? "–"}</td><td className="py-1.5 px-2">{p.employeeType ?? "–"}</td><td className="py-1.5 px-2">{p.shift ?? "–"}</td>{multiCamp && <td className="py-1.5 px-2">{p.camp}</td>}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
