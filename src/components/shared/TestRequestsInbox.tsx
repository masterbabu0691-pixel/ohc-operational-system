// src/components/shared/TestRequestsInbox.tsx
// Client HR test-change requests waiting for Vyora (Super Admin / Admin on HR Messages, Coordinator on the
// Coordinator screen): approve = the person's tests and the client's plan change; reject = reason shown to the client.
"use client";

import React, { useCallback, useEffect, useState } from "react";
import { decideTestChangeRequest, listTestChangeRequests } from "@/actions/visit-test-actions";
import { notify } from "@/lib/notify";

/** Client HR test-change requests: approve (changes the person's tests and the client's plan) or reject. */
export function TestRequestsInbox() {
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
