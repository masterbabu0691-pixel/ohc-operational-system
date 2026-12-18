"use client";
// Report status per employee (owner 08-12-2026): every employee × the tests the client recommended → ✓ / ✗.
import React, { useEffect, useMemo, useState } from "react";
import { FileSpreadsheet, Loader2, RefreshCw } from "lucide-react";
import { getReportCoverage, type CoverageStatus } from "@/actions/report-coverage-actions";

type Row = Awaited<ReturnType<typeof getReportCoverage>>["rows"][number];
const TXT: Record<CoverageStatus, string> = { done: "✓", missing: "✗ not on report", report_missing: "✗ report missing", not_done: "✗ not received", na: "n/a", not_processed: "not processed" };
const TONE: Record<CoverageStatus, string> = {
  done: "bg-emerald-50 text-emerald-800 border-emerald-200",
  missing: "bg-rose-50 text-rose-800 border-rose-200",
  report_missing: "bg-amber-50 text-amber-800 border-amber-200",
  not_done: "bg-slate-50 text-slate-600 border-slate-200",
  na: "bg-slate-50 text-slate-400 border-slate-200",
  not_processed: "bg-slate-50 text-slate-500 border-slate-300",
};

export function ReportCoverage({ campId, refreshKey, title, defaultOpen = true }: { campId: string; refreshKey: number; title?: string; defaultOpen?: boolean }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(defaultOpen);
  const [test, setTest] = useState(""); // click a test box → only people who still miss that test (e.g. Zinc)
  const load = async () => {
    if (!campId) return;
    setLoading(true);
    const r = await getReportCoverage(campId);
    setRows(r.rows ?? []);
    setLoading(false);
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId, refreshKey]);

  const checkedIn = rows.filter((r) => r.checkedIn);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return checkedIn.filter((r) => (!test || r.items.some((i) => i.label === test && i.status !== "done" && i.status !== "na" && i.status !== "not_processed")) && (!onlyMissing || r.items.some((i) => i.status !== "done" && i.status !== "na" && i.status !== "not_processed")) && (!s || `${r.code} ${r.name} ${r.agency}`.toLowerCase().includes(s)));
  }, [checkedIn, onlyMissing, q, test]);
  // per test: how many need it / have it
  const totals = useMemo(() => {
    const t = new Map<string, { need: number; done: number }>();
    for (const r of checkedIn) for (const i of r.items) if (i.status !== "na" && i.status !== "not_processed") { const x = t.get(i.label) ?? { need: 0, done: 0 }; x.need++; if (i.status === "done") x.done++; t.set(i.label, x); }
    return Array.from(t.entries());
  }, [checkedIn]);

  const excel = async () => {
    const XLSX = await import("xlsx");
    const labels = totals.map(([l]) => l);
    const ws = XLSX.utils.json_to_sheet(checkedIn.map((r) => ({ "Emp code": r.code, Name: r.name, Agency: r.agency, ...Object.fromEntries(labels.map((l) => { const i = r.items.find((x) => x.label === l); return [l, i ? (i.status === "done" ? "Received" : i.status === "na" ? "n/a" : TXT[i.status].replace("✗ ", "")) : "–"]; })) })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Report status");
    XLSX.writeFile(wb, `report_status_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setOpen((o) => !o)} className="font-black text-[#002642] text-sm">
          {open ? "▾" : "▸"} {title ? `${title} – ` : ""}Report status per employee (tests recommended by the client)
        </button>
        {loading && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
        <span className="flex-1" />
        <button onClick={load} className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center gap-1"><RefreshCw className="w-3 h-3" /> Refresh</button>
        <button onClick={excel} className="px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-3 h-3" /> Excel</button>
      </div>
      {open && (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            {totals.map(([l, t]) => (
              <button key={l} onClick={() => setTest((x) => (x === l ? "" : l))} title="Show only people who still miss this test" className={`px-2 py-1 rounded-lg border font-bold ${test === l ? "ring-2 ring-[#002642]" : ""} ${t.done === t.need ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
                {l}: {t.done}/{t.need}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 items-center text-xs">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code / name / agency" className="px-2 py-1.5 border border-slate-300 rounded-lg" />
            <label className="inline-flex items-center gap-1 font-semibold"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Only people with something missing</label>
            <span className="text-slate-500">{shown.length} of {checkedIn.length} checked-in employees</span>
            {test && <button onClick={() => setTest("")} className="font-bold text-rose-700 underline">Missing {test} only · show all</button>}
          </div>
          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100 text-xs">
            {shown.slice(0, 500).map((r) => (
              <div key={r.employeeId} className="py-2 flex flex-col sm:flex-row gap-2">
                <div className="sm:w-64 shrink-0">
                  <div className="font-bold text-[#002642]">{r.code} – {r.name}</div>
                  <div className="text-slate-400">{r.agency}</div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {r.items.map((i) => (
                    <span key={i.label} className={`px-1.5 py-0.5 rounded-md border ${TONE[i.status]}`}>{i.label} {TXT[i.status]}</span>
                  ))}
                </div>
              </div>
            ))}
            {!loading && shown.length === 0 && <p className="py-4 text-center text-slate-400">{checkedIn.length ? "Every recommended report is received." : "Nobody checked in yet."}</p>}
          </div>
        </>
      )}
    </div>
  );
}
