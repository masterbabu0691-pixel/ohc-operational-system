// src/components/coordinator/LiveStationBoard.tsx
// Real-time station status for the Camp Coordinator: who is done, waiting, not yet arrived,
// or ESCAPED (left the camp with the station still pending). Refreshes every few seconds while visible (live desk lists, 02-12-2026).
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Activity, Download, RefreshCw } from "lucide-react";
import { getLiveStationBoard, type BoardPerson } from "@/actions/exit-actions";
import { useLiveRefresh } from "@/lib/use-live-refresh";
import { KeepLiveToggle, useKeepLive } from "@/components/shared/KeepLiveToggle";

type Board = NonNullable<Awaited<ReturnType<typeof getLiveStationBoard>>>;
type View = "escaped" | "inQueue" | "notArrived";

const label = (s: string) => s.replace(/_/g, " ");

export function LiveStationBoard({ campId }: { campId: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(false);
  const [department, setDepartment] = useState("");
  const [open, setOpen] = useState<{ station: string; view: View } | null>(null);

  const load = useCallback(async (o?: { silent?: boolean }) => {
    if (!campId) return;
    if (!o?.silent) setLoading(true);
    const b = await getLiveStationBoard(campId);
    setBoard(b);
    setLoading(false);
  }, [campId]);

  useEffect(() => {
    load();
  }, [load]);
  const [keepLive, setKeepLive] = useKeepLive();
  // owner 19-12-2026: "Keep live" for a wall screen → every 15 s, never paused (this browser only)
  useLiveRefresh(load, { enabled: Boolean(campId), keepLive, ms: keepLive ? 15000 : undefined });

  const departments = useMemo(() => {
    const set = new Set<string>();
    board?.stations.forEach((s) =>
      [...s.escaped, ...s.inQueue, ...s.notArrived].forEach((p) => p.department && set.add(p.department))
    );
    return Array.from(set).sort();
  }, [board]);

  const filter = (list: BoardPerson[]) => (department ? list.filter((p) => p.department === department) : list);

  const exportEscaped = () => {
    if (!board) return;
    const rows = board.escapedVisits
      .filter((v) => !department || v.department === department)
      .map((v, i) => ({
        "Sr No": i + 1,
        UHID: v.uhid,
        "Emp Code": v.empCode,
        "Employee Name": v.fullName,
        Department: v.department || "",
        Agency: v.agencyName || "",
        "Missed Stations": (v.missedStations || []).map(label).join(", "),
        "Exit Reason": v.exitReason || "",
        "Checked Out At": v.exitedAt ? new Date(v.exitedAt).toLocaleString() : "",
      }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Escaped");
    XLSX.writeFile(wb, `escaped-employees-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  if (!campId) return null;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#002642] uppercase tracking-wider flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#008C8C]" />
          Live station status
        </h2>
        <KeepLiveToggle on={keepLive} onChange={setKeepLive} />
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <button onClick={() => load()} className="px-2.5 py-1.5 border border-slate-300 rounded-lg inline-flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button
            onClick={exportEscaped}
            disabled={!board?.escapedVisits.length}
            className="px-2.5 py-1.5 bg-[#002642] text-white rounded-lg inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> Escaped list (Excel)
          </button>
        </div>
      </div>

      {!board ? (
        <p className="text-xs text-slate-500">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {[
              ["Pre-registered", board.summary.preRegistered, "text-slate-700"],
              ["Checked in", board.summary.checkedIn, "text-[#002642]"],
              ["Still inside", board.summary.inside, "text-[#008C8C]"],
              ["Checked out", board.summary.exited, "text-emerald-700"],
              ["ESCAPED", board.summary.escaped, "text-rose-700"],
            ].map(([k, v, c]) => (
              <div key={k as string} className="rounded-xl border border-slate-200 p-3">
                <div className="text-[11px] text-slate-500 font-semibold">{k}</div>
                <div className={`text-2xl font-black ${c}`}>{v}</div>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead className="text-[10px] sm:text-[11px] uppercase text-slate-500 border-b leading-tight">
                <tr>
                  <th className="py-2 pr-2">Station</th>
                  <th className="py-2 px-1 sm:px-2 text-right">Done</th>
                  <th className="py-2 px-1 sm:px-2 text-right">In queue</th>
                  <th className="py-2 px-1 sm:px-2 text-right">Not arrived</th>
                  <th className="py-2 px-1 sm:px-2 text-right">Escaped</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {board.stations.map((s) => {
                  const cell = (view: View, n: number, cls: string) => (
                    <button
                      disabled={n === 0}
                      onClick={() => setOpen(open?.station === s.station && open.view === view ? null : { station: s.station, view })}
                      className={`min-w-8 sm:min-w-10 px-1 sm:px-2 py-1 rounded-lg font-bold ${n ? cls : "text-slate-300"}`}
                    >
                      {n}
                    </button>
                  );
                  return (
                    <React.Fragment key={s.station}>
                      <tr>
                        <td className="py-2 pr-2 font-semibold text-[#002642]">
                          {s.name || label(s.station)}
                          {s.postCamp && <span className="ml-1.5 text-[10px] font-bold text-slate-400">POST-CAMP</span>}
                        </td>
                        <td className="py-2 px-1 sm:px-2 text-right font-bold text-emerald-700">
                          {s.done}/{s.total}
                        </td>
                        <td className="py-2 px-1 sm:px-2 text-right">
                          {cell("inQueue", filter(s.inQueue).length, "bg-sky-50 text-sky-800")}
                        </td>
                        <td className="py-2 px-1 sm:px-2 text-right">
                          {cell("notArrived", filter(s.notArrived).length, "bg-amber-50 text-amber-800")}
                        </td>
                        <td className="py-2 px-1 sm:px-2 text-right">
                          {cell("escaped", filter(s.escaped).length, "bg-rose-100 text-rose-800")}
                        </td>
                      </tr>
                      {open?.station === s.station && (
                        <tr>
                          <td colSpan={5} className="bg-slate-50 px-3 py-2">
                            <div className="text-[11px] font-bold uppercase text-slate-500 mb-1">
                              {s.name || label(s.station)}:{" "}
                              {open.view === "escaped" ? "escaped" : open.view === "inQueue" ? "in queue" : "not yet arrived"}
                            </div>
                            <ul className="grid sm:grid-cols-2 gap-1 text-xs">
                              {filter(s[open.view]).map((p) => (
                                <li key={p.id} className="flex justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1">
                                  <span className="font-semibold">{p.fullName}</span>
                                  <span className="font-mono text-slate-500">
                                    {p.uhid} · {p.department || "-"}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {board.stations.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-xs text-slate-500">
                      Nobody checked in yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">
            Updated {new Date(board.generatedAt).toLocaleTimeString()} · refreshes every 15 seconds
          </p>
        </>
      )}
    </section>
  );
}
