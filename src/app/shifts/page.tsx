// src/app/shifts/page.tsx
// SHIFT MONITORING page (owner 03-12-2026): for everyone who may watch shifts – Super Admin, Admin, Camp
// Coordinator, client HR / coordinator (own company), and users the Super Admin gave "Shift monitoring".
"use client";

import React, { useEffect, useState } from "react";
import { getShiftCamps } from "@/actions/shift-actions";
import { ShiftMonitor } from "@/components/shared/ShiftMonitor";
import { BackButton } from "@/components/shared/BackButton";

type Camp = Awaited<ReturnType<typeof getShiftCamps>>[number];

export default function ShiftsPage() {
  const [camps, setCamps] = useState<Camp[] | null>(null);
  const [campId, setCampId] = useState("");
  useEffect(() => {
    getShiftCamps().then((c) => {
      setCamps(c);
      const active = c.find((x) => x.status === "ACTIVE") ?? c[0];
      if (active) setCampId(active.id);
    });
  }, []);
  return (
    <div className="min-h-screen bg-slate-50 p-3 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-4">
        <BackButton />
        <div>
          <h1 className="text-lg font-black text-[#002642]">Shift monitoring</h1>
          <p className="text-xs text-slate-500">Who is not attended, still pending at a desk, done or absconded – per duty shift.</p>
        </div>
        {camps === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : camps.length === 0 ? (
          <p className="text-sm text-slate-600">No camps to show. If you need this view, ask the Super Admin for &quot;Shift monitoring&quot; access.</p>
        ) : (
          <>
            <select value={campId} onChange={(e) => setCampId(e.target.value)} className="w-full sm:w-96 px-3 py-2 rounded-xl border border-slate-300 text-sm font-bold text-[#002642] bg-white">
              {camps.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} – {c.clientName}
                  {c.status !== "ACTIVE" ? ` (${c.status.toLowerCase()})` : ""}
                </option>
              ))}
            </select>
            {campId && <ShiftMonitor campId={campId} />}
          </>
        )}
      </div>
    </div>
  );
}
