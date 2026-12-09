"use client";
// Camp-day powers (owner 09-12-2026). Super Admin: pre-approve extra tests and "move a test to its own desk" for this
// camp. Coordinator: use only what is approved (works on the camp laptop too). Everything done is listed below.
import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Split } from "lucide-react";
import { getCampPowers, setCampPowers, splitCampTest } from "@/actions/camp-powers-actions";

type Data = Extract<Awaited<ReturnType<typeof getCampPowers>>, { success: true }>;

export function CampPowersPanel({ campId }: { campId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [extra, setExtra] = useState<string[]>([]);
  const [splits, setSplits] = useState<{ from: string; to: string }[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [open, setOpen] = useState(false);

  const load = async () => {
    if (!campId) return;
    const r = await getCampPowers(campId);
    if (!r.success) return setErr(r.error);
    setErr("");
    setD(r);
    setExtra(r.extraTests);
    setSplits(r.splits);
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId]);

  const name = useMemo(() => new Map((d?.catalogue ?? []).map((s) => [s.id, s.name])), [d]);
  const stationOf = useMemo(() => new Map((d?.catalogue ?? []).map((s) => [s.id, s.station])), [d]);
  if (!campId) return null;
  if (err) return <div className="text-xs text-rose-700">{err}</div>;
  if (!d) return null;

  const campIds = new Set(d.campTests.map((s) => s.id));
  const isActive = (s: { from: string; to: string }) => d.active.some((a) => a.from === s.from && a.to === s.to);
  const notInCamp = d.catalogue.filter((s) => !campIds.has(s.id)).sort((a, b) => a.name.localeCompare(b.name));
  const toChoices = d.catalogue.filter((s) => s.id !== from && s.station !== stationOf.get(from)).sort((a, b) => a.name.localeCompare(b.name));

  const save = async () => {
    setBusy(true);
    setMsg("");
    const r = await setCampPowers({ campId, extraTests: extra, splits });
    setBusy(false);
    setMsg(r.success ? "Saved. The coordinator can use these on camp day (also on the camp laptop – move the camp there after saving)." : r.error);
    if (r.success) load();
  };
  const doSplit = async (s: { from: string; to: string }) => {
    if (!window.confirm(`Move "${name.get(s.from)}" to its own desk "${name.get(s.to)}"?\n\n• People still waiting go to the new desk\n• Reception gives the new desk to everyone checked in from now on\n• Anyone already done keeps their result\n\nThis is logged for Super Admin.`)) return;
    setBusy(true);
    setMsg("");
    const r = await splitCampTest({ campId, ...s });
    setBusy(false);
    setMsg(r.success ? (r.already ? "Already moved." : `Done: ${r.moved} people moved to ${r.toName}${r.alreadyDone ? ` · ${r.alreadyDone} already done (kept)` : ""}.`) : r.error);
    if (r.success) load();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between text-left">
        <span className="font-black text-[#002642] text-sm flex items-center gap-2">
          <Split className="w-4 h-4" /> Camp-day powers (long queue / missing test)
        </span>
        <span className="text-xs text-slate-500">{d.splits.length} desk move(s) · {d.extraTests.length} extra test(s) approved {open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <>
          {/* coordinator + super admin: use approved moves */}
          <div className="space-y-1.5">
            <div className="text-xs font-bold text-slate-700">Move a test to its own desk</div>
            {d.splits.length === 0 && <div className="text-xs text-slate-500">Nothing approved for this camp{d.canEdit ? " – add below." : " – ask Super Admin before the camp."}</div>}
            {d.splits.map((s) => (
              <div key={`${s.from}-${s.to}`} className="flex flex-wrap items-center gap-2 text-xs p-2 rounded-lg border border-slate-200">
                <span className="flex-1 font-semibold">
                  {name.get(s.from) ?? s.from} → own desk <b>{name.get(s.to) ?? s.to}</b>
                </span>
                {isActive(s) ? (
                  <span className="px-2 py-1 rounded-md bg-emerald-100 text-emerald-800 font-bold">Moved ✓</span>
                ) : (
                  <button disabled={busy} onClick={() => doSplit(s)} className="px-3 py-1.5 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-50">
                    Move now
                  </button>
                )}
                {d.canEdit && !isActive(s) && (
                  <button onClick={() => setSplits((x) => x.filter((y) => !(y.from === s.from && y.to === s.to)))} className="text-rose-700 underline">
                    remove
                  </button>
                )}
              </div>
            ))}
          </div>
          {!d.canEdit && d.extraTests.length > 0 && (
            <div className="text-xs">
              <span className="font-bold text-slate-700">Extra tests you may add (Reception check-in / person&apos;s tests):</span> {d.extraTests.map((id) => name.get(id) ?? id).join(", ")}
            </div>
          )}

          {/* super admin: pre-approve */}
          {d.canEdit && (
            <div className="space-y-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-xs font-black text-[#002642]">Super Admin – pre-approve for this camp</div>
              <div className="flex flex-wrap items-end gap-2 text-xs">
                <label className="space-y-1">
                  <span className="block font-semibold text-slate-600">Test (in this camp)</span>
                  <select value={from} onChange={(e) => { setFrom(e.target.value); setTo(""); }} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                    <option value="">Choose…</option>
                    {d.campTests.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block font-semibold text-slate-600">moves to own desk</span>
                  <select value={to} onChange={(e) => setTo(e.target.value)} disabled={!from} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white">
                    <option value="">Choose…</option>
                    {toChoices.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={!from || !to}
                  onClick={() => { setSplits((x) => (x.some((y) => y.from === from && y.to === to) ? x : [...x, { from, to }])); setFrom(""); setTo(""); }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold disabled:opacity-40"
                >
                  Add move
                </button>
              </div>
              <div className="text-xs font-semibold text-slate-600">Extra tests the coordinator may add (not in this camp):</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1 max-h-40 overflow-y-auto text-[11px]">
                {notInCamp.map((s) => (
                  <label key={s.id} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={extra.includes(s.id)} onChange={() => setExtra((x) => (x.includes(s.id) ? x.filter((y) => y !== s.id) : [...x, s.id]))} />
                    <span className="truncate">{s.name}</span>
                  </label>
                ))}
              </div>
              <button disabled={busy} onClick={save} className="px-4 py-2 rounded-xl bg-[#008C8C] text-white text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5">
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save pre-approval
              </button>
            </div>
          )}
          {msg && <div className="text-xs font-bold text-[#002642]">{msg}</div>}

          {d.log.length > 0 && (
            <div className="text-[11px] space-y-0.5 max-h-40 overflow-y-auto">
              <div className="font-bold text-slate-700">Done on camp day (for Super Admin review)</div>
              {d.log.slice(0, 100).map((l, i) => (
                <div key={i} className="text-slate-600">
                  {new Date(l.at).toLocaleString("en-IN")} · {l.by ?? "?"} · {l.action === "ADD" ? "added" : "removed"} {name.get(l.serviceId) ?? l.serviceId}
                  {l.isExtra ? " (EXTRA)" : ""} – {l.reason}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
