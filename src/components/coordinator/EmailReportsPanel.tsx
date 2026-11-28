// src/components/coordinator/EmailReportsPanel.tsx
// "Email reports to client": Excel attached + secure link (always the latest signed reports), "Send update"
// for reports signed later, recipients from Client Manager (editable), full log of emails and links.
"use client";

import React, { useEffect, useRef, useState } from "react";
import { getCampEmailPanel, revokeReportLink, sendCampReportsEmail } from "@/actions/email-actions";

type Panel = Extract<Awaited<ReturnType<typeof getCampEmailPanel>>, { ok: true }>;
const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const STATUS: Record<string, { text: string; cls: string }> = {
  SENT: { text: "Sent", cls: "bg-emerald-100 text-emerald-800" },
  NOT_CONFIGURED: { text: "Not sent – email not set up", cls: "bg-amber-100 text-amber-800" },
  FAILED: { text: "Failed", cls: "bg-rose-100 text-rose-800" },
};

export function EmailReportsPanel({ campId }: { campId: string }) {
  const [p, setP] = useState<Panel | null>(null);
  const [err, setErr] = useState("");
  const [to, setTo] = useState<string[]>([]);
  const [add, setAdd] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; link?: string } | null>(null);

  // Ignore late answers for a camp that is no longer selected (switching camps quickly).
  const current = useRef(campId);
  current.current = campId;
  const load = async () => {
    const asked = campId;
    const r = await getCampEmailPanel(asked);
    if (current.current !== asked) return;
    if (!r.ok) return setErr(r.error);
    setErr("");
    setP(r);
    setTo((cur) => (cur.length ? cur : r.recipients));
  };
  useEffect(() => {
    setTo([]);
    setP(null);
    setResult(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campId]);

  if (err) return null;
  if (!p) return null;

  const send = async (kind: "FULL" | "UPDATE") => {
    const msg =
      kind === "UPDATE"
        ? `Send an update with ${p.newSinceLastEmail} newly signed report(s) to ${to.length} recipient(s)?`
        : `Send reports to ${to.length} recipient(s)?\nSigned: ${p.signed} of ${p.checkedIn}${p.pending ? ` (${p.pending} still pending)` : ""}.${p.campCompleted ? "" : "\nNote: the camp is not signed as completed yet."}`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    setResult(null);
    const r = await sendCampReportsEmail({ campId, kind, recipients: to });
    setBusy(false);
    if (!r.success) return setResult({ ok: false, text: r.error });
    setResult({
      ok: r.status === "SENT",
      text:
        r.status === "SENT"
          ? "Email sent. Excel attached; the link gives the latest signed reports."
          : r.status === "NOT_CONFIGURED"
          ? "Prepared and logged, but NOT sent: email is not set up yet. You can share the link below by WhatsApp / your own email for now."
          : `Sending failed: ${r.error}. The link below still works.`,
      link: r.link,
    });
    load();
  };

  const addEmail = () => {
    const e = add.trim().toLowerCase();
    if (!e || to.includes(e)) return;
    setTo([...to, e]);
    setAdd("");
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black text-[#002642]">Email reports to client</h2>
          <div className="text-[11px] text-slate-500">Excel attached + secure link to all signed PDFs (valid {p.linkDays} days, always the latest reports).</div>
        </div>
        {!p.configured && <span className="px-2 py-1 rounded-lg bg-amber-100 text-amber-800 text-[11px] font-bold">Email not set up yet</span>}
      </div>

      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        <div className="p-2 rounded-xl bg-slate-50 border border-slate-200"><div className="text-lg font-black">{p.signed}</div>signed</div>
        <div className="p-2 rounded-xl bg-slate-50 border border-slate-200"><div className="text-lg font-black">{p.pending}</div>pending</div>
        <div className="p-2 rounded-xl bg-slate-50 border border-slate-200"><div className="text-lg font-black">{p.newSinceLastEmail}</div>new since last email</div>
      </div>

      <div className="space-y-1.5">
        <div className="text-xs font-bold text-slate-600">Recipients (from Client Manager)</div>
        <div className="flex flex-wrap gap-1.5">
          {to.map((e) => (
            <span key={e} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-xs">
              {e}
              <button type="button" onClick={() => setTo(to.filter((x) => x !== e))} className="text-rose-600 font-bold" aria-label={`Remove ${e}`}>✕</button>
            </span>
          ))}
          {to.length === 0 && <span className="text-[11px] text-amber-700">No email saved for this client – add one below (or in Client Manager).</span>}
        </div>
        <div className="flex gap-2">
          <input value={add} onChange={(e) => setAdd(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addEmail())} placeholder="Add email…" className="flex-1 px-3 py-2.5 sm:py-2 border border-slate-300 rounded-lg text-sm sm:text-xs" />
          <button type="button" onClick={addEmail} className="px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold">+ Add</button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <button type="button" disabled={busy || to.length === 0 || p.signed === 0} onClick={() => send("FULL")} className="px-5 py-3 sm:py-2 bg-[#002642] text-white rounded-xl text-sm sm:text-xs font-bold disabled:opacity-40">
          {busy ? "Preparing…" : "Email reports to client"}
        </button>
        {p.everSent && (
          <button type="button" disabled={busy || to.length === 0 || p.newSinceLastEmail === 0} onClick={() => send("UPDATE")} className="px-5 py-3 sm:py-2 border border-[#008C8C] text-[#008C8C] rounded-xl text-sm sm:text-xs font-bold disabled:opacity-40">
            Send update ({p.newSinceLastEmail} new)
          </button>
        )}
      </div>

      {result && (
        <div className={`p-3 rounded-xl text-xs ${result.ok ? "bg-emerald-50 border border-emerald-200 text-emerald-800" : "bg-amber-50 border border-amber-200 text-amber-900"}`}>
          <div className="font-bold">{result.text}</div>
          {result.link && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <code className="break-all text-[11px]">{result.link}</code>
              <button type="button" onClick={() => navigator.clipboard?.writeText(result.link!)} className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold">Copy link</button>
            </div>
          )}
          <div className="mt-1 text-[10px] opacity-75">The link is shown only now; it is never stored in readable form.</div>
        </div>
      )}

      {p.history.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-bold text-slate-600">Email log ({p.history.length})</summary>
          <div className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-xl">
            {p.history.map((h) => (
              <div key={h.id} className="p-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-slate-500">{fmt(h.createdAt)}</span>
                <span className="font-bold">{h.kind === "UPDATE" ? "Update" : "Reports"}</span>
                <span className={`px-1.5 py-0.5 rounded font-bold ${STATUS[h.status]?.cls ?? ""}`}>{STATUS[h.status]?.text ?? h.status}</span>
                <span className="text-slate-500">{h.signedCount}/{h.totalCount} signed · by {h.sentByName}</span>
                <span className="text-slate-500 break-all">→ {h.recipients.join(", ")}</span>
              </div>
            ))}
          </div>
        </details>
      )}
      {p.links.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-bold text-slate-600">Active links ({p.links.length})</summary>
          <div className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-xl">
            {p.links.map((l) => (
              <div key={l.id} className="p-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono">{l.id}</span>
                <span className={l.expired ? "text-rose-700 font-bold" : "text-slate-500"}>{l.expired ? "expired" : `valid till ${fmt(l.expiresAt)}`}</span>
                <span className="text-slate-500">{l.downloads} download(s){l.lastDownloadAt ? `, last ${fmt(l.lastDownloadAt)}` : ""}</span>
                {!l.expired && (
                  <button type="button" onClick={async () => { if (window.confirm("Stop this link from working?")) { await revokeReportLink({ linkId: l.id }); load(); } }} className="px-2 py-0.5 rounded border border-rose-200 text-rose-700 font-bold">
                    Stop link
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
