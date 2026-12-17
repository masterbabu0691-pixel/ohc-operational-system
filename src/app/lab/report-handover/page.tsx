"use client";
// Hard-copy lab report handover (owner 17-12-2026): scan paper reports in, sort by camp location → agency.
import { BackButton } from "@/components/shared/BackButton";
import { LabReportHandover } from "@/components/lab/LabReportHandover";

export default function LabReportHandoverPage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-3">
      <div className="flex items-center gap-3">
        <BackButton fallbackHref="/lab" label="Back" />
        <div>
          <h1 className="text-xl font-black text-[#002642]">Lab report handover (hard copy)</h1>
          <p className="text-xs text-slate-500">Scan the lab kit barcode on each paper report: it is marked received and the screen tells you its pile (camp location → agency).</p>
        </div>
      </div>
      <LabReportHandover />
    </div>
  );
}
