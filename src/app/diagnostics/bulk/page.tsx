"use client";
// Bulk X-ray / PFT / Audio / ECG / desk reports from the Diagnostics desk (same screen as Super Admin → Bulk Report Upload).
import { BulkReportUpload } from "@/components/reports/BulkReportUpload";

export default function BulkDiagnosticReportsPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4">
      <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Bulk Report Upload – Diagnostics</h1>
      <BulkReportUpload initialStation="CHEST_XRAY" />
    </div>
  );
}
