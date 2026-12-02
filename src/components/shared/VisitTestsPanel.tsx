// src/components/shared/VisitTestsPanel.tsx
// "Tests for this person" (owner 02-12-2026): see the person's tests, add or remove one with a reason.
// Used by the Coordinator, Super Admin and doctors (and Reception within 15 minutes of check-in) – the server
// checks who may change what. Tests added outside the client's plan are marked EXTRA (billed separately).
"use client";

import React, { useEffect, useState } from "react";
import { ListChecks, Minus, Plus } from "lucide-react";
import { changeVisitTest, getVisitTestPanel } from "@/actions/visit-test-actions";
import { notify } from "@/lib/notify";

type Panel = Awaited<ReturnType<typeof getVisitTestPanel>>;

export function VisitTestsPanel({ employeeId, campId, onChanged, compact }: { employeeId: string; campId: string; onChanged?: () => void; compact?: boolean }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [open, setOpen] = useState(!compact);
  const [pick, setPick] = useState<{ id: string; name: string; action: "ADD" | "REMOVE" } | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [showOthers, setShowOthers] = useState(false);

  const load = async () => setPanel(await getVisitTestPanel(employeeId, campId));
  useEffect(() => {
    if (open && employeeId && campId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employeeId, campId]);

  const save = async () => {
    if (!pick) return;
    setBusy(true);
    const r = await changeVisitTest({ employeeId, campId, serviceId: pick.id, action: pick.action, reason });
    setBusy(false);
    if (!r.success) return alert(r.error);
    notify(`${pick.name} ${pick.action === "ADD" ? "added" : "removed"}${r.extra ? " (EXTRA – not in the client's plan)" : ""}.`, { title: "Tests updated", scrollTop: false });
    setPick(null);
    setReason("");
    await load();
    onChanged?.();
  };

  const tests = panel?.tests ?? [];
  const mine = tests.filter((t) => t.has);
  const addable = tests.filter((t) => !t.has && (showOthers || t.inPackage));

  return (
    <div className="rounded-2xl border border-slate-200 bg-white">
      <button type="button" onClick={() => setOpen(!open)} className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-bold text-[#002642]">
        <span className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-[#008C8C]" /> Tests for this person {panel ? `(${mine.length})` : ""}
        </span>
        <span className="text-xs text-[#008C8C]">{open ? "Hide" : "Show / change"}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3">
          {panel?.error && <p className="text-xs text-rose-700">{panel.error}</p>}
          <div className="flex flex-wrap gap-1.5">
            {mine.map((t) => (
              <span key={t.id} className={`inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full text-xs font-semibold border ${t.extra ? "bg-rose-50 border-rose-200 text-rose-800" : "bg-teal-50 border-teal-200 text-teal-900"}`}>
                {t.name}
                {t.extra && <b className="text-[9px]">EXTRA</b>}
                {t.done ? (
                  <span className="text-[10px] text-emerald-700 font-bold px-1">✓ done</span>
                ) : (
                  <button type="button" title="Remove" onClick={() => setPick({ id: t.id, name: t.name, action: "REMOVE" })} className="w-5 h-5 rounded-full hover:bg-white flex items-center justify-center">
                    <Minus className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
            {mine.length === 0 && panel && <span className="text-xs text-slate-400">No tests.</span>}
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Add a test</span>
              <label className="text-[11px] text-slate-500 flex items-center gap-1">
                <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} /> also tests outside the package
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {addable.map((t) => (
                <button key={t.id} type="button" onClick={() => setPick({ id: t.id, name: t.name, action: "ADD" })} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border border-dashed border-slate-300 text-slate-600 hover:border-teal-400">
                  <Plus className="w-3 h-3" /> {t.name}
                  {t.selectedOnly && <span className="text-[9px] text-amber-700">selected only</span>}
                  {!t.inPackage && <span className="text-[9px] text-slate-400">not in package</span>}
                </button>
              ))}
              {addable.length === 0 && <span className="text-xs text-slate-400">Nothing to add.</span>}
            </div>
          </div>
          {pick && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="text-sm font-bold text-[#002642]">
                {pick.action === "ADD" ? "Add" : "Remove"} {pick.name}
              </div>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required) – e.g. doctor advised, client request" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
              <div className="flex gap-2">
                <button type="button" disabled={busy || !reason.trim()} onClick={save} className="px-3 py-2 rounded-xl bg-[#002642] text-white text-xs font-bold disabled:opacity-40">
                  {busy ? "Saving…" : "Confirm"}
                </button>
                <button type="button" onClick={() => setPick(null)} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold">
                  Cancel
                </button>
              </div>
            </div>
          )}
          {panel?.log && panel.log.length > 0 && (
            <details className="text-[11px] text-slate-500">
              <summary className="cursor-pointer font-bold">Change history ({panel.log.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {panel.log.map((l, i) => (
                  <li key={i}>
                    {new Date(l.at).toLocaleString("en-IN")} – {l.action === "ADD" ? "added" : "removed"} {tests.find((t) => t.id === l.serviceId)?.name ?? l.serviceId}
                    {l.isExtra ? " (extra)" : ""} by {l.byName} [{l.source.toLowerCase()}]{l.reason ? `: ${l.reason}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
