// /coordinator/downloads – owner 21-12-2026: printer apps for the camp team (also works on the camp laptop, no internet).
import React from "react";
import Link from "next/link";
import { requireUser } from "@/lib/authz";
import { DownloadsPanel } from "@/components/DownloadsPanel";

export default async function CoordinatorDownloadsPage() {
  const user = await requireUser();
  return (
    <div className="p-3 sm:p-6 max-w-6xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Downloads</h1>
        <Link href="/coordinator" className="text-sm font-bold text-[#008C8C] underline">← Coordinator</Link>
      </div>
      <DownloadsPanel superAdmin={user.role === "SUPER_ADMIN"} />
    </div>
  );
}
