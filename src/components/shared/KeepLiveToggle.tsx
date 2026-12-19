"use client";
// Owner 19-12-2026: wall screens (coordinator board / HR dashboard on a TV) can stay live – this browser only.
import React, { useEffect, useState } from "react";

const KEY = "ohc.keepLive";

export function useKeepLive(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(localStorage.getItem(KEY) === "1");
  }, []);
  const set = (v: boolean) => {
    localStorage.setItem(KEY, v ? "1" : "0");
    setOn(v);
  };
  return [on, set];
}

export function KeepLiveToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer" title="For a wall screen / TV: keeps refreshing even when nobody touches it (this browser only). Uses more cloud time.">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      Keep live (wall screen)
    </label>
  );
}
