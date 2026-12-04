// /admin/camp-package – Super Admin downloads the OFFLINE camp laptop package (owner 04-12-2026).
"use client";

import React, { useEffect, useState } from "react";
import { Download, Laptop, ShieldCheck } from "lucide-react";
import { getLaptopPackageInfo, getLaptopPackageLink, type LaptopPackageInfo } from "@/actions/laptop-package-actions";

export default function CampPackagePage() {
  const [state, setState] = useState<{ cloud: boolean; info: LaptopPackageInfo | null } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getLaptopPackageInfo().then((r) => (r.success ? setState({ cloud: r.cloud, info: r.info }) : setMsg(r.error)));
  }, []);

  const download = async () => {
    setBusy(true); setMsg(null);
    const r = await getLaptopPackageLink();
    setBusy(false);
    if (!r.success) return setMsg(r.error);
    window.location.href = r.url; // private link, valid 10 minutes
  };

  const info = state?.info;
  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-black text-[#002642] flex items-center gap-2"><Laptop className="w-6 h-6 text-[#008C8C]" /> Camp laptop package</h1>
        <p className="text-sm text-slate-500 mt-1">One file that installs Vyora on a camp laptop with <b>no internet</b>. Download it at the office, copy it to a pen drive, unzip it on the laptop to <code>C:\Vyora</code> and double-click <b>Start Camp Server.cmd</b>.</p>
      </div>
      {msg && <div className="p-3 rounded-xl text-sm font-semibold border bg-amber-50 border-amber-300 text-amber-900">{msg}</div>}
      {state && !state.cloud && <div className="p-3 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-600">The package is available on the online system only.</div>}
      {state?.cloud && !info && <div className="p-3 rounded-xl text-sm border bg-slate-50 border-slate-200 text-slate-600">No package uploaded yet. (Office PC: <code>npm run camp:package:offline</code>, then <code>scripts/ops/upload-camp-package.mjs</code>.)</div>}
      {info && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-sm">
          <div className="grid grid-cols-[110px_1fr] gap-y-1.5">
            <span className="text-slate-500">Version</span><span className="font-bold text-slate-900">{info.version}</span>
            <span className="text-slate-500">File</span><span className="font-mono text-xs text-slate-800 break-all">{info.fileName}</span>
            <span className="text-slate-500">Size</span><span className="text-slate-900">{Math.round(info.sizeBytes / 1048576)} MB</span>
            <span className="text-slate-500">Uploaded</span><span className="text-slate-900">{new Date(info.uploadedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</span>
          </div>
          <div className="text-[11px] text-slate-500 flex gap-1.5"><ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[#008C8C]" /> Fingerprint (SHA-256): <span className="font-mono break-all">{info.sha256}</span></div>
          <button onClick={download} disabled={busy} className="px-4 py-2.5 bg-[#008C8C] text-white font-bold rounded-xl flex items-center gap-2 disabled:opacity-60">
            <Download className="w-4 h-4" /> {busy ? "Preparing…" : "Download package"}
          </button>
          <p className="text-[11px] text-slate-500">Update a laptop only when no camp is on it. The package holds no passwords and no patient data.</p>
        </div>
      )}
    </div>
  );
}
