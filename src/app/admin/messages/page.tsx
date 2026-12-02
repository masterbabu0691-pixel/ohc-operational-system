// src/app/admin/messages/page.tsx
// HR Messages (Super Admin / Admin): messages sent by clients' HR from their dashboard ("Contact Vyora").
// Reply (HR sees it on their dashboard) or close. Also: Vyora's contact details shown to clients.
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Inbox, Reply } from "lucide-react";
import { answerHrMessage, getHrInbox, getVyoraContact, saveVyoraContact } from "@/actions/hr-actions";
import { notify } from "@/lib/notify";
import { decideTestChangeRequest, listTestChangeRequests } from "@/actions/visit-test-actions";

type Row = Awaited<ReturnType<typeof getHrInbox>>[number];

export default function HrMessagesPage() {
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<Row[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => setRows(await getHrInbox(filter)), [filter]);
  useEffect(() => {
    load();
  }, [load]);

  const answer = async (id: string, close: boolean) => {
    setBusy(id);
    const r = await answerHrMessage({ id, reply: drafts[id] || "", close });
    setBusy("");
    if (!r.success) return alert(r.error);
    setDrafts((d) => ({ ...d, [id]: "" }));
    notify(close && !drafts[id] ? "Message closed." : "Reply sent – the client sees it on their dashboard.", { title: "Done", scrollTop: false });
    load();
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-teal-50 flex items-center justify-center">
          <Inbox className="w-5 h-5 text-[#008C8C]" />
        </div>
        <div className="flex-1">
          <h1 className="text-lg font-black text-[#002642]">HR Messages</h1>
          <p className="text-xs text-slate-500">Messages from clients&apos; HR (sent from their dashboard). Your reply appears on their dashboard.</p>
        </div>
      </div>

      <ContactEditor />

      <TestRequestsInbox />

      <div className="flex gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold w-fit">
        {(["open", "all"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`px-3 py-1.5 rounded-lg ${filter === f ? "bg-white shadow text-[#002642]" : "text-slate-500"}`}>
            {f === "open" ? "Waiting for reply" : "All"}
          </button>
        ))}
      </div>

      {rows.length === 0 && <p className="text-sm text-slate-400">No messages{filter === "open" ? " waiting" : ""}.</p>}
      {rows.map((m) => (
        <div key={m.id} className="p-4 rounded-2xl border border-slate-200 bg-white space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-[#002642] break-words">{m.subject}</div>
              <div className="text-[11px] text-slate-500">
                {m.clientName}
                {m.campName ? ` · ${m.campName}` : ""} · {m.fromName} · {new Date(m.createdAt).toLocaleString("en-IN")}
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${m.status === "OPEN" ? "bg-amber-100 text-amber-700" : m.status === "ANSWERED" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{m.status === "OPEN" ? "Waiting" : m.status === "ANSWERED" ? "Answered" : "Closed"}</span>
          </div>
          <div className="text-sm text-slate-700 whitespace-pre-wrap break-words">{m.message}</div>
          {m.reply && (
            <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-100 text-xs text-teal-900 whitespace-pre-wrap break-words">
              <b>Reply:</b> {m.reply}
              <div className="text-[10px] text-teal-700/70">{m.repliedByName} · {m.repliedAt ? new Date(m.repliedAt).toLocaleString("en-IN") : ""}</div>
            </div>
          )}
          {m.status !== "CLOSED" && (
            <div className="space-y-2">
              <textarea value={drafts[m.id] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [m.id]: e.target.value }))} rows={2} placeholder="Write a reply…" className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
              <div className="flex flex-wrap gap-2">
                <button disabled={busy === m.id || !(drafts[m.id] ?? "").trim()} onClick={() => answer(m.id, false)} className="px-3 py-2 rounded-xl bg-[#002642] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40">
                  <Reply className="w-3.5 h-3.5" /> Send reply
                </button>
                <button disabled={busy === m.id} onClick={() => answer(m.id, true)} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {(drafts[m.id] ?? "").trim() ? "Reply & close" : "Close"}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ContactEditor() {
  const [c, setC] = useState({ whatsapp: "", phone: "", email: "", hours: "" });
  const [canEdit, setCanEdit] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    getVyoraContact().then((r) => {
      if (!r) return;
      setC({ whatsapp: r.whatsapp, phone: r.phone, email: r.email, hours: r.hours });
      setCanEdit(r.canEdit);
      if (r.canEdit && !r.whatsapp && !r.phone && !r.email) setOpen(true);
    });
  }, []);
  if (!canEdit) return null;
  const save = async () => {
    setBusy(true);
    const r = await saveVyoraContact(c);
    setBusy(false);
    if (!r.success) return alert(r.error);
    notify("Contact details saved – clients see them under Contact Vyora.", { title: "Saved", scrollTop: false });
    setOpen(false);
  };
  return (
    <div className="p-4 rounded-2xl border border-teal-200 bg-teal-50/40 space-y-3">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between text-sm font-black text-[#002642]">
        Contact details shown to clients
        <span className="text-xs font-bold text-[#008C8C]">{open ? "Hide" : c.whatsapp || c.phone || c.email ? "Change" : "Fill in"}</span>
      </button>
      {open && (
        <div className="grid sm:grid-cols-2 gap-3">
          {(
            [
              ["whatsapp", "WhatsApp number", "e.g. 98765 43210"],
              ["phone", "Phone number", "e.g. 98765 43210"],
              ["email", "Support email", "e.g. support@vyorahealthcare.com"],
              ["hours", "Support hours", "e.g. Mon–Sat, 9:30 am – 6:30 pm"],
            ] as const
          ).map(([k, label, ph]) => (
            <div key={k}>
              <label className="block text-xs font-bold text-slate-700 mb-1">{label}</label>
              <input value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} placeholder={ph} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white" />
            </div>
          ))}
          <div className="sm:col-span-2">
            <button onClick={save} disabled={busy} className="px-4 py-2 rounded-xl bg-[#008C8C] text-white text-sm font-bold disabled:opacity-50">
              {busy ? "Saving…" : "Save contact details"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Client HR test-change requests: approve (changes the person's tests and the client's plan) or reject. */
function TestRequestsInbox() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listTestChangeRequests>>>([]);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => setRows(await listTestChangeRequests("open")), []);
  useEffect(() => {
    load();
  }, [load]);
  if (!rows.length) return null;
  const decide = async (id: string, approve: boolean) => {
    const note = approve ? "" : prompt("Reason for rejecting (shown to the client):") ?? "";
    if (!approve && !note.trim()) return;
    setBusy(id);
    const r = await decideTestChangeRequest({ id, approve, note });
    setBusy("");
    if (!r.success) return alert(r.error);
    notify(approve ? "Approved – the person's tests are updated." : "Rejected.", { title: "Done", scrollTop: false });
    load();
  };
  return (
    <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 space-y-2">
      <div className="text-sm font-black text-[#002642]">Test-change requests from clients ({rows.length})</div>
      {rows.map((r) => (
        <div key={r.id} className="p-3 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex-1 min-w-0 text-sm">
            <b>{r.action === "ADD" ? "Add" : "Remove"} {r.testName}</b> – {r.employeeName} ({r.empCode})
            <div className="text-[11px] text-slate-500">
              {r.clientName} · {r.campName} · by {r.requestedByName} · {new Date(r.createdAt).toLocaleString("en-IN")}
              {r.note ? ` · "${r.note}"` : ""}
            </div>
          </div>
          <div className="flex gap-2">
            <button disabled={busy === r.id} onClick={() => decide(r.id, true)} className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-40">Approve</button>
            <button disabled={busy === r.id} onClick={() => decide(r.id, false)} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold">Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}
