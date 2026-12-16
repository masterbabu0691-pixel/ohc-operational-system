"use client";
// src/components/print/SimplePrintBar.tsx — screen-only bar: letterhead on/off + Print / Save as PDF.
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function SimplePrintBar({ title, letterhead }: { title: string; letterhead: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  return (
    <div className="no-print" style={{ position: "sticky", top: 0, zIndex: 10, background: "#fff", borderBottom: "1px solid #cbd5e1", padding: "8px 12px", display: "flex", gap: 8, alignItems: "center", fontFamily: "Arial", fontSize: 13 }}>
      <b style={{ color: "#002642" }}>{title}</b>
      <label style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: "5px 9px", cursor: "pointer" }}>
        <input type="checkbox" checked={letterhead} onChange={(e) => { const q = new URLSearchParams(sp.toString()); q.set("lh", e.target.checked ? "1" : "0"); router.replace(`${pathname}?${q.toString()}`); }} /> Print on letterhead
      </label>
      <button onClick={() => window.print()} style={{ marginLeft: "auto", background: "#002642", color: "#fff", border: 0, borderRadius: 8, padding: "7px 14px", fontWeight: 700, cursor: "pointer" }}>Print / Save as PDF</button>
    </div>
  );
}
