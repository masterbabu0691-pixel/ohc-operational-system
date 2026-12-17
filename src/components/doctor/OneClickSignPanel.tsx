"use client";
// One-click final sign-off of NORMAL employees (owner 16-12-2026). Counts are clickable → who; manual ones open
// in the cockpit for the doctor to verify. Super Admin keeps the list of minor flags (add / change / remove).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { X, Search, CheckCircle2, AlertTriangle, Clock, BadgeCheck, Loader2 } from "lucide-react";
import { getOneClickOverview, saveMinorFlags, signNormalReports } from "@/actions/signoff-bulk-actions";

type Overview = Awaited<ReturnType<typeof getOneClickOverview>>;
type Row = Overview["rows"][number];
type Tab = "ready" | "manual" | "not_ready" | "signed";

const TABS: { key: Tab; label: string; hint: string; tone: string; icon: React.ReactNode }[] = [
  { key: "ready", label: "Ready – normal", hint: "Sign in one click", tone: "text-emerald-700 border-emerald-300 bg-emerald-50", icon: <CheckCircle2 className="w-4 h-4" /> },
  { key: "manual", label: "Manual verify", hint: "Something abnormal", tone: "text-amber-700 border-amber-300 bg-amber-50", icon: <AlertTriangle className="w-4 h-4" /> },
  { key: "not_ready", label: "Not ready", hint: "Waiting for tests / reports", tone: "text-slate-700 border-slate-300 bg-slate-50", icon: <Clock className="w-4 h-4" /> },
  { key: "signed", label: "Signed", hint: "Already signed", tone: "text-sky-700 border-sky-300 bg-sky-50", icon: <BadgeCheck className="w-4 h-4" /> },
];
const BATCH = 15;

