// src/components/reports/ReportsView.tsx — REPORTS (owner 16-12-2026: professional, filters on everything,
// every number opens the list of WHO). Tabs: Tests & desks · Sample collection.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, CalendarRange, Droplets, FileSpreadsheet, Printer, RefreshCw, Search, Stethoscope, X } from "lucide-react";
import { getCollectionReport, getDeskList, getDeskSummary, getReportOptions, type CollectionView, type DeskListRow, type DeskStatus, type DeskSummary } from "@/actions/report-actions";
import type { ReportFilters, ScopeCamp } from "@/lib/report-scope";

const card = "bg-white rounded-2xl border border-slate-200 shadow-sm";
const ST: Record<DeskStatus, { label: string; cls: string; bar: string }> = {
  done: { label: "Done", cls: "text-emerald-700", bar: "bg-emerald-500" },
  report_pending: { label: "Report pending", cls: "text-amber-700", bar: "bg-amber-400" },
  pending: { label: "Pending", cls: "text-rose-600", bar: "bg-rose-400" },
  na: { label: "Not applicable", cls: "text-slate-500", bar: "bg-slate-300" },
};
const dShort = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "–");
async function xlsx(name: string, sheets: [string, Record<string, unknown>[]][]) {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Info: "No rows" }]), n.replace(/[\\/*?:[\]]/g, " ").slice(0, 31));
  XLSX.writeFile(wb, `${name.replace(/[^A-Za-z0-9]+/g, "_")}_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function ReportsView({ initialCampId }: { initialCampId?: string }) {
  const [opts, setOpts] = useState<{ camps: ScopeCamp[]; clients: { id: string; name: string }[]; clientView: boolean } | null>(null);
  const [draft, setDraft] = useState<ReportFilters>({ campId: initialCampId ?? "" });
  const [f, setF] = useState<ReportFilters>({ campId: initialCampId ?? "" });
  const [tab, setTab] = useState<"desks" | "collection">("desks");
  const [error, setError] = useState("");
  useEffect(() => { getReportOptions().then((r) => (r.ok ? setOpts(r.data) : setError(r.error))); }, []);

  const campsForClient = useMemo(() => (opts?.camps ?? []).filter((c) => !draft.clientId || c.clientId === draft.clientId), [opts, draft.clientId]);
  const campName = useMemo(() => (f.campId ? opts?.camps.find((c) => c.id === f.campId) : null), [opts, f.campId]);
  const scopeLabel = campName ? `${campName.client} · ${campName.name}` : f.clientId ? `${opts?.clients.find((c) => c.id === f.clientId)?.name ?? ""} · all camps` : "All camps";
  const apply = () => setF({ ...draft, search: (draft.search ?? "").trim() });
  const reset = () => { const n = { campId: "" }; setDraft(n); setF(n); };
  // choosing a camp keeps the date range as it is (empty = every day the camp actually ran – camps often run past their planned dates)
  const pickCamp = (id: string) => setDraft((d) => ({ ...d, campId: id }));

  return (
    <div className="space-y-4 text-xs">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[#008C8C] font-bold inline-flex items-center gap-1.5"><BarChart3 className="w-4 h-4" /> Reports</div>
          <h1 className="text-lg sm:text-2xl font-black text-[#002642]">{scopeLabel}</h1>
          <div className="text-slate-500">{f.from || f.to ? `Camp days ${dShort(f.from ?? null)} – ${dShort(f.to ?? null)}` : "All camp days"}{f.search ? ` · search “${f.search}”` : ""}</div>
        </div>
      </div>

      {/* filter bar */}
      <div className={`${card} p-3 sticky top-0 z-20`}>
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 items-end">
          {!opts?.clientView && (
            <label className="block"><span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Client</span>
              <select value={draft.clientId ?? ""} onChange={(e) => setDraft((d) => ({ ...d, clientId: e.target.value, campId: "" }))} className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white">
                <option value="">All clients</option>{opts?.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></label>
          )}
          <label className={`block ${opts?.clientView ? "col-span-2" : ""}`}><span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Camp</span>
            <select value={draft.campId ?? ""} onChange={(e) => pickCamp(e.target.value)} className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white">
              <option value="">All camps</option>{campsForClient.map((c) => <option key={c.id} value={c.id}>{c.name}{opts?.clientView ? "" : ` – ${c.client}`}</option>)}
            </select></label>
          <label className="block"><span className="text-[10px] font-bold uppercase tracking-wide text-slate-400 inline-flex items-center gap-1"><CalendarRange className="w-3 h-3" /> From</span>
            <input type="date" value={draft.from ?? ""} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300" /></label>
          <label className="block"><span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">To</span>
            <input type="date" value={draft.to ?? ""} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} className="mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300" /></label>
          <label className="block"><span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Search</span>
            <span className="relative block mt-1"><Search className="w-3.5 h-3.5 absolute left-2 top-2.5 text-slate-400" />
              <input value={draft.search ?? ""} onChange={(e) => setDraft((d) => ({ ...d, search: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && apply()} placeholder="Name, emp code, UHID, agency" className="w-full pl-7 pr-2 py-1.5 rounded-lg border border-slate-300" /></span></label>
          <div className="flex gap-2">
            <button onClick={apply} className="flex-1 px-3 py-2 rounded-lg bg-[#002642] text-white font-bold">Apply</button>
            <button onClick={reset} className="px-3 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">Reset</button>
          </div>
        </div>
      </div>

      <div className="flex gap-1 border-b border-slate-200">
        {([["desks", "Tests & desks", Stethoscope], ["collection", "Sample collection", Droplets]] as const).map(([k, l, Icon]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-4 py-2 -mb-px border-b-2 font-bold inline-flex items-center gap-1.5 ${tab === k ? "border-[#008C8C] text-[#002642]" : "border-transparent text-slate-500 hover:text-[#002642]"}`}><Icon className="w-4 h-4" /> {l}</button>
        ))}
      </div>
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700">{error}</div>}
      {opts && (tab === "desks" ? <DeskSection f={f} scopeLabel={scopeLabel} /> : <CollectionSection f={f} scopeLabel={scopeLabel} singleCamp={Boolean(f.campId)} />)}
    </div>
  );
}

// ------------------------------------------------------------------ tests & desks

function DeskSection({ f, scopeLabel }: { f: ReportFilters; scopeLabel: string }) {
  const [data, setData] = useState<{ people: number; camps: number; desks: DeskSummary[] } | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<{ station: string; status: DeskStatus | "all" } | null>(null);
  const load = useCallback(async () => {
    setData(null); setErr("");
    const r = await getDeskSummary(f);
    if (!r.ok) return setErr(r.error);
    setData(r.data);
  }, [f]);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700">{err}</div>;
  if (!data) return <div className="p-8 text-center text-slate-400">Loading…</div>;
  const excel = () => xlsx(`Tests_and_desks_${scopeLabel}`, [["Summary", data.desks.map((d) => ({ "Test / desk": d.label, Done: d.done, "Report pending": d.reportPending, Pending: d.pending, "Not applicable": d.na, Total: d.total }))]]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-slate-600"><b className="text-[#002642]">{data.people}</b> people checked in · <b className="text-[#002642]">{data.camps}</b> camp(s) · {data.desks.length} tests / desks</div>
        <div className="flex gap-2">
          <button onClick={load} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
          <button onClick={excel} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
        </div>
      </div>
      {data.desks.length === 0 ? <div className={`${card} p-8 text-center text-slate-500`}>No desk activity for these filters.</div> : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {data.desks.map((d) => {
            const need = d.total - d.na;
            const pct = need ? Math.round((d.done / need) * 100) : 0;
            return (
              <div key={d.station} className={`${card} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <button onClick={() => setOpen({ station: d.station, status: "all" })} className="text-left font-black text-[#002642] text-sm hover:underline">{d.label}</button>
                  <span className="text-[11px] font-bold text-slate-500">{pct}% done</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-slate-100 overflow-hidden flex">
                  {(["done", "report_pending", "pending"] as DeskStatus[]).map((k) => {
                    const n = k === "done" ? d.done : k === "report_pending" ? d.reportPending : d.pending;
                    return need ? <div key={k} className={ST[k].bar} style={{ width: `${(n / need) * 100}%` }} /> : null;
                  })}
                </div>
                <div className="mt-3 grid grid-cols-4 gap-1">
                  {(["done", "report_pending", "pending", "na"] as DeskStatus[]).map((k) => {
                    const n = k === "done" ? d.done : k === "report_pending" ? d.reportPending : k === "pending" ? d.pending : d.na;
                    return (
                      <button key={k} disabled={!n} onClick={() => setOpen({ station: d.station, status: k })} className="rounded-lg border border-slate-100 px-1.5 py-1.5 text-left hover:border-[#008C8C] hover:bg-teal-50/40 disabled:hover:border-slate-100 disabled:hover:bg-transparent disabled:cursor-default">
                        <div className={`text-base font-black ${n ? ST[k].cls : "text-slate-300"}`}>{n}</div>
                        <div className="text-[10px] text-slate-500 leading-tight">{ST[k].label}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {open && <DeskDrawer f={f} station={open.station} status={open.status} onClose={() => setOpen(null)} scopeLabel={scopeLabel} />}
    </div>
  );
}

function DeskDrawer({ f, station, status, onClose, scopeLabel }: { f: ReportFilters; station: string; status: DeskStatus | "all"; onClose: () => void; scopeLabel: string }) {
  const [st, setSt] = useState<DeskStatus | "all">(status);
  const [res, setRes] = useState<{ rows: DeskListRow[]; label: string; truncated: boolean } | null>(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { setRes(null); getDeskList(f, station, st).then((r) => (r.ok ? setRes(r.data) : setErr(r.error))); }, [f, station, st]);
  const rows = useMemo(() => { const s = q.trim().toLowerCase(); return (res?.rows ?? []).filter((r) => !s || `${r.empCode} ${r.name} ${r.agency} ${r.camp}`.toLowerCase().includes(s)); }, [res, q]);
  const multiCamp = new Set((res?.rows ?? []).map((r) => r.camp)).size > 1;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-3xl bg-white h-full flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="p-4 border-b border-slate-200 flex items-start justify-between gap-2">
          <div><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{scopeLabel}</div><h3 className="text-base font-black text-[#002642]">{res?.label ?? "…"}</h3></div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-3 border-b border-slate-100 flex flex-wrap items-center gap-2">
          {(["all", "done", "report_pending", "pending", "na"] as const).map((k) => (
            <button key={k} onClick={() => setSt(k)} className={`px-3 py-1.5 rounded-full border text-xs font-bold ${st === k ? "bg-[#002642] text-white border-[#002642]" : "border-slate-300 text-slate-600"}`}>{k === "all" ? "Everyone" : ST[k].label}</button>
          ))}
          <span className="relative ml-auto"><Search className="w-3.5 h-3.5 absolute left-2 top-2 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in this list" className="pl-7 pr-2 py-1.5 rounded-lg border border-slate-300 w-48" /></span>
          <button onClick={() => xlsx(`${res?.label ?? station}_${st}`, [[res?.label ?? station, rows.map((r, i) => ({ Sr: i + 1, "Emp code": r.empCode, Name: r.name, Agency: r.agency, Camp: r.camp, "Camp day": r.day ?? "", Status: ST[r.status].label, "Done at": r.doneAt ?? "" }))]])} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
        </div>
        <div className="flex-1 overflow-y-auto">
          {err && <div className="m-3 rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700">{err}</div>}
          {!res && !err && <div className="p-8 text-center text-slate-400">Loading…</div>}
          {res && (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr className="text-left"><th className="py-2 px-3">#</th><th className="py-2 px-2">Emp code</th><th className="py-2 px-2">Name</th><th className="py-2 px-2">Agency</th>{multiCamp && <th className="py-2 px-2">Camp</th>}<th className="py-2 px-2">Camp day</th><th className="py-2 px-2">Status</th><th className="py-2 px-3">Done at</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, i) => (
                  <tr key={r.camp + r.empCode + i} className="hover:bg-slate-50"><td className="py-1.5 px-3 text-slate-400">{i + 1}</td><td className="py-1.5 px-2 font-mono">{r.empCode}</td><td className="py-1.5 px-2 font-semibold text-slate-800">{r.name}</td><td className="py-1.5 px-2">{r.agency}</td>{multiCamp && <td className="py-1.5 px-2">{r.camp}</td>}<td className="py-1.5 px-2">{dShort(r.day)}</td><td className={`py-1.5 px-2 font-bold ${ST[r.status].cls}`}>{ST[r.status].label}</td><td className="py-1.5 px-3">{r.doneAt ?? "–"}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {res && rows.length === 0 && <div className="p-8 text-center text-slate-500">No one in this list.</div>}
          {res?.truncated && <div className="p-3 text-center text-amber-700">Showing the first 5,000 – narrow the filters (camp / dates) to see the rest.</div>}
        </div>
        <div className="p-3 border-t border-slate-200 text-slate-500">{rows.length} shown</div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ sample collection

function CollectionSection({ f, scopeLabel, singleCamp }: { f: ReportFilters; scopeLabel: string; singleCamp: boolean }) {
  const [v, setV] = useState<CollectionView | null>(null);
  const [err, setErr] = useState("");
  const [list, setList] = useState<null | "notHanded" | "notCollected">(null);
  const load = useCallback(async () => { setV(null); setErr(""); const r = await getCollectionReport(f); if (!r.ok) return setErr(r.error); setV(r.data); }, [f]);
  useEffect(() => { load(); }, [load]);
  const specials = useMemo(() => Object.keys(v?.totals.special ?? {}), [v]);
  const extras = useMemo(() => [...new Set((v?.days ?? []).flatMap((d) => Object.keys(d.extra)))], [v]);
  const dayKeys = useMemo(() => (v?.days ?? []).map((d) => d.day), [v]);
  if (err) return <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-700">{err}</div>;
  if (!v) return <div className="p-8 text-center text-slate-400">Loading…</div>;
  const qs = new URLSearchParams(Object.entries({ camp: f.campId ?? "", client: f.clientId ?? "", from: f.from ?? "", to: f.to ?? "", q: f.search ?? "" }).filter(([, x]) => x)).toString();
  const excel = () => xlsx(`Sample_collection_${scopeLabel}`, [
    ["Day-wise", [...v.days.map((d) => ({ Date: d.day, "Checked in": d.checkedIn, Blood: d.blood, Urine: d.urine, ...Object.fromEntries(specials.map((s) => [s, d.special[s] ?? 0])), ...Object.fromEntries(extras.map((s) => [s, d.extra[s] ?? 0])), Kits: d.kits, "Handover batches": d.batches, "People handed over": d.handedOverPeople })),
      { Date: "TOTAL", "Checked in": v.totals.checkedIn, Blood: v.totals.bloodCollected, Urine: v.totals.urineCollected, ...Object.fromEntries(specials.map((s) => [s, v.totals.special[s].collected])), ...Object.fromEntries(extras.map((s) => [s, v.totals.extra[s] ?? 0])), Kits: v.totals.kits }]],
    ["Agency-wise blood", v.byAgency.map((a) => ({ Agency: a.agency, ...Object.fromEntries(dayKeys.map((d) => [d, a.perDay[d] ?? 0])), Collected: a.total, Needed: a.needed, Pending: Math.max(0, a.needed - a.total) }))],
    ...(v.byPhlebo ? [["Phlebotomist-wise", v.byPhlebo.map((p) => ({ Phlebotomist: p.name, ...Object.fromEntries(dayKeys.map((d) => [d, p.perDay[d] ?? 0])), Total: p.total }))] as [string, Record<string, unknown>[]]] : []),
    ["Handover batches", v.batches.map((b) => ({ Batch: b.batch, "Date / time": b.time, People: b.count, ...(v.staffView ? { Phlebotomist: b.phlebo ?? "", Rider: b.rider ?? "" } : {}) }))],
    ["Not handed over", v.notHandedOver.map((x, i) => ({ Sr: i + 1, "Emp code": x.empCode, Name: x.name, Agency: x.agency, Kit: x.kit ?? "", Collected: x.collected ?? "" }))],
    ["Blood not collected", v.notCollected.map((x, i) => ({ Sr: i + 1, "Emp code": x.empCode, Name: x.name, Agency: x.agency, "Checked in": x.checkedIn ?? "" }))],
  ]);
  const Kpi = ({ l, n, tone, onClick }: { l: string; n: string | number; tone: string; onClick?: () => void }) => (
    <button disabled={!onClick} onClick={onClick} className={`${card} p-3 text-left ${onClick ? "hover:border-[#008C8C]" : "cursor-default"}`}><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{l}</div><div className={`text-xl font-black ${tone}`}>{n}</div></button>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-slate-600">{v.scope.label}</div>
        <div className="flex gap-2">
          <button onClick={load} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
          <button onClick={excel} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold inline-flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
          <a href={`/print/collection?${qs}`} target="_blank" rel="noreferrer" className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold inline-flex items-center gap-1"><Printer className="w-3.5 h-3.5" /> PDF / Print</a>
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <Kpi l="Checked in" n={v.totals.checkedIn} tone="text-[#002642]" />
        <Kpi l="Blood collected" n={`${v.totals.bloodCollected} / ${v.totals.bloodNeeded}`} tone="text-emerald-700" />
        <Kpi l="Blood not collected" n={v.totals.bloodPending} tone={v.totals.bloodPending ? "text-rose-600" : "text-slate-400"} onClick={v.totals.bloodPending ? () => setList("notCollected") : undefined} />
        <Kpi l="Urine collected" n={`${v.totals.urineCollected} / ${v.totals.urineNeeded}`} tone="text-emerald-700" />
        {Object.entries(v.totals.special).map(([n, s]) => <Kpi key={n} l={n} n={`${s.collected} / ${s.needed}`} tone="text-violet-700" />)}
        <Kpi l="Not handed over yet" n={v.notHandedOver.length} tone={v.notHandedOver.length ? "text-amber-700" : "text-slate-400"} onClick={v.notHandedOver.length ? () => setList("notHanded") : undefined} />
      </div>
      <div className={`${card} p-4`}>
        <h3 className="font-black text-[#002642] mb-2">Day-wise collection</h3>
        <div className="overflow-x-auto"><table className="w-full">
          <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Date</th><th className="py-2 px-2 text-right">Checked in</th><th className="py-2 px-2 text-right">Blood</th><th className="py-2 px-2 text-right">Urine</th>{specials.map((s) => <th key={s} className="py-2 px-2 text-right">{s}</th>)}{extras.map((s) => <th key={s} className="py-2 px-2 text-right">{s}</th>)}<th className="py-2 px-2 text-right">Kits</th><th className="py-2 px-2 text-right">Handover batches</th><th className="py-2 pl-2 text-right">People handed over</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {v.days.map((d) => <tr key={d.day} className="hover:bg-slate-50"><td className="py-1.5 pr-2 font-semibold">{dShort(d.day)}</td><td className="py-1.5 px-2 text-right">{d.checkedIn}</td><td className="py-1.5 px-2 text-right font-bold text-emerald-700">{d.blood}</td><td className="py-1.5 px-2 text-right">{d.urine}</td>{specials.map((s) => <td key={s} className="py-1.5 px-2 text-right">{d.special[s] ?? 0}</td>)}{extras.map((s) => <td key={s} className="py-1.5 px-2 text-right">{d.extra[s] ?? 0}</td>)}<td className="py-1.5 px-2 text-right">{d.kits}</td><td className="py-1.5 px-2 text-right">{d.batches}</td><td className="py-1.5 pl-2 text-right">{d.handedOverPeople}</td></tr>)}
            <tr className="font-black text-[#002642] bg-slate-50"><td className="py-1.5 pr-2">Total</td><td className="py-1.5 px-2 text-right">{v.totals.checkedIn}</td><td className="py-1.5 px-2 text-right">{v.totals.bloodCollected}</td><td className="py-1.5 px-2 text-right">{v.totals.urineCollected}</td>{specials.map((s) => <td key={s} className="py-1.5 px-2 text-right">{v.totals.special[s].collected}</td>)}{extras.map((s) => <td key={s} className="py-1.5 px-2 text-right">{v.totals.extra[s] ?? 0}</td>)}<td className="py-1.5 px-2 text-right">{v.totals.kits}</td><td className="py-1.5 px-2 text-right">{v.batches.length}</td><td className="py-1.5 pl-2 text-right">{v.batches.reduce((t, b) => t + b.count, 0)}</td></tr>
          </tbody>
        </table></div>
        {v.days.length === 0 && <p className="py-4 text-center text-slate-500">No collection for these filters.</p>}
      </div>
      <div className="grid lg:grid-cols-2 gap-3">
        <div className={`${card} p-4`}>
          <h3 className="font-black text-[#002642] mb-2">Agency-wise blood collection</h3>
          <div className="overflow-x-auto"><table className="w-full">
            <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Agency</th>{dayKeys.map((d) => <th key={d} className="py-2 px-2 text-right">{dShort(d).slice(0, 6)}</th>)}<th className="py-2 px-2 text-right">Collected</th><th className="py-2 pl-2 text-right">Pending</th></tr></thead>
            <tbody className="divide-y divide-slate-100">{v.byAgency.map((a) => <tr key={a.agency}><td className="py-1.5 pr-2 font-semibold">{a.agency}</td>{dayKeys.map((d) => <td key={d} className="py-1.5 px-2 text-right">{a.perDay[d] ?? "–"}</td>)}<td className="py-1.5 px-2 text-right font-bold">{a.total}</td><td className={`py-1.5 pl-2 text-right ${a.needed - a.total > 0 ? "text-rose-600 font-bold" : "text-slate-400"}`}>{Math.max(0, a.needed - a.total) || "–"}</td></tr>)}</tbody>
          </table></div>
        </div>
        {v.byPhlebo && (
          <div className={`${card} p-4`}>
            <h3 className="font-black text-[#002642] mb-2">Phlebotomist-wise <span className="ml-1 px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold text-slate-500">Staff only</span></h3>
            <div className="overflow-x-auto"><table className="w-full">
              <thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Phlebotomist</th>{dayKeys.map((d) => <th key={d} className="py-2 px-2 text-right">{dShort(d).slice(0, 6)}</th>)}<th className="py-2 pl-2 text-right">Total</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{v.byPhlebo.map((p) => <tr key={p.name}><td className="py-1.5 pr-2 font-semibold">{p.name}</td>{dayKeys.map((d) => <td key={d} className="py-1.5 px-2 text-right">{p.perDay[d] ?? "–"}</td>)}<td className="py-1.5 pl-2 text-right font-bold">{p.total}</td></tr>)}</tbody>
            </table></div>
          </div>
        )}
      </div>
      <div className={`${card} p-4`}>
        <h3 className="font-black text-[#002642] mb-2">Handover batches ({v.batches.length})</h3>
        {v.batches.length === 0 ? <p className="text-slate-500">No handover for these filters.</p> : (
          <table className="w-full"><thead><tr className="text-left text-slate-500 border-b"><th className="py-2 pr-2">Batch</th><th className="py-2 px-2">{singleCamp ? "Date / time" : "Camp · date / time"}</th><th className="py-2 px-2 text-right">People</th>{v.staffView && <><th className="py-2 px-2">Phlebotomist</th><th className="py-2 pl-2">Rider</th></>}</tr></thead>
            <tbody className="divide-y divide-slate-100">{v.batches.map((b, i) => <tr key={i}><td className="py-1.5 pr-2 font-bold">#{b.batch}</td><td className="py-1.5 px-2">{b.time}</td><td className="py-1.5 px-2 text-right">{b.count}</td>{v.staffView && <><td className="py-1.5 px-2">{b.phlebo ?? ""}</td><td className="py-1.5 pl-2">{b.rider ?? ""}</td></>}</tr>)}</tbody></table>
        )}
      </div>
      {list && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={() => setList(null)}>
          <div className="w-full max-w-2xl bg-white h-full flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b flex items-start justify-between"><div><div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{scopeLabel}</div><h3 className="text-base font-black text-[#002642]">{list === "notHanded" ? "Collected but not handed over yet" : "Checked in but blood not collected"}</h3></div><button onClick={() => setList(null)}><X className="w-5 h-5" /></button></div>
            <div className="flex-1 overflow-y-auto"><table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr className="text-left"><th className="py-2 px-3">#</th><th className="py-2 px-2">Emp code</th><th className="py-2 px-2">Name</th><th className="py-2 px-2">Agency</th><th className="py-2 px-3">{list === "notHanded" ? "Kit · collected" : "Checked in"}</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{(list === "notHanded" ? v.notHandedOver : v.notCollected).map((x, i) => (
                <tr key={x.empCode + i}><td className="py-1.5 px-3 text-slate-400">{i + 1}</td><td className="py-1.5 px-2 font-mono">{x.empCode}</td><td className="py-1.5 px-2 font-semibold">{x.name}</td><td className="py-1.5 px-2">{x.agency}</td><td className="py-1.5 px-3">{"kit" in x ? `${x.kit ?? "–"} · ${x.collected ?? "–"}` : dShort(x.checkedIn)}</td></tr>
              ))}</tbody>
            </table></div>
          </div>
        </div>
      )}
    </div>
  );
}
