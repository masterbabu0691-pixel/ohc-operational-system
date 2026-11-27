"use client";
// src/app/specialist/page.tsx — Specialist sign-off queue (Pulmonologist / ENT / Cardiologist /
// Ophthalmologist / ...). Open the uploaded report, then sign: the approved signature block is
// stamped onto a copy of the report. Works on laptop and phone.
import { useEffect, useMemo, useState } from "react";
import { getSpecialistQueue, signSpecialistReport } from "@/actions/specialist-actions";
import { getMySignature } from "@/actions/signature-actions";
import { MySignatureDialog } from "@/components/doctor/MySignatureDialog";
import { fileUrl } from "@/lib/upload-client";

type Row = Awaited<ReturnType<typeof getSpecialistQueue>>[number];
const LABEL: Record<string, string> = { SPIROMETRY_PFT: "PFT", AUDIOMETRY: "Audiometry", ECG: "ECG", VISION_SCREENING: "Vision", CHEST_XRAY: "Chest X-Ray" };

export default function SpecialistPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"todo" | "done">("todo");
  const [sig, setSig] = useState<{ fileId: string | null; pendingFileId: string | null }>({ fileId: null, pendingFileId: null });
  const [showSig, setShowSig] = useState(false);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    const [q, s] = await Promise.all([getSpecialistQueue(), getMySignature()]);
    setRows(q);
    setSig(s);
    setLoading(false);
  };
  useEffect(() => {
    load();
  }, []);

  const key = (r: Row) => `${r.campId}:${r.station}:${r.employeeId}`;
  const visible = useMemo(() => rows.filter((r) => (tab === "done" ? r.signedFileId : !r.signedFileId)), [rows, tab]);
  const groups = useMemo(() => {
    const g = new Map<string, Row[]>();
    for (const r of visible) {
      const k = `${r.clientName} · ${r.campName} · ${LABEL[r.station] || r.station}`;
      g.set(k, [...(g.get(k) || []), r]);
    }
    return Array.from(g.entries());
  }, [visible]);

  const sign = async (r: Row, fileId?: string) => {
    if (!sig.fileId) {
      if (sig.pendingFileId) return alert("Your signature is waiting for Super Admin approval. You can sign once it is approved.");
      setShowSig(true);
      return;
    }
    if (r.station !== "VISION_SCREENING" && !(r.result?.files.length)) return alert("No report file yet. Ask the desk to attach the report.");
    setBusy(key(r));
    const res = await signSpecialistReport({ employeeId: r.employeeId, campId: r.campId, station: r.station, fileId, remark: remarks[key(r)] });
    setBusy(null);
    if (!res.success) return alert(res.error || "Could not sign.");
    setRows((list) => list.map((x) => (key(x) === key(r) ? { ...x, signedFileId: res.signedFileId ?? "signed", signedAt: new Date() } : x)));
  };

  const todo = rows.filter((r) => !r.signedFileId).length;
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-3 py-2 flex flex-wrap items-center gap-2">
        <h1 className="text-sm font-black text-[#002642] mr-auto">Specialist Sign-Off</h1>
        <button type="button" onClick={() => setShowSig(true)} className="px-2.5 py-1.5 border rounded-lg text-xs font-semibold">
          My signature {sig.fileId ? "✓" : sig.pendingFileId ? "(pending approval)" : "(not saved)"}
        </button>
        <div className="flex gap-1 text-xs font-bold">
          <button type="button" onClick={() => setTab("todo")} className={`px-3 py-1.5 rounded-lg ${tab === "todo" ? "bg-[#002642] text-white" : "bg-slate-100"}`}>
            To sign {todo}
          </button>
          <button type="button" onClick={() => setTab("done")} className={`px-3 py-1.5 rounded-lg ${tab === "done" ? "bg-[#002642] text-white" : "bg-slate-100"}`}>
            Signed {rows.length - todo}
          </button>
        </div>
      </div>

      <div className="p-3 max-w-5xl mx-auto space-y-3">
        {!sig.fileId && (
          <div className="p-2.5 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900">
            {sig.pendingFileId
              ? "Your signature is waiting for Super Admin approval. You can sign reports once it is approved."
              : "Save your signature first (\"My signature\"). After Super Admin approval it is stamped on every report you sign, with your name, degree, registration no. and the company name."}
          </div>
        )}
        {loading && <div className="text-center text-xs text-slate-400 py-10">Loading…</div>}
        {!loading && groups.length === 0 && (
          <div className="text-center text-xs text-slate-400 py-10">{tab === "todo" ? "Nothing to sign right now." : "No signed reports yet."}</div>
        )}
        {groups.map(([title, list]) => (
          <section key={title} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-3 py-2 bg-[#002642] text-white text-xs font-bold">
              {title} <span className="opacity-70">({list.length})</span>
            </div>
            <div className="divide-y divide-slate-100">
              {list.map((r) => (
                <div key={key(r)} className="p-3 grid grid-cols-1 md:grid-cols-[1.2fr_1.6fr_auto] gap-2 items-start text-xs">
                  <div>
                    <div className="font-bold text-[#002642]">{r.name}</div>
                    <div className="font-mono text-[11px] text-teal-700">
                      {r.uhid} · {r.empCode}
                    </div>
                  </div>
                  <div className="space-y-1">
                    {r.station === "VISION_SCREENING" ? (
                      <div className="text-slate-600">Vision values recorded by the nurse; a signed vision report is generated.</div>
                    ) : r.result ? (
                      <>
                        <div className={r.result.isAbnormal ? "font-bold text-rose-700" : "text-slate-700"}>
                          {r.result.reportStatus === "REPORT_PENDING" ? "Report not attached yet" : r.result.findings || "—"}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {r.result.files.map((f) => (
                            <a key={f.id} href={fileUrl(f.id)} target="_blank" rel="noreferrer" className="px-2 py-0.5 rounded border border-teal-200 bg-teal-50 font-semibold text-teal-800">
                              Open {f.name} ↗
                            </a>
                          ))}
                        </div>
                      </>
                    ) : null}
                    {!r.signedFileId && (
                      <input
                        value={remarks[key(r)] || ""}
                        onChange={(e) => setRemarks({ ...remarks, [key(r)]: e.target.value })}
                        placeholder="Remark (optional)"
                        className="w-full px-2 py-1 border border-slate-300 rounded-lg"
                      />
                    )}
                  </div>
                  <div className="flex md:flex-col gap-1.5 md:items-end">
                    {r.signedFileId ? (
                      <a href={fileUrl(r.signedFileId)} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold">
                        ✓ Signed – open ↗
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={busy === key(r) || (r.result?.reportStatus === "REPORT_PENDING")}
                        onClick={() => sign(r, r.result?.files[0]?.id)}
                        className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-black disabled:opacity-40"
                      >
                        {busy === key(r) ? "Signing…" : "Sign report"}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      {showSig && (
        <MySignatureDialog
          currentFileId={sig.fileId}
          pendingFileId={sig.pendingFileId}
          onClose={() => setShowSig(false)}
          onSaved={(id) => {
            setSig({ ...sig, pendingFileId: id });
            setShowSig(false);
            alert("Signature sent to Super Admin for approval.");
          }}
        />
      )}
    </div>
  );
}
