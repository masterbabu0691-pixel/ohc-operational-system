// src/app/desk/page.tsx
// A desk added in Desks & Samples settings: /desk?code=DESK_... (no code: list my desks).
"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { getCampsList } from "@/actions/camp-actions";
import { listDesks, myDesks } from "@/actions/desk-actions";
import { getCurrentUserSummary } from "@/actions/auth-actions";
import { BackButton } from "@/components/shared/BackButton";
import { StationAttendanceBar } from "@/components/shared/StationAttendanceBar";
import { CustomDeskWorkspace } from "@/components/desk/CustomDeskWorkspace";
import { DESK_TIMING_LABELS, type CustomDesk } from "@/lib/desks";

function DeskPageInner() {
  const code = useSearchParams().get("code") ?? "";
  const router = useRouter();
  const [camps, setCamps] = useState<{ id: string; name: string; clientName: string }[]>([]);
  const [campId, setCampId] = useState("");
  const [desk, setDesk] = useState<CustomDesk | null>(null);
  const [mine, setMine] = useState<{ code: string; name: string }[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Desk-staff logins work only at their desk: no "Back to Dashboard".
  const [deskStaff, setDeskStaff] = useState(false);

  useEffect(() => {
    (async () => {
      const [c, all, my, me] = await Promise.all([getCampsList(), listDesks(), myDesks(), getCurrentUserSummary()]);
      setDeskStaff(me?.role === "DESK_STAFF");
      setCamps(c as { id: string; name: string; clientName: string }[]);
      if (c.length) setCampId((c[0] as { id: string }).id);
      setMine(my);
      // Only one desk (e.g. a "Dental Technician" login): open it straight away.
      if (!code && my.length === 1) router.replace(`/desk?code=${my[0].code}`);
      setDesk(all.desks.find((d) => d.code === code && d.active) ?? null);
      setLoaded(true);
    })();
  }, [code, router]);

  const allowed = mine.some((m) => m.code === code);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-3 sm:p-6 space-y-5">
      <div className="max-w-7xl mx-auto space-y-5">
        {!deskStaff && <BackButton fallbackHref="/admin" label="Back to Dashboard" />}

        {loaded && (!code || !desk || !allowed) ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 max-w-xl">
            <h1 className="text-lg font-black text-[#002642]">{code && !desk ? "This desk is not available" : "Choose your desk"}</h1>
            {code && desk && !allowed && <p className="text-xs text-rose-700 font-bold">Your account does not work at “{desk.name}”.</p>}
            {mine.length === 0 ? (
              <p className="text-xs text-slate-500">No desks are set up for your account.</p>
            ) : (
              <div className="grid gap-2">
                {mine.map((m) => (
                  <Link key={m.code} href={`/desk?code=${m.code}`} className="px-4 py-3 rounded-xl border border-slate-200 font-bold text-[#002642] text-sm hover:bg-slate-50">
                    {m.name}
                  </Link>
                ))}
              </div>
            )}
          </div>
        ) : desk ? (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <div className="flex items-center gap-2 text-[#008C8C] font-bold text-xs uppercase tracking-wider">
                  <ClipboardList className="w-4 h-4" />
                  <span>{DESK_TIMING_LABELS[desk.timing]}</span>
                </div>
                <h1 className="text-lg sm:text-2xl font-black text-[#002642]">{desk.name}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StationAttendanceBar campId={campId} stationName={desk.code} />
                <select
                  value={campId}
                  onChange={(e) => setCampId(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2.5 sm:py-1.5 bg-white border border-slate-300 rounded-xl text-sm sm:text-xs font-bold"
                >
                  {camps.map((c) => (
                    <option key={c.id} value={c.id}>
                      [{c.clientName}] {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {campId && <CustomDeskWorkspace desk={desk} campId={campId} />}
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function DeskPage() {
  return (
    <Suspense fallback={null}>
      <DeskPageInner />
    </Suspense>
  );
}
