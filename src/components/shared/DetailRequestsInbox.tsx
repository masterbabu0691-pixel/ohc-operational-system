// src/components/shared/DetailRequestsInbox.tsx
// Client HR requests to change employee details (owner 07-12-2026), waiting for Vyora (Super Admin / Admin on
// HR Messages, Coordinator on the Coordinator screen): approve = the details change (logged); reject = reason to client.
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { decideEmployeeDetailRequest, listEmployeeDetailRequests } from "@/actions/hr-edit-actions";
import { notify } from "@/lib/notify";

export function DetailRequestsInbox() {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listEmployeeDetailRequests>>>([]);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => setRows(await listEmployeeDetailRequests("open")), []);
  useEffect(() => {
    load();
  }, [load]);
  if (!rows.length) return null;
  const decide = async (id: string, approve: boolean) => {
    const note = approve ? "" : prompt("Reason for rejecting (shown to the client):") ?? "";
    if (!approve && !note.trim()) return;
    setBusy(id);
    const r = await decideEmployeeDetailRequest({ id, approve, note });
    setBusy("");
    if (!r.success) return alert(r.error);
    notify(approve ? "Approved – the employee's details are updated." : "Rejected.", { title: "Done", scrollTop: false });
    load();
  };
  return (
    <div className="p-4 rounded-2xl border border-sky-200 bg-sky-50/40 space-y-2">
      <div className="text-sm font-black text-[#002642]">Employee detail changes asked by clients ({rows.length})</div>
      {rows.map((r) => (
        <div key={r.id} className="p-3 rounded-xl bg-white border border-slate-200 flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="flex-1 min-w-0 text-sm">
            <b>{r.employeeName}</b> ({r.empCode})
            <ul className="text-xs text-slate-700 mt-1 space-y-0.5">
              {r.lines.map((l) => (
                <li key={l.field}>
                  <span className="font-semibold">{l.field}:</span> <span className="line-through text-slate-400">{l.from}</span> → <b>{l.to}</b>
                </li>
              ))}
            </ul>
            <div className="text-[11px] text-slate-500 mt-1">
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
