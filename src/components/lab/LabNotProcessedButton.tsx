"use client";
// "Not processed" lab tests (owner 18-12-2026): per test or the whole lab, with a reason. Shown where the person's
// lab is still pending (sign-off screen, lab desk). Only the Super Admin and users given the right can mark.
import React, { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { clearLabNotProcessed, getLabTestStatesFor, markLabNotProcessed } from "@/actions/lab-not-processed-actions";

type State = Awaited<ReturnType<typeof getLabTestStatesFor>>;
const TXT = { done: "✓ result", pending: "sample collected – result pending", awaited: "interim report – final awaited", not_processed: "not processed", not_attended: "not attended (blank)" } as const;
const TONE = { done: "text-emerald-700", pending: "text-rose-700 font-bold", awaited: "text-amber-700 font-semibold", not_processed: "text-slate-600", not_attended: "text-slate-400" } as const;

export function LabNotProcessedButton({ employeeId, campId, onChanged, compact }: { employeeId: string; campId: string; onChanged?: () => void; compact?: boolean }) {
  const [data, setData] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setData(await getLabTestStatesFor(employeeId, campId)), [employeeId, campId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data?.success || !data.tests.length) return null;
  const pending = data.tests.filter((t) => t.status === "pending");
  const marked = data.tests.filter((t) => t.status === "not_processed");
  if (!pending.length && !marked.length) return null;

  const save = async () => {
    setBusy(true);
    const r = await markLabNotProcessed({ employeeId, campId, testKeys: [...pick], reason, note });
    setBusy(false);
    if (!r.success) return alert(r.error);
    setPick(new Set());
    setReason("");
    setNote("");
    await load();
    onChanged?.();
  };
  const undo = async (key: string) => {
    if (!window.confirm("Remove 'Not processed' for this test? It goes back to 'result pending'.")) return;
    const r = await clearLabNotProcessed({ employeeId, campId, testKeys: [key] });
    if (!r.success) return alert(r.error);
    await load();
    onChanged?.();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`${compact ? "px-2 py-1 text-[11px]" : "px-3 py-1.5 text-xs"} rounded-lg font-bold border ${pending.length ? "border-rose-300 text-rose-700 bg-rose-50" : "border-slate-300 text-slate-600 bg-white"}`} title="Lab tests: result pending / not processed">
        Lab {pending.length ? `pending (${pending.length})` : `not processed (${marked.length})`}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !busy && setOpen(false)}>
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-black text-[#002642]">Lab tests of this person</h3>
              <button onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              Sample collected = the test was done: it needs its <b>result</b>, or – when the lab could not run it – mark it <b>Not processed</b> with the reason (prints blank).
            </p>
            <table className="w-full text-sm">
              <tbody>
                {data.tests.map((t) => (
                  <tr key={t.key} className="border-b border-slate-100">
                    <td className="py-1.5 w-6">
                      {data.canMark && t.status === "pending" && (
                        <input type="checkbox" checked={pick.has(t.key)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(t.key); else n.delete(t.key); setPick(n); }} />
                      )}
                    </td>
                    <td className="py-1.5">{t.name} <span className="text-[10px] text-slate-400">{t.kind}</span></td>
                    <td className={`py-1.5 text-xs ${TONE[t.status]}`}>
                      {TXT[t.status]}
                      {t.status === "not_processed" && <div className="text-[11px] text-slate-500">{t.reason} · {t.by}</div>}
                    </td>
                    <td className="text-right">
                      {data.canMark && t.status === "not_processed" && <button type="button" onClick={() => undo(t.key)} className="text-[11px] text-[#008C8C] underline">undo</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.canMark ? (
              pending.length > 0 && (
                <div className="space-y-2">
                  <button type="button" onClick={() => setPick(new Set(pending.map((t) => t.key)))} className="text-xs text-[#008C8C] underline">Select all pending (whole lab)</button>
                  <select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm">
                    <option value="">Reason…</option>
                    {data.reasons.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={reason === "Other" ? "Write the reason *" : "Note (optional)"} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
                  <div className="flex justify-end">
                    <button type="button" disabled={busy || !pick.size || !reason || (reason === "Other" && note.trim().length < 3)} onClick={save} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold disabled:opacity-40">
                      Mark not processed ({pick.size})
                    </button>
                  </div>
                </div>
              )
            ) : (
              <div className="text-xs text-slate-500">Only the Super Admin, or staff given the right &quot;Mark lab not processed&quot;, can mark tests. Otherwise upload the lab result.</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
