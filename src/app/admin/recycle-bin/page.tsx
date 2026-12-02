// src/app/admin/recycle-bin/page.tsx
// Recycle bin (Super Admin): deleted clients and camps, days left, Restore. Erased for good after 30 days.
"use client";

import React, { useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { getRecycleBin, restoreCamp, restoreClient } from "@/actions/recycle-bin-actions";
import { notify } from "@/lib/notify";

type Bin = NonNullable<Awaited<ReturnType<typeof getRecycleBin>>>;

export default function RecycleBinPage() {
  const [bin, setBin] = useState<Bin | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState("");

  const load = async () => {
    setBin(await getRecycleBin());
    setLoaded(true);
  };
  useEffect(() => {
    load();
  }, []);

  const restore = async (kind: "client" | "camp", id: string, name: string) => {
    setBusy(id);
    const res = kind === "client" ? await restoreClient(id) : await restoreCamp(id);
    setBusy("");
    if (!res.success) return alert(res.error);
    notify(`"${name}" is back.`, { title: "Restored" });
    load();
  };

  const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");
  const Days = ({ n }: { n: number }) => (
    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${n <= 3 ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>{n} day(s) left</span>
  );

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center">
          <Trash2 className="w-5 h-5 text-rose-600" />
        </div>
        <div>
          <h1 className="text-lg font-black text-[#002642]">Recycle bin</h1>
          <p className="text-xs text-slate-500">
            Deleted clients and camps are hidden everywhere. Restore within {bin?.days ?? 30} days – after that they are erased for good. Delete from Client Manager or Pre-Registration.
          </p>
        </div>
      </div>

      {!loaded && <p className="text-sm text-slate-500">Loading…</p>}
      {loaded && !bin && <p className="text-sm text-rose-700">Only the Super Admin can open the Recycle bin.</p>}

      {bin && (
        <>
          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">Clients ({bin.clients.length})</h2>
            {bin.clients.length === 0 && <p className="text-sm text-slate-400">No deleted clients.</p>}
            {bin.clients.map((c) => (
              <div key={c.id} className="p-3.5 rounded-2xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="font-bold text-[#002642] break-words">{c.name}</div>
                  <div className="text-xs text-slate-500">
                    {c.camps} camp(s) · {c.people} people · deleted {when(c.deletedAt)} by {c.by}
                  </div>
                  {c.reason && <div className="text-xs text-slate-600">Reason: {c.reason}</div>}
                  <Days n={c.daysLeft} />
                </div>
                <button disabled={busy === c.id} onClick={() => restore("client", c.id, c.name)} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold inline-flex items-center gap-2 justify-center disabled:opacity-50">
                  <RotateCcw className="w-4 h-4" /> Restore
                </button>
              </div>
            ))}
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">Camps ({bin.camps.length})</h2>
            {bin.camps.length === 0 && <p className="text-sm text-slate-400">No deleted camps.</p>}
            {bin.camps.map((c) => (
              <div key={c.id} className="p-3.5 rounded-2xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="font-bold text-[#002642] break-words">{c.name}</div>
                  <div className="text-xs text-slate-500">
                    {c.clientName} · {c.people} people · deleted {when(c.deletedAt)} by {c.by}
                  </div>
                  {c.reason && <div className="text-xs text-slate-600">Reason: {c.reason}</div>}
                  <Days n={c.daysLeft} />
                </div>
                <button disabled={busy === c.id} onClick={() => restore("camp", c.id, c.name)} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold inline-flex items-center gap-2 justify-center disabled:opacity-50">
                  <RotateCcw className="w-4 h-4" /> Restore
                </button>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
