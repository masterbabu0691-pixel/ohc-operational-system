// src/app/error.tsx
// Any page error (owner 02-12-2026): people see a plain Vyora message and a reference code – never program
// details. The full error is in the server log under the same code (Next.js "digest").
"use client";

import React, { useEffect } from "react";

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Only the reference reaches the browser console; details stay on the server.
    console.warn("Vyora error reference:", error.digest || "client");
  }, [error.digest]);
  const ref = (error.digest || "CLIENT").slice(0, 10).toUpperCase();
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-sm w-full text-center bg-white border border-slate-200 rounded-2xl shadow-lg p-6 space-y-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/vyora-logo.png" alt="Vyora" className="h-12 w-auto mx-auto" />
        <h1 className="text-lg font-black text-[#002642]">Something went wrong</h1>
        <p className="text-sm text-slate-600">Please try again. If it keeps happening, tell Vyora support this code:</p>
        <div className="font-mono font-black text-[#008C8C] text-base tracking-wider">{ref}</div>
        <div className="flex gap-2 justify-center pt-1">
          <button onClick={() => reset()} className="px-4 py-2 rounded-xl bg-[#002642] text-white text-sm font-bold">
            Try again
          </button>
          <a href="/" className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-bold text-[#002642]">
            Home
          </a>
        </div>
      </div>
    </div>
  );
}
