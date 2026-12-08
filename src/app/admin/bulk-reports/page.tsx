"use client";
// Bulk Report Upload (owner 08-12-2026): Super Admin / Admin – Client → Camp → Station → reports → Analyze → Approve.
import { BulkReportUpload } from "@/components/reports/BulkReportUpload";

export default function BulkReportsPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4">
      <div>
        <h1 className="text-lg sm:text-2xl font-black text-[#002642]">Bulk Report Upload</h1>
        <p className="text-xs text-slate-500">
          Choose client, camp and station, select the reports, press Analyze. Verified matches (barcode / UHID / employee code <b>and</b> name agree) can be
          uploaded together. Everything else waits for a manual check. Nothing is signed here – the office doctor still reviews.
        </p>
      </div>
      <BulkReportUpload />
    </div>
  );
}
