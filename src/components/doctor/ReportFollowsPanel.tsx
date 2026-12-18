"use client";
// "Reports as attached" (owner 18-12-2026): Super Admin switch per camp (sign while an outside vendor's report is
// still coming) + the doctor's list of reports attached after the sign-off (not-normal ones flagged → Reviewed).
import React, { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { getReportFollowsPanel, markAfterSignoffReviewed, setReportFollows } from "@/actions/report-follows-actions";

type Panel = Awaited<ReturnType<typeof getReportFollowsPanel>>;

export function ReportFollowsButton({ campId }: { campId: string }) {
  const [data, setData] = useState<Panel | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setData(await getReportFollowsPanel(campId)), [campId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data?.success) return null;
  const on = data.stations.filter((s) => s.on);
  if (!data.canEdit && !on.length && !data.attached.length) return null;

  const toggle = async (station: string, value: boolean) => {
    const next = data.stations.filter((s) => (s.station === station ? value : s.on)).map((s) => s.station);
    if (value && !window.confirm(`Allow signing this camp while the ${data.stations.find((s) => s.station === station)?.label} report is still coming?\n\nThe summary will say "Reports as attached". The report is attached later (bulk upload / desk); a report that does not look normal is flagged here for the doctor.`)) return;
    setBusy(true);
    const r = await setReportFollows(campId, next);
    setBusy(false);
    if (!r.success) return alert(r.error);
    await load();
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold whitespace-nowrap border ${data.toReview ? "bg-rose-600 text-white border-rose-600" : on.length ? "bg-sky-50 text-sky-800 border-sky-300" : "bg-white text-slate-600 border-slate-300"}`} title="Reports as attached (vendor report follows after sign-off)">
        Reports as attached{on.length ? ` · ${on.map((s) => s.label).join(", ")}` : ""}{data.toReview ? ` · ${data.toReview} to review` : ""}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto p-4 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-black text-[#002642]">Reports as attached – this camp</h3>
              <button onClick={() => setOpen(false)} aria-label="Close" className="p-1 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-600">
              When ON for a test, the doctor can sign although that test&apos;s report is still with the vendor. The summary says <b>&quot;Reports as attached&quot;</b>.
              Upload the reports later as usual (Bulk Upload / desk) – they are added to the signed person&apos;s documents. A report that does not look normal is flagged below for the doctor.
            </p>
            <div className="flex flex-wrap gap-2">
              {data.stations.map((s) => (
                <label key={s.station} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-sm font-semibold ${s.on ? "bg-sky-50 border-sky-300 text-sky-800" : "border-slate-300 text-slate-700"} ${data.canEdit ? "cursor-pointer" : "opacity-80"}`}>
                  <input type="checkbox" checked={s.on} disabled={!data.canEdit || busy} onChange={(e) => toggle(s.station, e.target.checked)} />
                  {s.label}
                </label>
              ))}
              {!data.canEdit && <span className="text-[11px] text-slate-500 self-center">Only the Super Admin can change this.</span>}
            </div>
            <div>
              <div className="text-xs font-bold text-slate-700 mb-1">Attached after the sign-off ({data.attached.length}){data.toReview ? <span className="text-rose-700"> · {data.toReview} need review</span> : null}</div>
              {!data.attached.length ? (
                <div className="text-xs text-slate-400">None yet.</div>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b"><th className="py-1">UHID</th><th>Name</th><th>Test</th><th>Findings</th><th /></tr>
                  </thead>
                  <tbody>
                    {[...data.attached].sort((a, b) => Number(b.flagged && !b.reviewed) - Number(a.flagged && !a.reviewed)).map((a) => (
                      <tr key={a.recordId} className={`border-b border-slate-100 ${a.flagged && !a.reviewed ? "bg-rose-50" : ""}`}>
                        <td className="py-1 font-mono">{a.uhid}</td>
                        <td>{a.name}</td>
                        <td>{a.test}</td>
                        <td className={a.flagged ? "text-rose-700 font-semibold" : "text-slate-600"}>{a.findings || "–"}</td>
                        <td className="text-right">
                          {a.flagged && !a.reviewed ? (
                            <button type="button" onClick={async () => { const r = await markAfterSignoffReviewed(a.recordId); if (!r.success) return alert(r.error); await load(); }} className="px-2 py-1 rounded-lg bg-[#002642] text-white font-bold">Reviewed</button>
                          ) : a.reviewed ? <span className="text-emerald-700">✓ reviewed</span> : <span className="text-slate-400">normal</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
