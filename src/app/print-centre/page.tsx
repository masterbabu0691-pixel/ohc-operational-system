"use client";
// Print centre (owner 16-12-2026): signed reports printed as sets per employee + print pending / printed status.
import { BackButton } from "@/components/shared/BackButton";
import { PrintCentre } from "@/components/reports/PrintCentre";

export default function PrintCentrePage() {
  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-3">
      <div className="flex items-center gap-3">
        <BackButton fallbackHref="/admin" label="Back" />
        <div>
          <h1 className="text-xl font-black text-[#002642]">Print centre</h1>
          <p className="text-xs text-slate-500">Signed reports as sets per employee: Summary → Lab → PFT → Audio → X-ray → ECG → Vision. Choose many, or one part only.</p>
        </div>
      </div>
      <PrintCentre />
    </div>
  );
}
