"use client";
// Wrong-person report warning (owner decision 30-11-2026): red "MISMATCH" banner; saving needs the tick
// "I checked, it's correct". Values can always be typed by hand if the reading did not work.
import React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

export function IdentityCheckBanner({
  checking,
  mismatch,
  note,
  confirmed,
  onConfirm,
}: {
  checking?: boolean;
  mismatch: boolean;
  note: string;
  confirmed: boolean;
  onConfirm: (v: boolean) => void;
}) {
  if (checking) {
    return (
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" /> Checking the name on the report…
      </div>
    );
  }
  if (!mismatch) return null;
  return (
    <div className="p-3.5 bg-rose-50 border-2 border-rose-500 rounded-xl text-xs text-rose-900 space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
        <div>
          <div className="text-sm font-black tracking-wide text-rose-700">MISMATCH</div>
          <div className="font-semibold mt-0.5">{note || "The report's name does not match this patient."}</div>
        </div>
      </div>
      <label className="flex items-center gap-2 font-bold text-rose-900 cursor-pointer bg-white border border-rose-300 rounded-lg px-3 py-2">
        <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} className="w-4 h-4" />
        I checked, it&apos;s correct
      </label>
      {!confirmed && <div className="text-[11px] text-rose-700">Saving is blocked until this is ticked. If it is the wrong report, remove it and upload the right one.</div>}
    </div>
  );
}
