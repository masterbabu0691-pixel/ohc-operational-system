// src/app/login/page.tsx
// Light login page in the system's colours (navy #002642, teal #008C8C) with the Vyora logo.
// Shows attempts left / lock time from the server (owner 30-11-2026) and an eye button to show the password.
"use client";

import React, { useEffect, useState } from "react";
import { getCurrentUserSummary, loginUser, verifyLoginCode } from "@/actions/auth-actions";
import { getCampServerBasics } from "@/actions/camp-server-actions";
import { Lock, Mail, AlertTriangle, ArrowRight, Eye, EyeOff, ShieldCheck } from "lucide-react";

import { InstallAppButton } from "@/components/layout/InstallAppButton";
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [locked, setLocked] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // 0029: two-step login – after the right password the server gives a short ticket and asks for the phone code.
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");

  // Camp server with no camp yet: there are no staff logins on it, so go to the setup screen instead.
  const [campServer, setCampServer] = useState<{ loaded: boolean; campName: string | null } | null>(null);
  // Already signed in (e.g. staff pressed the phone's Back button): straight back to the desk, never the
  // login form (owner 02-12-2026: it looked like a logout). The session is checked in the database.
  useEffect(() => {
    getCurrentUserSummary()
      .then((me) => {
        if (me?.landingPath) {
          const back = new URLSearchParams(window.location.search).get("redirect");
          window.location.replace(back && back.startsWith("/") && !back.startsWith("//") && !back.startsWith("/login") ? back : me.landingPath);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    getCampServerBasics()
      .then((b) => {
        if (!b.isCampServer) return;
        if (!b.loaded) window.location.replace("/camp-server");
        else setCampServer({ loaded: true, campName: b.campName });
      })
      .catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setLocked(false);
    setIsLoading(true);
    const res = await loginUser(email, password);
    setIsLoading(false);
    if (res.success) {
      // replace: the login page leaves the phone's history, so Back never shows it again.
      window.location.replace(("landingPath" in res && res.landingPath) || "/");
    } else if ("needCode" in res && res.needCode && res.ticket) {
      setTicket(res.ticket);
      setCode("");
    } else {
      setErrorMsg(("error" in res && res.error) || "Login failed");
      setLocked(Boolean((res as { locked?: boolean }).locked));
    }
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    setErrorMsg("");
    setIsLoading(true);
    const res = await verifyLoginCode(ticket, code);
    setIsLoading(false);
    if (res.success) {
      window.location.replace(("landingPath" in res && res.landingPath) || "/");
      return;
    }
    setErrorMsg(res.error || "Wrong code");
    setLocked(Boolean((res as { locked?: boolean }).locked));
    setCode("");
    if ((res as { restart?: boolean }).restart) { setTicket(null); setPassword(""); }
  };

  const clearError = () => {
    setErrorMsg("");
    setLocked(false);
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-teal-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-white border border-slate-200 rounded-3xl shadow-xl shadow-slate-200/60 overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-[#002642] via-[#008C8C] to-[#00b3b3]" />
          <div className="p-6 sm:p-8 space-y-6">
            <div className="text-center space-y-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/vyora-logo.png" alt="Vyora Healthcare" className="h-16 w-auto mx-auto object-contain" />
              <div>
                <h1 className="text-xl font-black text-[#002642] tracking-tight">Welcome back</h1>
                <p className="text-xs text-slate-500 mt-0.5">Vyora Occupational Health – sign in to your desk</p>
                {campServer?.loaded && (
                  <p className="text-[11px] font-bold text-[#008C8C] mt-1">Camp server · {campServer.campName}</p>
                )}
              </div>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                  locked ? "bg-rose-50 border-rose-300 text-rose-800" : "bg-amber-50 border-amber-300 text-amber-900"
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="leading-relaxed flex-1 font-semibold">{errorMsg}</div>
              </div>
            )}

            {ticket ? (
            <form onSubmit={handleCode} className="space-y-4">
              <div className="text-center space-y-1">
                <div className="text-sm font-bold text-[#002642]">Two-step login</div>
                <p className="text-xs text-slate-500">Open your authenticator app (Zoho OneAuth / Google Authenticator) and type the 6-digit code for Vyora OHC.</p>
              </div>
              <input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={7}
                placeholder="000000"
                value={code}
                onChange={(e) => { setCode(e.target.value.replace(/[^\d ]/g, "")); clearError(); }}
                className="w-full px-3 py-3 bg-white border border-slate-300 rounded-xl text-2xl tracking-[0.4em] text-center text-slate-900 placeholder:text-slate-300 focus:outline-none focus:border-[#008C8C] focus:ring-2 focus:ring-teal-100"
              />
              <button
                type="submit"
                disabled={isLoading || code.replace(/\s/g, "").length !== 6}
                className="w-full py-3 bg-[#008C8C] hover:bg-[#006e6e] text-white font-bold text-sm rounded-xl shadow-md shadow-teal-600/20 transition disabled:opacity-60"
              >
                {isLoading ? "Checking…" : "Confirm code"}
              </button>
              <button type="button" onClick={() => { setTicket(null); setPassword(""); clearError(); }} className="w-full text-xs text-slate-500 hover:text-[#008C8C]">
                ← Back to email and password
              </button>
            </form>
            ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-bold text-slate-700 mb-1.5">
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="username"
                    placeholder="name@vyorahealthcare.com"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearError();
                    }}
                    className="w-full pl-10 pr-3 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#008C8C] focus:ring-2 focus:ring-teal-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="password" className="block text-xs font-bold text-slate-700 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    placeholder="Your password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      clearError();
                    }}
                    className="w-full pl-10 pr-12 py-3 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#008C8C] focus:ring-2 focus:ring-teal-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    title={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-500 hover:text-[#008C8C] hover:bg-teal-50"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 bg-[#008C8C] hover:bg-[#006e6e] text-white font-bold text-sm rounded-xl shadow-md shadow-teal-600/20 transition flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <span>{isLoading ? "Signing in…" : "Sign in"}</span>
                {!isLoading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
            )}
            <InstallAppButton />

            <div className="pt-4 border-t border-slate-100 text-center text-[11px] text-slate-500 space-y-1">
              <div className="flex items-center justify-center gap-1.5 font-semibold text-slate-600">
                <ShieldCheck className="w-3.5 h-3.5 text-[#008C8C]" /> Authorised staff only
              </div>
              <div>5 wrong passwords lock the account for 30 minutes. Forgot your password? Ask your Super Admin.</div>
            </div>
          </div>
        </div>
        <p className="text-center text-[11px] text-slate-400 mt-4">© Vyora Healthcare Pvt. Ltd.</p>
      </div>
    </div>
  );
}
