// src/components/reports/CollectionReport.tsx — Reports v1: date-wise sample collection (owner 16-12-2026).
"use client";

import { useEffect, useMemo, useState } from "react";
import { Droplets, FileSpreadsheet, Printer, RefreshCw } from "lucide-react";
import { getCollectionReport, getReportCamps, type CollectionView } from "@/actions/report-actions";

const card = "bg-white rounded-2xl p-4 shadow-sm border border-slate-200";
const dShort = (d: string) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "–");

export function CollectionReport({ fixedCampId }: { fixedCampId?: string }) {
  const [camps, setCamps] = useState<{ id: string; name: string; client: string; startDate: string }[]>([]);
  const [campId, setCampId] = useState(fixedCampId ?? "");
  const [v, setV] = useState<CollectionView | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { getReportCamps().then((l) => { setCamps(l); if (!fixedCampId && l[0]) setCampId((x) => x || l[0].id); }); }, [fixedCampId]);
  const load = async (id: string) => {
    if (!id) return;
    setBusy(true); setErr("");
    const r = await getCollectionReport(id);
    setBusy(false);
    if (!r.ok) { setErr(r.error); setV(null); return; }
    setV(r.data);
  };
  useEffect(() => { setV(null); load(campId); }, [campId]);

  const specials = useMemo(() => Object.keys(v?.totals.special ?? {}), [v]);
  const extras = useMemo(() => [...new Set((v?.days ?? []).flatMap((d) => Object.keys(d.extra)))], [v]);
  const dayKeys = useMemo(() => (v?.days ?? []).map((d) => d.day), [v]);

  const excel = async () => {
    if (!v) return;
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    const add = (n: string, rows: Record<string, unknown>[]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Info: "Nothing" }]), n.slice(0, 31));
    add("Day-wise", [...v.days.map((d) => ({ Date: d.day, "Checked in": d.checkedIn, Blood: d.blood, Urine: d.urine, ...Object.fromEntries(specials.map((s) => [s, d.special[s] ?? 0])), ...Object.fromEntries(extras.map((s) => [s, d.extra[s] ?? 0])), Kits: d.kits, "Handover batches": d.batches, "People handed over": d.handedOverPeople })),
      { Date: "TOTAL", "Checked in": v.totals.checkedIn, Blood: v.totals.bloodCollected, Urine: v.totals.urineCollected, ...Object.fromEntries(specials.map((s) => [s, v.totals.special[s].collected])), ...Object.fromEntries(extras.map((s) => [s, v.totals.extra[s] ?? 0])), Kits: v.totals.kits }]);
    add("Agency-wise blood", v.byAgency.map((a) => ({ Agency: a.agency, ...Object.fromEntries(dayKeys.map((d) => [d, a.perDay[d] ?? 0])), Collected: a.total, Needed: a.needed, Pending: Math.max(0, a.needed - a.total) })));
    if (v.byPhlebo) add("Phlebotomist-wise", v.byPhlebo.map((p) => ({ Phlebotomist: p.name, ...Object.fromEntries(dayKeys.map((d) => [d, p.perDay[d] ?? 0])), Total: p.total })));
    add("Handover batches", v.batches.map((b) => ({ Batch: b.batch, "Date / time": b.time, People: b.count, ...(v.staffView ? { Phlebotomist: b.phlebo ?? "", Rider: b.rider ?? "" } : {}) })));
    add("Not handed over", v.notHandedOver.map((x, i) => ({ Sr: i + 1, "Emp code": x.empCode, Name: x.name, Agency: x.agency, Kit: x.kit ?? "", Collected: x.collected ?? "" })));
    add("Blood not collected", v.notCollected.map((x, i) => ({ Sr: i + 1, "Emp code": x.empCode, Name: x.name, Agency: x.agency, "Checked in": x.checkedIn ?? "" })));
    XLSX.writeFile(wb, `Collection_${v.camp.name.replace(/[^A-Za-z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[#008C8C] font-bold inline-flex items-center gap-1.5"><Droplets className="w-4 h-4" /> Reports</div>
          <h2 className="text-lg sm:text-xl font-black text-[#002642]">Date-wise sample collection</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {!fixedCampId && (
            <select value={campId} onChange={(e) => setCampId(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 font-bold bg-white max-w-[22rem]">
              {camps.map((c) => <option key={c.id} value={c.id}>{c.name} – {c.client}</option>)}
            </select>
          )}
          <button onClick={() => load(campId)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><RefreshCw className={`w-4 h-4 ${busy ? "animate-spin" : ""}`} /> Refresh</button>
          {v && <button onClick={excel} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-4 h-4" /> Excel</button>}
          {v && <a href={`/print/collection?camp=${encodeURIComponent(v.camp.id)}`} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-xl bg-[#002642] text-white font-bold inline-flex items-center gap-1"><Printer className="w-4 h-4" /> PDF / Print</a>}
        </div>
      </div>
      {err && <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700">{err}</div>}
      {!v && !err && <div className="p-6 text-center text-slate-400">Loading…</div>}
      {v && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {([
              ["Checked in", v.totals.checkedIn, "text-[#002642]"],
              ["Blood collected", `${v.totals.bloodCollected} / ${v.totals.bloodNeeded}`, "text-emerald-700"],
              ["Blood not collected", v.totals.bloodPending, v.totals.bloodPending ? "text-rose-600" : "text-slate-500"],
              ["Urine collected", `${v.totals.urineCollected} / ${v.totals.urineNeeded}`, "text-emerald-700"],
              ...Object.entries(v.totals.special).map(([n, s]) => [n, `${s.collected} / ${s.needed}`, "text-violet-700"] as [string, string, string]),
              ["Not handed over yet", v.notHandedOver.length, v.notHandedOver.length ? "text-amber-700" : "text-slate-500"],
            ] as [string, string | number, string][]).map(([l, n, tone]) => (
              <div key={l} className={`${card} !p-3`}><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{l}</div><div className={`text-xl font-black ${tone}`}>{n}</div></div>
            ))}
          </div>

          <div className={card}>
            <h3 className="font-black text-[#002642] mb-2">Day-wise</h3>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr className="text-left text-slate-500 border-b"><th className="py-1.5 pr-2">Date</th><th className="py-1.5 px-2 text-right">Checked in</th><th className="py-1.5 px-2 text-right">Blood</th><th className="py-1.5 px-2 text-right">Urine</th>{specials.map((s) => <th key={s} className="py-1.5 px-2 text-right">{s}</th>)}{extras.map((s) => <th key={s} className="py-1.5 px-2 text-right">{s}</th>)}<th className="py-1.5 px-2 text-right">Kits</th><th className="py-1.5 px-2 text-right">Handover batches</th><th className="py-1.5 pl-2 text-right">People handed over</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {v.days.map((d) => (
                    <tr key={d.day}><td className="py-1.5 pr-2 font-semibold">{dShort(d.day)}</td><td className="py-1.5 px-2 text-right">{d.checkedIn}</td><td className="py-1.5 px-2 text-right font-bold text-emerald-700">{d.blood}</td><td className="py-1.5 px-2 text-right">{d.urine}</td>{specials.map((s) => <td key={s} className="py-1.5 px-2 text-right">{d.special[s] ?? 0}</td>)}{extras.map((s) => <td key={s} className="py-1.5 px-2 text-right">{d.extra[s] ?? 0}</td>)}<td className="py-1.5 px-2 text-right">{d.kits}</td><td className="py-1.5 px-2 text-right">{d.batches}</td><td className="py-1.5 pl-2 text-right">{d.handedOverPeople}</td></tr>
                  ))}
                  <tr className="font-black text-[#002642] bg-slate-50"><td className="py-1.5 pr-2">Total</td><td className="py-1.5 px-2 text-right">{v.totals.checkedIn}</td><td className="py-1.5 px-2 text-right">{v.totals.bloodCollected}</td><td className="py-1.5 px-2 text-right">{v.totals.urineCollected}</td>{specials.map((s) => <td key={s} className="py-1.5 px-2 text-right">{v.totals.special[s].collected}</td>)}{extras.map((s) => <td key={s} className="py-1.5 px-2 text-right">{v.totals.extra[s] ?? 0}</td>)}<td className="py-1.5 px-2 text-right">{v.totals.kits}</td><td className="py-1.5 px-2 text-right">{v.batches.length}</td><td className="py-1.5 pl-2 text-right">{v.batches.reduce((t, b) => t + b.count, 0)}</td></tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            <div className={card}>
              <h3 className="font-black text-[#002642] mb-2">Agency-wise blood collection</h3>
              <div className="overflow-x-auto"><table className="w-full">
                <thead><tr className="text-left text-slate-500 border-b"><th className="py-1.5 pr-2">Agency</th>{dayKeys.map((d) => <th key={d} className="py-1.5 px-2 text-right">{dShort(d)}</th>)}<th className="py-1.5 px-2 text-right">Collected</th><th className="py-1.5 pl-2 text-right">Pending</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{v.byAgency.map((a) => (
                  <tr key={a.agency}><td className="py-1.5 pr-2 font-semibold">{a.agency}</td>{dayKeys.map((d) => <td key={d} className="py-1.5 px-2 text-right">{a.perDay[d] ?? "–"}</td>)}<td className="py-1.5 px-2 text-right font-bold">{a.total}</td><td className={`py-1.5 pl-2 text-right ${a.needed - a.total > 0 ? "text-rose-600 font-bold" : ""}`}>{Math.max(0, a.needed - a.total) || "–"}</td></tr>
                ))}</tbody>
              </table></div>
            </div>
            {v.byPhlebo ? (
              <div className={card}>
                <h3 className="font-black text-[#002642] mb-2">Phlebotomist-wise <span className="text-[10px] font-bold text-slate-400">(staff only – not shown to HR)</span></h3>
                <div className="overflow-x-auto"><table className="w-full">
                  <thead><tr className="text-left text-slate-500 border-b"><th className="py-1.5 pr-2">Phlebotomist</th>{dayKeys.map((d) => <th key={d} className="py-1.5 px-2 text-right">{dShort(d)}</th>)}<th className="py-1.5 pl-2 text-right">Total</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{v.byPhlebo.map((p) => (
                    <tr key={p.name}><td className="py-1.5 pr-2 font-semibold">{p.name}</td>{dayKeys.map((d) => <td key={d} className="py-1.5 px-2 text-right">{p.perDay[d] ?? "–"}</td>)}<td className="py-1.5 pl-2 text-right font-bold">{p.total}</td></tr>
                  ))}</tbody>
                </table></div>
                {v.byPhlebo.length === 0 && <p className="text-slate-500">No collections recorded yet.</p>}
              </div>
            ) : null}
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            <div className={card}>
              <h3 className="font-black text-[#002642] mb-2">Handover batches ({v.batches.length})</h3>
              {v.batches.length === 0 ? <p className="text-slate-500">No handover yet.</p> : (
                <table className="w-full"><thead><tr className="text-left text-slate-500 border-b"><th className="py-1.5 pr-2">Batch</th><th className="py-1.5 px-2">Date / time</th><th className="py-1.5 px-2 text-right">People</th>{v.staffView && <><th className="py-1.5 px-2">Phlebotomist</th><th className="py-1.5 pl-2">Rider</th></>}</tr></thead>
                  <tbody className="divide-y divide-slate-100">{v.batches.map((b) => <tr key={b.batch}><td className="py-1.5 pr-2 font-bold">#{b.batch}</td><td className="py-1.5 px-2">{b.time}</td><td className="py-1.5 px-2 text-right">{b.count}</td>{v.staffView && <><td className="py-1.5 px-2">{b.phlebo ?? ""}</td><td className="py-1.5 pl-2">{b.rider ?? ""}</td></>}</tr>)}</tbody></table>
              )}
            </div>
            <div className={card}>
              <h3 className="font-black text-[#002642] mb-2">Collected but not handed over yet ({v.notHandedOver.length})</h3>
              {v.notHandedOver.length === 0 ? <p className="text-slate-500">All collected samples are handed over.</p> : (
                <div className="max-h-64 overflow-y-auto"><table className="w-full"><thead><tr className="text-left text-slate-500 border-b"><th className="py-1">Emp code</th><th className="py-1">Name</th><th className="py-1">Agency</th><th className="py-1">Kit</th><th className="py-1">Collected</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">{v.notHandedOver.map((x) => <tr key={x.empCode}><td className="py-1 font-mono">{x.empCode}</td><td className="py-1">{x.name}</td><td className="py-1">{x.agency}</td><td className="py-1 font-mono">{x.kit ?? "–"}</td><td className="py-1">{x.collected ?? "–"}</td></tr>)}</tbody></table></div>
              )}
            </div>
          </div>

          <div className={card}>
            <h3 className="font-black text-[#002642] mb-2">Checked in but blood not collected ({v.notCollected.length})</h3>
            {v.notCollected.length === 0 ? <p className="text-slate-500">Everyone who needed blood has given it.</p> : (
              <div className="max-h-64 overflow-y-auto"><table className="w-full"><thead><tr className="text-left text-slate-500 border-b"><th className="py-1">Emp code</th><th className="py-1">Name</th><th className="py-1">Agency</th><th className="py-1">Checked in</th></tr></thead>
                <tbody className="divide-y divide-slate-100">{v.notCollected.map((x) => <tr key={x.empCode}><td className="py-1 font-mono">{x.empCode}</td><td className="py-1">{x.name}</td><td className="py-1">{x.agency}</td><td className="py-1">{x.checkedIn ? dShort(x.checkedIn) : "–"}</td></tr>)}</tbody></table></div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
