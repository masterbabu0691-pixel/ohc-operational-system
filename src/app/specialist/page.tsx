"use client";
// src/app/specialist/page.tsx — Specialist sign-off (Pulmonologist / ENT / Cardiologist / Ophthalmologist / ...).
// Owner decisions 30-11-2026: choose client + camp, search, open the report INSIDE the page with Sign under it,
// Back / Next to move through patients fast, "My signature" in a ⚙ settings menu (all screen sizes).
// The approved signature block is stamped onto a copy of the report. Works on laptop and phone.
import { useEffect, useMemo, useState } from "react";
import { getSpecialistQueue, signSpecialistReport } from "@/actions/specialist-actions";
import { getMySignature } from "@/actions/signature-actions";
import { MySignatureDialog } from "@/components/doctor/MySignatureDialog";
import { ReportViewer } from "@/components/shared/ReportViewer";
import { fileUrl } from "@/lib/upload-client";
import { ChevronLeft, ChevronRight, Settings, X } from "lucide-react";

import { useLiveRefresh } from "@/lib/use-live-refresh";
type Row = Awaited<ReturnType<typeof getSpecialistQueue>>[number];
const LABEL: Record<string, string> = { SPIROMETRY_PFT: "PFT", AUDIOMETRY: "Audiometry", ECG: "ECG", VISION_SCREENING: "Vision", CHEST_XRAY: "Chest X-Ray" };
const selectCls = "px-2 py-1.5 border border-slate-300 rounded-lg text-xs bg-white text-slate-900 max-w-[12rem]";

