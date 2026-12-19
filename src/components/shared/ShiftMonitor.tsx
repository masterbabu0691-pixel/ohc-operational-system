// src/components/shared/ShiftMonitor.tsx
// SHIFT-WISE MONITORING (owner 03-12-2026): per duty shift – not attended / in progress (desks pending) /
// done / absconded. Used on the Coordinator screen, the client HR dashboard and the Shifts page.
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Clock3, Moon, Search, Sun, Users } from "lucide-react";
import { getShiftMonitor, setShiftMonitoring } from "@/actions/shift-actions";
import { NO_SHIFT, SHIFT_STATUS_LABEL, type ShiftStatus } from "@/lib/shifts";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { KeepLiveToggle, useKeepLive } from "@/components/shared/KeepLiveToggle";

type Data = Exclude<Awaited<ReturnType<typeof getShiftMonitor>>, { error: string }>;
const STATUS_STYLE: Record<ShiftStatus, string> = {
  NOT_ATTENDED: "bg-slate-100 text-slate-700",
  IN_PROGRESS: "bg-amber-100 text-amber-800",
  DONE: "bg-emerald-100 text-emerald-800",
  ABSCONDED: "bg-rose-100 text-rose-700",
  OTHER_SITE: "bg-sky-100 text-sky-800",
};
const shiftIcon = (name: string) => (/night|3rd|third/i.test(name) ? <Moon className="w-4 h-4" /> : /gen/i.test(name) ? <Clock3 className="w-4 h-4" /> : <Sun className="w-4 h-4" />);

