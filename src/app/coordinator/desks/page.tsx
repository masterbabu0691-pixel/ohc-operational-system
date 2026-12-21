// /coordinator/desks – owner 21-12-2026: put any staff member on any (non-doctor) desk, e.g. reception on Nursing.
// Coordinator, Admin and Super Admin; works online and on the camp laptop (kept through the logins refresh).
import React from "react";
import Link from "next/link";
import { requireUser } from "@/lib/authz";
import { DESK_ASSIGN_ROLES } from "@/lib/policy";
import { TechnicianDesksPanel } from "@/components/coordinator/TechnicianDesksPanel";

export default async function AssignDesksPage() {
  await requireUser(DESK_ASSIGN_ROLES);
  return (
    <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Assign desks</h1>
        <Link href="/coordinator" className="text-sm font-bold text-[#008C8C] underline">← Coordinator</Link>
      </div>
      <p className="text-sm text-slate-600">Give any staff member extra desks – e.g. reception also does Nursing / Vitals / Vision. They see the desk on their next refresh. Doctor desks stay with doctors. Every change is recorded. Stays until you change it.</p>
      <TechnicianDesksPanel defaultOpen />
    </div>
  );
}
