"use client";
// src/components/coordinator/CampCompletionPanel.tsx — "Camp completed – data verified" sign-off.
import { useEffect, useState, useRef } from "react";
import { completeCamp, getCampCompletion, reopenCampCompletion } from "@/actions/camp-completion-actions";

type Data = NonNullable<Awaited<ReturnType<typeof getCampCompletion>>>;
const ROWS: [keyof Data["check"], string, boolean][] = [
  ["checkedIn", "Checked in", false],
  ["exited", "Exited properly", false],
  ["stillInside", "Still inside / not exited", true],
  ["escaped", "Escaped (left with stations missed)", true],
  ["reportsPending", "Reports not attached yet", true],
  ["specialistPending", "Specialist sign-offs pending", true],
  ["finalNotSigned", "Final reports not signed by Office Doctor", true],
];

export function CampCompletionPanel({ campId }: { campId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // Ignore late answers for a camp that is no longer selected.
  const current = useRef(campId);
  current.current = campId;
  const load = () => {
    const asked = campId;
    return getCampCompletion(asked).then((r) => {
      if (current.current === asked) setD(r);
    });
  };
  useEffect(() => {
    if (campId) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId]);
  if (!campId || !d) return null;

  const open = d.check.stillInside + d.check.escaped + d.check.reportsPending + d.check.specialistPending + d.check.finalNotSigned;
  const complete = async () => {
    if (open > 0 && !note.trim()) return alert("Some items are still open. Write a note explaining them.");
    if (!confirm("Sign: camp completed – data verified?")) return;
    setBusy(true);
    const r = await completeCamp({ campId, note });
    setBusy(false);
    if (!r.success) return alert(r.error || "Could not complete the camp.");
    setNote("");
    load();
  };
  const reopen = async () => {
    const reason = prompt("Reason for reopening this camp:") || "";
    if (!reason.trim()) return;
    const r = await reopenCampCompletion({ campId, reason });
    if (!r.success) return alert(r.error || "Could not reopen.");
    load();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-[#002642]">Camp completion</h2>
        {d.completed ? (
          <span className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-300 font-bold text-emerald-800">
            ✓ Completed – data verified by {d.completed.by} on {new Date(d.completed.at).toLocaleString()}
          </span>
        ) : (
          <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 font-bold text-amber-800">Not completed yet</span>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {ROWS.map(([k, label, warn]) => {
          const n = (d.completed?.snapshot as Data["check"] | null)?.[k] ?? d.check[k];
          return (
            <div key={k} className={`p-2 rounded-lg border ${warn && n > 0 ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-slate-50"}`}>
              <div className="text-lg font-black text-[#002642]">{n}</div>
              <div className="text-slate-600">{label}</div>
            </div>
          );
        })}
      </div>
      {d.completed?.note && (
        <div className="text-slate-700">
          <b>Note:</b> {d.completed.note}
        </div>
      )}
      {!d.completed && d.canComplete && (
        <div className="space-y-2">
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={open > 0 ? "Required: explain the open items (e.g. 3 X-ray reports come tomorrow from the lab)" : "Note (optional)"}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl"
          />
          <button type="button" onClick={complete} disabled={busy} className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-black disabled:opacity-50">
            {busy ? "Signing…" : "Sign: camp completed – data verified"}
          </button>
        </div>
      )}
      {d.completed && d.canReopen && (
        <button type="button" onClick={reopen} className="px-3 py-1.5 rounded-lg border border-amber-300 text-amber-900 font-bold">
          Reopen camp (Super Admin)
        </button>
      )}
    </div>
  );
}
