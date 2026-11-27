// src/components/desk/AddedDeskTabs.tsx
// Desks added in settings as a TAB inside an existing desk (e.g. "Eye – Colour vision" inside Nurse).
// Shows a tab strip only when such desks exist for this desk and the user works at them.
"use client";

import React, { useEffect, useState } from "react";
import { listDesks, myDesks } from "@/actions/desk-actions";
import { CustomDeskWorkspace } from "@/components/desk/CustomDeskWorkspace";
import type { CustomDesk } from "@/lib/desks";

export function AddedDeskTabs({
  parent,
  campId,
  mainLabel,
  children,
}: {
  /** The existing desk's station code (e.g. "NURSING_STATION"). */
  parent: string;
  campId: string;
  /** Name of the existing desk's own tab. */
  mainLabel: string;
  children: React.ReactNode;
}) {
  const [tabs, setTabs] = useState<CustomDesk[]>([]);
  const [active, setActive] = useState<string>("");

  useEffect(() => {
    let alive = true;
    Promise.all([listDesks(), myDesks()]).then(([all, mine]) => {
      if (!alive) return;
      const allowed = new Set(mine.map((m) => m.code));
      setTabs(all.desks.filter((d) => d.active && d.parent === parent && allowed.has(d.code)));
    });
    return () => {
      alive = false;
    };
  }, [parent]);

  useEffect(() => {
    if (active && !tabs.some((t) => t.code === active)) setActive("");
  }, [tabs, active]);

  if (tabs.length === 0) return <>{children}</>;
  const desk = tabs.find((t) => t.code === active);

  return (
    <div className="space-y-4">
      <div className="flex gap-1 bg-slate-200/70 p-1 rounded-xl text-xs font-bold overflow-x-auto w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setActive("")}
          className={`shrink-0 px-4 py-2 sm:py-1.5 rounded-lg ${!desk ? "bg-white text-[#002642] shadow-xs" : "text-slate-600"}`}
        >
          {mainLabel}
        </button>
        {tabs.map((t) => (
          <button
            key={t.code}
            type="button"
            onClick={() => setActive(t.code)}
            className={`shrink-0 px-4 py-2 sm:py-1.5 rounded-lg ${active === t.code ? "bg-white text-[#008C8C] shadow-xs" : "text-slate-600"}`}
          >
            {t.name}
          </button>
        ))}
      </div>
      {desk ? campId ? <CustomDeskWorkspace desk={desk} campId={campId} /> : null : children}
    </div>
  );
}
