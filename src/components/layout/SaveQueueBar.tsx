// src/components/layout/SaveQueueBar.tsx
// Shows desk entries kept on this device because the network dropped, and sends them automatically
// (when the network returns, and every 15 seconds). See lib/save-queue.ts.
"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { dismissItem, flushQueue, onQueueChange, queueItems, rememberSignedInUser, type QueueItem } from "@/lib/save-queue";

export function SaveQueueBar() {
  const pathname = usePathname();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [open, setOpen] = useState(false);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const refresh = () => setItems(queueItems());
    refresh();
    const off = onQueueChange(refresh);
    const goOnline = () => {
      setOnline(true);
      flushQueue();
    };
    const goOffline = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    window.addEventListener("storage", refresh);
    // every 10 s while something waits, and as soon as the screen is looked at again (owner 09-12-2026)
    const t = window.setInterval(() => queueItems().some((i) => i.state === "waiting") && flushQueue(), 10000);
    const onShow = () => document.visibilityState === "visible" && flushQueue();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      off();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("storage", refresh);
      window.clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (pathname === "/login" || pathname.startsWith("/r/") || pathname.startsWith("/print")) return;
    rememberSignedInUser().then(() => flushQueue());
  }, [pathname]);

  if (pathname === "/login" || pathname.startsWith("/r/") || pathname.startsWith("/print")) return null;
  const waiting = items.filter((i) => i.state === "waiting");
  const failed = items.filter((i) => i.state === "failed");
  if (!items.length && online) return null;

  const tone = failed.length ? "bg-rose-600 text-white" : waiting.length ? "bg-amber-400 text-amber-950" : "bg-slate-700 text-white";
  const text = failed.length
    ? `${failed.length} entr${failed.length === 1 ? "y" : "ies"} could not be saved`
    : waiting.length
    ? `${waiting.length} entr${waiting.length === 1 ? "y" : "ies"} waiting to send${online ? "" : " – no network"}`
    : "No network – entries will be kept and sent later";

  return (
    <div className="fixed top-14 left-2 lg:top-auto lg:bottom-3 lg:left-3 z-50 max-w-[92vw] print:hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} className={`px-3.5 py-2 rounded-full shadow-lg text-xs font-bold ${tone}`}>
        {waiting.length > 0 && online ? "⟳ " : ""}
        {text}
      </button>
      {open && (
        <div className="mt-2 w-[min(92vw,380px)] bg-white border border-slate-200 rounded-2xl shadow-xl p-3 space-y-2 text-xs">
          <div className="text-slate-500">
            Saved on this device because the network dropped. They are sent automatically when the network returns, then removed from this device.
          </div>
          {items.map((i) => (
            <div key={i.id} className={`p-2 rounded-xl border ${i.state === "failed" ? "border-rose-200 bg-rose-50" : "border-amber-200 bg-amber-50"}`}>
              <div className="font-bold text-[#002642]">{i.label}</div>
              <div className="text-slate-500">
                {new Date(i.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · by {i.byName || "—"}
                {i.state === "waiting" ? " · waiting" : ""}
              </div>
              {i.state === "failed" && (
                <div className="mt-1 flex items-start justify-between gap-2">
                  <span className="text-rose-800 font-semibold">Not saved: {i.error}</span>
                  <button type="button" onClick={() => dismissItem(i.id)} className="shrink-0 px-2 py-1 rounded border border-rose-300 bg-white font-bold text-rose-700">
                    OK
                  </button>
                </div>
              )}
            </div>
          ))}
          {waiting.length > 0 && (
            <button type="button" onClick={() => flushQueue()} className="w-full py-2 rounded-xl bg-[#002642] text-white font-bold">
              Try sending now
            </button>
          )}
        </div>
      )}
    </div>
  );
}
