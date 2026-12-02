// src/components/layout/InstallAppButton.tsx
// "Install Vyora app" (owner 02-12-2026): once installed, Vyora opens full screen from its own icon –
// no Chrome address bar. Chrome / Edge on Android and laptops: one tap. iPhone (Safari): shows the two steps.
// Hidden when already running as the installed app.
"use client";

import React, { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

export function InstallAppButton() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(true);
  const [ios, setIos] = useState(false);
  const [showIosHelp, setShowIosHelp] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent));
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvt(e as InstallEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setEvt(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed || (!evt && !ios)) return null;

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={async () => {
          if (evt) {
            await evt.prompt();
            await evt.userChoice.catch(() => undefined);
            setEvt(null);
          } else setShowIosHelp(true);
        }}
        className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border-2 border-[#008C8C]/30 bg-teal-50 text-[#006b6b] text-sm font-bold hover:bg-teal-100 transition"
      >
        <Download className="w-4 h-4" />
        Install Vyora app (full screen, no browser bar)
      </button>
      {showIosHelp && (
        <div className="mt-2 p-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-700 relative">
          <button type="button" onClick={() => setShowIosHelp(false)} className="absolute right-2 top-2 p-1" aria-label="Close">
            <X className="w-3.5 h-3.5" />
          </button>
          On iPhone: tap <Share className="inline w-3.5 h-3.5 -mt-0.5" /> <b>Share</b> at the bottom of Safari → <b>Add to Home Screen</b> → <b>Add</b>. Then open Vyora from its icon.
        </div>
      )}
    </div>
  );
}
