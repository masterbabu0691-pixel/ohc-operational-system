"use client";
// Reports (owner 16-12-2026) – v1: date-wise sample collection. Super Admin / Admin / Coordinator; HR sees it on the HR dashboard.
import { CollectionReport } from "@/components/reports/CollectionReport";

export default function ReportsPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto">
      <CollectionReport />
    </div>
  );
}
