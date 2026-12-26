"use client";
// "Final lab added – review" (owner 26-12-2026): lab reports saved after the sign-off (interim → final, or the
// first lab report) wait here; the doctor opens the report and confirms with one click. Abnormal values: tick
// "I reviewed" first. The sign-off (date, serial, validity) is kept; the person becomes printable again.
import React, { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { confirmFinalLab, getFinalLabReview } from "@/actions/final-lab-actions";
import { fileUrl } from "@/lib/upload-client";

type Data = Awaited<ReturnType<typeof getFinalLabReview>>;

export function FinalLabReviewButton({ campId }: { campId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const load = useCallback(async () => setData(await getFinalLabReview(campId)), [campId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data?.success || !data.rows.length) return null;

  const confirm = async (employeeId: string) => {
    setBusy(employeeId);
    const r = await confirmFinalLab({ employeeId, campId, reviewedAbnormal: Boolean(ticked[employeeId]) });
    setBusy("");
    if (!r.success) return alert(r.error);
    await load();
  };
  const normal = data.rows.filter((r) => !r.abnormal);
  const confirmAllNormal = async () => {
    if (!normal.length || !window.confirm(`Confirm the new lab report of ${normal.length} person(s) with all values normal?`)) return;
    for (const r of normal) {
      setBusy(r.employeeId);
      const res = await confirmFinalLab({ employeeId: r.employeeId, campId });
      if (!res.success) {
        setBusy("");
        alert(`${r.empCode ?? r.name}: ${res.error}`);
        break;
      }
    }
    setBusy("");
    await load();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border bg-amber-500 text-white border-amber-500" title="Lab reports added after sign-off – doctor to confirm">
        Final lab added – review · {data.rows.length}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[85vh] overflow-y-auto p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-black text-[#002642]">Final lab added after sign-off – {data.rows.length} to confirm</h3>
              <button onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              These people were already signed; a lab report was added later. The sign-off (exam date, serial no., valid till) stays.
              Open the report and press <b>Confirm</b>. They cannot be printed until confirmed. To change the fitness, reopen the sign-off instead.
            </p>
            {data.canConfirm && normal.length > 1 && (
              <button type="button" disabled={Boolean(busy)} onClick={confirmAllNormal} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">
                Confirm all {normal.length} with normal values
              </button>
            )}
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b"><th className="py-1">Emp code</th><th>Name</th><th>Agency</th><th>Signed</th><th>Lab added</th><th>Values</th><th /></tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.employeeId} className={`border-b border-slate-100 ${r.abnormal ? "bg-rose-50" : ""}`}>
                    <td className="py-1.5 font-mono">{r.empCode}</td>
                    <td>{r.name}{r.interim && <span className="ml-1 px-1.5 rounded bg-amber-100 text-amber-800 font-bold">interim</span>}</td>
                    <td className="text-slate-600">{r.agency ?? "–"}</td>
                    <td className="text-slate-600">{r.signedAt}</td>
                    <td className="text-slate-600">{r.labAt}</td>
                    <td className={r.abnormal ? "text-rose-700 font-semibold" : "text-emerald-700"}>{r.abnormal ? `Abnormal: ${r.abnormalKeys.join(", ") || "see report"}` : "Normal"}</td>
                    <td className="text-right whitespace-nowrap space-x-1">
                      {r.fileId && <a href={fileUrl(r.fileId)} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg border border-slate-300 font-bold">Report</a>}
                      {data.canConfirm && (
                        <>
                          {r.abnormal && (
                            <label className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                              <input type="checkbox" checked={Boolean(ticked[r.employeeId])} onChange={(e) => setTicked((t) => ({ ...t, [r.employeeId]: e.target.checked }))} /> reviewed
                            </label>
                          )}
                          <button type="button" disabled={Boolean(busy) || (r.abnormal && !ticked[r.employeeId])} onClick={() => confirm(r.employeeId)} className="px-2 py-1 rounded-lg bg-[#002642] text-white font-bold disabled:opacity-40">
                            {busy === r.employeeId ? "…" : "Confirm"}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.canConfirm && <div className="text-[11px] text-slate-500">Only the signing doctor (or Super Admin) can confirm.</div>}
          </div>
        </div>
      )}
    </>
  );
}
