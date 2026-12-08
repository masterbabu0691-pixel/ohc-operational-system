"use client";
// Bulk lab reports from the Laboratory desk (same screen as Super Admin → Bulk Report Upload, station preset).
import { BulkReportUpload } from "@/components/reports/BulkReportUpload";

export default function BulkLabReportsPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4">
      <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Bulk Report Upload – Pathology</h1>
      <BulkReportUpload initialStation="PATHOLOGY_LAB" />
    </div>
  );
}
