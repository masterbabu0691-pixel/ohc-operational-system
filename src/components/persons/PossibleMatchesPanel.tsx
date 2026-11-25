// src/components/persons/PossibleMatchesPanel.tsx
// Shows "possible same person" suggestions at reception. Nothing is linked unless a Vyora
// staff member confirms.
"use client";

import React, { useEffect, useState } from "react";
import { Users } from "lucide-react";
import { confirmSamePerson, getPossibleMatches } from "@/actions/person-actions";

type Match = Awaited<ReturnType<typeof getPossibleMatches>>[number];

export function PossibleMatchesPanel({
  employeeId,
  onLinked,
}: {
  employeeId: string | null | undefined;
  onLinked?: (uhid: string | null) => void;
}) {
  const [matches, setMatches] = useState<Match[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setMatches([]);
    setMessage(null);
    if (employeeId) getPossibleMatches(employeeId).then((m) => alive && setMatches(m));
    return () => {
      alive = false;
    };
  }, [employeeId]);

  if (!employeeId || (matches.length === 0 && !message)) return null;

  const link = async (m: Match) => {
    let reason: string | undefined;
    if (m.uhid) {
      const r = window.prompt(
        `Confirm that this is the SAME person as ${m.fullName} (${m.uhid}).\nIf both already have a UHID, a reason is required:`,
        ""
      );
      if (r === null) return;
      reason = r;
    } else if (!window.confirm(`Confirm that this is the SAME person as ${m.fullName}?`)) {
      return;
    }
    setBusyId(m.personId);
    const res = await confirmSamePerson({ employeeId: employeeId!, targetPersonId: m.personId, reason });
    setBusyId(null);
    if (res.success) {
      setMatches([]);
      setMessage(`Linked. This visit now uses UHID ${res.survivingUhid ?? "(issued at check-in)"}.`);
      onLinked?.(res.survivingUhid ?? null);
    } else {
      setMessage(res.error || "Could not link.");
    }
  };

  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
      <div className="flex items-center gap-2 text-xs font-bold text-amber-900">
        <Users className="w-4 h-4" />
        Possible same person seen before: please check
      </div>
      {message && <p className="text-xs font-semibold text-amber-900">{message}</p>}
      {matches.map((m) => (
        <div key={m.personId} className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-lg border border-amber-200 p-2 text-xs">
          <div>
            <div className="font-bold text-[#002642]">
              {m.fullName} {m.uhid && <span className="font-mono text-slate-500">· {m.uhid}</span>}
            </div>
            <div className="text-slate-600">
              {[m.dob && `DOB ${m.dob}`, m.gender, m.phoneMasked].filter(Boolean).join(" · ")}
              {m.lastVisit && ` · Last seen: ${m.lastVisit.clientName}, ${m.lastVisit.date}`}
              {m.visitCount > 1 && ` · ${m.visitCount} visits`}
            </div>
            <div className="text-amber-800">{m.reasons.join(", ")}</div>
          </div>
          <button
            disabled={busyId === m.personId}
            onClick={() => link(m)}
            className="px-3 py-2 bg-[#002642] text-white rounded-lg font-bold disabled:opacity-40"
          >
            Yes, same person
          </button>
        </div>
      ))}
    </div>
  );
}
