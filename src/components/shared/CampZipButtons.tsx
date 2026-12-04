"use client";
// Camp report ZIP in parts (04-12-2026): big camps download as Part 1 (1–100), Part 2 (101–200) …
import React, { useEffect, useState } from "react";
import { FileArchive } from "lucide-react";

export function CampZipButtons({ campId, className = "" }: { campId: string; className?: string }) {
  const [info, setInfo] = useState<{ total: number; size: number; parts: number } | null>(null);
  useEffect(() => {
    setInfo(null);
    if (!campId) return;
    fetch(`/api/reports/camp-pdfs?camp=${encodeURIComponent(campId)}&info=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setInfo(j && typeof j.total === "number" ? j : null))
      .catch(() => setInfo(null));
  }, [campId]);
  const href = (part?: number) => `/api/reports/camp-pdfs?camp=${encodeURIComponent(campId)}${part ? `&part=${part}` : ""}`;
  if (!info) return null;
  if (info.total === 0) return <span className={`text-[11px] text-slate-400 ${className}`}>No signed reports yet</span>;
  if (info.parts === 1)
    return (
      <a href={href()} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold ${className}`}>
        <FileArchive className="w-4 h-4" /> All reports ZIP ({info.total})
      </a>
    );
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className="text-[11px] text-slate-600 font-semibold">Reports ZIP ({info.total}) in {info.parts} parts:</span>
      {Array.from({ length: info.parts }, (_, i) => i + 1).map((p) => (
        <a key={p} href={href(p)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold">
          <FileArchive className="w-3.5 h-3.5" /> Part {p} ({(p - 1) * info.size + 1}–{Math.min(p * info.size, info.total)})
        </a>
      ))}
    </div>
  );
}
