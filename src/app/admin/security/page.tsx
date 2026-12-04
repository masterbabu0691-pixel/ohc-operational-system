// /admin/security – "My security": two-step login for the signed-in Super Admin / Admin (0029, owner 04-12-2026).
"use client";

import React, { useEffect, useState } from "react";
import { ShieldCheck, Smartphone, KeyRound } from "lucide-react";
import { confirmTwoStepSetup, getMyTwoStepStatus, startTwoStepSetup, turnOffMyTwoStep } from "@/actions/mfa-actions";

export default function MySecurityPage() {
  const [status, setStatus] = useState<{ enabled: boolean; enabledAt: Date | null; email: string } | null>(null);
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => getMyTwoStepStatus().then((r) => (r.success ? setStatus(r) : setMsg({ ok: false, text: r.error })));
  useEffect(() => { load(); }, []);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>, okText: string, after?: () => void) => {
    setBusy(true); setMsg(null);
    const r = await fn();
    setBusy(false);
    if (r.success) { setMsg({ ok: true, text: okText }); setCode(""); after?.(); load(); }
    else setMsg({ ok: false, text: r.error || "Something went wrong." });
  };

  const codeBox = (
    <input
      inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="Code"
      value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
      className="w-40 px-3 py-2.5 border border-slate-300 rounded-xl text-lg tracking-[0.3em] text-center text-slate-900 focus:outline-none focus:border-[#008C8C]"
    />
  );

  return (
    <div className="max-w-2xl mx-auto p-4 sm:p-6 space-y-5">
      <div>
        <h1 className="text-2xl font-black text-[#002642] flex items-center gap-2"><ShieldCheck className="w-6 h-6 text-[#008C8C]" /> My security</h1>
        <p className="text-sm text-slate-500 mt-1">Two-step login: after your password, Vyora also asks for a 6-digit code from an app on your phone. Someone who learns your password still cannot sign in.</p>
      </div>

      {msg && <div className={`p-3 rounded-xl text-sm font-semibold border ${msg.ok ? "bg-emerald-50 border-emerald-300 text-emerald-800" : "bg-amber-50 border-amber-300 text-amber-900"}`}>{msg.text}</div>}

      {status && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="font-bold text-slate-800">Two-step login</div>
            <span className={`px-3 py-1 rounded-full text-xs font-black ${status.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{status.enabled ? "ON" : "OFF"}</span>
          </div>

          {!status.enabled && !setup && (
            <div className="space-y-3 text-sm text-slate-600">
              <p className="flex gap-2"><Smartphone className="w-4 h-4 mt-0.5 shrink-0 text-[#008C8C]" /> Install an authenticator app on your phone: <b>Zoho OneAuth</b>, <b>Google Authenticator</b> or <b>Microsoft Authenticator</b>.</p>
              <button disabled={busy} onClick={() => run(async () => { const r = await startTwoStepSetup(); if (r.success) setSetup({ qr: r.qr, secret: r.secret }); return r; }, "Scan the QR code with the app, then type the code it shows.")}
                className="px-4 py-2.5 bg-[#008C8C] text-white font-bold rounded-xl disabled:opacity-60">Turn on two-step login</button>
            </div>
          )}

          {!status.enabled && setup && (
            <div className="space-y-3 text-sm text-slate-700">
              <ol className="list-decimal pl-5 space-y-1">
                <li>In the app tap <b>+</b> / <b>Add account</b> → <b>Scan QR code</b>.</li>
                <li>Scan this code (or type the key below).</li>
                <li>Type the 6-digit code the app shows and press Confirm.</li>
              </ol>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={setup.qr} alt="QR code for the authenticator app" className="w-52 h-52 border rounded-xl" />
              <div className="text-xs text-slate-500 flex items-center gap-1.5"><KeyRound className="w-3.5 h-3.5" /> Key: <code className="font-mono text-slate-800">{setup.secret}</code></div>
              <div className="flex items-center gap-2">{codeBox}
                <button disabled={busy || code.replace(/\s/g, "").length !== 6} onClick={() => run(() => confirmTwoStepSetup(code), "Two-step login is ON. From the next sign-in Vyora asks for the code.", () => setSetup(null))}
                  className="px-4 py-2.5 bg-[#008C8C] text-white font-bold rounded-xl disabled:opacity-60">Confirm</button>
              </div>
            </div>
          )}

          {status.enabled && (
            <div className="space-y-3 text-sm text-slate-600">
              <p>On since {status.enabledAt ? new Date(status.enabledAt).toLocaleDateString("en-IN") : "-"}. Lost your phone? Another Super Admin can switch it off for you on the Users page.</p>
              <p>To move it to a new phone: turn it off here (needs a code from the old phone), then turn it on again.</p>
              <div className="flex items-center gap-2">{codeBox}
                <button disabled={busy || code.replace(/\s/g, "").length !== 6} onClick={() => run(() => turnOffMyTwoStep(code), "Two-step login is OFF.")}
                  className="px-4 py-2.5 bg-rose-600 text-white font-bold rounded-xl disabled:opacity-60">Turn off</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