export function ShiftMonitor({ campId, compact = false }: { campId: string; compact?: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [shift, setShift] = useState<string>("");
  const [status, setStatus] = useState<ShiftStatus | "">("IN_PROGRESS");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!campId) return;
    const r = await getShiftMonitor(campId);
    if ("error" in r) return setError(r.error ?? "Could not load the shift view.");
    setError("");
    setData(r);
  }, [campId]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);
  const [keepLive, setKeepLive] = useKeepLive();
  useLiveRefresh(load, { enabled: Boolean(campId), ms: 15000, keepLive });

  const list = useMemo(() => {
    if (!data) return [];
    const t = q.trim().toLowerCase();
    return data.people.filter(
      (p) =>
        (!shift || p.shift === shift) &&
        (!status || p.status === status) &&
        (!t || [p.fullName, p.empCode, p.uhid, p.department, p.agencyName].some((x) => String(x ?? "").toLowerCase().includes(t)))
    );
  }, [data, shift, status, q]);

  if (!campId) return null;
  if (error) return <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>;
  if (!data) return <div className="p-3 text-xs text-slate-400">Loading shift view…</div>;

  const toggle = async () => {
    setBusy(true);
    const r = await setShiftMonitoring({ campId, on: !data.shiftMonitoring });
    setBusy(false);
    if (!r.success) return alert(r.error);
    load();
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-black text-[#002642] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#008C8C]" /> Shift-wise monitoring
            <KeepLiveToggle on={keepLive} onChange={setKeepLive} />
          </div>
          <div className="text-[11px] text-slate-500">
            {data.shiftMonitoring ? "On for this client – reception picks each person's duty shift." : "Off for this client – reception does not ask for the shift (shifts from the client's file still show)."}
          </div>
        </div>
        {data.canChangeSetting && (
          <button onClick={toggle} disabled={busy} className={`px-3 py-2 rounded-xl text-xs font-bold border ${data.shiftMonitoring ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "border-slate-300 text-slate-600"}`}>
            {data.shiftMonitoring ? "✓ Shift monitoring ON – turn off" : "Turn shift monitoring ON for this client"}
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
        <button onClick={() => setShift("")} className={`p-2.5 rounded-xl border text-left ${!shift ? "border-[#002642] ring-1 ring-[#002642]" : "border-slate-200"}`}>
          <div className="text-[11px] font-bold text-slate-500">All shifts</div>
          <div className="text-lg font-black text-[#002642]">{data.totals.total}</div>
          <div className="text-[10px] text-slate-500">{data.totals.done} done · {data.totals.inProgress} pending · {data.totals.notAttended} not attended{data.totals.absconded ? ` · ${data.totals.absconded} absconded` : ""}</div>
        </button>
        {data.shifts.map((s) => (
          <button key={s.name} onClick={() => setShift(shift === s.name ? "" : s.name)} className={`p-2.5 rounded-xl border text-left ${shift === s.name ? "border-[#002642] ring-1 ring-[#002642]" : "border-slate-200"} ${s.name === NO_SHIFT ? "bg-slate-50" : ""}`}>
            <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1">{s.name !== NO_SHIFT && shiftIcon(s.name)} {s.name}</div>
            <div className="text-lg font-black text-[#002642]">{s.total}</div>
            <div className="text-[10px] text-slate-500">
              {s.done} done · <span className={s.inProgress ? "text-amber-700 font-bold" : ""}>{s.inProgress} pending</span> · {s.notAttended} not att.
              {s.absconded ? <span className="text-rose-700 font-bold"> · {s.absconded} absc.</span> : null}
            </div>
          </button>
        ))}
      </div>

      {!compact && Object.keys(data.deskShift).length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-slate-500">
                <th className="text-left py-1 pr-2">Desk – people still pending</th>
                {data.shifts.map((s) => (
                  <th key={s.name} className="text-right py-1 px-1.5 whitespace-nowrap">{s.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.deskShift).map(([desk, by]) => (
                <tr key={desk} className="border-t border-slate-100">
                  <td className="py-1 pr-2 font-semibold text-slate-700">{desk}</td>
                  {data.shifts.map((s) => (
                    <td key={s.name} className={`py-1 px-1.5 text-right ${by[s.name] ? "font-black text-amber-700" : "text-slate-300"}`}>{by[s.name] ?? 0}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex flex-wrap gap-1">
          {(["IN_PROGRESS", "NOT_ATTENDED", "ABSCONDED", "DONE", "OTHER_SITE", ""] as const).map((k) => (
            <button key={k || "all"} onClick={() => setStatus(k)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border ${status === k ? "bg-[#002642] text-white border-[#002642]" : "border-slate-200 text-slate-600"}`}>
              {k ? SHIFT_STATUS_LABEL[k].replace(/ \(.*\)/, "") : "Everyone"}
            </button>
          ))}
        </div>
        <label className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200">
          <Search className="w-3.5 h-3.5 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, code, department, contractor…" className="flex-1 text-xs outline-none" />
        </label>
      </div>

      <div className="text-[11px] text-slate-500">
        {list.length} {list.length === 1 ? "person" : "people"}
        {shift ? ` · ${shift}` : ""}
        {status ? ` · ${SHIFT_STATUS_LABEL[status]}` : ""}
      </div>
      <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
        {list.slice(0, 300).map((p) => (
          <div key={p.id} className="py-2 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-[#002642] break-words">{p.fullName}</div>
              <div className="text-[11px] text-slate-500 break-words">{[p.empCode, p.uhid?.startsWith("PRE-") ? null : p.uhid, p.department, p.agencyName].filter(Boolean).join(" · ")}</div>
              {p.pendingDesks.length > 0 && <div className="text-[11px] text-amber-800 font-semibold">{p.status === "ABSCONDED" ? "Missed: " : "Pending: "}{p.pendingDesks.join(", ")}</div>}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-50 border border-slate-200 text-slate-600">{p.shift}</span>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${STATUS_STYLE[p.status]}`}>{SHIFT_STATUS_LABEL[p.status].replace(/ \(.*\)/, "")}</span>
            </div>
          </div>
        ))}
        {list.length > 300 && <div className="py-2 text-[11px] text-slate-500">Showing 300 of {list.length} – choose a shift or search to narrow down.</div>}
        {list.length === 0 && <div className="py-3 text-xs text-slate-400">Nobody in this view.</div>}
      </div>
    </div>
  );
}
