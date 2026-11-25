// src/components/persons/PreviousVisitsPanel.tsx
// Earlier visits of the same person (any client) for Vyora doctors. Client users can never
// load this data: the server action refuses their role.
"use client";

import React, { useEffect, useState } from "react";
import { History } from "lucide-react";
import { getPersonHistory } from "@/actions/person-actions";

type Visit = Awaited<ReturnType<typeof getPersonHistory>>[number];

const fitnessStyle: Record<string, string> = {
  FIT: "bg-emerald-100 text-emerald-800",
  FIT_WITH_CONDITION: "bg-teal-100 text-teal-800",
  TEMPORARILY_UNFIT_FOLLOW_UP: "bg-amber-100 text-amber-800",
  UNFIT: "bg-rose-100 text-rose-800",
};

export function PreviousVisitsPanel({ employeeId }: { employeeId: string | null | undefined }) {
  const [visits, setVisits] = useState<Visit[] | null>(null);

  useEffect(() => {
    let alive = true;
    setVisits(null);
    if (employeeId) getPersonHistory(employeeId).then((v) => alive && setVisits(v));
    return () => {
      alive = false;
    };
  }, [employeeId]);

  if (!employeeId || visits === null) return null;

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
        <History className="w-4 h-4 text-[#008C8C]" />
        Previous visits ({visits.length})
      </div>
      {visits.length === 0 ? (
        <p className="text-xs text-slate-500">No earlier visits on record for this person.</p>
      ) : (
        <ul className="space-y-2">
          {visits.map((v) => (
            <li key={v.visitId} className="bg-white border border-slate-200 rounded-lg p-2.5 text-xs space-y-1">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-bold text-[#002642]">
                  {v.campDate} · {v.clientName}
                </span>
                {v.fitnessStatus ? (
                  <span className={`px-2 py-0.5 rounded font-bold ${fitnessStyle[v.fitnessStatus] ?? "bg-slate-100"}`}>
                    {v.fitnessStatus.replace(/_/g, " ")}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">Not signed</span>
                )}
              </div>
              <div className="text-slate-600">
                {v.campName} · Emp {v.empCode}
                {v.department ? ` · ${v.department}` : ""}
                {v.bmi ? ` · BMI ${v.bmi}` : ""}
                {(v.doctorBpSystolic || v.bpSystolic) &&
                  ` · BP ${v.doctorBpSystolic || v.bpSystolic}/${v.doctorBpDiastolic || v.bpDiastolic}`}
              </div>
              {v.conclusion && <div className="text-slate-700">Conclusion: {v.conclusion}</div>}
              {v.abnormalFindings.length > 0 && (
                <div className="text-rose-800">
                  Abnormal: {v.abnormalFindings.map((a) => `${a.station.replace(/_/g, " ")}: ${a.summary || "abnormal"}`).join(" · ")}
                </div>
              )}
              {v.signedBy && <div className="text-slate-400">Signed by {v.signedBy}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
