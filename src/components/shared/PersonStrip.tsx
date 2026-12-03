// src/components/shared/PersonStrip.tsx
// Owner 03-12-2026: every desk shows the person's age (and sex) next to reception's height / weight / BMI,
// plus the duty shift when known. One small strip used on all desks.
import React from "react";

type P = { age?: number | string | null; gender?: string | null; heightCm?: string | number | null; weightKg?: string | number | null; bmi?: string | number | null; dutyShift?: string | null };

export function PersonStrip({ p, className = "" }: { p: P; className?: string }) {
  const sex = p.gender ? p.gender[0] + p.gender.slice(1).toLowerCase() : "Sex –";
  const items: [string, string][] = [
    ["Age", p.age !== null && p.age !== undefined && p.age !== "" ? `${p.age} y` : "–"],
    ["", sex],
    ["Ht", p.heightCm ? `${p.heightCm} cm` : "–"],
    ["Wt", p.weightKg ? `${p.weightKg} kg` : "–"],
    ["BMI", p.bmi ? String(p.bmi) : "–"],
  ];
  return (
    <div className={`flex flex-wrap items-center gap-1.5 text-[11px] ${className}`}>
      {items.map(([k, v], i) => (
        <span key={i} className="px-2 py-1 rounded-lg bg-teal-50 border border-teal-100 text-teal-900">
          {k && <span className="text-teal-700">{k} </span>}
          <b>{v}</b>
        </span>
      ))}
      {p.dutyShift && <span className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-bold">{p.dutyShift}</span>}
    </div>
  );
}
