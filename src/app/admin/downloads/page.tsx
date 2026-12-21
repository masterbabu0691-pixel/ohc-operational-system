// /admin/downloads – owner 21-12-2026: printer apps, direct-print launcher and the camp laptop package in one place.
import React from "react";
import { requireUser } from "@/lib/authz";
import { DownloadsPanel } from "@/components/DownloadsPanel";

export default async function AdminDownloadsPage() {
  const user = await requireUser();
  return (
    <div className="p-3 sm:p-6 max-w-6xl mx-auto space-y-4">
      <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Downloads</h1>
      <DownloadsPanel superAdmin={user.role === "SUPER_ADMIN"} />
    </div>
  );
}
