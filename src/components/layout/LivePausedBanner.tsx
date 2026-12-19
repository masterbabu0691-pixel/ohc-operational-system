"use client";
// Owner 19-12-2026: a screen untouched for an hour stops refreshing (saves cloud cost). This banner says so; one tap
// anywhere refreshes at once (the tap itself is the activity). Checks locally every few seconds – no network.
import React, { useEffect, useState } from "react";
import { isLivePaused } from "@/lib/use-live-refresh";

export function LivePausedBanner() {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const t = window.setInterval(() => setPaused(isLivePaused()), 3000);
    return () => window.clearInterval(t);
  }, []);
  if (!paused) return null;
  return (
    <button
      type="button"
      onClick={() => setPaused(false)}
      className="fixed left-1/2 -translate-x-1/2 top-3 z-[60] px-4 py-2 rounded-full bg-[#002642] text-white text-sm font-bold shadow-lg"
    >
      ⏸ Paused to save cost – tap anywhere to refresh
    </button>
  );
}
