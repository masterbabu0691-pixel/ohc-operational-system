"use client";
// src/components/admin/OpenCrmButton.tsx — Super Admin / Admin: open the billing CRM (Vyora CareOS) in a new tab.
import { useEffect, useState } from "react";
import { Receipt } from "lucide-react";
import { getCrmOpenUrl } from "@/actions/billing-actions";

export function OpenCrmButton({ className = "" }: { className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { getCrmOpenUrl().then(setUrl).catch(() => setUrl(null)); }, []);
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={`justify-center flex items-center space-x-1.5 px-3 py-2.5 sm:py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded-lg text-xs font-bold shadow-xs transition shrink-0 ${className}`}>
      <Receipt className="w-3.5 h-3.5" />
      <span>Open CRM (billing)</span>
    </a>
  );
}
