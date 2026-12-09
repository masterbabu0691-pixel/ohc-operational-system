"use client";
// Thermal slip printer at this camp (owner 09-12-2026): Camp Coordinator switches it on / off for the camp, or follows
// the client's setting (Client Manager). Off = no automatic slip printing at reception (Print button still works).
import React, { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { getCampSlipMode, setCampSlipMode } from "@/actions/camp-powers-actions";

type Mode = "client" | "on" | "off";

export function CampSlipToggle({ campId }: { campId: string }) {
  const [mode, setMode] = useState<Mode>("client");
  const [clientOn, setClientOn] = useState(true);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!campId) return;
    getCampSlipMode(campId).then((r) => {
      if (r.success) {
        setMode(r.mode as Mode);
        setClientOn(r.clientEnabled);
      }
    });
  }, [campId]);
  if (!campId) return null;
  const choose = async (m: Mode) => {
    setMsg("");
    const r = await setCampSlipMode({ campId, mode: m });
    if (!r.success) return setMsg(r.error);
    setMode(m);
    setMsg("Saved – reception follows it from the next check-in.");
  };
  const effective = mode === "on" ? true : mode === "off" ? false : clientOn;
  const opts: { m: Mode; label: string }[] = [
    { m: "on", label: "On" },
    { m: "off", label: "Off" },
    { m: "client", label: `Client setting (${clientOn ? "on" : "off"})` },
  ];
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center gap-2">
      <span className="font-black text-[#002642] text-sm flex items-center gap-2">
        <Printer className="w-4 h-4" /> Thermal slip printer at this camp
      </span>
      <span className={`text-xs font-bold ${effective ? "text-emerald-700" : "text-slate-500"}`}>{effective ? "printing after check-in" : "not printing (Print button still works on any printer)"}</span>
      <span className="flex-1" />
      {opts.map((o) => (
        <button
          key={o.m}
          onClick={() => choose(o.m)}
          className={`px-3 py-1.5 rounded-full border text-xs font-bold ${mode === o.m ? "bg-[#002642] text-white border-[#002642]" : "bg-white text-slate-700 border-slate-300"}`}
        >
          {o.label}
        </button>
      ))}
      {msg && <div className="w-full text-xs font-semibold text-[#002642]">{msg}</div>}
    </div>
  );
}
