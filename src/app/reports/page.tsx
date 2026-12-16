"use client";
// Reports (owner 16-12-2026): tests & desks + sample collection, with client / camp / date range / search filters.
import { ReportsView } from "@/components/reports/ReportsView";

export default function ReportsPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto">
      <ReportsView />
    </div>
  );
}
