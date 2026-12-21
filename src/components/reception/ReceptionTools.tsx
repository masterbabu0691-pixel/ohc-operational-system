"use client";
// Owner 21-12-2026: two helpers at Reception –
//  1. "Where should he go?" – opens the Exit desk view in a new tab: what is done ✓ and what is still pending.
//  2. "Download print app" – asks Mobile or PC, then gives the right file (served by this server, so offline too).
import React, { useState } from "react";
import { Download, MapPin, MonitorSmartphone, Smartphone, X } from "lucide-react";

export function ReceptionTools({ campId }: { campId: string }) {
  const [ask, setAsk] = useState(false);
  const btn = "inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-black";
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <a href={`/exit${campId ? `?camp=${encodeURIComponent(campId)}` : ""}`} target="_blank" rel="noreferrer" className={`${btn} bg-[#002642] text-white`}>
          <MapPin className="w-4 h-4" /> Where should he go? (done / pending)
        </a>
        <button type="button" onClick={() => setAsk(true)} className={`${btn} bg-[#008C8C] text-white`}>
          <Download className="w-4 h-4" /> Download print app
        </button>
      </div>
      {ask && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setAsk(false)}>
          <div className="bg-white rounded-2xl p-5 w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="font-black text-[#002642]">Which device is this for?</h2>
              <button type="button" onClick={() => setAsk(false)} aria-label="Close"><X className="w-5 h-5 text-slate-500" /></button>
            </div>
            <a href="/downloads/vyora-print.apk" download className={`${btn} w-full bg-[#002642] text-white`}>
              <Smartphone className="w-4 h-4" /> Mobile (Android) – Vyora Print app
            </a>
            <p className="text-[11px] text-slate-500 -mt-1">Install, pair the printer in Bluetooth settings, open Vyora Print → choose the printer → Test print.</p>
            <a href="/downloads/vyora-print-pc.zip" download className={`${btn} w-full bg-[#008C8C] text-white`}>
              <MonitorSmartphone className="w-4 h-4" /> PC / laptop – Vyora Print for Windows
            </a>
            <p className="text-[11px] text-slate-500 -mt-1">Unzip → double-click “Install Vyora Print.cmd” → test slip prints (USB cable or Bluetooth).</p>
            <a href="/downloads/vyora-reception-direct-print.cmd" download className="block text-center text-xs font-bold text-[#008C8C] underline">
              PC only: Reception direct-print launcher (.cmd) – for a printer installed in Windows
            </a>
          </div>
        </div>
      )}
    </>
  );
}
