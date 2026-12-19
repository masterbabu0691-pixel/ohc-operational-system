// src/components/hr/BillingSection.tsx
// HR dashboard → Billing (owner 15-12-2026): the company's invoices from Vyora's billing system (CRM),
// split agency-wise with the person list, downloads, and disputes (raise / reply / withdraw).
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, FileSpreadsheet, FileText, MessageSquare, Search, Send } from "lucide-react";
import { notify } from "@/lib/notify";
import {
  getBillingInvoice, getBillingInvoices, getBillingLinkStatus, raiseBillingDispute, replyBillingDispute, withdrawBillingDispute,
  type BillingInvoiceDetail, type BillingInvoiceRow,
} from "@/actions/billing-actions";

const inr = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n || 0);
const d = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "–");
const STATUS: Record<string, { label: string; cls: string }> = {
  ISSUED: { label: "Unpaid", cls: "bg-amber-100 text-amber-800" },
  PARTIALLY_PAID: { label: "Part paid", cls: "bg-sky-100 text-sky-800" },
  PAID: { label: "Paid", cls: "bg-emerald-100 text-emerald-800" },
  CANCELLED: { label: "Cancelled", cls: "bg-slate-100 text-slate-500" },
  OPEN: { label: "Open", cls: "bg-rose-100 text-rose-700" },
  UNDER_REVIEW: { label: "Vyora is checking", cls: "bg-amber-100 text-amber-800" },
  ACCEPTED: { label: "Accepted", cls: "bg-emerald-100 text-emerald-800" },
  PARTIALLY_ACCEPTED: { label: "Part accepted", cls: "bg-teal-100 text-teal-800" },
  REJECTED: { label: "Not accepted", cls: "bg-slate-200 text-slate-700" },
  WITHDRAWN: { label: "Withdrawn", cls: "bg-slate-100 text-slate-500" },
};
const REASONS: [string, string][] = [
  ["NOT_ATTENDED", "Person did not attend"], ["TEST_NOT_ORDERED", "Test not ordered by us"], ["TEST_NOT_DONE", "Test not done"],
  ["WRONG_AGENCY", "Wrong agency"], ["RATE_MISMATCH", "Rate not as agreed"], ["DUPLICATE", "Charged twice"], ["OTHER", "Other"],
];
const Badge = ({ s }: { s: string }) => <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${STATUS[s]?.cls ?? "bg-slate-100 text-slate-600"}`}>{STATUS[s]?.label ?? s}</span>;
const card = "bg-white rounded-2xl p-4 sm:p-5 shadow-lg shadow-slate-200/60 border border-slate-100";

export function BillingSection({ clientId, canDispute }: { clientId: string; canDispute: boolean }) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [rows, setRows] = useState<BillingInvoiceRow[] | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    const st = await getBillingLinkStatus();
    setConnected(st.connected);
    if (!st.connected) return;
    const r = await getBillingInvoices(clientId || null);
    if (!r.ok) { setError(r.error); setRows([]); return; }
    setRows(r.data.invoices);
  }, [clientId]);
  useEffect(() => { setRows(null); setOpenId(null); load(); }, [load]);

  if (connected === false) return <div className={`${card} text-center text-sm text-slate-500`}>Billing is not connected yet. Invoices will appear here once Vyora links its billing system.</div>;
  if (openId) return <InvoiceView id={openId} clientId={clientId} canDispute={canDispute} onBack={() => { setOpenId(null); load(); }} />;
  if (!rows) return <div className="p-6 text-center text-sm text-slate-400">Loading…</div>;

  const due = rows.reduce((a, r) => a + r.outstanding, 0);
  const open = rows.reduce((a, r) => a + r.openDisputes, 0);
  return (
    <div className="space-y-4">
      {error && <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700">{error}</div>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Invoices" value={String(rows.length)} />
        <Stat label="Amount due" value={inr(due)} tone={due > 0 ? "text-amber-700" : "text-emerald-700"} />
        <Stat label="Paid / settled" value={inr(rows.reduce((a, r) => a + r.received, 0))} />
        <Stat label="Open queries" value={String(open)} tone={open ? "text-rose-600" : undefined} />
      </div>
      <div className={card}>
        <h3 className="font-black text-[#002642] mb-3">Invoices</h3>
        {rows.length === 0 ? <p className="py-4 text-center text-sm text-slate-400">No invoices yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="py-2 pr-2">Invoice</th><th className="py-2 px-2">Camp</th><th className="py-2 px-2 text-right">People</th><th className="py-2 px-2 text-right">Total</th><th className="py-2 px-2 text-right">Due</th><th className="py-2 px-2">Status</th><th className="py-2 pl-2" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpenId(r.id)}>
                    <td className="py-2 pr-2"><div className="font-bold text-[#002642]">{r.number}</div><div className="text-slate-400">{d(r.issueDate)}{r.kind === "PROFORMA" ? " · proforma" : ""}</div></td>
                    <td className="py-2 px-2">{r.camp?.name ?? "–"}</td>
                    <td className="py-2 px-2 text-right">{r.people}</td>
                    <td className="py-2 px-2 text-right font-semibold whitespace-nowrap">{inr(r.total)}</td>
                    <td className="py-2 px-2 text-right">{r.outstanding > 0 ? <span className="font-bold text-amber-700">{inr(r.outstanding)}</span> : "–"}</td>
                    <td className="py-2 px-2"><Badge s={r.status} />{r.openDisputes ? <span className="ml-1 text-[10px] font-black text-rose-600">{r.openDisputes} query</span> : null}</td>
                    <td className="py-2 pl-2 text-right text-[#008C8C] font-bold">Open →</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return <div className={card}><div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</div><div className={`text-lg sm:text-xl font-black ${tone ?? "text-[#002642]"}`}>{value}</div></div>;
}

function InvoiceView({ id, clientId, canDispute, onBack }: { id: string; clientId: string; canDispute: boolean; onBack: () => void }) {
  const [inv, setInv] = useState<BillingInvoiceDetail | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [agency, setAgency] = useState("");
  const [form, setForm] = useState<{ scope: "INVOICE" | "AGENCY" | "PERSON"; agencyId?: string | null; personLineId?: string | null; about: string } | null>(null);

  const load = useCallback(async () => {
    const r = await getBillingInvoice(id, clientId || null);
    if (!r.ok) return setError(r.error);
    setInv(r.data);
  }, [id, clientId]);
  useEffect(() => { load(); }, [load]);

  const people = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (inv?.persons ?? []).filter((p) => (!agency || p.agencyName === agency) && (!s || p.empCode.toLowerCase().includes(s) || p.name.toLowerCase().includes(s)));
  }, [inv, q, agency]);

  if (error) return <div className="space-y-3"><button onClick={onBack} className="text-sm font-bold text-[#008C8C] inline-flex items-center gap-1"><ArrowLeft className="w-4 h-4" /> Invoices</button><div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700">{error}</div></div>;
  if (!inv) return <div className="p-6 text-center text-sm text-slate-400">Loading…</div>;
  const live = inv.status !== "CANCELLED";
  const q2 = clientId ? `&client=${encodeURIComponent(clientId)}` : "";

  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm font-bold text-[#008C8C] inline-flex items-center gap-1"><ArrowLeft className="w-4 h-4" /> All invoices</button>
      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{inv.kind === "PROFORMA" ? "Proforma invoice" : inv.taxMode === "EXEMPT" ? "Bill of supply" : "Tax invoice"}</div>
            <div className="text-xl font-black text-[#002642]">{inv.number} <Badge s={inv.status} /></div>
            <div className="text-xs text-slate-500">{inv.camp?.name ?? ""} · issued {d(inv.issueDate)} · due {d(inv.dueDate)}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={`/api/billing/invoice/${inv.id}?format=pdf${q2}`} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-[#002642] inline-flex items-center gap-1.5"><FileText className="w-4 h-4" /> Invoice PDF</a>
            <a href={`/api/billing/invoice/${inv.id}?format=xlsx${q2}`} className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-[#002642] inline-flex items-center gap-1.5"><FileSpreadsheet className="w-4 h-4" /> Agency-wise Excel</a>
            {canDispute && live && <button onClick={() => setForm({ scope: "INVOICE", about: "Whole invoice" })} className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 inline-flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Query on this invoice</button>}
          </div>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
          <Mini label="Before tax" value={inr(inv.subtotal)} />
          <Mini label={inv.igst ? "IGST" : inv.taxMode === "EXEMPT" ? "GST (exempt)" : "CGST + SGST"} value={inr(inv.cgst + inv.sgst + inv.igst)} />
          <Mini label="Invoice total" value={inr(inv.total)} />
          <Mini label="Due now" value={inr(inv.balance.outstanding)} tone={inv.balance.outstanding > 0 ? "text-amber-700" : "text-emerald-700"} hint={`Paid ${inr(inv.balance.received + inv.balance.tds)}${inv.balance.credit ? ` · credit notes ${inr(inv.balance.credit)}` : ""}`} />
        </div>
      </div>

      <div className={card}>
        <h3 className="font-black text-[#002642] mb-3">Charges – agency-wise</h3>
        <div className="space-y-2">
          {inv.sections.map((s) => (
            <div key={`${s.payer ?? "AGENCY"}|${s.agencyName}`} className={`rounded-xl border p-3 ${s.payer === "COMPANY" ? "border-sky-200 bg-sky-50/50" : "border-slate-200"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-[#002642]">{s.agencyName} <span className="text-xs font-normal text-slate-500">· {s.persons} {s.persons === 1 ? "person" : "people"}</span></div>
                <div className="flex items-center gap-2">
                  <span className="font-black">{inr(s.amount)}</span>
                  {canDispute && live && s.agencyId && <button onClick={() => setForm({ scope: "AGENCY", agencyId: s.agencyId, about: s.agencyName })} className="text-[11px] font-bold text-rose-600">Query</button>}
                </div>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">{s.lines.map((l) => `${l.description} × ${l.quantity} @ ${inr(l.rate)}${l.listRate != null && l.listRate > l.rate ? ` (list ${inr(l.listRate)}, discount ${inr(l.listRate - l.rate)})` : ""}`).join(" · ")}</div>
            </div>
          ))}
        </div>
        {inv.includedItems?.length ? <p className="mt-2 text-[11px] text-slate-600"><b>Included – no charge:</b> {inv.includedItems.join(" · ")}</p> : null}
      </div>

      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-black text-[#002642]">Person-wise list ({inv.persons.length})</h3>
          <div className="flex flex-wrap gap-2">
            <select value={agency} onChange={(e) => setAgency(e.target.value)} className="px-2 py-1.5 rounded-xl border border-slate-200 text-xs"><option value="">All agencies</option>{inv.sections.filter((s) => s.payer !== "COMPANY").map((s) => <option key={s.agencyName} value={s.agencyName}>{s.agencyName}</option>)}</select>
            <label className="relative"><Search className="w-3.5 h-3.5 absolute left-2 top-2 text-slate-400" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Code or name" className="pl-7 pr-2 py-1.5 rounded-xl border border-slate-200 text-xs w-40" /></label>
          </div>
        </div>
        <div className="overflow-x-auto max-h-[60vh]">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-white"><tr className="text-left text-slate-500 border-b border-slate-200"><th className="py-2 pr-2">Emp code</th><th className="py-2 px-2">Name</th><th className="py-2 px-2">Agency</th><th className="py-2 px-2">Package</th><th className="py-2 px-2">Separate tests</th><th className="py-2 px-2 text-right">Agency</th><th className="py-2 px-2 text-right">Paid by company</th><th className="py-2 px-2">Note</th><th className="py-2 pl-2" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {people.slice(0, 500).map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-2 font-mono">{p.empCode}</td><td className="py-2 px-2 font-semibold">{p.name}</td><td className="py-2 px-2">{p.agencyName}</td>
                  <td className="py-2 px-2">{p.packageName ?? "–"} <span className="text-slate-400 whitespace-nowrap">{inr(p.packageAmount)}</span></td>
                  <td className="py-2 px-2">{p.extras.map((e) => `${e.name} ${inr(e.rate)}${e.paidBy === "COMPANY" ? " (company)" : ""}`).join(", ") || "–"}</td>
                  <td className="py-2 px-2 text-right font-bold whitespace-nowrap">{inr(p.agencyAmount ?? p.total)}</td>
                  <td className="py-2 px-2 text-right whitespace-nowrap">{p.companyAmount ? inr(p.companyAmount) : "–"}</td>
                  <td className="py-2 px-2 text-amber-800">{(p.flags ?? []).join(" · ")}</td>
                  <td className="py-2 pl-2 text-right whitespace-nowrap">{canDispute && live && <button onClick={() => setForm({ scope: "PERSON", personLineId: p.id, about: `${p.empCode} ${p.name}` })} className="text-[11px] font-bold text-rose-600">Query</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {people.length > 500 && <p className="py-2 text-center text-[11px] text-slate-400">Showing 500 of {people.length} – search or download the Excel for all.</p>}
          {people.length === 0 && <p className="py-4 text-center text-sm text-slate-400">No one matches.</p>}
        </div>
      </div>

      {form && <DisputeForm inv={inv} form={form} onClose={() => setForm(null)} onDone={() => { setForm(null); load(); }} />}

      <div className={card}>
        <h3 className="font-black text-[#002642] mb-3 inline-flex items-center gap-2"><MessageSquare className="w-4 h-4" /> Queries ({inv.disputes.length})</h3>
        {inv.disputes.length === 0 ? <p className="text-sm text-slate-400">No queries. Use &quot;Query&quot; on the invoice, an agency or a person.</p> : (
          <div className="space-y-3">{inv.disputes.map((x) => <DisputeThread key={x.id} x={x} canDispute={canDispute} onChange={load} />)}</div>
        )}
      </div>

      {(inv.notes.length > 0 || inv.payments.length > 0) && (
        <div className={card}>
          <h3 className="font-black text-[#002642] mb-2">Credit notes &amp; payments</h3>
          <ul className="text-xs space-y-1">
            {inv.notes.map((n) => <li key={n.number}>{d(n.issueDate)} · {n.kind === "CREDIT" ? "Credit note" : "Debit note"} {n.number} · {n.kind === "CREDIT" ? "−" : "+"}{inr(n.total)} · {n.reason}</li>)}
            {inv.payments.map((p, i) => <li key={i}>{d(p.paidOn)} · Payment {inr(p.amount)}{p.tds ? ` + TDS ${inr(p.tds)}` : ""}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function Mini({ label, value, tone, hint }: { label: string; value: string; tone?: string; hint?: string }) {
  return <div className="rounded-xl border border-slate-200 p-3"><div className="text-[11px] font-semibold text-slate-500">{label}</div><div className={`text-lg font-black ${tone ?? "text-[#002642]"}`}>{value}</div>{hint && <div className="text-[10px] text-slate-400">{hint}</div>}</div>;
}

function DisputeForm({ inv, form, onClose, onDone }: { inv: BillingInvoiceDetail; form: { scope: "INVOICE" | "AGENCY" | "PERSON"; agencyId?: string | null; personLineId?: string | null; about: string }; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState(form.scope === "PERSON" ? "NOT_ATTENDED" : form.scope === "AGENCY" ? "WRONG_AGENCY" : "OTHER");
  const [text, setText] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const max = form.scope === "PERSON" ? inv.persons.find((p) => p.id === form.personLineId)?.total ?? 0 : form.scope === "AGENCY" ? inv.sections.find((s) => s.agencyId === form.agencyId)?.amount ?? 0 : inv.subtotal;
  const submit = async () => {
    const amt = amount.trim() ? Number(amount) : null;
    if (amt !== null && (!(amt >= 0) || amt > max)) return alert(`Amount must be between 0 and ${inr(max)} (before tax).`);
    setBusy(true);
    const r = await raiseBillingDispute({ invoiceId: inv.id, scope: form.scope, agencyId: form.agencyId ?? null, personLineId: form.personLineId ?? null, reason, description: text, claimedAmount: amt });
    setBusy(false);
    if (!r.ok) return alert(r.error);
    notify(`Query ${r.data.number} sent to Vyora.`, { scrollTop: false });
    onDone();
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-3" onClick={onClose}>
      <div className="w-full max-w-lg bg-white rounded-2xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-black text-[#002642]">Raise a query</h3>
        <div className="text-xs text-slate-500">About: <b className="text-slate-700">{form.about}</b> · value before tax {inr(max)}</div>
        <label className="block text-xs font-bold text-slate-600">Reason
          <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm">{REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <label className="block text-xs font-bold text-slate-600">Amount you question (before tax, blank = full {inr(max)})
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
        </label>
        <label className="block text-xs font-bold text-slate-600">Details
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="e.g. This person left before the camp; zinc was not in our order…" className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
        </label>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-xl text-sm font-bold text-slate-500">Cancel</button>
          <button disabled={busy} onClick={submit} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-50"><Send className="w-4 h-4" /> {busy ? "Sending…" : "Send to Vyora"}</button>
        </div>
      </div>
    </div>
  );
}

function DisputeThread({ x, canDispute, onChange }: { x: BillingInvoiceDetail["disputes"][number]; canDispute: boolean; onChange: () => void }) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const open = x.status === "OPEN" || x.status === "UNDER_REVIEW";
  const send = async () => {
    setBusy(true);
    const r = await replyBillingDispute(x.id, reply);
    setBusy(false);
    if (!r.ok) return alert(r.error);
    setReply(""); notify("Message sent.", { scrollTop: false }); onChange();
  };
  const withdraw = async () => {
    if (!confirm("Withdraw this query?")) return;
    const r = await withdrawBillingDispute(x.id);
    if (!r.ok) return alert(r.error);
    notify("Query withdrawn.", { scrollTop: false }); onChange();
  };
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm"><b className="text-[#002642]">{x.number}</b> · {x.about} · {REASONS.find(([k]) => k === x.reason)?.[1] ?? x.reason} · {inr(x.claimedAmount)}</div>
        <Badge s={x.status} />
      </div>
      {!open && (x.resolution || x.creditNote) && <div className="mt-2 rounded-lg bg-slate-50 p-2 text-xs">{x.creditNote ? <b>Credit note {x.creditNote.number}: {inr(x.creditNote.total)} (incl. tax). </b> : null}{x.resolution}</div>}
      <div className="mt-2 space-y-1.5">
        {x.messages.map((m, i) => (
          <div key={i} className={`rounded-lg px-3 py-2 text-xs max-w-[90%] ${m.author === "VYORA" ? "bg-teal-50 ml-auto" : "bg-slate-100"}`}>
            <div className="text-[10px] text-slate-400">{m.author === "VYORA" ? "Vyora" : m.authorName} · {new Date(m.createdAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
            <div className="whitespace-pre-line">{m.body}</div>
          </div>
        ))}
      </div>
      {canDispute && open && (
        <div className="mt-2 flex flex-wrap gap-2">
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write to Vyora…" className="flex-1 min-w-[12rem] px-3 py-1.5 rounded-xl border border-slate-200 text-xs" />
          <button disabled={busy || !reply.trim()} onClick={send} className="px-3 py-1.5 rounded-xl bg-[#002642] text-white text-xs font-bold disabled:opacity-50">Send</button>
          <button onClick={withdraw} className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-500">Withdraw</button>
        </div>
      )}
    </div>
  );
}

