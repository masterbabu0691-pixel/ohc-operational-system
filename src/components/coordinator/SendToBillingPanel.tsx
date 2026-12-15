"use client";
// src/components/coordinator/SendToBillingPanel.tsx — Super Admin / Admin: send this camp's people + tests done
// to the billing system (CRM). The same list sent again is recognised there and not counted twice.
import { useEffect, useState } from "react";
import { getBillingSendInfo, sendCampToBilling } from "@/actions/billing-actions";
import { notify } from "@/lib/notify";

export function SendToBillingPanel({ campId }: { campId: string }) {
  const [info, setInfo] = useState<{ canSend: boolean; connected: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<string>("");
  useEffect(() => { getBillingSendInfo().then(setInfo).catch(() => setInfo(null)); }, []);
  if (!campId || !info?.canSend) return null;
  const send = async () => {
    if (!confirm("Send this camp's checked-in people and their tests to billing (CRM)?")) return;
    setBusy(true);
    const r = await sendCampToBilling(campId);
    setBusy(false);
    if (!r.ok) return alert(r.error);
    const msg = r.data.duplicate
      ? `Billing already has this exact list (${r.data.personCount} people, ${r.data.campCode}) – nothing changed.`
      : `Sent ${r.data.personCount} people to billing (${r.data.campCode}).${r.data.noTests ? ` ${r.data.noTests} had no test done.` : ""}`;
    setLast(msg);
    notify(msg, { scrollTop: false });
  };
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-[#002642]">Billing</h2>
        {!info.connected && <span className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 font-bold text-amber-800">Billing system not connected</span>}
      </div>
      <p className="text-slate-600">Sends every checked-in person with agency, employee type and tests done to the CRM, where Accounts makes the agency-wise invoice. Send again after late changes – only a changed list is saved.</p>
      <button type="button" onClick={send} disabled={busy || !info.connected} className="px-4 py-2 rounded-xl bg-[#002642] text-white font-black disabled:opacity-50">
        {busy ? "Sending…" : "Send to billing"}
      </button>
      {last && <div className="text-slate-700">{last}</div>}
    </div>
  );
}
