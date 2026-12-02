// src/components/admin/DeleteToBinButton.tsx
// "Delete" for a client or a camp (Super Admin only; others see nothing). Moves it to the Recycle bin:
// hidden everywhere at once, restorable for 30 days, then erased. Shows what will disappear, needs a reason
// and the typed name.
"use client";

import React, { useEffect, useState } from "react";
import { Trash2, X } from "lucide-react";
import { getCurrentUserSummary } from "@/actions/auth-actions";
import { deleteCamp, deleteClient, getDeletePreview } from "@/actions/recycle-bin-actions";
import { notify } from "@/lib/notify";

export function DeleteToBinButton({ kind, id, name, onDeleted, compact }: { kind: "client" | "camp"; id: string; name: string; onDeleted?: () => void; compact?: boolean }) {
  const [isSuper, setIsSuper] = useState(false);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<{ camps: number; people: number } | null>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    getCurrentUserSummary().then((me) => setIsSuper(me?.role === "SUPER_ADMIN"));
  }, []);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setTyped("");
    setError("");
    setPreview(null);
    getDeletePreview(kind, id).then((p) => p && setPreview({ camps: p.camps, people: p.people }));
  }, [open, kind, id]);

  if (!isSuper || !id) return null;
  const label = kind === "client" ? "client" : "camp";
  const ok = reason.trim().length > 0 && typed.trim().toLowerCase() === name.trim().toLowerCase();

  const submit = async () => {
    setBusy(true);
    setError("");
    const res = kind === "client" ? await deleteClient({ clientId: id, reason, typedName: typed }) : await deleteCamp({ campId: id, reason, typedName: typed });
    setBusy(false);
    if (!res.success) return setError(res.error);
    setOpen(false);
    notify(`"${name}" moved to the Recycle bin (restore within 30 days).`, { title: "Deleted" });
    onDeleted?.();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${compact ? "px-2.5 py-1.5" : "px-3.5 py-2"} bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 shrink-0`}
      >
        <Trash2 className="w-3.5 h-3.5" />
        Delete {label}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-slate-950/50 flex items-end sm:items-center justify-center p-3" onClick={() => !busy && setOpen(false)}>
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-black text-[#002642]">Delete {label}</div>
                <div className="text-sm font-semibold text-slate-700 break-words">{name}</div>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1">
              <div className="font-bold">
                {preview
                  ? kind === "client"
                    ? `${preview.camps} camp(s) and ${preview.people} people will disappear from every screen, report and link. Its HR logins are switched off.`
                    : `${preview.people} people of this camp will disappear from every screen, report and link.`
                  : "Checking what will be removed…"}
              </div>
              <div>It goes to the Recycle bin: you can restore it for 30 days. After that it is erased for good.</div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Reason *</label>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. demo / dummy data" className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Type the {label} name to confirm: <span className="font-black">{name}</span>
              </label>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm" autoComplete="off" />
            </div>
            {error && <div className="text-xs font-bold text-rose-700">{error}</div>}
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold">
                Cancel
              </button>
              <button type="button" disabled={!ok || busy} onClick={submit} className="px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-bold disabled:opacity-40">
                {busy ? "Deleting…" : "Move to Recycle bin"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
