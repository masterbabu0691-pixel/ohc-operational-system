"use client";
// Hard-copy lab report handover (owner 17-12-2026). Scan the lab kit barcode on each paper report → whose report,
// which pile (camp location → agency), marked received in the open delivery batch. Pending / Received / Batches lists.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Camera, ScanLine, CheckCircle2, AlertTriangle, XCircle, Search, FileSpreadsheet, Printer, Undo2, Layers, Clock, PackageCheck } from "lucide-react";
import { closeLabBatch, getLabHandoverOptions, getLabHandoverState, scanLabReport, startLabBatch, undoLabReceipt } from "@/actions/lab-handover-actions";
import { CameraScanner, feedback } from "@/components/shared/CameraScanner";
import { campColour, piles } from "@/lib/lab-handover";

type Options = Awaited<ReturnType<typeof getLabHandoverOptions>>;
type State = Awaited<ReturnType<typeof getLabHandoverState>>;
type Person = State["people"][number];
type Scan = Awaited<ReturnType<typeof scanLabReport>>;
type Tab = "scan" | "pending" | "received" | "batches";

const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "");

export function LabReportHandover() {
  const [opts, setOpts] = useState<Options | null>(null);
  const [clientId, setClientId] = useState("");
  const [state, setState] = useState<State | null>(null);
  const [batchId, setBatchId] = useState("");
  const [tab, setTab] = useState<Tab>("scan");
  const [camera, setCamera] = useState(false);
  const [manual, setManual] = useState("");
  const [last, setLast] = useState<Scan | null>(null);
  const [log, setLog] = useState<{ at: string; code: string; outcome: string; name?: string; pile?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [fCamp, setFCamp] = useState("");
  const [fAgency, setFAgency] = useState("");
  const [search, setSearch] = useState("");
  const [printBatch, setPrintBatch] = useState("");

  useEffect(() => {
    getLabHandoverOptions().then((o) => {
      setOpts(o);
      if (o.clients.length === 1) setClientId(o.clients[0].clientId);
    });
  }, []);
  const load = useCallback(async () => {
    if (!clientId) return;
    const s = await getLabHandoverState(clientId);
    setState(s);
    const open = s.batches.find((b) => b.status === "OPEN");
    setBatchId((cur) => (cur && s.batches.some((b) => b.id === cur && b.status === "OPEN") ? cur : open?.id ?? ""));
  }, [clientId]);
  useEffect(() => {
    setState(null);
    setLast(null);
    void load();
  }, [load]);

  const people = useMemo(() => state?.people ?? [], [state]);
  const campIds = useMemo(() => (state?.camps ?? []).map((c) => c.id), [state]);
  const pileList = useMemo(() => piles(people.map((p) => ({ campId: p.campId, campName: p.campName, agency: p.agency, received: Boolean(p.receivedAt) }))), [people]);
  const agencies = useMemo(() => Array.from(new Set(people.map((p) => p.agency))).sort(), [people]);
  const received = people.filter((p) => p.receivedAt).length;
  const batch = state?.batches.find((b) => b.id === batchId);
  const filtered = (list: Person[]) => {
    const q = search.trim().toLowerCase();
    return list.filter((p) => (!fCamp || p.campId === fCamp) && (!fAgency || p.agency === fAgency) && (!q || `${p.name} ${p.empCode} ${p.uhid} ${p.kit}`.toLowerCase().includes(q)));
  };
  const pending = filtered(people.filter((p) => !p.receivedAt));
  const receivedList = filtered(people.filter((p) => p.receivedAt));

  const onScan = useCallback(
    async (code: string) => {
      if (!batchId) return;
      setBusy(true);
      const r = await scanLabReport(batchId, code);
      setBusy(false);
      setLast(r);
      if (!r.success) {
        feedback(false);
        return;
      }
      feedback(r.outcome === "RECEIVED");
      const pile = "person" in r && r.person ? `${r.person.campName} · ${r.person.agency}` : undefined;
      setLog((l) => [{ at: new Date().toISOString(), code, outcome: r.outcome, name: "person" in r ? r.person?.name : undefined, pile }, ...l].slice(0, 30));
      if (r.outcome === "RECEIVED" && "person" in r && r.person) {
        const empId = r.person.employeeId;
        setState((s) =>
          s
            ? ({
                ...s,
                people: s.people.map((p) => (p.employeeId === empId ? { ...p, receivedAt: r.at ?? new Date().toISOString(), batchId, receivedBy: r.by ?? "", receiptId: r.receiptId ?? null } : p)),
                batches: s.batches.map((b) => (b.id === batchId ? { ...b, count: b.count + 1 } : b)),
              } as State)
            : s,
        );
      }
    },
    [batchId],
  );

  const exportXlsx = (list: Person[], name: string) => {
    const rows = list.map((p) => ({ "Camp location": p.campName, Agency: p.agency, "Emp code": p.empCode, Name: p.name, UHID: p.uhid, "Kit barcode": p.kit, "Hard copy received": dt(p.receivedAt), "Received by": p.receivedBy ?? "", Batch: state?.batches.find((b) => b.id === p.batchId)?.name ?? "" }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Reports");
    XLSX.writeFile(wb, `${name}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const sel = "px-3 py-2 border border-slate-300 rounded-xl bg-white text-sm";
  const outcomeCard = () => {
    if (!last) return <div className="rounded-2xl border-2 border-dashed border-slate-300 p-6 text-center text-slate-400 text-sm">Scan the kit barcode on a report – the result shows here.</div>;
    if (!last.success) return <div className="rounded-2xl bg-rose-600 text-white p-5 font-bold">{last.error}</div>;
    const p = "person" in last ? last.person : undefined;
    const tone = last.outcome === "RECEIVED" ? "bg-emerald-600" : last.outcome === "ALREADY" ? "bg-amber-500" : "bg-rose-600";
    const title = { RECEIVED: "RECEIVED", ALREADY: "ALREADY RECEIVED", NOT_FOUND: "NOT FOUND", OTHER_CLIENT: "OTHER CLIENT", BATCH_CLOSED: "BATCH IS CLOSED" }[last.outcome];
    const Icon = last.outcome === "RECEIVED" ? CheckCircle2 : last.outcome === "ALREADY" ? AlertTriangle : XCircle;
    return (
      <div className={`rounded-2xl ${tone} text-white p-4 space-y-2`}>
        <div className="flex items-center gap-2 text-lg font-black"><Icon className="w-6 h-6" /> {title}</div>
        {p ? (
          <>
            <div className="text-2xl font-black leading-tight break-words">{p.name}</div>
            <div className="text-sm opacity-90">{p.empCode} · {p.uhid} · kit {p.kit}</div>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="px-3 py-1.5 rounded-xl text-base font-black bg-white" style={{ color: campColour(p.campId, campIds) }}>{p.campName}</span>
              <span className="px-3 py-1.5 rounded-xl text-base font-black bg-white text-slate-800">{p.agency}</span>
            </div>
            {"already" in last && last.already && <div className="text-sm">Already received {dt(last.already.at)} by {last.already.by} (batch “{last.already.batch}”) – no change.</div>}
          </>
        ) : last.outcome === "OTHER_CLIENT" && "otherClient" in last ? (
          <div className="text-sm">Kit <b>{last.code}</b> belongs to <b>{last.otherClient}</b> · {last.otherCamp} – keep it aside.</div>
        ) : last.outcome === "BATCH_CLOSED" ? (
          <div className="text-sm">Start a new delivery batch to continue scanning.</div>
        ) : (
          <div className="text-sm">No employee of this client has kit <b>{last.code}</b>. Check the code by hand (type it below) or keep the report aside.</div>
        )}
      </div>
    );
  };

  const printing = state?.batches.find((b) => b.id === printBatch);
  const printRows = printing ? people.filter((p) => p.batchId === printing.id) : [];

  return (
    <div className="space-y-3">
      <style>{`@media print { body * { visibility: hidden; } #lab-batch-print, #lab-batch-print * { visibility: visible; } #lab-batch-print { position: absolute; inset: 0; padding: 12mm; } }`}</style>
      <div className="bg-white border border-slate-200 rounded-2xl p-3 flex flex-wrap items-end gap-2">
        <label className="space-y-1">
          <span className="block text-[11px] font-bold text-slate-500">Client (all its camp locations)</span>
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={sel}>
            <option value="">Choose…</option>
            {(opts?.clients ?? []).map((c) => (
              <option key={c.clientId} value={c.clientId}>{c.client} ({c.camps.length} camp{c.camps.length === 1 ? "" : "s"})</option>
            ))}
          </select>
        </label>
        {state && (
          <>
            <label className="space-y-1">
              <span className="block text-[11px] font-bold text-slate-500">Delivery batch</span>
              <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={sel}>
                <option value="">— none open —</option>
                {state.batches.filter((b) => b.status === "OPEN").map((b) => (
                  <option key={b.id} value={b.id}>{b.name} ({b.count})</option>
                ))}
              </select>
            </label>
            <button
              onClick={async () => {
                const name = prompt("Name of this delivery (e.g. 'Lal Path delivery 1')", "") ?? undefined;
                if (name === undefined) return;
                const r = await startLabBatch(clientId, name);
                if (!r.success) return alert(r.error);
                await load();
                setBatchId(r.batchId);
              }}
              className="px-3 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold"
            >
              + New delivery batch
            </button>
            <div className="ml-auto text-sm text-slate-600">
              <b className="text-emerald-700">{received}</b> received · <b className="text-amber-700">{people.length - received}</b> pending · {people.length} reports expected (people with a lab kit)
            </div>
          </>
        )}
      </div>

      {state && (
        <div className="flex flex-wrap gap-2">
          {([
            ["scan", "Scan reports", <ScanLine key="s" className="w-4 h-4" />],
            ["pending", `Pending (${people.length - received})`, <Clock key="p" className="w-4 h-4" />],
            ["received", `Received (${received})`, <PackageCheck key="r" className="w-4 h-4" />],
            ["batches", `Batches (${state.batches.length})`, <Layers key="b" className="w-4 h-4" />],
          ] as [Tab, string, React.ReactNode][]).map(([k, label, icon]) => (
            <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 rounded-xl text-sm font-bold inline-flex items-center gap-1.5 border ${tab === k ? "bg-[#002642] text-white border-[#002642]" : "bg-white border-slate-300 text-slate-700"}`}>
              {icon}
              {label}
            </button>
          ))}
        </div>
      )}

      {state && tab === "scan" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-3 min-w-0">
            {!batchId ? (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Start a <b>New delivery batch</b> (or choose an open one) to scan reports in.</div>
            ) : camera ? (
              <CameraScanner onCode={(c) => void onScan(c)} onClose={() => setCamera(false)} />
            ) : (
              <button onClick={() => setCamera(true)} className="w-full py-6 rounded-2xl bg-emerald-600 text-white text-lg font-black inline-flex items-center justify-center gap-2">
                <Camera className="w-6 h-6" /> Scan with camera
              </button>
            )}
            {batchId && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manual.trim()) void onScan(manual.trim());
                  setManual("");
                }}
                className="flex gap-2"
              >
                <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="…or type / scanner-gun the kit number" className={`${sel} flex-1 min-w-0`} />
                <button className="px-4 py-2 rounded-xl border border-slate-300 font-bold text-sm" disabled={busy}>Enter</button>
              </form>
            )}
            {outcomeCard()}
            {batch && <div className="text-xs text-slate-500">Batch “{batch.name}”: <b>{batch.count}</b> reports scanned in.</div>}
          </div>
          <div className="space-y-3 min-w-0">
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs font-black text-slate-500 uppercase mb-2">Piles – camp location → agency (received / expected)</div>
              <div className="grid sm:grid-cols-2 gap-2">
                {pileList.map((p) => {
                  const hit = last && "person" in last && last.person && last.person.campId === p.campId && last.person.agency === p.agency;
                  return (
                    <div key={p.campId + p.agency} className={`rounded-xl border-2 p-2 ${hit ? "ring-4 ring-emerald-300" : ""}`} style={{ borderColor: campColour(p.campId, campIds) }}>
                      <div className="text-xs font-black" style={{ color: campColour(p.campId, campIds) }}>{p.campName}</div>
                      <div className="text-sm font-bold text-slate-800">{p.agency}</div>
                      <div className="text-lg font-black">{p.received} <span className="text-sm text-slate-400">/ {p.expected}</span></div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl p-3">
              <div className="text-xs font-black text-slate-500 uppercase mb-2">This session</div>
              <ul className="text-xs space-y-1 max-h-60 overflow-y-auto">
                {log.map((l, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-slate-400">{dt(l.at).slice(-5)}</span>
                    <span className={l.outcome === "RECEIVED" ? "text-emerald-700 font-bold" : l.outcome === "ALREADY" ? "text-amber-700 font-bold" : "text-rose-700 font-bold"}>{l.outcome.replace("_", " ")}</span>
                    <span className="font-mono">{l.code}</span>
                    <span className="truncate min-w-0">{l.name} {l.pile ? `→ ${l.pile}` : ""}</span>
                  </li>
                ))}
                {!log.length && <li className="text-slate-400">Nothing scanned yet.</li>}
              </ul>
            </div>
          </div>
        </div>
      )}

      {state && (tab === "pending" || tab === "received") && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <select value={fCamp} onChange={(e) => setFCamp(e.target.value)} className={sel}>
              <option value="">All camp locations</option>
              {state.camps.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select value={fAgency} onChange={(e) => setFAgency(e.target.value)} className={sel}>
              <option value="">All agencies</option>
              {agencies.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <span className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, emp code, UHID, kit" className={`${sel} w-full pl-8`} />
            </span>
            <button onClick={() => exportXlsx(tab === "pending" ? pending : receivedList, tab === "pending" ? "Lab_reports_pending" : "Lab_reports_received")} className="px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold inline-flex items-center gap-1">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-1.5">Camp location</th><th>Agency</th><th>Emp code</th><th>Name</th><th>UHID</th><th>Kit</th>
                  {tab === "received" && (<><th>Received</th><th>By</th><th>Batch</th><th /></>)}
                </tr>
              </thead>
              <tbody>
                {(tab === "pending" ? pending : receivedList).map((p) => {
                  const b = state.batches.find((x) => x.id === p.batchId);
                  return (
                    <tr key={p.employeeId} className="border-b border-slate-100">
                      <td className="py-1.5 font-bold" style={{ color: campColour(p.campId, campIds) }}>{p.campName}</td>
                      <td>{p.agency}</td><td>{p.empCode}</td><td className="font-semibold">{p.name}</td><td className="font-mono">{p.uhid}</td><td className="font-mono">{p.kit}</td>
                      {tab === "received" && (
                        <>
                          <td>{dt(p.receivedAt)}</td><td>{p.receivedBy}</td><td>{b?.name}</td>
                          <td className="text-right">
                            {b?.status === "OPEN" && p.receiptId && (
                              <button
                                onClick={async () => {
                                  const why = prompt(`Undo the scan of ${p.name}? Write the reason:`);
                                  if (!why) return;
                                  const r = await undoLabReceipt(p.receiptId!, why);
                                  if (!r.success) return alert(r.error);
                                  await load();
                                }}
                                className="px-2 py-1 rounded-lg border border-amber-300 text-amber-800 inline-flex items-center gap-1"
                                aria-label="Undo scan"
                              >
                                <Undo2 className="w-3 h-3" /> Undo
                              </button>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
                {!(tab === "pending" ? pending : receivedList).length && (
                  <tr><td colSpan={10} className="py-8 text-center text-slate-400">Nobody here.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {state && tab === "batches" && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500 border-b"><th className="py-1.5">Batch</th><th>Reports</th><th>Started</th><th>By</th><th>Status</th><th /></tr></thead>
            <tbody>
              {state.batches.map((b) => (
                <tr key={b.id} className="border-b border-slate-100">
                  <td className="py-1.5 font-semibold">{b.name}</td><td>{b.count}</td><td>{dt(b.createdAt)}</td><td>{b.createdBy}</td>
                  <td>{b.status === "OPEN" ? <span className="text-emerald-700 font-bold">Open</span> : `Closed ${dt(b.closedAt)}`}</td>
                  <td className="text-right space-x-1">
                    <button onClick={() => { setPrintBatch(b.id); setTimeout(() => window.print(), 300); }} className="px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold inline-flex items-center gap-1"><Printer className="w-3 h-3" /> Print</button>
                    {b.status === "OPEN" && (
                      <button onClick={async () => { if (!confirm(`Close “${b.name}” (${b.count} reports)? No more scans can go into it.`)) return; const r = await closeLabBatch(b.id); if (!r.success) return alert(r.error); await load(); }} className="px-2 py-1 rounded-lg border border-slate-300 text-xs font-bold">Close</button>
                    )}
                  </td>
                </tr>
              ))}
              {!state.batches.length && <tr><td colSpan={6} className="py-8 text-center text-slate-400">No batches yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {printing && (
        <div id="lab-batch-print" className="hidden print:block">
          <h2 style={{ fontSize: 16, fontWeight: 900 }}>Lab report handover – {printing.name}</h2>
          <div style={{ fontSize: 11, marginBottom: 8 }}>{opts?.clients.find((c) => c.clientId === clientId)?.client} · {printRows.length} reports · started {dt(printing.createdAt)} by {printing.createdBy}</div>
          {piles(printRows.map((p) => ({ campId: p.campId, campName: p.campName, agency: p.agency, received: true }))).map((pl) => (
            <div key={pl.campId + pl.agency} style={{ marginBottom: 8 }}>
              <div style={{ fontWeight: 900, fontSize: 12 }}>{pl.campName} · {pl.agency} ({pl.received})</div>
              <table style={{ width: "100%", fontSize: 10, borderCollapse: "collapse" }}>
                <tbody>
                  {printRows.filter((p) => p.campId === pl.campId && p.agency === pl.agency).map((p) => (
                    <tr key={p.employeeId}><td style={{ border: "1px solid #999", padding: 2 }}>{p.empCode}</td><td style={{ border: "1px solid #999", padding: 2 }}>{p.name}</td><td style={{ border: "1px solid #999", padding: 2 }}>{p.uhid}</td><td style={{ border: "1px solid #999", padding: 2 }}>{p.kit}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