export function OneClickSignPanel({ campId, onClose, onOpenPatient, onSigned }: { campId: string; onClose: () => void; onOpenPatient: (employeeId: string) => void; onSigned: () => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tab>("ready");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number; ok: number; failed: { id: string; error: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [flags, setFlags] = useState<string[]>([]);
  const [newFlag, setNewFlag] = useState("");
  const [flagsDirty, setFlagsDirty] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    const d = await getOneClickOverview(campId);
    setData(d);
    setFlags(d.minorFlags);
    setFlagsDirty(false);
    setPicked(new Set(d.rows.filter((r) => r.state === "ready").map((r) => r.employeeId)));
  }, [campId]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, rows.filter((r) => r.state === t.key).length])) as Record<Tab, number>, [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => r.state === tab && (!q || `${r.uhid} ${r.empCode} ${r.name} ${r.agency} ${r.flags.join(" ")}`.toLowerCase().includes(q)));
  }, [rows, tab, search]);
  const readyPicked = rows.filter((r) => r.state === "ready" && picked.has(r.employeeId));

  const signAll = async () => {
    const ids = readyPicked.map((r) => r.employeeId);
    if (!ids.length) return;
    if (!confirm(`Sign ${ids.length} report${ids.length === 1 ? "" : "s"} as FIT with YOUR signature?\n\nFitness: FIT · remarks empty. Each one is checked again before signing; anyone not normal any more is skipped.`)) return;
    setBusy(true);
    const p = { done: 0, total: ids.length, ok: 0, failed: [] as { id: string; error: string }[] };
    setProgress({ ...p });
    for (let i = 0; i < ids.length; i += BATCH) {
      const r = await signNormalReports(campId, ids.slice(i, i + BATCH));
      if (!r.success) {
        p.failed.push(...ids.slice(i, i + BATCH).map((id) => ({ id, error: r.error || "Not signed." })));
        p.done += Math.min(BATCH, ids.length - i);
        setProgress({ ...p });
        break;
      }
      for (const x of r.results) {
        if (x.ok) p.ok += 1;
        else p.failed.push({ id: x.employeeId, error: x.error || "Not signed." });
      }
      p.done += Math.min(BATCH, ids.length - i);
      setProgress({ ...p });
      if (r.results.some((x) => !x.ok && /signature/i.test(x.error || ""))) break;
    }
    setBusy(false);
    onSigned();
    await load();
  };

  const saveFlags = async () => {
    setBusy(true);
    const r = await saveMinorFlags(flags);
    setBusy(false);
    if (!r.success) return alert(r.error);
    await load();
  };
  const addFlag = () => {
    const t = newFlag.trim();
    if (!t || flags.some((f) => f.toLowerCase() === t.toLowerCase())) return setNewFlag("");
    setFlags([...flags, t]);
    setNewFlag("");
    setFlagsDirty(true);
  };
  const nameOf = (id: string) => rows.find((r) => r.employeeId === id);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-stretch justify-center p-2 sm:p-6" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-5xl flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
          <div>
            <h2 className="text-base font-black text-[#002642]">Sign normal reports</h2>
            <p className="text-xs text-slate-500">Normal = every test done, nothing abnormal{flags.length ? " except the minor flags below" : ""}. Signed as <b>FIT</b>, remarks empty, with your signature.</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        {!data ? (
          <div className="p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Checking every employee of this camp…
          </div>
        ) : !data.success ? (
          <div className="p-6 text-sm text-rose-700">{data.error}</div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3">
              {TABS.map((t) => (
                <button key={t.key} onClick={() => setTab(t.key)} className={`text-left border rounded-xl px-3 py-2 transition ${t.tone} ${tab === t.key ? "ring-2 ring-[#002642]/30" : "opacity-80 hover:opacity-100"}`}>
                  <div className="flex items-center gap-1.5 text-xs font-bold">{t.icon}{t.label}</div>
                  <div className="text-2xl font-black">{counts[t.key]}</div>
                  <div className="text-[11px]">{t.hint}</div>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-slate-400" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, emp code, UHID, agency, flag" className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-xl text-sm" />
              </div>
              {tab === "ready" && data.canSign && (
                <button onClick={signAll} disabled={busy || !readyPicked.length} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-40 inline-flex items-center gap-1.5">
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Sign {readyPicked.length} as FIT
                </button>
              )}
              {tab === "ready" && !data.canSign && <span className="text-xs text-slate-500">Only an office doctor can sign.</span>}
            </div>

            {progress && (
              <div className="mx-3 mb-2 p-2 rounded-xl border border-slate-200 text-xs space-y-1">
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
                </div>
                <div>
                  <b>{progress.ok}</b> signed of {progress.total}
                  {busy ? " – signing…" : ""}
                  {progress.failed.length ? <span className="text-rose-700"> · {progress.failed.length} not signed</span> : null}
                </div>
                {!busy && progress.failed.length > 0 && (
                  <ul className="max-h-24 overflow-y-auto text-rose-700">
                    {progress.failed.map((f) => (
                      <li key={f.id}>{nameOf(f.id)?.name ?? f.id}: {f.error}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto px-3">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-slate-500 border-b">
                    {tab === "ready" && (
                      <th className="py-1.5 w-8">
                        <input type="checkbox" checked={shown.length > 0 && shown.every((r) => picked.has(r.employeeId))} onChange={(e) => { const n = new Set(picked); shown.forEach((r) => (e.target.checked ? n.add(r.employeeId) : n.delete(r.employeeId))); setPicked(n); }} />
                      </th>
                    )}
                    <th className="py-1.5">UHID</th>
                    <th>Emp code</th>
                    <th>Name</th>
                    <th>Agency</th>
                    <th>{tab === "not_ready" ? "Waiting for" : "Flags"}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r: Row) => (
                    <tr key={r.employeeId} className="border-b border-slate-100">
                      {tab === "ready" && (
                        <td className="py-1.5">
                          <input type="checkbox" checked={picked.has(r.employeeId)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.employeeId); else n.delete(r.employeeId); setPicked(n); }} />
                        </td>
                      )}
                      <td className="py-1.5 font-mono">{r.uhid}</td>
                      <td>{r.empCode}</td>
                      <td className="font-semibold">{r.name}</td>
                      <td className="text-slate-500">{r.agency}</td>
                      <td>
                        {tab === "not_ready" ? (
                          <span className="text-slate-600">{r.waiting.join(" · ")}</span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {r.flags.map((f) => (
                              <span key={f} className={`px-1.5 py-0.5 rounded-full border ${r.majorFlags.includes(f) ? "border-amber-300 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-600"}`} title={r.majorFlags.includes(f) ? "Needs the doctor" : "Minor flag (allowed)"}>{f}</span>
                            ))}
                            {!r.flags.length && !r.blanks.length && <span className="text-slate-400">–</span>}
                            {r.blanks.length > 0 && <span className="text-slate-500" title="Client allows signing with tests not done – these print blank">Blank: {r.blanks.join(", ")}</span>}
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        {tab !== "signed" && (
                          <button onClick={() => { onOpenPatient(r.employeeId); onClose(); }} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold">Open</button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!shown.length && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">Nobody here.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="border-t border-slate-200 p-3 text-xs space-y-2 bg-slate-50">
              <div className="font-bold text-slate-700">Minor flags – still allowed for one-click FIT {data.canEditFlags ? "(Super Admin: add, change, remove)" : "(set by Super Admin)"}</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {flags.map((f, i) => (
                  <span key={f} className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-white border border-slate-300">
                    {data.canEditFlags ? (
                      <input value={f} onChange={(e) => { const n = [...flags]; n[i] = e.target.value; setFlags(n); setFlagsDirty(true); }} className="bg-transparent w-28 outline-none" />
                    ) : (
                      f
                    )}
                    {data.canEditFlags && (
                      <button onClick={() => { setFlags(flags.filter((_, j) => j !== i)); setFlagsDirty(true); }} aria-label={`Remove ${f}`} className="text-slate-400 hover:text-rose-600">
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
                {!flags.length && <span className="text-slate-500">None – only fully normal employees are signed in one click.</span>}
                {data.canEditFlags && (
                  <>
                    <input list="minor-flag-suggestions" value={newFlag} onChange={(e) => setNewFlag(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addFlag()} placeholder="Add a flag (e.g. BMI)" className="px-2 py-1 border border-slate-300 rounded-lg w-44" />
                    <datalist id="minor-flag-suggestions">
                      {data.suggestions.filter((s) => !flags.includes(s)).map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                    <button onClick={addFlag} className="px-2 py-1 rounded-lg border border-slate-300 font-semibold">Add</button>
                    <button onClick={saveFlags} disabled={!flagsDirty || busy} className="px-3 py-1 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-40">Save flags</button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