export default function SpecialistPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"todo" | "done">("todo");
  const [sig, setSig] = useState<{ fileId: string | null; pendingFileId: string | null }>({ fileId: null, pendingFileId: null });
  const [showSig, setShowSig] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [client, setClient] = useState("");
  const [campId, setCampId] = useState("");
  const [search, setSearch] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [fileIdx, setFileIdx] = useState(0);

  const load = async (o?: { silent?: boolean }) => {
    if (o?.silent) {
      // owner 16-12-2026: the signature status is re-read too – after Super Admin approval the open page
      // (installed app, no reload button) could otherwise keep saying "waiting for approval".
      const [q2, s2] = await Promise.all([getSpecialistQueue(), getMySignature()]);
      setRows(q2);
      setSig(s2);
      return;
    }
    setLoading(true);
    const [q, s] = await Promise.all([getSpecialistQueue(), getMySignature()]);
    setRows(q);
    setSig(s);
    setLoading(false);
  };
  // Live list: reports waiting for my signature show up by themselves.
  useLiveRefresh(load, { paused: Boolean(busy) });

  useEffect(() => {
    load();
  }, []);

  const key = (r: Row) => `${r.campId}:${r.station}:${r.employeeId}`;
  const clients = useMemo(() => Array.from(new Set(rows.map((r) => r.clientName))).sort(), [rows]);
  const campsOfClient = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (!client || r.clientName === client) m.set(r.campId, r.campName);
    return Array.from(m.entries());
  }, [rows, client]);
  const term = search.trim().toLowerCase();
  const inScope = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!client || r.clientName === client) &&
          (!campId || r.campId === campId) &&
          (!term || [r.name, r.uhid, r.empCode].some((v) => String(v ?? "").toLowerCase().includes(term)))
      ),
    [rows, client, campId, term]
  );
  const visible = useMemo(() => inScope.filter((r) => (tab === "done" ? r.signedFileId : !r.signedFileId)), [inScope, tab]);
  const todo = inScope.filter((r) => !r.signedFileId).length;
  const groups = useMemo(() => {
    const g = new Map<string, Row[]>();
    for (const r of visible) {
      const k = `${r.clientName} · ${r.campName} · ${LABEL[r.station] || r.label || r.station}`;
      g.set(k, [...(g.get(k) || []), r]);
    }
    return Array.from(g.entries());
  }, [visible]);
  const ordered = useMemo(() => groups.flatMap(([, list]) => list), [groups]);
  const openIndex = openKey ? ordered.findIndex((r) => key(r) === openKey) : -1;
  // The open patient stays shown even after signing (it leaves the "To sign" list).
  const open = openKey ? rows.find((r) => key(r) === openKey) ?? null : null;

  const openRow = (r: Row | undefined) => {
    setOpenKey(r ? key(r) : null);
    setFileIdx(0);
  };
  const go = (step: 1 | -1) => {
    if (!ordered.length) return;
    const from = openIndex === -1 ? (step === 1 ? -1 : ordered.length) : openIndex;
    openRow(ordered[from + step]);
  };

  // Owner 14-12-2026: bulk sign – reports that can be signed without opening (file attached, or a generated page).
  const ready = (r: Row) =>
    !r.signedFileId && (r.station === "VISION_SCREENING" || Boolean(r.result?.generated) || (Boolean(r.result?.files.length) && r.result?.reportStatus !== "REPORT_PENDING"));
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: string[] } | null>(null);
  const signMany = async (list: Row[]) => {
    const go = list.filter(ready);
    if (!go.length) return alert("Nothing ready to sign here (reports without a file are skipped).");
    if (!sig.fileId) {
      const fresh = await getMySignature(); // maybe approved a moment ago
      setSig(fresh);
      if (!fresh.fileId) return alert(fresh.pendingFileId ? "Your signature is waiting for Super Admin approval." : "Save your signature first (⚙ → My signature).");
    }
    if (!window.confirm(`Sign ${go.length} report(s) at once?

Your signature, name, degree and registration no. are stamped on each one. Reports without a file are skipped.`)) return;
    setBulk({ done: 0, total: go.length, failed: [] });
    const failed: string[] = [];
    for (let i = 0; i < go.length; i++) {
      const r = go[i];
      const res = await signSpecialistReport({ employeeId: r.employeeId, campId: r.campId, station: r.station, fileId: r.result?.files[0]?.id, remark: remarks[key(r)] }).catch((e) => ({ success: false, error: String(e) }));
      if (!res.success) failed.push(`${r.empCode} ${r.name}: ${"error" in res ? res.error : "not signed"}`);
      setBulk({ done: i + 1, total: go.length, failed: [...failed] });
    }
    await load({ silent: true });
  };

  const sign = async (r: Row, fileId?: string) => {
    if (!sig.fileId) {
      // maybe approved a moment ago – ask the server before refusing
      const fresh = await getMySignature();
      setSig(fresh);
      if (!fresh.fileId) {
        if (fresh.pendingFileId) return alert("Your signature is waiting for Super Admin approval. You can sign once it is approved.");
        setShowSig(true);
        return;
      }
    }
    if (r.station !== "VISION_SCREENING" && !r.result?.generated && !r.result?.files.length) return alert("No report file yet. Ask the desk to attach the report.");
    setBusy(key(r));
    const res = await signSpecialistReport({ employeeId: r.employeeId, campId: r.campId, station: r.station, fileId, remark: remarks[key(r)] });
    setBusy(null);
    if (!res.success) return alert(res.error || "Could not sign.");
    // Next unsigned patient opens straight away (working fast).
    const next = ordered.slice(Math.max(openIndex, 0) + 1).find((x) => !x.signedFileId && key(x) !== key(r));
    setRows((list) => list.map((x) => (key(x) === key(r) ? { ...x, signedFileId: res.signedFileId ?? "signed", signedAt: new Date() } : x)));
    if (openKey) openRow(next);
  };

  const sigLabel = sig.fileId ? "✓ approved" : sig.pendingFileId ? "waiting for approval" : "not saved";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="sticky top-0 z-20 bg-white border-b border-slate-200 px-3 py-2 space-y-2">
        <div className="flex items-center gap-2">
          <h1 className="text-sm font-black text-[#002642] mr-auto">Specialist Sign-Off</h1>
          <div className="flex gap-1 text-xs font-bold">
            <button type="button" onClick={() => setTab("todo")} className={`px-3 py-1.5 rounded-lg ${tab === "todo" ? "bg-[#002642] text-white" : "bg-slate-100"}`}>
              To sign {todo}
            </button>
            <button type="button" onClick={() => setTab("done")} className={`px-3 py-1.5 rounded-lg ${tab === "done" ? "bg-[#002642] text-white" : "bg-slate-100"}`}>
              Signed {inScope.length - todo}
            </button>
          </div>
          <div className="relative">
            <button type="button" onClick={() => setMenuOpen(!menuOpen)} className="p-2 border border-slate-300 rounded-lg" aria-label="Settings">
              <Settings className="w-4 h-4 text-slate-700" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 mt-1 w-60 bg-white border border-slate-200 rounded-xl shadow-lg p-1 z-30">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowSig(true);
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 text-xs"
                >
                  <div className="font-bold text-slate-900">My signature</div>
                  <div className="text-slate-500">{sigLabel}</div>
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={client}
            onChange={(e) => {
              setClient(e.target.value);
              setCampId("");
            }}
            className={selectCls}
          >
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select value={campId} onChange={(e) => setCampId(e.target.value)} className={selectCls}>
            <option value="">All camps</option>
            {campsOfClient.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name / UHID / Emp ID"
            className="flex-1 min-w-[10rem] px-3 py-1.5 border border-slate-300 rounded-lg text-xs text-slate-900 bg-white"
          />
        </div>
      </div>

      <div className="p-3 max-w-5xl mx-auto space-y-3">
        {!sig.fileId && (
          <div className="p-2.5 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900">
            {sig.pendingFileId
              ? "Your signature is waiting for Super Admin approval. You can sign reports once it is approved."
              : 'Save your signature first (⚙ → "My signature"). After Super Admin approval it is stamped on every report you sign, with your name, degree, registration no. and the company name.'}
          </div>
        )}
        {bulk && (
          <div className={`p-2.5 rounded-xl border text-xs font-bold ${bulk.done < bulk.total ? "border-sky-300 bg-sky-50 text-sky-900" : bulk.failed.length ? "border-amber-300 bg-amber-50 text-amber-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>
            {bulk.done < bulk.total ? `Signing ${bulk.done} / ${bulk.total}… keep this screen open.` : `Signed ${bulk.total - bulk.failed.length} of ${bulk.total}.`}
            {bulk.failed.length > 0 && <div className="mt-1 font-semibold">Not signed: {bulk.failed.slice(0, 10).join(" · ")}</div>}
            {bulk.done >= bulk.total && (
              <button type="button" onClick={() => setBulk(null)} className="ml-2 underline">Close</button>
            )}
          </div>
        )}
        {loading && <div className="text-center text-xs text-slate-400 py-10">Loading…</div>}
        {!loading && groups.length === 0 && (
          <div className="text-center text-xs text-slate-400 py-10">
            {term ? "Nobody matches the search." : tab === "todo" ? "Nothing to sign right now." : "No signed reports yet."}
            {!term && tab === "todo" && rows.length === 0 && (
              <div className="mt-2 text-[11px] text-slate-500 max-w-md mx-auto">
                Reports appear here only for camps where you are chosen as the doctor: Super Admin → Client Manager → client → “Specialist sign-off” (or the camp&apos;s specialist settings). Choosing your specialty for a test alone is not enough.
              </div>
            )}
          </div>
        )}
        {groups.map(([title, list]) => (
          <section key={title} className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-3 py-2 bg-[#002642] text-white text-xs font-bold flex items-center gap-2">
              <span className="mr-auto">
                {title} <span className="opacity-70">({list.length})</span>
              </span>
              {tab === "todo" && list.some(ready) && (
                <button type="button" disabled={Boolean(bulk && bulk.done < bulk.total)} onClick={() => signMany(list)} className="px-2.5 py-1 rounded-lg bg-emerald-500 text-white font-black disabled:opacity-50">
                  Sign all ready ({list.filter(ready).length})
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {list.map((r) => (
                <button
                  type="button"
                  key={key(r)}
                  onClick={() => openRow(r)}
                  className="w-full text-left p-3 flex items-center justify-between gap-2 text-xs hover:bg-slate-50"
                >
                  <div>
                    <div className="font-bold text-[#002642]">{r.name}</div>
                    <div className="font-mono text-[11px] text-teal-700">
                      {r.uhid} · {r.empCode}
                    </div>
                    {r.result && (
                      <div className={r.result.isAbnormal ? "font-bold text-rose-700" : "text-slate-600"}>
                        {r.result.reportStatus === "REPORT_PENDING" && !r.result.generated ? "Report not attached yet" : r.result.findings || (r.result.generated ? "Report page is made from the recorded values" : "—")}
                      </div>
                    )}
                  </div>
                  <span className={`shrink-0 px-3 py-1.5 rounded-lg font-bold ${r.signedFileId ? "bg-emerald-50 text-emerald-800 border border-emerald-300" : "bg-emerald-600 text-white"}`}>
                    {r.signedFileId ? "✓ Signed" : "Open & sign"}
                  </span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>

      {/* Report viewer: report inside the page, Sign under it, Back / Next */}
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-100 flex flex-col">
          <div className="bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-2">
            <button type="button" onClick={() => openRow(undefined)} className="p-2 rounded-lg border border-slate-300" aria-label="Close">
              <X className="w-4 h-4" />
            </button>
            <div className="min-w-0 mr-auto">
              <div className="text-sm font-black text-[#002642] truncate">{open.name}</div>
              <div className="text-[11px] font-mono text-teal-700 truncate">
                {open.uhid} · {LABEL[open.station] || open.label || open.station} · {open.campName}
              </div>
            </div>
            <span className="text-[11px] text-slate-500 shrink-0">{openIndex >= 0 ? `${openIndex + 1} / ${ordered.length}` : ""}</span>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            <div className="max-w-4xl mx-auto space-y-2">
              {open.result && (
                <div className={`text-xs ${open.result.isAbnormal ? "font-bold text-rose-700" : "text-slate-700"}`}>
                  Findings: {open.result.findings || "—"}
                </div>
              )}
              {open.result?.generated && (
                <div className="bg-white border rounded-xl p-3 space-y-1">
                  <div className="text-xs font-black text-[#002642]">{open.result.generated.title}</div>
                  <table className="w-full text-xs">
                    <tbody>
                      {open.result.generated.rows.map((r) => (
                        <tr key={r.label} className="border-b border-slate-100">
                          <td className="py-1 pr-2 font-semibold text-slate-700">{r.label}</td>
                          <td className={`py-1 ${r.abnormal ? "font-bold text-rose-700" : "text-slate-900"}`}>{r.value || "–"}{r.abnormal ? " · abnormal" : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="text-[11px] text-slate-500">A signed report page is made from these values when you sign{open.result.files.length ? "; the machine reading below is attached behind it." : "."}</div>
                  <a
                    href={`/api/specialist/preview?campId=${encodeURIComponent(open.campId)}&employeeId=${encodeURIComponent(open.employeeId)}&station=${encodeURIComponent(open.station)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block mt-1 px-3 py-1.5 rounded-lg border border-[#002642] text-[#002642] text-xs font-black"
                  >
                    👁 Preview the report page (before signing)
                  </a>
                </div>
              )}
              {open.station === "VISION_SCREENING" ? null : open.result?.files.length ? (
                <>
                  {open.result.files.length > 1 && (
                    <div className="flex flex-wrap gap-1">
                      {open.result.files.map((f, i) => (
                        <button
                          type="button"
                          key={f.id}
                          onClick={() => setFileIdx(i)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold border ${i === fileIdx ? "bg-[#002642] text-white" : "bg-white text-slate-700"}`}
                        >
                          {f.name}
                        </button>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const f = open.result.files[Math.min(fileIdx, open.result.files.length - 1)];
                    return <ReportViewer key={f.id} fileId={f.id} name={f.name} mimeType={f.mimeType} />;
                  })()}
                </>
              ) : open.result?.generated ? null : (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">No report file yet. Ask the desk to attach the report.</div>
              )}
            </div>
          </div>

          <div className="bg-white border-t border-slate-200 p-3">
            <div className="max-w-4xl mx-auto space-y-2">
              {open.signedFileId ? (
                <a href={fileUrl(open.signedFileId)} target="_blank" rel="noreferrer" className="block text-center px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs font-bold">
                  ✓ Signed – open signed copy ↗
                </a>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={remarks[key(open)] || ""}
                    onChange={(e) => setRemarks({ ...remarks, [key(open)]: e.target.value })}
                    placeholder="Remark (optional)"
                    className="flex-1 px-3 py-2 border border-slate-300 rounded-lg text-xs text-slate-900"
                  />
                  <button
                    type="button"
                    disabled={busy === key(open) || (open.result?.reportStatus === "REPORT_PENDING" && !open.result?.generated)}
                    onClick={() => sign(open, open.result?.files[Math.min(fileIdx, (open.result?.files.length || 1) - 1)]?.id)}
                    className="px-6 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-black disabled:opacity-40"
                  >
                    {busy === key(open) ? "Signing…" : "Sign report"}
                  </button>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => go(-1)}
                  disabled={openIndex <= 0}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 flex items-center justify-center gap-1 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" /> Back
                </button>
                <button
                  type="button"
                  onClick={() => go(1)}
                  disabled={openIndex === -1 ? !ordered.length : openIndex >= ordered.length - 1}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-800 flex items-center justify-center gap-1 disabled:opacity-40"
                >
                  Next <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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
