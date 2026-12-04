// src/components/layout/SessionChip.tsx
// Compact signed-in indicator + real logout for station pages that have no sidebar.
"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Clock3, FileSpreadsheet, LogOut } from "lucide-react";
import { getCurrentUserSummary, logoutUser } from "@/actions/auth-actions";
import { waitingCount } from "@/lib/save-queue";

const DESK_PAGE: Record<string, string> = {
  SPIROMETRY_PFT: "/diagnostics?station=SPIROMETRY_PFT", AUDIOMETRY: "/diagnostics?station=AUDIOMETRY", ECG: "/diagnostics?station=ECG", CHEST_XRAY: "/diagnostics?station=CHEST_XRAY",
  VISION_SCREENING: "/nurse", VITALS_ANTHROPOMETRY: "/nurse", NURSING_STATION: "/nurse", PHLEBOTOMY: "/phlebotomy", PATHOLOGY_LAB: "/lab", EXIT_DESK: "/exit",
};
const DESK_SHORT: Record<string, string> = {
  SPIROMETRY_PFT: "PFT desk", AUDIOMETRY: "Audio desk", ECG: "ECG desk", CHEST_XRAY: "X-ray desk", VISION_SCREENING: "Vision", VITALS_ANTHROPOMETRY: "Vitals", NURSING_STATION: "Nursing", PHLEBOTOMY: "Phlebotomy", PATHOLOGY_LAB: "Lab", EXIT_DESK: "Exit desk",
};

export function SessionChip() {
  const pathname = usePathname();
  const [me, setMe] = useState<{ name: string; role: string; roleLabel?: string | null; extraPermissions?: string[]; extraDesks?: string[] } | null>(null);
  const hidden = pathname === "/login" || pathname.startsWith("/admin");

  useEffect(() => {
    if (hidden) return;
    getCurrentUserSummary().then(setMe);
  }, [hidden, pathname]);

  if (hidden || !me) return null;

  // Phones / tablets: a slim row of its own at the top (it used to float over the page and hide the
  // "Back" button / header buttons – owner 02-12-2026); laptops: floating bottom-right as before.
  return (
    // HR dashboard has its own Sign out in the laptop menu → the chip only on phones there.
    <div className={`flex justify-end px-2 pt-2 lg:p-0 lg:fixed lg:bottom-3 lg:right-3 z-50 print:hidden ${pathname.startsWith("/hr") ? "lg:hidden" : ""}`}>
      <form
        action={logoutUser}
        onSubmit={(e) => {
          // Entries still waiting to be sent (network dropped) would wait for this person.
          if (waitingCount() > 0 && !window.confirm(`${waitingCount()} entr${waitingCount() === 1 ? "y is" : "ies are"} still waiting to be sent (no network). If you sign out they wait until you sign in again on this device. Sign out anyway?`)) e.preventDefault();
        }}
        className="flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 pl-3 pr-1 py-1 shadow-md text-[11px]"
      >
        <span className="font-semibold text-[#002642] max-w-[160px] truncate" title={me.name}>
          {me.name}
        </span>
        <span className="hidden sm:inline text-slate-400">{me.roleLabel || me.role.replace(/_/g, " ")}</span>
        {/* 0027: people the Super Admin allowed to watch shifts (their own pages don't show it) */}
        {(me.extraPermissions ?? []).includes("shift_view") && !pathname.startsWith("/shifts") && (
          <a href="/shifts" className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2 py-1 font-bold text-[#002642]">
            <Clock3 className="h-3 w-3" /> Shifts
          </a>
        )}
        {/* 0027: desks the Coordinator gave this person besides their own work */}
        {!["SUPER_ADMIN", "ADMIN", "CAMP_COORDINATOR"].includes(me.role) &&
          (me.extraDesks ?? []).map((d) => {
            const href = DESK_PAGE[d] ?? (d.startsWith("DESK_") ? `/desk?code=${d}` : null);
            return href && !pathname.startsWith(href.split("?")[0]) ? (
              <a key={d} href={href} className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-1 font-bold text-[#008C8C]">
                {DESK_SHORT[d] ?? d.replace(/^DESK_/, "").replace(/_/g, " ")}
              </a>
            ) : null;
          })}
        {(me.extraPermissions ?? []).includes("converter") && !pathname.startsWith("/camps") && (
          <a href="/camps/converter" className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-2 py-1 font-bold text-[#002642]">
            <FileSpreadsheet className="h-3 w-3" /> Converter
          </a>
        )}
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded-full bg-[#002642] px-3 py-1.5 font-bold text-white hover:bg-[#003a63]"
        >
          <LogOut className="h-3 w-3" />
          Sign out
        </button>
      </form>
    </div>
  );
}
