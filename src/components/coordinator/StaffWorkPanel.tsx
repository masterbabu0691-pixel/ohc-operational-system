"use client";
// Staff work report (owner 09-12-2026): who did how many people at which desk – per camp, one day or all days.
import React, { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, RefreshCw, Users } from "lucide-react";
import { getStaffWork } from "@/actions/staff-work-actions";

type Row = Awaited<ReturnType<typeof getStaffWork>>["rows"][number];
const t = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function StaffWorkPanel({ campId }: { campId: string }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [days, setDays] = useState<string[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [err, setErr] = useState("");
  const load = async () => {
    if (!campId) return;
    const r = await getStaffWork(campId, day || null);
    if (!r.success) return setErr(r.error);
    setErr("");
    setDays(r.days);
    setRows(r.rows);
  };
  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId, day, open]);

  const perStaff = useMemo(() => {
    const m = new Map<string, number>();
    rows.forEach((r) => m.set(r.name, (m.get(r.name) ?? 0) + r.count));
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const excel = async () => {
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r) => ({ Staff: r.name, Desk: r.desk, "People done": r.count, First: t(r.first), Last: t(r.last), "Per hour": r.perHour }))), "By desk");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(perStaff.map(([n, c]) => ({ Staff: n, "People done (all desks)": c }))), "By staff");
    XLSX.writeFile(wb, `staff_work_${day || "all_days"}.xlsx`);
  };

  if (!campId) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
        <span className="font-black text-[#002642] text-sm flex items-center gap-2">
          <Users className="w-4 h-4" /> Staff work report (who did how much)
        </span>
        <span className="text-xs text-slate-500">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select value={day} onChange={(e) => setDay(e.target.value)} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
              <option value="">All days</option>
              {days.map((d) => (
                <option key={d} value={d}>{new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</option>
              ))}
            </select>
            <button onClick={load} className="px-2 py-1.5 rounded-lg border border-slate-300 font-bold inline-flex items-center gap-1"><RefreshCw className="w-3 h-3" /> Refresh</button>
            <button onClick={excel} disabled={!rows.length} className="px-2 py-1.5 rounded-lg border border-slate-300 font-bold inline-flex items-center gap-1 disabled:opacity-40"><FileSpreadsheet className="w-3 h-3" /> Excel</button>
          </div>
          {err && <div className="text-xs text-rose-700">{err}</div>}
          {perStaff.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              {perStaff.map(([n, c]) => (
                <span key={n} className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 font-bold">{n}: {c}</span>
              ))}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th className="py-1.5 pr-2">Staff</th><th className="pr-2">Desk</th><th className="pr-2 text-right">People done</th><th className="pr-2">First</th><th className="pr-2">Last</th><th className="text-right">Per hour</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.name}|${r.desk}`} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2 font-semibold">{r.name}</td><td className="pr-2">{r.desk}</td><td className="pr-2 text-right font-black">{r.count}</td><td className="pr-2">{t(r.first)}</td><td className="pr-2">{t(r.last)}</td><td className="text-right">{r.perHour}</td>
                  </tr>
                ))}
                {!rows.length && !err && (
                  <tr><td colSpan={6} className="py-4 text-center text-slate-400">No finished work yet{day ? " on this day" : ""}.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] text-slate-500">Counted when a desk entry is saved as done (and check-ins at reception). Work done on the camp laptop shows after it is sent.</div>
        </>
      )}
    </div>
  );
}
