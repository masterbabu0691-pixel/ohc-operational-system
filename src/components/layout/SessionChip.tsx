// src/components/layout/SessionChip.tsx
// Compact signed-in indicator + real logout for station pages that have no sidebar.
"use client";

import React, { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";
import { getCurrentUserSummary, logoutUser } from "@/actions/auth-actions";
import { waitingCount } from "@/lib/save-queue";

export function SessionChip() {
  const pathname = usePathname();
  const [me, setMe] = useState<{ name: string; role: string; roleLabel?: string | null } | null>(null);
  const hidden = pathname === "/login" || pathname.startsWith("/admin");

  useEffect(() => {
    if (hidden) return;
    getCurrentUserSummary().then(setMe);
  }, [hidden, pathname]);

  if (hidden || !me) return null;

  // Phones: top-right (the bottom is kept free for each desk's fixed Save bar); laptops: bottom-right.
  return (
    <div className="fixed top-2 right-2 lg:top-auto lg:bottom-3 lg:right-3 z-50 print:hidden">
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
